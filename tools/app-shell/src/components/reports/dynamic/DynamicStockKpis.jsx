import { useUI } from '@/i18n';
import { formatCurrency, formatGroupedNumber } from '@/lib/formatCurrency.js';
import { cn } from '@/lib/utils';

const UNITS = { minimumFractionDigits: 0, maximumFractionDigits: 2 };
// The stock value is a headline figure: whole currency units, in the currency of the stock (the client's).
const moneyOf = (currency) => (v) => (v == null ? '—' : formatCurrency(currency ?? null, v, { minimumFractionDigits: 0, maximumFractionDigits: 0 }));
const units = (v) => (v == null ? '—' : formatGroupedNumber(v, UNITS));

/** The change of a figure against the compared date; a decrease is red, an increase is neutral. */
function Delta({ amount, text, id }) {
  if (amount == null) return null;
  return (
    <span
      className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium tabular-nums', Number(amount) < 0 ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground')}
      data-testid={`DynamicStockKpis__${id}Delta`}
    >
      {Number(amount) > 0 ? '+' : ''}{text(amount)}
    </span>
  );
}

function Card({ id, label, value, children }) {
  return (
    <div className="min-w-0 rounded-xl border border-border/60 bg-card p-4 flex flex-col gap-1" data-testid={`DynamicStockKpis__${id}`}>
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className="text-xl sm:text-2xl font-semibold tabular-nums whitespace-nowrap" data-testid={`DynamicStockKpis__${id}Value`}>{value}</span>
      {children}
    </div>
  );
}

/** "vs <compared>" and the difference, under a figure, when the report compares two dates. */
function Compared({ id, current, previous, text, comparedLabel }) {
  const ui = useUI();
  if (previous == null && current == null) return null;
  const diff = current != null && previous != null ? Math.round((current - previous) * 1e6) / 1e6 : null;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 text-xs text-muted-foreground">
      <Delta amount={diff} text={text} id={id} data-testid="Delta__cf5f57" />
      <span className="tabular-nums whitespace-nowrap" data-testid={`DynamicStockKpis__${id}Ref`}>{ui('dynamicReportKpiVs', { value: text(previous) })} · {comparedLabel}</span>
    </span>
  );
}

/**
 * ETP-6417 — the summary strip above the Stock report's table: stock value, units, products with stock (of N) and products
 * without stock. With a comparison the first three show the compared figure and the difference. "Productos con stock" is "of N"
 * with N = every product of the scope, and "Productos sin stock" is always counted (the answer carries the zero-stock products
 * the table leaves out): while the table leaves them out, a link under the count turns "Incluir productos sin stock" on.
 */
export default function DynamicStockKpis({ kpis, compare, comparedLabel, includeZero, onShowZero }) {
  const ui = useUI();
  const money = moneyOf(kpis.currency);
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mb-5" data-testid="DynamicStockKpis">
      <Card
        id="stockValue"
        label={ui('stockReportKpiValue')}
        value={money(kpis.stockValue)}
        data-testid="Card__cf5f57">
        {compare && <Compared
          id="stockValue"
          current={kpis.stockValue}
          previous={kpis.stockValueRef}
          text={money}
          comparedLabel={comparedLabel}
          data-testid="Compared__stockValue" />}
      </Card>
      <Card
        id="units"
        label={ui('stockReportKpiUnits')}
        value={units(kpis.units)}
        data-testid="Card__cf5f57">
        {compare && <Compared
          id="units"
          current={kpis.units}
          previous={kpis.unitsRef}
          text={units}
          comparedLabel={comparedLabel}
          data-testid="Compared__units" />}
      </Card>
      <Card
        id="withStock"
        label={ui('stockReportKpiWithStock')}
        value={units(kpis.productsWithStock)}
        data-testid="Card__cf5f57">
        {/* N = every product of the scope with movements, the ones the table leaves out included. */}
        <span className="text-xs text-muted-foreground tabular-nums" data-testid="DynamicStockKpis__withStockOf">{ui('stockReportKpiOf', { count: kpis.productCount })}</span>
        {compare && <Compared
          id="withStock"
          current={kpis.productsWithStock}
          previous={kpis.productsWithStockRef}
          text={units}
          comparedLabel={comparedLabel}
          data-testid="Compared__withStock" />}
      </Card>
      <Card
        id="withoutStock"
        label={ui('stockReportKpiWithoutStock')}
        value={units(kpis.productsWithoutStock)}
        data-testid="Card__cf5f57">
        {!includeZero && Number(kpis.productsWithoutStock) > 0 && (
          <button type="button" className="self-start text-xs text-primary underline decoration-primary/30 underline-offset-4 hover:decoration-primary" onClick={onShowZero} data-testid="DynamicStockKpis__showZero">
            {ui('stockReportKpiShowWithoutStock')}
          </button>
        )}
      </Card>
    </div>
  );
}
