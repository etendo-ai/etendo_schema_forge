// @covers tools/app-shell/src/windows/custom/return-to-vendor-shipment/useReturnToVendorPdf.js
// Mocks must come before imports (Vitest hoisting)

vi.mock('@/i18n', () => ({
  useUI: () => (key) => key,
}));

const mockRenderPdf = vi.fn(() => Promise.resolve(new Blob(['%PDF'], { type: 'application/pdf' })));

const attachments = vi.hoisted(() => ({
  fetchMainAttachment: vi.fn(),
  fetchAttachmentBlob: vi.fn(),
  fetchBrandingUpdated: vi.fn(),
}));
vi.mock('@/components/copilot/ocr/listAttachments', () => attachments);

const mockFetchJson = vi.fn();
const mockFetchAll = vi.fn();
const mockFetchOptionalJson = vi.fn();
const mockFetchLocationAddress = vi.fn(() => Promise.resolve(null));
const mockFetchImageDataUrl = vi.fn(() => Promise.resolve(null));
const mockBuildLocationAddressLines = vi.fn(() => []);

vi.mock('../../shared/pdfUtils.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    RETURN_DOC_HELPERS: '',
    COMMON_PDF_CSS: '',
    fetchJson: (...args) => mockFetchJson(...args),
    fetchAll: (...args) => mockFetchAll(...args),
    fetchOptionalJson: (...args) => mockFetchOptionalJson(...args),
    fetchLocationAddress: (...args) => mockFetchLocationAddress(...args),
    fetchImageDataUrl: (...args) => mockFetchImageDataUrl(...args),
    buildLocationAddressLines: (...args) => mockBuildLocationAddressLines(...args),
  };
});

vi.mock('@etendo-ai/app-shell-core/auth/api', () => ({
  apiFetch: async (url, opts) => {
    const pdf = await mockRenderPdf(url, JSON.parse(opts.body));
    return { ok: true, headers: new Headers({ 'Content-Type': 'application/pdf' }), blob: async () => pdf };
  },
}));

import { buildPrintable } from '../../../../../../../templates/reports/printables.js';
import { buildClientPdfBlob } from '../../shared/documentPdfRegistry.js';
import { renderHook, waitFor } from '@testing-library/react';
import {
  useReturnToVendorPdf, buildReturnToVendorData,
  getReturnToVendorPdfLabels,
  generateReturnToVendorPdf,
} from '../useReturnToVendorPdf.js';

const HEADER_STUB = {
  documentNo: 'RTV-001',
  movementDate: '2025-03-10',
  'businessPartner$_identifier': 'Vendor A',
  issuerOrg: { name: 'My Company' },
};

// ── getReturnToVendorPdfLabels ────────────────────────────────────────────────

