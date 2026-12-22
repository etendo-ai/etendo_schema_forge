import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CircleNotchIcon } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useSetPageMeta } from '@/components/layout/PageMetaContext';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { useUI, useMenuLabel, useLocaleSwitch } from '@/i18n';
import { formatCalendarDate, todayCalendarISO } from '@/lib/dateOnly.js';
import { reportCategoryMenuKey } from '@/components/reports/reportCategories.js';
import DynamicStockPanel, { measureOptionsOf } from './DynamicStockPanel.jsx';
import DynamicStockTable from './DynamicStockTable.jsx';
import DynamicStockKpis from './DynamicStockKpis.jsx';
import DynamicStockDrillPanel from './DynamicStockDrillPanel.jsx';
import { ExportButtons, ReportChips, ReportError, ReportFreshness, downloadRender, ERROR_KEYS, pick, queryErrorText, syncReportUrl } from './reportChrome.jsx';
import { useReportQuery } from './useReportQuery.js';
import { useReportLayout } from './useReportLayout.js';
import { useReportDefaults } from './useReportDefaults.js';
import { useRestoredPickerNames } from './useRestoredPickerNames.js';
import { useProductsPrunedToCategories } from './usePruneProductsToCategories.js';
import { REPORT_EVENTS, STOCK_FILTER_TYPES, filterTypeOf, useReportTelemetry } from './reportTelemetry.js';
import { endShortcutState } from './dynamicDates.js';
import { readReportUrlState, urlStateSpec } from './reportUrlState.js';
import { expandedNodeIdsParam, visibleRows } from './reportTree.js';
import {
  clampCompareDate, clampStockDate, compareDateOf, defaultCustomCompareDate, defaultStockLevel, drillPeriod, drillTarget, levelToggleType, nextSort, sortForMeasure,
  stockCompareModes, stockExpansion, stockLevelCount, stockQueryParams, stockSelectorFor,
} from './stockReport.js';

/** The Stock report names itself so in telemetry, whatever its contract id is (ETP-6417). */
const TELEMETRY_SPEC_NAME = 'stock_report';
const STOCK_REQUIRED_PARAMS = Object.freeze(['orgId', 'dateTo']);
const DEFAULT_SHORTCUTS = Object.freeze(['today', 'lastMonthEnd', 'lastQuarterEnd', 'lastFiscalYearEnd']);
// The order of the scope pickers in the panel (the contract lists them in another one).
const PICKER_ORDER = Object.freeze(['warehouse', 'product-category', 'product', 'product-all']);

const isOn = (value) => value === true || value === 'true';

/** What a change of the panel really sets: the date held to today, a grouping that frees the second level, the "Otra fecha…" start and the sort a measure keeps. */
function normalizeUserPatch(rawPatch, state, today) {
  const patch = { ...rawPatch };
  if ('dateTo' in patch) patch.dateTo = clampStockDate(patch.dateTo, today);
  if ('groupBy' in patch && (patch.groupBy === 'none' || patch.groupBy === state.thenBy)) patch.thenBy = 'none';
  // "Otra fecha…" starts on the end of the month before the stock date.
  if (patch.compare === 'custom' && !state.compareDate && !('compareDate' in patch)) patch.compareDate = defaultCustomCompareDate(patch.dateTo ?? state.dateTo);
  // Hiding the measure the table is sorted by moves the sort to the one that stays.
  if ('measure' in patch) {
    const sortBy = sortForMeasure(state.sortBy, patch.measure);
    if (sortBy !== state.sortBy) patch.sortBy = sortBy;
  }
  return patch;
}

