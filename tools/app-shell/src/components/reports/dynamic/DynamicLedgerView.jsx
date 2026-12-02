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
  LEDGER_EXPAND_ALL, LEDGER_EXPAND_NONE, ledgerGroupLabel, shapeLedger, toLedgerAccounts,
} from '@etendo-ai/schema-forge-cli/src/report-grouping.js';
import DynamicReportPanel from './DynamicReportPanel.jsx';
import DynamicDrillPanel from './DynamicDrillPanel.jsx';
import DynamicReportLayout from './DynamicReportLayout.jsx';
import { LEDGER_REPORT_ID } from './drillDown.js';
import { useReportQuery } from './useReportQuery.js';
import { useReportLayout } from './useReportLayout.js';
import { useReportState } from './useReportState.js';
import { REPORT_EVENTS, filterTypeOf, useReportTelemetry } from './reportTelemetry.js';
import { matchingShortcut, matchingYear, openingPeriod, pickedYearPeriod, shortcutPeriod } from './dynamicDates.js';
import { urlStateSpec } from './reportUrlState.js';
import { ERROR_KEYS, ExportButtons, ReportChips, ReportToolbar, baseChips, downloadRender, pick, queryErrorText } from './reportChrome.jsx';

/** Lines rendered at first and per "Mostrar más": a year of the biggest client is ~1,300 lines (ETP-6512 §3). */
const PAGE = 300;
const SORTS = [['date', 'ledgerSortDate'], ['amount', 'ledgerSortAmount']];
/** Toggles that change nothing in the query: applied on screen (and in the export), so no request and no timing. */
const SCREEN_TOGGLES = new Set(['includeZero', 'showDimensions']);
const amount = (v) => formatCurrency(null, v);
const cell = 'px-2 py-1.5';
const num = `${cell} text-right tabular-nums`;
const COLUMNS = 8;

/** Filters the view starts on, and goes back to with "Limpiar filtros". */
function initialState(defaultOrgId, period, pickers, toggles) {
  const state = { orgId: defaultOrgId || '', dateFrom: period?.dateFrom || '', dateTo: period?.dateTo || '', groupBy: '' };
  for (const { name } of pickers) Object.assign(state, { [name]: '', [`_display_${name}`]: '', [`_names_${name}`]: null });
  for (const t of toggles) state[t.name] = t.default;
  return state;
}

/** Open accounts: a base (all open / all closed) plus the accounts the user flipped since. */
const isOpen = (fold, key) => (fold.base === LEDGER_EXPAND_ALL) !== fold.flipped.has(key);

/** `expandedAccounts` for the export: the base when nothing was flipped, else the open accounts among those shown. */
function expandedParam(fold, accounts) {
  if (!fold.flipped.size) return fold.base;
  return accounts.filter((a) => isOpen(fold, a.key)).map((a) => a.key).join(',') || LEDGER_EXPAND_NONE;
}

/** The chips: the shared ones (an account shows its code only, ETP-6512 Q8), the toggles that are on, the grouping. */
function ledgerChips({ state, ui, label, fmt, orgName, multiOrg, pickers, toggles, groupLabel }) {
  const codes = (name) => String(state[name]).split(',').join(', ');
  const accountPickers = new Set(pickers.filter((p) => p.selector === 'account').map((p) => p.name));
  return [
    ...baseChips({ state, ui, label, fmt, orgName, multiOrg, pickers })
      .map((chip) => (chip && accountPickers.has(chip.key) ? { ...chip, value: codes(chip.key) } : chip)),
    ...toggles.map(({ name, default: on }) => Boolean(state[name]) !== on && {
      key: name, label: label(name), value: ui(state[name] ? 'ledgerChipOn' : 'ledgerChipOff'), clear: { [name]: on },
    }),
    state.groupBy && { key: 'groupBy', label: label('groupBy'), value: groupLabel, clear: { groupBy: '' } },
  ].filter(Boolean);
}

