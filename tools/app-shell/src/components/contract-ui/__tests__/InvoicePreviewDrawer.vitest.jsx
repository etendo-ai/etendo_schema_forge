// @covers tools/app-shell/src/components/contract-ui/InvoicePreviewDrawer.jsx
// @covers tools/app-shell/src/components/contract-ui/invoicePreviewTarget.js
//
// ETP-6516 — the invoice preview drawer the remittance opens from a line / picker link. The real
// InvoicePreview + GenericPreviewModal render (so the summary, the PDF error state and the header
// actions are what the user sees); only the network, the PDF viewer, the attachment slot, the
// side cards and the modals InvoicePreview launches are stubbed.
vi.mock('@/windows/custom/shared/PdfViewer.jsx', () => ({
  default: ({ url }) => <div data-testid="pdf-viewer">{url}</div>,
}));
vi.mock('@/windows/custom/shared/useMainAttachment.js', () => ({
  useMainAttachment: () => ({
    storedFile: null, storedFileIsStale: false, isBusy: false,
    fetchBlobUrl: vi.fn(), storeBlob: vi.fn(), storeUrl: vi.fn(), storeFile: vi.fn(), deleteFile: vi.fn(),
  }),
}));
vi.mock('@/windows/custom/shared/preview-cards/PaymentsCard.jsx', () => ({ default: () => <div data-testid="payments-card" /> }));
vi.mock('@/windows/custom/shared/preview-cards/EmailsCard.jsx', () => ({ default: () => <div data-testid="emails-card" /> }));
vi.mock('@/windows/custom/shared/preview-cards/RelatedDocumentsCard.jsx', () => ({ default: () => <div data-testid="rel-docs-card" /> }));
vi.mock('@/windows/custom/shared/NewPaymentEntryModal.jsx', () => ({ default: () => <div data-testid="new-payment-modal" /> }));
vi.mock('@/components/contract-ui/SendDocumentModal.jsx', () => ({ default: () => <div data-testid="send-modal" /> }));
vi.mock('@/windows/custom/shared/SifSendingModal.jsx', () => ({ default: () => <div data-testid="sif-modal" /> }));
vi.mock('@/windows/custom/shared/useFiscalStatus.js', () => ({
  useFiscalStatus: () => ({ sii: null, tbai: null, verifactu: null, loading: false }),
}));
vi.mock('@/windows/custom/shared/useDocumentCurrency.js', async (importOriginal) => {
  const { mockUseDocumentCurrency } = await import('@/windows/custom/shared/__tests__/testUtils/mockUseDocumentCurrency.js');
  return mockUseDocumentCurrency(importOriginal);
});
vi.mock('@/hooks/useCurrencyPrecision.js', () => ({ useCurrencyPrecision: () => 4 }));
vi.mock('@/windows/custom/fiscal-config/useFiscalConfig.js', () => ({
  useFiscalConfig: () => ({ profile: null, tbaiRecord: null }),
}));

const mockPdf = { pdfUrl: null, pdfBlob: null, loading: false, error: null };
vi.mock('@/windows/custom/shared/useInvoicePdf.js', () => ({ useInvoicePdf: () => mockPdf }));

let mockTier = 'full';
vi.mock('@/auth/AuthContext.jsx', async (importOriginal) => ({
  ...(await importOriginal()),
  useAuth: () => ({ token: 'tok', selectedOrg: { id: 'org-1' } }),
  useWindowAccess: (id) => { mockWindowIds.push(id); return mockTier; },
}));
const mockWindowIds = [];

const mockBases = [];
const mockApiFetch = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: (base) => { mockBases.push(base); return mockApiFetch; } }));

import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import InvoicePreviewDrawer from '../InvoicePreviewDrawer.jsx';
import { parseInvoicePreviewTarget, specApiBase } from '../invoicePreviewTarget.js';

const INVOICE = {
  id: 'INV1',
  documentNo: 'FV1000102',
  documentStatus: 'CO',
  grandTotalAmount: 1234.5,
  invoiceDate: '2026-08-10',
  'businessPartner$_identifier': 'Acme Corp',
  businessPartner: 'bp-1',
  'currency$_identifier': 'EUR',
};

const json = (body, ok = true, status = 200) => Promise.resolve({ ok, status, json: () => Promise.resolve(body) });

function stubApi({ record = INVOICE, recordOk = true } = {}) {
  mockApiFetch.mockImplementation((path) => {
    if (String(path).startsWith('/header/') && !String(path).includes('/action/')) {
      return recordOk ? json({ response: { data: [record] } }) : json({}, false, 500);
    }
    return json({ response: { data: [] } });
  });
}

function CurrentPath() {
  return <span data-testid="current-path">{useLocation().pathname}</span>;
}

function renderDrawer(props = {}) {
  const onClose = vi.fn();
  const utils = render(
    <MemoryRouter initialEntries={['/remittance/rem-1']}>
      <Routes>
        <Route
          path="*"
          element={(
            <>
              <CurrentPath />
              <button type="button" data-testid="opener">opener</button>
              <InvoicePreviewDrawer
                spec="sales-invoice"
                recordId="INV1"
                apiBaseUrl="/sws/neo/remittance"
                onClose={onClose}
                {...props} />
            </>
          )} />
      </Routes>
    </MemoryRouter>,
  );
  return { onClose, ...utils };
}

