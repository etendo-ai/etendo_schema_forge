import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  ArrowDownIcon, ArrowUpIcon, ArrowsClockwiseIcon, DotsThreeIcon, EyeIcon, EyeSlashIcon, PencilSimpleIcon, PlusIcon,
  ShieldWarningIcon, TextboxIcon, TrashIcon,
} from '@phosphor-icons/react';
import { useUI, useMenuLabel } from '@/i18n';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { useAuth } from '@/auth/AuthContext.jsx';
import { useSetPageMeta } from '@/components/layout/PageMetaContext';
import { NEO_BASE } from '@/lib/neoWebhookClient.js';
import { track } from '@/lib/observability.js';
import { OBSERVABILITY_EVENTS, buildObservabilityEvent } from '@/lib/observability/events.js';
import { CUSTOM_FIELDS_CAPABILITY } from '@/lib/capabilityVisibility.js';
import menuConfig from '@/menu.json';
import StatusCard from '@/components/StatusCard.jsx';
import { ConfirmDialog } from '@/components/OAuth2ClientDialog.jsx';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import CustomFieldDialog, { TYPE_CHOICES } from './custom-fields/CustomFieldDialog.jsx';
import {
  createField, deleteField, hasValues, listFields, listOptions, listTargets, nextSequence, saveOptions, sortFields,
  swapOrder, updateField,
} from './custom-fields/customFieldsApi.js';
import { buildMenuEntryBySpec, groupTargets } from './custom-fields/customFieldTargets.js';
import { keepTargetsWithTab } from './custom-fields/customFieldWindows.js';

const MENU_ENTRY_BY_SPEC = buildMenuEntryBySpec(menuConfig?.menu);
const NO_OPTIONS = Object.freeze([]);
const CLOSED_DIALOG = Object.freeze({ open: false, field: null });

/** Whether the session may open the page: the `custom-fields` flag (capability) and an administrator role. */
export function canManageCustomFields(capabilities) {
  return capabilities?.[CUSTOM_FIELDS_CAPABILITY] === true && capabilities?.isAdminOrClientAdmin === true;
}

/**
 * Settings › Custom fields (ETP-6589, epic ETP-3504). An administrator picks a window on the left (the windows
 * that accept custom fields, named as the sidebar names them) and manages its fields on the right: create, edit,
 * order, deactivate / reactivate and delete, with the type (text, number, date, list) chosen up front and the
 * options of a list edited inline.
 *
 * The route is registered unconditionally; this page gates itself on the `customFields` capability (the
 * backend-only `custom-fields` flag) and on `isAdminOrClientAdmin`, like the menu entry. Neither is the access
 * boundary: the `attribute-definition` spec refuses every call while the flag is off and authorizes each one.
 * Every rule (type locked once a field has values, an option in use, a window that does not accept custom
 * fields) is the backend's: its refusal is shown as it comes, already translated.
 */
/**
 * The header changes of an edit and, ETP-6693, whether the field is marked mandatory only after its options are
 * saved: a mandatory list needs an active option first, so a field becoming a mandatory list is written optional
 * (`mandatory: false` when it was mandatory) and marked mandatory last.
 */
function editChanges(field, { name, dataType, mandatory }) {
  const changes = {};
  if (name !== field.name) changes.name = name;
  if (dataType !== field.dataType) changes.dataType = dataType;
  const markAfterOptions = dataType === 'L' && mandatory && !(field.mandatory && field.dataType === 'L');
  if (markAfterOptions) {
    if (field.mandatory) changes.mandatory = false;
  } else if (mandatory !== Boolean(field.mandatory)) {
    changes.mandatory = mandatory;
  }
  return { changes, markAfterOptions };
}

/**
 * Saves a list's options. When that fails after the edit cleared `mandatory` (a mandatory field turned into a
 * list), puts the field's type and `mandatory` back; `error.mandatoryCleared` says whether that restore failed too.
 * The refusal is rethrown either way.
 *
 * @param field the field with its current `updated` token
 */
async function saveOptionsOrRestore(apiFetch, ui, field, clearedMandatory, before, after) {
  try {
    await saveOptions(apiFetch, ui, field.id, before, after);
  } catch (error) {
    if (clearedMandatory) {
      error.mandatoryCleared = await updateField(apiFetch, ui, field, { dataType: field.dataType, mandatory: true })
        .then(() => false, () => true);
    }
    throw error;
  }
}

