// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxCells.jsx
// @covers tools/app-shell/src/components/contract-ui/DataTable.jsx
/**
 * Invoice Inbox — the "new" bar is `absolute inset-y-0 left-0`, so it only sits on the row's left edge if
 * the REAL shared DataTable row is the positioned ancestor (`relative`) and no cell between is. The page
 * suite stubs DataTable, so this one renders the real table: a change to the shared row styling that drops
 * `relative` breaks here instead of silently misplacing the bar.
 */
import { render, screen } from '@testing-library/react';

vi.mock('@/i18n', () => ({
  useLabel: () => (key) => key,
  useMenuLabel: () => (key) => key,
  useUI: () => (key) => key,
  useLocale: () => ({ genericLabels: {}, statuses: {} }),
  useLocaleSwitch: () => ({ locale: 'en_US', setLocale: vi.fn() }),
}));
vi.mock('@/lib/buildUrlWithParams.js', () => ({ buildUrlWithParams: (url) => url }));
vi.mock('@/lib/selectorCatalog.js', () => ({ getCatalogOptions: () => [] }));
vi.mock('@/lib/statusBadge.js', () => ({ getStatusDotColor: () => 'dot', getStatusTone: () => 'neutral', statusLabel: (raw) => raw }));
vi.mock('@/lib/resolveIdentifier.js', () => ({ resolveIdentifier: (row, key) => row?.[key] ?? '' }));
vi.mock('@/lib/resolveColumnLabel.js', () => ({ resolveColumnLabel: (col) => col.label ?? col.key }));
vi.mock('@/lib/formatAmount.js', () => ({ formatAmount: (val) => (val != null ? String(val) : '') }));
vi.mock('@/lib/applyCalloutUpdates.js', () => ({ applyCalloutUpdates: (prev, updates) => ({ ...prev, ...updates }) }));
vi.mock('@/lib/linesColumnWidth.js', async (importOriginal) => ({
  ...(await importOriginal()),
  columnFlex: () => '1 0 100px',
  columnMinWidthPx: () => 100,
  isLineGridColumn: (col) => col?.type !== 'dimensionsPanel',
}));
vi.mock('@/components/contract-ui/ProductSearchDrawer.jsx', () => ({ default: () => null }));
vi.mock('@/components/contract-ui/ProductStockSearchDrawer.jsx', () => ({ default: () => null }));
vi.mock('@/components/contract-ui/SelectorInput.jsx', () => ({ SelectorInput: () => null }));
vi.mock('@/components/contract-ui/InlineSearchCombo.jsx', () => ({ InlineSearchCombo: () => null }));
vi.mock('@/components/contract-ui/RowQuickActions.jsx', () => ({ default: () => null }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { DataTable } from '@/components/contract-ui/DataTable.jsx';
import { UploadDateCell } from '../InvoiceInboxCells.jsx';

const DATA = [{ id: 'r1', created: '2026-08-10T09:30:00Z' }];
const COLUMNS = [{
  key: 'created', label: 'created', type: 'string',
  render: (row) => <UploadDateCell row={row} locale="en_US" ui={(k) => k} fresh />,
}];

describe('Invoice Inbox "new" bar placement', () => {
  it('the real DataTable row that holds the bar is `relative`', () => {
    render(<DataTable columns={COLUMNS} data={DATA} onNavigate={() => {}} />);
    const bar = screen.getByTestId('invoice-inbox-row-new-r1');
    expect(bar.className).toMatch(/\babsolute\b/);
    const tr = bar.closest('tr');
    expect(tr).not.toBeNull();
    expect(tr.classList.contains('relative')).toBe(true);
  });

  it('no positioned element sits between the bar and its row', () => {
    render(<DataTable columns={COLUMNS} data={DATA} onNavigate={() => {}} />);
    const bar = screen.getByTestId('invoice-inbox-row-new-r1');
    const tr = bar.closest('tr');
    for (let el = bar.parentElement; el && el !== tr; el = el.parentElement) {
      expect(el.classList.contains('relative')).toBe(false);
    }
  });
});
