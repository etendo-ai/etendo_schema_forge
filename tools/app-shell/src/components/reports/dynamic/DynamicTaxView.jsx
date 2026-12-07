import { useEffect, useMemo, useState } from 'react';
import { CaretDownIcon, CaretRightIcon, CircleNotchIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSetPageMeta } from '@/components/layout/PageMetaContext';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { getApiBase } from '@/hooks/useNeoResource';
import { useUI, useMenuLabel, useLocaleSwitch } from '@/i18n';
import { formatCalendarDate, todayCalendarISO } from '@/lib/dateOnly.js';
import { formatCurrency, formatGroupedNumber } from '@/lib/formatCurrency.js';
import { cn } from '@/lib/utils';
import { reportCategoryMenuKey } from '@/components/reports/reportCategories.js';
import { reportDocumentUrl } from '@/components/reports/reportDocumentUrl.js';
import DynamicReportPanel from './DynamicReportPanel.jsx';
import DynamicReportLayout from './DynamicReportLayout.jsx';
import ReportKpiCard from './ReportKpiCard.jsx';
import ReportSelect from './ReportSelect.jsx';
import { shortcutPeriod } from './dynamicDates.js';
import { useReportQuery } from './useReportQuery.js';
import { useReportLayout } from './useReportLayout.js';
import { useReportState } from './useReportState.js';
import { REPORT_EVENTS, filterTypeOf, trackReportEvent, useReportTelemetry } from './reportTelemetry.js';
import { urlStateSpec } from './reportUrlState.js';
import { ERROR_KEYS, ExportButtons, REPORT_TABLE, ReportChips, ReportError, ReportToolbar, baseChips, downloadRender, listPanelProps, pick, queryErrorText } from './reportChrome.jsx';

/**
 * ETP-6618 — the interactive Tax Report, behind the backend-only flag `dynamic-tax-report` (capability `dynamicTaxReport`).
 *
 * Everything the screen shows is the NEO handler's answer (`TaxReportHandler` → `response.data.view`): the tree per side
 * (Ventas / Compras), grouped by tax, by category → tax, or by rate → contact → tax, down to the invoices; every amount and
 * count; the KPI cards; the filters, the search and the order. The screen computes nothing: it POSTs its state to
 * `/sws/neo/tax-report` (debounced, aborting, `useReportQuery`'s `endpoint`) and renders the answer, so the MCP
 * (`generate_tax_report`), the screen and the export (core `buildRenderTaxes`, from the same answer) always agree.
 * What stays on screen only is which groups are open; the export receives it as `expandedGroups`.
 */

/** Rows rendered at first and per "Mostrar más". */
const PAGE = 300;
const GROUPINGS = [['tax', 'taxGroupByTax'], ['category', 'taxGroupByCategory'], ['rateContact', 'taxGroupByRateContact']];
const SORTS = [['date:asc', 'taxSortDateAsc'], ['date:desc', 'taxSortDateDesc'], ['amount:desc', 'taxSortAmountDesc'], ['amount:asc', 'taxSortAmountAsc']];
const SIDE_LABELS = { sales: 'taxSideSales', purchase: 'taxSidePurchase' };
const SIDE_WINDOWS = { sales: 'sales-invoice', purchase: 'purchase-invoice' };
/** The view's fold: `default` opens every group but the ones listing invoices (the invoices start collapsed). */
const EXPAND = { all: 'all', none: 'none', default: 'default' };
/** The selects the panel offers, by section; their options and labels come from the contract's parameters. */
const SELECTS = [['dateType', 'periodo'], ['transactionType', 'alcance'], ['taxType', 'alcance']];
const SELECT_NAMES = SELECTS.map(([name]) => name);
const TAX_PICKERS = new Set(['tax', 'tax-category']);
const COLUMNS = [['taxColDocument'], ['taxColDocType'], ['taxColDate'], ['taxColContact'], ['taxColBpTaxId'], ['taxColRate', true], ['taxColBase', true], ['taxColTax', true], ['taxColTotal', true]];
const KPI_TESTID = 'DynamicTaxView__kpi';

