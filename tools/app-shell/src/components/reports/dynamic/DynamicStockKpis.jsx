import { useUI } from '@/i18n';
import { formatCurrency, formatGroupedNumber } from '@/lib/formatCurrency.js';
import { Button } from '@/components/ui/button';
import { Tag } from '@/components/ui/tag';
import ReportKpiCard from './ReportKpiCard.jsx';

const UNITS = { minimumFractionDigits: 0, maximumFractionDigits: 2 };
// The stock value is a headline figure in the currency of the stock (the client's), with that currency's own decimals (37,50 €, never
// "38 €": a figure rounded to whole units misreads the cents, ETP-6417 QA). The compared value and the delta use the same formatter.
const moneyOf = (currency) => (v) => (v == null ? '—' : formatCurrency(currency ?? null, v));
const units = (v) => (v == null ? '—' : formatGroupedNumber(v, UNITS));

/**
 * The change of a figure against the compared date; a decrease is red, an increase is neutral. A `neutral` figure (one where
 * neither direction is good or bad, ETP-6417 QA CP-30) is neutral both ways.
 */
function Delta({ amount, text, id, neutral = false }) {
  if (amount == null) return null;
  return (
    <Tag variant={!neutral && Number(amount) < 0 ? 'red' : 'neutral'} className="tabular-nums" data-testid={`DynamicStockKpis__${id}Delta`}>
      {Number(amount) > 0 ? '+' : ''}{text(amount)}
    </Tag>
  );
}

function Card({ id, label, value, children }) {
  return (
    <ReportKpiCard
      testId={`DynamicStockKpis__${id}`}
      label={label}
      value={value}
      data-testid="ReportKpiCard__cf5f57">{children}</ReportKpiCard>
  );
}

/** "vs <compared>" and the difference, under a figure, when the report compares two dates. */
function Compared({ id, current, previous, text, comparedLabel, neutral = false }) {
  const ui = useUI();
  if (previous == null && current == null) return null;
  const diff = current != null && previous != null ? Math.round((current - previous) * 1e6) / 1e6 : null;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 text-xs text-muted-foreground">
      <Delta amount={diff} text={text} id={id} neutral={neutral} data-testid="Delta__cf5f57" />
      <span className="tabular-nums whitespace-nowrap" data-testid={`DynamicStockKpis__${id}Ref`}>{ui('dynamicReportKpiVs', { value: text(previous) })} · {comparedLabel}</span>
    </span>
  );
}

/**
 * ETP-6417 — the summary strip above the Stock report's table: stock value, products with stock (of N) and products
 * without stock. With a comparison all three show the compared figure and the difference. There is deliberately no units
 * card: the stock mixes units of measure (units, kg, m) and their quantities cannot be added up (the table shows each row's
 * quantity with its unit instead). The variation of "Productos sin stock" is always neutral, never red or green (fewer products
 * without stock is an improvement, so a decrease must not read as bad; CP-30). "Productos con stock" is "of N"
 * with N = every active stockable product of the scope plus every product that has movements (ETP-6711; it no longer
 * depends on movements, so N is the same at both dates), and "Productos sin stock" is always counted (the answer carries the
 * zero-stock products the table leaves out): while the table leaves them out, a link under the count turns "Incluir productos
 * sin stock" on. Under it "X sin historial de stock" says how many of them never had a movement (`kpis.productsNoHistory`; it
 * is not dated, so the compared date has the very same count: with a comparison the Ref figure is read when present).
 */
export default function DynamicStockKpis({ kpis, compare, comparedLabel, includeZero, onShowZero }) {
  const ui = useUI();
  const money = moneyOf(kpis.currency);
  // Never moved is not a dated fact: with a comparison the Ref figure (when the answer has one) is the one that matches the card's compared line.
  const noHistoryCount = Number((compare ? kpis.productsNoHistoryRef : null) ?? kpis.productsNoHistory ?? 0);
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5" data-testid="DynamicStockKpis">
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
        id="withStock"
        label={ui('stockReportKpiWithStock')}
        value={units(kpis.productsWithStock)}
        data-testid="Card__cf5f57">
        {/* N = every stockable product of the scope plus the ones with movements, the ones the table leaves out included. */}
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
        {noHistoryCount > 0 && (
          <span className="text-xs text-muted-foreground tabular-nums" data-testid="DynamicStockKpis__noHistory">{ui('stockReportKpiNoHistory', { count: units(noHistoryCount) })}</span>
        )}
        {!includeZero && Number(kpis.productsWithoutStock) > 0 && (
          <Button type="button" variant="link" className="self-start h-auto p-0 text-xs font-normal" onClick={onShowZero} data-testid="DynamicStockKpis__showZero">
            {ui('stockReportKpiShowWithoutStock')}
          </Button>
        )}
        {compare && <Compared
          id="withoutStock"
          current={kpis.productsWithoutStock}
          previous={kpis.productsWithoutStockRef}
          text={units}
          comparedLabel={comparedLabel}
          neutral
          data-testid="Compared__withoutStock" />}
      </Card>
    </div>
  );
}