const ready = () => screen.findByText('FV1000102', { exact: false });

beforeEach(() => {
  mockTier = 'full';
  mockPdf.pdfUrl = null;
  mockPdf.error = null;
  mockPdf.loading = false;
  mockBases.length = 0;
  mockWindowIds.length = 0;
  mockApiFetch.mockReset();
  stubApi();
});

describe('invoicePreviewTarget', () => {
  it('reads a sales or purchase invoice route as a preview target', () => {
    expect(parseInvoicePreviewTarget('/sales-invoice/ABC')).toEqual({ spec: 'sales-invoice', id: 'ABC' });
    expect(parseInvoicePreviewTarget('/purchase-invoice/XYZ')).toEqual({ spec: 'purchase-invoice', id: 'XYZ' });
  });

  it('returns null for any other route, so those links keep navigating', () => {
    expect(parseInvoicePreviewTarget('/contacts/ABC')).toBeNull();
    expect(parseInvoicePreviewTarget('/financial-account/ABC?edit=true')).toBeNull();
    expect(parseInvoicePreviewTarget('/sales-invoice')).toBeNull();
    expect(parseInvoicePreviewTarget('/sales-invoice/ABC/lines')).toBeNull();
    expect(parseInvoicePreviewTarget(null)).toBeNull();
  });

  it('swaps the last segment of the host base for the invoice spec', () => {
    expect(specApiBase('https://h/etendo/sws/neo/remittance', 'sales-invoice')).toBe('https://h/etendo/sws/neo/sales-invoice');
    expect(specApiBase('', 'sales-invoice')).toBe('');
  });
});

describe('InvoicePreviewDrawer — loading and the record', () => {
  it('shows a loading state, then reads the record from the invoice spec (not the remittance one)', async () => {
    renderDrawer();
    expect(screen.getByRole('status')).toBeInTheDocument();
    await ready();
    expect(mockBases).toContain('/sws/neo/sales-invoice');
    expect(mockApiFetch).toHaveBeenCalledWith('/header/INV1');
  });

  it('is a labelled modal dialog named after the document once loaded', async () => {
    renderDrawer();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    await ready();
    expect(screen.getByRole('dialog').getAttribute('aria-label')).toContain('FV1000102');
  });

  it('shows a graceful error (and the way to the full invoice) when the record cannot be read', async () => {
    stubApi({ recordOk: false });
    renderDrawer();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByTestId('invoice-preview-drawer-open')).toBeInTheDocument();
  });

  it('treats an empty answer as an error too', async () => {
    mockApiFetch.mockImplementation(() => json({ response: { data: [] } }));
    renderDrawer();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});

describe('InvoicePreviewDrawer — sales invoice', () => {
  it('renders the summary card: total, contact, date and status', async () => {
    renderDrawer();
    await ready();
    const panel = screen.getByTestId('generic-preview-modal');
    expect(panel).toHaveTextContent('Acme Corp');
    // formatCurrency, never a raw number
    expect(panel.textContent).toContain('1.234,50');
    // the date is a calendar date: 10 Aug, not the day before
    expect(panel.textContent).toContain('10/08/2026');
    expect(screen.getByTestId('payments-card')).toBeInTheDocument();
    expect(screen.getByTestId('emails-card')).toBeInTheDocument();
    expect(screen.getByTestId('rel-docs-card')).toBeInTheDocument();
  });

  it('previews the PDF on the left', async () => {
    mockPdf.pdfUrl = 'blob:pdf-1';
    renderDrawer();
    await ready();
    expect(screen.getByTestId('pdf-viewer')).toHaveTextContent('blob:pdf-1');
  });

  it('keeps a failed PDF graceful: the error text shows and the summary still works', async () => {
    mockPdf.error = 'jsreport is down';
    renderDrawer();
    await ready();
    expect(screen.getByText('invoicePdfError')).toBeInTheDocument();
    expect(screen.getByText('jsreport is down')).toBeInTheDocument();
    expect(screen.queryByTestId('pdf-viewer')).toBeNull();
    expect(screen.getByTestId('generic-preview-modal')).toHaveTextContent('Acme Corp');
  });

  it('reads the access tier of the sales invoice window (167)', async () => {
    renderDrawer();
    await ready();
    expect(mockWindowIds).toContain('167');
  });
});

describe('InvoicePreviewDrawer — purchase invoice', () => {
  const PURCHASE = { ...INVOICE, id: 'PINV1', documentNo: 'FC2000007' };

  it('reads the purchase spec and the purchase window access (183), without a generated PDF', async () => {
    stubApi({ record: PURCHASE });
    renderDrawer({ spec: 'purchase-invoice', recordId: 'PINV1' });
    await screen.findByText('FC2000007', { exact: false });
    expect(mockBases).toContain('/sws/neo/purchase-invoice');
    expect(mockApiFetch).toHaveBeenCalledWith('/header/PINV1');
    expect(mockWindowIds).toContain('183');
    expect(screen.queryByTestId('pdf-viewer')).toBeNull();
    // purchase invoices are not emailed from here
    expect(screen.queryByTestId('emails-card')).toBeNull();
    expect(screen.getByTestId('generic-preview-modal')).toHaveTextContent('Acme Corp');
  });
});

describe('InvoicePreviewDrawer — read-only tier', () => {
  it('hides the preview writes (send, add collection) under a read-only tier, and keeps «Abrir factura»', async () => {
    mockTier = 'read-only';
    renderDrawer();
    await ready();
    const actions = screen.getByTestId('generic-preview-modal');
    expect(within(actions).queryByText('invoicePreviewAddCollection')).toBeNull();
    expect(within(actions).getByText('invoicePreviewOpen')).toBeInTheDocument();
  });
});

describe('InvoicePreviewDrawer — full tier', () => {
  it('keeps the add-collection action under a full tier (control for the read-only case)', async () => {
    renderDrawer();
    await ready();
    expect(within(screen.getByTestId('generic-preview-modal')).getByText('invoicePreviewAddCollection')).toBeInTheDocument();
  });
});

describe('InvoicePreviewDrawer — «Abrir factura»', () => {
  it('closes the drawer and navigates to the invoice window', async () => {
    const { onClose } = renderDrawer();
    await ready();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByText('invoicePreviewOpen'));
    await act(async () => { vi.advanceTimersByTime(400); });
    vi.useRealTimers();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('current-path')).toHaveTextContent('/sales-invoice/INV1');
  });

  it('is also offered by the error state, and navigates', async () => {
    stubApi({ recordOk: false });
    const { onClose } = renderDrawer({ spec: 'purchase-invoice', recordId: 'PINV1' });
    fireEvent.click(await screen.findByTestId('invoice-preview-drawer-open'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('current-path')).toHaveTextContent('/purchase-invoice/PINV1');
  });
});