describe('getReturnToVendorPdfLabels', () => {
  const ui = (key) => key;

  it('returns an object with all expected label keys', () => {
    const labels = getReturnToVendorPdfLabels(ui);
    expect(labels).toHaveProperty('title', 'returnToVendorPdfTitle');
    expect(labels).toHaveProperty('taxId', 'invoicePdfTaxId');
    expect(labels).toHaveProperty('page', 'invoicePdfPage');
    expect(labels).toHaveProperty('issuerSection', 'shipmentPdfIssuerSection');
    expect(labels).toHaveProperty('deliverySection', 'shipmentPdfDeliverySection');
    expect(labels).toHaveProperty('sourceReceipt', 'returnToVendorPdfSourceReceipt');
    expect(labels).toHaveProperty('date', 'shipmentPdfDate');
    expect(labels).toHaveProperty('warehouse', 'shipmentPdfWarehouse');
    expect(labels).toHaveProperty('colCode', 'invoicePdfColCode');
    expect(labels).toHaveProperty('colDescription', 'invoicePdfColDescription');
    expect(labels).toHaveProperty('colReturned', 'returnToVendorPdfColReturned');
    expect(labels).toHaveProperty('colOriginalQty', 'returnToVendorPdfColOriginalQty');
    expect(labels).toHaveProperty('notes', 'invoicePdfNotes');
    // ETP-4939 — the shared MOVEMENT_TEMPLATE_SIGNATURE fragment (which the
    // template must compose, see below) reads these two label keys.
    expect(labels).toHaveProperty('signatureReceiver', 'shipmentPdfSignatureReceiver');
    expect(labels).toHaveProperty('signatureDate', 'shipmentPdfSignatureDate');
  });

  it('each value is a string when ui is a passthrough', () => {
    const labels = getReturnToVendorPdfLabels(ui);
    for (const value of Object.values(labels)) {
      expect(typeof value).toBe('string');
    }
  });

  it('maps values through the provided ui translator', () => {
    const t = (key) => `[${key}]`;
    const labels = getReturnToVendorPdfLabels(t);
    expect(labels.title).toBe('[returnToVendorPdfTitle]');
  });

  // ETP-4939 — pre-ETP-4034 regression: the label used to be named `signatureIssuer`
  // and pointed at the wrong placeholder. It must stay named `signatureReceiver`,
  // matching the sibling hooks (useShipmentPdf, useReturnReceiptPdf) and the
  // {{labels.signatureReceiver}} placeholder in MOVEMENT_TEMPLATE_SIGNATURE.
  it('does NOT resurrect the legacy signatureIssuer key', () => {
    const labels = getReturnToVendorPdfLabels(ui);
    expect(labels).not.toHaveProperty('signatureIssuer');
    expect(labels).toHaveProperty('signatureReceiver');
  });
});

// ── useReturnToVendorPdf ──────────────────────────────────────────────────────

describe('useReturnToVendorPdf', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchJson.mockResolvedValue(HEADER_STUB);
    mockFetchAll.mockResolvedValue([]);
    mockFetchOptionalJson.mockResolvedValue(null);
    mockFetchLocationAddress.mockResolvedValue(null);
    mockFetchImageDataUrl.mockResolvedValue(null);
    mockBuildLocationAddressLines.mockReturnValue([]);
    mockRenderPdf.mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
  });

  it.each([
    { state: 'current', uploadedAt: '2026-08-24T11:00:00Z', reuse: true },
    { state: 'stale', uploadedAt: '2026-08-24T09:00:00Z', reuse: false },
  ])('respects a $state marked attachment for a completed vendor return', async ({ uploadedAt, reuse }) => {
    global.URL.createObjectURL = vi.fn(() => 'blob:vendor-return');
    global.URL.revokeObjectURL = vi.fn();
    const apiBaseUrl = '/sws/neo/return-to-vendor-shipment';
    const cache = { tableName: 'M_InOut', storeCondition: true, recordUpdated: '2026-08-24T10:00:00Z' };
    const cached = new Blob(['%PDF-cached'], { type: 'application/pdf' });
    const fresh = new Blob(['%PDF-fresh'], { type: 'application/pdf' });
    attachments.fetchMainAttachment.mockResolvedValue({ id: 'att-1', uploadedAt });
    attachments.fetchBrandingUpdated.mockResolvedValue(null);
    attachments.fetchAttachmentBlob.mockResolvedValue(cached);
    mockRenderPdf.mockResolvedValue(fresh);

    const { result } = renderHook(() => useReturnToVendorPdf('RTV1', apiBaseUrl, 'tok', cache));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(attachments.fetchMainAttachment).toHaveBeenCalledWith({
      token: 'tok', tableName: 'M_InOut', recordId: 'RTV1', apiBaseUrl,
    });
    expect(result.current.pdfBlob).toBe(reuse ? cached : fresh);
    expect(attachments.fetchAttachmentBlob).toHaveBeenCalledTimes(reuse ? 1 : 0);
    expect(mockRenderPdf).toHaveBeenCalledTimes(reuse ? 0 : 1);
    if (!reuse) {
      expect(mockRenderPdf).toHaveBeenCalledWith('/api/reports/printables', expect.objectContaining({
        kind: 'document', spec: 'return-to-vendor-shipment', format: 'pdf', recordIds: ['RTV1'],
      }));
    }
  });

  it('returns initial state with nulls and loading false when shipmentId is null', () => {
    const { result } = renderHook(() => useReturnToVendorPdf(null, '/api/return-to-vendor', 'tok'));
    expect(result.current.pdfUrl).toBeNull();
    expect(result.current.pdfBlob).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('sets loading to true immediately when shipmentId is provided', () => {
    const { result } = renderHook(() =>
      useReturnToVendorPdf('rtv-1', '/api/return-to-vendor', 'tok'),
    );
    expect(result.current.loading).toBe(true);
  });

  it('resolves pdfBlob and pdfUrl after async completes', async () => {
    global.URL.createObjectURL = vi.fn(() => 'blob:http://localhost/test');
    global.URL.revokeObjectURL = vi.fn();

    const { result } = renderHook(() =>
      useReturnToVendorPdf('rtv-1', '/api/return-to-vendor', 'tok'),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.pdfBlob).toBeInstanceOf(Blob);
    expect(result.current.pdfUrl).toBe('blob:http://localhost/test');
  });
});

