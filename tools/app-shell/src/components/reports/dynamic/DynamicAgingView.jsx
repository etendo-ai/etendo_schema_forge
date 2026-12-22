import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CircleNotchIcon } from '@phosphor-icons/react';
import { Input } from '@/components/ui/input';
import { useSetPageMeta } from '@/components/layout/PageMetaContext';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { getApiBase } from '@/hooks/useNeoResource';
import { useUI, useMenuLabel, useLocaleSwitch } from '@/i18n';
import { formatCalendarDate, todayCalendarISO } from '@/lib/dateOnly.js';
import { reportCategoryMenuKey } from '@/components/reports/reportCategories.js';
import { reportDocumentUrl } from '@/components/reports/reportDocumentUrl.js';
import DynamicAgingPanel from './DynamicAgingPanel.jsx';
import { PANEL_INPUT_CLASS } from './DynamicReportPanel.jsx';
import DynamicAgingTable from './DynamicAgingTable.jsx';
import DynamicReportLayout from './DynamicReportLayout.jsx';
import { useReportDefaults } from './useReportDefaults.js';
import { useReportLayout } from './useReportLayout.js';
import { useReportQuery } from './useReportQuery.js';
import { useRestoredPickerNames } from './useRestoredPickerNames.js';
import { AGING_FILTER_TYPES, REPORT_EVENTS, filterTypeOf, trackReportEvent, useReportTelemetry } from './reportTelemetry.js';
import { endShortcutState } from './dynamicDates.js';
import { readReportUrlState, urlStateSpec } from './reportUrlState.js';
import {
  agingAmountFields, agingBracketColumns, agingBracketDefaults, agingBracketsError, agingExportScope, agingFilterRows, agingInitialState, agingNextSort,
  agingQueryParams, agingRequestBody, agingShortcuts, agingSortRows, agingSource, agingTotals,
} from './agingReport.js';
import { ERROR_KEYS, ExportButtons, ReportChips, ReportError, ReportFreshness, ReportToolbar, baseChips, downloadRender, pick, queryErrorText, syncReportUrl } from './reportChrome.jsx';

/**
 * ETP-6631 — the interactive aging report (`body: 'aging'`, behind `treasury-aging-reports`): the open amounts of each
 * contact at a date, by overdue bracket. It opens loaded at today's date and every filter (date, contact, the four bracket
 * limits) recomputes on change, debounced and aborting (`useReportQuery`), with no "Generar informe".
 *
 * Generic for any aging report: where it reads (`/sws/neo/<report>`, the contract's `neo`) and which window opens an
 * invoice (`docWindow`) come from the report, never from its name. The handler is asked for the documents always, so
 * expanding a contact is instant (`showDetails: true`); the footer is added up here from the rows shown. Exports
 * (`/api/reports/:id/render`) send the same filters and the IDs of the visible and expanded contacts.
 */

const AGING_REQUIRED = Object.freeze(['orgId', 'currentDate']);
const DEFAULT_SORT = Object.freeze({ field: 'bPartner', direction: 'asc' });

/** The state a URL carries applied over the initial one. */
const restoredState = (initial, search, report, orgIds) => ({ ...initial, ...readReportUrlState(search, report, { orgIds }) });

