import { useCallback, useEffect, useState } from 'react';
import {
  ArrowClockwise, CaretLeft, CaretRight, Check, Database, Plus, SlidersHorizontal, Trash,
} from '@phosphor-icons/react';
import { createApiFetch } from '@etendo-ai/app-shell-core/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useUI } from '@/i18n';
import { useSetPageMeta } from '@/components/layout/PageMetaContext';
import {
  configurableAttributeTargetLabel,
  isConfigurableAttributeTarget,
} from './configurableAttributeTargetLabel.js';

const DEFINITION_URL = '/sws/neo/attribute-definition/attributeDefinition';
const ENUM_OPTION_URL = '/sws/neo/attribute-definition/enumOption';
const VALUE_URL = '/sws/neo/attribute-definition/attributeValue';
const TARGETS_URL = `${DEFINITION_URL}?attributeTargets=true`;
const LOGIN_URL = '/sws/login';
const TOKEN_STORAGE_KEY = 'etp5977-configurable-attributes-jwt';
const PAGE_SIZE = 25;
const VALUE_INPUT_TYPE = { N: 'number', D: 'date' };
const isRangeType = dataType => dataType === 'N' || dataType === 'D';
/** The typed value column a custom-field value is sent in; the other two go as null. */
function typedValueField(dataType, rawValue) {
  if (dataType === 'N') return { numberValue: Number(rawValue), textValue: null, dateValue: null };
  if (dataType === 'D') return { numberValue: null, textValue: null, dateValue: rawValue };
  return { numberValue: null, textValue: rawValue, dateValue: null };
}
/**
 * The workbench's own client: the shared helper OUTSIDE the app's session scope (the explicit `null`
 * scope and logout handler, as in `lib/supportSession.js`). Its credential is the bearer it obtains from
 * `/sws/login`, passed per call as `token`; a 401 clears that bearer here and never logs the app out.
 */
const workbenchFetch = createApiFetch('', () => null, null, null);

function dataOf(payload) {
  return payload?.response?.data ?? payload?.data ?? [];
}

function rowKey(recordId, definitionId) {
  return `${recordId}:${definitionId}`;
}

function errorMessage(payload, fallback) {
  const detail = payload?.error?.message
    || payload?.response?.error?.message
    || payload?.response?.message
    || payload?.message
    || payload?.error?.description;
  if (detail) return detail;
  const errors = payload?.response?.errors || payload?.errors;
  if (Array.isArray(errors) && errors.length) {
    return errors.map(error => typeof error === 'string' ? error : error?.message || error?.description).filter(Boolean).join('; ');
  }
  return fallback;
}

async function responseJson(response) {
  const bytes = await response.arrayBuffer();
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('iso-8859-1').decode(bytes);
  }
  try { return JSON.parse(text); } catch { return {}; }
}