// The reference builder must emit the shared customer fields consumed by the movement layout.
describe('useReturnToVendorPdf — data passed to the shared parties template (bug 2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchJson.mockResolvedValue(HEADER_STUB);
    mockFetchAll.mockResolvedValue([]);
    mockFetchOptionalJson.mockResolvedValue(null);
    mockFetchLocationAddress.mockResolvedValue(null);
    mockFetchImageDataUrl.mockResolvedValue(null);
    mockBuildLocationAddressLines.mockReturnValue(['Calle Falsa 123', '28080 Madrid']);
    mockRenderPdf.mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
    global.URL.createObjectURL = vi.fn(() => 'blob:http://localhost/test');
    global.URL.revokeObjectURL = vi.fn();
  });

  async function renderAndGetRenderPdfData() {
    const { result } = renderHook(() =>
      useReturnToVendorPdf('rtv-1', '/api/return-to-vendor', 'tok'),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockRenderPdf).toHaveBeenCalledTimes(1);
    const record = await buildReturnToVendorData('RTV1', '/sws/neo', 'tok');
    return buildPrintable(mockRenderPdf.mock.calls[0][1], { documentData: [record] }).data;
  }

  it('populates data.customerName from the vendor business-partner identifier', async () => {
    const data = await renderAndGetRenderPdfData();
    expect(data.customerName).toBe('Vendor A');
  });

  it('populates data.customerAddressLines from the vendor location', async () => {
    const data = await renderAndGetRenderPdfData();
    expect(data.customerAddressLines).toEqual(['Calle Falsa 123', '28080 Madrid']);
  });

  it('does NOT emit vendorName / vendorAddressLines (the shared template never reads them)', async () => {
    const data = await renderAndGetRenderPdfData();
    expect(data).not.toHaveProperty('vendorName');
    expect(data).not.toHaveProperty('vendorAddressLines');
  });

  it('includes labels.deliverySection so the DESTINATARIO card eyebrow renders', async () => {
    const data = await renderAndGetRenderPdfData();
    expect(data.labels.deliverySection).toEqual(expect.any(String));
    expect(data.labels.deliverySection).not.toBe('shipmentPdfDeliverySection');
  });
});

