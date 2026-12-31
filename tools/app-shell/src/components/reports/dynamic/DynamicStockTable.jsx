import { ArrowDownIcon, ArrowUpIcon, CaretRightIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Tag } from '@/components/ui/tag';
import { useUI } from '@/i18n';
import { formatCurrency, formatGroupedNumber, getCurrencySymbol } from '@/lib/formatCurrency.js';
import { cn } from '@/lib/utils';
import StickyHScroll from './StickyHScroll.jsx';
import { REPORT_TABLE } from './reportChrome.jsx';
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
// How the code, name and tags of a row flow after the chevron. `line` (comparing, where the table scrolls anyway): side by side, so
// Concepto is as wide as all of them together. `wrap` (no comparison): from `sm` up they read as one paragraph, so Concepto is as
// narrow as its longest unbreakable piece, the table fits next to the open panel and the pinned column never covers a figure
// (ETP-6942); a tag that wraps starts where the name does. On a phone both are the same wrapping flex row (`contents`).
const CONCEPT_LAYOUT = {
  line: { head: 'sm:min-w-[16rem]', row: '', text: 'contents', sku: 'whitespace-nowrap', name: '', count: 'ml-1', tag: 'ml-2' },
  wrap: {
    head: 'sm:min-w-[12rem]',
    row: 'sm:items-start',
    text: 'max-sm:contents min-w-0 flex-1 sm:leading-6',
    // A code moves to the next line whole; it only breaks when it is wider than the column.
    sku: 'max-sm:whitespace-nowrap sm:inline-block sm:max-w-full sm:[overflow-wrap:anywhere]',
    name: 'sm:mr-1 sm:[overflow-wrap:anywhere]',
    count: 'max-sm:ml-1 sm:mr-1',
    tag: 'max-sm:ml-2 align-top',
  },
};
const conceptLayout = (compare) => (compare ? CONCEPT_LAYOUT.line : CONCEPT_LAYOUT.wrap);
// The compared date is the reference, not the figure being read: a quieter column.
const REF = 'bg-muted/30 text-muted-foreground';
const TH = REPORT_TABLE.cell;
// A decrease is red, an increase is plain ink (it is not "good news": more stock is not better), no change is muted.
function variationClass(v) {
  if (isZero(v)) return 'text-muted-foreground';
  return Number(v) < 0 ? 'text-destructive' : 'text-foreground';
}

/** The change as a figure: signed, "—" when there is none (no cost, no change). */
const variationText = (variation, signed) => (isZero(variation) ? '—' : signed(variation));

/**
 * The change as a %: an arrow and the size; "—" when there is no change (the same as the Var. column: a "0,0 %" next to a "—"
 * contradicts it); "nuevo" when there was nothing to compare with.
 */
function variationPctText(variation, pct, current, newLabel) {
  if (isZero(variation)) return '—';
  if (pct == null) return !isZero(current) ? newLabel : '—';
  // No arrow for a (non-zero) change that rounds to 0,0 % (the prototype's rule), whatever the amount did.
  if (Math.round(Math.abs(Number(pct)) * 10) === 0) return percentOf(0);
  return `${Number(variation) > 0 ? '▲' : '▼'} ${percentOf(pct)}`;
}

/** A figure that opens the drill-down when the row is a single product and `onOpen` is given. */
function FigureCell({ text, className, onOpen, testId }) {
  return (
    <td className={cn(NUM, className)}>
      {onOpen ? (
        <Button type="button" variant="link" className={REPORT_TABLE.link} onClick={onOpen} data-testid={testId}>
          {text}
        </Button>
      ) : text}
    </td>
  );
}

/** A group (or the total) whose items mix units of measure has `uom` null: its quantity is a sum of kg and units, shown as "—". */
const hasMixedUom = (row) => row.uom === null;

/** The "—" standing in for a quantity that cannot be read, with the reason on hover. */
function MixedDash(props) {
  const ui = useUI();
  return <td className={cn(NUM, 'text-muted-foreground')} title={ui('stockReportMixedUom')} data-testid={props['data-testid']}>—</td>;
}