/** The filters the view starts on, and goes back to on "Limpiar filtros". */
function initialState(orgId, today, report, pickers) {
  const params = report.parameters || [];
  const defaultOf = (name, fallback) => params.find((p) => p.name === name)?.default ?? fallback;
  const state = {
    orgId: orgId || '', dateTo: today, compare: '', compareDate: '',
    includeZeroStock: isOn(defaultOf('includeZeroStock', false)),
    groupBy: defaultOf('groupBy', 'warehouse'), thenBy: defaultOf('thenBy', 'none'), measure: defaultOf('measure', 'both'),
    sortBy: '', sortDir: 'asc',
  };
  for (const { name } of pickers) Object.assign(state, { [name]: '', [`_display_${name}`]: '', [`_names_${name}`]: null, [`_items_${name}`]: null });
  return state;
}

/** What the contract declares for the options of a select: its own list, labelled for `locale`. */
const optionsOf = (declared, locale) => (declared?.options ?? []).map((o) => ({ value: o.value, label: pick(o.label, locale) }));

/** The groupBy options: one per dimension filter that declares a `groupByValue`, plus "Sin agrupar". */
function groupByOptionsOf(params, locale, noGrouping) {
  const declared = params.find((p) => p.name === 'groupBy');
  const base = declared?.options ? optionsOf(declared, locale) : params.filter((p) => p.groupByValue).map((p) => ({ value: p.groupByValue, label: pick(p.label, locale) }));
  const order = ['warehouse', 'category', 'product'];
  return [...base.sort((a, b) => order.indexOf(a.value) - order.indexOf(b.value)), { value: 'none', label: noGrouping }];
}

/** Everything the view reads off the contract: pickers, group options, shortcuts. */
function useStockContract(report, locale, ui) {
  const params = useMemo(() => report.parameters || [], [report]);
  const pickers = useMemo(() => [...urlStateSpec(report).pickers].sort((a, b) => PICKER_ORDER.indexOf(a.selector) - PICKER_ORDER.indexOf(b.selector)), [report]);
  const groupByOptions = useMemo(() => groupByOptionsOf(params, locale, ui('dynamicReportNoGrouping')), [params, locale, ui]);
  const thenByOptions = useMemo(() => optionsOf(params.find((p) => p.name === 'thenBy'), locale), [params, locale]);
  const measureOptions = useMemo(() => measureOptionsOf(params.find((p) => p.name === 'measure')?.options, ui, (l) => pick(l, locale)), [params, locale, ui]);
  const shortcuts = useMemo(() => (params.find((p) => p.name === 'dateTo')?.shortcuts ?? DEFAULT_SHORTCUTS).filter((k) => DEFAULT_SHORTCUTS.includes(k)), [params]);
  const compareModes = useMemo(() => stockCompareModes(params), [params]);
  return { params, pickers, groupByOptions, thenByOptions, measureOptions, shortcuts, compareModes };
}

/** The filter chips under the title: stock date, org (multi-org roles), the scope pickers and the comparison. */
function buildStockChips({ state, ui, label, fmt, orgName, multiOrg, pickers, compareDate }) {
  return [
    { key: 'stockDate', label: ui('stockReportStockAsOf'), value: fmt(state.dateTo) },
    multiOrg && orgName && { key: 'org', label: label('orgId'), value: orgName },
    ...pickers.map(({ name }) => state[name] && { key: name, label: label(name), value: state[`_display_${name}`] || state[name], clear: { [name]: '', [`_display_${name}`]: '', [`_names_${name}`]: null, [`_items_${name}`]: null } }),
    compareDate && { key: 'compare', label: ui('dynamicReportComparedWith'), value: fmt(compareDate), clear: { compare: '' } },
  ].filter(Boolean);
}

const COMPARE_LABEL_KEYS = { 'previous-month': 'stockReportComparePreviousMonth', 'same-last-year': 'stockReportCompareLastYear', custom: 'stockReportCompareCustom' };

/** The compare select: none, then the comparisons the contract declares (the chip and the column headers name the date). */
function compareOptionsOf(ui, modes) {
  return [['', ui('stockReportNoComparison')], ...modes.map((mode) => [mode, ui(COMPARE_LABEL_KEYS[mode])])];
}

