// @covers tools/app-shell/src/components/reports/dynamic/reportLayout.js
// @covers tools/app-shell/src/components/reports/dynamic/DynamicReportLayout.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicReportPanel.jsx
vi.mock('@/i18n', () => ({ useUI: () => (key) => key }));
vi.mock('@/components/ui/date-field', () => ({ DateField: () => null }));
vi.mock('@/components/reports/PopupMultiSelector.jsx', () => ({ PopupMultiSelector: () => null }));

import { render, screen } from '@testing-library/react';
import { DEFAULT_REPORT_LAYOUT, REPORT_LAYOUT, resolveReportLayout } from '../reportLayout.js';
import DynamicReportLayout from '../DynamicReportLayout.jsx';
import DynamicReportPanel from '../DynamicReportPanel.jsx';

describe('resolveReportLayout (ETP-6511)', () => {
  it('a report without `layout` keeps today\'s template', () => {
    expect(resolveReportLayout({ outputs: ['pdf', 'xlsx', 'csv', 'html'] })).toEqual({
      filters: 'collapsible', chips: true, exports: ['pdf', 'xlsx', 'csv'], autoCollapseOn: ['columns'], drill: true, drillWidth: null,
    });
    expect(resolveReportLayout(null)).toEqual({ ...DEFAULT_REPORT_LAYOUT, exports: ['pdf', 'xlsx', 'csv'] });
  });

  it('takes every valid opt-out', () => {
    const report = { outputs: ['pdf', 'html'], layout: { filters: 'fixed', chips: false, exports: ['html'], autoCollapseOn: ['compare'], drill: false } };
    expect(resolveReportLayout(report)).toEqual({ filters: 'fixed', chips: false, exports: ['html'], autoCollapseOn: ['compare'], drill: false, drillWidth: null });
  });

  it('invalid values and unknown keys fall back to the default', () => {
    const report = { layout: { filters: 'hidden', chips: 'no', exports: 'pdf', autoCollapseOn: null, drill: 0, colour: 'red' } };
    expect(resolveReportLayout(report)).toEqual({ ...DEFAULT_REPORT_LAYOUT, exports: ['pdf', 'xlsx', 'csv'], autoCollapseOn: ['columns'] });
    expect(resolveReportLayout({ layout: 'fixed' }).filters).toBe('collapsible');
  });

  it('lists keep the template order, drop unknown entries, and exports stay within the contract outputs', () => {
    const report = { outputs: ['pdf', 'csv'], layout: { exports: ['csv', 'docx', 'xlsx', 'pdf'], autoCollapseOn: ['compare', 'year', 'columns'] } };
    expect(resolveReportLayout(report)).toMatchObject({ exports: ['pdf', 'csv'], autoCollapseOn: ['columns', 'compare'] });
    expect(resolveReportLayout({ layout: { exports: [], autoCollapseOn: [] } })).toMatchObject({ exports: [], autoCollapseOn: [] });
  });

  it.each([
    ['a valid width is rounded', 640.6, 641],
    ['an integer is kept', 700, 700],
    ['a numeric string', '640', null],
    ['negative', -10, null],
    ['zero', 0, null],
    ['NaN', NaN, null],
    ['absent', undefined, null],
  ])('drillWidth: %s (ETP-6711)', (_name, drillWidth, expected) => {
    expect(resolveReportLayout({ layout: { drillWidth } }).drillWidth).toBe(expected);
  });

  it('the arrangement defaults to filters on the left', () => {
    expect(REPORT_LAYOUT.filtersSide).toBe('left');
  });
});

describe('DynamicReportLayout zones (ETP-6511)', () => {
  const zones = { toolbar: <nav data-testid="T" />, filters: <aside data-testid="F" />, report: <p data-testid="R" />, overlays: <div data-testid="O" /> };

  it('renders every zone with the default layout', () => {
    render(<DynamicReportLayout {...zones} />);
    for (const id of ['T', 'F', 'R', 'O']) expect(screen.getByTestId(id)).toBeInTheDocument();
  });

  it('drops the panel with `filters: none` and the drill-down sheets with `drill: false`', () => {
    render(<DynamicReportLayout {...zones} layout={{ ...DEFAULT_REPORT_LAYOUT, filters: 'none', drill: false }} />);
    expect(screen.queryByTestId('F')).toBeNull();
    expect(screen.queryByTestId('O')).toBeNull();
    expect(screen.getByTestId('R')).toBeInTheDocument();
  });
});

describe('the flip: filters on the right (REPORT_LAYOUT.filtersSide)', () => {
  it('the layout reverses the row visually and keeps the DOM order filters → report', () => {
    render(<DynamicReportLayout side="right" filters={<aside data-testid="F" />} report={<p data-testid="R" />} />);
    expect(screen.getByTestId('DynamicReportLayout__body')).toHaveClass('md:flex-row-reverse');
    const [first, second] = screen.getByTestId('DynamicReportLayout__body').children;
    expect(first).toBe(screen.getByTestId('F'));
    expect(second).toContainElement(screen.getByTestId('R'));
  });

  const panelProps = { state: {}, onChange: vi.fn(), label: (n) => n, sectionLabel: (n) => n, levelOptions: [], years: [], orgs: [], splitDimensions: [], onToggleCollapsed: vi.fn() };

  it('the open panel puts its border on the report side and the collapse caret points to its edge', () => {
    const { rerender } = render(<DynamicReportPanel {...panelProps} />);
    expect(screen.getByTestId('DynamicReportPanel')).toHaveClass('md:border-r');
    const leftCaret = screen.getByTestId('ChevronLeft__panel').outerHTML;
    rerender(<DynamicReportPanel {...panelProps} side="right" />);
    expect(screen.getByTestId('DynamicReportPanel')).toHaveClass('md:border-l');
    expect(screen.getByTestId('DynamicReportPanel')).not.toHaveClass('md:border-r');
    expect(screen.getByTestId('ChevronLeft__panel').outerHTML).not.toBe(leftCaret);
  });

  it('the collapsed strip flips its border and caret too', () => {
    const { rerender } = render(<DynamicReportPanel {...panelProps} collapsed />);
    expect(screen.getByTestId('DynamicReportPanel__strip')).toHaveClass('md:border-r');
    const leftCaret = screen.getByTestId('ChevronRight__panel').outerHTML;
    rerender(<DynamicReportPanel {...panelProps} collapsed side="right" />);
    expect(screen.getByTestId('DynamicReportPanel__strip')).toHaveClass('md:border-l');
    expect(screen.getByTestId('ChevronRight__panel').outerHTML).not.toBe(leftCaret);
  });
});
