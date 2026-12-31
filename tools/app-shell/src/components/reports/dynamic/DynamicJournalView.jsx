import { useCallback, useEffect, useMemo, useState } from 'react';
import { CaretDownIcon, CaretRightIcon, CircleNotchIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSetPageMeta } from '@/components/layout/PageMetaContext';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { useUI, useMenuLabel, useLocaleSwitch } from '@/i18n';
import { formatCalendarDate } from '@/lib/dateOnly.js';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { cn } from '@/lib/utils';
import { reportCategoryMenuKey } from '@/components/reports/reportCategories.js';
import {
  JOURNAL_EXPAND_ALL, JOURNAL_EXPAND_NONE, groupJournalEntries, journalGroupLabel, searchJournalEntries, sortJournalEntries, toJournalEntries,
} from '@etendo-ai/schema-forge-cli/src/report-grouping.js';
import { docTypeLabel } from '@etendo-ai/schema-forge-cli/src/report-i18n.js';
import DynamicReportPanel from './DynamicReportPanel.jsx';
import DynamicDrillPanel, { Status } from './DynamicDrillPanel.jsx';
import DynamicReportLayout from './DynamicReportLayout.jsx';
import { ENTRY_REPORT_ID, LEDGER_REPORT_ID } from './drillDown.js';
import { narrowJournal } from './narrowReport.js';
import { useReportQuery } from './useReportQuery.js';
import { useReportLayout } from './useReportLayout.js';
import { useReportState } from './useReportState.js';
import { REPORT_EVENTS, filterTypeOf, useReportTelemetry } from './reportTelemetry.js';
import { urlStateSpec } from './reportUrlState.js';
import { ERROR_KEYS, ExportButtons, ListTableHead, REPORT_TABLE, ReportChips, ReportError, ReportFreshness, ReportToolbar, baseChips, downloadRender, listPanelProps, pick, queryErrorText } from './reportChrome.jsx';
import ReportSelect from './ReportSelect.jsx';

/** Entries rendered at first and per "Mostrar más": a year of the biggest client is ~500 entries (ETP-6513 §3). */
const PAGE = 100;
const SORTS = [
  ['date:asc', 'journalSortDateAsc'], ['date:desc', 'journalSortDateDesc'],
  ['entry:asc', 'journalSortEntryAsc'], ['entry:desc', 'journalSortEntryDesc'],
];
const GROUPINGS = [['day', 'journalGroupDay'], ['month', 'journalGroupMonth'], ['family', 'journalGroupFamily']];
const amount = (v) => formatCurrency(null, v);
const cell = REPORT_TABLE.cell;
const JOURNAL_COLUMNS = [['journalEntryNo'], ['dynamicReportDate'], ['journalDocument'], ['journalContact'], ['dynamicReportDescription'], ['dynamicReportDebit', true], ['dynamicReportCredit', true]];
const num = `${cell} text-right tabular-nums`;

/** Filters the view starts on, and goes back to with "Limpiar filtros". */
function initialState(defaultOrgId, period, pickers, lists, numbers) {
  const state = { orgId: defaultOrgId || '', dateFrom: period?.dateFrom || '', dateTo: period?.dateTo || '', groupBy: '' };
  for (const { name } of pickers) Object.assign(state, { [name]: '', [`_display_${name}`]: '', [`_names_${name}`]: null, [`_items_${name}`]: null });
  for (const name of [...lists.map((l) => l.name), ...numbers]) state[name] = '';
  return state;
}

/** Open entries: a base (all closed / all open) plus the entries the user flipped since. */
const isOpen = (fold, key) => (fold.base === JOURNAL_EXPAND_ALL) !== fold.flipped.has(key);

/** `expandedEntries` for the export: the base when nothing was flipped, else the open entries among those listed. */
function expandedParam(fold, listed) {
  if (!fold.flipped.size) return fold.base;
  return listed.filter((e) => isOpen(fold, e.key)).map((e) => e.key).join(',') || JOURNAL_EXPAND_NONE;
}