// ── ETP-4939 regression: signature section missing from the template (bug 1) ──
//
// The signature fragment was dropped in a pre-ETP-4034 commit; the sibling hooks
// (useShipmentPdf, useReturnReceiptPdf) both compose MOVEMENT_TEMPLATE_SIGNATURE
// into their TEMPLATE, this one does not. Inspect the actual `content` string
// handed to renderPdf — the compiled TEMPLATE — rather than trusting that a label
// existing means it is used somewhere.
describe('useReturnToVendorPdf — TEMPLATE must compose the shared signature fragment (bug 1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchJson.mockResolvedValue(HEADER_STUB);
    mockFetchAll.mockResolvedValue([]);
    mockFetchOptionalJson.mockResolvedValue(null);
    mockFetchLocationAddress.mockResolvedValue(null);
    mockFetchImageDataUrl.mockResolvedValue(null);
    mockBuildLocationAddressLines.mockReturnValue([]);
    mockRenderPdf.mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
    global.URL.createObjectURL = vi.fn(() => 'blob:http://localhost/test');
    global.URL.revokeObjectURL = vi.fn();
  });

  it('the rendered content includes the doc-signature block', async () => {
    const { result } = renderHook(() =>
      useReturnToVendorPdf('rtv-1', '/api/return-to-vendor', 'tok'),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    const { content } = buildPrintable(mockRenderPdf.mock.calls[0][1], { documentData: [HEADER_STUB] }).template;
    expect(content).toContain('doc-signature');
  });

  it('the rendered content references {{labels.signatureReceiver}}', async () => {
    const { result } = renderHook(() =>
      useReturnToVendorPdf('rtv-1', '/api/return-to-vendor', 'tok'),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    const { content } = buildPrintable(mockRenderPdf.mock.calls[0][1], { documentData: [HEADER_STUB] }).template;
    expect(content).toContain('{{labels.signatureReceiver}}');
  });

  it('the rendered content references {{labels.signatureDate}}', async () => {
    const { result } = renderHook(() =>
      useReturnToVendorPdf('rtv-1', '/api/return-to-vendor', 'tok'),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    const { content } = buildPrintable(mockRenderPdf.mock.calls[0][1], { documentData: [HEADER_STUB] }).template;
    expect(content).toContain('{{labels.signatureDate}}');
  });
});


// Standalone downloads and batch printing go through the same record-authorized route.
describe('return-to-vendor-shipment authenticated print', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRenderPdf.mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
  });

  it('requests the document by ID with no caller-provided template or data', async () => {
    const pdf = await generateReturnToVendorPdf('RTV1', '/api/return-to-vendor-shipment', 'tok');
    expect(pdf.type).toBe('application/pdf');
    expect(mockRenderPdf).toHaveBeenCalledWith('/api/reports/printables', {
      kind: 'document', spec: 'return-to-vendor-shipment', format: 'pdf', recordIds: ['RTV1'], locale: 'es_ES',
    });
    expect(mockFetchJson).not.toHaveBeenCalled();
  });

  it('renders the signature and shared movement helpers from the trusted layout', async () => {
    await generateReturnToVendorPdf('RTV1', '/api/return-to-vendor-shipment', 'tok');
    const request = mockRenderPdf.mock.calls[0][1];
    const { template } = buildPrintable(request, { documentData: [HEADER_STUB] });
    expect(template.content).toContain('doc-signature');
    expect(template.helpers).toContain('function fmt(');
  });

  it('batches IDs in order into one server-rendered PDF', async () => {
    await buildClientPdfBlob({ windowName: 'return-to-vendor-shipment', documentIds: ['D1', 'D2'], token: 'tok' });
    expect(mockRenderPdf).toHaveBeenCalledTimes(1);
    const request = mockRenderPdf.mock.calls[0][1];
    expect(request.recordIds).toEqual(['D1', 'D2']);
    const { template, data } = buildPrintable(request, { documentData: [{ documentNo: 'A' }, { documentNo: 'B' }] });
    expect(template.content).toContain('break-before:page');
    expect(data.documents.map(doc => doc.documentNo)).toEqual(['A', 'B']);
  });

  it('reports a failed request without disclosing the server response', async () => {
    mockRenderPdf.mockRejectedValueOnce(new Error('private response'));
    await expect(generateReturnToVendorPdf('RTV1', '/api/return-to-vendor-shipment', 'tok'))
      .rejects.toThrow('reportServiceUnavailable');
  });
});
