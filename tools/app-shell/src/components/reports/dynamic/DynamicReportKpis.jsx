import { ArrowDownRightIcon, ArrowUpRightIcon } from '@phosphor-icons/react';
import { Tag } from '@/components/ui/tag';
import { useUI } from '@/i18n';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { kpiCards } from './reportVisuals.js';
import ReportKpiCard from './ReportKpiCard.jsx';

const fmt = (v) => formatCurrency(null, v);
const PILL_VARIANT = { improves: 'green', worsens: 'red' };

/** ▲/▼ pill with the change of a figure, green when it is good news, red when it is not. */
export function TrendPill({ trend, up, children, testId }) {
  const Arrow = up ? ArrowUpRightIcon : ArrowDownRightIcon;
  return (
    <Tag variant={PILL_VARIANT[trend] || 'neutral'} data-testid={testId}>
      <span className="inline-flex items-center gap-0.5 tabular-nums">
        <Arrow className="w-3 h-3" aria-hidden="true" data-testid="Arrow__5cc5db" />
        {children}
      </span>
    </Tag>
  );
}

function kpiText(v, percent) {
  if (v == null) return '—';
  return percent ? `${fmt(v)} %` : fmt(v);
}

function Kpi({ card: { id, value, refValue, percent, delta, trend, up, tone }, label, hint, compare }) {
  const ui = useUI();
  const text = (v) => kpiText(v, percent);
  return (
    <ReportKpiCard
      testId={`DynamicReportKpis__${id}`}
      label={label}
      hint={hint}
      value={text(value)}
      tone={tone}
      data-testid="ReportKpiCard__5cc5db">
      {compare && (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 text-xs text-muted-foreground">
          {delta && <TrendPill
            trend={trend}
            up={up}
            testId={`DynamicReportKpis__${id}Trend`}
            data-testid="TrendPill__5cc5db">{`${fmt(delta.amount)} ${delta.unit}`}</TrendPill>}
          {/* ETP-6722 obs 5: against 0 there is no percentage; the figure is new. */}
          {!delta && !percent && !refValue && Number(value) !== 0 && <TrendPill
            trend={trend}
            up={up}
            testId={`DynamicReportKpis__${id}Trend`}
            data-testid="TrendPill__5cc5db">{ui('dynamicReportVariationNew')}</TrendPill>}
          <span className="tabular-nums whitespace-nowrap">{ui('dynamicReportKpiVs', { value: text(refValue) })}</span>
        </span>
      )}
    </ReportKpiCard>
  );
}

/**
 * ETP-6080 — the four headline figures of a result report above its tree: income, expenses, result
 * and margin, each with its change against the compared period when comparing.
 */
export default function DynamicReportKpis({ kpis, compare }) {
  const ui = useUI();
  const cards = kpiCards(kpis, compare);
  const [income, expenses, result, margin] = cards;
  const shared = { compare, 'data-testid': 'Kpi__5cc5db' };
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mb-5" data-testid="DynamicReportKpis">
        <Kpi
          card={income}
          label={ui('dynamicReportKpiIncome')}
          hint={ui('dynamicReportKpiIncomeHint')}
          {...shared}
          data-testid="Kpi__5cc5db" />
        <Kpi
          card={expenses}
          label={ui('dynamicReportKpiExpenses')}
          hint={ui('dynamicReportKpiExpensesHint')}
          {...shared}
          data-testid="Kpi__5cc5db" />
        <Kpi
          card={result}
          label={ui('dynamicReportKpiResult')}
          hint={ui('dynamicReportKpiResultHint')}
          {...shared}
          data-testid="Kpi__5cc5db" />
        <Kpi
          card={margin}
          label={ui('dynamicReportKpiMargin')}
          hint={ui('dynamicReportKpiMarginHint')}
          {...shared}
          data-testid="Kpi__5cc5db" />
    </div>
  );
}