/** The chips of the Journal: the shared ones, then the type, the entry range and the grouping. */
function journalChips({ state, ui, label, fmt, orgName, multiOrg, pickers, lists, groupLabel }) {
  const range = [state.fromEntryNo, state.toEntryNo];
  return [
    ...baseChips({ state, ui, label, fmt, orgName, multiOrg, pickers }),
    ...lists.map(({ name, options }) => state[name] && {
      key: name, label: label(name), clear: { [name]: '' },
      value: String(state[name]).split(',').map((v) => options.find((o) => o.value === v)?.label ?? v).join(', '),
    }),
    (range[0] || range[1]) && { key: 'entryRange', label: ui('journalEntryRange'), value: `${range[0] || '…'} – ${range[1] || '…'}`, clear: { fromEntryNo: '', toEntryNo: '' } },
    state.groupBy && { key: 'groupBy', label: ui('journalGroupBy'), value: groupLabel, clear: { groupBy: '' } },
  ].filter(Boolean);
}

function LineRows({ lines }) {
  return lines.map((line, i) => (
    <tr key={`${line.account_no}-${i}`} className="border-b border-border/20 text-muted-foreground" data-testid="DynamicJournalView__line">
      <td className={cell} />
      <td className={cell} />
      <td className={cell} colSpan={2}>{line.account_no}</td>
      <td className={cell} colSpan={2}>{line.account_name}</td>
      <td className={num}>{Number(line.amtacctdr) ? amount(line.amtacctdr) : ''}</td>
      <td className={num}>{Number(line.amtacctcr) ? amount(line.amtacctcr) : ''}</td>
    </tr>
  ));
}

/** ETP-6932: the lines of an open entry whose list came without them. `query` is the list's: `{ params, locale, loading, enabled }`. */
function FetchedLines({ entry, query }) {
  const { data, loading, error, errorCode } = useReportQuery(ENTRY_REPORT_ID, { ...query.params, factAcctGroupId: entry.factAcctGroupId }, { locale: query.locale, enabled: query.enabled, debounceMs: 0 });
  // One group id can hold several days, each its own entry.
  const lines = toJournalEntries(data?.rows ?? []).find((e) => e.key === entry.key)?.lines ?? [];
  const waiting = loading || query.loading;
  return (
    <>
      <LineRows lines={lines} data-testid="LineRows__journal" />
      {(error || (!lines.length && (waiting || data))) && (
        <tr>
          <td className={cell} />
          <td className={cell} colSpan={7}>
            <Status loading={waiting} error={error} errorCode={errorCode} empty={!lines.length} data-testid="Status__journal" />
          </td>
        </tr>
      )}
    </>
  );
}

/** One entry: its header row (caret, number, date, document, contact, description, totals) and, open, its lines. */
function EntryRows({ entry, open, onToggle, onOpenEntry, dateText, linesQuery, ui }) {
  const no = entry.entryNo ?? '';
  const Caret = open ? CaretDownIcon : CaretRightIcon;
  return (
    <>
      <tr className={REPORT_TABLE.row} data-entry-key={entry.key} data-testid="DynamicJournalView__entry">
        <td className={cn(cell, 'w-8')}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={REPORT_TABLE.toggle}
            aria-expanded={open}
            aria-label={ui(open ? 'journalCollapseEntry' : 'journalExpandEntry', { entry: no })}
            onClick={() => onToggle(entry.key)}
            data-testid="DynamicJournalView__toggle"
          >
            <Caret className="w-3.5 h-3.5" data-testid="Caret__journal" />
          </Button>
        </td>
        <td className={cn(cell, 'font-semibold tabular-nums')}>
          {onOpenEntry ? (
            <Button
              type="button"
              variant="link"
              className={REPORT_TABLE.link}
              aria-label={ui('journalOpenEntry', { entry: no })}
              onClick={() => onOpenEntry(entry)}
              data-testid="DynamicJournalView__openEntry"
            >
              {no}
            </Button>
          ) : no}
        </td>
        <td className={cell}>{dateText(entry.date)}</td>
        <td className={cell}>{entry.documentType}{entry.documentNo && <span className="text-muted-foreground"> {entry.documentNo}</span>}</td>
        <td className={cell}>{entry.bpName}</td>
        <td className={cell}>
          {entry.description}
          {!entry.balanced && <span className="ml-1 text-xs font-semibold text-destructive" data-testid="DynamicJournalView__unbalanced">{ui('journalUnbalanced')}</span>}
        </td>
        <td className={num}>{amount(entry.debit)}</td>
        <td className={num}>{amount(entry.credit)}</td>
      </tr>
      {open && (entry.lines
        ? <LineRows lines={entry.lines} data-testid="LineRows__journal" />
        : <FetchedLines entry={entry} query={linesQuery} data-testid="FetchedLines__journal" />)}
    </>
  );
}

