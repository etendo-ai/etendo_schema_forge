import { ArrowDownIcon, ArrowUpIcon, CaretRightIcon } from '@phosphor-icons/react';
import { useUI } from '@/i18n';
import { formatCurrency, formatGroupedNumber, getCurrencySymbol } from '@/lib/formatCurrency.js';
import { cn } from '@/lib/utils';
import StickyHScroll from './StickyHScroll.jsx';
import { stockRowLabel, stockRowName } from './stockReport.js';

// Units can be fractional (kg, m, hours): two decimals, the same the drill-down's check compares with.
const UNITS = { minimumFractionDigits: 0, maximumFractionDigits: 2 };
const units = (v) => (v == null ? '' : formatGroupedNumber(v, UNITS));
const signedUnits = (v) => `${Number(v) > 0 ? '+' : ''}${formatGroupedNumber(v, UNITS)}`;
const money = (v) => (v == null ? '—' : formatCurrency(null, v));
const signedMoney = (v) => `${Number(v) > 0 ? '+' : ''}${formatCurrency(null, v)}`;
const percentOf = (v) => `${formatGroupedNumber(Math.abs(v), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
// Below this a change is no change (the same tolerance as core's report-groups.js).
const EPSILON = 0.005;
const isZero = (v) => v == null || Math.abs(Number(v)) < EPSILON;

const NUM = 'px-3 py-1.5 text-right tabular-nums whitespace-nowrap';
// Concepto stays in view while the figures scroll, but only from `sm` up: on a phone a 16rem pinned column would cover the whole
// viewport (the figures never visible, the units drill unreachable), so there it scrolls with the table and is narrower.
const STICKY = 'sm:sticky sm:left-0 sm:z-10';
// The compared date is the reference, not the figure being read: a quieter column.
const REF = 'bg-muted/30 text-muted-foreground';
const TH = 'px-3 py-2 font-medium uppercase tracking-wide';
// A decrease is red, an increase is plain ink (it is not "good news": more stock is not better), no change is muted.
function variationClass(v) {
  if (isZero(v)) return 'text-muted-foreground';
  return Number(v) < 0 ? 'text-destructive' : 'text-foreground';
}

/** The change as a figure: signed, "—" when there is none (no cost, no change). */
const variationText = (variation, signed) => (isZero(variation) ? '—' : signed(variation));

/** The change as a %: an arrow and the size ("0,0 %" with no arrow when nothing changed); "nuevo" when there was nothing to compare with. */
function variationPctText(variation, pct, current, newLabel) {
  if (pct == null) return !isZero(current) ? newLabel : '—';
  // No arrow for a change that shows as 0,0 % (the prototype's rule), whatever the amount did.
  if (isZero(variation) || Math.round(Math.abs(Number(pct)) * 10) === 0) return percentOf(0);
  return `${Number(variation) > 0 ? '▲' : '▼'} ${percentOf(pct)}`;
}

/** A figure that opens the drill-down when the row is a single product and `onOpen` is given. */
function FigureCell({ text, className, onOpen, testId }) {
  return (
    <td className={cn(NUM, className)}>
      {onOpen ? (
        <button type="button" className="text-primary underline decoration-primary/30 underline-offset-4 hover:decoration-primary" onClick={onOpen} data-testid={testId}>
          {text}
        </button>
      ) : text}
    </td>
  );
}

/**
 * The cells of one measure (`units` or `value`) of a row: the figure and, when comparing, the compared one, the change and,
 * for value or when units is the only measure shown (`showPct`), its %.
 */
function MeasureCells({ row, measure, compare, onOpen, showPct }) {
  const ui = useUI();
  const isUnits = measure === 'units';
  const current = isUnits ? row.qty : row.value;
  const ref = isUnits ? row.qty_ref : row.value_ref;
  const variation = isUnits ? row.qtyVariation : row.valueVariation;
  const variationPct = isUnits ? row.qtyVariationPct : row.valueVariationPct;
  const show = isUnits ? units : money;
  const showVariation = isUnits ? signedUnits : signedMoney;
  return (
    <>
      <FigureCell
        text={show(current)}
        onOpen={onOpen}
        testId={`DynamicStockTable__${measure}Drill`}
        data-testid="FigureCell__479680" />
      {compare && (
        <>
          <td className={cn(NUM, REF)} data-testid={`DynamicStockTable__${measure}Ref`}>{show(ref)}</td>
          <td className={cn(NUM, variationClass(variation))} data-testid={`DynamicStockTable__${measure}Variation`}>{variationText(variation, showVariation)}</td>
          {showPct && <td className={cn(NUM, variationClass(variation))} data-testid={`DynamicStockTable__${measure}VariationPct`}>{variationPctText(variation, variationPct, current, ui('stockReportNew'))}</td>}
        </>
      )}
    </>
  );
}

// "Agotado" (there was stock at the compared date) is a warning; "Sin stock" just states it.
function SoldOutBadge({ label }) {
  return <span className="ml-2 rounded-full bg-status-warning px-2 py-0.5 text-[10px] font-semibold text-status-warning-foreground" data-testid="DynamicStockTable__soldOut">{label}</span>;
}

function NoStockBadge({ label }) {
  return <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground" data-testid="DynamicStockTable__noStock">{label}</span>;
}

/** Chevron of a group row; items (and groups with nothing under them) keep the space so the names line up. */
function GroupToggle({ row, name, open, onToggle }) {
  const ui = useUI();
  if (!row.hasChildren) return <span className="w-5 h-5 shrink-0" />;
  return (
    <button
      type="button"
      className="w-5 h-5 shrink-0 flex items-center justify-center rounded hover:bg-muted"
      aria-expanded={open}
      aria-label={ui(open ? 'dynamicReportCollapseRow' : 'dynamicReportExpandRow', { name })}
      onClick={() => onToggle(row.node_id)}
      data-testid="DynamicStockTable__toggle"
    >
      <CaretRightIcon className={cn('w-3.5 h-3.5 transition-transform', open && 'rotate-90')} data-testid="ChevronRight__stock" />
    </button>
  );
}

/** A header the table sorts by: a button inside the th, `aria-sort` on the th. */
function SortableTh({ field, sort, onSort, children, className, colSpan, rowSpan }) {
  const active = sort.sortBy === field;
  const descending = sort.sortDir === 'desc';
  const Arrow = descending ? ArrowDownIcon : ArrowUpIcon;
  let ariaSort = 'none';
  if (active) ariaSort = descending ? 'descending' : 'ascending';
  return (
    <th
      scope="col"
      colSpan={colSpan}
      rowSpan={rowSpan}
      aria-sort={ariaSort}
      className={className}
    >
      <button type="button" className="inline-flex items-center gap-1 uppercase tracking-wide font-medium hover:text-foreground" onClick={() => onSort(field)} data-testid={`DynamicStockTable__sort-${field}`}>
        {children}
        {active && <Arrow className="w-3 h-3" aria-hidden="true" data-testid="SortArrow__stock" />}
      </button>
    </th>
  );
}

function HeaderRows({ showUnits, showValue, showCost, unitsPct, compare, dates, sort, onSort, symbol, ui }) {
  // Units: the figure, the compared one and the change (and its % when units is the only measure); value always has its %.
  let unitsSpan = 1;
  if (compare) unitsSpan = unitsPct ? 4 : 3;
  const valueSpan = compare ? 4 : 1;
  const group = 'text-center border-l border-border/60 whitespace-nowrap';
  const right = 'text-right whitespace-nowrap';
  return (
    <thead>
      <tr className="text-xs text-muted-foreground bg-muted border-b border-border/60">
        <SortableTh
          field="name"
          sort={sort}
          onSort={onSort}
          rowSpan={compare ? 2 : 1}
          className={cn(TH, STICKY, 'bg-muted text-left align-bottom rounded-tl-lg min-w-[10rem] sm:min-w-[16rem]')}
          data-testid="SortableTh__479680">{ui('dynamicReportConcept')}</SortableTh>
        {showUnits && <SortableTh
          field="qty"
          sort={sort}
          onSort={onSort}
          colSpan={unitsSpan}
          className={cn(TH, compare ? group : right)}
          data-testid="SortableTh__479680">{ui('stockReportUnits')}</SortableTh>}
        {showCost && <th scope="col" rowSpan={compare ? 2 : 1} className={cn(TH, right, 'align-bottom')} data-testid="DynamicStockTable__avgCostHead">{ui('stockReportAvgCost')}</th>}
        {showValue && <SortableTh
          field="value"
          sort={sort}
          onSort={onSort}
          colSpan={valueSpan}
          className={cn(TH, compare ? group : right)}
          data-testid="SortableTh__479680">{symbol ? ui('stockReportValueCurrency', { symbol }) : ui('stockReportValue')}</SortableTh>}
      </tr>
      {compare && (
        <tr className="text-xs text-muted-foreground bg-muted/40 border-b border-border">
          {[showUnits && 'units', showValue && 'value'].filter(Boolean).flatMap((m) => [
            ['cur', dates.current], ['ref', dates.compared],
            ['var', m === 'value' && symbol ? ui('stockReportVariationValue', { symbol }) : ui('stockReportVariation')],
            (m === 'value' || unitsPct) && ['pct', ui('stockReportVariationPct')],
          ].filter(Boolean).map(([k, text], i) => (
            <th key={`${m}-${k}`} scope="col" className={cn(TH, 'text-right whitespace-nowrap normal-case', i === 0 && 'border-l border-border/60')} data-testid={`DynamicStockTable__${m}-${k}`}>{text}</th>
          )))}
        </tr>
      )}
    </thead>
  );
}

/**
 * ETP-6417 — the Stock report's grouped table: a row per visible node (`rows` come from `visibleRows`, each with `depth`
 * and `hasChildren`), the units / average cost / value columns the chosen `measure` shows, and with a comparison the
 * compared date, its change and its % for each of units and value. Headers Concepto / Unidades / Valor sort. A figure of a
 * single product (an item, or a product group) opens its movements (`onDrill(row, 'units' | 'value')`).
 */
export default function DynamicStockTable({ rows, expanded, onToggle, measure, compare, dates, sort, onSort, totals, drillable, onDrill, currency = null }) {
  const ui = useUI();
  // "Valor (€)": the symbol of the report's currency, none when the answer names no currency.
  const symbol = currency ? getCurrencySymbol(currency) : '';
  const showUnits = measure !== 'value';
  const showValue = measure !== 'units';
  // The average cost is a figure of the day: with a comparison it would need a second column, so it is left out.
  const showCost = measure === 'both' && !compare;
  const unitsPct = measure === 'units';
  // The drill opens from the units column, or from the value when only the value is shown.
  const drillOn = showUnits ? 'units' : 'value';
  return (
    <>
    <StickyHScroll data-testid="StickyHScroll__stock">
      <table className="w-full border-collapse text-sm" data-testid="DynamicStockTable">
        <HeaderRows
          showUnits={showUnits}
          showValue={showValue}
          showCost={showCost}
          unitsPct={unitsPct}
          symbol={symbol}
          compare={compare}
          dates={dates}
          sort={sort}
          onSort={onSort}
          ui={ui}
          data-testid="HeaderRows__stock" />
        <tbody>
          {rows.map((row) => {
            const isGroup = row.type === 'group';
            const open = expanded.has(row.node_id);
            const name = stockRowName(row);
            const label = stockRowLabel(row);
            const noStock = row.type === 'item' && !isGroup && Number(row.qty) === 0;
            const opener = (which) => (drillable(row) && which === drillOn ? () => onDrill(row, which) : null);
            return (
              <tr
                key={row.node_id}
                className={cn(
                  'group border-b border-border/40 transition-colors hover:bg-primary/[0.03]',
                  isGroup && 'font-semibold bg-muted/20',
                  noStock && 'text-muted-foreground',
                  row.depth === 0 && isGroup && 'shadow-[inset_2px_0_0_hsl(var(--primary)/0.35)]',
                )}
                data-testid="DynamicStockTable__row"
                data-node-id={row.node_id}
                data-row-type={row.type}
              >
                <td className={cn('px-3 py-1.5', STICKY, isGroup ? 'bg-muted' : 'bg-card group-hover:bg-muted')}>
                  <div className="flex items-center gap-1 max-sm:flex-wrap" style={{ paddingLeft: `${row.depth * 16}px` }}>
                    <GroupToggle
                      row={row}
                      name={name}
                      open={open}
                      onToggle={onToggle}
                      data-testid="GroupToggle__stock" />
                    {label.sku && <span className="mr-1 text-xs font-normal text-muted-foreground tabular-nums whitespace-nowrap" data-testid="DynamicStockTable__sku">{label.sku}</span>}
                    <span data-testid="DynamicStockTable__name">{label.name}</span>
                    {isGroup && <span className="ml-1 text-xs font-normal text-muted-foreground tabular-nums" data-testid="DynamicStockTable__count">({row.childCount})</span>}
                    {row.soldOut && <SoldOutBadge label={ui('stockReportSoldOut')} data-testid="SoldOutBadge__stock" />}
                    {noStock && !row.soldOut && <NoStockBadge label={ui('stockReportNoStock')} data-testid="NoStockBadge__stock" />}
                  </div>
                </td>
                {showUnits && <MeasureCells
                  row={row}
                  measure="units"
                  compare={compare}
                  onOpen={opener('units')}
                  showPct={unitsPct}
                  data-testid="MeasureCells__stock" />}
                {showCost && <td className={NUM} data-testid="DynamicStockTable__avgCost">{isGroup || noStock ? '' : money(row.unit_cost)}</td>}
                {showValue && <MeasureCells
                  row={row}
                  measure="value"
                  compare={compare}
                  onOpen={opener('value')}
                  showPct
                  data-testid="MeasureCells__stock" />}
              </tr>
            );
          })}
        </tbody>
        {totals && (
          <tfoot>
            <tr className="font-semibold border-t-2 border-border bg-muted/40" data-testid="DynamicStockTable__totals">
              <td className={cn('px-3 py-2', STICKY, 'bg-muted')}>{ui('dynamicReportTotalRow')}</td>
              {showUnits && <MeasureCells
                row={totals}
                measure="units"
                compare={compare}
                onOpen={null}
                showPct={unitsPct}
                data-testid="MeasureCells__stock" />}
              {showCost && <td className={NUM} />}
              {showValue && <MeasureCells
                row={totals}
                measure="value"
                compare={compare}
                onOpen={null}
                showPct
                data-testid="MeasureCells__stock" />}
            </tr>
          </tfoot>
        )}
      </table>
    </StickyHScroll>
    <p className="mt-3 text-xs text-muted-foreground" data-testid="DynamicStockTable__footnote">
      {ui('stockReportFootnote', { comparison: compare ? ui('stockReportFootnoteCompared') : '' })}
    </p>
    </>
  );
}
