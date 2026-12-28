import { useEffect } from 'react';
import { toast } from 'sonner';
import { ArrowsClockwiseIcon, CircleNotchIcon, DownloadSimpleIcon, FileHtmlIcon, FileTextIcon, FileXlsIcon, WarningIcon, XIcon } from '@phosphor-icons/react';
import { InfoBanner } from '@/components/InfoBanner.jsx';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useLocaleSwitch, useUI } from '@/i18n';
import { buildReportFilename } from '@/components/reports/reportFilename.js';
import { writeReportUrlState } from './reportUrlState.js';
import { matchingShortcut, matchingYear, openingPeriod, pickedYearPeriod, shortcutPeriod } from './dynamicDates.js';

/**
 * ETP-6513: the pieces every dynamic report view shares (the account tree of `DynamicReportView` and the entry list of
 * `DynamicJournalView`): the top bar with its exports, the filter chips, the error line and the render download.
 * Moved here unchanged from `DynamicReportView.jsx`; test ids keep their `DynamicReportView__` prefix. The Stock view
 * (`DynamicStockView`, ETP-6417) uses the very same ones.
 */

const EXPORTS = [
  { format: 'pdf', label: 'PDF', icon: DownloadSimpleIcon },
  { format: 'xlsx', label: 'Excel', icon: FileXlsIcon },
  { format: 'csv', label: 'CSV', icon: FileTextIcon },
  // ETP-6511: offered only when a report's `layout.exports` asks for it (Stock). Today `html` renders the
  // interactive preview; a report that offers it owns making the download self-contained.
  { format: 'html', label: 'HTML', icon: FileHtmlIcon },
];
const DEFAULT_FORMATS = ['pdf', 'xlsx', 'csv'];

export const ERROR_KEYS = { org_access_denied: 'reportErrorOrgAccess', report_access_denied: 'reportErrorReportAccess', report_timeout: 'reportErrorTimeout',
  period_range_too_long: 'reportErrorPeriodRangeTooLong', invalid_periods: 'reportErrorInvalidPeriods',
  // ETP-6417: core refuses a date it cannot read, or one after today where the report forbids it.
  invalid_date: 'reportErrorInvalidDate', future_date: 'reportErrorFutureDate',
};

/** The label in the viewer's locale, falling back to English then Spanish. */
export const pick = (labelObj, locale) => labelObj?.[locale] || labelObj?.en_US || labelObj?.es_ES || '';

/** The error line of a failed query: a network failure carries its own translated message. */
export function queryErrorText(error, errorCode, ui) {
  if (!error) return error;
  return errorCode === 'network' ? error : ui(ERROR_KEYS[errorCode] || 'dynamicReportErrorGeneric');
}