/** The entry list: group rows with subtotals, the entries up to `limit`, and the period totals. */
function JournalTable({ groups, by, groupLabelOf, limit, fold, onToggle, onOpenEntry, dateText, linesQuery, totals, ui }) {
  let left = limit;
  return (
    <table className="w-full text-sm" data-testid="DynamicJournalView__table">
      <ListTableHead columns={JOURNAL_COLUMNS} ui={ui} cell={cell} data-testid="ListTableHead__journal" />
      <tbody>
        {groups.map((g) => {
          if (left <= 0) return null;
          const entries = g.entries.slice(0, left);
          left -= entries.length;
          return (
            <GroupRows key={g.key || 'all'} group={g} by={by} label={groupLabelOf(g.key)} data-testid="GroupRows__journal">
              {entries.map((e) => (
                <EntryRows
                  key={e.key}
                  entry={e}
                  open={isOpen(fold, e.key)}
                  onToggle={onToggle}
                  onOpenEntry={onOpenEntry}
                  dateText={dateText}
                  linesQuery={linesQuery}
                  ui={ui}
                  data-testid="EntryRows__journal" />
              ))}
            </GroupRows>
          );
        })}
      </tbody>
      <tfoot>
        <tr className="border-t-2 border-foreground/60 font-semibold" data-testid="DynamicJournalView__totals">
          <td className={cell} colSpan={6}>{ui('journalTotal')} · {ui('journalEntryCount', { count: totals.entries })}</td>
          <td className={num} data-testid="DynamicJournalView__totalDebit">{amount(totals.debit)}</td>
          <td className={num} data-testid="DynamicJournalView__totalCredit">{amount(totals.credit)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

/** A group band with its subtotal (none when the list is not grouped), then its entries. */
function GroupRows({ group, by, label, children }) {
  return (
    <>
      {by && (
        <tr className="bg-muted/50 font-semibold border-b border-border/40" data-testid="DynamicJournalView__group">
          <td className={cell} colSpan={6}>{label}</td>
          <td className={num}>{amount(group.debit)}</td>
          <td className={num}>{amount(group.credit)}</td>
        </tr>
      )}
      {children}
    </>
  );
}

/**
 * ETP-6513 — the interactive Journal Entries (Diario de Asientos), behind `dynamic-reports`. Same template as the
 * account-tree view (`DynamicReportLayout`, the panel, the chips, the exports): the period's entries load in one
 * request per filter change, and the search, the order, the grouping with subtotals and the open entries are
 * applied on screen by the same core functions `/render` uses, so the export prints what the screen shows.
 * An entry number opens the drill panel at that entry (its document, or a line's account ledger).
 */
export default function DynamicJournalView({ report, onBack, selectedOrgId, roleOrgs = [], source = 'deep_link', reportAccess = null, search, onSearchChange }) {
  const ui = useUI();
  const tMenu = useMenuLabel();
  const { locale } = useLocaleSwitch();
  const apiFetch = useApiFetch('');
  const title = pick(report.title, locale) || report.id;
  const params = report.parameters || [];
  const paramOf = (name) => params.find((p) => p.name === name);
  const label = (name) => pick(paramOf(name)?.label, locale) || name;
  // The grouping section has no contract label (the Journal's are period / scope / dimensions / options).
  const sectionLabel = (id) => pick((report.sections || []).find((s) => s.id === id)?.label, locale) || (id === 'agrupacion' ? ui('journalGrouping') : '');
  const spec = useMemo(() => urlStateSpec(report), [report]);
  const { pickers, numbers } = spec;
  const lists = useMemo(
    () => spec.lists.map(({ name }) => ({ name, options: paramOf(name).options.map((o) => ({ value: o.value, label: pick(o.label, locale) })) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- paramOf reads `report`, which `spec` follows
    [spec, locale],
  );
  const orgs = useMemo(() => roleOrgs.filter((o) => o?.id && o.id !== '0'), [roleOrgs]);
  const multiOrg = orgs.length > 1;

  useSetPageMeta({
    title,
    breadcrumb: [{ label: tMenu(reportCategoryMenuKey(report.category, 'Finance')) }, { label: tMenu('Reports'), href: `/report-viewer?category=${report.category || 'finance'}` }, { label: title }],
  }, [title]);

  const { defaults, today, opening, state, setState, change } = useReportState(report, {
    selectedOrgId, orgs, pickers, search, onSearchChange,
    initial: (period) => initialState(selectedOrgId, period, pickers, lists, numbers),
  });
  const fmt = useCallback((d) => (d ? formatCalendarDate(d, locale.replace('_', '-')) : ''), [locale]);
  const hasRange = Boolean(state.dateFrom && state.dateTo && state.dateFrom <= state.dateTo);
  const filterNames = [...pickers.map((p) => p.name), ...lists.map((l) => l.name), ...numbers];
  const filterValues = JSON.stringify(filterNames.map((name) => state[name]));
  const queryParams = useMemo(() => ({
    acctSchemaId: defaults.acctSchemaId || '',
    orgId: state.orgId,
    // An invalid range (from > to) leaves the dates blank, so the query and the exports stay idle.
    dateFrom: hasRange ? state.dateFrom : '',
    dateTo: hasRange ? state.dateTo : '',
    ...Object.fromEntries(filterNames.map((name) => [name, state[name]])),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the filter values are listed as `filterValues`
  }), [defaults.acctSchemaId, state.orgId, state.dateFrom, state.dateTo, hasRange, filterValues]);

  const [fold, setFold] = useState(() => ({ base: JOURNAL_EXPAND_NONE, flipped: new Set() }));
  const allOpen = fold.base === JOURNAL_EXPAND_ALL;
  // A long list comes without its lines (ETP-6932): an open entry asks for its own, "expand all" for the whole answer.
  const { data: queried, loading, error, errorCode, settled, asOf, refresh } = useReportQuery(report.id, queryParams, { locale, cache: true, narrow: narrowJournal, fold: !allOpen });
  const linesQuery = { params: queryParams, locale, loading, enabled: !loading && !allOpen };
  const reversed = Boolean(state.dateFrom && state.dateTo && state.dateFrom > state.dateTo);
  const data = reversed ? null : queried;
  const telemetry = useReportTelemetry(report.id, { source, paramsKey: JSON.stringify(queryParams), settled, errorCode });
  const tpl = useReportLayout(report, { emit: telemetry.emit, restored: {} });
  const { layout } = tpl;

  // On screen only (no request): the search, the order and the open entries.
  const [text, setText] = useState('');
  const [sort, setSort] = useState('date:asc');
  const [limit, setLimit] = useState(PAGE);
  // The document type as printed (`docTypeLabel`), so the search matches what the row shows.
  const all = useMemo(() => (data?.entries ?? toJournalEntries(data?.rows ?? [])).map((e) => ({ ...e, documentType: docTypeLabel(e.docBaseType, e.isReturn, e.documentType, locale) })), [data, locale]);
  const listed = useMemo(() => {
    const [by, dir] = sort.split(':');
    return sortJournalEntries(searchJournalEntries(all, text, amount), by, dir);
  }, [all, text, sort]);
  const groups = useMemo(() => groupJournalEntries(listed, state.groupBy), [listed, state.groupBy]);
  const totals = useMemo(() => ({
    entries: listed.length,
    debit: listed.reduce((s, e) => s + e.debit, 0),
    credit: listed.reduce((s, e) => s + e.credit, 0),
  }), [listed]);
  const unbalanced = useMemo(() => all.filter((e) => !e.balanced).length, [all]);
  // A line filter (account, contact, org...) shows only part of an entry: the footer need not balance.
  const partial = useMemo(() => all.some((e) => e.partial), [all]);
  useEffect(() => { setLimit(PAGE); }, [data, text, sort, state.groupBy]);
  const groupLabelOf = (key) => journalGroupLabel(state.groupBy, key, report, locale);

  const groupToggled = (type) => telemetry.emit(REPORT_EVENTS.GROUP_TOGGLED, { type, outcome: 'success' });
  const refold = (base) => setFold({ base, flipped: new Set() });
  const toggleEntry = (key) => {
    groupToggled(isOpen(fold, key) ? 'collapse' : 'expand');
    setFold((f) => {
      const flipped = new Set(f.flipped);
      if (flipped.has(key)) flipped.delete(key); else flipped.add(key);
      return { ...f, flipped };
    });
  };
  // A user's change: marked for report_filter_applied. The grouping sends no request, so it is emitted at once.
  const userChange = (patch) => {
    if ('groupBy' in patch) telemetry.emit(REPORT_EVENTS.FILTER_APPLIED, { type: 'grouping', outcome: 'success' });
    else telemetry.markFilter(filterTypeOf(patch));
    change(patch);
  };
  const reset = () => { setState(initialState(selectedOrgId, opening, pickers, lists, numbers)); refold(JOURNAL_EXPAND_NONE); setText(''); };

  const [drillEntry, setDrillEntry] = useState(null);
  const dateText = (day) => fmt(day);
  const openEntry = layout.drill ? (e) => setDrillEntry({ id: e.factAcctGroupId, display: `${e.entryNo ?? ''} (${dateText(e.date)})` }) : null;

  const orgName = orgs.find((o) => o.id === state.orgId)?.name;
  const [exporting, setExporting] = useState(null);
  const [exportError, setExportError] = useState(null);
  const exportAs = async (format) => {
    setExporting(format);
    setExportError(null);
    const [by, dir] = sort.split(':');
    try {
      await downloadRender(apiFetch, report.id, format, {
        format,
        locale,
        params: {
          ...queryParams,
          // The export prints the list as shown: its open entries, order, grouping and (with a search) only those listed.
          expandedEntries: expandedParam(fold, listed),
          entryKeys: text.trim() ? (listed.map((e) => e.key).join(',') || JOURNAL_EXPAND_NONE) : undefined,
          entrySort: `${by}:${dir}`,
          entryGroupBy: state.groupBy || undefined,
          _display_orgId: orgName,
          ...Object.fromEntries(pickers.map(({ name }) => [`_display_${name}`, state[`_display_${name}`]])),
        },
      });
    } catch (err) {
      setExportError(ui(ERROR_KEYS[err?.code] || 'dynamicReportErrorGeneric'));
    }
    setExporting(null);
  };

  const groupByOptions = GROUPINGS.map(([value, key]) => ({ value, label: ui(key) }));
  const chips = journalChips({ state, ui, label, fmt, orgName, multiOrg, pickers, lists, groupLabel: groupByOptions.find((o) => o.value === state.groupBy)?.label });
  const noSchema = !defaults.loading && !defaults.acctSchemaId;
  const errorText = reversed ? ui('dynamicReportErrorReversedDates') : queryErrorText(error, errorCode, ui);
  const shownError = errorText || exportError;

  const toolbar = (
    <ReportToolbar ui={ui} onBack={onBack} data-testid="ReportToolbar__journal">
      <ExportButtons formats={layout.exports} exporting={exporting} disabled={!data || !hasRange} exportTooLong={false} onExport={exportAs} data-testid="ExportButtons__journal" />
    </ReportToolbar>
  );
  const filters = (
    <DynamicReportPanel
      {...listPanelProps({
        tpl, chips, state, onChange: userChange, onReset: reset, defaults, today, orgs, sectionLabel, opening,
        onExpandAll: () => { groupToggled('expand_all'); refold(JOURNAL_EXPAND_ALL); },
        onCollapseAll: () => { groupToggled('collapse_all'); refold(JOURNAL_EXPAND_NONE); },
      })}
      pickers={pickers}
      lists={lists}
      numbers={numbers}
      groupByOptions={groupByOptions}
      label={(name) => (name === 'groupBy' ? ui('journalGroupBy') : label(name))}
      data-testid="DynamicReportPanel__journal" />
  );
  const sheet = (
    <div className="bg-card rounded-xl border border-border/40 p-6" data-testid="DynamicReportView__sheet">
      <div className="flex items-center gap-2">
        <h2 className="text-base font-semibold" data-testid="DynamicReportView__title">{title}</h2>
        {loading && <CircleNotchIcon className="w-4 h-4 animate-spin text-muted-foreground" data-testid="DynamicReportView__loading" />}
        <ReportFreshness data={data} asOf={asOf} onRefresh={refresh} data-testid="ReportFreshness__journal" />
      </div>
      <ReportChips chips={chips} ui={ui} onClear={userChange} enabled={layout.chips} data-testid="ReportChips__journal" />
      {shownError && <ReportError
        className="mb-3"
        testId="DynamicReportView__error"
        data-testid="ReportError__360cdd">{shownError}</ReportError>}
      {unbalanced > 0 && (
        <ReportError
          tone="warning"
          className="mb-3"
          testId="DynamicJournalView__unbalancedWarning"
          data-testid="ReportError__360cdd">
          {unbalanced === 1 ? ui('journalUnbalancedWarningOne') : ui('journalUnbalancedWarning', { count: unbalanced })}
        </ReportError>
      )}
      {partial && (
        <ReportError
          tone="warning"
          className="mb-3"
          testId="DynamicJournalView__partialNote"
          data-testid="ReportError__360cdd">{ui('journalPartialNote')}</ReportError>
      )}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={ui('journalSearch')}
          aria-label={ui('journalSearch')}
          className="max-w-md"
          data-testid="DynamicJournalView__search"
        />
        <ReportSelect
          className="w-auto min-w-40"
          value={sort}
          onChange={setSort}
          options={SORTS.map(([value, key]) => ({ value, label: ui(key) }))}
          ariaLabel={ui('journalSort')}
          testId="DynamicJournalView__sort"
          data-testid="ReportSelect__360cdd" />
      </div>
      {(noSchema || (data && !listed.length)) && <p className="text-sm text-muted-foreground" data-testid="DynamicReportView__empty">{ui('noResults')}</p>}
      {listed.length > 0 && (
        <div className={loading ? 'opacity-60 transition-opacity overflow-x-auto' : 'overflow-x-auto'}>
          <JournalTable
            groups={groups}
            by={state.groupBy}
            groupLabelOf={groupLabelOf}
            limit={limit}
            fold={fold}
            onToggle={toggleEntry}
            onOpenEntry={openEntry}
            dateText={dateText}
            linesQuery={linesQuery}
            totals={totals}
            ui={ui}
            data-testid="JournalTable__journal" />
          {limit < listed.length && (
            <Button variant="outline" className="mt-3 h-8 text-xs" onClick={() => setLimit((l) => l + PAGE)} data-testid="DynamicJournalView__showMore">
              {ui('journalShowMore', { shown: limit, total: listed.length })}
            </Button>
          )}
        </div>
      )}
    </div>
  );
  const overlays = (
    <DynamicDrillPanel
      reportTitle={title}
      startEntry={drillEntry}
      drillWidth={layout.drillWidth}
      queryParams={queryParams}
      session={telemetry.session}
      canOpenLedger={Boolean(reportAccess?.[LEDGER_REPORT_ID])}
      canOpenFullLedger={Boolean(reportAccess?.[LEDGER_REPORT_ID])}
      onClose={() => setDrillEntry(null)}
      data-testid="DynamicDrillPanel__journal" />
  );

  return (
    <DynamicReportLayout side={tpl.side} layout={layout} toolbar={toolbar} filters={filters} report={sheet} overlays={overlays} data-testid="DynamicJournalView" />
  );
}