/**
 * The state a URL carries, applied over the initial one; the stock date is never in the future, and a custom compared date after
 * it is brought back to it (`clamped`, for the hint) exactly as in the panel, so the link is normalised by the URL sync.
 */
function restoredState(initial, search, report, orgIds, today) {
  const restored = readReportUrlState(search, report, { orgIds });
  const state = { ...initial, ...restored };
  state.dateTo = clampStockDate(state.dateTo, today);
  const fix = clampCompareDate(state, {});
  return { state: { ...state, compareDate: fix.compareDate }, clamped: fix.clamped };
}

/**
 * ETP-6417 — the interactive Stock report (`tree: 'groups'`, behind `dynamic-stock-report`): a stock at a date, grouped by
 * warehouse / category / product (two levels at most), with a comparison against another date, the summary strip, the
 * drill-down to a product's movements and exports that print what the screen shows. Every control applies on change
 * through `useReportQuery`, like the other interactive reports; what the report offers comes from its contract.
 * "Nivel" opens the groups down to a level (the first group level on load). Turning a comparison on folds the panel, at any
 * width and with any measure (the compared columns need the room), with a toast saying so: the contract's
 * `layout.autoCollapseOn: ['compare']`, run by the engine's `useReportLayout`. A page that opens with a comparison in the URL
 * folds it too (silently, session only).
 */