const amount = (v) => formatCurrency(null, v);
const rateText = (rate) => (rate == null ? '' : `${formatGroupedNumber(rate, { maximumFractionDigits: 2 })} %`);
const cell = REPORT_TABLE.cell;
const num = `${cell} text-right tabular-nums`;
const isLeafGroup = (group) => Array.isArray(group?.invoices);

/** The contract's default of a select, or its first option. */
const defaultOf = (param) => param?.default ?? param?.options?.[0]?.value ?? '';

/** Filters the view starts on, and goes back to with "Limpiar filtros": the current natural quarter, up to today. */
function initialState(defaultOrgId, today, pickers, params) {
  const state = { orgId: defaultOrgId || '', ...shortcutPeriod('quarter', today), groupBy: 'tax', sort: 'date:asc', currencyId: '' };
  for (const { name } of pickers) Object.assign(state, { [name]: '', [`_display_${name}`]: '', [`_names_${name}`]: null });
  for (const name of SELECT_NAMES) state[name] = defaultOf(params.find((p) => p.name === name));
  return state;
}

/** Is `group` open: the fold's base, flipped for the groups the user toggled since. */
function isOpen(fold, group) {
  const base = fold.base === EXPAND.default ? !isLeafGroup(group) : fold.base === EXPAND.all;
  return base !== fold.flipped.has(group.key);
}

/** Every group of the view, depth first. */
function allGroups(view) {
  const out = [];
  const walk = (groups) => (groups || []).forEach((g) => { out.push(g); walk(g.groups); });
  (view?.sides || []).forEach((s) => walk(s.groups));
  return out;
}

/** `expandedGroups` for the export: the base when nothing was flipped, else the open groups' keys. */
function expandedParam(fold, view) {
  if (!fold.flipped.size) return fold.base;
  return allGroups(view).filter((g) => isOpen(fold, g)).map((g) => g.key).join(',') || EXPAND.none;
}

/** The rows the table shows, in order: per side its band, then its groups depth first; a group's children only when open. */
function visibleRows(view, fold) {
  const rows = [];
  const walk = (groups, depth, side) => {
    for (const g of groups || []) {
      const open = isOpen(fold, g);
      rows.push({ kind: 'group', key: g.key, depth, group: g, open, side });
      if (!open) continue;
      if (isLeafGroup(g)) g.invoices.forEach((inv, i) => rows.push({ kind: 'invoice', key: `${g.key}#${i}`, depth: depth + 1, invoice: inv, side }));
      else walk(g.groups, depth + 1, side);
    }
  };
  for (const s of view?.sides || []) {
    rows.push({ kind: 'side', key: s.side, depth: 0, sideNode: s, side: s.side });
    walk(s.groups, 1, s.side);
  }
  return rows;
}

/** A group's title: its label, plus the NIF on a contact and the % on a rate. */
function groupTitle(group) {
  if (group.level === 'rate') return rateText(group.rate ?? Number(group.label));
  if (group.level === 'contact' && group.bpTaxId) return `${group.label} · ${group.bpTaxId}`;
  return group.label;
}

/** "1 factura" / "3 facturas": the `…One` key for one, as the other dynamic views do. */
function countText(ui, key, count) {
  const n = count ?? 0;
  return n === 1 ? ui(`${key}One`) : ui(key, { count: n });
}

/** The counts under a group: contacts on a rate, invoices everywhere (story Q3). */
function groupCounts(group, ui) {
  return group.level === 'rate'
    ? countText(ui, 'taxGroupContactCount', group.contactCount)
    : countText(ui, 'taxGroupInvoiceCount', group.invoiceCount);
}

function AmountCells({ node }) {
  return (
    <>
      <td className={num}>{amount(node.taxBaseAmt)}</td>
      <td className={num}>{amount(node.taxAmt)}</td>
      <td className={num}>{amount(node.totalAmt)}</td>
    </>
  );
}

function SideRow({ node, ui }) {
  return (
    <tr className="bg-muted font-semibold border-b border-border/40" data-side={node.side} data-testid="DynamicTaxView__side">
      <td className={cell} colSpan={COLUMNS.length - 4}>
        {ui(SIDE_LABELS[node.side])}
        <span className="ml-2 text-xs font-normal text-muted-foreground">{countText(ui, 'taxGroupInvoiceCount', node.invoiceCount)}</span>
      </td>
      <td className={cell} />
      <AmountCells node={node} data-testid="AmountCells__side" />
    </tr>
  );
}

