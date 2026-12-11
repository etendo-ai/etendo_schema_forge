import { Fragment } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { RowExpandToggle } from '@/components/contract-ui/RowExpandToggle.jsx';
import { ListModalRowActions } from '@/components/contract-ui/ListModalRowActions.jsx';
import { ListProgressBar } from '@/components/contract-ui/ListProgressBar.jsx';
import { ROW_LIFT_SHADOW, ROW_LIFT_HOVER_BORDERS } from '@/components/contract-ui/rowVisuals.js';
import { OriginBadge, RateStatusBadge, CurrencyIsoAvatar } from './ConversionRateBadges.jsx';
import { formatRate } from './conversionRatesFormat.js';
import {
  NO_ZONE, displayValidTo, formatInZone, formatWallClock, formatWallClockDate, isEditableRate, nowWallClock,
  wallClockDate, wallClockTime, withZone,
} from './conversionRatesModel.js';

/** Expand toggle, Divisa, Tipo de cambio, Vigente desde and Acciones. */
const COL_COUNT = 5;

/** Column header row of the list and of the per-currency rate table (12px semibold labels). */
const HEADER_ROW = 'h-10 hover:bg-transparent [&_th]:h-10 [&_th]:text-xs [&_th]:font-semibold [&_th]:leading-4 [&_th]:text-foreground';

/** Elements inside the currency row that handle their own click: the row must not toggle on them. */
const INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, [role="button"]';

/**
 * Currency (parent) row, MovementsTable's expandable-row recipe: card background, lifted with a
 * shadow on hover, the whole row toggles; while open it keeps the design's muted background.
 */