export default function DynamicAgingView({ report, onBack, selectedOrgId, roleOrgs = [], source = 'deep_link', search, onSearchChange }) {
  const ui = useUI();
  const tMenu = useMenuLabel();
  const { locale } = useLocaleSwitch();
  const apiFetch = useApiFetch('');
  const title = pick(report.title, locale) || report.id;
  const params = useMemo(() => report.parameters || [], [report]);
  // The panel and chips name a control by its `dynamicLabel` when declared (Hasta); the old viewer keeps `label`.
  const label = (name) => { const declared = params.find((p) => p.name === name); return pick(declared?.dynamicLabel ?? declared?.label, locale) || name; };
  const sectionLabel = (id) => pick((report.sections || []).find((s) => s.id === id)?.label, locale) || '';
  const spec = useMemo(() => urlStateSpec(report), [report]);
  const pickers = spec.pickers;
  const orgs = useMemo(() => roleOrgs.filter((o) => o?.id && o.id !== '0'), [roleOrgs]);
  const multiOrg = orgs.length > 1;
  const reportSource = useMemo(() => agingSource(report), [report]);
  const fmt = useCallback((d) => (d ? formatCalendarDate(d, locale.replace('_', '-')) : ''), [locale]);

  useSetPageMeta({
    title,
    breadcrumb: [{ label: tMenu(reportCategoryMenuKey(report.category, 'Treasury')) }, { label: tMenu('Reports'), href: `/report-viewer?category=${report.category || 'treasury'}` }, { label: title }],
  }, [title]);

  // The accounting schema the old viewer's `autoDefault` picks: the figures are converted with it, so the totals agree.
  const defaults = useReportDefaults(selectedOrgId);
  const [today] = useState(() => todayCalendarISO());
  const [state, setState] = useState(() => restoredState(agingInitialState(selectedOrgId, today, report, pickers), search ?? window.location.search, report, orgs.map((o) => o.id)));
  useRestoredPickerNames(pickers, state, setState);
  // Every change goes back to the URL, minus the defaults (replace: filter tweaks do not fill the back history).
  const searchRef = useRef(search);
  searchRef.current = search;
  useEffect(() => {
    syncReportUrl({ state, report, selectedOrgId, opening: { dateTo: today }, current: searchRef.current ?? window.location.search, onSearchChange });
  }, [state, report, selectedOrgId, today, onSearchChange]);
  const change = useCallback((patch) => setState((s) => ({ ...s, ...patch })), []);

  const bracketDefaults = useMemo(() => agingBracketDefaults(report), [report]);
  // Active limits that do not ascend (90 / 30) make no sense: nothing is sent, the last good answer stays and the exports wait.
  const bracketsError = agingBracketsError(state);
  const overdueOnly = state.overdueOnly === true;
  const queryParams = useMemo(
    () => agingQueryParams(state, defaults.acctSchemaId),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the state keys the request reads are listed here
    [state.orgId, state.dateTo, state.bPartnerId, state.column1, state.column2, state.column3, state.column4, overdueOnly, defaults.acctSchemaId],
  );
  const endpoint = useMemo(() => ({
    url: reportSource.url,
    baseUrl: getApiBase(),
    body: agingRequestBody(reportSource),
    select: (answer) => answer?.response ?? null,
  }), [reportSource]);
  // The first request waits for the accounting schema (one light request), so it never runs on the handler's own guess.
  const { data: answer, loading, error, errorCode, settled, asOf, refresh } = useReportQuery(report.id, queryParams, {
    locale, cache: true,
    endpoint,
    required: AGING_REQUIRED,
    enabled: !defaults.loading && !bracketsError,
  });
  // The last good answer stays (dimmed) while the next one loads and after a failure, also across a "Solo vencido" toggle.
  // The table renders it in ITS OWN mode (`shownOverdue`), never the checkbox's, so columns and amounts cannot mix;
  // the exports and the request use the current toggle (`overdueOnly`).
  const data = answer;
  const shownOverdue = data?.meta?.overdueOnly === true;
  const paramsKey = JSON.stringify(queryParams);
  const telemetry = useReportTelemetry(report.id, { source, paramsKey, settled, errorCode });
  const tpl = useReportLayout(report, { emit: telemetry.emit, restored: {} });
  const { layout } = tpl;

  const rows = useMemo(() => data?.data ?? [], [data]);
  const brackets = useMemo(() => agingBracketColumns(data?.meta), [data]);
  const fields = useMemo(() => agingAmountFields(brackets, shownOverdue), [brackets, shownOverdue]);

  // Client-side search and order (the handler answers every contact; nothing here asks it again).
  const [text, setText] = useState('');
  const [sort, setSort] = useState(DEFAULT_SORT);
  // "Actual" does not exist in the overdue answer: a sort on it falls back to the default while that answer is shown.
  const shownSort = shownOverdue && sort.field === 'current' ? DEFAULT_SORT : sort;
  const shown = useMemo(() => agingSortRows(agingFilterRows(rows, text), shownSort), [rows, text, shownSort]);
  const totals = useMemo(() => agingTotals(shown, fields), [shown, fields]);

  // Folding: every contact closed (the summary), `all` flips the base, `flipped` holds the contacts toggled since.
  const [fold, setFold] = useState(() => ({ all: false, flipped: new Set() }));
  const groupToggled = (type) => telemetry.emit(REPORT_EVENTS.GROUP_TOGGLED, { type, outcome: 'success' });
  const refold = (all) => setFold({ all, flipped: new Set() });
  const toggleContact = (row) => {
    groupToggled(fold.all !== fold.flipped.has(row.bPartnerId) ? 'collapse' : 'expand');
    setFold((f) => {
      const flipped = new Set(f.flipped);
      if (flipped.has(row.bPartnerId)) flipped.delete(row.bPartnerId); else flipped.add(row.bPartnerId);
      return { ...f, flipped };
    });
  };

  // A user's change: marked for report_filter_applied when it changes the request. Today's default and "Limpiar filtros" are not user changes.
  const userChange = (patch) => {
    const next = agingQueryParams({ ...state, ...patch }, defaults.acctSchemaId);
    // An invalid set of limits sends no request, so it is not a filter applied.
    if (!agingBracketsError({ ...state, ...patch }) && JSON.stringify(next) !== paramsKey) telemetry.markFilter(filterTypeOf(patch, AGING_FILTER_TYPES));
    change(patch);
  };
  const changeOverdueOnly = (checked) => {
    change({ overdueOnly: checked });
  };
  const reset = () => {
    setState(agingInitialState(selectedOrgId, today, report, pickers));
    refold(false);
    setText('');
    setSort(DEFAULT_SORT);
  };

  const openDoc = layout.drill && reportSource.docWindow
    ? (doc) => {
      // A blocked pop-up returns null: the tab never opened.
      const tab = window.open(reportDocumentUrl({ docWindow: reportSource.docWindow, recordId: doc.invoiceId }), '_blank');
      trackReportEvent(REPORT_EVENTS.DRILLDOWN, { ...telemetry.session, type: 'document', outcome: tab ? 'success' : 'error' });
    }
    : null;

  // The date shortcuts the contract offers on the single date; picking one is a period change like typing the date.
  const shortcuts = useMemo(() => agingShortcuts(report), [report]);
  const { dates: shortcutDates, active: shortcut } = endShortcutState(shortcuts, state.dateTo, today, defaults.years, defaults.loading);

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
          ...agingExportScope(shown, fold),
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

  // The date chip reads as the date control does ("Hasta: …"), not "Balance a".
  const chips = baseChips({ state, ui, label, fmt, orgName, multiOrg, pickers, asOf: true })
    .filter(Boolean)
    .map((chip) => (chip.key === 'period' ? { ...chip, label: label('currentDate') } : chip));
  const errorText = queryErrorText(error, errorCode, ui);
  const shownError = errorText || exportError;
  const noRows = data && !shown.length;

  const toolbar = (
    <ReportToolbar ui={ui} onBack={onBack} data-testid="ReportToolbar__aging">
      <ExportButtons formats={layout.exports} exporting={exporting} disabled={!data || !state.dateTo || Boolean(bracketsError)} exportTooLong={false} onExport={exportAs} data-testid="ExportButtons__aging" />
    </ReportToolbar>
  );
  const filters = (
    <DynamicAgingPanel
      state={state}
      onChange={userChange}
      onReset={reset}
      onExpandAll={() => { groupToggled('expand_all'); refold(true); }}
      onCollapseAll={() => { groupToggled('collapse_all'); refold(false); }}
      shortcuts={shortcuts}
      shortcutDates={shortcutDates}
      shortcut={shortcut}
      onShortcut={(kind) => shortcutDates[kind] && userChange({ dateTo: shortcutDates[kind] })}
      overdueOnly={overdueOnly}
      onOverdueOnly={changeOverdueOnly}
      orgs={orgs}
      pickers={pickers}
      label={label}
      sectionLabel={sectionLabel}
      collapsed={tpl.collapsed}
      onToggleCollapsed={tpl.onToggleCollapsed}
      activeFilterCount={chips.filter((c) => c.clear).length + (overdueOnly ? 1 : 0)}
      collapseRef={tpl.collapseRef}
      expandRef={tpl.expandRef}
      bracketDefaults={bracketDefaults}
      bracketsError={bracketsError}
      data-testid="DynamicAgingPanel__aging" />
  );
  const sheet = (
    <div className="bg-card rounded-xl border border-border/40 p-6" data-testid="DynamicReportView__sheet">
      <div className="flex items-center gap-2">
        <h2 className="text-base font-semibold" data-testid="DynamicReportView__title">{title}</h2>
        {loading && <CircleNotchIcon className="w-4 h-4 animate-spin text-muted-foreground" data-testid="DynamicReportView__loading" />}
        <ReportFreshness asOf={data ? asOf : null} onRefresh={refresh} data-testid="ReportFreshness__aging" />
      </div>
      <ReportChips chips={chips} ui={ui} onClear={userChange} enabled={layout.chips} data-testid="ReportChips__aging" />
      {shownError && <ReportError className="mb-3" testId="DynamicReportView__error" data-testid="ReportError__aging">{shownError}</ReportError>}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={ui('agingSearch')}
          aria-label={ui('agingSearch')}
          className={`max-w-md ${PANEL_INPUT_CLASS}`}
          data-testid="DynamicAgingView__search"
        />
      </div>
      {noRows && <p className="text-sm text-muted-foreground" data-testid="DynamicReportView__empty">{ui('noResults')}</p>}
      {shown.length > 0 && (
        <div className={loading ? 'opacity-60 transition-opacity' : undefined}>
          <DynamicAgingTable
            rows={shown}
            brackets={brackets}
            overdueOnly={shownOverdue}
            fold={fold}
            onToggle={toggleContact}
            sort={shownSort}
            onSort={(field) => setSort((s) => agingNextSort(s, field))}
            totals={totals}
            fmt={fmt}
            onOpenDoc={openDoc}
            data-testid="DynamicAgingTable__aging" />
        </div>
      )}
    </div>
  );

  return (
    <DynamicReportLayout side={tpl.side} layout={layout} toolbar={toolbar} filters={filters} report={sheet} data-testid="DynamicAgingView" />
  );
}
