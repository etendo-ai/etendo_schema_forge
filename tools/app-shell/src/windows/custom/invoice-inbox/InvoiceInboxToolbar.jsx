import SegmentedTabs from '@/components/contract-ui/SegmentedTabs.jsx';
import { useUI } from '@/i18n';
import { INBOX_FILTERS } from './invoiceInboxFilters.js';

/**
 * ETP-6049 — the status tabs with their counters. ETP-6361: "Cargar facturas" moved into the drop card and
 * "Actualizar" into the filter row (`InvoiceInboxViewBar`), as in the design.
 * A counter shows only once known (never a placeholder 0).
 */
export default function InvoiceInboxToolbar({ filterKey, onFilterChange, counts }) {
  const ui = useUI();
  const active = Math.max(0, INBOX_FILTERS.findIndex((filter) => filter.key === filterKey));
  const items = INBOX_FILTERS.map((filter, index) => {
    const count = counts?.[filter.key] ?? null;
    const countLabel = count == null ? undefined : ui('invoiceInboxCountAria', { count });
    const countTestId = `invoice-inbox-filter-count-${filter.key}`;
    const base = { key: filter.key, testId: `invoice-inbox-filter-${filter.key}` };
    // Design: EVERY tab carries its counter as a filled pill (12 px, #40465C on the container's own fill (`bg-muted`, #F1F5F9; the design's #F3F5F9), no border, fully rounded, 8 / 4 px
    // padding): on the selected white tab it shows as a grey pill, on the others it blends into the container and reads as plain text. The
    // shared `SegmentedTabs` badge is a 1 px bordered box, so the pill is drawn here, in the label, with the accessible text ("Pendientes,
    // 15 documentos") and the counter test id the badge would have. The label text is 14 px / 500 #1B1A1F when selected and 400 #40465C otherwise.
    const labelClass = index === active ? 'text-[#1B1A1F] dark:text-foreground' : 'font-normal text-[#40465C] dark:text-muted-foreground';
    const text = <span className={labelClass}>{ui(filter.labelKey)}</span>;
    if (count == null) return { ...base, label: text };
    return {
      ...base,
      label: (
        <>
          {text}
          <span
            aria-hidden="true"
            className="ml-1.5 inline-flex items-center rounded-full bg-muted px-2 py-1 align-middle text-xs font-normal leading-4 tabular-nums text-[#40465C] dark:text-muted-foreground"
            data-testid={countTestId}>
            {count}
          </span>
          <span className="sr-only">{`, ${countLabel}`}</span>
        </>
      ),
    };
  });
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="invoice-inbox-toolbar">
      <div className="min-w-0 max-w-full overflow-x-auto">
        <SegmentedTabs
          items={items}
          active={active}
          onChange={(index) => onFilterChange(INBOX_FILTERS[index].key)}
          ariaLabel={ui('invoiceInboxFiltersAria')}
          data-testid="SegmentedTabs__56539a" />
      </div>
    </div>
  );
}
