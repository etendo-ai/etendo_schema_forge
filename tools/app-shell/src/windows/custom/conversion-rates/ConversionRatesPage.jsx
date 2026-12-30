import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { CalendarBlankIcon, LinkSimpleIcon, PlusIcon, PrinterIcon } from '@phosphor-icons/react';
import { DistinctValuesFilter } from '@etendo-ai/app-shell-core/components/ui/distinct-values-filter.jsx';
import { useUI, useLocaleSwitch } from '@/i18n';
import { useSetPageMeta } from '@/components/layout/PageMetaContext';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { useCurrency, useCurrencyId } from '@/hooks/useCurrency.jsx';
import { useCopyPageLink } from '@/hooks/useCopyLinkAction.js';
import { extractErrorMessage } from '@/hooks/useEntity.js';
import { getCurrencySymbol } from '@/lib/formatCurrency.js';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-field';
import { RefreshButton } from '@/components/contract-ui/RefreshButton.jsx';
import { ListSortPopover } from '@/components/contract-ui/ListSortPopover.jsx';
import { DeleteConfirmDialog } from '@/components/contract-ui/DeleteConfirmDialog.jsx';
import ReportDrawer from '@/components/contract-ui/ReportDrawer.jsx';
import ListDownloadMenu from '@/components/contract-ui/ListDownloadMenu.jsx';
import { useListToolbarTabsFit } from '@/components/contract-ui/useListToolbarTabsFit.js';
import { useIsPhoneViewport } from '@/hooks/useIsPhoneViewport.js';
import { CurrencyRatesList } from './CurrencyRatesList.jsx';
import { ManualRateDialog, DIALOG_MODES } from './ManualRateDialog.jsx';
import {
  fetchCurrentRates, fetchHistory, deleteManualRate, fetchServerClock, fetchManualCurrencyOptions,
} from './conversionRatesApi.js';
import {
  DEFAULT_PERIOD, PERIODS, STATUSES, RATE_STATUS, NO_ZONE,
  buildHistoryCriteria, buildCurrencyList, periodBounds, displayValidTo, formatWallClock,
  createZoneView, withZone, formatInZone,
} from './conversionRatesModel.js';
import { formatRate } from './conversionRatesFormat.js';

// Exactly the chrome of ListView's toolbar Imprimir button (outline Button, 40px square, #828FA3
// icon), the same look as the shared RefreshButton next to it. ListView keeps that class string
// private (no shared constant exists), so it is mirrored here verbatim.
const ICON_BUTTON_CLASS = 'text-[#828FA3] font-normal h-10 w-10 p-0 rounded-lg bg-card [&_svg]:size-5 hover:bg-[hsl(var(--muted))] hover:text-[#828FA3]';
const DEFAULT_SORT = { key: 'validFromDate', direction: 'desc' };
const PERIOD_LABEL = {
  last30: 'convRatePeriodLast30',
  thisMonth: 'convRatePeriodThisMonth',
  thisYear: 'convRatePeriodThisYear',
  custom: 'convRatePeriodCustom',
};
const STATUS_LABEL = { [RATE_STATUS.CURRENT]: 'convRateStatusCurrent', [RATE_STATUS.HISTORIC]: 'convRateStatusHistoric' };

/** Filters, kept in the URL so "Copiar enlace" shares them and Back restores them. */
export function readFilters(params) {
  const pick = (key, allowed, fallback) => (allowed.includes(params.get(key)) ? params.get(key) : fallback);
  return {
    currencyId: params.get('currency') || null,
    period: pick('period', PERIODS, DEFAULT_PERIOD),
    customFrom: params.get('from') || null,
    customTo: params.get('to') || null,
    status: pick('status', STATUSES, 'all'),
  };
}

export function writeFilters(filters) {
  const params = new URLSearchParams();
  if (filters.currencyId) params.set('currency', filters.currencyId);
  if (filters.period !== DEFAULT_PERIOD) params.set('period', filters.period);
  if (filters.period === 'custom' && filters.customFrom) params.set('from', filters.customFrom);
  if (filters.period === 'custom' && filters.customTo) params.set('to', filters.customTo);
  if (filters.status !== 'all') params.set('status', filters.status);
  return params;
}