/** The line's detail (contact and description) and, when asked, its other dimensions, as one text. */
function lineDetail(line, showDimensions) {
  const dims = showDimensions ? [line.productName, line.projectName, line.costCenterName] : [];
  return [line.detail, ...dims].filter(Boolean).join(' · ');
}

/** One line: date, entry number (opens the entry), document, detail, debit, credit and running balance. */
function LineRow({ line, accountValue, onOpenEntry, dateText, showDimensions, ui }) {
  const no = line.entryNo ?? '';
  return (
    <tr className="border-b border-border/20 hover:bg-muted/40" data-testid="DynamicLedgerView__line">
      <td className={cell} />
      <td className={cell}>{dateText(line.date)}</td>
      <td className={cn(cell, 'tabular-nums')}>
        {onOpenEntry && no !== '' ? (
          <button
            type="button"
            className="text-primary hover:underline"
            aria-label={ui('journalOpenEntry', { entry: no })}
            onClick={() => onOpenEntry(line, accountValue)}
            data-testid="DynamicLedgerView__openEntry"
          >
            {no}
          </button>
        ) : no}
      </td>
      <td className={cell}>{line.documentType}{line.documentNo && <span className="text-muted-foreground"> {line.documentNo}</span>}</td>
      <td className={cell}>{lineDetail(line, showDimensions)}</td>
      <td className={num}>{line.debit ? amount(line.debit) : ''}</td>
      <td className={num}>{line.credit ? amount(line.credit) : ''}</td>
      <td className={num}>{line.runningBalance == null ? '' : amount(line.runningBalance)}</td>
    </tr>
  );
}

/** A band row: a label over the detail columns, then debit, credit and balance. */
function BandRow({ label, debit = null, credit = null, balance, className, testId }) {
  return (
    <tr className={className} data-testid={testId}>
      <td className={cell} />
      <td className={cell} colSpan={COLUMNS - 4}>{label}</td>
      <td className={num}>{debit == null ? '' : amount(debit)}</td>
      <td className={num}>{credit == null ? '' : amount(credit)}</td>
      <td className={num}>{amount(balance)}</td>
    </tr>
  );
}

/** One account: its header (caret, code and name, period sums, closing) and, open, its opening, groups and lines. */
function AccountRows({ account, open, budget, onToggle, rowProps, by, groupLabelOf, ui }) {
  const Caret = open ? CaretDownIcon : CaretRightIcon;
  let left = budget;
  return (
    <>
      <tr className="bg-muted/50 font-semibold border-b border-border/40" data-account-key={account.key} data-testid="DynamicLedgerView__account">
        <td className={cn(cell, 'w-8')}>
          <button
            type="button"
            aria-expanded={open}
            aria-label={ui(open ? 'ledgerCollapseAccount' : 'ledgerExpandAccount', { account: account.value })}
            className="w-6 h-6 rounded flex items-center justify-center hover:bg-muted"
            onClick={() => onToggle(account.key)}
            data-testid="DynamicLedgerView__toggle"
          >
            <Caret className="w-3.5 h-3.5" data-testid="Caret__ledger" />
          </button>
        </td>
        <td className={cell} colSpan={COLUMNS - 4}>{account.value} · {account.name}</td>
        <td className={num}>{amount(account.debit)}</td>
        <td className={num}>{amount(account.credit)}</td>
        <td className={num} data-testid="DynamicLedgerView__closing">{amount(account.closing.total)}</td>
      </tr>
      {open && <BandRow label={ui('dynamicReportOpening')} balance={account.opening.total} className="border-b border-border/20 text-muted-foreground" testId="DynamicLedgerView__opening" />}
      {open && account.groups.map((g) => {
        const lines = g.lines.slice(0, Math.max(left, 0));
        left -= lines.length;
        return (
          <GroupRows key={g.key || 'all'} group={g} by={by} label={groupLabelOf(g.key)} ui={ui} data-testid="GroupRows__ledger">
            {lines.map((line) => <LineRow key={line.index} line={line} accountValue={account.value} {...rowProps} data-testid="LineRow__ledger" />)}
          </GroupRows>
        );
      })}
    </>
  );
}

