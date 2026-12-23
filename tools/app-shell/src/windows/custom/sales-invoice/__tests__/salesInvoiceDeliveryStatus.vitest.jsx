// @covers artifacts/sales-invoice/custom/InvoiceDeliveryBadge.jsx
// @covers artifacts/sales-invoice/custom/InvoiceHeaderTable.jsx
// A sales rectificative invoice has no delivery to track (the backend counts the
// return receipt as a delivery), so neither the detail topbar chip nor the list
// "delivered" cell is shown for it; an ordinary invoice (FAC) keeps both.
// Lives under app-shell because Vitest only collects `src/**` and these
// artifact components render JSX.

let capturedColumns = null;

vi.mock('@/components/contract-ui', () => ({
  DataTable: ({ columns }) => {
    capturedColumns = columns;
    return <div data-testid="data-table" />;
  },
}));

vi.mock('@/i18n', () => ({
  useUI: () => (key) => key,
  useLabel: () => (key) => key,
  useMenuLabel: () => (key) => key,
  useLocale: () => ({ genericLabels: {}, statuses: {} }),
  useLocaleSwitch: () => ({ locale: 'en_US', setLocale: vi.fn() }),
}));

vi.mock('@/auth/AuthContext.jsx', () => ({
  useAuth: () => ({ selectedOrg: { id: 'org-1' }, logout: vi.fn() }),
}));

const fiscal = vi.hoisted(() => ({ config: {} }));
vi.mock('@/windows/custom/fiscal-config/useFiscalConfig.js', () => ({
  useFiscalConfig: () => ({
    profile: null, earliestSiiCutoverDate: null, earliestVerifactuCutoverDate: null, ...fiscal.config,
  }),
}));

vi.mock('@/windows/custom/shared/InvoicePaymentHistoryModal.jsx', () => ({
  default: () => <div data-testid="payment-history-modal" />,
}));

import { render, screen, fireEvent, within } from '@testing-library/react';
import InvoiceDeliveryBadge from '@generated/sales-invoice/custom/InvoiceDeliveryBadge.jsx';
import InvoiceHeaderTable from '@generated/sales-invoice/custom/InvoiceHeaderTable.jsx';

const FAC = { arInvoiceSubtype: 'FAC', documentStatus: 'CO', eTGODeliveryStatus: 60 };
const RECTIFICATIVA = { ...FAC, arInvoiceSubtype: 'RECTIFICATIVA' };

describe('InvoiceDeliveryBadge', () => {
  it('renders the delivery chip for a completed ordinary invoice', () => {
    render(<InvoiceDeliveryBadge data={FAC} />);
    expect(screen.getByTestId('delivery-badge')).toHaveTextContent('soAllDelivered 60%');
  });

  it('renders nothing for a completed rectificative invoice', () => {
    render(<InvoiceDeliveryBadge data={RECTIFICATIVA} />);
    expect(screen.queryByTestId('delivery-badge')).not.toBeInTheDocument();
  });
});

describe('InvoiceHeaderTable — delivery status column', () => {
  function deliveryColumn() {
    capturedColumns = null;
    render(<InvoiceHeaderTable apiBaseUrl="/api" />);
    return capturedColumns.find((c) => c.key === 'eTGODeliveryStatus');
  }

  it('stays a real percent column so it remains filterable and sortable', () => {
    const col = deliveryColumn();
    expect(col).toMatchObject({ column: 'em_etgo_delivery_status', type: 'percent' });
  });

  it.each([
    ['FAC', FAC, '60%'],
    ['RECTIFICATIVA', RECTIFICATIVA, null],
  ])('renders the delivery cell of a %s row', (_label, row, expectedText) => {
    const col = deliveryColumn();
    render(<div data-testid="cell">{col.render(row)}</div>);
    const cell = screen.getByTestId('cell');
    if (expectedText) {
      expect(cell).toHaveTextContent(expectedText);
    } else {
      expect(cell).toBeEmptyDOMElement();
    }
  });
});