/** The unit of measure of a row, right after its quantity: the item's, the one a group's items all share, none when they mix. */
function UomCell({ row }) {
  return <td className="px-3 py-1.5 text-left whitespace-nowrap text-muted-foreground font-normal" data-testid="DynamicStockTable__uom">{row.uom || ''}</td>;
}

/**
 * The cells of one measure (`units` or `value`) of a row: the figure and, when comparing, the compared one, the change and,
 * for value or when units is the only measure shown (`showPct`), its %. The quantity of a row that mixes units of measure
 * is "—" in every one of them (the value, in money, always has its figure).
 */
function MeasureCells({ row, measure, compare, onOpen, showPct }) {
  const ui = useUI();
  const isUnits = measure === 'units';
  if (isUnits && hasMixedUom(row)) {
    return (
      <>
        <MixedDash data-testid="DynamicStockTable__unitsMixed" />
        {compare && (
          <>
            <MixedDash data-testid="DynamicStockTable__unitsRef" />
            <MixedDash data-testid="DynamicStockTable__unitsVariation" />
            {showPct && <MixedDash data-testid="DynamicStockTable__unitsVariationPct" />}
          </>
        )}
      </>
    );
  }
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

/** The unit cost of a row at the stock date and, when comparing, at the compared date; a group (and the total) has none. */
function CostCells({ row, compare, isGroup }) {
  return (
    <>
      <td className={NUM} data-testid="DynamicStockTable__avgCost">{isGroup ? '' : money(row.unit_cost)}</td>
      {compare && <td className={cn(NUM, REF)} data-testid="DynamicStockTable__avgCostRef">{isGroup ? '' : money(row.unit_cost_ref)}</td>}
    </>
  );
}

// "Agotado" (there was stock at the compared date) is a warning; "Sin stock" just states it.
function SoldOutBadge({ label, className }) {
  return <Tag variant="yellow" className={className} label={label} data-testid="DynamicStockTable__soldOut" />;
}

function NoStockBadge({ label, className }) {
  return <Tag variant="neutral" className={className} label={label} data-testid="DynamicStockTable__noStock" />;
}

/** Chevron of a group row; items (and groups with nothing under them) keep the space so the names line up. */
function NoHistoryBadge({ label, className }) {
  return <Tag variant="neutral" className={className} label={label} data-testid="DynamicStockTable__noHistory" />;
}

function GroupToggle({ row, name, open, onToggle }) {
  const ui = useUI();
  if (!row.hasChildren) return <span className="w-6 h-6 shrink-0" />;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={REPORT_TABLE.toggle}
      aria-expanded={open}
      aria-label={ui(open ? 'dynamicReportCollapseRow' : 'dynamicReportExpandRow', { name })}
      onClick={() => onToggle(row.node_id)}
      data-testid="DynamicStockTable__toggle"
    >
      <CaretRightIcon className={cn('w-3.5 h-3.5 transition-transform', open && 'rotate-90')} data-testid="ChevronRight__stock" />
    </Button>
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
      <button type="button" className="inline-flex items-center gap-1 rounded-sm hover:underline focus-visible:outline focus-visible:outline-2" onClick={() => onSort(field)} data-testid={`DynamicStockTable__sort-${field}`}>
        {children}
        {active && <Arrow className="w-3 h-3" aria-hidden="true" data-testid="SortArrow__stock" />}
      </button>
    </th>
  );
}