function GroupRow({ row, onToggle, ui }) {
  const { group, open, depth } = row;
  const Caret = open ? CaretDownIcon : CaretRightIcon;
  const title = groupTitle(group);
  return (
    <tr className={cn('border-b border-border/30', depth === 1 ? 'bg-muted/50 font-semibold' : 'font-medium')} data-group-key={group.key} data-level={group.level} data-testid="DynamicTaxView__group">
      <td className={cell} colSpan={COLUMNS.length - 4}>
        <span className="flex items-center gap-1" style={{ paddingLeft: `${(depth - 1) * 1.25}rem` }}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={REPORT_TABLE.toggle}
            aria-expanded={open}
            aria-label={ui(open ? 'taxCollapseGroup' : 'taxExpandGroup', { group: title })}
            onClick={() => onToggle(group)}
            data-testid="DynamicTaxView__toggle"
          >
            <Caret className="w-3.5 h-3.5" data-testid="Caret__tax" />
          </Button>
          <span>{title}</span>
          <span className="ml-2 text-xs font-normal text-muted-foreground">{groupCounts(group, ui)}</span>
        </span>
      </td>
      <td className={num}>{rateText(group.rate)}</td>
      <AmountCells node={group} data-testid="AmountCells__group" />
    </tr>
  );
}

function InvoiceRow({ row, dateText, onOpen, ui }) {
  const { invoice, depth } = row;
  const no = invoice.docNo ?? '';
  return (
    <tr className={REPORT_TABLE.row} data-testid="DynamicTaxView__invoice">
      <td className={cn(cell, 'tabular-nums')}>
        <span style={{ paddingLeft: `${(depth - 1) * 1.25 + 1.75}rem` }}>
          {onOpen && invoice.invoiceId && no !== '' ? (
            <Button
              type="button"
              variant="link"
              className={REPORT_TABLE.link}
              aria-label={ui('taxOpenInvoice', { doc: no })}
              onClick={() => onOpen(row)}
              data-testid="DynamicTaxView__openInvoice"
            >
              {no}
            </Button>
          ) : no}
        </span>
      </td>
      <td className={cell}>{invoice.docType}</td>
      <td className={cell}>{dateText(invoice)}</td>
      <td className={cell}>{invoice.bPartner}</td>
      <td className={cell}>{invoice.bpTaxId}</td>
      <td className={num}>{rateText(invoice.rate)}</td>
      <AmountCells node={invoice} data-testid="AmountCells__invoice" />
    </tr>
  );
}

/** The KPI strip: the handler's `view.kpis`, each with its info hint; "Diferencia" carries the form-303 disclaimer. */
function TaxKpis({ kpis, withholding, ui }) {
  if (!kpis?.length) return null;
  const labelOf = (id) => {
    const key = `taxKpi${id[0].toUpperCase()}${id.slice(1)}`;
    return ui(withholding && (id === 'outputTax' || id === 'inputTax') ? `${key}Withholding` : key);
  };
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mb-5" data-testid="DynamicTaxView__kpis">
      {kpis.map((k) => (
        <ReportKpiCard
          key={k.id}
          testId={`${KPI_TESTID}-${k.id}`}
          label={labelOf(k.id)}
          hint={ui(`taxKpi${k.id[0].toUpperCase()}${k.id.slice(1)}Hint`)}
          value={k.type === 'count' ? formatGroupedNumber(k.value ?? 0) : amount(k.value)}
          tone={k.id === 'difference' && Number(k.value) < 0 ? 'negative' : undefined}
          data-testid="ReportKpiCard__tax">
          {k.id === 'difference' && <span className="text-xs text-muted-foreground" data-testid="DynamicTaxView__differenceDisclaimer">{ui('taxDifferenceDisclaimer')}</span>}
        </ReportKpiCard>
      ))}
    </div>
  );
}