// A confirmed remittance: the remitted part is the bank's to collect, so the list neither offers it
// as an amount to register nor paints its due date as overdue.
describe('InvoiceHeaderTable — confirmed remittance', () => {
  // A past due date: without the remittance it reads overdue.
  const PENDING = {
    documentStatus: 'CO', grandTotalAmount: '100', outstandingAmount: '100',
    eTGODueDate: '2020-01-01', 'currency$_identifier': 'EUR',
  };

  function renderCell(key, row) {
    capturedColumns = null;
    render(<InvoiceHeaderTable apiBaseUrl="/api" />);
    const col = capturedColumns.find((c) => c.key === key);
    const { container } = render(<div>{col.render(row)}</div>);
    return { container, ...within(container) };
  }

  it('shows the "in remittance" chip, no amount, when the whole outstanding is remitted', () => {
    const { getByTestId, container } = renderCell('outstandingAmount', { ...PENDING, etgoRemittedAmt: '100' });
    expect(getByTestId('invoice-remitted')).toHaveTextContent('remittanceInvoiceChip');
    expect(container.textContent).not.toMatch(/100,00/);
  });

  it('opens the payments modal from the remitted chip', () => {
    const { getByTestId } = renderCell('outstandingAmount', { ...PENDING, etgoRemittedAmt: '100' });
    fireEvent.click(getByTestId('invoice-remitted'));
    expect(screen.getByTestId('payment-history-modal')).toBeInTheDocument();
  });

  it('shows only the free part, like any pending invoice, for a partial remittance', () => {
    const { container, queryByTestId } = renderCell('outstandingAmount', { ...PENDING, etgoRemittedAmt: '60' });
    expect(queryByTestId('invoice-remitted')).toBeNull();
    expect(container).toHaveTextContent('40,00 €');
    expect(container).not.toHaveTextContent('60,00 €');
  });

  it('keeps the plain pending amount when nothing is remitted', () => {
    const { container, queryByTestId } = renderCell('outstandingAmount', PENDING);
    expect(queryByTestId('invoice-remitted')).toBeNull();
    expect(container).toHaveTextContent('100,00 €');
  });

  it('paints a fully remitted overdue due with the neutral dot, not the destructive one', () => {
    const { container } = renderCell('eTGODueDate', { ...PENDING, etgoRemittedAmt: '100' });
    expect(container.querySelector('.rounded-full').style.backgroundColor).toBe('var(--status-neutral-fg)');
  });

  it('keeps the overdue dot for a partial remittance (the free part is still owed)', () => {
    const { container } = renderCell('eTGODueDate', { ...PENDING, etgoRemittedAmt: '60' });
    expect(container.querySelector('.rounded-full').style.backgroundColor).toBe('hsl(var(--destructive))');
  });
});

