import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { createQueryKey, useOptionalDataCache } from '@etendo-ai/app-shell-core/data';
import { useLocaleSwitch, useUI } from '@/i18n';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { NEO_BASE } from '@/lib/neoWebhookClient.js';
import { Button } from '@/components/ui/button';
import { EntityForm } from '@/components/contract-ui/EntityForm.jsx';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard.js';
import { readRecordFields, writeRecordFields } from '@/pages/custom-fields/customFieldsApi.js';
import { track } from '@/lib/observability.js';
import { OBSERVABILITY_EVENTS, buildObservabilityEvent } from '@/lib/observability/events.js';
import {
  buildWritePayload, changedKeys, formData, keepUnchangedDrafts, sortedDefinitions, storedValues, textFieldsAtLimit,
  toFormFields,
} from './customFieldsRecord.js';

/**
 * ETP-6590 — generic "Custom fields" tab of a window's detail: the custom fields an administrator defined for the
 * window in Settings › Custom fields (ETP-6589), with this record's values (ETP-6588). Emitted by the generator
 * for `window.customFields` as a 'tab'-placement custom tab gated by the `customFields` capability, so a session
 * without it never mounts this component (DetailView → splitCustomTabsByPlacement).
 *
 * Props (DetailView passes the record props to every tab-placement custom component; see AttachmentsTab):
 *   recordId, data, isNew   - the record. A new record has no id to read against: the tab is hidden until the
 *                             record is saved (static `hiddenWhileNew`, read by DetailView) and renders nothing.
 *   spec, entity            - the window's spec and its header entity (DetailView's `entity`): both calls go
 *                             through the record's own window (`/<spec>/<entity>/<id>?attrValues=true`), so access
 *                             follows that window and never needs the Settings window (ETP-6747).
 *   tableName, config       - accepted for the generator's item shape; the record calls need only spec + entity.
 *   accessReadOnly          - the role only reads the window: the values are shown, never editable.
 *   isDocumentReadOnly      - NOT used as a lock. Whether the values can change is the server's `editable`, which
 *                             applies the window's own rule (DOCUMENT / PROCESSED / NONE); a status check here
 *                             would disagree with it on processed records of windows without a draft. It only
 *                             takes part in the re-read key, so a completed/reactivated document is read again.
 *   onVisibilityChange      - called with `false` when the window has no active custom fields, so the tab hides.
 *
 * Save / discard: the values are a separate write from the header (a `PATCH` of the record carrying only its custom
 * fields, `updated` and their version), so they cannot ride
 * the header's Save. The tab keeps a local draft and shows Save / Discard while it holds edits — the shape of the
 * secondary-tab line editor in DetailView. Only the changed keys are sent (merge semantics). The draft is
 * registered with the unsaved-changes guard, so leaving the record asks first and can save it.
 *
 * Shared data cache (ETP-6747): DetailView mounts every tab-placement component when the record opens, opened or
 * not, and mounts it again on every reopen. The read goes through the record's window (`?attrValues=true`), so
 * without a cache each mount was one more GET of the record, and reopening a record no longer reused the cache
 * (contacts-cache-request-count spec). The read is a query of the app's DataProvider cache, keyed by spec and
 * record and fresh for `recordStaleTime` like the record itself: a remount reuses it and concurrent mounts share one
 * request. A re-read because the record changed (version below), Retry and the re-read after a refused save are
 * forced; a save drops the entry. Without a DataProvider every read goes to the network, as before.
 */
/** Entity of the tab's read in the shared data cache: the record's custom fields, apart from the record itself. */
const CACHE_ENTITY = 'custom-fields-record';