export default function CustomFieldsSettingsPage() {
  const ui = useUI();
  const tMenu = useMenuLabel();
  const { capabilities } = useAuth();
  const allowed = canManageCustomFields(capabilities);
  const apiFetch = useApiFetch(NEO_BASE);

  const [targets, setTargets] = useState([]);
  const [fields, setFields] = useState([]);
  const [selectedSpec, setSelectedSpec] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(CLOSED_DIALOG);
  const [dialogOptions, setDialogOptions] = useState(NO_OPTIONS);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [optionsError, setOptionsError] = useState('');
  // Bumped on every open/close: a response for a dialog that is no longer the open one is dropped.
  const dialogRequest = useRef(0);
  const [confirm, setConfirm] = useState(null);

  useSetPageMeta({
    title: ui('customFieldsTitle'),
    breadcrumb: `${tMenu('Settings')} / ${ui('customFieldsTitle')}`,
  });

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      // A field defined on a window without the tab (only through the API) is not listed: no user could see it.
      const [nextTargets, nextFields] = await Promise.all([
        listTargets(apiFetch, ui).then(keepTargetsWithTab), listFields(apiFetch, ui),
      ]);
      setTargets(nextTargets);
      setFields(nextFields);
      setSelectedSpec(current => (nextTargets.some(target => target.spec === current) ? current : nextTargets[0]?.spec ?? null));
      return nextFields;
    } catch (error) {
      setLoadError(error.message || ui('customFieldsLoadFailed'));
      return null;
    } finally {
      setLoading(false);
    }
  }, [apiFetch, ui]);

  useEffect(() => { if (allowed) load(); }, [allowed, load]);

  const groups = useMemo(() => groupTargets(targets, MENU_ENTRY_BY_SPEC, tMenu), [targets, tMenu]);
  const windows = useMemo(() => groups.flatMap(group => group.windows), [groups]);
  const selectedWindow = windows.find(window => window.spec === selectedSpec) ?? null;
  const activeCountBySpecId = useMemo(() => {
    const counts = new Map();
    for (const field of fields) {
      if (field.active) counts.set(field.specId, (counts.get(field.specId) ?? 0) + 1);
    }
    return counts;
  }, [fields]);
  const windowFields = useMemo(
    () => (selectedWindow ? sortFields(fields.filter(field => field.specId === selectedWindow.specId)) : []),
    [fields, selectedWindow],
  );

  /** Runs a write, reloads, and reports the backend's refusal as a toast. */
  const run = async (action, successKey) => {
    setBusy(true);
    try {
      await action();
      if (successKey) toast.success(ui(successKey));
      return true;
    } catch (error) {
      toast.error(ui('customFieldsSaveFailed'), { description: error.message });
      return false;
    } finally {
      await load();
      setBusy(false);
    }
  };

  const openCreate = () => {
    dialogRequest.current += 1;
    setDialogError('');
    setOptionsError('');
    setDialogOptions(NO_OPTIONS);
    setOptionsLoading(false);
    setDialog({ open: true, field: null });
  };

  /**
   * Shows `field` in the dialog with its options as the backend holds them. Save stays blocked while they
   * load, and for a list when they failed to (`optionsError`): diffing against an empty list would recreate them.
   */
  const showInDialog = async field => {
    const request = ++dialogRequest.current;
    setOptionsError('');
    setDialogOptions(NO_OPTIONS);
    setDialog({ open: true, field });
    // Loaded whatever the stored type: a field that was a list keeps its options in the backend, and switching
    // it back to a list must show and diff against them, not create colliding ones.
    setOptionsLoading(true);
    try {
      const options = await listOptions(apiFetch, ui, field.id);
      if (request === dialogRequest.current) setDialogOptions(options);
    } catch (error) {
      if (request === dialogRequest.current) setOptionsError(error.message || ui('customFieldsOptionsLoadFailed'));
    } finally {
      if (request === dialogRequest.current) setOptionsLoading(false);
    }
  };

  const openEdit = field => {
    setDialogError('');
    return showInDialog(field);
  };

  const retryOptions = () => dialog.field && showInDialog(dialog.field);

  const closeDialog = () => {
    dialogRequest.current += 1;
    setDialog(CLOSED_DIALOG);
  };

  /**
   * After a failed edit some writes may have gone through (a new `updated`, options already created). The
   * dialog is reloaded from the backend so the next save diffs against what is stored, not the stale draft.
   */
  const reloadDialog = async (fieldId, freshFields, saveError) => {
    const fresh = freshFields?.find(item => item.id === fieldId);
    if (fresh) {
      await showInDialog(fresh);
      return;
    }
    // The reload failed or the field is gone: the dialog cannot be trusted, so the save error moves to a toast.
    closeDialog();
    toast.error(ui('customFieldsSaveFailed'), { description: saveError });
  };

  /** Writes the dialog's values: an update of `field` when given, otherwise a new field. */
  const saveDialogValues = async (field, { name, dataType, options, mandatory = false }) => {
    if (!field) {
      await createField(apiFetch, ui, {
        specId: selectedWindow.specId, name, dataType, sequenceNumber: nextSequence(windowFields), options, mandatory,
      });
      toast.success(ui('customFieldsCreated', { name }));
      return;
    }
    const { changes, markAfterOptions } = editChanges(field, { name, dataType, mandatory });
    const updated = Object.keys(changes).length ? await updateField(apiFetch, ui, field, changes) : null;
    const updatedToken = updated?.updated ?? field.updated;
    if (dataType === 'L') {
      const current = { ...field, updated: updatedToken };
      await saveOptionsOrRestore(apiFetch, ui, current, changes.mandatory === false, dialogOptions, options);
    }
    if (markAfterOptions) {
      await updateField(apiFetch, ui, { ...field, updated: updatedToken }, { mandatory: true });
    }
    toast.success(ui('customFieldsUpdated', { name }));
  };

  const submitDialog = async (values) => {
    if (!selectedWindow) return;
    const { field } = dialog;
    const { name } = values;
    setBusy(true);
    setDialogError('');
    let saveError = '';
    try {
      await saveDialogValues(field, values);
      // Tracking never turns a saved definition into an error.
      try {
        const event = buildObservabilityEvent(OBSERVABILITY_EVENTS.CUSTOM_FIELD_DEFINITION_SAVED, {
          operation: field ? 'update' : 'create', specName: selectedWindow.spec, type: values.dataType,
        });
        Promise.resolve(track(event.name, event.properties)).catch(() => {});
      } catch { /* ignored: telemetry only */ }
      closeDialog();
    } catch (error) {
      saveError = error.message || ui('customFieldsSaveFailed');
      setDialogError(saveError);
      if (error.partialCreate) toast.error(ui('customFieldsPartiallyCreated', { name }), { description: error.message });
      if (error.mandatoryCleared) toast.error(ui('customFieldsMandatoryCleared', { name }), { description: error.message });
    } finally {
      const freshFields = await load();
      if (saveError && field) await reloadDialog(field.id, freshFields, saveError);
      setBusy(false);
    }
  };

  const move = (index, offset) => {
    const neighbour = windowFields[index + offset];
    if (!neighbour) return;
    run(() => swapOrder(apiFetch, ui, windowFields[index], neighbour));
  };

  const askDeactivate = field => setConfirm({
    title: ui('customFieldsDeactivateTitle', { name: field.name }),
    description: ui('customFieldsDeactivateDescription'),
    label: ui('customFieldsDeactivate'),
    variant: 'default',
    action: () => updateField(apiFetch, ui, field, { active: false }),
    successKey: 'customFieldsDeactivated',
  });

  const reactivate = field => run(() => updateField(apiFetch, ui, field, { active: true }), 'customFieldsReactivated');

  /**
   * Deleting. With `valueCount` (ETP-6588) the page knows: a field with values is never offered for deletion
   * (only deactivation), one with none gets a plain confirmation. Without it (backend before ETP-6588) the page
   * cannot tell, and the backend deletes the values with the field: the dialog says so and offers deactivation.
   */
  const askDelete = field => {
    const known = field.valueCount !== null && field.valueCount !== undefined;
    setConfirm({
      title: ui('customFieldsDeleteTitle', { name: field.name }),
      description: ui(known ? 'customFieldsDeleteEmptyDescription' : 'customFieldsDeleteDescription'),
      label: ui('delete'),
      variant: 'destructive',
      action: () => deleteField(apiFetch, ui, field),
      successKey: 'customFieldsDeleted',
      alternative: !known && field.active ? {
        label: ui('customFieldsDeactivateInstead'),
        action: () => updateField(apiFetch, ui, field, { active: false }),
        successKey: 'customFieldsDeactivated',
      } : null,
    });
  };

  const confirmAction = async (choice = confirm) => {
    const ok = await run(choice.action, choice.successKey);
    if (ok) setConfirm(null);
  };

  if (capabilities == null) {
    return <div className="p-6" data-testid="CustomFieldsSettingsPage__pending"><Skeleton className="h-24 w-full" data-testid="Skeleton__cf6589" /></div>;
  }
  if (!allowed) {
    return (
      <div className="p-6" data-testid="CustomFieldsSettingsPage">
        <StatusCard testId="CustomFieldsSettingsPage__noAccess" className="gap-2 py-16" data-testid="StatusCard__cf6589">
          <ShieldWarningIcon className="mb-2 h-10 w-10 text-muted-foreground/40" data-testid="ShieldWarningIcon__cf6589" />
          <h3 className="text-lg font-medium text-foreground">{ui('customFieldsNoAccessTitle')}</h3>
          <p className="text-sm text-muted-foreground">{ui('customFieldsNoAccessMessage')}</p>
        </StatusCard>
      </div>
    );
  }

  const typeChoice = type => TYPE_CHOICES.find(choice => choice.type === type);

  let fieldsContent;
  if (loading && !fields.length) {
    fieldsContent = (
      <div className="space-y-2 p-4" data-testid="CustomFieldsSettingsPage__loading">
        <Skeleton className="h-12 w-full" data-testid="Skeleton__cf6589" />
        <Skeleton className="h-12 w-full" data-testid="Skeleton__cf6589" />
      </div>
    );
  } else if (!windowFields.length) {
    fieldsContent = (
      <div className="px-6 py-16 text-center" data-testid="CustomFieldsSettingsPage__empty">
        <TextboxIcon className="mx-auto mb-4 h-12 w-12 text-muted-foreground/40" data-testid="TextboxIcon__cf6589" />
        <h3 className="text-lg font-medium">{ui('customFieldsEmptyTitle', { window: selectedWindow?.fullLabel ?? '' })}</h3>
        <p className="mx-auto mb-4 max-w-md text-sm text-muted-foreground">{ui('customFieldsEmptyDescription')}</p>
        <Button onClick={openCreate} disabled={busy || !selectedWindow} data-testid="CustomFieldsSettingsPage__createFirst">
          <PlusIcon className="mr-2 h-4 w-4" data-testid="PlusIcon__cf6589" />{ui('customFieldsCreateFirst')}
        </Button>
      </div>
    );
  } else {
    fieldsContent = (
      <ul className="divide-y" data-testid="CustomFieldsSettingsPage__fields">
        {windowFields.map((field, index) => {
          const choice = typeChoice(field.dataType);
          const TypeIcon = choice?.Icon;
          return (
            <li
              key={field.id}
              className={`flex items-center gap-3 px-4 py-3 ${field.active ? '' : 'bg-muted/30'}`}
              data-testid="CustomFieldsSettingsPage__field">
              <div className="flex shrink-0 flex-col">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  disabled={busy || index === 0}
                  aria-label={ui('customFieldsMoveUpField', { name: field.name })}
                  title={ui('customFieldsMoveUp')}
                  onClick={() => move(index, -1)}
                  data-testid="CustomFieldsSettingsPage__moveUp"><ArrowUpIcon className="h-3.5 w-3.5" data-testid="ArrowUpIcon__cf6589" /></Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  disabled={busy || index === windowFields.length - 1}
                  aria-label={ui('customFieldsMoveDownField', { name: field.name })}
                  title={ui('customFieldsMoveDown')}
                  onClick={() => move(index, 1)}
                  data-testid="CustomFieldsSettingsPage__moveDown"><ArrowDownIcon className="h-3.5 w-3.5" data-testid="ArrowDownIcon__cf6589" /></Button>
              </div>
              <div className={`flex min-w-0 flex-1 items-center gap-3 ${field.active ? '' : 'opacity-60'}`}>
                {TypeIcon && <TypeIcon className="h-5 w-5 shrink-0 text-muted-foreground" data-testid="TypeIcon__cf6589" />}
                <div className="min-w-0">
                  <p className="truncate font-medium">{field.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {choice ? ui(choice.labelKey) : ui('customFieldsTypeUnknown', { type: field.dataType })}
                    {hasValues(field) && <span className="ml-1" data-testid="CustomFieldsSettingsPage__valueCount">{ui(field.valueCount === 1 ? 'customFieldsValueCountOne' : 'customFieldsValueCount', { count: field.valueCount })}</span>}
                  </p>
                </div>
                {field.mandatory && <Badge variant="secondary" data-testid="CustomFieldsSettingsPage__mandatory">{ui('customFieldsMandatory')}</Badge>}
                {!field.active && <Badge variant="outline" data-testid="CustomFieldsSettingsPage__inactive">{ui('inactive')}</Badge>}
              </div>
              {!field.active && (
                <Button variant="outline" size="sm" disabled={busy} onClick={() => reactivate(field)} data-testid="CustomFieldsSettingsPage__reactivate">
                  <EyeIcon className="mr-1.5 h-4 w-4" data-testid="EyeIcon__cf6589" />{ui('customFieldsReactivate')}
                </Button>
              )}
              <DropdownMenu data-testid="DropdownMenu__cf6589">
                <DropdownMenuTrigger asChild data-testid="DropdownMenuTrigger__cf6589">
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={busy}
                    aria-label={ui('customFieldsActions', { name: field.name })}
                    data-testid="CustomFieldsSettingsPage__actions"><DotsThreeIcon className="h-4 w-4" data-testid="DotsThreeIcon__cf6589" /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" data-testid="DropdownMenuContent__cf6589">
                  <DropdownMenuItem onClick={() => openEdit(field)} data-testid="CustomFieldsSettingsPage__edit">
                    <PencilSimpleIcon className="mr-2 h-4 w-4" data-testid="PencilSimpleIcon__cf6589" />{ui('edit')}
                  </DropdownMenuItem>
                  {field.active ? (
                    <DropdownMenuItem onClick={() => askDeactivate(field)} data-testid="CustomFieldsSettingsPage__deactivate">
                      <EyeSlashIcon className="mr-2 h-4 w-4" data-testid="EyeSlashIcon__cf6589" />{ui('customFieldsDeactivate')}
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onClick={() => reactivate(field)} data-testid="CustomFieldsSettingsPage__reactivateItem">
                      <EyeIcon className="mr-2 h-4 w-4" data-testid="EyeIcon__cf6589" />{ui('customFieldsReactivate')}
                    </DropdownMenuItem>
                  )}
                  {!hasValues(field) && (
                    <>
                      <DropdownMenuSeparator data-testid="DropdownMenuSeparator__cf6589" />
                      <DropdownMenuItem className="text-destructive" onClick={() => askDelete(field)} data-testid="CustomFieldsSettingsPage__delete">
                        <TrashIcon className="mr-2 h-4 w-4" data-testid="TrashIcon__cf6589" />{ui('delete')}
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="h-full space-y-6 overflow-y-auto p-6" data-testid="CustomFieldsSettingsPage">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">{ui('customFieldsTitle')}</h2>
          <p className="max-w-3xl text-muted-foreground">{ui('customFieldsDescription')}</p>
        </div>
        <Button
          variant="outline"
          size="icon"
          onClick={load}
          disabled={loading || busy}
          aria-label={ui('refresh')}
          title={ui('refresh')}
          data-testid="CustomFieldsSettingsPage__refresh"><ArrowsClockwiseIcon className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} data-testid="ArrowsClockwiseIcon__cf6589" /></Button>
      </div>

      {loadError && !targets.length ? (
        <StatusCard testId="CustomFieldsSettingsPage__error" className="gap-3 py-12" data-testid="StatusCard__cf6589">
          <p className="text-sm text-muted-foreground">{loadError}</p>
          <Button variant="outline" onClick={load} data-testid="CustomFieldsSettingsPage__retry">{ui('retry')}</Button>
        </StatusCard>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
          <Card className="self-start" data-testid="CustomFieldsSettingsPage__windows">
            <CardContent className="p-2" data-testid="CardContent__cf6589">
              <p className="px-2 pb-2 pt-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{ui('customFieldsWindows')}</p>
              {loading && !targets.length && <div className="space-y-2 p-2"><Skeleton className="h-8 w-full" data-testid="Skeleton__cf6589" /><Skeleton className="h-8 w-full" data-testid="Skeleton__cf6589" /></div>}
              {!loading && !targets.length && <p className="px-2 py-4 text-sm text-muted-foreground">{ui('customFieldsNoWindows')}</p>}
              <nav aria-label={ui('customFieldsWindows')}>
                {groups.map(group => (
                  <div key={group.group || 'other'} className="mb-2">
                    <p className="px-2 py-1 text-xs text-muted-foreground">{group.label || ui('customFieldsOtherWindows')}</p>
                    {group.windows.map(window => {
                      const selected = window.spec === selectedSpec;
                      const count = activeCountBySpecId.get(window.specId) ?? 0;
                      return (
                        <button
                          key={window.spec}
                          type="button"
                          aria-current={selected ? 'page' : undefined}
                          onClick={() => setSelectedSpec(window.spec)}
                          className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors ${selected ? 'bg-primary/10 font-medium text-primary' : 'hover:bg-muted'}`}
                          data-testid={`CustomFieldsSettingsPage__window-${window.spec}`}>
                          <span className="truncate">{window.label}</span>
                          {count > 0 && <Badge variant="secondary" className="shrink-0" aria-label={ui('customFieldsCount', { count })} data-testid="Badge__cf6589">{count}</Badge>}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </nav>
            </CardContent>
          </Card>

          <Card className="self-start" data-testid="CustomFieldsSettingsPage__panel">
            <div className="flex items-center justify-between gap-4 border-b px-4 py-3">
              <div className="min-w-0">
                <h3 className="truncate text-lg font-semibold">{selectedWindow?.fullLabel ?? ''}</h3>
                <p className="text-sm text-muted-foreground">{ui('customFieldsPanelDescription')}</p>
              </div>
              {windowFields.length > 0 && (
                <Button onClick={openCreate} disabled={busy || !selectedWindow} data-testid="CustomFieldsSettingsPage__create">
                  <PlusIcon className="mr-2 h-4 w-4" data-testid="PlusIcon__cf6589" />{ui('customFieldsNew')}
                </Button>
              )}
            </div>
            <CardContent className="p-0" data-testid="CardContent__cf6589">{fieldsContent}</CardContent>
          </Card>
        </div>
      )}

      <CustomFieldDialog
        open={dialog.open}
        field={dialog.field}
        initialOptions={dialogOptions}
        optionsLoading={optionsLoading}
        optionsError={optionsError}
        onRetryOptions={retryOptions}
        windowLabel={selectedWindow?.fullLabel ?? ''}
        saving={busy}
        error={dialogError}
        onCancel={closeDialog}
        onSubmit={submitDialog}
        data-testid="CustomFieldDialog__cf6589" />
      {confirm && (
        <ConfirmDialog
          open
          title={confirm.title}
          description={confirm.description}
          confirmLabel={confirm.label}
          variant={confirm.variant}
          loading={busy}
          onOpenChange={open => { if (!open) setConfirm(null); }}
          onConfirm={() => confirmAction()}
          data-testid="ConfirmDialog__cf6589">
          {confirm.alternative && (
            <div className="rounded-md border bg-muted/40 p-3 text-sm" data-testid="CustomFieldsSettingsPage__deleteAlternative">
              <p className="mb-2 text-muted-foreground">{ui('customFieldsDeactivateInsteadHint')}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => confirmAction(confirm.alternative)}
                data-testid="CustomFieldsSettingsPage__deactivateInstead">
                <EyeSlashIcon className="mr-1.5 h-4 w-4" data-testid="EyeSlashIcon__cf6589" />{confirm.alternative.label}
              </Button>
            </div>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