describe('InvoicePreviewDrawer — closing and keyboard', () => {
  it('closes with Escape', async () => {
    const { onClose } = renderDrawer();
    await ready();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes with Escape while still loading', () => {
    mockApiFetch.mockImplementation(() => new Promise(() => {}));
    const { onClose } = renderDrawer();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('ignores an Escape that an inner control already consumed', async () => {
    const { onClose } = renderDrawer();
    await ready();
    const consume = (e) => e.preventDefault();
    window.addEventListener('keydown', consume, true);
    fireEvent.keyDown(window, { key: 'Escape' });
    window.removeEventListener('keydown', consume, true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes only the top layer: a modal the preview opened keeps Escape to itself', async () => {
    const { onClose } = renderDrawer();
    await ready();
    const extra = document.createElement('div');
    screen.getByTestId('invoice-preview-drawer').appendChild(extra);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    extra.remove();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not react to focus living outside the drawer (another layer owns the key)', async () => {
    const { onClose } = renderDrawer();
    await ready();
    screen.getByTestId('opener').focus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes with the ✕ button (after its exit animation)', async () => {
    const { onClose } = renderDrawer();
    await ready();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByLabelText('close'));
    await act(async () => { vi.advanceTimersByTime(400); });
    vi.useRealTimers();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes with a click on the backdrop', async () => {
    const { onClose } = renderDrawer();
    await ready();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByTestId('generic-preview-modal').parentElement);
    await act(async () => { vi.advanceTimersByTime(400); });
    vi.useRealTimers();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the error state closes with ✕ and with its backdrop', async () => {
    stubApi({ recordOk: false });
    const { onClose } = renderDrawer();
    await screen.findByRole('alert');
    fireEvent.click(screen.getByTestId('invoice-preview-drawer-close'));
    fireEvent.click(screen.getByTestId('invoice-preview-drawer-fallback'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('takes focus on open and keeps Tab inside the drawer', async () => {
    renderDrawer();
    expect(screen.getByTestId('invoice-preview-drawer')).toHaveFocus();
    await ready();
    const dialog = screen.getByTestId('invoice-preview-drawer');
    const focusables = dialog.querySelectorAll('button:not([disabled])');
    expect(focusables.length).toBeGreaterThan(1);
    focusables[focusables.length - 1].focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(focusables[0]);
  });

  it('gives focus back to the control that opened it when it closes', () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <MemoryRouter>
          <button type="button" data-testid="link" onClick={() => setOpen(true)}>link</button>
          {open && <InvoicePreviewDrawer spec="sales-invoice" recordId="INV1" apiBaseUrl="/sws/neo/remittance" onClose={() => setOpen(false)} />}
        </MemoryRouter>
      );
    }
    render(<Host />);
    const link = screen.getByTestId('link');
    link.focus();
    fireEvent.click(link);
    expect(screen.getByTestId('invoice-preview-drawer')).toHaveFocus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('invoice-preview-drawer')).toBeNull();
    expect(link).toHaveFocus();
  });
});
