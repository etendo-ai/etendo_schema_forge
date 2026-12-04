// @covers tools/app-shell/src/components/reports/dynamic/ReportKpiCard.jsx
// New file: no test covered ReportKpiCard (make find-tests found none); the KPI views only assert it through their ids.
import { render, screen } from '@testing-library/react';
import ReportKpiCard from '../ReportKpiCard.jsx';

describe('ReportKpiCard', () => {
  it('renders the label, the value and the footer under its test ids', () => {
    render(<ReportKpiCard testId="kpi" label="Ingresos" value="1.000,00" tone="positive"><span data-testid="foot">+25 %</span></ReportKpiCard>);
    expect(screen.getByTestId('kpi')).toHaveTextContent('Ingresos');
    expect(screen.getByTestId('kpiValue')).toHaveTextContent('1.000,00');
    expect(screen.getByTestId('foot')).toBeInTheDocument();
  });

  it('adds an info button named by the hint only when there is a hint', () => {
    const { rerender } = render(<ReportKpiCard testId="kpi" label="Margen" value="10 %" hint="Resultado / ingresos" />);
    expect(screen.getByTestId('kpiInfo')).toHaveAttribute('aria-label', 'Resultado / ingresos');
    rerender(<ReportKpiCard testId="kpi" label="Margen" value="10 %" />);
    expect(screen.queryByTestId('kpiInfo')).toBeNull();
  });

  it('paints the leading bar by tone: highlight for positive, destructive for negative, none otherwise', () => {
    const { rerender } = render(<ReportKpiCard testId="kpi" label="L" value="1" tone="positive" />);
    expect(screen.getByTestId('kpi').className).toContain('--accent-highlight');
    rerender(<ReportKpiCard testId="kpi" label="L" value="1" tone="negative" />);
    expect(screen.getByTestId('kpi').className).toContain('--destructive');
    rerender(<ReportKpiCard testId="kpi" label="L" value="1" />);
    expect(screen.getByTestId('kpi').className).not.toContain('inset_3px');
  });
});