/** Display name of a currency ("Euro"), from Intl — used where no action serves the AD name. */
function currencyDisplayName(iso, locale) {
  if (!iso) return '';
  try {
    const name = new Intl.DisplayNames([String(locale || 'es_ES').replace('_', '-')], { type: 'currency' }).of(iso);
    return name ? name.charAt(0).toUpperCase() + name.slice(1) : '';
  } catch {
    return '';
  }
}

/**
 * Print rows: every forward rate of the listed currencies, in list order, as display strings (the
 * drawer prints what it is given). Datetimes in the viewer's zone (`zone`, see `createZoneView`);
 * the zone is named in the column headers.
 */
export function buildPrintRows(entries, ui, zone = NO_ZONE) {
  const out = [];
  for (const entry of entries) {
    for (const row of entry.rows) {
      out.push({
        currency: entry.isoCode,
        origin: ui(row.sMFCRSynced === true ? 'convRateOriginAuto' : 'convRateOriginManual'),
        validFrom: formatWallClock(zone.show(row.validFromDate)),
        validTo: displayValidTo(row, zone) ?? '—',
        rate: formatRate(row.multipleRateBy),
        inverse: formatRate(row.divideRateBy),
        status: ui(STATUS_LABEL[row.etgoRateStatus] ?? 'convRateStatusHistoric'),
      });
    }
  }
  return out;
}

/**
 * The period's bounds, sent as the server's wall clock: the period's days are the viewer's days.
 */
export function serverPeriodBounds(filters, zone) {
  const bounds = periodBounds(filters.period, { from: filters.customFrom, to: filters.customTo });
  return {
    from: bounds.from ? zone.send(bounds.from) : null,
    to: bounds.to ? zone.send(bounds.to) : null,
  };
}

/** The period filter trigger label: a calendar icon before the translated period name. */
function PeriodLabel({ label }) {
  return (
    <span className="inline-flex items-center gap-1">
      <CalendarBlankIcon className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" data-testid="CalendarBlankIcon__convrate-period" />
      {label}
    </span>
  );
}

/** `labelFor` of the period filter, built outside the page so no component is defined inside it. */
function periodLabelRenderer(ui) {
  return (p) => <PeriodLabel label={ui(PERIOD_LABEL[p])} data-testid={`PeriodLabel__convrate-period-${p}`} />;
}

/**
 * What the list shows while the server zone is unknown: nothing, as loading — so the times never
 * render unconverted first and then jump.
 */
function listStateOf(zoneReady, entries, loading, loaded) {
  if (zoneReady) return { entries, loading, loaded };
  return { entries: [], loading: true, loaded: false };
}

/**
 * Server names and symbols of the manual currencies (`manualCurrencyOptions` with
 * `withoutRates: false`, one request), by currency id: the name a currency with no rate in force
 * shows — `currentRates` only names the ones that have one. The same translated name the GO
 * currency selectors show; an empty map when the request fails.
 */
function useServerCurrencyNames(apiFetch) {
  const [byId, setById] = useState(() => new Map());
  useEffect(() => {
    const ctrl = new AbortController();
    Promise.resolve()
      .then(() => fetchManualCurrencyOptions(apiFetch, ctrl.signal, { withoutRates: false }))
      .then((list) => setById(new Map((list ?? []).map((c) => [c.id, c]))))
      .catch(() => {});
    return () => ctrl.abort();
  }, [apiFetch]);
  return byId;
}

/**
 * A listed currency with its name and symbol: the server's (`currentRates`, else
 * `manualCurrencyOptions`), `Intl` only when the server gives none.
 */
export function withCurrencyNames(entry, serverNames, locale) {
  const server = serverNames.get(entry.currencyId);
  return {
    ...entry,
    name: entry.name || server?.name || currencyDisplayName(entry.isoCode, locale),
    symbol: entry.symbol || server?.symbol || getCurrencySymbol(entry.isoCode),
  };
}

/**
 * The server's time zone (`serverClock.timeZone`), read once: `{ready, zone}`. `ready` turns true
 * when the answer arrives or fails — a failure (or an answer with no zone) leaves `zone` null, and
 * the page then shows the server's wall clock unconverted, as before the zone was known.
 */
function useServerZone(apiFetch) {
  const [state, setState] = useState({ ready: false, zone: null });
  useEffect(() => {
    const ctrl = new AbortController();
    Promise.resolve()
      .then(() => fetchServerClock(apiFetch, ctrl.signal))
      .then((clock) => setState({ ready: true, zone: clock?.timeZone ?? null }))
      .catch((e) => { if (e?.name !== 'AbortError') setState({ ready: true, zone: null }); });
    return () => ctrl.abort();
  }, [apiFetch]);
  return state;
}