// The list export cannot read a `render`, so these columns say their text with `exportText`: it has to
// be the words of the cell (spacing aside, which the pills draw with CSS gaps).
describe('InvoiceHeaderTable — exported text matches the cell', () => {
  const DONE = { documentStatus: 'CO', 'currency$_identifier': 'EUR' };
  const owed = (grandTotalAmount, outstandingAmount, extra) => ({
    ...DONE, grandTotalAmount, outstandingAmount, ...extra,
  });
  const SII = { profile: 'sii+tbai', earliestSiiCutoverDate: '2020-01-01' };
  const VF = { profile: 'verifactu', earliestVerifactuCutoverDate: '2020-01-01T00:00:00Z' };
  const squash = (text) => text.replace(/\s/g, '');

  afterEach(() => { fiscal.config = {}; });

  it.each([
    ['payment: draft', 'outstandingAmount', { documentStatus: 'DR' }, '—'],
    ['payment: pending', 'outstandingAmount', owed(100, 100), '100,00 €'],
    ['payment: partial', 'outstandingAmount', owed(100, 40), '40,00 €'],
    ['payment: partially remitted', 'outstandingAmount', owed(100, 100, { etgoRemittedAmt: 60 }), '40,00 €'],
    ['payment: remitted', 'outstandingAmount', owed(100, 100, { etgoRemittedAmt: 100 }), 'remittanceInvoiceChip'],
    ['payment: paid', 'outstandingAmount', owed(100, 0), 'cobrada'],
    ['payment: credit available', 'outstandingAmount', owed(-100, -30), 'cpFavorBadge 30,00 €'],
    ['payment: credit applied', 'outstandingAmount', owed(-100, 0), 'cpCreditFullyApplied'],
    ['due date', 'eTGODueDate', { ...DONE, eTGODueDate: '2026-03-12' }, '03/12/2026'],
    ['due date of a credit', 'eTGODueDate', owed(-100, -100, { eTGODueDate: '2026-03-12' }), '03/12/2026'],
    ['no due date', 'eTGODueDate', DONE, '—'],
    ['document type: invoice', 'transactionDocument', FAC, 'invoicesTab'],
    ['document type: rectificative', 'transactionDocument', RECTIFICATIVA, 'rectificativeInvoicesTab'],
    ['delivery of an invoice', 'eTGODeliveryStatus', FAC, '60%'],
    ['delivery of a rectificative', 'eTGODeliveryStatus', RECTIFICATIVA, ''],
    ['SII sent', '_siiStatus', { invoiceDate: '2026-01-01', aeatsiiEstado: 'CO' }, 'fiscalMonitor.status.sii.CO', SII],
    ['SII not applicable', '_siiStatus', { invoiceDate: '2019-01-01' }, '—', SII],
    ['TicketBAI sent', 'eTGOTbaiStatus', { eTGOTbaiStatus: 'Recibido' }, 'fiscalMonitor.tbai.status.Recibido', SII],
    ['TicketBAI not applicable', 'eTGOTbaiStatus', { eTGOTbaiStatus: 'NoAplica' }, '—', SII],
    ['Verifactu code', '_vfStatus', { created: '2026-01-01T10:00:00Z', etvfacInvoiceStatus: 'AC' },
      'fiscalMonitor.status.vf.accepted', VF],
    ['Verifactu not applicable', '_vfStatus', { created: '2019-01-01T10:00:00Z' }, '—', VF],
  ])('%s', (_name, key, row, expected, config = {}) => {
    fiscal.config = config;
    capturedColumns = null;
    render(<InvoiceHeaderTable apiBaseUrl="/api" />);
    const col = capturedColumns.find((c) => c.key === key);
    const { container } = render(<div>{col.render(row)}</div>);
    expect(squash(col.exportText(row))).toBe(squash(expected));
    expect(squash(container.textContent)).toBe(squash(expected));
  });
});

// ETP-6745: the list export writes the pending-payment figure as a number only where the pill is that figure alone.
describe('InvoiceHeaderTable — pending payment in the list export', () => {
  const invoice = { documentStatus: 'CO', grandTotalAmount: 106, outstandingAmount: 106 };

  it.each([
    ['pending', {}, 106],
    ['partially paid', { outstandingAmount: 40 }, 40],
    ['paid', { outstandingAmount: 0 }, null],
    ['draft', { documentStatus: 'DR' }, null],
    ['credit available', { grandTotalAmount: -106, outstandingAmount: -106 }, null],
    ['credit applied', { grandTotalAmount: -106, outstandingAmount: 0 }, null],
  ])('gives the number of a %s invoice', (_label, changes, number) => {
    render(<InvoiceHeaderTable apiBaseUrl="/api" />);
    const column = capturedColumns.find((c) => c.key === 'outstandingAmount');
    expect(column.exportValue({ ...invoice, ...changes })).toBe(number);
  });
});