/** The org's currencies for the Moneda select (none picked = the organization's currency, as the handler resolves it). */
function useCurrencyOptions(ui) {
  const apiFetch = useApiFetch(getApiBase());
  const [items, setItems] = useState([]);
  useEffect(() => {
    let live = true;
    apiFetch('/sws/report-selectors/currency?q=')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (live && data) setItems(Array.isArray(data) ? data : data.items ?? []); })
      .catch(() => {});
    return () => { live = false; };
  }, [apiFetch]);
  return useMemo(() => [{ value: '', label: ui('taxCurrencyOrg') }, ...items.map((i) => ({ value: i.id, label: i.name }))], [items, ui]);
}

/** The chips: the shared ones, then every select away from its default, the currency and the grouping. */
function taxChips({ state, ui, label, fmt, orgName, multiOrg, pickers, selects, defaults, currencyOptions }) {
  const optionLabel = (options, value) => options.find((o) => o.value === value)?.label ?? value;
  return [
    ...baseChips({ state, ui, label, fmt, orgName, multiOrg, pickers }),
    ...selects.map(({ name, options }) => state[name] !== defaults[name] && {
      key: name, label: label(name), value: optionLabel(options, state[name]), clear: { [name]: defaults[name] },
    }),
    state.currencyId && { key: 'currencyId', label: label('currencyId'), value: optionLabel(currencyOptions, state.currencyId), clear: { currencyId: '' } },
    { key: 'groupBy', label: ui('taxGroupBy'), value: ui(GROUPINGS.find(([v]) => v === state.groupBy)?.[1] ?? 'taxGroupByTax') },
  ].filter(Boolean);
}