function HeaderRows({ showUnits, showValue, showCost, showWarehouse, unitsPct, compare, dates, sort, onSort, symbol, ui }) {
  // Units: the figure, the compared one and the change (and its % when units is the only measure); value always has its %.
  let unitsSpan = 1;
  if (compare) unitsSpan = unitsPct ? 4 : 3;
  const valueSpan = compare ? 4 : 1;
  const group = 'text-center border-l border-border-subtle whitespace-nowrap';
  const right = 'text-right whitespace-nowrap';
  return (
    <thead>
      <tr className="text-xs font-semibold text-text-primary bg-muted border-b border-border-subtle">
        <SortableTh
          field="name"
          sort={sort}
          onSort={onSort}
          rowSpan={compare ? 2 : 1}
          className={cn(TH, STICKY, 'bg-muted text-left align-bottom rounded-tl-lg min-w-[10rem]', conceptLayout(compare).head)}
          data-testid="SortableTh__479680">{ui('dynamicReportConcept')}</SortableTh>
        {showWarehouse && <th scope="col" rowSpan={compare ? 2 : 1} className={cn(TH, 'text-left whitespace-nowrap align-bottom')} data-testid="DynamicStockTable__warehouseHead">{ui('stockReportWarehouse')}</th>}
        {showUnits && <SortableTh
          field="qty"
          sort={sort}
          onSort={onSort}
          colSpan={unitsSpan}
          className={cn(TH, compare ? group : right)}
          data-testid="SortableTh__479680">{ui('stockReportQuantity')}</SortableTh>}
        {showUnits && <th scope="col" rowSpan={compare ? 2 : 1} className={cn(TH, 'text-left whitespace-nowrap align-bottom')} data-testid="DynamicStockTable__uomHead">{ui('stockReportUom')}</th>}
        {showCost && (compare
          ? <th scope="col" colSpan={2} className={cn(TH, group)} data-testid="DynamicStockTable__avgCostHead">{ui('stockReportCost')}</th>
          : <th scope="col" className={cn(TH, right, 'align-bottom')} data-testid="DynamicStockTable__avgCostHead">{ui('stockReportCost')}</th>)}
        {showValue && <SortableTh
          field="value"
          sort={sort}
          onSort={onSort}
          colSpan={valueSpan}
          className={cn(TH, compare ? group : right)}
          data-testid="SortableTh__479680">{symbol ? ui('stockReportValueCurrency', { symbol }) : ui('stockReportValue')}</SortableTh>}
      </tr>
      {compare && (
        <tr className="text-xs font-semibold text-text-primary bg-muted/40 border-b border-border">
          {[showUnits && 'units', showCost && 'cost', showValue && 'value'].filter(Boolean).flatMap((m) => [
            ['cur', dates.current], ['ref', dates.compared],
            // The cost is a figure of each date: no change columns for it.
            m !== 'cost' && ['var', m === 'value' && symbol ? ui('stockReportVariationValue', { symbol }) : ui('stockReportVariation')],
            (m === 'value' || (m === 'units' && unitsPct)) && ['pct', ui('stockReportVariationPct')],
          ].filter(Boolean).map(([k, text], i) => (
            <th key={`${m}-${k}`} scope="col" className={cn(TH, 'text-right whitespace-nowrap', i === 0 && 'border-l border-border-subtle')} data-testid={`DynamicStockTable__${m}-${k}`}>{text}</th>
          )))}
        </tr>
      )}
    </thead>
  );
}

/**
 * ETP-6417 — the Stock report's grouped table: a row per visible node (`rows` come from `visibleRows`, each with `depth`
 * and `hasChildren`), the quantity + unit / average cost / value columns the chosen `measure` shows, and with a comparison the
 * compared date, its change and its % for each of quantity and value, the quantity followed by its unit of measure (a group
 * whose items mix units shows "—" for the quantity). Headers Concepto / Cantidad / Valor sort. A figure of a
 * single product (an item, or a product group) opens its movements (`onDrill(row, 'units' | 'value')`).
 */
