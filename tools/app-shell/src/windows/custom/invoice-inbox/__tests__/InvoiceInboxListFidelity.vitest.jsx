// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxToolbar.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxViewBar.jsx
// New file justification: the list-vs-Figma details (counter style, filter heights and colours) have no component test of their own;
// the Page test mocks neither the toolbar nor the view bar's classes.
import { render, screen } from '@testing-library/react';

vi.mock('@/i18n', () => ({ useUI: () => (key, p) => (p?.count != null ? `${key}:${p.count}` : key) }));
vi.mock('../InvoiceInboxReviewPickers.jsx', () => ({ VendorFilterSelect: () => <input placeholder="vendor" data-testid="vendor-stub" /> }));
vi.mock('@/components/ui/date-range-popover.jsx', () => ({ DateRangePopover: () => <button type="button" data-testid="range-stub">range</button> }));

import InvoiceInboxToolbar from '../InvoiceInboxToolbar.jsx';
import InvoiceInboxViewBar from '../InvoiceInboxViewBar.jsx';

const COUNTS = { all: 23, pending: 15, error: 7, confirmed: 1, discarded: 1 };

describe('InvoiceInboxToolbar counters (the design: a filled pill on every tab)', () => {
  const mount = (filterKey) => render(<InvoiceInboxToolbar filterKey={filterKey} onFilterChange={() => {}} counts={COUNTS} />);

  it('every tab, selected or not, shows its counter as a filled, borderless, fully rounded pill with the same test id', () => {
    mount('all');
    for (const [key, n] of [['all', '23'], ['pending', '15'], ['error', '7'], ['confirmed', '1'], ['discarded', '1']]) {
      const pill = screen.getByTestId(`invoice-inbox-filter-count-${key}`);
      expect(pill).toHaveTextContent(n);
      expect(pill.className).not.toMatch(/(^|\s)border/);
      expect(pill.className).toMatch(/rounded-full/);
      expect(pill.className).toMatch(/bg-muted/);
      expect(pill.className).toMatch(/px-2/);
      expect(pill.className).toMatch(/py-1/);
      expect(pill.className).toMatch(/text-xs/);
      expect(pill.className).toMatch(/font-normal/);
      expect(pill.className).toMatch(/text-\[#40465C\]/);
    }
  });

  it('moving the selection does not change the pills; it changes the label weight and colour', () => {
    mount('error');
    expect(screen.getByTestId('invoice-inbox-filter-count-error').className).toBe(screen.getByTestId('invoice-inbox-filter-count-all').className);
    const labelOf = (key) => screen.getByTestId(`invoice-inbox-filter-${key}`).querySelector('span:not([aria-hidden]):not(.sr-only)');
    expect(labelOf('error').className).toMatch(/text-\[#1B1A1F\]/);
    expect(labelOf('error').className).not.toMatch(/font-normal/);
    expect(labelOf('all').className).toMatch(/font-normal/);
    expect(labelOf('all').className).toMatch(/text-\[#40465C\]/);
  });

  it('every tab keeps its accessible counter text', () => {
    mount('all');
    expect(screen.getByTestId('invoice-inbox-filter-pending')).toHaveTextContent(/invoiceInboxCountAria:15/);
    expect(screen.getByTestId('invoice-inbox-filter-all')).toHaveTextContent(/invoiceInboxCountAria:23/);
  });

  it('a counter not known yet shows nothing (never a placeholder 0)', () => {
    render(<InvoiceInboxToolbar filterKey="all" onFilterChange={() => {}} counts={{}} />);
    expect(screen.queryByTestId('invoice-inbox-filter-count-pending')).toBeNull();
    expect(screen.getByTestId('invoice-inbox-filter-pending')).toHaveTextContent('invoiceInboxFilterPending');
  });
});

describe('InvoiceInboxViewBar filters (the design: 40 px, #C7CBD3 border, 14 px / 500 dark text)', () => {
  const mount = () => render(
    <InvoiceInboxViewBar view={{ vendorId: '', vendorName: '', dateRange: null, origin: '' }} onChange={() => {}} onClear={() => {}} count={null} apiBaseUrl="" onRefresh={() => {}} />,
  );
  const word = (cls) => new RegExp(`(^|\\s)${cls.replace(/[[\]().]/g, '\\$&')}(\\s|$)`);

  it('"Actualizar" and the origin select are 40 px high, white, with the #C7CBD3 border, the xs shadow and a 14 px / 500 label', () => {
    mount();
    for (const id of ['invoice-inbox-refresh', 'invoice-inbox-filter-origin']) {
      const { className } = screen.getByTestId(id);
      expect(className).toMatch(word('h-10'));
      expect(className).not.toMatch(word('h-8'));
      expect(className).toMatch(word('border-[#C7CBD3]'));
      expect(className).toMatch(word('bg-card'));
      expect(className).toMatch(word('font-medium'));
      expect(className).toMatch(word('text-sm'));
      expect(className).toMatch(/shadow-\[0px_1px_2px_rgba\(27,26,31,0\.05\)\]/);
    }
  });

  it('the origin select is 183 px wide, as in the design', () => {
    mount();
    expect(screen.getByTestId('invoice-inbox-filter-origin').className).toMatch(word('w-[183px]'));
  });

  // jsdom has no layout: this only checks the override classes are present. The real height (40 px) of the vendor combobox and the range
  // trigger can only be measured in a browser, so the e2e height assertion is the real guard against the shared markup changing.
  it('the vendor combobox and the range trigger are styled from their wrappers (they take no className)', () => {
    mount();
    const vendor = screen.getByTestId('vendor-stub').parentElement.className;
    expect(vendor).toMatch(/\[&_div\.group\.relative\]:!h-10/);
    expect(vendor).toMatch(/\[&_div\.group\.relative\]:!border-\[#C7CBD3\]/);
    expect(vendor).toMatch(/\[&_input\]:!text-sm/);
    expect(vendor).toMatch(/\[&_input\]:!font-medium/);
    expect(vendor).not.toMatch(/!h-8/);
    const range = screen.getByTestId('range-stub').parentElement.className;
    expect(range).toMatch(/\[&>button\]:!border-\[#C7CBD3\]/);
    expect(range).toMatch(/\[&>button\]:shadow-/);
    expect(range).not.toMatch(/!h-8/);
  });

  it('the vendor placeholder takes the dark text colour of the other filters', () => {
    mount();
    expect(screen.getByTestId('vendor-stub').parentElement.className).toMatch(/\[&_input\]:placeholder:text-\[hsl\(var\(--foreground\)\)\]/);
  });
});