export default function DynamicTaxView({ report, onBack, selectedOrgId, roleOrgs = [], source = 'deep_link', search, onSearchChange }) {
  const ui = useUI();
  const tMenu = useMenuLabel();
  const { locale } = useLocaleSwitch();
  const apiFetch = useApiFetch('');
  const title = pick(report.title, locale) || report.id;
  const params = report.parameters || [];
  const label = (name) => pick(params.find((p) => p.name === name)?.label, locale) || name;
  const sectionLabel = (id) => pick((report.sections || []).find((s) => s.id === id)?.label, locale) || '';
  const spec = useMemo(() => urlStateSpec(report), [report]);
  const pickers = useMemo(() => spec.pickers.map((p) => (TAX_PICKERS.has(p.selector) ? { ...p, multi: true } : p)), [spec]);
  const orgs = useMemo(() => roleOrgs.filter((o) => o?.id && o.id !== '0'), [roleOrgs]);
  const multiOrg = orgs.length > 1;
  const selects = useMemo(() => SELECTS.map(([name, section]) => {
    const param = params.find((p) => p.name === name);
    return { name, section, options: (param?.options || []).map((o) => ({ value: o.value, label: pick(o.label, locale) || o.value })) };
  }), [params, locale]);
  const selectDefaults = useMemo(() => Object.fromEntries(SELECT_NAMES.map((name) => [name, defaultOf(params.find((p) => p.name === name))])), [params]);
  const currencyOptions = useCurrencyOptions(ui);

  useSetPageMeta({
    title,
    breadcrumb: [{ label: tMenu(reportCategoryMenuKey(report.category, 'Finance')) }, { label: tMenu('Reports'), href: `/report-viewer?category=${report.category || 'taxes'}` }, { label: title }],
  }, [title]);

  const { defaults, today, opening, state, setState, change } = useReportState(report, {
    selectedOrgId, orgs, pickers, search, onSearchChange,
    // The default period is the current natural quarter (story), not the fiscal year the other reports open on.
    initial: () => initialState(selectedOrgId, todayCalendarISO(), pickers, params),
  });
  const fmt = (d) => (d ? formatCalendarDate(d, locale.replace('_', '-')) : '');
  const hasRange = Boolean(state.dateFrom && state.dateTo && state.dateFrom <= state.dateTo);
  const reversed = Boolean(state.dateFrom && state.dateTo && state.dateFrom > state.dateTo);

  // Typed text reaches the handler only once the user pauses (the query hook debounces every change).
  const [text, setText] = useState('');
  const [sortField, sortDirection] = String(state.sort || 'date:asc').split(':');
  const filterValues = JSON.stringify([pickers.map(({ name }) => state[name]), SELECT_NAMES.map((name) => state[name])]);
  const queryParams = useMemo(() => ({
    orgId: state.orgId,
    dateFrom: hasRange ? state.dateFrom : '',
    dateTo: hasRange ? state.dateTo : '',
    ...Object.fromEntries(pickers.map(({ name }) => [name, state[name]])),
    ...Object.fromEntries(SELECT_NAMES.map((name) => [name, state[name]])),
    currencyId: state.currencyId,
    groupBy: state.groupBy,
    search: text.trim(),
    sort: sortField,
    sortDirection,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the filter values are listed as `filterValues`
  }), [state.orgId, state.dateFrom, state.dateTo, hasRange, filterValues, state.currencyId, state.groupBy, text, sortField, sortDirection]);

  const endpoint = useMemo(() => ({
    url: '/sws/neo/tax-report',
    baseUrl: getApiBase(),
    body: (p) => p,
    select: (answer) => answer?.response?.data ?? null,
  }), []);
  const { data: queried, loading, error, errorCode, settled } = useReportQuery(report.id, queryParams, {
    locale, endpoint, required: ['orgId', 'dateFrom', 'dateTo'],
  });
  const data = reversed ? null : queried;
  const view = data?.view ?? null;
  const telemetry = useReportTelemetry(report.id, { source, paramsKey: JSON.stringify(queryParams), settled, errorCode });
  const tpl = useReportLayout(report, { emit: telemetry.emit, restored: {} });
  const { layout } = tpl;

  // Story: the invoices start collapsed, every group above them open.
  const [fold, setFold] = useState(() => ({ base: EXPAND.default, flipped: new Set() }));
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => { setLimit(PAGE); }, [view]);
  const rows = useMemo(() => visibleRows(view, fold), [view, fold]);

  const groupToggled = (type) => telemetry.emit(REPORT_EVENTS.GROUP_TOGGLED, { type, outcome: 'success' });
  const refold = (base) => setFold({ base, flipped: new Set() });
  const toggleGroup = (group) => {
    groupToggled(isOpen(fold, group) ? 'collapse' : 'expand');
    setFold((f) => {
      const flipped = new Set(f.flipped);
      if (flipped.has(group.key)) flipped.delete(group.key); else flipped.add(group.key);
      return { ...f, flipped };
    });
  };
  // Every change sends a request (the handler groups, filters and sorts), so every one is timed for report_filter_applied.
  const userChange = (patch) => {
    telemetry.markFilter(filterTypeOf(patch));
    // A new grouping is a new tree: the groups the user had flipped do not exist in it.
    if ('groupBy' in patch) refold(EXPAND.default);
    change(patch);
  };
  const reset = () => {
    setState(initialState(selectedOrgId, today, pickers, params));
    refold(EXPAND.default);
    setText('');
  };

  const dateText = (invoice) => fmt(state.dateType === 'operation' ? invoice.docDate : invoice.acctDate);
  const openInvoice = layout.drill
    ? (row) => {
      // A blocked pop-up returns null: the tab never opened.
      const tab = window.open(reportDocumentUrl({ docWindow: SIDE_WINDOWS[row.side], recordId: row.invoice.invoiceId }), '_blank');
      trackReportEvent(REPORT_EVENTS.DRILLDOWN, { ...telemetry.session, type: 'document', outcome: tab ? 'success' : 'error' });
    }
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
          search: queryParams.search || undefined,
          // The export prints the tree as shown: the open groups, with the same grouping, filters, search and order.
          expandedGroups: expandedParam(fold, view),
          _display_orgId: orgName,
          ...Object.fromEntries(pickers.map(({ name }) => [`_display_${name}`, state[`_display_${name}`]])),
        },
      });
    } catch (err) {
      setExportError(ui(ERROR_KEYS[err?.code] || 'dynamicReportErrorGeneric'));
    }
    setExporting(null);
  };

  const chips = taxChips({ state, ui, label, fmt, orgName, multiOrg, pickers, selects, defaults: selectDefaults, currencyOptions });
  const errorText = reversed ? ui('dynamicReportErrorReversedDates') : queryErrorText(error, errorCode, ui);
  const shownError = errorText || exportError;
  const shown = rows.slice(0, limit);
  const panelLabel = (name) => (name === 'groupBy' ? ui('taxGroupBy') : label(name));

  const toolbar = (
    <ReportToolbar ui={ui} onBack={onBack} data-testid="ReportToolbar__tax">
      <ExportButtons formats={layout.exports} exporting={exporting} disabled={!view || !hasRange} exportTooLong={false} onExport={exportAs} data-testid="ExportButtons__tax" />
    </ReportToolbar>
  );
  const filters = (
    <DynamicReportPanel
      {...listPanelProps({
        tpl, chips, state, onChange: userChange, onReset: reset, defaults, today, orgs, sectionLabel, opening,
        onExpandAll: () => { groupToggled('expand_all'); refold(EXPAND.all); },
        onCollapseAll: () => { groupToggled('collapse_all'); refold(EXPAND.none); },
      })}
      pickers={pickers}
      selects={[...selects, { name: 'currencyId', section: 'alcance', options: currencyOptions }]}
      groupByOptions={GROUPINGS.map(([value, key]) => ({ value, label: ui(key) }))}
      groupByNone={false}
      label={panelLabel}
      data-testid="DynamicReportPanel__tax" />
  );
  const sheet = (
    <div className="bg-card rounded-xl border border-border/40 p-6" data-testid="DynamicReportView__sheet">
      <div className="flex items-center gap-2">
        <h2 className="text-base font-semibold" data-testid="DynamicReportView__title">{title}</h2>
        {loading && <CircleNotchIcon className="w-4 h-4 animate-spin text-muted-foreground" data-testid="DynamicReportView__loading" />}
      </div>
      <ReportChips chips={chips} ui={ui} onClear={userChange} enabled={layout.chips} data-testid="ReportChips__tax" />
      {shownError && <ReportError className="mb-3" testId="DynamicReportView__error" data-testid="ReportError__tax">{shownError}</ReportError>}
      <TaxKpis kpis={view?.kpis} withholding={state.taxType === 'withholding'} ui={ui} data-testid="TaxKpis__tax" />
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={ui('taxSearch')}
          aria-label={ui('taxSearch')}
          className="max-w-md"
          data-testid="DynamicTaxView__search"
        />
        <ReportSelect
          className="w-auto min-w-48"
          value={state.sort}
          onChange={(v) => change({ sort: v })}
          options={SORTS.map(([value, key]) => ({ value, label: ui(key) }))}
          ariaLabel={ui('taxSort')}
          testId="DynamicTaxView__sort"
          data-testid="ReportSelect__tax" />
      </div>
      {data && !view?.sides?.length && <p className="text-sm text-muted-foreground" data-testid="DynamicReportView__empty">{ui('noResults')}</p>}
      {view?.sides?.length > 0 && (
        <div className={loading ? 'opacity-60 transition-opacity overflow-x-auto' : 'overflow-x-auto'}>
          <table className="w-full text-sm" data-testid="DynamicTaxView__table">
            <thead>
              <tr className={REPORT_TABLE.headRow}>
                {COLUMNS.map(([key, numeric]) => <th key={key} className={`${cell} ${numeric ? 'text-right' : 'text-left'}`}>{ui(key)}</th>)}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => {
                if (row.kind === 'side') return <SideRow key={row.key} node={row.sideNode} ui={ui} data-testid="SideRow__tax" />;
                if (row.kind === 'group') return <GroupRow key={row.key} row={row} onToggle={toggleGroup} ui={ui} data-testid="GroupRow__tax" />;
                return <InvoiceRow key={row.key} row={row} dateText={dateText} onOpen={openInvoice} ui={ui} data-testid="InvoiceRow__tax" />;
              })}
            </tbody>
          </table>
          {limit < rows.length && (
            <Button variant="outline" className="mt-3 h-8 text-xs" onClick={() => setLimit((l) => l + PAGE)} data-testid="DynamicTaxView__showMore">
              {ui('journalShowMore', { shown: limit, total: rows.length })}
            </Button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <DynamicReportLayout side={tpl.side} layout={layout} toolbar={toolbar} filters={filters} report={sheet} data-testid="DynamicTaxView" />
  );
}