export default function DynamicStockView({ report, onBack, selectedOrgId, roleOrgs = [], source = 'deep_link', search, onSearchChange }) {
  const ui = useUI();
  const tMenu = useMenuLabel();
  const { locale } = useLocaleSwitch();
  const apiFetch = useApiFetch('');
  const title = pick(report.title, locale) || report.id;
  const { params, pickers, groupByOptions, thenByOptions, measureOptions, shortcuts, compareModes } = useStockContract(report, locale, ui);
  // The Stock panel names its scope pickers in the plural (`dynamicLabel`); the old viewer keeps the singular `label`.
  const label = (name) => { const declared = params.find((p) => p.name === name); return pick(declared?.dynamicLabel ?? declared?.label, locale) || name; };
  const sectionLabel = (id) => pick((report.sections || []).find((s) => s.id === id)?.label, locale);
  const orgs = useMemo(() => roleOrgs.filter((o) => o?.id && o.id !== '0'), [roleOrgs]);
  const multiOrg = orgs.length > 1;
  const fmt = useCallback((d) => (d ? formatCalendarDate(d, locale.replace('_', '-')) : ''), [locale]);

  useSetPageMeta({
    title,
    breadcrumb: [{ label: tMenu(reportCategoryMenuKey(report.category, 'Finance')) }, { label: tMenu('Reports'), href: `/report-viewer?category=${report.category || 'finance'}` }, { label: title }],
  }, [title]);

  const defaults = useReportDefaults(selectedOrgId); // the fiscal years, for "Fin del año anterior"
  const [today] = useState(() => todayCalendarISO());
  const [{ initialRestore }] = useState(() => ({ initialRestore: restoredState(initialState(selectedOrgId, today, report, pickers), search ?? window.location.search, report, orgs.map((o) => o.id), today) }));
  const [state, setState] = useState(initialRestore.state);
  // A restored product resolves through the same selector the picker lists (a never-moved product is not in the contract's `product` one).
  const restorePickers = useMemo(() => pickers.map((p) => ({ ...p, selector: stockSelectorFor(p.selector) })), [pickers]);
  useRestoredPickerNames(restorePickers, state, setState);
  useProductsPrunedToCategories(state, setState);
  // Every change goes back to the URL, minus the defaults (replace: filter tweaks do not fill the back history).
  const searchRef = useRef(search);
  searchRef.current = search;
  useEffect(() => {
    syncReportUrl({ state, report, selectedOrgId, opening: { dateTo: today }, current: searchRef.current ?? window.location.search, onSearchChange });
  }, [state, report, selectedOrgId, today, onSearchChange]);

  const change = useCallback((patch) => setState((s) => ({ ...s, ...patch })), []);
  // The date a custom comparison was brought back to (it cannot be after the stock date), '' when it was not.
  const [compareClamped, setCompareClamped] = useState(initialRestore.clamped);
  const compareDate = compareDateOf(state.compare, state.dateTo, state.compareDate);
  const queryParams = useMemo(
    () => stockQueryParams({ state, orgId: state.orgId, compareDate }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the state keys the request reads are listed here
    [state.orgId, state.dateTo, compareDate, state.groupBy, state.thenBy, state.sortBy, state.sortDir, state.includeZeroStock, state.M_Warehouse_ID, state.M_Product_Category_ID, state.M_Product_ID],
  );
  const paramsKey = JSON.stringify(queryParams);
  // ETP-6510: every control commits explicitly (pick, Enter, click), nothing sends per keystroke, so there is nothing to wait for.
  const { data, loading, error, errorCode, settled, asOf, refresh } = useReportQuery(report.id, queryParams, { locale, cache: true, required: STOCK_REQUIRED_PARAMS, debounceMs: 0 });
  const telemetry = useReportTelemetry(report.id, { source, paramsKey, settled, errorCode, specName: TELEMETRY_SPEC_NAME });

  // The template's state (ETP-6511): the panel hides on a button or when a comparison turns on (the contract's
  // `layout.autoCollapseOn: ['compare']`); the button the user was on disappears, so focus moves. A page that opens with a
  // comparison already on (reload, shared link) folds the panel silently, once, for the session (`restored`).
  const tpl = useReportLayout(report, { emit: telemetry.emit, restored: { compare: Boolean(initialRestore.state.compare) } });

  // Folding: a level (the groups above it are open) plus the rows the user flipped since, applied to every answer.
  const [fold, setFold] = useState(() => ({ level: defaultStockLevel(state), flipped: new Set() }));
  const levels = stockLevelCount(state);
  const refold = (level) => setFold({ level, flipped: new Set() });
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const expanded = useMemo(() => stockExpansion(rows, fold), [rows, fold]);
  const shown = useMemo(() => visibleRows(rows, expanded), [rows, expanded]);
  const groupToggled = (type) => telemetry.emit(REPORT_EVENTS.GROUP_TOGGLED, { type, outcome: 'success' });
  const changeLevel = (level) => { groupToggled(levelToggleType(level, levels)); refold(level); };
  const toggleRow = (id) => {
    groupToggled(expanded.has(id) ? 'collapse' : 'expand');
    setFold((f) => {
      const flipped = new Set(f.flipped);
      if (flipped.has(id)) flipped.delete(id); else flipped.add(id);
      return { ...f, flipped };
    });
  };

  // A user's change: marked for report_filter_applied when it changes the request (the measure sends none: emitted here).
  // The defaults and "Limpiar filtros" are not user changes and emit nothing.
  const userChange = (rawPatch) => {
    const patch = normalizeUserPatch(rawPatch, state, today);
    // A compared date is never after the stock date: brought back to it, with a hint that says so.
    const comparedFix = clampCompareDate(state, patch);
    if (comparedFix.clamped) patch.compareDate = comparedFix.clamped;
    if ('compareDate' in patch || 'compare' in patch || 'dateTo' in patch) setCompareClamped(comparedFix.clamped);
    const next = { ...state, ...patch };
    const nextParams = stockQueryParams({ state: next, orgId: next.orgId, compareDate: compareDateOf(next.compare, next.dateTo, next.compareDate) });
    const type = filterTypeOf(patch, STOCK_FILTER_TYPES);
    if ('measure' in patch) telemetry.emit(REPORT_EVENTS.FILTER_APPLIED, { type, outcome: 'success' });
    else if (JSON.stringify(nextParams) !== paramsKey) telemetry.markFilter(type);
    // Turning a comparison on folds the panel so the compared columns fit, at any width and with any measure (this session only,
    // nothing is saved). A comparison that was already on, or a change that does not turn one on, leaves it as it is.
    const turnsComparisonOn = compareDateOf(next.compare, next.dateTo, next.compareDate) && !compareDate;
    if (turnsComparisonOn && tpl.layout.autoCollapseOn.includes('compare') && !tpl.collapsed) {
      tpl.autoCollapse('compare');
      toast(ui('stockReportPanelFolded'));
    }
    // A new first level opens on its first group level; a second level keeps the level (or the first when it was opened by hand).
    if ('groupBy' in patch) refold(defaultStockLevel(next));
    else if ('thenBy' in patch) refold(Math.min(fold.flipped.size ? 1 : (fold.level ?? 1), stockLevelCount(next)));
    change(patch);
  };
  const reset = () => {
    const initial = initialState(selectedOrgId, today, report, pickers);
    setState(initial);
    refold(defaultStockLevel(initial));
  };
  const onSort = (field) => change(nextSort(state, field));

  const years = defaults.years;
  const { dates: shortcutDates, active: shortcut } = endShortcutState(shortcuts, state.dateTo, today, years, defaults.loading);

  // The drill-down: a figure of a single product opens its movements, from the compared date (or 1 January) to the stock date.
  const [drill, setDrill] = useState(null); // the product target and the units that were clicked
  const period = useMemo(() => drillPeriod({ dateTo: state.dateTo, compareDate }), [state.dateTo, compareDate]);
  const openDrill = useCallback((row) => {
    const target = drillTarget(row, rows, state.M_Warehouse_ID);
    if (target) setDrill({ target, clickedUnits: row.qty });
  }, [rows, state.M_Warehouse_ID]);
  const drillable = useCallback((row) => Boolean(drillTarget(row, rows, state.M_Warehouse_ID)), [rows, state.M_Warehouse_ID]);

  const orgName = orgs.find((o) => o.id === state.orgId)?.name;
  const [exporting, setExporting] = useState(null);
  const [exportError, setExportError] = useState(null);
  const exportAs = async (format) => {
    setExporting(format);
    setExportError(null);
    try {
      await downloadRender(apiFetch, report.id, format, {
        format,
        locale,
        params: {
          ...queryParams,
          measure: state.measure,
          // The export prints what the screen shows: the open groups and the rows on screen, by node id (core `isGroupsTreeRender`).
          expandedNodeIds: expandedNodeIdsParam(expanded),
          visibleNodeIds: shown.length ? shown.map((r) => r.node_id).join(',') : undefined,
          // The exported header names the filters, not their ids.
          _display_orgId: orgName,
          ...Object.fromEntries(pickers.map(({ name }) => [`_display_${name}`, state[`_display_${name}`]])),
        },
      });
    } catch (err) {
      setExportError(ui(ERROR_KEYS[err?.code] || 'dynamicReportErrorGeneric'));
    }
    setExporting(null);
  };

  const chips = buildStockChips({ state, ui, label, fmt, orgName, multiOrg, pickers, compareDate });
  const activeFilterCount = chips.filter((c) => c.clear).length;
  const compare = Boolean(compareDate) && Boolean(data?.compare);
  const errorText = queryErrorText(error, errorCode, ui);
  const shownError = errorText || exportError;
  const noRows = data && !rows.length;
  const sort = { sortBy: state.sortBy || 'name', sortDir: state.sortBy ? state.sortDir : 'asc' };

  return (
    <div className="flex-1 min-h-0 flex flex-col" data-testid="DynamicReportView">
      <div className="flex items-center justify-between px-2 py-2 bg-card border-b border-border/30 shrink-0">
        <Button variant="outline" className="h-9 px-3 rounded-lg" data-testid="action-cancel" onClick={onBack}>
          {ui('goBack')}
        </Button>
        <ExportButtons
          exporting={exporting}
          disabled={!data}
          exportTooLong={false}
          onExport={exportAs}
          data-testid="ExportButtons__stock" />
      </div>

      <div className="flex-1 min-h-0 flex flex-col md:flex-row">
        <DynamicStockPanel
          state={state}
          onChange={userChange}
          onShortcut={(kind) => shortcutDates[kind] && userChange({ dateTo: shortcutDates[kind] })}
          shortcut={shortcut}
          shortcutDates={shortcutDates}
          shortcuts={shortcuts}
          orgs={orgs}
          pickers={pickers}
          label={label}
          sectionLabel={sectionLabel}
          groupByOptions={groupByOptions}
          thenByOptions={thenByOptions}
          measureOptions={measureOptions}
          compareOptions={compareOptionsOf(ui, compareModes)}
          compareHint={compareClamped ? ui('stockReportCompareClamped', { date: fmt(compareClamped) }) : ''}
          levels={levels}
          level={fold.flipped.size ? null : fold.level}
          onLevel={changeLevel}
          onExpandAll={() => changeLevel(levels)}
          onCollapseAll={() => changeLevel(1)}
          onReset={reset}
          collapsed={tpl.collapsed}
          onToggleCollapsed={tpl.onToggleCollapsed}
          activeFilterCount={activeFilterCount}
          collapseRef={tpl.collapseRef}
          expandRef={tpl.expandRef}
          data-testid="DynamicStockPanel__c51cea" />

        <main className="flex-1 min-w-0 overflow-auto p-4">
          <div className="bg-card rounded-xl border border-border/40 p-6">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold" data-testid="DynamicReportView__title">{title}</h2>
              {loading && <CircleNotchIcon className="w-4 h-4 animate-spin text-muted-foreground" data-testid="DynamicReportView__loading" />}
              <ReportFreshness asOf={data ? asOf : null} onRefresh={refresh} data-testid="ReportFreshness__stock" />
            </div>

            <ReportChips
              chips={chips}
              ui={ui}
              onClear={userChange}
              data-testid="ReportChips__stock" />

            {shownError && <ReportError
              className="mb-3"
              testId="DynamicReportView__error"
              data-testid="ReportError__be351d">{shownError}</ReportError>}
            {noRows && <p className="text-sm text-muted-foreground" data-testid="DynamicReportView__empty">{ui('noResults')}</p>}

            {rows.length > 0 && (
              <div className={loading ? 'opacity-60 transition-opacity' : undefined}>
                {data?.kpis && <DynamicStockKpis
                  kpis={data.kpis}
                  compare={compare}
                  comparedLabel={fmt(compareDate)}
                  includeZero={state.includeZeroStock}
                  onShowZero={() => userChange({ includeZeroStock: true })}
                  data-testid="DynamicStockKpis__stock" />}
                <DynamicStockTable
                  rows={shown}
                  expanded={expanded}
                  onToggle={toggleRow}
                  measure={state.measure}
                  compare={compare}
                  dates={{ current: fmt(state.dateTo), compared: fmt(compareDate) }}
                  sort={sort}
                  onSort={onSort}
                  totals={data?.totals ?? null}
                  currency={data?.kpis?.currency ?? null}
                  groupBy={data?.groupBy ?? null}
                  thenBy={data?.thenBy ?? null}
                  drillable={drillable}
                  onDrill={openDrill}
                  data-testid="DynamicStockTable__stock" />
              </div>
            )}
          </div>
        </main>
      </div>
      <DynamicStockDrillPanel
        reportTitle={ui('stockReportDrillRootAt', { date: fmt(state.dateTo) })}
        target={drill?.target ?? null}
        period={period}
        orgId={state.orgId}
        scopeWarehouses={state.M_Warehouse_ID}
        scopeWarehouseNames={state._display_M_Warehouse_ID}
        currency={data?.kpis?.currency ?? null}
        clickedUnits={drill?.clickedUnits ?? null}
        drillWidth={tpl.layout.drillWidth}
        session={telemetry.session}
        onClose={() => setDrill(null)}
        data-testid="DynamicStockDrillPanel__stock" />
    </div>
  );
}
