import { CircleNotchIcon, DownloadSimpleIcon, FileHtmlIcon, FileTextIcon, FileXlsIcon, XIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { buildReportFilename } from '@/components/reports/reportFilename.js';
import { writeReportUrlState } from './reportUrlState.js';

/**
 * The pieces every interactive report view shares: the export buttons, the render download, the active-filter chips
 * and the error line of a failed query (moved out of DynamicReportView by ETP-6417 so the Stock view uses the very same ones).
 */

const EXPORTS = [
  { format: 'pdf', label: 'PDF', icon: DownloadSimpleIcon },
  { format: 'xlsx', label: 'Excel', icon: FileXlsIcon },
  { format: 'csv', label: 'CSV', icon: FileTextIcon },
  // ETP-6511: offered only when a report's `layout.exports` asks for it. Today `html` renders the interactive
  // preview; a report that offers it owns making the download self-contained.
  { format: 'html', label: 'HTML', icon: FileHtmlIcon },
];
const DEFAULT_FORMATS = ['pdf', 'xlsx', 'csv'];

export const ERROR_KEYS = { org_access_denied: 'reportErrorOrgAccess', report_access_denied: 'reportErrorReportAccess', report_timeout: 'reportErrorTimeout',
  period_range_too_long: 'reportErrorPeriodRangeTooLong', invalid_periods: 'reportErrorInvalidPeriods',
  // ETP-6417: core refuses a date it cannot read, or one after today where the report forbids it.
  invalid_date: 'reportErrorInvalidDate', future_date: 'reportErrorFutureDate',
};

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

/** The export buttons of the top bar. */
export function ExportButtons({ formats = DEFAULT_FORMATS, exporting, disabled, exportTooLong, onExport }) {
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

/** The active-filter chips under the title; each one with a `clear` can be removed. `enabled: false` (ETP-6511 `layout.chips`) hides them. */
export function ReportChips({ chips, ui, onClear, enabled = true }) {
  if (!enabled) return null;
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 my-3 text-xs text-muted-foreground" data-testid="DynamicReportView__chips">
      {chips.map((c) => (
        <span key={c.key} className="inline-flex items-center gap-1" data-testid={`DynamicReportView__chip-${c.key}`}>
          {c.label}: <b className="text-foreground font-semibold">{c.value}</b>
          {c.clear && (
            <button
              type="button"
              className="w-4 h-4 rounded-full flex items-center justify-center hover:bg-muted"
              aria-label={ui('dynamicReportRemoveFilter', { label: c.label })}
              onClick={() => onClear(c.clear)}
              data-testid={`DynamicReportView__chipRemove-${c.key}`}
            >
              <XIcon className="w-3 h-3" data-testid="X__c51cea" />
            </button>
          )}
        </span>
      ))}
    </div>
  );
}

/** A label object (`{ en_US, es_ES }`) in `locale`, else the first one there is. */
export const pick = (labelObj, locale) => labelObj?.[locale] || labelObj?.en_US || labelObj?.es_ES || '';

/** Writes the view state back to the URL (minus the defaults); a no-op when the address already says it. */
export function syncReportUrl({ state, report, selectedOrgId, opening, current, onSearchChange }) {
  const next = writeReportUrlState(current, state, report, { orgId: selectedOrgId, dateFrom: opening?.dateFrom, dateTo: opening?.dateTo });
  if (next.replace(/^\?/, '') === current.replace(/^\?/, '')) return;
  if (onSearchChange) onSearchChange(next);
  else window.history.replaceState(window.history.state, '', `${window.location.pathname}${next}${window.location.hash}`);
}