/** POSTs the render request and saves the file; a refusal throws an Error carrying the server's lowercased `code`. */
export async function downloadRender(apiFetch, reportId, format, body) {
  const res = await apiFetch(`/api/reports/${reportId}/render`, {
    method: 'POST',
    baseUrl: '',
    timeout: 0, // a render can take longer than the read default
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const code = String((await res.json().catch(() => null))?.code ?? '').toLowerCase();
    throw Object.assign(new Error(`HTTP ${res.status}`), { code });
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = buildReportFilename(reportId, format);
  a.click();
  URL.revokeObjectURL(url);
}

const CHIP_KEYS = { bPartnerId: 'bp', productId: 'product' };

/**
 * The chips every view starts with: the period (or the date, for a balance at a date), the org and one per picker.
 * Each picker chip has a `clear`; the org has none on purpose: the query requires one, so it is changed in the panel.
 */
export function baseChips({ state, ui, label, fmt, orgName, multiOrg, pickers, asOf = false }) {
  return [
    // A balance at a date (ETP-6083) has no period: the chip names the date.
    asOf
      ? { key: 'period', label: ui('dynamicReportAsOfChip'), value: fmt(state.dateTo) }
      : { key: 'period', label: ui('dynamicReportPeriodChip'), value: `${fmt(state.dateFrom)} – ${fmt(state.dateTo)}` },
    // Shown only for a multi-org role (the export header keeps the name regardless).
    multiOrg && orgName && { key: 'org', label: label('orgId'), value: orgName },
    // One chip per filter the contract declares; the P&L's two keep their historical keys.
    ...pickers.map(({ name }) => state[name] && { key: CHIP_KEYS[name] ?? name, label: label(name), value: state[`_display_${name}`] || state[name], clear: { [name]: '', [`_display_${name}`]: '', [`_names_${name}`]: null, [`_items_${name}`]: null } }),
  ];
}

/**
 * ETP-6594: the report tables' shared tokens (DataTable's): one header style, one row border and hover, one cell padding.
 * The tree tables keep their own <table> (sticky first column, StickyHScroll), only these classes are shared.
 */
export const REPORT_TABLE = {
  headRow: 'text-xs font-semibold text-text-primary border-b border-border-subtle',
  row: 'border-b border-border-subtle hover:bg-muted/50',
  cell: 'px-3 py-2',
  // Button variant="link" sized for a table cell.
  link: 'h-auto p-0 font-normal whitespace-normal text-left',
  // Button variant="ghost" size="icon" sized for a tree row's caret.
  toggle: 'h-6 w-6 shrink-0',
};

/** A report error (or warning) line as the shared banner: not dismissible, announced (`alert` for an error, `status` for a warning). Pass text, not a <p>. */
export function ReportError({ children, testId, tone = 'danger', className }) {
  return (
    <InfoBanner tone={tone} icon={WarningIcon} dismissible={false} role={tone === 'danger' ? 'alert' : 'status'} className={className} data-testid={testId}>
      {children}
    </InfoBanner>
  );
}

/** An icon-only button with its tooltip: `label` is both the accessible name and the tooltip text. */
export function ReportIconButton({ label, onClick, testId, className, buttonRef, children, ...rest }) {
  return (
    <TooltipProvider>
      <Tooltip delayDuration={150} data-testid="Tooltip__7c9f76">
        <TooltipTrigger asChild data-testid="TooltipTrigger__7c9f76">
          {/* The panel moves focus here after collapse/expand: only a keyboard (focus-visible) focus opens the tooltip, else it sticks. */}
          <Button ref={buttonRef} type="button" variant="ghost" size="icon" className={cn('h-8 w-8 shrink-0', className)} aria-label={label} onClick={onClick}
            onFocus={(e) => { if (!e.currentTarget.matches(':focus-visible')) e.preventDefault(); }} {...rest} data-testid={testId}>
            {children}
          </Button>
        </TooltipTrigger>
        <TooltipContent data-testid="TooltipContent__7c9f76">{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** Writes the view state back to the URL (minus the defaults); a no-op when the address already says it. */
export function syncReportUrl({ state, report, selectedOrgId, opening, current, onSearchChange }) {
  const next = writeReportUrlState(current, state, report, { orgId: selectedOrgId, dateFrom: opening?.dateFrom, dateTo: opening?.dateTo });
  if (next.replace(/^\?/, '') === current.replace(/^\?/, '')) return;
  if (onSearchChange) onSearchChange(next);
  else window.history.replaceState(window.history.state, '', `${window.location.pathname}${next}${window.location.hash}`);
}

/** The export buttons of the top bar. */
export function ExportButtons({ formats = DEFAULT_FORMATS, exporting, disabled, exportTooLong, onExport }) {
  const ui = useUI();
  // ETP-6722 obs 11: a render can take seconds; say it is on its way. Gone when it ends (a failure shows inline).
  useEffect(() => {
    if (!exporting) return undefined;
    const id = toast.loading(ui('reportExportGenerating', { format: exporting.toUpperCase() }));
    return () => toast.dismiss(id);
  }, [exporting]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!formats.length) return null;
  return (
    <div className="flex items-center gap-1">
      {EXPORTS.filter(({ format }) => formats.includes(format)).map(({ format, label: text, icon: Icon }) => (
        <Button
          key={format}
          variant="ghost"
          className="h-9 px-3 gap-1.5 text-sm"
          disabled={disabled || exporting !== null || (exportTooLong && format !== 'pdf')}
          onClick={() => onExport(format)}
          data-testid={`DynamicReportView__export-${format}`}
        >
          {exporting === format ? <CircleNotchIcon className="w-4 h-4 animate-spin" data-testid="Loader2__c51cea" /> : <Icon className="w-4 h-4" data-testid="Icon__c51cea" />}
          {text}
        </Button>
      ))}
    </div>
  );
}

/**
 * The panel props a list body (the Journal's entries, the General Ledger's accounts) passes the same way: layout,
 * period shortcuts and years, fold all, no level / split / comparison. The view adds its own filters and labels.
 */
export function listPanelProps({ tpl, chips, state, onChange, onExpandAll, onCollapseAll, onReset, defaults, today, orgs, sectionLabel, opening }) {
  return {
    side: tpl.side, collapsed: tpl.collapsed, onToggleCollapsed: tpl.onToggleCollapsed, collapseRef: tpl.collapseRef, expandRef: tpl.expandRef,
    activeFilterCount: chips.filter((c) => c.clear).length,
    state, onChange, onReset, onExpandAll, onCollapseAll,
    onShortcut: (kind) => onChange(kind === 'year' ? openingPeriod(defaults.years, today) : shortcutPeriod(kind, today)),
    onPickYear: (y) => y && onChange(pickedYearPeriod(y, today)),
    onLevel: () => {},
    offers: { columns: false, compare: false, splitBy: false },
    shortcut: matchingShortcut(state, defaults.years, today),
    yearId: matchingYear(state, defaults.years, today)?.id,
    years: defaults.years, orgs, splitDimensions: [], levelOptions: [], sectionLabel,
    noFiscalYear: Boolean(opening?.noFiscalYear),
  };
}

/**
 * A list body's column heads after the caret column: `[labelKey, numeric]` per column (numeric ones right-aligned).
 * `caretColumn={false}` drops the leading caret head, for a body whose carets sit inline in its first column (a nested tree).
 */
export function ListTableHead({ columns, ui, cell, caretColumn = true }) {
  return (
    <thead>
      <tr className={REPORT_TABLE.headRow}>
        {caretColumn && <th className={cell} aria-hidden="true" />}
        {columns.map(([key, numeric]) => <th key={key} className={`${cell} ${numeric ? 'text-right' : 'text-left'}`}>{ui(key)}</th>)}
      </tr>
    </thead>
  );
}

/** ETP-6601: when the data on screen was read (nothing without data), and the button that reads it again (the views keep their answers). */
export function ReportFreshness({ data, asOf, onRefresh }) {
  const ui = useUI();
  const { locale } = useLocaleSwitch();
  const time = data && asOf && new Intl.DateTimeFormat(locale.replace('_', '-'), { hour: '2-digit', minute: '2-digit' }).format(asOf);
  return (
    <div className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
      {time && <span data-testid="DynamicReportView__asOf">{ui('dynamicReportDataAsOf', { time })}</span>}
      <ReportIconButton label={ui('refresh')} onClick={onRefresh} testId="DynamicReportView__refresh" data-testid="ReportIconButton__refresh">
        <ArrowsClockwiseIcon className="w-4 h-4" data-testid="ArrowsClockwise__c51cea" />
      </ReportIconButton>
    </div>
  );
}

/** The top bar: back on the left, the exports on the right. */
export function ReportToolbar({ ui, onBack, children }) {
  return (
    <div className="flex items-center justify-between px-2 py-2 bg-card border-b border-border/30 shrink-0" data-testid="DynamicReportView__toolbar">
      <Button variant="outline" className="h-9 px-3 rounded-lg" data-testid="action-cancel" onClick={onBack}>
        {ui('goBack')}
      </Button>
      {children}
    </div>
  );
}

/** The active-filter chips under the title; each one with a `clear` can be removed. `enabled: false` (ETP-6511 `layout.chips`) hides them. */
export function ReportChips({ chips, ui, onClear, enabled = true }) {
  if (!enabled) return null;
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 my-3 text-xs text-muted-foreground" data-testid="DynamicReportView__chips">
      {chips.map((c) => (
        <span key={c.key} className="inline-flex items-center gap-1" data-testid={`DynamicReportView__chip-${c.key}`}>
          {c.label}: <b className="text-foreground font-semibold">{c.value}</b>
          {c.clear && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-5 w-5 rounded-full [&_svg]:size-3"
              aria-label={ui('dynamicReportRemoveFilter', { label: c.label })}
              onClick={() => onClear(c.clear)}
              data-testid={`DynamicReportView__chipRemove-${c.key}`}
            >
              <XIcon data-testid="X__c51cea" />
            </Button>
          )}
        </span>
      ))}
    </div>
  );
}
