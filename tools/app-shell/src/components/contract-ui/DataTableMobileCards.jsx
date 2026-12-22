import { cn } from '@/lib/utils.js';
import { pickMobileCardColumns } from '@/lib/mobileCardColumns.js';

/**
 * ETP-6655 — the phone (< 768 px) rendering of a list: one card per row instead of the wide table.
 *
 * Presentational only. DataTable owns the data, the column set and `renderCellValue`, so every
 * value is drawn by the same renderers as the table cell (currency, date-only, status badge, i18n).
 * A tap does exactly what a row click does (`onActivate`).
 *
 * follow-up: Bulk selection and row quick actions on mobile list cards — the cards only open the
 * record/preview; selection checkboxes, the bulk bar and hover quick actions are not on them yet.
 */
export function DataTableMobileCards({
  rows,
  visibleColumns,
  renderCellValue,
  onActivate,
  selectedId = null,
  emptyContent = null,
}) {
  const { title, subtitle, amount, status, date } = pickMobileCardColumns(visibleColumns);
  if (rows.length === 0) return emptyContent;

  return (
    <div role="list" className="flex flex-col gap-2 p-2" data-testid="mobile-card-list">
      {rows.map((row, idx) => {
        const id = row.id ?? idx;
        const activate = () => onActivate(row, idx);
        return (
          <div
            key={id}
            role="listitem"
            data-testid={`row-card-${id}`}
            data-row-status={row.documentStatus}
            aria-current={selectedId != null && row.id === selectedId ? 'true' : undefined}
            className={cn(
              'relative flex min-w-0 cursor-pointer flex-col gap-1 rounded-lg border border-border/50 bg-card px-3 py-2.5',
              'active:bg-muted/60 focus-within:ring-2 focus-within:ring-ring',
              selectedId != null && row.id === selectedId && 'bg-primary/10'
            )}
          >
            {/* Full-card activation control: the listitem wrapper is not announced as actionable. It
                covers the card, so links rendered inside cells are intentionally inert on cards. */}
            <button
              type="button"
              className="absolute inset-0 rounded-lg focus-visible:outline-none"
              aria-labelledby={`row-card-title-${id}`}
              data-testid={`row-card-activate-${id}`}
              onClick={activate}
            />
            <div className="flex min-w-0 items-start justify-between gap-2">
              <div id={`row-card-title-${id}`} className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground" data-testid="card-title">
                {title ? renderCellValue(row, title) : null}
              </div>
              {amount && (
                <div className="shrink-0 text-sm font-semibold tabular-nums text-foreground" data-testid="card-amount">
                  {renderCellValue(row, amount)}
                </div>
              )}
            </div>
            {(subtitle || status) && (
              <div className="flex min-w-0 items-center justify-between gap-2">
                <div className="min-w-0 flex-1 truncate text-xs text-muted-foreground" data-testid="card-subtitle">
                  {subtitle ? renderCellValue(row, subtitle) : null}
                </div>
                {status && (
                  <div className="shrink-0" data-testid="card-status">
                    {renderCellValue(row, status)}
                  </div>
                )}
              </div>
            )}
            {date && (
              <div className="text-xs text-muted-foreground" data-testid="card-date">
                {renderCellValue(row, date)}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default DataTableMobileCards;