/**
 * ETP-6365 — "Conversión de divisas" (Currency Conversion), the redesign of the Conversion Rates
 * window (spec `conversion-rates`, entity `conversionRate`), design v3: a toolbar with the
 * Divisa / Periodo / Estado filters, and ONE accordion list with a row per currency (rate in force
 * from `currentRates`) that expands into its rates of the period (forward rows, filtered in the
 * backend).
 *
 * Writes are manual rates only: "Nueva divisa" (a first rate for a currency with none), "+ Nueva
 * tasa" (a new range for a manual currency), Modificar (the rate only) and Eliminar on any manual
 * row. Every rule (inverse rate, closing the previous range, overlap, no future start) is enforced
 * by the server; this page shows its preview and its messages.
 *
 * Every datetime is shown and typed in the BROWSER's zone (the server keeps its own wall clock):
 * the server zone comes from `serverClock`, the list waits for it so the times never jump.
 */
export default function ConversionRatesPage({ apiBaseUrl }) {
  const ui = useUI();
  const periodLabelFor = useMemo(() => periodLabelRenderer(ui), [ui]);
  const { locale } = useLocaleSwitch();
  const apiFetch = useApiFetch(apiBaseUrl);
  const isPhone = useIsPhoneViewport();
  // Export is always compact on a phone, so there is nothing to measure there.
  const toolbarFit = useListToolbarTabsFit(false, { compactable: !isPhone });
  const orgIso = useCurrency();
  const orgCurrencyId = useCurrencyId();
  const orgName = useMemo(() => currencyDisplayName(orgIso, locale), [orgIso, locale]);
  const title = ui('convRateWindowTitle');
  const serverZone = useServerZone(apiFetch);
  // The zone is named in the UI language (QA CP-2/7/11: «hora estándar de Argentina», not «GMT-3»).
  const zone = useMemo(() => createZoneView(serverZone.zone, undefined, undefined, locale), [serverZone.zone, locale]);
  const serverNames = useServerCurrencyNames(apiFetch);

  // ── Filters (URL) ───────────────────────────────────────────────────────────
  const [searchParams, setSearchParams] = useSearchParams();
  const searchKey = searchParams.toString();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-parse only when the query changes
  const filters = useMemo(() => readFilters(searchParams), [searchKey]);
  const updateFilters = useCallback((patch) => {
    setSearchParams(writeFilters({ ...filters, ...patch }), { replace: true });
  }, [filters, setSearchParams]);

  // ── Rates in force (currency header lines) ──────────────────────────────────
  const [currentRates, setCurrentRates] = useState([]);
  const loadCurrent = useCallback(async (signal) => {
    try {
      setCurrentRates(await fetchCurrentRates(apiFetch, signal));
    } catch (e) {
      if (e?.name !== 'AbortError') setCurrentRates([]);
    }
  }, [apiFetch]);

  // ── Rates of the period (expanded content) ──────────────────────────────────
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  // The criteria `rows` were read with: it differs from `criteria` from the very render a filter changes.
  const [rowsCriteria, setRowsCriteria] = useState(null);
  const criteria = useMemo(() => buildHistoryCriteria({
    orgCurrencyId,
    currencyId: filters.currencyId,
    status: filters.status,
    bounds: serverPeriodBounds(filters, zone),
  }), [orgCurrencyId, filters, zone]);
  const historyAbort = useRef(null);
  const loadHistory = useCallback(async () => {
    // Without the organization currency the inverse rows could not be told apart, and without the
    // server zone the period bounds could not be converted: wait for both.
    if (!orgCurrencyId || !serverZone.ready) return;
    historyAbort.current?.abort();
    const ctrl = new AbortController();
    historyAbort.current = ctrl;
    setLoading(true);
    setLoadError(false);
    try {
      const data = await fetchHistory(apiFetch, criteria, ctrl.signal);
      if (historyAbort.current === ctrl) {
        setRows(data);
        setRowsCriteria(criteria);
      }
    } catch (e) {
      if (e?.name !== 'AbortError' && historyAbort.current === ctrl) {
        setRows([]);
        setLoadError(true);
      }
    } finally {
      if (historyAbort.current === ctrl) {
        setLoading(false);
        setLoaded(true);
      }
    }
  }, [apiFetch, criteria, orgCurrencyId, serverZone.ready]);

  useEffect(() => {
    const ctrl = new AbortController();
    loadCurrent(ctrl.signal);
    return () => ctrl.abort();
  }, [loadCurrent]);
  useEffect(() => { loadHistory(); }, [loadHistory]);
  useEffect(() => () => historyAbort.current?.abort(), []);

  const reloadAll = useCallback(() => {
    loadCurrent();
    loadHistory();
  }, [loadCurrent, loadHistory]);

  // ── Currency list, sort, accordion ──────────────────────────────────────────
  const [sort, setSort] = useState(DEFAULT_SORT);
  const entries = useMemo(() => buildCurrencyList(currentRates, rows, { currencyId: filters.currencyId, sort })
    .map((e) => withCurrencyNames(e, serverNames, locale)), [currentRates, rows, filters.currencyId, sort, locale, serverNames]);
  const entryById = useMemo(() => new Map(entries.map((e) => [e.currencyId, e])), [entries]);
  // Divisa options: every currency known to the page, not narrowed by the Divisa filter itself.
  const currencyOptions = useMemo(
    () => buildCurrencyList(currentRates, rows).map((e) => ({ id: e.currencyId, iso: e.isoCode })),
    [currentRates, rows],
  );
  const [expanded, setExpanded] = useState(() => new Set());
  const toggleCurrency = useCallback((id) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  // Filtering by one currency opens it.
  useEffect(() => {
    if (filters.currencyId) setExpanded((prev) => (prev.has(filters.currencyId) ? prev : new Set(prev).add(filters.currencyId)));
  }, [filters.currencyId]);
  const sortColumns = useMemo(() => [
    { key: 'validFromDate', labels: { [locale]: ui('convRateValidFrom') } },
    { key: 'validToDate', labels: { [locale]: ui('convRateValidTo') } },
    { key: 'multipleRateBy', labels: { [locale]: ui('convRateOneOrg', { currency: orgIso ?? '' }) } },
  ], [ui, locale, orgIso]);
  const selectSort = useCallback((key) => {
    setSort((prev) => (prev.key === key
      ? { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
      : { key, direction: 'desc' }));
  }, []);

  // ── Dialogs ─────────────────────────────────────────────────────────────────
  const [dialog, setDialog] = useState(null);
  const closeDialog = useCallback(() => setDialog(null), []);
  const openNewCurrency = useCallback(() => setDialog({ mode: DIALOG_MODES.NEW_CURRENCY }), []);
  const openNewRate = useCallback((entry) => setDialog({ mode: DIALOG_MODES.NEW_RATE, currency: entry }), []);
  const openEdit = useCallback((row) => {
    const entry = entryById.get(row.toCurrency);
    setDialog({
      mode: DIALOG_MODES.EDIT,
      row,
      currency: entry ?? { currencyId: row.toCurrency, isoCode: row['toCurrency$_identifier'] ?? '' },
    });
  }, [entryById]);
  const onSaved = useCallback(() => {
    setDialog(null);
    toast.success(ui('convRateSaved'));
    reloadAll();
  }, [ui, reloadAll]);

  const [pendingDelete, setPendingDelete] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  // Synchronous in-flight guard: `deletingId` disables the button only after a render, which a
  // fast double click on "Eliminar" can beat.
  const deleteInFlight = useRef(false);
  const confirmDelete = useCallback(async () => {
    const row = pendingDelete;
    if (!row || deleteInFlight.current) return;
    deleteInFlight.current = true;
    setDeletingId(row.id);
    try {
      const res = await deleteManualRate(apiFetch, row.id);
      if (!res.ok) {
        toast.error(await extractErrorMessage(res, ui));
        return;
      }
      toast.success(ui('convRateDeleted'));
      setPendingDelete(null);
      reloadAll();
    } catch (e) {
      toast.error(e?.message || ui('convRateDeleteFailed'));
    } finally {
      deleteInFlight.current = false;
      setDeletingId(null);
    }
  }, [pendingDelete, apiFetch, ui, reloadAll]);

  // Export saves what `rows` holds under the current filters' header, so the two have to match.
  const rowsAreCurrent = rowsCriteria === criteria && !loading && !loadError;

  // ── Page meta / toolbar ─────────────────────────────────────────────────────
  useSetPageMeta({
    title,
    breadcrumb: `${ui('settings')} / ${title}`,
    recordCount: loaded ? entries.length : undefined,
  }, [title, entries.length, loaded]);
  const copyPageLink = useCopyPageLink();

  // ── Imprimir: the app's list print drawer, fed with the listed rates ────────
  const [printOpen, setPrintOpen] = useState(false);
  const printColumns = useMemo(() => [
    { key: 'currency', label: ui('convRateCurrency') },
    { key: 'origin', label: ui('convRateOrigin') },
    { key: 'validFrom', label: withZone(ui('convRateValidFromDateTime'), zone.label, ui) },
    { key: 'validTo', label: withZone(ui('convRateValidToDateTime'), zone.label, ui) },
    { key: 'rate', label: ui('convRateOneOrg', { currency: orgIso ?? '' }) },
    { key: 'inverse', label: ui('convRateInverseHeader', { currency: orgIso ?? '' }) },
    { key: 'status', label: ui('convRateStatus') },
  ], [ui, orgIso, zone]);
  const printRows = useMemo(() => (printOpen ? buildPrintRows(entries, ui, zone) : null), [printOpen, entries, ui, zone]);
  const printFilters = useMemo(() => {
    const list = [];
    if (filters.currencyId) {
      list.push({ label: ui('convRateCurrency'), value: entryById.get(filters.currencyId)?.isoCode ?? filters.currencyId });
    }
    list.push({ label: ui('convRatePeriod'), value: ui(PERIOD_LABEL[filters.period]) });
    if (filters.status !== 'all') list.push({ label: ui('convRateStatus'), value: ui(STATUS_LABEL[filters.status]) });
    return list;
  }, [filters, entryById, ui]);

  const isoById = useMemo(() => new Map(currencyOptions.map((o) => [o.id, o.iso])), [currencyOptions]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto rounded-tl-2xl bg-card" data-testid="convrate-page">
      <div className="flex flex-col gap-5 px-4 pb-8 pt-3">
        <div ref={toolbarFit.rowRef} className="flex min-h-14 flex-wrap items-center justify-between gap-2 p-2" data-testid="convrate-toolbar">
          <div ref={toolbarFit.leftRef} className="flex flex-wrap items-center gap-2" data-testid="convrate-filters">
            <DistinctValuesFilter
              value={filters.currencyId}
              onChange={(v) => updateFilters({ currencyId: v || null })}
              codes={currencyOptions.map((o) => o.id)}
              labelFor={(id) => isoById.get(id) ?? id}
              allLabel={ui('convRateAllCurrencies')}
              heading={ui('convRateCurrency')}
              searchPlaceholder={ui('searchValues')}
              popoverWidth="w-56"
              triggerTestId="convrate-filter-currency"
              data-testid="DistinctValuesFilter__convrate-currency" />
            <DistinctValuesFilter
              value={filters.status === 'all' ? null : filters.status}
              onChange={(v) => updateFilters({ status: v || 'all' })}
              codes={[RATE_STATUS.CURRENT, RATE_STATUS.HISTORIC]}
              labelFor={(st) => ui(STATUS_LABEL[st])}
              allLabel={ui('convRateAllStatuses')}
              heading={ui('convRateStatus')}
              searchable={false}
              searchPlaceholder={ui('searchValues')}
              popoverWidth="w-56"
              triggerTestId="convrate-filter-status"
              data-testid="DistinctValuesFilter__convrate-status" />
            <DistinctValuesFilter
              value={filters.period}
              onChange={(v) => updateFilters({ period: v || DEFAULT_PERIOD })}
              codes={[...PERIODS]}
              labelFor={periodLabelFor}
              renderLabel={(p) => ui(PERIOD_LABEL[p])}
              allLabel={null}
              heading={ui('convRatePeriod')}
              searchable={false}
              searchPlaceholder={ui('searchValues')}
              popoverWidth="w-56"
              triggerTestId="convrate-filter-period"
              data-testid="DistinctValuesFilter__convrate-period" />
            {filters.period === 'custom' && (
              <>
                <div className="w-[160px]">
                  <DateField
                    value={filters.customFrom ?? ''}
                    onChange={(iso) => updateFilters({ customFrom: iso || null })}
                    placeholder={ui('convRatePeriodFrom')}
                    data-testid="convrate-filter-custom-from" />
                </div>
                <div className="w-[160px]">
                  <DateField
                    value={filters.customTo ?? ''}
                    onChange={(iso) => updateFilters({ customTo: iso || null })}
                    placeholder={ui('convRatePeriodTo')}
                    data-testid="convrate-filter-custom-to" />
                </div>
              </>
            )}
          </div>
          <div
            ref={toolbarFit.actionsRef}
            className="flex items-center gap-2 max-md:min-w-0 max-md:max-w-full max-md:shrink max-md:flex-wrap"
            data-testid="convrate-toolbar-actions">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={copyPageLink}
              title={ui('copyLink')}
              aria-label={ui('copyLink')}
              className={ICON_BUTTON_CLASS}
              data-testid="convrate-share">
              <LinkSimpleIcon className="h-5 w-5" data-testid="LinkSimpleIcon__convrate" />
            </Button>
            <ListSortPopover
              columns={sortColumns}
              sortColumn={sort.key}
              sortDirection={sort.direction}
              onSelect={selectSort}
              onClear={() => setSort(DEFAULT_SORT)}
              isDefaultSort={sort.key === DEFAULT_SORT.key && sort.direction === DEFAULT_SORT.direction}
              data-testid="ListSortPopover__convrate" />
            <RefreshButton onRefresh={reloadAll} label={ui('refresh')} data-testid="RefreshButton__convrate" />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPrintOpen(true)}
              aria-label={ui('print')}
              title={ui('print')}
              className={ICON_BUTTON_CLASS}
              data-testid="convrate-print">
              <PrinterIcon className="h-5 w-5" data-testid="PrinterIcon__convrate" />
            </Button>
            <ListDownloadMenu
              windowName="conversion-rates"
              compact={isPhone || toolbarFit.compactActions}
              disabled={!rowsAreCurrent}
              title={title}
              columns={printColumns}
              getRows={() => buildPrintRows(entries, ui, zone)}
              activeFilters={printFilters}
              apiBaseUrl={apiBaseUrl}
              entity="conversionRate"
              data-testid="ListDownloadMenu__convrate" />
            <Button
              type="button"
              onClick={openNewCurrency}
              className="h-10 gap-1 rounded-lg px-3 py-2 text-sm font-medium [&_svg]:size-5"
              data-testid="convrate-new-currency">
              <PlusIcon className="h-5 w-5" data-testid="PlusIcon__convrate" />
              {ui('convRateNewCurrency')}
            </Button>
          </div>
        </div>

        <CurrencyRatesList
          {...listStateOf(serverZone.ready, entries, loading, loaded)}
          orgIso={orgIso ?? ''}
          expanded={expanded}
          onToggle={toggleCurrency}
          zone={zone}
          error={loadError}
          onNewRate={openNewRate}
          onEdit={openEdit}
          onDelete={setPendingDelete}
          deletingId={deletingId}
          ui={ui}
          data-testid="CurrencyRatesList__convrate" />
      </div>

      {dialog && (
        <ManualRateDialog
          open
          mode={dialog.mode}
          currency={dialog.currency}
          row={dialog.row}
          orgIso={orgIso ?? ''}
          orgName={orgName}
          apiFetch={apiFetch}
          zone={zone}
          onClose={closeDialog}
          onSaved={onSaved}
          ui={ui}
          data-testid="ManualRateDialog__86dbea" />
      )}
      <DeleteConfirmDialog
        open={pendingDelete != null}
        count={1}
        deleting={deletingId != null}
        onConfirm={confirmDelete}
        onClose={() => setPendingDelete(null)}
        testIdScope="convrate-delete"
        title={ui('convRateDeleteTitle')}
        message={pendingDelete ? ui('convRateDeleteMessage', {
          currency: entryById.get(pendingDelete.toCurrency)?.isoCode ?? pendingDelete['toCurrency$_identifier'] ?? '',
          from: formatInZone(pendingDelete.validFromDate, zone, ui),
        }) : null}
        notice={<p className="text-sm text-muted-foreground" data-testid="convrate-delete-notice">{ui('convRateDeleteNotice')}</p>}
        data-testid="DeleteConfirmDialog__86dbea" />
      <ReportDrawer
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        windowName="conversion-rates"
        title={title}
        columns={printColumns}
        rows={printRows}
        activeFilters={printFilters}
        apiBaseUrl={apiBaseUrl}
        entity="conversionRate"
        data-testid="ReportDrawer__convrate" />
    </div>
  );
}
