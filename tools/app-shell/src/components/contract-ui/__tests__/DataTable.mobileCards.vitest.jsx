// @covers tools/app-shell/src/components/contract-ui/DataTable.jsx
// @covers tools/app-shell/src/components/contract-ui/DataTableMobileCards.jsx
/**
 * Phone list layout: with `mobileLayout`, DataTable renders one card per row (built from the
 * table's own cell renderers) instead of the wide table; without it, the table is unchanged.
 */
import { render, screen, within, fireEvent } from '@testing-library/react';

vi.mock('@/i18n', () => ({
  useLabel: () => (key) => key,
  useMenuLabel: () => (key) => key,
  useUI: () => (key) => key,
  useLocale: () => ({ genericLabels: {}, statuses: {} }),
  useLocaleSwitch: () => ({ locale: 'en_US', setLocale: vi.fn() }),
}));
vi.mock('@/lib/buildUrlWithParams.js', () => ({ buildUrlWithParams: (url) => url }));
vi.mock('@/lib/selectorCatalog.js', () => ({ getCatalogOptions: () => [] }));
vi.mock('@/lib/statusBadge.js', () => ({
  getStatusDotColor: () => 'dot',
  getStatusTone: () => 'neutral',
  statusLabel: (raw) => `lbl-${raw}`,
}));
vi.mock('@/components/ui/status-tag', () => ({
  StatusTag: ({ status, label }) => <span data-testid="status-tag">{label || status}</span>,
}));
vi.mock('@/components/ui/tag', () => ({
  Tag: ({ label, variant }) => <span data-testid="tag" data-variant={variant}>{label}</span>,
}));
vi.mock('@/lib/resolveIdentifier.js', () => ({
  resolveIdentifier: (row, key) => row?.[key + '$_identifier'] ?? row?.[key] ?? '',
}));
vi.mock('@/lib/resolveColumnLabel.js', () => ({
  resolveColumnLabel: (col) => col.label ?? col.key,
}));
vi.mock('@/lib/formatAmount.js', () => ({
  formatAmount: (val, cur) => (val != null ? `${Number(val).toFixed(2)}${cur ? ` ${cur}` : ''}` : ''),
}));
vi.mock('@/lib/applyCalloutUpdates.js', () => ({
  applyCalloutUpdates: (prev, updates) => ({ ...prev, ...updates }),
}));
vi.mock('@/lib/linesColumnWidth.js', async (importOriginal) => ({
  ...(await importOriginal()),
  columnFlex: () => '1 0 100px',
  columnMinWidthPx: () => 100,
  isLineGridColumn: (col) => col?.type !== 'dimensionsPanel',
}));
vi.mock('../ProductSearchDrawer.jsx', () => ({ default: () => null }));
vi.mock('../ProductStockSearchDrawer.jsx', () => ({ default: () => null }));
vi.mock('../SelectorInput.jsx', () => ({ SelectorInput: () => <div data-testid="selector-input" /> }));
vi.mock('../InlineSearchCombo.jsx', () => ({
  InlineSearchCombo: ({ field }) => <span data-testid={`inline-combo-${field?.key}`} />,
}));
vi.mock('../RowQuickActions.jsx', () => ({ default: ({ row }) => <span data-testid={`rqa-${row?.id}`} /> }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const mockUseCapabilitiesSafe = vi.fn();
vi.mock('@/hooks/useCapabilitiesSafe.js', () => ({
  useCapabilitiesSafe: () => mockUseCapabilitiesSafe(),
}));

import { DataTable } from '../DataTable.jsx';

const COLUMNS = [
  { key: 'invoiceDate', label: 'Date', type: 'date' },
  { key: 'documentNo', label: 'Doc No', type: 'string' },
  { key: 'businessPartner', label: 'Partner', type: 'selector' },
  { key: 'documentStatus', label: 'Status', type: 'status', enumLabels: { CO: 'docStatusCo' } },
  { key: 'grandTotalAmount', label: 'Total', type: 'amount' },
];

const DATA = [
  {
    id: 'r1', documentNo: 'INV-001', 'businessPartner$_identifier': 'Acme', businessPartner: 'bp1',
    documentStatus: 'CO', grandTotalAmount: 1234.5, invoiceDate: '2026-08-10',
  },
  {
    id: 'r2', documentNo: 'INV-002', 'businessPartner$_identifier': 'Globex', businessPartner: 'bp2',
    documentStatus: 'CO', grandTotalAmount: 10, invoiceDate: '2026-08-11',
  },
];

describe('DataTable — mobileLayout cards', () => {
  beforeEach(() => mockUseCapabilitiesSafe.mockReturnValue({}));

  it('renders the table, not cards, without mobileLayout', () => {
    render(<DataTable columns={COLUMNS} data={DATA} />);
    expect(screen.getAllByRole('table').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('mobile-card-list')).toBeNull();
  });

  it('renders one card per row and no table with mobileLayout', () => {
    render(<DataTable columns={COLUMNS} data={DATA} mobileLayout />);
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    const card = screen.getByTestId('row-card-r1');
    expect(within(card).getByTestId('card-title')).toHaveTextContent('INV-001');
    expect(within(card).getByTestId('card-subtitle')).toHaveTextContent('Acme');
    expect(within(card).getByTestId('card-amount')).toHaveTextContent('1234');
    expect(within(card).getByTestId('card-status')).toBeInTheDocument();
    expect(within(card).getByTestId('card-date')).toBeInTheDocument();
  });

  it('activates the row from the card and from its full-card button, like a table row click', () => {
    const onNavigate = vi.fn();
    render(<DataTable columns={COLUMNS} data={DATA} mobileLayout onNavigate={onNavigate} />);
    fireEvent.click(screen.getByTestId('row-card-r1'));
    expect(onNavigate).toHaveBeenCalledWith(DATA[0]);
    const button = screen.getByTestId('row-card-activate-r2');
    expect(button.tagName).toBe('BUTTON');
    expect(screen.getByRole('button', { name: 'INV-002' })).toBe(button);
    fireEvent.click(button);
    expect(onNavigate).toHaveBeenCalledWith(DATA[1]);
  });

  it('still reports its columns to the parent so sort and filters keep working', () => {
    const onColumnsReady = vi.fn();
    render(<DataTable columns={COLUMNS} data={DATA} mobileLayout onColumnsReady={onColumnsReady} />);
    expect(onColumnsReady).toHaveBeenCalledWith(COLUMNS);
  });

  it('shows the empty state, not an empty list, when there are no rows', () => {
    render(<DataTable columns={COLUMNS} data={[]} mobileLayout />);
    expect(screen.queryByRole('listitem')).toBeNull();
    expect(screen.getByText('noRecordsYet')).toBeInTheDocument();
  });

  it('keeps the table for the add-row-only and header-less companion modes', () => {
    render(<DataTable columns={COLUMNS} data={DATA} mobileLayout hideHeader />);
    expect(screen.queryByTestId('mobile-card-list')).toBeNull();
  });
});