/** A group band with its own opening (none when the lines are not grouped), its lines, then its subtotal. */
function GroupRows({ group, by, label, ui, children }) {
  if (!by) return children;
  return (
    <>
      <BandRow label={`${label} · ${ui('dynamicReportOpening')}`} balance={group.opening.total} className="border-b border-border/30 font-medium" testId="DynamicLedgerView__group" />
      {children}
      <BandRow label={label} debit={group.debit} credit={group.credit} balance={group.closing.total} className="border-b border-border/30 text-muted-foreground" testId="DynamicLedgerView__groupTotal" />
    </>
  );
}

/**
 * The account blocks up to `limit` lines (a closed account costs none) and the totals of the accounts shown. Past
 * the limit the rest waits for "Mostrar más" (`more`); with no line left to show, the remaining accounts still render.
 */
function LedgerTable({ accounts, fold, limit, more, totals, onToggle, rowProps, by, groupLabelOf, ui }) {
  let left = limit;
  return (
    <table className="w-full text-sm" data-testid="DynamicLedgerView__table">
      <thead>
        <tr className="text-xs text-muted-foreground border-b border-border/40">
          <th className={cell} aria-hidden="true" />
          <th className={`${cell} text-left`}>{ui('dynamicReportDate')}</th>
          <th className={`${cell} text-left`}>{ui('journalEntryNo')}</th>
          <th className={`${cell} text-left`}>{ui('journalDocument')}</th>
          <th className={`${cell} text-left`}>{ui('dynamicReportDescription')}</th>
          <th className={`${cell} text-right`}>{ui('dynamicReportDebit')}</th>
          <th className={`${cell} text-right`}>{ui('dynamicReportCredit')}</th>
          <th className={`${cell} text-right`}>{ui('ledgerBalance')}</th>
        </tr>
      </thead>
      <tbody>
        {accounts.map((a) => {
          if (left <= 0 && more) return null;
          const open = isOpen(fold, a.key);
          const budget = left;
          if (open) left -= a.groups.reduce((n, g) => n + g.lines.length, 0);
          return <AccountRows key={a.key} account={a} open={open} budget={budget} onToggle={onToggle} rowProps={rowProps} by={by} groupLabelOf={groupLabelOf} ui={ui} data-testid="AccountRows__ledger" />;
        })}
      </tbody>
      <tfoot>
        <tr className="border-t-2 border-foreground/60 font-semibold" data-testid="DynamicLedgerView__totals">
          <td className={cell} colSpan={COLUMNS - 3}>{ui('journalTotal')} · {ui('ledgerAccountCount', { count: totals.accounts })}</td>
          <td className={num} data-testid="DynamicLedgerView__totalDebit">{amount(totals.debit)}</td>
          <td className={num} data-testid="DynamicLedgerView__totalCredit">{amount(totals.credit)}</td>
          <td className={num} data-testid="DynamicLedgerView__totalClosing">{amount(totals.closing)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

/** The grouping options: one per dimension filter the contract can group by (`groupByValue`), with its label. */
function groupByOptionsOf(params, locale) {
  return params.filter((p) => p.groupByValue).map((p) => ({ value: p.groupByValue, label: pick(p.label, locale) || p.name }));
}

/**
 * ETP-6512 — the interactive General Ledger (Libro Mayor), behind `dynamic-reports`. Same template as the Journal
 * (`DynamicReportLayout`, the panel, the chips, the exports): the period's lines load in one request per filter
 * change, one block per account with its opening, each line's running balance and its closing. The search, the
 * order, the grouping within each account and the open accounts are applied on screen by the same core functions
 * `/render` uses, so the export prints what the screen shows. A line's entry number opens the drill panel at that entry.
 */
export default function DynamicLedgerView({ report, onBack, selectedOrgId, roleOrgs = [], source = 'deep_link', reportAccess = null, search, onSearchChange }) {
  const ui = useUI();
  const tMenu = useMenuLabel();
  const { locale } = useLocaleSwitch();
  const apiFetch = useApiFetch('');
  const title = pick(report.title, locale) || report.id;
  const params = report.parameters || [];
  const label = (name) => pick(params.find((p) => p.name === name)?.label, locale) || name;
  const sectionLabel = (id) => pick((report.sections || []).find((s) => s.id === id)?.label, locale) || '';
  const spec = useMemo(() => urlStateSpec(report), [report]);
  const { pickers } = spec;
  const toggles = spec.chart.toggles;
  const orgs = useMemo(() => roleOrgs.filter((o) => o?.id && o.id !== '0'), [roleOrgs]);
  const multiOrg = orgs.length > 1;

  useSetPageMeta({
    title,
    breadcrumb: [{ label: tMenu(reportCategoryMenuKey(report.category, 'Finance')) }, { label: tMenu('Reports'), href: `/report-viewer?category=${report.category || 'finance'}` }, { label: title }],
  }, [title]);

  const { defaults, today, opening, state, setState, change } = useReportState(report, {
    selectedOrgId, orgs, pickers, search, onSearchChange,
    initial: (period) => initialState(selectedOrgId, period, pickers, toggles),
  });
  // A drill-down's link ("Abrir mayor completo") may carry the Trial Balance's `openingEntryAmount`, a hidden param the
  // view has no control for: kept as the link set it, so the opening matches the row clicked (and stays on reload).
  const [openingEntryAmount] = useState(() => (new URLSearchParams(search ?? window.location.search).get('openingEntryAmount') === 'true' ? 'true' : ''));
  const fmt = useCallback((d) => (d ? formatCalendarDate(d, locale.replace('_', '-')) : ''), [locale]);
  const hasRange = Boolean(state.dateFrom && state.dateTo && state.dateFrom <= state.dateTo);
  const queryToggles = toggles.filter((t) => !SCREEN_TOGGLES.has(t.name)).map((t) => t.name);
  const filterValues = JSON.stringify([pickers.map(({ name }) => state[name]), queryToggles.map((name) => state[name])]);
  const queryParams = useMemo(() => ({
    acctSchemaId: defaults.acctSchemaId || '',
    orgId: state.orgId,
    // An invalid range (from > to) leaves the dates blank, so the query and the exports stay idle.
    dateFrom: hasRange ? state.dateFrom : '',
    dateTo: hasRange ? state.dateTo : '',
    ...Object.fromEntries(pickers.map(({ name }) => [name, state[name]])),
    ...Object.fromEntries(queryToggles.map((name) => [name, String(Boolean(state[name]))])),
    ...(openingEntryAmount ? { openingEntryAmount } : {}),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the filter values are listed as `filterValues`
  }), [defaults.acctSchemaId, state.orgId, state.dateFrom, state.dateTo, hasRange, filterValues, openingEntryAmount]);

  const { data: queried, loading, error, errorCode, settled } = useReportQuery(report.id, queryParams, { locale });
  const reversed = Boolean(state.dateFrom && state.dateTo && state.dateFrom > state.dateTo);
  const data = reversed ? null : queried;
  const telemetry = useReportTelemetry(report.id, { source, paramsKey: JSON.stringify(queryParams), settled, errorCode });
  const tpl = useReportLayout(report, { emit: telemetry.emit, restored: {} });
  const { layout } = tpl;

  // On screen only (no request): the search, the order, the open accounts and the accounts with no lines.
  const [text, setText] = useState('');
  const [sort, setSort] = useState('date');
  // Q9: the accounts start open.
  const [fold, setFold] = useState(() => ({ base: LEDGER_EXPAND_ALL, flipped: new Set() }));
  const [limit, setLimit] = useState(PAGE);
  const openingRows = data?.openingRows;
  const all = useMemo(
    () => toLedgerAccounts(data?.rows ?? [], openingRows ?? [], { includeZero: Boolean(state.includeZero), locale }),
    [data, openingRows, state.includeZero, locale],
  );
  const ledger = useMemo(() => shapeLedger(all, openingRows ?? [], { search: text, sort, groupBy: state.groupBy }), [all, openingRows, text, sort, state.groupBy]);
  useEffect(() => { setLimit(PAGE); }, [data, text, sort, state.groupBy]);
  const groupLabelOf = (key) => ledgerGroupLabel(key, report, locale);

  const groupToggled = (type) => telemetry.emit(REPORT_EVENTS.GROUP_TOGGLED, { type, outcome: 'success' });
  const refold = (base) => setFold({ base, flipped: new Set() });
  const toggleAccount = (key) => {
    groupToggled(isOpen(fold, key) ? 'collapse' : 'expand');
    setFold((f) => {
      const flipped = new Set(f.flipped);
      if (flipped.has(key)) flipped.delete(key); else flipped.add(key);
      return { ...f, flipped };
    });
  };
  // A user's change: marked for report_filter_applied. What sends no request (the grouping, a screen toggle) is emitted at once.
  const userChange = (patch) => {
    const type = filterTypeOf(patch);
    const screenOnly = 'groupBy' in patch || Object.keys(patch).some((k) => SCREEN_TOGGLES.has(k));
    if (!screenOnly) telemetry.markFilter(type);
    else if (type) telemetry.emit(REPORT_EVENTS.FILTER_APPLIED, { type, outcome: 'success' });
    change(patch);
  };
  const onShortcut = (kind) => userChange(kind === 'year' ? openingPeriod(defaults.years, today) : shortcutPeriod(kind, today));
  const reset = () => { setState(initialState(selectedOrgId, opening, pickers, toggles)); refold(LEDGER_EXPAND_ALL); setText(''); setSort('date'); };

  const [drillEntry, setDrillEntry] = useState(null);
  const dateText = (day) => fmt(day);
  const openEntry = layout.drill
    // The account the line belongs to: the entry highlights its lines.
    ? (line, accountValue) => setDrillEntry({ id: line.factAcctGroupId, display: `${line.entryNo ?? ''} (${dateText(line.date)})`, accountValue })
    : null;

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
          // The export prints the accounts as shown: open accounts, search, order, grouping and the accounts with no lines.
          expandedAccounts: expandedParam(fold, ledger.accounts),
          ledgerSearch: text.trim() || undefined,
          ledgerSort: sort,
          ledgerGroupBy: state.groupBy || undefined,
          includeZero: String(Boolean(state.includeZero)),
          showDimensions: String(Boolean(state.showDimensions)),
          _display_orgId: orgName,
          ...Object.fromEntries(pickers.map(({ name }) => [`_display_${name}`, state[`_display_${name}`]])),
        },
      });
    } catch (err) {
      setExportError(ui(ERROR_KEYS[err?.code] || 'dynamicReportErrorGeneric'));
    }
    setExporting(null);
  };

  const groupByOptions = useMemo(() => groupByOptionsOf(params, locale), [params, locale]);
  const chips = ledgerChips({ state, ui, label, fmt, orgName, multiOrg, pickers, toggles, groupLabel: groupByOptions.find((o) => o.value === state.groupBy)?.label });
  const noSchema = !defaults.loading && !defaults.acctSchemaId;
  const errorText = reversed ? ui('dynamicReportErrorReversedDates') : queryErrorText(error, errorCode, ui);
  const shownError = errorText || exportError;
  const lineCount = ledger.accounts.reduce((n, a) => n + (isOpen(fold, a.key) ? a.groups.reduce((m, g) => m + g.lines.length, 0) : 0), 0);
  const rowProps = { onOpenEntry: openEntry, dateText, showDimensions: Boolean(state.showDimensions), ui };

  const toolbar = (
    <ReportToolbar ui={ui} onBack={onBack} data-testid="ReportToolbar__ledger">
      <ExportButtons formats={layout.exports} exporting={exporting} disabled={!data || !hasRange} exportTooLong={false} onExport={exportAs} data-testid="ExportButtons__ledger" />
    </ReportToolbar>
  );
  const filters = (
    <DynamicReportPanel
      side={tpl.side}
      collapsed={tpl.collapsed}
      onToggleCollapsed={tpl.onToggleCollapsed}
      activeFilterCount={chips.filter((c) => c.clear).length}
      collapseRef={tpl.collapseRef}
      expandRef={tpl.expandRef}
      state={state}
      onChange={userChange}
      onShortcut={onShortcut}
      onPickYear={(y) => y && userChange(pickedYearPeriod(y, today))}
      onLevel={() => {}}
      onExpandAll={() => { groupToggled('expand_all'); refold(LEDGER_EXPAND_ALL); }}
      onCollapseAll={() => { groupToggled('collapse_all'); refold(LEDGER_EXPAND_NONE); }}
      offers={{ columns: false, compare: false, splitBy: false }}
      pickers={pickers}
      toggles={toggles.map((t) => t.name)}
      groupByOptions={groupByOptions}
      onReset={reset}
      shortcut={matchingShortcut(state, defaults.years, today)}
      yearId={matchingYear(state, defaults.years, today)?.id}
      years={defaults.years}
      orgs={orgs}
      splitDimensions={[]}
      levelOptions={[]}
      label={label}
      sectionLabel={sectionLabel}
      noFiscalYear={Boolean(opening?.noFiscalYear)}
      data-testid="DynamicReportPanel__ledger" />
  );
  const sheet = (
    <div className="bg-card rounded-xl border border-border/40 p-6" data-testid="DynamicReportView__sheet">
      <div className="flex items-center gap-2">
        <h2 className="text-base font-semibold" data-testid="DynamicReportView__title">{title}</h2>
        {loading && <CircleNotchIcon className="w-4 h-4 animate-spin text-muted-foreground" data-testid="DynamicReportView__loading" />}
      </div>
      <ReportChips chips={chips} ui={ui} onClear={userChange} enabled={layout.chips} data-testid="ReportChips__ledger" />
      {shownError && <p role="alert" className="text-sm text-destructive mb-3" data-testid="DynamicReportView__error">{shownError}</p>}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={ui('ledgerSearch')}
          aria-label={ui('ledgerSearch')}
          className="max-w-md"
          data-testid="DynamicLedgerView__search"
        />
        <select
          className="h-9 rounded-lg border border-[hsl(var(--border-control))] bg-card px-2 text-sm"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          aria-label={ui('journalSort')}
          data-testid="DynamicLedgerView__sort"
        >
          {SORTS.map(([value, key]) => <option key={value} value={value}>{ui(key)}</option>)}
        </select>
        {sort === 'amount' && <span className="text-xs text-muted-foreground" data-testid="DynamicLedgerView__balanceHidden">{ui('ledgerBalanceHidden')}</span>}
      </div>
      {(noSchema || (data && !ledger.accounts.length)) && <p className="text-sm text-muted-foreground" data-testid="DynamicReportView__empty">{ui('noResults')}</p>}
      {ledger.accounts.length > 0 && (
        <div className={loading ? 'opacity-60 transition-opacity overflow-x-auto' : 'overflow-x-auto'}>
          <LedgerTable
            accounts={ledger.accounts}
            fold={fold}
            limit={limit}
            more={limit < lineCount}
            totals={ledger.totals}
            onToggle={toggleAccount}
            rowProps={rowProps}
            by={ledger.by}
            groupLabelOf={groupLabelOf}
            ui={ui}
            data-testid="LedgerTable__ledger" />
          {limit < lineCount && (
            <Button variant="outline" className="mt-3 h-8 text-xs" onClick={() => setLimit((l) => l + PAGE)} data-testid="DynamicLedgerView__showMore">
              {ui('journalShowMore', { shown: limit, total: lineCount })}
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
      queryParams={queryParams}
      session={telemetry.session}
      canOpenLedger={Boolean(reportAccess?.[LEDGER_REPORT_ID])}
      onClose={() => setDrillEntry(null)}
      data-testid="DynamicDrillPanel__ledger" />
  );

  return (
    <DynamicReportLayout side={tpl.side} layout={layout} toolbar={toolbar} filters={filters} report={sheet} overlays={overlays} data-testid="DynamicLedgerView" />
  );
}
