import { Fragment } from 'react';
import { PlusIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { RowExpandToggle } from '@/components/contract-ui/RowExpandToggle.jsx';
import { ListModalRowActions } from '@/components/contract-ui/ListModalRowActions.jsx';
import { ListProgressBar } from '@/components/contract-ui/ListProgressBar.jsx';
import { ROW_LIFT_HOVER_BORDERS } from '@/components/contract-ui/rowVisuals.js';
import { OriginBadge, RateStatusBadge, CurrencyIsoAvatar } from './ConversionRateBadges.jsx';
import { formatRate } from './conversionRatesFormat.js';
import {
  NO_ZONE, dateDotTime, displayValidTo, formatInZone, formatWallClock, formatWallClockDate, isEditableRate, nowWallClock,
  wallClockDate, wallClockTime, withZone,
} from './conversionRatesModel.js';

/**
 * Figma Shadows/lg of the "Fila" hover states, with the design's own tint (27,26,31): the shared
 * `ROW_LIFT_SHADOW` uses (18,18,23), which is not the value of these two components.
 */
export const ROW_SHADOW_LG = 'hover:shadow-[0_10px_15px_-3px_rgba(27,26,31,0.08),0_4px_6px_-2px_rgba(27,26,31,0.05)]';

/** Columns of the list: toggle, ISO avatar, name + origin, Tipo de cambio, Vigente desde, Acciones. */
const COL_COUNT = 6;

/** Header row of the list and of the per-currency rate table: 40px, 12/16 semibold labels (Figma). */
const HEADER_ROW = 'h-10 !border-b border-border hover:bg-transparent [&_th]:h-10 [&_th]:px-3 [&_th]:text-xs [&_th]:font-semibold [&_th]:leading-4 [&_th]:tracking-[-0.005em] [&_th]:text-foreground';

/** Elements inside the currency row that handle their own click: the row must not toggle on them. */
const INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, [role="button"]';

/**
 * Currency (parent) row ("Fila Divisas", 62px): white while closed, the whole row on the muted
 * background while open; the whole row toggles.
 */
function currencyRowClassName(expanded) {
  return [
    'group relative h-[62px] cursor-pointer border-border',
    // An open row has no separator: the expanded block follows flush and closes with its own line.
    expanded ? 'border-b-0 bg-muted hover:bg-muted' : `border-b bg-card hover:z-10 hover:bg-card hover:border-transparent ${ROW_SHADOW_LG}`,
  ].join(' ');
}

/** A click (or press) on a control of the row belongs to the control, never to the row toggle. */
function ownedByControl(event) {
  return Boolean(event.target?.closest?.(INTERACTIVE_SELECTOR));
}

/**
 * Second line of a currency header: last download (automatic) or start of the rate in force
 * (manual), in the viewer's zone (`zone`, named after the time); "today" is the viewer's day.
 */
export function currencySubtitle(entry, ui, today = wallClockDate(nowWallClock()), zone = NO_ZONE) {
  if (entry.automatic) {
    if (!entry.lastDownloadAt) return '';
    const shown = zone.show(entry.lastDownloadAt);
    const time = withZone(wallClockTime(shown), zone.labelAt(shown), ui);
    return wallClockDate(shown) === today
      ? ui('convRateDownloadedToday', { time })
      : ui('convRateDownloadedOn', { date: formatWallClockDate(shown), time });
  }
  return entry.validFrom ? ui('convRateSince', { date: formatInZone(entry.validFrom, zone, ui) }) : '';
}

/**
 * "Vigente desde" cell: the date and, below, the time with the SHORT zone (manual) or the last
 * download (automatic, {@link currencySubtitle}).
 */
function SinceCell({ entry, iso, zone, ui }) {
  const shown = entry.validFrom ? zone.show(entry.validFrom) : null;
  const detail = shown ? [wallClockTime(shown), zone.shortLabelAt(shown)].filter(Boolean).join(' ') : null;
  // The download sentence of an automatic currency is the tooltip, not a third line of the cell.
  const title = entry.automatic ? currencySubtitle(entry, ui, undefined, zone) : undefined;
  return (
    <div className="flex flex-col gap-0.5" title={title || undefined} data-testid={`convrate-currency-since-${iso}`}>
      <span className="text-sm leading-5 text-foreground">{shown ? formatWallClockDate(shown) : '—'}</span>
      {detail && (
        <span className="text-xs leading-4 text-muted-foreground" data-testid={`convrate-currency-subtitle-${iso}`}>{detail}</span>
      )}
    </div>
  );
}

function CurrencyRow({ entry, orgIso, expanded, onToggle, onNewRate, zone, ui }) {
  const iso = entry.isoCode;
  const toggleFromRow = (event) => {
    if (ownedByControl(event)) return;
    onToggle();
  };
  return (
    <TableRow
      className={currencyRowClassName(expanded)}
      onClick={toggleFromRow}
      data-expanded={expanded ? 'true' : 'false'}
      data-testid={`convrate-currency-${iso}`}>
      <TableCell className="py-2 pl-2 pr-0" data-testid="TableCell__convrate-toggle">
        <RowExpandToggle
          compact
          expanded={expanded}
          onToggle={onToggle}
          stopPropagation
          iconTestId={`convrate-currency-toggle-icon-${iso}`}
          data-testid={`convrate-currency-toggle-${iso}`} />
      </TableCell>
      <TableCell className="py-2 pl-3 pr-0" data-testid="TableCell__convrate-avatar">
        <CurrencyIsoAvatar iso={iso} data-testid={`convrate-currency-avatar-${iso}`} />
      </TableCell>
      <TableCell className="whitespace-normal px-3 py-2" data-testid="TableCell__convrate-currency">
        <div className="flex min-w-0 flex-col items-start gap-0.5">
          <span className="text-sm font-semibold leading-5 text-foreground">{entry.name || iso}</span>
          <OriginBadge automatic={entry.automatic} ui={ui} data-testid={`convrate-currency-origin-${iso}`} />
        </div>
      </TableCell>
      <TableCell className="whitespace-normal px-3 py-2" data-testid="TableCell__convrate-currency-rate">
        {entry.rate != null && (
          <div className="flex flex-col gap-0.5">
            <span className="text-sm font-semibold leading-5 text-foreground" data-testid={`convrate-currency-rate-${iso}`}>
              {`${formatRate(entry.rate)} ${iso}`}
            </span>
            <span className="text-xs leading-4 text-muted-foreground" data-testid={`convrate-currency-per-${iso}`}>
              {ui('convRatePerOne', { currency: orgIso })}
            </span>
          </div>
        )}
      </TableCell>
      <TableCell className="whitespace-normal px-3 py-2" data-testid="TableCell__convrate-currency-since">
        <SinceCell entry={entry} iso={iso} zone={zone} ui={ui} />
      </TableCell>
      <TableCell className="px-3 py-0" data-testid="TableCell__convrate-currency-actions">
        {!entry.automatic && (
          <Button
            type="button"
            variant="secondary"
            onClick={(e) => {
              e.stopPropagation();
              onNewRate(entry);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="h-8 gap-1 whitespace-nowrap rounded-lg bg-muted px-2 py-1 text-sm font-medium leading-6 text-foreground shadow-none hover:bg-muted/70"
            data-testid={`convrate-currency-new-rate-${iso}`}>
            <PlusIcon className="!size-5 text-muted-foreground" aria-hidden="true" data-testid={`convrate-currency-new-rate-icon-${iso}`} />
            {ui('convRateNewRateLabel')}
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

/** Header of the rate table inside an expanded currency; its columns are fixed by `RatesColgroup`. */
function RatesHeader({ entry, orgIso, ui }) {
  return (
    <TableRow className={RATES_HEADER_ROW} data-testid={`convrate-rates-header-${entry.isoCode}`}>
      <TableHead data-testid="TableHead__convrate-from">{ui('convRateValidFrom')}</TableHead>
      <TableHead data-testid="TableHead__convrate-to">{ui('convRateValidTo')}</TableHead>
      <TableHead data-testid="TableHead__convrate-status">{ui('convRateStatus')}</TableHead>
      <TableHead className="text-right" data-testid="TableHead__convrate-rate">{ui('convRateOneOrg', { currency: orgIso })}</TableHead>
      <TableHead className="text-right" data-testid="TableHead__convrate-inverse">{ui('convRateOneOrg', { currency: entry.isoCode })}</TableHead>
      <TableHead className="w-[90px]" data-testid="TableHead__convrate-actions">
        <span className="sr-only">{ui('convRateActions')}</span>
      </TableHead>
    </TableRow>
  );
}

/** Fixed widths of the rate table (Figma): Válido desde 220, Válido hasta 220, Estado 180, rates 200 + 200. */
function RatesColgroup() {
  return (
    <colgroup>
      <col style={{ width: 220 }} />
      <col style={{ width: 220 }} />
      <col style={{ width: 180 }} />
      <col style={{ width: 200 }} />
      <col style={{ width: 200 }} />
      <col />
    </colgroup>
  );
}

/**
 * A rate row (40px): transparent at rest; on hover the shared lift of the app's lists (opaque card
 * background, shadow, its own bottom line hidden) — on every row, automatic or manual. Only a
 * manual row adds the hover Modificar / Eliminar of `ListModalRowActions`.
 *
 * The rate table is `border-separate` (see `RATES_TABLE`) so the last row's corner cells can take
 * the card's radius: a radius on a `<tr>`, or on cells of a `border-collapse` table, never paints.
 * In that model a `<tr>` paints no border either, so the hairline and the hover background live on
 * the cells (`[&>td]`), with the same colours the shared `TableRow` puts on the row.
 */
const RATE_ROW = [
  'group/row relative h-10 transition-none hover:z-10 hover:bg-transparent [--row-hover-bg:hsl(var(--card))]',
  '[&>td]:border-b [&>td]:border-border-subtle hover:[&>td]:bg-card hover:[&>td]:border-transparent last:[&>td]:border-b-0',
  ROW_SHADOW_LG,
  ROW_LIFT_HOVER_BORDERS,
].join(' ');

/** The rate table: separate borders with no spacing, so cell radii paint and nothing moves. */
const RATES_TABLE = 'w-full table-fixed caption-bottom border-separate border-spacing-0';

/** Header row of the rate table: its line is drawn by the cells (a `<tr>` border does not paint here). */
const RATES_HEADER_ROW = `${HEADER_ROW} [&>th]:border-b [&>th]:border-border`;

/** "Sticky Acciones" of the Fila tasa hover: 136px at the row's right end over a white fade, shown on hover / focus. */
const STICKY_ACTIONS = 'absolute inset-y-0 right-0 w-[136px] justify-end px-3 bg-[linear-gradient(90deg,rgba(255,255,255,0)_0%,#FFFFFF_10.58%)]';

const RATE_CELL = 'px-3 py-2 text-sm leading-5 text-foreground';

/**
 * Bottom-corner radius of the LAST rate row — the card's 8px radius minus its 1px border — on the
 * elements that actually paint: the first and last cell (hover background), the sticky actions block
 * (its white fade) and the row itself (the hover shadow). The first row needs none: the header row
 * sits above it. Every other row gets empty strings. Exported for the test.
 */
export function edgeRadius(last) {
  if (!last) return { row: '', firstCell: '', lastCell: '', actions: '' };
  return {
    row: 'rounded-b-[7px]',
    firstCell: 'rounded-bl-[7px]',
    lastCell: 'rounded-br-[7px]',
    actions: 'rounded-br-[7px]',
  };
}

function RateRow({ row, last = false, iso, orgIso, onEdit, onDelete, deleting, zone, ui }) {
  const validTo = dateDotTime(displayValidTo(row, zone));
  const radius = edgeRadius(last);
  return (
    <TableRow className={`${RATE_ROW} ${radius.row}`} data-testid={`convrate-row-${row.id}`}>
      <TableCell className={`${RATE_CELL} ${radius.firstCell}`} data-testid="TableCell__convrate-from">{dateDotTime(formatWallClock(zone.show(row.validFromDate)))}</TableCell>
      <TableCell className={`${RATE_CELL} ${validTo ? '' : 'text-muted-foreground'}`} data-testid="TableCell__convrate-to">{validTo ?? '—'}</TableCell>
      <TableCell className={RATE_CELL} data-testid="TableCell__convrate-status">
        <RateStatusBadge status={row.etgoRateStatus} ui={ui} data-testid={`convrate-row-status-${row.id}`} />
      </TableCell>
      <TableCell className={`${RATE_CELL} text-right tabular-nums`} data-testid="TableCell__convrate-rate">
        {formatRate(row.multipleRateBy)}
        {' '}
        <span>{iso}</span>
      </TableCell>
      <TableCell className={`${RATE_CELL} text-right tabular-nums`} data-testid="TableCell__convrate-inverse">
        {formatRate(row.divideRateBy)}
        {' '}
        <span>{orgIso}</span>
      </TableCell>
      <TableCell className={`relative w-[90px] overflow-visible p-0 ${radius.lastCell}`} data-testid="TableCell__convrate-actions">
        {isEditableRate(row) && (
          <ListModalRowActions
            row={row}
            onEdit={onEdit}
            onDelete={onDelete}
            deleting={deleting}
            className={`${STICKY_ACTIONS} ${radius.actions}`}
            editLabel={ui('convRateEditAction')}
            deleteLabel={ui('convRateDeleteAction')}
            testIdPrefix="convrate"
            ui={ui}
            data-testid="ListModalRowActions__c0495c" />
        )}
      </TableCell>
    </TableRow>
  );
}

/**
 * "Divisas y tasas": ONE accordion list under a column header row (Divisa, Tipo de cambio, Vigente
 * desde, Acciones) with the design's fixed column widths. A row per currency that has rates: toggle,
 * ISO avatar, name and origin; the forward rate in force (`1.772,0000 ARS`, "Por 1 EUR"); since when
 * it applies (or the last download of an automatic one); "+ Nueva tasa" on manual currencies. The
 * open row takes the muted background and the block under it ("Expandido", same background) holds
 * ONE white bordered table with every rate of the period: Válido desde, Válido hasta, Estado,
 * `1 EUR =`, `1 <ISO> =` and the hover actions of manual rows.
 *
 * Built with the shared `Table` / `TableRow` / `TableHead` / `TableCell` primitives
 * (`@/components/ui/table`) and `RowExpandToggle` (compact), inside the shared `Card`. Datetimes are
 * shown in the viewer's zone, the short zone name after the time; headers never name the zone.
 */
export function CurrencyRatesList({
  entries, orgIso, expanded, onToggle, loading, loaded, error,
  onNewRate, onEdit, onDelete, deletingId, ui, zone = NO_ZONE,
}) {
  const dimWhileRefreshing = loading && loaded ? 'opacity-70 transition-opacity duration-200' : 'transition-opacity duration-200';
  return (
    <>
      {loading && loaded ? <ListProgressBar testId="convrate-list-progress" data-testid="ListProgressBar__c0495c" /> : null}
      <Card className="overflow-hidden" data-testid="convrate-list-card">
        <Table aria-label={ui('convRateListRegion')} className={`w-full table-fixed text-sm ${dimWhileRefreshing}`} data-testid="convrate-list-table">
          <colgroup>
            <col style={{ width: 32 }} />
            <col style={{ width: 52 }} />
            <col style={{ width: 220 }} />
            <col style={{ width: 264 }} />
            <col style={{ width: 164 }} />
            <col />
          </colgroup>
          <TableHeader data-testid="TableHeader__convrate">
            <TableRow className={HEADER_ROW} data-testid="convrate-list-header">
              <TableHead colSpan={3} className="!pl-11" data-testid="TableHead__convrate-currency">{ui('convRateCurrency')}</TableHead>
              <TableHead data-testid="TableHead__convrate-currency-rate">{ui('convRateExchangeRate')}</TableHead>
              <TableHead data-testid="TableHead__convrate-currency-since">{ui('convRateValidSince')}</TableHead>
              <TableHead data-testid="TableHead__convrate-currency-actions">{ui('convRateActions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody data-testid="TableBody__convrate">
            {entries.map((entry) => {
              const isOpen = expanded.has(entry.currencyId);
              return (
                <Fragment key={entry.currencyId}>
                  <CurrencyRow
                    entry={entry}
                    orgIso={orgIso}
                    expanded={isOpen}
                    onToggle={() => onToggle(entry.currencyId)}
                    onNewRate={onNewRate}
                    zone={zone}
                    ui={ui}
                    data-testid="CurrencyRow__c0495c" />
                  {isOpen && (
                    <TableRow className="!border-b border-border bg-muted hover:bg-muted" data-testid={`convrate-expanded-${entry.isoCode}`}>
                      <TableCell colSpan={COL_COUNT} className="overflow-visible whitespace-normal bg-muted px-11 pb-7 pt-0" data-testid="TableCell__convrate-expanded">
                        <div className="rounded-lg border border-border bg-card shadow-sm" data-testid={`convrate-rates-card-${entry.isoCode}`}>
                          <table aria-label={ui('convRateListRegion')} className={RATES_TABLE} data-testid={`convrate-rates-table-${entry.isoCode}`}>
                            <RatesColgroup />
                            <TableHeader>
                              <RatesHeader entry={entry} orgIso={orgIso} ui={ui} data-testid="RatesHeader__c0495c" />
                            </TableHeader>
                            <TableBody>
                              {entry.rows.map((row, index) => (
                                <RateRow
                                  key={row.id}
                                  row={row}
                                  last={index === entry.rows.length - 1}
                                  iso={entry.isoCode}
                                  orgIso={orgIso}
                                  onEdit={onEdit}
                                  onDelete={onDelete}
                                  deleting={deletingId === row.id}
                                  zone={zone}
                                  ui={ui}
                                  data-testid="RateRow__c0495c" />
                              ))}
                              {entry.rows.length === 0 && (
                                <TableRow className="hover:bg-transparent" data-testid="TableRow__convrate-empty-period">
                                  <TableCell colSpan={6} className="whitespace-normal px-3 py-2 text-muted-foreground" data-testid={`convrate-currency-empty-${entry.isoCode}`}>
                                    {ui('convRateNoRatesInPeriod')}
                                  </TableCell>
                                </TableRow>
                              )}
                            </TableBody>
                          </table>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
            {!loading && entries.length === 0 && (
              <TableRow className="hover:bg-transparent" data-testid="TableRow__convrate-empty">
                <TableCell colSpan={COL_COUNT} className="whitespace-normal py-16 text-center text-muted-foreground" data-testid={error ? 'convrate-list-error' : 'convrate-list-empty'}>
                  {error ? ui('convRateLoadError') : ui('convRateListEmpty')}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </Card>
    </>
  );
}

export default CurrencyRatesList;
