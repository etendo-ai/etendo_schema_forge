import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownIcon, ArrowUpIcon, CalendarBlankIcon, CircleNotchIcon, HashIcon, ListBulletsIcon, PlusIcon, TextTIcon, XIcon,
} from '@phosphor-icons/react';
import { useUI } from '@/i18n';
import { CopyButton } from '@/components/ui/copy-button.jsx';
import { Button } from '@/components/ui/button';
import { PopupButton, PopupCloseButton, PopupFooter } from '@/components/contract-ui/PopupButton.jsx';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { nextOptionId } from '@/components/contract-ui/ActionChoiceModal';
import { MAX_NAME_LENGTH, hasValues } from './customFieldsApi.js';

/** The four types, in the order the dialog offers them, with their icon and copy keys. */
export const TYPE_CHOICES = Object.freeze([
  { type: 'T', Icon: TextTIcon, labelKey: 'customFieldsTypeText', hintKey: 'customFieldsTypeTextHint' },
  { type: 'N', Icon: HashIcon, labelKey: 'customFieldsTypeNumber', hintKey: 'customFieldsTypeNumberHint' },
  { type: 'D', Icon: CalendarBlankIcon, labelKey: 'customFieldsTypeDate', hintKey: 'customFieldsTypeDateHint' },
  { type: 'L', Icon: ListBulletsIcon, labelKey: 'customFieldsTypeList', hintKey: 'customFieldsTypeListHint' },
]);
const TYPE_IDS = TYPE_CHOICES.map(({ type }) => ({ id: type }));

// Stable default: a fresh `[]` per render would re-run the reset effect below on every render (a loop).
const NO_OPTIONS = Object.freeze([]);

let draftSequence = 0;
const draftKey = () => {
  draftSequence += 1;
  return `draft-${draftSequence}`;
};

/** The options as the editor holds them: a stable `key` per row, the backend `id` when the option exists. */
function toDrafts(options) {
  return (options ?? []).map(option => ({ key: option.id ?? draftKey(), id: option.id, name: option.name ?? '' }));
}

/**
 * Create / edit dialog of a custom field (ETP-6589): name, the type chosen up front as four cards, and for a
 * list an inline editor of its options (add, rename, reorder, remove). ETP-6693: a "Mandatory" switch, with a hint
 * that records already saved are not filled in automatically. The page owns the requests; this
 * component only collects the draft and shows the backend's refusal (`error`) when the save fails.
 */