export default function ConfigurableAttributesWorkbenchPage() {
  const ui = useUI();
  const [token, setToken] = useState(() => {
    try { return window.sessionStorage.getItem(TOKEN_STORAGE_KEY) || ''; } catch { return ''; }
  });
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [connectionStatus, setConnectionStatus] = useState(token ? 'connected' : 'disconnected');
  const [lastRequest, setLastRequest] = useState('');
  const [requestCount, setRequestCount] = useState(0);
  const [targets, setTargets] = useState([]);
  const [selectedTarget, setSelectedTarget] = useState(null);
  const [records, setRecords] = useState([]);
  const [definitions, setDefinitions] = useState([]);
  const [totalRows, setTotalRows] = useState(0);
  const [startRow, setStartRow] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [drafts, setDrafts] = useState({});
  const [filters, setFilters] = useState([]);
  const [sortDef, setSortDef] = useState('');
  const [sortDir, setSortDir] = useState('asc');
  const [showNewField, setShowNewField] = useState(false);
  const [fieldName, setFieldName] = useState('');
  const [fieldType, setFieldType] = useState('T');
  const [enumOptionText, setEnumOptionText] = useState('');

  useSetPageMeta({
    title: ui('configurableAttributesWorkbenchTitle'),
    breadcrumb: ui('configurableAttributesWorkbenchBreadcrumb'),
  });

  useEffect(() => {
    try {
      if (token) window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
      else window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {
      // The bearer remains usable in memory if browser storage is unavailable.
    }
  }, [token]);

  const clearSession = useCallback(() => {
    try { window.sessionStorage.removeItem(TOKEN_STORAGE_KEY); } catch { /* ignore unavailable storage */ }
    setToken('');
    setConnectionStatus('disconnected');
    setUsername('');
    setPassword('');
    setLastRequest('');
    setRequestCount(0);
    setTargets([]);
    setSelectedTarget(null);
    setRecords([]);
    setDefinitions([]);
    setTotalRows(0);
    setStartRow(0);
    setDrafts({});
    setError('');
    setMessage('');
    setFilters([]);
    setSortDef('');
    setSortDir('asc');
    setShowNewField(false);
    setFieldName('');
    setFieldType('T');
    setEnumOptionText('');
  }, []);

  const call = useCallback(async (path, options = {}) => {
    const method = options.method || 'GET';
    // This workbench authenticates with the legacy bearer returned by /sws/login. Never send
    // browser cookies here: an unrelated/stale cookie session changes the backend's unsafe-method
    // contract to cookie + X-Go-CSRF and rejects an otherwise valid bearer write with 403.
    // shortcut: the core sends the `token` only under the bearer scheme, so open this DEV page in a
    // browser without an app session; give it the app session instead if it ever leaves DEV.
    const response = await workbenchFetch(path, {
      ...options, credentials: 'omit', on401: 'ignore', token,
    });
    setLastRequest(`${method} ${path} · HTTP ${response.status}`);
    setRequestCount(count => count + 1);
    const payload = await responseJson(response);
    if (!response.ok || (payload?.response?.status && payload.response.status !== 0)) {
      if (response.status === 401) clearSession();
      const detail = errorMessage(payload, ui('configurableAttributesRequestFailed'));
      throw new Error(`${method} ${path} · HTTP ${response.status}: ${detail}`);
    }
    return payload;
  }, [clearSession, token, ui]);

  const connect = async event => {
    event.preventDefault();
    setConnectionStatus('connecting');
    setError('');
    try {
      const response = await workbenchFetch(LOGIN_URL, {
        method: 'POST',
        credentials: 'omit',
        on401: 'ignore',
        token: null,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const payload = await responseJson(response);
      setLastRequest(`POST ${LOGIN_URL} · HTTP ${response.status}`);
      setRequestCount(count => count + 1);
      const jwt = payload?.token ?? payload?.response?.token ?? payload?.data?.token;
      if (!response.ok || !jwt) throw new Error(errorMessage(payload, ui('configurableAttributesLoginFailed')));
      setToken(jwt);
      setUsername('');
      setPassword('');
      setConnectionStatus('connected');
    } catch (loginError) {
      setConnectionStatus('error');
      setError(loginError.message || ui('configurableAttributesRequestFailed'));
    }
  };

  const loadTargets = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const available = dataOf(await call(TARGETS_URL));
      if (!Array.isArray(available)) {
        throw new Error(ui('configurableAttributesTargetMetadataUnavailable'));
      }
      if (!available.length) throw new Error(ui('configurableAttributesNoTargets'));
      if (!available.every(isConfigurableAttributeTarget)) {
        throw new Error(ui('configurableAttributesTargetMetadataUnavailable'));
      }
      setTargets(available);
      setSelectedTarget(current => available.find(item => item.spec === current?.spec) ?? available[0]);
    } catch (loadError) {
      setTargets([]);
      setSelectedTarget(null);
      setRecords([]);
      setDefinitions([]);
      setTotalRows(0);
      setError(loadError.message || ui('configurableAttributesLoadFailed'));
    } finally {
      setLoading(false);
    }
  }, [call, ui]);

  useEffect(() => {
    if (token) loadTargets();
  }, [token, loadTargets]);

  const buildRecordParams = useCallback((offset = startRow) => {
    const params = new URLSearchParams({
      _startRow: String(offset),
      _endRow: String(offset + PAGE_SIZE - 1),
      _noCount: 'false',
    });
    const serializedFilters = filters.flatMap(filter => {
      const definition = definitions.find(item => item.id === filter.definitionId);
      if (!definition) return [];
      const condition = { definitionId: filter.definitionId };
      if (definition.dataType === 'N' || definition.dataType === 'D') {
        if (filter.min) condition.min = filter.min;
        if (filter.max) condition.max = filter.max;
      } else if (definition.dataType === 'L') {
        if (filter.equals) condition.equals = filter.equals;
      } else if (filter.prefix) {
        condition.prefix = filter.prefix;
      }
      return Object.keys(condition).length > 1 ? [condition] : [];
    });
    if (serializedFilters.length) params.set('attrFilters', JSON.stringify(serializedFilters));
    if (sortDef) {
      params.set('attrSortDef', sortDef);
      params.set('attrSortDir', sortDir);
    }
    return params;
  }, [definitions, filters, sortDef, sortDir, startRow]);

  const load = useCallback(async (offset = startRow) => {
    setLoading(true);
    setError('');
    setMessage('');
    try {
      if (!selectedTarget) return;
      const params = buildRecordParams(offset);
      params.set('attrGrid', 'true');
      const gridPayload = await call(`${selectedTarget.url}?${params}`);
      const page = gridPayload.response ?? gridPayload;
      const grid = page.attributeGrid ?? gridPayload.attributeGrid ?? {};
      const rows = dataOf(gridPayload);
      setRecords(rows);
      setTotalRows(Number(page.totalRows ?? 0));
      setDefinitions(grid.definitions ?? []);
    } catch (loadError) {
      setError(loadError.message || ui('configurableAttributesLoadFailed'));
    } finally {
      setLoading(false);
    }
  }, [buildRecordParams, call, filters, sortDef, sortDir, startRow, selectedTarget, ui]);

  useEffect(() => { if (token && selectedTarget) load(0); }, [token, selectedTarget?.spec]); // Entity changes trigger one authenticated read.

  const filtersReady = filters.every(filter => {
    const definition = definitions.find(item => item.id === filter.definitionId);
    if (!definition) return false;
    if (definition.dataType === 'N' || definition.dataType === 'D') return Boolean(filter.min || filter.max);
    if (definition.dataType === 'L') return Boolean(filter.equals);
    return Boolean(filter.prefix);
  });
  const changeTarget = targetId => {
    const next = targets.find(item => item.spec === targetId);
    if (!next) return;
    setSelectedTarget(next);
    setFilters([]);
    setSortDef('');
    setSortDir('asc');
    setStartRow(0);
    setDrafts({});
    setShowNewField(false);
    setError('');
  };
  const updateFilter = (id, key, value) => setFilters(current => current.map(filter =>
    filter.id === id ? { ...filter, [key]: value } : filter));
  const addFilter = () => setFilters(current => [...current, {
    id: crypto.randomUUID(), definitionId: '', min: '', max: '', prefix: '', equals: '',
  }]);
  const hasMore = startRow + PAGE_SIZE < totalRows;

  const applyQuery = event => {
    event?.preventDefault();
    setStartRow(0);
    load(0);
  };

  const resetQuery = async () => {
    setFilters([]);
    setSortDef('');
    setSortDir('asc');
    setStartRow(0);
    setLoading(true);
    setError('');
    setMessage('');
    try {
      if (!selectedTarget) return;
      const params = new URLSearchParams({ _startRow: '0', _endRow: String(PAGE_SIZE - 1), _noCount: 'false', attrGrid: 'true' });
      const payload = await call(`${selectedTarget.url}?${params}`);
      const response = payload.response ?? payload;
      const rows = dataOf(payload);
      setRecords(rows);
      setTotalRows(Number(response.totalRows ?? 0));
      const grid = response.attributeGrid ?? payload.attributeGrid ?? {};
      setDefinitions(grid.definitions ?? []);
    } catch (resetError) {
      setError(resetError.message || ui('configurableAttributesLoadFailed'));
    } finally {
      setLoading(false);
    }
  };

  const saveValue = async (record, definition) => {
    const key = rowKey(record.id, definition.id);
    const rawValue = drafts[key] ?? '';
    const current = record._attributes?.[definition.id] ?? null;
    if (rawValue === '' && !current) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const valueField = typedValueField(definition.dataType, rawValue);
      const body = { recordId: record.id, attributeDefinition: definition.id, ...valueField };
      await call(current
        ? `${VALUE_URL}/${current.id}`
        : VALUE_URL, {
          method: current ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(current ? { ...body, id: current.id, updated: current.updated } : body),
        });
      await load(startRow);
      setDrafts(previous => { const next = { ...previous }; delete next[key]; return next; });
      setMessage(ui('configurableAttributesValueSaved'));
    } catch (saveError) {
      setError(saveError.message || ui('configurableAttributesSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const deleteValue = async (record, definition) => {
    const key = rowKey(record.id, definition.id);
    const current = record._attributes?.[definition.id];
    if (!current) return;
    setSaving(true);
    setError('');
    try {
      await call(`${VALUE_URL}/${current.id}`, { method: 'DELETE' });
      await load(startRow);
      setDrafts(previous => { const next = { ...previous }; delete next[key]; return next; });
      setMessage(ui('configurableAttributesValueDeleted'));
    } catch (deleteError) {
      setError(deleteError.message || ui('configurableAttributesDeleteFailed'));
    } finally {
      setSaving(false);
    }
  };

  const deleteDefinition = async definition => {
    if (!window.confirm(ui('configurableAttributesConfirmDeleteDefinition', { name: definition.name }))) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      await call(`${DEFINITION_URL}/${definition.id}`, { method: 'DELETE' });
      setFilters(current => current.filter(filter => filter.definitionId !== definition.id));
      if (sortDef === definition.id) setSortDef('');
      await load(0);
      setMessage(ui('configurableAttributesDefinitionDeleted'));
    } catch (deleteError) {
      setError(deleteError.message || ui('configurableAttributesDeleteDefinitionFailed'));
    } finally {
      setSaving(false);
    }
  };

  const addField = async event => {
    event.preventDefault();
    const name = fieldName.trim();
    if (!name) return;
    const enumOptions = fieldType === 'L'
      ? [...new Set(enumOptionText.split('\n').map(value => value.trim()).filter(Boolean))]
      : [];
    if (fieldType === 'L' && (!enumOptions.length || enumOptions.some(value => value.length > 60))) {
      setError(ui('configurableAttributesEnumOptionsRequired'));
      return;
    }
    setSaving(true);
    setError('');
    try {
      const slug = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
      const searchKey = `UI_${slug.slice(0, 43)}_${Date.now()}`;
      const definitionPayload = await call(DEFINITION_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchKey,
          name,
          spec: selectedTarget.specId,
          dataType: fieldType,
          mandatory: false,
          sequenceNumber: Math.max(0, ...definitions.map(item => Number(item.sequenceNumber || 0))) + 10,
        }),
      });
      const definition = dataOf(definitionPayload)[0];
      if (!definition?.id) throw new Error(ui('configurableAttributesMissingCreatedId'));
      for (const [index, value] of enumOptions.entries()) await call(ENUM_OPTION_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attributeDefinition: definition.id, value, name: value, sequenceNumber: (index + 1) * 10 }),
      });
      setShowNewField(false);
      setFieldName('');
      setEnumOptionText('');
      await load(0);
      setMessage(ui('configurableAttributesFieldCreated'));
    } catch (createError) {
      setError(createError.message || ui('configurableAttributesFieldCreateFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="mx-auto h-full max-w-[1600px] overflow-y-auto px-6 py-8" data-testid="ConfigurableAttributesWorkbenchPage">
      <div className="mb-7 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">ETP-5977 · {ui('configurableAttributesSectionLabel')}</p>
          <h1 className="text-3xl font-semibold tracking-tight">{ui('configurableAttributesWorkbenchTitle')}</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">{ui('configurableAttributesWorkbenchDescription')}</p>
        </div>
      </div>

      <section className="mb-6 rounded-2xl border bg-card p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {token && <><Database className="h-4 w-4 text-emerald-600" data-testid="Database__fb76b0" /><span className="font-medium">{ui('configurableAttributesLiveMode')}</span><span className="text-xs text-muted-foreground">{ui('configurableAttributesRequestCount', { count: requestCount })}</span></>}
            {lastRequest && <span className="text-xs text-muted-foreground">{ui('configurableAttributesLastRequest')}: <code>{lastRequest}</code></span>}
          </div>
          {token ? <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={clearSession}
            data-testid="Button__fb76b0">{ui('configurableAttributesLogout')}</Button> : null}
        </div>
        {!token && <form onSubmit={connect} className="mt-4 grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <div className="space-y-1.5"><Label htmlFor="neo-username" data-testid="Label__fb76b0">{ui('configurableAttributesUsername')}</Label><Input
            id="neo-username"
            autoComplete="username"
            value={username}
            onChange={event => setUsername(event.target.value)}
            required
            data-testid="Input__fb76b0" /></div>
          <div className="space-y-1.5"><Label htmlFor="neo-password" data-testid="Label__fb76b0">{ui('configurableAttributesPassword')}</Label><Input
            id="neo-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={event => setPassword(event.target.value)}
            required
            data-testid="Input__fb76b0" /></div>
          <Button
            type="submit"
            disabled={connectionStatus === 'connecting'}
            data-testid="Button__fb76b0">{connectionStatus === 'connecting' ? ui('configurableAttributesConnecting') : ui('configurableAttributesConnect')}</Button>
        </form>}
        {!token && error && <p className="mt-3 text-sm text-destructive" role="alert">{error}</p>}
      </section>

      {token && <>
      <section className="mb-6 rounded-2xl border bg-card p-5 shadow-sm">
        <div className="max-w-xl space-y-1.5">
          <Label htmlFor="attribute-target-table" data-testid="Label__fb76b0">{ui('configurableAttributesTargetEntity')}</Label>
          <select id="attribute-target-table" className="h-10 w-full rounded-md border bg-background px-3 text-sm"
            value={selectedTarget?.spec ?? ''} onChange={event => changeTarget(event.target.value)} disabled={loading || !targets.length}>
            {targets.map(target => <option key={target.spec} value={target.spec}>{configurableAttributeTargetLabel(target)}</option>)}
          </select>
          {selectedTarget && <p className="text-xs text-muted-foreground">{selectedTarget.spec}/{selectedTarget.entity}</p>}
        </div>
      </section>
      <section className="mb-6 rounded-2xl border bg-card p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">{ui('configurableAttributesFieldsTitle')}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{ui('configurableAttributesFieldsDescription')}</p>
          </div>
          <Button
            type="button"
            disabled={!selectedTarget}
            onClick={() => setShowNewField(value => !value)}
            data-testid="Button__fb76b0">
            <Plus className="mr-2 h-4 w-4" data-testid="Plus__fb76b0" />{ui('configurableAttributesAddField')}
          </Button>
        </div>

        {showNewField && (
        <form onSubmit={addField} className="grid gap-3 rounded-xl border bg-muted/30 p-4 md:grid-cols-[1.3fr_0.7fr_1fr_auto] md:items-end">
            <div className="space-y-1.5"><Label htmlFor="attribute-name" data-testid="Label__fb76b0">{ui('configurableAttributesFieldName')}</Label><Input
              id="attribute-name"
              maxLength={60}
              value={fieldName}
              onChange={event => setFieldName(event.target.value)}
              placeholder={ui('configurableAttributesFieldNamePlaceholder')}
              required
              data-testid="Input__fb76b0" /></div>
            <div className="space-y-1.5"><Label htmlFor="attribute-type" data-testid="Label__fb76b0">{ui('configurableAttributesFieldType')}</Label><select id="attribute-type" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={fieldType} onChange={event => setFieldType(event.target.value)}><option value="T">{ui('configurableAttributesText')}</option><option value="N">{ui('configurableAttributesNumber')}</option><option value="D">{ui('configurableAttributesDate')}</option><option value="L">{ui('configurableAttributesEnum')}</option></select></div>
            {fieldType === 'L' && <div className="space-y-1.5 md:col-span-full"><Label htmlFor="attribute-enum-options" data-testid="Label__fb76b0">{ui('configurableAttributesEnumOptions')}</Label><textarea id="attribute-enum-options" className="min-h-24 w-full rounded-md border bg-background px-3 py-2 text-sm" value={enumOptionText} onChange={event => setEnumOptionText(event.target.value)} placeholder={ui('configurableAttributesEnumOptionsPlaceholder')} required /><p className="text-xs text-muted-foreground">{ui('configurableAttributesEnumOptionsHelp')}</p></div>}
            <Button
              type="submit"
              disabled={saving || !fieldName.trim() || (fieldType === 'L' && !enumOptionText.trim())}
              data-testid="Button__fb76b0">{ui('configurableAttributesCreateField')}</Button>
          </form>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          {definitions.map(definition => (
              <span key={definition.id} className="inline-flex items-center gap-2 rounded-full bg-muted px-3 py-1.5 text-xs">
              <span className="font-medium">{definition.name}</span>
              <span className="text-muted-foreground">{({ T: ui('configurableAttributesText'), N: ui('configurableAttributesNumber'), D: ui('configurableAttributesDate'), L: ui('configurableAttributesEnum') })[definition.dataType] || definition.dataType}</span>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6 text-muted-foreground hover:text-destructive"
                  disabled={saving}
                  aria-label={ui('configurableAttributesDeleteDefinition', { name: definition.name })}
                  title={ui('configurableAttributesDeleteDefinition', { name: definition.name })}
                  onClick={() => deleteDefinition(definition)}
                  data-testid="Button__fb76b0"><Trash className="h-3.5 w-3.5" data-testid="Trash__fb76b0" /></Button>
            </span>
          ))}
          {!definitions.length && <span className="text-sm text-muted-foreground">{ui('configurableAttributesNoFields')}</span>}
        </div>
      </section>

      <section className="mb-5 rounded-2xl border bg-card p-5 shadow-sm">
        <form onSubmit={applyQuery} className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium">{ui('configurableAttributesFilterBy')}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={addFilter}
                data-testid="Button__fb76b0"><Plus className="mr-1.5 h-4 w-4" data-testid="Plus__fb76b0" />{ui('configurableAttributesAddFilter')}</Button>
            </div>
            {!filters.length && <p className="text-sm text-muted-foreground">{ui('configurableAttributesNoFilter')}</p>}
            {filters.map((filter, index) => {
              const definition = definitions.find(item => item.id === filter.definitionId);
              const filterId = `attribute-filter-${index}`;
              return (
                <div key={filter.id} className="grid gap-2 rounded-lg border bg-muted/20 p-3 md:grid-cols-[1fr_2fr_auto] md:items-end">
                  <div className="space-y-1.5"><Label htmlFor={`${filterId}-definition`} data-testid="Label__fb76b0">{ui('configurableAttributesFilterBy')}</Label><select id={`${filterId}-definition`} className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={filter.definitionId} onChange={event => updateFilter(filter.id, 'definitionId', event.target.value)}><option value="">{ui('configurableAttributesChooseField')}</option>{definitions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
                  <div className="grid grid-cols-2 gap-2">
                    {isRangeType(definition?.dataType) && <>
                      <div className="space-y-1.5"><Label htmlFor={`${filterId}-min`} data-testid="Label__fb76b0">{ui(definition.dataType === 'D' ? 'configurableAttributesFromDate' : 'configurableAttributesMinimum')}</Label><Input
                        id={`${filterId}-min`}
                        type={definition.dataType === 'D' ? 'date' : 'number'}
                        step={definition.dataType === 'N' ? 'any' : undefined}
                        value={filter.min}
                        onChange={event => updateFilter(filter.id, 'min', event.target.value)}
                        data-testid="Input__fb76b0" /></div>
                      <div className="space-y-1.5"><Label htmlFor={`${filterId}-max`} data-testid="Label__fb76b0">{ui(definition.dataType === 'D' ? 'configurableAttributesToDate' : 'configurableAttributesMaximum')}</Label><Input
                        id={`${filterId}-max`}
                        type={definition.dataType === 'D' ? 'date' : 'number'}
                        step={definition.dataType === 'N' ? 'any' : undefined}
                        value={filter.max}
                        onChange={event => updateFilter(filter.id, 'max', event.target.value)}
                        data-testid="Input__fb76b0" /></div>
                    </>}
                    {definition?.dataType === 'L' && <div className="col-span-2 space-y-1.5"><Label htmlFor={`${filterId}-equals`} data-testid="Label__fb76b0">{ui('configurableAttributesSelectValue')}</Label><select id={`${filterId}-equals`} className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={filter.equals} onChange={event => updateFilter(filter.id, 'equals', event.target.value)}><option value="">{ui('configurableAttributesChooseValue')}</option>{(definition.options ?? []).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></div>}
                    {!isRangeType(definition?.dataType) && definition?.dataType !== 'L' && <div className="col-span-2 space-y-1.5"><Label htmlFor={`${filterId}-prefix`} data-testid="Label__fb76b0">{ui('configurableAttributesStartsWith')}</Label><Input
                      id={`${filterId}-prefix`}
                      value={filter.prefix}
                      onChange={event => updateFilter(filter.id, 'prefix', event.target.value)}
                      placeholder={ui('configurableAttributesFilterTextPlaceholder')}
                      data-testid="Input__fb76b0" /></div>}
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive"
                    aria-label={ui('configurableAttributesRemoveFilter')}
                    onClick={() => setFilters(current => current.filter(item => item.id !== filter.id))}
                    data-testid="Button__fb76b0"><Trash className="h-4 w-4" data-testid="Trash__fb76b0" /></Button>
                </div>
              );
            })}
          </div>
          <div className="grid gap-4 xl:grid-cols-[1fr_auto_auto] xl:items-end">
          <div className="grid grid-cols-[1fr_0.8fr] gap-2">
            <div className="space-y-1.5"><Label htmlFor="sort-definition" data-testid="Label__fb76b0">{ui('configurableAttributesSortBy')}</Label><select id="sort-definition" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={sortDef} onChange={event => setSortDef(event.target.value)}><option value="">{ui('configurableAttributesDefaultOrder')}</option>{definitions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
            <div className="space-y-1.5"><Label htmlFor="sort-direction" data-testid="Label__fb76b0">{ui('configurableAttributesDirection')}</Label><select id="sort-direction" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={sortDir} onChange={event => setSortDir(event.target.value)}><option value="asc">{ui('configurableAttributesAscending')}</option><option value="desc">{ui('configurableAttributesDescending')}</option></select></div>
          </div>
          <Button
            type="submit"
            disabled={loading || !filtersReady}
            data-testid="Button__fb76b0"><SlidersHorizontal className="mr-2 h-4 w-4" data-testid="SlidersHorizontal__fb76b0" />{ui('configurableAttributesApply')}</Button>
          <Button
            type="button"
            variant="outline"
            disabled={loading}
            onClick={resetQuery}
            data-testid="Button__fb76b0"><ArrowClockwise className="mr-2 h-4 w-4" data-testid="ArrowClockwise__fb76b0" />{ui('configurableAttributesReset')}</Button>
          </div>
        </form>
      </section>

      {(error || message) && <div className={`mb-4 rounded-lg border px-4 py-3 text-sm ${error ? 'border-destructive/30 bg-destructive/5 text-destructive' : 'border-emerald-600/20 bg-emerald-500/5 text-emerald-700'}`} role="status">{error || message}</div>}

      <section className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4">
          <div><h2 className="font-semibold">{ui('configurableAttributesGridTitle')}</h2><p className="mt-1 text-xs text-muted-foreground">{ui('configurableAttributesGridHint')}</p></div>
          <span className="text-sm text-muted-foreground">{loading ? ui('configurableAttributesLoading') : ui('configurableAttributesRows', { count: totalRows })}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-left text-sm">
            <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="sticky left-0 z-10 min-w-32 bg-muted/90 px-4 py-3">{selectedTarget?.label || ui('configurableAttributesTargetEntity')}</th>
                <th className="min-w-56 px-4 py-3">{ui('configurableAttributesRecordId')}</th>
                {definitions.map(definition => <th key={definition.id} className="min-w-52 border-l px-3 py-3"><span>{definition.name}</span><span className="ml-2 rounded bg-background px-1.5 py-0.5 font-normal normal-case">{definition.dataType}</span></th>)}
              </tr>
            </thead>
            <tbody>
              {records.map(record => {
                const identifier = selectedTarget?.identifier;
                const label = identifier ? record[identifier] : record.id;
                return (
                  <tr key={record.id} className="border-t transition-colors hover:bg-muted/30">
                    <td className="sticky left-0 z-[1] bg-card px-4 py-3 font-mono text-xs">{label ?? record.id}</td>
                    <td className="px-4 py-3 font-medium">{record.id}</td>
                    {definitions.map(definition => {
                      const key = rowKey(record.id, definition.id);
                      const current = record._attributes?.[definition.id];
                      const saved = current?.value ?? '';
                      const draft = Object.hasOwn(drafts, key) ? drafts[key] : (saved ?? '');
                      const dirty = String(draft) !== String(saved ?? '');
                      return (
                        <td key={definition.id} className="border-l px-3 py-2">
                          <div className="flex min-w-44 items-center gap-1.5">
                            {definition.dataType === 'L' ? <select
                              aria-label={`${definition.name} · ${label ?? record.id}`}
                              className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm"
                              value={draft}
                              onChange={event => setDrafts(previous => ({ ...previous, [key]: event.target.value }))}
                            ><option value="">{ui('configurableAttributesEmptyValue')}</option>{(definition.options ?? []).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select> : <Input
                              aria-label={`${definition.name} · ${label ?? record.id}`}
                              type={VALUE_INPUT_TYPE[definition.dataType] ?? 'text'}
                              step={definition.dataType === 'N' ? 'any' : undefined}
                              value={draft}
                              onChange={event => setDrafts(previous => ({ ...previous, [key]: event.target.value }))}
                              onKeyDown={event => { if (event.key === 'Enter' && dirty) saveValue(record, definition); }}
                              placeholder={ui('configurableAttributesEmptyValue')}
                              className="h-9 min-w-0"
                              data-testid="Input__fb76b0" />}
                            {dirty && <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8 shrink-0"
                              disabled={saving}
                              aria-label={ui('configurableAttributesSave')}
                              onClick={() => saveValue(record, definition)}
                              data-testid="Button__fb76b0"><Check className="h-4 w-4" data-testid="Check__fb76b0" /></Button>}
                            {current && <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
                              disabled={saving}
                              aria-label={ui('configurableAttributesDelete')}
                              onClick={() => deleteValue(record, definition)}
                              data-testid="Button__fb76b0"><Trash className="h-4 w-4" data-testid="Trash__fb76b0" /></Button>}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              {!loading && records.length === 0 && <tr><td colSpan={2 + definitions.length} className="px-4 py-12 text-center text-sm text-muted-foreground">{ui('configurableAttributesEmptyGrid')}</td></tr>}
              {loading && <tr><td colSpan={2 + definitions.length} className="px-4 py-12 text-center text-sm text-muted-foreground">{ui('configurableAttributesLoading')}</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between border-t px-5 py-3">
          <span className="text-xs text-muted-foreground">{ui('configurableAttributesPage', { current: Math.floor(startRow / PAGE_SIZE) + 1, total: Math.max(1, Math.ceil(totalRows / PAGE_SIZE)) })}</span>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={loading || startRow === 0}
              onClick={() => { const offset = Math.max(0, startRow - PAGE_SIZE); setStartRow(offset); load(offset); }}
              data-testid="Button__fb76b0"><CaretLeft className="mr-1 h-4 w-4" data-testid="CaretLeft__fb76b0" />{ui('configurableAttributesPrevious')}</Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={loading || !hasMore}
              onClick={() => { const offset = startRow + PAGE_SIZE; setStartRow(offset); load(offset); }}
              data-testid="Button__fb76b0">{ui('configurableAttributesNext')}<CaretRight className="ml-1 h-4 w-4" data-testid="CaretRight__fb76b0" /></Button>
          </div>
        </div>
      </section>
      </>}
    </main>
  );
}
