// @covers tools/app-shell/src/windows/custom/product/MovementsFilterBar.jsx
// The filter bar shared by the product Movements tab and the Stock report's drill.
import { render, screen, fireEvent } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ datePopoverProps: null }));

vi.mock('@/components/ui/date-range-popover.jsx', () => ({
  DateRangePopover: (props) => {
    mocks.datePopoverProps = props;
    return <span data-testid="period" />;
  },
}));
vi.mock('@/components/ui/select', () => ({
  Select: ({ children }) => <div>{children}</div>,
  SelectTrigger: ({ children, 'aria-label': ariaLabel, 'data-testid': testId }) => (
    <div role="combobox" aria-label={ariaLabel} data-testid={testId}>{children}</div>
  ),
  SelectValue: () => null,
  SelectContent: ({ children }) => <div>{children}</div>,
  SelectItem: ({ value, children }) => <span data-testid={`warehouse-${value}`}>{children}</span>,
}));

import { MovementsFilterBar } from '../MovementsFilterBar.jsx';
import { MOVEMENTS_EXTRA_PRESETS } from '../productMovements';

const ui = (key) => key;
const baseProps = { ui, direction: 'all', onDirectionChange: vi.fn(), dateRange: null, onDateRangeChange: vi.fn() };

describe('MovementsFilterBar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.datePopoverProps = null;
  });

  describe('direction toggle', () => {
    it.each([
      ['all', 'all', 'all'],
      ['in', 'productMovementsIn', 'in'],
      ['out', 'productMovementsOut', 'out'],
    ])('with direction=%s marks only "%s" pressed and emits "%s" when clicked', (direction, label, emitted) => {
      const onDirectionChange = vi.fn();
      render(<MovementsFilterBar {...baseProps} direction={direction} onDirectionChange={onDirectionChange} />);
      const labels = ['all', 'productMovementsIn', 'productMovementsOut'];
      labels.forEach((l) => {
        expect(screen.getByRole('button', { name: l })).toHaveAttribute('aria-pressed', String(l === label));
      });
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(onDirectionChange).toHaveBeenCalledWith(emitted);
    });
  });

  describe('warehouse select', () => {
    it('renders when warehouses are passed, with an "all" item and one per warehouse', () => {
      render(<MovementsFilterBar {...baseProps} warehouses={[{ id: 'w1', name: 'Main' }]} />);
      expect(screen.getByTestId('product-movements-warehouse')).toBeInTheDocument();
      expect(screen.getByTestId('warehouse-all')).toHaveTextContent('productMovementsAllWarehouses');
      expect(screen.getByTestId('warehouse-w1')).toHaveTextContent('Main');
    });

    it.each([[undefined], [null]])('is absent when warehouses is %s', (warehouses) => {
      render(<MovementsFilterBar {...baseProps} warehouses={warehouses} />);
      expect(screen.queryByTestId('product-movements-warehouse')).not.toBeInTheDocument();
    });
  });

  describe('bordered', () => {
    it('is borderless by default', () => {
      render(<MovementsFilterBar {...baseProps} />);
      expect(screen.getByTestId('product-movements-direction').className).not.toContain('border');
    });

    it('draws the border on the direction group when bordered', () => {
      render(<MovementsFilterBar {...baseProps} bordered />);
      expect(screen.getByTestId('product-movements-direction').className).toContain('border border-border');
    });
  });

  it('hands the period picker the shared extra presets and its value', () => {
    const dateRange = { presetId: 'last30' };
    render(<MovementsFilterBar {...baseProps} dateRange={dateRange} />);
    expect(mocks.datePopoverProps.extraPresets).toBe(MOVEMENTS_EXTRA_PRESETS);
    expect(mocks.datePopoverProps.value).toBe(dateRange);
    expect(mocks.datePopoverProps.onChange).toBe(baseProps.onDateRangeChange);
  });
});