export default function CustomFieldDialog({
  open, field = null, initialOptions = NO_OPTIONS, optionsLoading = false, optionsError = '', windowLabel = '', saving = false,
  error = '', onCancel, onSubmit, onRetryOptions,
}) {
  const ui = useUI();
  const [name, setName] = useState('');
  const [dataType, setDataType] = useState('T');
  const [mandatory, setMandatory] = useState(false);
  const [options, setOptions] = useState([]);
  const [touched, setTouched] = useState(false);
  const lastOptionRef = useRef(null);
  const focusNewOption = useRef(false);

  useEffect(() => {
    if (!open) return;
    setName(field?.name ?? '');
    setDataType(field?.dataType ?? 'T');
    setMandatory(field?.mandatory === true);
    setTouched(false);
  }, [open, field]);

  useEffect(() => {
    if (!open) return;
    const drafts = toDrafts(initialOptions);
    setOptions(drafts.length ? drafts : [{ key: draftKey(), name: '' }]);
  }, [open, initialOptions]);

  useEffect(() => {
    if (focusNewOption.current) {
      focusNewOption.current = false;
      lastOptionRef.current?.focus();
    }
  }, [options.length]);

  const filledOptions = options.filter(option => option.name.trim());
  const nameMissing = !name.trim();
  const optionsMissing = dataType === 'L' && filledOptions.length === 0;
  const invalid = nameMissing || optionsMissing;

  const updateOption = (key, value) => setOptions(current => current.map(option => (
    option.key === key ? { ...option, name: value } : option)));
  const removeOption = key => setOptions(current => current.filter(option => option.key !== key));
  const moveOption = (index, offset) => setOptions(current => {
    const next = [...current];
    const [moved] = next.splice(index, 1);
    next.splice(index + offset, 0, moved);
    return next;
  });
  const addOption = () => {
    focusNewOption.current = true;
    setOptions(current => [...current, { key: draftKey(), name: '' }]);
  };

  const submit = event => {
    event.preventDefault();
    if (dataType === 'L' && (optionsLoading || optionsError)) return;
    setTouched(true);
    if (invalid || saving) return;
    onSubmit({
      name: name.trim(),
      dataType,
      mandatory,
      options: dataType === 'L' ? filledOptions.map(({ id, name: label }) => ({ id, name: label.trim() })) : [],
    });
  };

  // ETP-6588 `valueCount`: the backend refuses a type change once records hold values, so the cards lock and
  // say why. Without the count (older backend) they stay open and the backend's 422 is shown on save.
  const typeLocked = hasValues(field);
  const typeCards = useRef({});

  /** WAI-ARIA radio group: one tab stop, arrows/Home/End move and select (wrapping); a locked type does not move. */
  const onTypeKeyDown = event => {
    const next = nextOptionId(TYPE_IDS, dataType, event.key);
    if (!next) return;
    event.preventDefault();
    if (typeLocked) return;
    setDataType(next);
    typeCards.current[next]?.focus();
  };
  const title = field ? ui('customFieldsEditTitle') : ui('customFieldsCreateTitle');
  const description = windowLabel ? ui('customFieldsDialogDescription', { window: windowLabel }) : '';

  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !saving) onCancel(); }} data-testid="Dialog__cf6589">
      <DialogContent className="sm:max-w-lg" hideClose data-testid="CustomFieldDialog">
        <PopupCloseButton onClick={() => { if (!saving) onCancel(); }} data-testid="CustomFieldDialog__close" />
        <form onSubmit={submit} noValidate>
          <DialogHeader data-testid="DialogHeader__cf6589">
            <DialogTitle data-testid="DialogTitle__cf6589">{title}</DialogTitle>
            {description && <DialogDescription data-testid="DialogDescription__cf6589">{description}</DialogDescription>}
          </DialogHeader>
          <div className="grid gap-5 py-4">
            <div className="grid gap-2">
              <Label htmlFor="custom-field-name" data-testid="Label__cf6589">{ui('customFieldsName')}</Label>
              <Input
                id="custom-field-name"
                value={name}
                maxLength={MAX_NAME_LENGTH}
                autoFocus
                placeholder={ui('customFieldsNamePlaceholder')}
                aria-invalid={touched && nameMissing}
                onChange={event => setName(event.target.value)}
                data-testid="CustomFieldDialog__name" />
              {touched && nameMissing && <p className="text-xs text-destructive">{ui('customFieldsNameRequired')}</p>}
            </div>
            {field?.searchKey && (
              <div className="grid gap-2">
                <Label htmlFor="custom-field-code" data-testid="CustomFieldDialog__codeLabel">{ui('customFieldsCode')}</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="custom-field-code"
                    value={field.searchKey}
                    readOnly
                    className="font-mono"
                    onFocus={event => event.target.select()}
                    data-testid="CustomFieldDialog__code" />
                  <CopyButton value={field.searchKey} data-testid="CustomFieldDialog__copyCode" />
                </div>
                <p className="text-xs text-muted-foreground">{ui('customFieldsCodeHint')}</p>
              </div>
            )}
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">{ui('customFieldsType')}</legend>
              <div role="radiogroup" aria-label={ui('customFieldsType')} onKeyDown={onTypeKeyDown} className="grid grid-cols-2 gap-2">
                {TYPE_CHOICES.map(({ type, Icon, labelKey, hintKey }) => {
                  const selected = dataType === type;
                  return (
                    // popup-button-ok: type picker card (radio), body content
                    <button
                      key={type}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      ref={node => { typeCards.current[type] = node; }}
                      tabIndex={selected ? 0 : -1}
                      disabled={typeLocked && !selected}
                      onClick={() => setDataType(type)}
                      className={`flex items-start gap-3 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${selected ? 'border-primary bg-primary/5' : 'hover:bg-muted/50 disabled:hover:bg-transparent'}`}
                      data-testid={`CustomFieldDialog__type-${type}`}>
                      <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${selected ? 'text-primary' : 'text-muted-foreground'}`} data-testid="Icon__cf6589" />
                      <span>
                        <span className="block text-sm font-medium">{ui(labelKey)}</span>
                        <span className="block text-xs text-muted-foreground">{ui(hintKey)}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {typeLocked && (
                <p className="text-xs text-muted-foreground" data-testid="CustomFieldDialog__typeLocked">
                  {ui(field.valueCount === 1 ? 'customFieldsTypeLockedHintOne' : 'customFieldsTypeLockedHint', { count: field.valueCount })}
                </p>
              )}
              {field && !typeLocked && <p className="text-xs text-muted-foreground">{ui('customFieldsTypeChangeHint')}</p>}
            </fieldset>
            {dataType === 'L' && (
              <div className="grid gap-2" data-testid="CustomFieldDialog__options">
                <Label data-testid="Label__cf6589">{ui('customFieldsOptions')}</Label>
                {optionsLoading && (
                  <p className="flex items-center text-sm text-muted-foreground"><CircleNotchIcon className="mr-2 h-4 w-4 animate-spin" data-testid="CircleNotchIcon__cf6589" />{ui('customFieldsLoading')}</p>
                )}
                {!optionsLoading && optionsError && (
                  <div className="grid justify-items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert" data-testid="CustomFieldDialog__optionsError">
                    <span>{optionsError}</span>
                    {onRetryOptions && (
                      // popup-button-ok: inline retry link inside the options body
                      <Button type="button" variant="outline" size="sm" onClick={onRetryOptions} data-testid="CustomFieldDialog__optionsRetry">{ui('retry')}</Button>
                    )}
                  </div>
                )}
                {!optionsLoading && !optionsError && (
                  <ol className="grid gap-2">
                    {options.map((option, index) => (
                      <li key={option.key} className="flex items-center gap-1.5">
                        <Input
                          ref={index === options.length - 1 ? lastOptionRef : undefined}
                          value={option.name}
                          maxLength={MAX_NAME_LENGTH}
                          placeholder={ui('customFieldsOptionPlaceholder', { number: index + 1 })}
                          aria-label={ui('customFieldsOptionLabel', { number: index + 1 })}
                          onChange={event => updateOption(option.key, event.target.value)}
                          onKeyDown={event => {
                            if (event.key === 'Enter') { event.preventDefault(); addOption(); }
                          }}
                          data-testid="CustomFieldDialog__option" />
                        {/* popup-button-ok: option reorder icon button, body content */}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 shrink-0"
                          disabled={index === 0}
                          aria-label={ui('customFieldsMoveUp')}
                          title={ui('customFieldsMoveUp')}
                          onClick={() => moveOption(index, -1)}
                          data-testid="CustomFieldDialog__optionUp"><ArrowUpIcon className="h-4 w-4" data-testid="ArrowUpIcon__cf6589" /></Button>
                        {/* popup-button-ok: option reorder icon button, body content */}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 shrink-0"
                          disabled={index === options.length - 1}
                          aria-label={ui('customFieldsMoveDown')}
                          title={ui('customFieldsMoveDown')}
                          onClick={() => moveOption(index, 1)}
                          data-testid="CustomFieldDialog__optionDown"><ArrowDownIcon className="h-4 w-4" data-testid="ArrowDownIcon__cf6589" /></Button>
                        {/* popup-button-ok: option icon button, body content */}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
                          disabled={options.length === 1}
                          aria-label={ui('customFieldsRemoveOption')}
                          title={ui('customFieldsRemoveOption')}
                          onClick={() => removeOption(option.key)}
                          data-testid="CustomFieldDialog__optionRemove"><XIcon className="h-4 w-4" data-testid="XIcon__cf6589" /></Button>
                      </li>
                    ))}
                  </ol>
                )}
                <div>
                  {/* popup-button-ok: add-option row control in the body */}
                  <Button type="button" variant="outline" size="sm" onClick={addOption} disabled={optionsLoading} data-testid="CustomFieldDialog__addOption">
                    <PlusIcon className="mr-1.5 h-4 w-4" data-testid="PlusIcon__cf6589" />{ui('customFieldsAddOption')}
                  </Button>
                </div>
                {touched && optionsMissing && <p className="text-xs text-destructive">{ui('customFieldsOptionsRequired')}</p>}
              </div>
            )}
            <div className="grid gap-1.5" data-testid="CustomFieldDialog__mandatoryRow">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="custom-field-mandatory" data-testid="Label__cf6693">{ui('customFieldsMandatory')}</Label>
                <Switch
                  id="custom-field-mandatory"
                  checked={mandatory}
                  onCheckedChange={setMandatory}
                  aria-describedby="custom-field-mandatory-hint"
                  data-testid="CustomFieldDialog__mandatory" />
              </div>
              <p id="custom-field-mandatory-hint" className="text-xs text-muted-foreground" data-testid="CustomFieldDialog__mandatoryHint">
                {ui('customFieldsMandatoryHint')}
              </p>
            </div>
            {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert" data-testid="CustomFieldDialog__error">{error}</p>}
          </div>
          <PopupFooter data-testid="DialogFooter__cf6589">
            <PopupButton variant="secondary" onClick={onCancel} disabled={saving} data-testid="CustomFieldDialog__cancel">{ui('cancel')}</PopupButton>
            <PopupButton
              type="submit"
              loading={saving}
              disabled={dataType === 'L' && (optionsLoading || Boolean(optionsError))}
              icon={saving ? <CircleNotchIcon className="h-5 w-5 animate-spin" data-testid="CircleNotchIcon__cf6589" /> : null}
              labelOnly={!saving}
              data-testid="CustomFieldDialog__submit">
              {field ? ui('saveChanges') : ui('customFieldsCreate')}
            </PopupButton>
          </PopupFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
