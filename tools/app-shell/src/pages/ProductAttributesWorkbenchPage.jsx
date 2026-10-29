import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Database, Plus, RefreshCw, SlidersHorizontal, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useUI } from '@/i18n';
import { useSetPageMeta } from '@/components/layout/PageMetaContext';

const PRODUCT_URL = '/sws/neo/product/product';
const DEFINITION_URL = '/sws/neo/attribute-definition/attributeDefinition';
const SCOPE_URL = '/sws/neo/attribute-definition/categoryScope';
const ENUM_OPTION_URL = '/sws/neo/attribute-definition/enumOption';
const VALUE_URL = '/sws/neo/product/productAttributeValue';
const LOGIN_URL = '/sws/login';
const TOKEN_STORAGE_KEY = 'etp5977-product-attributes-jwt';
const PAGE_SIZE = 25;
const PRODUCT_TABLE_ID = '208';

function dataOf(payload) {
  return payload?.response?.data ?? payload?.data ?? [];
}

function rowKey(productId, definitionId) {
  return `${productId}:${definitionId}`;
}

function normalizeAttributeGrid(grid, ui) {
  const legacyCategories = Array.isArray(grid.categories) ? grid.categories : null;
  return {
    categorizer: grid.categorizer ?? (legacyCategories ? {
      propertyName: 'productCategory',
      label: ui('productAttributesLegacyCategorizerLabel'),
      options: legacyCategories.map(option => ({
        id: option.id ?? option.valueId,
        name: option.name ?? option.identifier ?? option.id ?? option.valueId,
      })).filter(option => option.id),
    } : null),
    definitions: grid.definitions ?? [],
  };
}

function definitionIsGlobal(definition) {
  if (typeof definition.global === 'boolean') return definition.global;
  const valueScopes = Array.isArray(definition.scopeValueIds) ? definition.scopeValueIds : [];
  return valueScopes.length === 0
    && Array.isArray(definition.scopeCategoryIds)
    && definition.scopeCategoryIds.length === 0;
}

function definitionScopeIds(definition) {
  if (Array.isArray(definition.scopeValueIds) && definition.scopeValueIds.length) return definition.scopeValueIds;
  if (Array.isArray(definition.scopeCategoryIds)) return definition.scopeCategoryIds;
  return Array.isArray(definition.scopeValueIds) ? definition.scopeValueIds : [];
}

function categorizerValueId(product) {
  const value = product._categorizer?.valueId ?? product.productCategory;
  return typeof value === 'object' ? value?.id : value;
}

function categorizerValueName(product) {
  return product._categorizer?.valueName
    || product.productCategory$_identifier
    || product.productCategory?._identifier
    || product.productCategory?.identifier
    || '—';
}

