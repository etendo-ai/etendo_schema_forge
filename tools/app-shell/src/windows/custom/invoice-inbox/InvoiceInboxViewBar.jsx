import { ArrowsClockwiseIcon } from '@phosphor-icons/react';
import { useUI } from '@/i18n';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DateRangePopover } from '@/components/ui/date-range-popover.jsx';
import { getDateBounds, toDateParam } from '@/lib/dateRangeBounds.js';
import { isViewActive } from './invoiceInboxFilters.js';
import { VendorFilterSelect } from './InvoiceInboxReviewPickers.jsx';

/**
 * The design's filters and "Actualizar" (Figma "Bandeja de facturas"): 40 px high, a 1 px #C7CBD3 border (the "outline normal" button border;
 * no app token has that value, the shared `border-control` is #E2E8F0, so dark mode keeps it), radius 8, white fill, the xs shadow and a
 * 14 px / 500 label. The shared select trigger, combobox and button are 36 px (`h-9`) by default; the date-range trigger is already 40 px.
 */
const FILTER_HEIGHT_CLASS = 'h-10';
const FILTER_BORDER_CLASS = 'border-[#C7CBD3] dark:border-border-control';
const FILTER_SHADOW_CLASS = 'shadow-[0px_1px_2px_rgba(27,26,31,0.05)]';
const FILTER_TEXT_CLASS = 'text-sm font-medium text-[#1B1A1F] dark:text-foreground';
/** `Select` cannot hold an empty value: "all origins" is this one. */
const ALL_ORIGINS = 'ALL';
const ORIGIN_OPTIONS = Object.freeze([
  { value: 'UPLOAD', labelKey: 'invoiceInboxReviewManualUpload' },
  { value: 'EMAIL', labelKey: 'invoiceInboxSourceEmail' },
]);

/** The origin: all, manual upload or e-mail (`ETGO_INCOMING_DOCUMENT.Source`). */
function OriginSelect({ value, onChange }) {
  const ui = useUI();
  return (
    <Select value={value || ALL_ORIGINS} onValueChange={(next) => onChange(next === ALL_ORIGINS ? '' : next)} data-testid="Select__origin">
      <SelectTrigger className={`w-[183px] bg-card ${FILTER_HEIGHT_CLASS} ${FILTER_BORDER_CLASS} ${FILTER_SHADOW_CLASS} ${FILTER_TEXT_CLASS}`} aria-label={ui('invoiceInboxFilterOrigin')} data-testid="invoice-inbox-filter-origin">
        <SelectValue data-testid="SelectValue__origin" />
      </SelectTrigger>
      <SelectContent data-testid="SelectContent__origin">
        <SelectItem value={ALL_ORIGINS} data-testid="invoice-inbox-filter-origin-all">{ui('invoiceInboxFilterOriginAll')}</SelectItem>
        {ORIGIN_OPTIONS.map((option) => (
          <SelectItem key={option.value} value={option.value} data-testid={`invoice-inbox-filter-origin-${option.value}`}>
            {ui(option.labelKey)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * ETP-6361 — the view bar under the status tabs (the design's `BfToolbar`): vendor,
 * upload date range (the shared range popover) and origin, then "N resultados · Limpiar" while any of
 * them narrows the list. It only edits the `view` (the page sends it to the server): `onChange(patch)`.
 *
 * ETP-6361: "Actualizar" (icon + label, `onRefresh`) closes the row on the right, as in the design.
 *
 * @param {{view: object, onChange: (patch: object) => void, onClear: () => void, count: number|null,
 *   apiBaseUrl: string, onRefresh?: () => void}} props `count` is the exact size of the filtered list (null while unknown)
 */
export default function InvoiceInboxViewBar({ view, onChange, onClear, count, apiBaseUrl, onRefresh }) {
  const ui = useUI();
  const active = isViewActive(view);
  const onDateChange = (dateRange) => {
    const { from, to } = getDateBounds(dateRange);
    onChange({ dateRange, from: toDateParam(from) ?? '', to: toDateParam(to) ?? '' });
  };
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="invoice-inbox-view-bar">
      {/* The three filters and "Actualizar" are 40 px high with a #C7CBD3 border (the design, see `FILTER_HEIGHT_CLASS`). The vendor combobox and
          the range trigger take no className, so they are styled from here with descendant selectors: the vendor box and its input (14 px / 500, the
          placeholder in the text colour of the other two filters' labels) and the range button (border and shadow; it is already 40 px). */}
      {/* FRAGILE: these descendant selectors (`div.group.relative`, `input`, `> button`) depend on the markup of `VendorFilterSelect` (-> `CreatableSearchSelect`),
          `InlineSearchCombo` and `DateRangePopover`, which this window does not own. If that markup changes they stop matching silently. The guard is the
          e2e spec `invoice-inbox-upload-and-status.mocked.spec.js` (the filter height test, 40 px): a unit test only sees the classes, jsdom has no layout. */}
      <div className="w-[209px] max-w-full [&_input]:!text-sm [&_input]:!font-medium [&_input]:placeholder:text-[hsl(var(--foreground))] [&_div.group.relative]:!h-10 [&_div.group.relative]:!border-[#C7CBD3] dark:[&_div.group.relative]:!border-border-control">
        <VendorFilterSelect
          apiBaseUrl={apiBaseUrl}
          value={view.vendorId}
          label={view.vendorName}
          onChange={(vendorId, vendorName) => onChange({ vendorId, vendorName })}
          data-testid="VendorFilterSelect__view-bar" />
      </div>
      <div className="inline-flex [&>button]:min-w-[255px] [&>button]:!border-[#C7CBD3] dark:[&>button]:!border-border-control [&>button]:shadow-[0px_1px_2px_rgba(27,26,31,0.05)]">
        <DateRangePopover
          value={view.dateRange}
          onChange={onDateChange}
          placeholder={ui('invoiceInboxFilterUploadDateAll')}
          testId="invoice-inbox-filter-date"
          data-testid="DateRangePopover__view-bar" />
      </div>
      <OriginSelect value={view.origin} onChange={(origin) => onChange({ origin })} data-testid="OriginSelect__view-bar" />
      {active && (
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap" data-testid="invoice-inbox-filter-summary">
          {count != null && (
            <span className="text-[13px] font-medium text-muted-foreground" aria-live="polite" data-testid="invoice-inbox-filter-count">
              {ui(count === 1 ? 'invoiceInboxFilterResultsOne' : 'invoiceInboxFilterResultsMany', { count })}
            </span>
          )}
          <button
            type="button"
            className="text-[13px] font-semibold text-primary underline-offset-2 hover:underline"
            onClick={onClear}
            data-testid="invoice-inbox-filter-clear">
            {ui('invoiceInboxFilterClear')}
          </button>
        </span>
      )}
      {onRefresh && (
        <Button
          type="button"
          variant="outline"
          onClick={onRefresh}
          className={`ml-auto rounded-lg bg-card ${FILTER_HEIGHT_CLASS} ${FILTER_BORDER_CLASS} ${FILTER_SHADOW_CLASS} ${FILTER_TEXT_CLASS}`}
          data-testid="invoice-inbox-refresh">
          <ArrowsClockwiseIcon aria-hidden="true" data-testid="RefreshCw__view-bar" />
          {ui('refresh')}
        </Button>
      )}
    </div>
  );
}