export default function CustomFieldsTab({
  recordId,
  data,
  isNew,
  spec,
  entity,
  accessReadOnly = false,
  isDocumentReadOnly,
  onVisibilityChange,
}) {
  const ui = useUI();
  const { locale } = useLocaleSwitch();
  const apiFetch = useApiFetch(NEO_BASE);
  const dataCache = useOptionalDataCache();
  const cacheScope = dataCache?.scope;
  const persisted = !isNew && Boolean(recordId) && recordId !== 'new';

  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [draft, setDraft] = useState({});
  const [fieldErrors, setFieldErrors] = useState({});
  const [saving, setSaving] = useState(false);
  // Answers of a previous record or of a superseded read are dropped (record navigation keeps the tab mounted).
  const requestSeq = useRef(0);

  const definitions = useMemo(() => sortedDefinitions(record), [record]);
  const stored = useMemo(() => storedValues(record, definitions), [record, definitions]);
  // The values of the last read, for `load` to tell which drafted fields the server changed meanwhile.
  const storedRef = useRef(stored);
  storedRef.current = stored;
  const fields = useMemo(() => toFormFields(definitions, locale), [definitions, locale]);
  const dirtyKeys = useMemo(() => changedKeys(stored, draft, definitions), [stored, draft, definitions]);
  const values = useMemo(() => formData(stored, draft, definitions), [stored, draft, definitions]);
  const editable = record?.editable === true && !accessReadOnly;
  // ETP-6747: a text input stops at the value column's length; a field that reached it says so.
  const atLimit = useMemo(() => (editable ? textFieldsAtLimit(fields, values) : []), [editable, fields, values]);
  const dirty = editable && dirtyKeys.length > 0;

  const cacheKey = useMemo(() => (
    dataCache?.cache && cacheScope
      ? createQueryKey({ ...cacheScope, apiBase: NEO_BASE, entity: CACHE_ENTITY, spec, filters: { entity }, recordId })
      : null
  ), [dataCache, cacheScope, spec, entity, recordId]);

  const load = useCallback(async ({ force = false } = {}) => {
    if (!persisted || !spec || !entity) return;
    const seq = ++requestSeq.current;
    setLoading(true);
    setLoadError(null);
    try {
      const read = () => readRecordFields(apiFetch, ui, spec, entity, recordId);
      const answer = cacheKey
        ? await dataCache.cache.fetchQuery({ key: cacheKey, fetcher: read, force, staleTime: dataCache.recordStaleTime })
        : await read();
      if (seq !== requestSeq.current) return;
      setRecord(answer);
      // A record the server no longer lets change keeps no draft: the user could not save it anyway. Otherwise a
      // field another writer changed meanwhile (e.g. the save was refused as stale) shows their value, not the draft.
      if (answer?.editable !== true) setDraft({});
      else {
        const before = storedRef.current;
        const after = storedValues(answer, sortedDefinitions(answer));
        setDraft(prev => keepUnchangedDrafts(prev, before, after));
      }
    } catch (error) {
      if (seq === requestSeq.current) setLoadError(error.message);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [apiFetch, ui, spec, entity, recordId, persisted, cacheKey, dataCache]);
  const reload = useCallback(() => load({ force: true }), [load]);

  // Another record: start clean.
  useEffect(() => {
    setRecord(null);
    setDraft({});
    setFieldErrors({});
    setLoadError(null);
  }, [recordId]);

  // One read per open: `load` changes only with the record (id, spec), so this runs once per record.
  useEffect(() => { load(); }, [load]);

  // Re-read when the record changes on the server after it was read (a save bumps `updated`; completing or
  // reactivating a document flips DetailView's lock), so `editable` follows the record's state. While the
  // header record is still arriving (`data` is `{}`, then the record) the version only settles: the first
  // version seen for the record is adopted without a request — that was the duplicate GET on every open.
  const version = data?.id === recordId ? `${data?.updated ?? ''}|${Boolean(isDocumentReadOnly)}` : null;
  const readVersion = useRef(null);
  useEffect(() => { readVersion.current = null; }, [recordId]);
  useEffect(() => {
    if (version === null) return;
    if (readVersion.current === null) {
      readVersion.current = version;
      return;
    }
    if (readVersion.current === version) return;
    readVersion.current = version;
    reload();
  }, [version, reload]);

  const onVisibilityChangeRef = useRef(onVisibilityChange);
  useEffect(() => { onVisibilityChangeRef.current = onVisibilityChange; });
  useEffect(() => {
    if (record) onVisibilityChangeRef.current?.(definitions.length > 0);
  }, [record, definitions.length]);

  const handleChange = useCallback((key, value) => {
    if (typeof key !== 'string' || key.endsWith('$_identifier')) return;
    setDraft(prev => ({ ...prev, [key]: value ?? '' }));
    setFieldErrors(prev => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const discard = useCallback(() => {
    setDraft({});
    setFieldErrors({});
  }, []);

  const save = useCallback(async () => {
    const values = buildWritePayload(stored, draft, definitions);
    if (Object.keys(values).length === 0) return true;
    setSaving(true);
    // Same guard as `load`: an answer that lands after the user moved to another record (or after a newer
    // read) must not overwrite what is on screen now.
    const seq = ++requestSeq.current;
    try {
      const answer = await writeRecordFields(apiFetch, ui, spec, entity, record, values);
      // The cached read is the record before this save: the next mount reads it again.
      if (cacheKey) dataCache.cache.remove(cacheKey);
      toast.success(ui('customFieldsTabSaved'));
      // Tracking never turns a saved record into an error.
      try {
        const event = buildObservabilityEvent(OBSERVABILITY_EVENTS.CUSTOM_FIELD_VALUES_SAVED, {
          specName: spec, count: Object.keys(values).length,
        });
        Promise.resolve(track(event.name, event.properties)).catch(() => {});
      } catch { /* ignored: telemetry only */ }
      if (seq !== requestSeq.current) return true;
      if (answer) setRecord(answer);
      setLoading(false);
      setDraft({});
      setFieldErrors({});
      return true;
    } catch (error) {
      if (seq !== requestSeq.current) {
        toast.error(error.message);
      } else if (error.field && definitions.some(def => def.id === error.field)) {
        setFieldErrors({ [error.field]: error.message });
      } else {
        toast.error(error.message);
        // The refusal may be the lock rule closing the record meanwhile: read `editable` again.
        reload();
      }
      return false;
    } finally {
      setSaving(false);
    }
  }, [apiFetch, ui, spec, entity, record, stored, draft, definitions, reload, cacheKey, dataCache]);

  useUnsavedChangesGuard(dirty, save);

  if (!persisted) return null;

  if (loadError && !record) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-md border border-dashed border-border p-6 text-center" data-testid="custom-fields-load-error">
        <p className="text-sm text-destructive" role="alert">{loadError}</p>
        <Button variant="outline" size="sm" onClick={reload} disabled={loading} data-testid="custom-fields-retry">
          {ui('retry')}
        </Button>
      </div>
    );
  }

  if (!record) {
    return (
      <p className="p-6 text-center text-sm text-muted-foreground" aria-busy="true" data-testid="custom-fields-loading">
        {ui('customFieldsLoading')}
      </p>
    );
  }

  return (
    <div className="space-y-3" data-testid="custom-fields-tab-panel">
      {!editable && definitions.length > 0 && !accessReadOnly && (
        <p className="text-xs text-muted-foreground" data-testid="custom-fields-locked-hint">
          {ui('customFieldsTabLockedHint')}
        </p>
      )}
      <EntityForm
        entity="customFields"
        fields={fields}
        data={values}
        onChange={handleChange}
        readOnly={!editable || saving}
        layout="horizontal"
        fieldErrors={fieldErrors}
        data-testid="EntityForm__custom-fields" />
      {atLimit.map(field => (
        <p
          key={field.key}
          className="text-xs text-muted-foreground"
          role="status"
          aria-live="polite"
          data-testid={`custom-fields-at-limit-${field.key}`}>
          {ui('fieldMaxLengthReached', { field: field.label, max: field.maxLength })}
        </p>
      ))}
      {dirty && (
        <div className="flex gap-2" data-testid="custom-fields-actions">
          <Button size="sm" onClick={save} disabled={saving} data-testid="custom-fields-save">
            {saving ? ui('saving') : ui('save')}
          </Button>
          <Button variant="outline" size="sm" onClick={discard} disabled={saving} data-testid="custom-fields-discard">
            {ui('discard')}
          </Button>
        </div>
      )}
    </div>
  );
}

// Read by DetailView (isCustomTabShown): a new record has no id to read or write the values against, and
// whether the window has custom fields is only known per record, so the tab appears once the record is saved.
CustomFieldsTab.hiddenWhileNew = true;