function currencyRowClassName(expanded) {
  return [
    'group relative cursor-pointer transition-shadow',
    expanded ? 'z-20 bg-muted hover:bg-muted' : 'bg-card hover:bg-card hover:z-10 hover:shadow-lg',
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
 * "Vigente desde" cell: the date and, below, the time with the viewer's zone (manual) or the last
 * download (automatic, {@link currencySubtitle}).
 */
function SinceCell({ entry, iso, zone, ui }) {
  const shown = entry.validFrom ? zone.show(entry.validFrom) : null;
  const detail = entry.automatic
    ? currencySubtitle(entry, ui, undefined, zone)
    : shown && withZone(wallClockTime(shown), zone.labelAt(shown), ui);
  return (
    <span className="flex flex-col leading-tight" data-testid={`convrate-currency-since-${iso}`}>
      <span className="font-medium text-foreground">{shown ? formatWallClockDate(shown) : '—'}</span>
      {detail && (
        <span className="text-xs text-muted-foreground" data-testid={`convrate-currency-subtitle-${iso}`}>{detail}</span>
      )}
    </span>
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
      <TableCell className="w-10" data-testid="TableCell__convrate-toggle">
        <RowExpandToggle
          expanded={expanded}
          onToggle={onToggle}
          stopPropagation
          iconTestId={`convrate-currency-toggle-icon-${iso}`}
          data-testid={`convrate-currency-toggle-${iso}`} />
      </TableCell>
      <TableCell className="whitespace-normal" data-testid="TableCell__convrate-currency">
        <div className="flex items-center gap-3 text-foreground">
          <CurrencyIsoAvatar iso={iso} data-testid={`convrate-currency-avatar-${iso}`} />
          <div className="flex min-w-0 flex-col items-start gap-1">
            <span className="font-semibold leading-tight">{entry.name || iso}</span>
            <OriginBadge automatic={entry.automatic} ui={ui} data-testid={`convrate-currency-origin-${iso}`} />
          </div>
        </div>
      </TableCell>
      <TableCell className="whitespace-normal" data-testid="TableCell__convrate-currency-rate">
        {entry.rate != null && (
          <span className="flex flex-col leading-tight">
            <span className="font-semibold" data-testid={`convrate-currency-rate-${iso}`}>
              {`${formatRate(entry.rate)} ${iso}`}
            </span>
            <span className="text-xs text-muted-foreground" data-testid={`convrate-currency-per-${iso}`}>
              {ui('convRatePerOne', { currency: orgIso })}
            </span>
          </span>
        )}
      </TableCell>
      <TableCell className="whitespace-normal" data-testid="TableCell__convrate-currency-since">
        <SinceCell entry={entry} iso={iso} zone={zone} ui={ui} />
      </TableCell>
      <TableCell className="w-[140px] text-right" data-testid="TableCell__convrate-currency-actions">
        {!entry.automatic && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              onNewRate(entry);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="whitespace-nowrap text-[13px] font-medium"
            data-testid={`convrate-currency-new-rate-${iso}`}>
            {ui('convRateNewRateLink')}
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

function RatesHeader({ entry, orgIso, ui }) {
  return (
    <TableRow className={HEADER_ROW} data-testid={`convrate-rates-header-${entry.isoCode}`}>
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

/**
 * A rate row: the shared "Fila" lift of the app's lists (DataTable `lift-always`, the document
 * lines) — transparent at rest; on hover an opaque card background, Shadows/lg raised over the
 * next row, its own bottom line hidden and the grey line above it kept — on every row, automatic
 * or manual. Only a manual row adds the
 * hover Modificar / Eliminar of `ListModalRowActions` (the Condiciones de pago row actions).
 */
const RATE_ROW = [
  'group/row relative transition-none hover:z-10 hover:bg-card [--row-hover-bg:hsl(var(--card))]',
  ROW_LIFT_SHADOW,
  ROW_LIFT_HOVER_BORDERS,
].join(' ');

function RateRow({ row, symbol, orgSymbol, onEdit, onDelete, deleting, zone, ui }) {
  const validTo = displayValidTo(row, zone);
  return (
    <TableRow className={RATE_ROW} data-testid={`convrate-row-${row.id}`}>
      <TableCell data-testid="TableCell__convrate-from">{formatWallClock(zone.show(row.validFromDate))}</TableCell>
      <TableCell className={validTo ? undefined : 'text-muted-foreground'} data-testid="TableCell__convrate-to">{validTo ?? '—'}</TableCell>
      <TableCell data-testid="TableCell__convrate-status">
        <RateStatusBadge status={row.etgoRateStatus} ui={ui} data-testid={`convrate-row-status-${row.id}`} />
      </TableCell>
      <TableCell className="text-right tabular-nums" data-testid="TableCell__convrate-rate">
        {formatRate(row.multipleRateBy)}
        {' '}
        <span className="text-muted-foreground">{symbol}</span>
      </TableCell>
      <TableCell className="text-right tabular-nums" data-testid="TableCell__convrate-inverse">
        {formatRate(row.divideRateBy)}
        {' '}
        <span className="text-muted-foreground">{orgSymbol}</span>
      </TableCell>
      <TableCell className="w-[90px] py-1.5 text-right" data-testid="TableCell__convrate-actions">
        {isEditableRate(row) && (
          <ListModalRowActions
            row={row}
            onEdit={onEdit}
            onDelete={onDelete}
            deleting={deleting}
            className="justify-end"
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
 * desde, Acciones). A row per currency that has rates: expand toggle, ISO avatar, name and origin;
 * the forward rate in force (`1.772,0000 ARS`, "Por 1 EUR"); since when it applies (or the last
 * download of an automatic one); "+ Nueva tasa" on manual currencies. Expanding a currency shows,
 * on the muted background, a white bordered card with every rate of the period: Válido desde,
 * Válido hasta, Estado, `1 EUR =`, `1 <ISO> =` and the hover actions of manual rows.
 *
 * Built like MovementsTable: the shared `Table` / `TableBody` / `TableRow` / `TableHead` /
 * `TableCell` primitives (`@/components/ui/table`) and the shared `RowExpandToggle` (vertical,
 * the orientation of MovementsTable / StatementsTable) in a leading 40px column, inside the shared
 * `Card` (rounded bordered container).
 *
 * Datetimes are shown in the viewer's zone (`zone`, a `createZoneView`; the zone is named after the
 * time, never repeated in the column headers).
 */
export function CurrencyRatesList({
  entries, orgIso, orgSymbol, expanded, onToggle, loading, loaded, error,
  onNewRate, onEdit, onDelete, deletingId, ui, zone = NO_ZONE,
}) {
  const dimWhileRefreshing = loading && loaded ? 'opacity-70 transition-opacity duration-200' : 'transition-opacity duration-200';
  return (
    <>
      {loading && loaded ? <ListProgressBar testId="convrate-list-progress" data-testid="ListProgressBar__c0495c" /> : null}
      <Card className="overflow-hidden" data-testid="convrate-list-card">
        <Table aria-label={ui('convRateListRegion')} className={`min-w-[880px] text-sm ${dimWhileRefreshing}`} data-testid="convrate-list-table">
          <TableHeader data-testid="TableHeader__convrate">
            <TableRow className={HEADER_ROW} data-testid="convrate-list-header">
              <TableHead className="w-10" data-testid="TableHead__convrate-toggle" />
              <TableHead data-testid="TableHead__convrate-currency">{ui('convRateCurrency')}</TableHead>
              <TableHead data-testid="TableHead__convrate-currency-rate">{ui('convRateExchangeRate')}</TableHead>
              <TableHead data-testid="TableHead__convrate-currency-since">{ui('convRateValidSince')}</TableHead>
              <TableHead className="w-[140px] text-right" data-testid="TableHead__convrate-currency-actions">{ui('convRateActions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody data-testid="TableBody__convrate">
            {entries.map((entry) => {
              const isOpen = expanded.has(entry.currencyId);
              const symbol = entry.symbol || entry.isoCode;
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
                    <TableRow className="bg-muted hover:bg-muted" data-testid={`convrate-expanded-${entry.isoCode}`}>
                      <TableCell colSpan={COL_COUNT} className="whitespace-normal bg-muted px-4 pb-4 pt-0" data-testid="TableCell__convrate-expanded">
                        <div className="ml-10 overflow-hidden rounded-xl border border-border bg-card" data-testid={`convrate-rates-card-${entry.isoCode}`}>
                          <Table aria-label={ui('convRateListRegion')} data-testid={`convrate-rates-table-${entry.isoCode}`}>
                            <TableHeader>
                              <RatesHeader entry={entry} orgIso={orgIso} ui={ui} data-testid="RatesHeader__c0495c" />
                            </TableHeader>
                            <TableBody>
                              {entry.rows.map((row) => (
                                <RateRow
                                  key={row.id}
                                  row={row}
                                  symbol={symbol}
                                  orgSymbol={orgSymbol}
                                  onEdit={onEdit}
                                  onDelete={onDelete}
                                  deleting={deletingId === row.id}
                                  zone={zone}
                                  ui={ui}
                                  data-testid="RateRow__c0495c" />
                              ))}
                              {entry.rows.length === 0 && (
                                <TableRow className="hover:bg-transparent" data-testid="TableRow__convrate-empty-period">
                                  <TableCell colSpan={6} className="whitespace-normal text-muted-foreground" data-testid={`convrate-currency-empty-${entry.isoCode}`}>
                                    {ui('convRateNoRatesInPeriod')}
                                  </TableCell>
                                </TableRow>
                              )}
                            </TableBody>
                          </Table>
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