function definitionAppliesToProduct(definition, product) {
  if (definitionIsGlobal(definition)) return true;
  const valueId = categorizerValueId(product);
  return valueId != null && definitionScopeIds(definition).some(id => String(id) === String(valueId));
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

export default function ProductAttributesWorkbenchPage() {
  const ui = useUI();
  const [token, setToken] = useState(() => {
    try { return window.sessionStorage.getItem(TOKEN_STORAGE_KEY) || ''; } catch { return ''; }
  });
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [connectionStatus, setConnectionStatus] = useState(token ? 'connected' : 'disconnected');
  const [lastRequest, setLastRequest] = useState('');
  const [requestCount, setRequestCount] = useState(0);
  const [products, setProducts] = useState([]);
  const [categorizer, setCategorizer] = useState(null);
  const [globalScope, setGlobalScope] = useState(true);
  const [selectedScopeIds, setSelectedScopeIds] = useState([]);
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
    title: ui('productAttributesWorkbenchTitle'),
    breadcrumb: ui('productAttributesWorkbenchBreadcrumb'),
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
    setProducts([]);
    setCategorizer(null);
    setGlobalScope(true);
    setSelectedScopeIds([]);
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
    const response = await fetch(path, {
      ...options,
      credentials: 'omit',
      headers: { ...options.headers, Authorization: `Bearer ${token}` },
    });
    setLastRequest(`${method} ${path} · HTTP ${response.status}`);
    setRequestCount(count => count + 1);
    const payload = await responseJson(response);
    if (!response.ok || (payload?.response?.status && payload.response.status !== 0)) {
      if (response.status === 401) clearSession();
      const detail = errorMessage(payload, ui('productAttributesRequestFailed'));
      throw new Error(`${method} ${path} · HTTP ${response.status}: ${detail}`);
    }
    return payload;
  }, [clearSession, token, ui]);

  const connect = async event => {
    event.preventDefault();
    setConnectionStatus('connecting');
    setError('');
    try {
      const response = await fetch(LOGIN_URL, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const payload = await responseJson(response);
      setLastRequest(`POST ${LOGIN_URL} · HTTP ${response.status}`);
      setRequestCount(count => count + 1);
      const jwt = payload?.token ?? payload?.response?.token ?? payload?.data?.token;
      if (!response.ok || !jwt) throw new Error(errorMessage(payload, 'Login failed or JWT missing'));
      setToken(jwt);
      setUsername('');
      setPassword('');
      setConnectionStatus('connected');
    } catch (loginError) {
      setConnectionStatus('error');
      setError(loginError.message || ui('productAttributesRequestFailed'));
    }
  };

  const buildProductParams = useCallback((offset = startRow) => {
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
      const params = buildProductParams(offset);
      params.set('attrGrid', 'true');
      const gridPayload = await call(`${PRODUCT_URL}?${params}`);
      const page = gridPayload.response ?? gridPayload;
      const grid = page.attributeGrid ?? gridPayload.attributeGrid ?? {};
      const rows = dataOf(gridPayload);
      setProducts(rows);
      setTotalRows(Number(page.totalRows ?? 0));
      const normalizedGrid = normalizeAttributeGrid(grid, ui);
      setCategorizer(normalizedGrid.categorizer);
      setDefinitions(normalizedGrid.definitions);
    } catch (loadError) {
      setError(loadError.message || ui('productAttributesLoadFailed'));
    } finally {
      setLoading(false);
    }
  }, [buildProductParams, call, filters, sortDef, sortDir, startRow, ui]);

  useEffect(() => { if (token) load(0); }, [token]); // Load live rows only after login/session restore.

  const filtersReady = filters.every(filter => {
    const definition = definitions.find(item => item.id === filter.definitionId);
    if (!definition) return false;
    return definition.dataType === 'N' || definition.dataType === 'D'
      ? Boolean(filter.min || filter.max)
      : definition.dataType === 'L' ? Boolean(filter.equals) : Boolean(filter.prefix);
  });
  const updateFilter = (id, key, value) => setFilters(current => current.map(filter =>
    filter.id === id ? { ...filter, [key]: value } : filter));
  const addFilter = () => setFilters(current => [...current, {
    id: `${Date.now()}-${Math.random()}`, definitionId: '', min: '', max: '', prefix: '', equals: '',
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
      const params = new URLSearchParams({ _startRow: '0', _endRow: String(PAGE_SIZE - 1), _noCount: 'false', attrGrid: 'true' });
      const payload = await call(`${PRODUCT_URL}?${params}`);
      const response = payload.response ?? payload;
      const rows = dataOf(payload);
      setProducts(rows);
      setTotalRows(Number(response.totalRows ?? 0));
      const grid = response.attributeGrid ?? payload.attributeGrid ?? {};
      const normalizedGrid = normalizeAttributeGrid(grid, ui);
      setCategorizer(normalizedGrid.categorizer);
      setDefinitions(normalizedGrid.definitions);
    } catch (resetError) {
      setError(resetError.message || ui('productAttributesLoadFailed'));
    } finally {
      setLoading(false);
    }
  };

  const saveValue = async (product, definition) => {
    const key = rowKey(product.id, definition.id);
    const rawValue = drafts[key] ?? '';
    const current = product._attributes?.[definition.id] ?? null;
    if (rawValue === '' && !current) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const valueField = definition.dataType === 'N'
        ? { numberValue: Number(rawValue), textValue: null, dateValue: null }
        : definition.dataType === 'D'
          ? { numberValue: null, textValue: null, dateValue: rawValue }
          : { numberValue: null, textValue: rawValue, dateValue: null };
      const body = { product: product.id, attributeDefinition: definition.id, ...valueField };
      await call(current
        ? `${VALUE_URL}/${current.id}`
        : VALUE_URL, {
          method: current ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(current ? { ...body, id: current.id, updated: current.updated } : body),
        });
      await load(startRow);
      setDrafts(previous => { const next = { ...previous }; delete next[key]; return next; });
      setMessage(ui('productAttributesValueSaved'));
    } catch (saveError) {
      setError(saveError.message || ui('productAttributesSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const deleteValue = async (product, definition) => {
    const key = rowKey(product.id, definition.id);
    const current = product._attributes?.[definition.id];
    if (!current) return;
    setSaving(true);
    setError('');
    try {
      await call(`${VALUE_URL}/${current.id}`, { method: 'DELETE' });
      await load(startRow);
      setDrafts(previous => { const next = { ...previous }; delete next[key]; return next; });
      setMessage(ui('productAttributesValueDeleted'));
    } catch (deleteError) {
      setError(deleteError.message || ui('productAttributesDeleteFailed'));
    } finally {
      setSaving(false);
    }
  };

  const deleteDefinition = async definition => {
    if (!window.confirm(ui('productAttributesConfirmDeleteDefinition', { name: definition.name }))) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      await call(`${DEFINITION_URL}/${definition.id}`, { method: 'DELETE' });
      setFilters(current => current.filter(filter => filter.definitionId !== definition.id));
      if (sortDef === definition.id) setSortDef('');
      await load(0);
      setMessage(ui('productAttributesDefinitionDeleted'));
    } catch (deleteError) {
      setError(deleteError.message || ui('productAttributesDeleteDefinitionFailed'));
    } finally {
      setSaving(false);
    }
  };

  const addField = async event => {
    event.preventDefault();
    const name = fieldName.trim();
    if (!name || (categorizer && !globalScope && selectedScopeIds.length === 0)) return;
    const enumOptions = fieldType === 'L'
      ? [...new Set(enumOptionText.split('\n').map(value => value.trim()).filter(Boolean))]
      : [];
    if (fieldType === 'L' && (!enumOptions.length || enumOptions.some(value => value.length > 60))) {
      setError(ui('productAttributesEnumOptionsRequired'));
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
          table: PRODUCT_TABLE_ID,
          dataType: fieldType,
          mandatory: false,
          global: !categorizer || globalScope,
          sequenceNumber: Math.max(0, ...definitions.map(item => Number(item.sequenceNumber || 0))) + 10,
        }),
      });
      const definition = dataOf(definitionPayload)[0];
      if (!definition?.id) throw new Error(ui('productAttributesMissingCreatedId'));
      for (const [index, value] of enumOptions.entries()) await call(ENUM_OPTION_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attributeDefinition: definition.id, value, name: value, sequenceNumber: (index + 1) * 10 }),
      });
      for (const valueId of categorizer && !globalScope ? selectedScopeIds : []) await call(SCOPE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attributeDefinition: definition.id, valueId }),
      });
      setShowNewField(false);
      setFieldName('');
      setEnumOptionText('');
      await load(0);
      setSelectedScopeIds([]);
      setGlobalScope(true);
      setMessage(ui('productAttributesFieldCreated'));
    } catch (createError) {
      setError(createError.message || ui('productAttributesFieldCreateFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="mx-auto h-full max-w-[1600px] overflow-y-auto px-6 py-8" data-testid="ProductAttributesWorkbenchPage">
      <div className="mb-7 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">ETP-5977 · {ui('productAttributesSectionLabel')}</p>
          <h1 className="text-3xl font-semibold tracking-tight">{ui('productAttributesWorkbenchTitle')}</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">{ui('productAttributesWorkbenchDescription')}</p>
        </div>
      </div>

      <section className="mb-6 rounded-2xl border bg-card p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {token && <><Database className="h-4 w-4 text-emerald-600" /><span className="font-medium">{ui('productAttributesLiveMode')}</span><span className="text-xs text-muted-foreground">{ui('productAttributesRequestCount', { count: requestCount })}</span></>}
            {lastRequest && <span className="text-xs text-muted-foreground">{ui('productAttributesLastRequest')}: <code>{lastRequest}</code></span>}
          </div>
          {token ? <Button type="button" variant="outline" size="sm" onClick={clearSession}>{ui('productAttributesLogout')}</Button> : null}
        </div>
        {!token && <form onSubmit={connect} className="mt-4 grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <div className="space-y-1.5"><Label htmlFor="neo-username">{ui('productAttributesUsername')}</Label><Input id="neo-username" autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} required /></div>
          <div className="space-y-1.5"><Label htmlFor="neo-password">{ui('productAttributesPassword')}</Label><Input id="neo-password" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required /></div>
          <Button type="submit" disabled={connectionStatus === 'connecting'}>{connectionStatus === 'connecting' ? ui('productAttributesConnecting') : ui('productAttributesConnect')}</Button>
        </form>}
        {!token && error && <p className="mt-3 text-sm text-destructive" role="alert">{error}</p>}
      </section>

      {token && <>
      <section className="mb-6 rounded-2xl border bg-card p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">{ui('productAttributesFieldsTitle')}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{ui('productAttributesFieldsDescription')}</p>
          </div>
          <Button type="button" onClick={() => setShowNewField(value => !value)}>
            <Plus className="mr-2 h-4 w-4" />{ui('productAttributesAddField')}
          </Button>
        </div>

        {showNewField && (
        <form onSubmit={addField} className="grid gap-3 rounded-xl border bg-muted/30 p-4 md:grid-cols-[1.3fr_0.7fr_1fr_auto] md:items-end">
            <div className="space-y-1.5"><Label htmlFor="attribute-name">{ui('productAttributesFieldName')}</Label><Input id="attribute-name" maxLength={60} value={fieldName} onChange={event => setFieldName(event.target.value)} placeholder={ui('productAttributesFieldNamePlaceholder')} required /></div>
            <div className="space-y-1.5"><Label htmlFor="attribute-type">{ui('productAttributesFieldType')}</Label><select id="attribute-type" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={fieldType} onChange={event => setFieldType(event.target.value)}><option value="T">{ui('productAttributesText')}</option><option value="N">{ui('productAttributesNumber')}</option><option value="D">{ui('productAttributesDate')}</option><option value="L">{ui('productAttributesEnum')}</option></select></div>
            {fieldType === 'L' && <div className="space-y-1.5 md:col-span-full"><Label htmlFor="attribute-enum-options">{ui('productAttributesEnumOptions')}</Label><textarea id="attribute-enum-options" className="min-h-24 w-full rounded-md border bg-background px-3 py-2 text-sm" value={enumOptionText} onChange={event => setEnumOptionText(event.target.value)} placeholder={ui('productAttributesEnumOptionsPlaceholder')} required /><p className="text-xs text-muted-foreground">{ui('productAttributesEnumOptionsHelp')}</p></div>}
            {categorizer && <div className="space-y-2 md:col-span-full">
              <p className="text-sm font-medium">{ui('productAttributesScopeFor', { label: categorizer.label || categorizer.columnName || categorizer.propertyName })}</p>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={globalScope} onChange={event => { setGlobalScope(event.target.checked); if (event.target.checked) setSelectedScopeIds([]); }} />{ui('productAttributesGlobalScope')}</label>
              {categorizer.optionsTruncated && <p className="text-sm text-amber-700" role="status">{ui('productAttributesCategorizerOptionsTruncated')}</p>}
              {!globalScope && <div className="flex flex-wrap gap-x-4 gap-y-2">{(categorizer.options ?? []).map(option => <label key={option.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedScopeIds.includes(option.id)} onChange={event => setSelectedScopeIds(ids => event.target.checked ? [...new Set([...ids, option.id])] : ids.filter(id => id !== option.id))} />{option.name}</label>)}</div>}
              {!globalScope && !(categorizer.options ?? []).length && <p className="text-sm text-muted-foreground">{ui('productAttributesNoCategorizerValues')}</p>}
            </div>}
            <Button type="submit" disabled={saving || !fieldName.trim() || Boolean(categorizer && !globalScope && !selectedScopeIds.length) || (fieldType === 'L' && !enumOptionText.trim())}>{ui('productAttributesCreateField')}</Button>
          </form>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          {definitions.map(definition => (
              <span key={definition.id} className="inline-flex items-center gap-2 rounded-full bg-muted px-3 py-1.5 text-xs">
              <span className="font-medium">{definition.name}</span>
              <span className="text-muted-foreground">{({ T: ui('productAttributesText'), N: ui('productAttributesNumber'), D: ui('productAttributesDate'), L: ui('productAttributesEnum') })[definition.dataType] || definition.dataType}</span>
              <span className="text-muted-foreground">· {definitionIsGlobal(definition) ? ui('productAttributesGlobalScope') : definition.scopeNames?.length ? definition.scopeNames.join(', ') : ui('productAttributesNoScopeValues')}</span>
                <Button type="button" size="icon" variant="ghost" className="h-6 w-6 text-muted-foreground hover:text-destructive" disabled={saving} aria-label={ui('productAttributesDeleteDefinition', { name: definition.name })} title={ui('productAttributesDeleteDefinition', { name: definition.name })} onClick={() => deleteDefinition(definition)}><Trash2 className="h-3.5 w-3.5" /></Button>
            </span>
          ))}
          {!definitions.length && <span className="text-sm text-muted-foreground">{ui('productAttributesNoFields')}</span>}
        </div>
      </section>

      <section className="mb-5 rounded-2xl border bg-card p-5 shadow-sm">
        <form onSubmit={applyQuery} className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium">{ui('productAttributesFilterBy')}</span>
              <Button type="button" size="sm" variant="outline" onClick={addFilter}><Plus className="mr-1.5 h-4 w-4" />{ui('productAttributesAddFilter')}</Button>
            </div>
            {!filters.length && <p className="text-sm text-muted-foreground">{ui('productAttributesNoFilter')}</p>}
            {filters.map((filter, index) => {
              const definition = definitions.find(item => item.id === filter.definitionId);
              const filterId = `attribute-filter-${index}`;
              return (
                <div key={filter.id} className="grid gap-2 rounded-lg border bg-muted/20 p-3 md:grid-cols-[1fr_2fr_auto] md:items-end">
                  <div className="space-y-1.5"><Label htmlFor={`${filterId}-definition`}>{ui('productAttributesFilterBy')}</Label><select id={`${filterId}-definition`} className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={filter.definitionId} onChange={event => updateFilter(filter.id, 'definitionId', event.target.value)}><option value="">{ui('productAttributesChooseField')}</option>{definitions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
                  <div className="grid grid-cols-2 gap-2">
                    {definition?.dataType === 'N' || definition?.dataType === 'D' ? <>
                      <div className="space-y-1.5"><Label htmlFor={`${filterId}-min`}>{ui(definition.dataType === 'D' ? 'productAttributesFromDate' : 'productAttributesMinimum')}</Label><Input id={`${filterId}-min`} type={definition.dataType === 'D' ? 'date' : 'number'} step={definition.dataType === 'N' ? 'any' : undefined} value={filter.min} onChange={event => updateFilter(filter.id, 'min', event.target.value)} /></div>
                      <div className="space-y-1.5"><Label htmlFor={`${filterId}-max`}>{ui(definition.dataType === 'D' ? 'productAttributesToDate' : 'productAttributesMaximum')}</Label><Input id={`${filterId}-max`} type={definition.dataType === 'D' ? 'date' : 'number'} step={definition.dataType === 'N' ? 'any' : undefined} value={filter.max} onChange={event => updateFilter(filter.id, 'max', event.target.value)} /></div>
                    </> : definition?.dataType === 'L' ? <div className="col-span-2 space-y-1.5"><Label htmlFor={`${filterId}-equals`}>{ui('productAttributesSelectValue')}</Label><select id={`${filterId}-equals`} className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={filter.equals} onChange={event => updateFilter(filter.id, 'equals', event.target.value)}><option value="">{ui('productAttributesChooseValue')}</option>{(definition.options ?? []).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></div>
                      : <div className="col-span-2 space-y-1.5"><Label htmlFor={`${filterId}-prefix`}>{ui('productAttributesStartsWith')}</Label><Input id={`${filterId}-prefix`} value={filter.prefix} onChange={event => updateFilter(filter.id, 'prefix', event.target.value)} placeholder={ui('productAttributesFilterTextPlaceholder')} /></div>}
                  </div>
                  <Button type="button" size="icon" variant="ghost" className="text-muted-foreground hover:text-destructive" aria-label={ui('productAttributesRemoveFilter')} onClick={() => setFilters(current => current.filter(item => item.id !== filter.id))}><Trash2 className="h-4 w-4" /></Button>
                </div>
              );
            })}
          </div>
          <div className="grid gap-4 xl:grid-cols-[1fr_auto_auto] xl:items-end">
          <div className="grid grid-cols-[1fr_0.8fr] gap-2">
            <div className="space-y-1.5"><Label htmlFor="sort-definition">{ui('productAttributesSortBy')}</Label><select id="sort-definition" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={sortDef} onChange={event => setSortDef(event.target.value)}><option value="">{ui('productAttributesDefaultOrder')}</option>{definitions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
            <div className="space-y-1.5"><Label htmlFor="sort-direction">{ui('productAttributesDirection')}</Label><select id="sort-direction" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={sortDir} onChange={event => setSortDir(event.target.value)}><option value="asc">{ui('productAttributesAscending')}</option><option value="desc">{ui('productAttributesDescending')}</option></select></div>
          </div>
          <Button type="submit" disabled={loading || !filtersReady}><SlidersHorizontal className="mr-2 h-4 w-4" />{ui('productAttributesApply')}</Button>
          <Button type="button" variant="outline" disabled={loading} onClick={resetQuery}><RefreshCw className="mr-2 h-4 w-4" />{ui('productAttributesReset')}</Button>
          </div>
        </form>
      </section>

      {(error || message) && <div className={`mb-4 rounded-lg border px-4 py-3 text-sm ${error ? 'border-destructive/30 bg-destructive/5 text-destructive' : 'border-emerald-600/20 bg-emerald-500/5 text-emerald-700'}`} role="status">{error || message}</div>}

      <section className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4">
          <div><h2 className="font-semibold">{ui('productAttributesGridTitle')}</h2><p className="mt-1 text-xs text-muted-foreground">{ui('productAttributesGridHint')}</p></div>
          <span className="text-sm text-muted-foreground">{loading ? ui('productAttributesLoading') : ui('productAttributesRows', { count: totalRows })}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-left text-sm">
            <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="sticky left-0 z-10 min-w-32 bg-muted/90 px-4 py-3">{ui('productAttributesProductCode')}</th>
                <th className="min-w-56 px-4 py-3">{ui('productAttributesProduct')}</th>
                {categorizer && <th className="min-w-36 px-4 py-3">{categorizer.label || categorizer.columnName || categorizer.propertyName}</th>}
                {definitions.map(definition => <th key={definition.id} className="min-w-52 border-l px-3 py-3"><span>{definition.name}</span><span className="ml-2 rounded bg-background px-1.5 py-0.5 font-normal normal-case">{definition.dataType}</span></th>)}
              </tr>
            </thead>
            <tbody>
              {products.map(product => (
                <tr key={product.id} className="border-t transition-colors hover:bg-muted/30">
                  <td className="sticky left-0 z-[1] bg-card px-4 py-3 font-mono text-xs">{product.searchKey}</td>
                  <td className="px-4 py-3 font-medium">{product.name}</td>
                  {categorizer && <td className="px-4 py-3 text-muted-foreground">{categorizerValueName(product)}</td>}
                  {definitions.map(definition => {
                    const key = rowKey(product.id, definition.id);
                    const inScope = definitionAppliesToProduct(definition, product);
                    const current = product._attributes?.[definition.id];
                    const saved = current?.value ?? '';
                    const draft = Object.hasOwn(drafts, key) ? drafts[key] : (saved ?? '');
                    const dirty = String(draft) !== String(saved ?? '');
                    return (
                      <td key={definition.id} className="border-l px-3 py-2">
                        <div className="flex min-w-44 items-center gap-1.5">
                          {definition.dataType === 'L' ? <select
                            aria-label={`${definition.name} · ${product.name}`}
                            className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm"
                            value={draft}
                            disabled={!inScope}
                            title={!inScope ? ui('productAttributesOutOfScope', { label: categorizer?.label || categorizer?.columnName || categorizer?.propertyName }) : undefined}
                            onChange={event => setDrafts(previous => ({ ...previous, [key]: event.target.value }))}
                          ><option value="">{ui('productAttributesEmptyValue')}</option>{(definition.options ?? []).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select> : <Input
                            aria-label={`${definition.name} · ${product.name}`}
                            type={definition.dataType === 'N' ? 'number' : definition.dataType === 'D' ? 'date' : 'text'}
                            step={definition.dataType === 'N' ? 'any' : undefined}
                            value={draft}
                            disabled={!inScope}
                            title={!inScope ? ui('productAttributesOutOfScope', { label: categorizer?.label || categorizer?.columnName || categorizer?.propertyName }) : undefined}
                            onChange={event => setDrafts(previous => ({ ...previous, [key]: event.target.value }))}
                            onKeyDown={event => { if (event.key === 'Enter' && dirty) saveValue(product, definition); }}
                            placeholder={ui('productAttributesEmptyValue')}
                            className="h-9 min-w-0"
                          />}
                          {dirty && inScope && <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0" disabled={saving} aria-label={ui('productAttributesSave')} onClick={() => saveValue(product, definition)}><Check className="h-4 w-4" /></Button>}
                          {current && inScope && <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive" disabled={saving} aria-label={ui('productAttributesDelete')} onClick={() => deleteValue(product, definition)}><Trash2 className="h-4 w-4" /></Button>}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
              {!loading && products.length === 0 && <tr><td colSpan={2 + (categorizer ? 1 : 0) + definitions.length} className="px-4 py-12 text-center text-sm text-muted-foreground">{ui('productAttributesEmptyGrid')}</td></tr>}
              {loading && <tr><td colSpan={2 + (categorizer ? 1 : 0) + definitions.length} className="px-4 py-12 text-center text-sm text-muted-foreground">{ui('productAttributesLoading')}</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between border-t px-5 py-3">
          <span className="text-xs text-muted-foreground">{ui('productAttributesPage', { current: Math.floor(startRow / PAGE_SIZE) + 1, total: Math.max(1, Math.ceil(totalRows / PAGE_SIZE)) })}</span>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" disabled={loading || startRow === 0} onClick={() => { const offset = Math.max(0, startRow - PAGE_SIZE); setStartRow(offset); load(offset); }}><ChevronLeft className="mr-1 h-4 w-4" />{ui('productAttributesPrevious')}</Button>
            <Button type="button" size="sm" variant="outline" disabled={loading || !hasMore} onClick={() => { const offset = startRow + PAGE_SIZE; setStartRow(offset); load(offset); }}>{ui('productAttributesNext')}<ChevronRight className="ml-1 h-4 w-4" /></Button>
          </div>
        </div>
      </section>
      </>}
    </main>
  );
}