export default function DynamicStockTable({ rows, expanded, onToggle, measure, compare, dates, sort, onSort, totals, drillable, onDrill, currency = null, groupBy = null, thenBy = null }) {
  const ui = useUI();
  // ETP-6711: every row of a grouping with no warehouse level carries its warehouse in a column of its own (with a warehouse level it is a group row).
  const showWarehouse = ![groupBy, thenBy].includes('warehouse');
  // "Valor (€)": the symbol of the report's currency, none when the answer names no currency.
  const symbol = currency ? getCurrencySymbol(currency) : '';
  const showUnits = measure !== 'value';
  const showValue = measure !== 'units';
  // The cost is a figure of each date: with a comparison the cost at the stock date and at the compared date show side by side.
  const showCost = measure === 'both';
  const unitsPct = measure === 'units';
  const concept = conceptLayout(compare);
  // A long warehouse name wraps to keep the table within its box, except where the table scrolls anyway (comparing, or a phone).
  const warehouseCell = cn('px-3 py-1.5 text-left font-normal', compare ? 'whitespace-nowrap' : 'max-sm:whitespace-nowrap');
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
          showWarehouse={showWarehouse}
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
            const noHistory = row.noHistory === true;
            // A product that never moved is tagged for that, not for "no stock" (ETP-6711); a product group of only such products too.
            const noHistoryTag = noHistory && (row.type === 'item' || row.groupType === 'product');
            const noStock = row.type === 'item' && !isGroup && Number(row.qty) === 0 && !noHistory;
            const opener = (which) => (drillable(row) && which === drillOn ? () => onDrill(row, which) : null);
            return (
              <tr
                key={row.node_id}
                className={cn(
                  'group transition-colors', REPORT_TABLE.row,
                  isGroup && 'font-semibold bg-muted/20',
                  (noStock || noHistory) && 'text-muted-foreground',
                  row.depth === 0 && isGroup && 'shadow-[inset_2px_0_0_hsl(var(--primary)/0.35)]',
                )}
                data-testid="DynamicStockTable__row"
                data-node-id={row.node_id}
                data-row-type={row.type}
              >
                <td className={cn('px-3 py-1.5', STICKY, isGroup ? 'bg-muted' : 'bg-card group-hover:bg-muted')}>
                  <div className={cn('flex items-center gap-1 max-sm:flex-wrap', concept.row)} style={{ paddingLeft: `${row.depth * 16}px` }}>
                    <GroupToggle
                      row={row}
                      name={name}
                      open={open}
                      onToggle={onToggle}
                      data-testid="GroupToggle__stock" />
                    <div className={concept.text}>
                      {label.sku && <span className={cn('mr-1 text-xs font-normal text-muted-foreground tabular-nums', concept.sku)} data-testid="DynamicStockTable__sku">{label.sku}</span>}
                      {' '}
                      {/* The name is always bold and in full ink, with or without stock: only the code, the tags and the figures are muted (ETP-6711). */}
                      <span className={cn('font-semibold text-foreground', concept.name)} data-testid="DynamicStockTable__name">{label.name}</span>
                      {' '}
                      {isGroup && <span className={cn('text-xs font-normal text-muted-foreground tabular-nums', concept.count)} data-testid="DynamicStockTable__count">({row.childCount})</span>}
                      {' '}
                      {row.soldOut && <SoldOutBadge className={concept.tag} label={ui('stockReportSoldOut')} data-testid="SoldOutBadge__stock" />}
                      {noStock && !row.soldOut && <NoStockBadge className={concept.tag} label={ui('stockReportNoStock')} data-testid="NoStockBadge__stock" />}
                      {noHistoryTag && <NoHistoryBadge className={concept.tag} label={ui('stockReportNoHistory')} data-testid="NoHistoryBadge__stock" />}
                    </div>
                  </div>
                  {isGroup && noHistory && row.note && (
                    <div className="text-xs font-normal text-muted-foreground" style={{ paddingLeft: `${row.depth * 16 + 28}px` }} data-testid="DynamicStockTable__note">{row.note}</div>
                  )}
                </td>
                {showWarehouse && <td className={warehouseCell} data-testid="DynamicStockTable__warehouse">{isGroup ? '' : (row.warehouse_name || '—')}</td>}
                {showUnits && <MeasureCells
                  row={row}
                  measure="units"
                  compare={compare}
                  onOpen={opener('units')}
                  showPct={unitsPct}
                  data-testid="MeasureCells__stock" />}
                {showUnits && <UomCell row={row} data-testid="UomCell__stock" />}
                {showCost && <CostCells row={row} compare={compare} isGroup={isGroup} data-testid="CostCells__479680" />}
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
              {showWarehouse && <td />}
              {showUnits && <MeasureCells
                row={totals}
                measure="units"
                compare={compare}
                onOpen={null}
                showPct={unitsPct}
                data-testid="MeasureCells__stock" />}
              {showUnits && <UomCell row={totals} data-testid="UomCell__stock" />}
              {showCost && <CostCells row={totals} compare={compare} isGroup data-testid="CostCells__479680" />}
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
