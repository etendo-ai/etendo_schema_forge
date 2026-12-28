/**
 * @covers tools/app-shell/src/windows/custom/shared/printableSources.js
 * @covers tools/app-shell/vite-plugins/printables-publish.js
 * @covers tools/app-shell/src/windows/custom/shared/useInvoicePdf.js
 * @covers tools/app-shell/src/windows/custom/shared/useQuotationPdf.js
 * @covers tools/app-shell/src/windows/custom/shared/documentPdf.js
 * @covers tools/app-shell/src/windows/custom/goods-shipment/useShipmentPdf.js
 * @covers tools/app-shell/src/windows/custom/return-to-vendor-shipment/useReturnToVendorPdf.js
 * @covers tools/app-shell/src/windows/custom/return-material-receipt/useReturnReceiptPdf.js
 *
 * Java consumes the published manifest. The report service reads the same
 * layout, CSS, helpers and labels, independent of browser-supplied definitions.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));

vi.mock('@etendo-ai/app-shell-core/auth/api', () => ({ apiFetch: apiFetchMock }));

import { buildOrderData } from '../documentPdf.js';
import { buildPrintable } from '../../../../../../../templates/reports/printables.js';
import enUS from '@/locales/en_US.json';
import {
  buildInvoiceData, buildInvoicePdfLabels, selectInvoiceFiscalQr, INVOICE_PDF_HEADER_EXTRA_PROPERTIES,
} from '../useInvoicePdf.js';
import { buildSalesOrderPdfLabels } from '../useOrderPdf.js';
import { buildPurchaseOrderPdfLabels } from '../usePurchaseOrderPdf.js';
import { buildQuotationData, buildQuotationPdfLabels } from '../useQuotationPdf.js';
import {
  PRINTABLE_DOCUMENTS,
  HELPER_PLACEHOLDERS,
  PRINTABLE_MANIFEST_VERSION,
  buildPrintableManifest,
} from '../printableSources.js';
import * as printableSources from '../printableSources.js';
import { buildAllManifests } from '../../../../../vite-plugins/printables-publish.js';
import {
  buildShipmentData, generateShipmentPdf, getShipmentPdfLabels,
} from '../../goods-shipment/useShipmentPdf.js';
import {
  buildReturnToVendorData, generateReturnToVendorPdf, getReturnToVendorPdfLabels,
} from '../../return-to-vendor-shipment/useReturnToVendorPdf.js';
import {
  buildReceiptData, generateReturnReceiptPdf, getReturnReceiptPdfLabels,
} from '../../return-material-receipt/useReturnReceiptPdf.js';

/** A tiny dictionary per locale; a key missing from it falls back to the key, as useUI does. */
const DICTIONARIES = {
  es_ES: { genericLabels: { invoicePdfTitle: 'Factura', orderPdfTitle: 'Pedido', invoicePdfTax: 'Impuestos' } },
  en_US: { genericLabels: { invoicePdfTitle: 'Invoice', orderPdfTitle: 'Order', invoicePdfTax: 'Taxes' } },
};

/** The backend's substitution, written the way the placeholders document it. */
function fillHelpers(manifest, { thousandsSeparator, decimalSeparator, rateDecimals }) {
  const p = manifest.helperPlaceholders;
  return manifest.helpers
    .split(JSON.stringify(p.thousandsSeparator)).join(JSON.stringify(thousandsSeparator))
    .split(JSON.stringify(p.decimalSeparator)).join(JSON.stringify(decimalSeparator))
    .split(p.rateDecimals).join(String(rateDecimals));
}

function captureServerPayload(data) {
  return buildPrintable({ kind: 'document', spec: 'sales-invoice', format: 'pdf', locale: 'es_ES' },
    { documentData: [data] });
}

const LABEL_BUILDERS = {
  'sales-invoice': buildInvoicePdfLabels,
  'sales-order': buildSalesOrderPdfLabels,
  'purchase-order': buildPurchaseOrderPdfLabels,
  'sales-quotation': buildQuotationPdfLabels,
};

describe('published printable manifest = the report service renderer payload', () => {
  beforeEach(() => apiFetchMock.mockReset());

  it('carries the server template, css and chrome options byte for byte', async () => {
    const sent = captureServerPayload({ rateDecimals: 2 });
    const manifest = buildPrintableManifest('sales-invoice', DICTIONARIES);

    expect(manifest.template.content).toBe(sent.template.content);
    expect(manifest.template.engine).toBe(sent.template.engine);
    expect(manifest.template.recipe).toBe(sent.template.recipe);
    expect(manifest.template.chrome).toEqual(sent.template.chrome);
    expect(manifest.css).toBe(sent.data.css);
  });

  it.each([
    [2, { thousandsSeparator: '.', decimalSeparator: ',' }],
    [6, { thousandsSeparator: '.', decimalSeparator: ',' }],
  ])('reproduces the server helpers once its placeholders are filled (rateDecimals=%s)', async (rateDecimals, seps) => {
    // The report service bakes the instance separators (defaults until /currency-format loads)
    // and the exchange-rate precision into the string; the manifest leaves them as tokens.
    const sent = captureServerPayload({ rateDecimals });
    const manifest = buildPrintableManifest('sales-invoice', DICTIONARIES);

    expect(fillHelpers(manifest, { ...seps, rateDecimals })).toBe(sent.template.helpers);
  });

  it('leaves no placeholder behind and carries each one at least once', () => {
    const manifest = buildPrintableManifest('sales-invoice', DICTIONARIES);
    for (const token of Object.values(HELPER_PLACEHOLDERS)) {
      expect(manifest.helpers).toContain(token);
    }
    const filled = fillHelpers(manifest, { thousandsSeparator: ' ', decimalSeparator: '.', rateDecimals: 3 });
    expect(filled).not.toMatch(/@@SF_[A-Z_]+@@/);
    expect(filled).toContain('__groupEsEs(num, 3, 3)');
  });

  it.each(Object.keys(LABEL_BUILDERS))('publishes, per locale, the labels the browser builds for %s', (document) => {
    const manifest = buildPrintableManifest(document, DICTIONARIES);
    for (const [locale, dictionary] of Object.entries(DICTIONARIES)) {
      const ui = (key) => dictionary.genericLabels[key] ?? key;
      expect(manifest.labels[locale]).toEqual(LABEL_BUILDERS[document](ui));
    }
  });

  it('labels an unknown key with the key itself, exactly like useUI', () => {
    const manifest = buildPrintableManifest('sales-invoice', { es_ES: { genericLabels: {} } });
    expect(manifest.labels.es_ES.title).toBe('invoicePdfTitle');
  });

  it('refuses a document it does not publish', () => {
    expect(() => buildPrintableManifest('goods-receipt', DICTIONARIES)).toThrow(/Unknown printable document/);
  });
});

describe('printables-publish plugin', () => {
  it('emits one manifest per published document, stamped with the build instant', () => {
    const manifests = buildAllManifests(printableSources, DICTIONARIES, 1234);

    expect(Object.keys(manifests).sort()).toEqual(
      Object.keys(PRINTABLE_DOCUMENTS).map((d) => `${d}.json`).sort(),
    );
    const invoice = manifests['sales-invoice.json'];
    expect(invoice.manifestVersion).toBe(PRINTABLE_MANIFEST_VERSION);
    expect(invoice.document).toBe('sales-invoice');
    expect(invoice.family).toBe('commercial');
    expect(invoice.builtAt).toBe(1234);
    expect(Object.keys(invoice.labels).sort()).toEqual(['en_US', 'es_ES']);
  });
});

/** Serves a fixture to the builder's three reads: header, lines, session. */
function serveFixture(header, lines, session) {
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation((url) => {
    const u = String(url);
    const isLines = u.includes('parentId=');
    const isHeader = !isLines && !u.endsWith('/session');
    const body = isHeader ? { response: { data: [header] } }
      : isLines ? { response: { data: lines } } : { response: { data: session } };
    return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  });
}

/**
 * The data half of the server render is a Java port (com.etendoerp.go SalesInvoicePrintableData).
 * This fixture is mirrored, input and expected output, by PrintableDataTest
 * ("the same data as buildInvoiceData for the shared fixture"): change buildInvoiceData's shape and
 * this test fails here; then update the Java port and its copy of the fixture in the same change.
 */
describe('buildInvoiceData — the shared parity fixture of the server-side port', () => {
  const HEADER = {
    documentNo: 'INV-001', grandTotalAmount: 121, summedLineAmount: 100,
    'businessPartner$_identifier': 'ACME Corp', 'currency$_identifier': 'EUR',
    invoiceDate: '2026-10-30', 'paymentMethod$_identifier': 'Transfer',
    'paymentTerms$_identifier': '30 days', description: 'Thanks', etgoTotalDiscount: 0,
    bpAddress: 'Main St 1',
  };
  const LINES = [
    { lineNo: 20, 'product$_identifier': 'Widget', productCode: 'W-1', invoicedQuantity: 2,
      unitPrice: 45, listPrice: 50, etgoDiscount: 10, 'tax$_identifier': 'IVA 21%', lineNetAmount: 90 },
    { lineNo: 10, 'product$_identifier': 'Gadget', invoicedQuantity: 1, unitPrice: 10,
      'tax$_identifier': 'IVA 21%', lineNetAmount: 10 },
  ];
  const SESSION = {
    organization: { name: 'Org SL', address1: 'Calle 1', address2: null, cityLine: '08001 - Barcelona', taxId: 'B123' },
  };

  beforeEach(() => {
    apiFetchMock.mockReset();
    apiFetchMock.mockImplementation((url) => {
      const body = String(url).includes('/header/') ? { response: { data: [HEADER] } }
        : String(url).includes('/lines') ? { response: { data: LINES } }
          : { response: { data: SESSION } };
      return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
    });
  });

  it('builds exactly the data the Java port must build', async () => {
    const data = await buildInvoiceData('INV1', '/sws/neo', 'tok');
    expect(data).toEqual({
      companyName: 'Org SL', companyAddress1: 'Calle 1', companyAddress2: null,
      companyCityLine: '08001 - Barcelona', companyTaxId: 'B123', companyLogoDataUrl: null,
      hasCustomerAddress: true, customerAddressLines: ['Main St 1'],
      documentNo: 'INV-001', currencyCode: 'EUR', invoiceDate: '2026-10-30',
      customerName: 'ACME Corp', paymentMethod: 'Transfer', paymentTerms: '30 days', notes: 'Thanks',
      lines: [
        { lineNo: 10, productCode: '—', productName: 'Gadget', quantity: 1, unitPrice: 10,
          discount: null, taxName: 'IVA 21%', lineTotal: 10 },
        { lineNo: 20, productCode: 'W-1', productName: 'Widget', quantity: 2, unitPrice: 45,
          discount: 10, taxName: 'IVA 21%', lineTotal: 90 },
      ],
      netAmount: 100, taxAmount: 21, grandTotal: 121,
      grossAmount: 110, grossSubtotal: 110, discountPerProduct: -10,
      etgoTotalDiscount: null, totalDiscountPct: null, totalDiscountAmt: null,
      hasAnyDiscount: true, hasTotalDiscount: false, verifactuQrDataUrl: null,
      ticketbaiQrDataUrl: null, ticketbaiId: null,
    });
  });

  // The browser now submits IDs only. Keep the former preview assertions at
  // the data boundary, mirrored by PrintableDataTest and used by the template.
  it.each([5, 0])('maps a %i%% line and header discount to the invoice totals', async (discount) => {
    const net = 500 * (1 - discount / 100);
    const line = { invoicedQuantity: 5, listPrice: 100, unitPrice: net / 5, etgoDiscount: discount, lineNetAmount: net };
    const header = { ...HEADER, etgoTotalDiscount: discount, summedLineAmount: net, grandTotalAmount: net };
    apiFetchMock.mockImplementation(async (url) => {
      const data = String(url).includes('/header/') ? [header] : String(url).includes('/lines') ? [line] : SESSION;
      return { ok: true, json: async () => ({ response: { data } }) };
    });
    const data = await buildInvoiceData('INV1', '/sws/neo', 'tok');
    expect(data.lines[0].discount).toBe(discount || null);
    expect(data).toMatchObject({
      grossSubtotal: discount ? 500 : null,
      hasAnyDiscount: Boolean(discount), hasTotalDiscount: Boolean(discount),
      totalDiscountPct: discount || null, totalDiscountAmt: discount ? -23.75 : null,
    });
  });

  // ETP-6598 — mirrored by PrintableDataTest's ticketbai* cases (SalesInvoicePrintableData#fiscalQr).
  it('asks NEO for the TicketBAI columns through _extraProperties, as the Java port does', async () => {
    await buildInvoiceData('INV1', '/sws/neo', 'tok');
    const headerUrl = apiFetchMock.mock.calls.map(([url]) => String(url)).find((u) => u.includes('/header/'));
    expect(headerUrl).toContain(`_extraProperties=${INVOICE_PDF_HEADER_EXTRA_PROPERTIES}`);
    expect(INVOICE_PDF_HEADER_EXTRA_PROPERTIES).toBe('tbaiUrl,tbaiIdtbai');
  });
});

describe('selectInvoiceFiscalQr — TicketBAI or Verifactu, never both (ETP-6598)', () => {
  const TBAI_URL = 'https://batuz.eus/QRTBAI/?id=TBAI-B12345678-301026-abc-237&s=F&nf=1&i=121.00&cr=007';
  const AEAT_URL = 'https://prewww2.aeat.es/wlpl/TIKE-CONT/ValidarQR?nif=B123&numserie=F1&fecha=30-10-2026&importe=121.00';

  it('picks TicketBAI, with its identifier, when the TicketBAI URL is filled', () => {
    expect(selectInvoiceFiscalQr({ tbaiUrl: TBAI_URL, tbaiIdtbai: ' TBAI-1 ' }))
      .toEqual({ mode: 'ticketbai', url: TBAI_URL, id: 'TBAI-1' });
  });

  it('prefers TicketBAI when both URLs are filled', () => {
    expect(selectInvoiceFiscalQr({ tbaiUrl: TBAI_URL, tbaiIdtbai: 'TBAI-1', etvfacQRURL: AEAT_URL }).mode)
      .toBe('ticketbai');
  });

  it('falls back to Verifactu when the TicketBAI URL is absent or blank', () => {
    expect(selectInvoiceFiscalQr({ tbaiUrl: '  ', tbaiIdtbai: 'TBAI-1', etvfacQRURL: AEAT_URL }))
      .toEqual({ mode: 'verifactu', url: AEAT_URL, id: null });
    expect(selectInvoiceFiscalQr({ etvfacQRURL: AEAT_URL }).mode).toBe('verifactu');
  });

  it('trims the Verifactu URL like the TicketBAI one', () => {
    expect(selectInvoiceFiscalQr({ etvfacQRURL: `  ${AEAT_URL}\n` }))
      .toEqual({ mode: 'verifactu', url: AEAT_URL, id: null });
  });

  it('returns null when neither URL is filled', () => {
    expect(selectInvoiceFiscalQr({ tbaiUrl: null, etvfacQRURL: '' })).toBeNull();
    expect(selectInvoiceFiscalQr(undefined)).toBeNull();
  });
});

describe('buildInvoiceData — fiscal QR data (ETP-6598)', () => {
  const TBAI_URL = 'https://batuz.eus/QRTBAI/?id=TBAI-B12345678-301026-abc-237&s=F&nf=1&i=121.00&cr=007';
  const AEAT_URL = 'https://prewww2.aeat.es/wlpl/TIKE-CONT/ValidarQR?nif=B123&numserie=F1&fecha=30-10-2026&importe=121.00';

  function mockHeader(header) {
    apiFetchMock.mockReset();
    apiFetchMock.mockImplementation((url) => {
      const body = String(url).includes('/header/') ? { response: { data: [header] } }
        : { response: { data: [] } };
      return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
    });
  }

  it('fills only the TicketBAI QR and identifier when both URLs are present', async () => {
    mockHeader({ documentNo: 'F1', tbaiUrl: TBAI_URL, tbaiIdtbai: 'TBAI-1', etvfacQRURL: AEAT_URL });
    const data = await buildInvoiceData('INV1', '/sws/neo', 'tok');
    expect(data.ticketbaiQrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(data.ticketbaiId).toBe('TBAI-1');
    expect(data.verifactuQrDataUrl).toBeNull();
  });

  it('keeps the Verifactu QR when there is no TicketBAI URL', async () => {
    mockHeader({ documentNo: 'F1', etvfacQRURL: AEAT_URL });
    const data = await buildInvoiceData('INV1', '/sws/neo', 'tok');
    expect(data.verifactuQrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(data.ticketbaiQrDataUrl).toBeNull();
    expect(data.ticketbaiId).toBeNull();
  });
});

/**
 * Same contract for the order builder (Java OrderPrintableData) and the quotation builder (Java
 * QuotationPrintableData), on the print path (no currencyData), as documentPdfRegistry.js calls them.
 * Mirrored by PrintableDataTest.
 */
describe('buildOrderData / buildQuotationData — the shared parity fixtures of the server-side ports', () => {
  it('order: builds exactly the data the Java port must build', async () => {
    serveFixture({
      documentNo: 'SO-1', grandTotalAmount: 121, summedLineAmount: 100,
      'businessPartner$_identifier': 'ACME Corp', 'currency$_identifier': 'EUR', orderDate: '2026-10-30',
      'paymentMethod$_identifier': 'Transfer', 'paymentTerms$_identifier': '30 days', description: null,
      etgoTotalDiscount: 5, bpAddress: 'Main St 1',
    }, [
      { lineNo: 10, 'product$_identifier': 'Widget', 'product$_value': 'W-1', orderedQuantity: 2,
        listPrice: 50, unitPrice: 45, discount: 10, 'tax$_identifier': 'IVA 21%', lineGrossAmount: 108.9,
        lineNetAmount: 90 },
    ], { organization: { name: 'Org SL' }, currencyStandardPrecision: 2 });

    const data = await buildOrderData('sales-order', 'SO1', '/sws/neo', 'tok', null);

    expect(data).toEqual({
      companyName: 'Org SL', companyAddress1: null, companyAddress2: null, companyCityLine: null,
      companyTaxId: null, companyLogoDataUrl: null, hasCustomerAddress: true,
      customerAddressLines: ['Main St 1'],
      documentNo: 'SO-1', currencyCode: 'EUR', invoiceDate: '2026-10-30', customerName: 'ACME Corp',
      paymentMethod: 'Transfer', paymentTerms: '30 days', notes: null,
      lines: [{ lineNo: 10, productCode: 'W-1', productName: 'Widget', quantity: 2, unitPrice: 50,
        discount: 10, taxName: 'IVA 21%', lineTotal: 108.9 }],
      netAmount: 100, taxAmount: 21, grandTotal: 121,
      grossAmount: 100, discountPerProduct: -10, etgoTotalDiscount: 5, totalDiscountAmt: -4.5,
      exchangeRate: null, orgCurrencyCode: null, orgGrandTotal: null, rateDecimals: 2,
    });
  });

  it('quotation: builds exactly the data the Java port must build', async () => {
    serveFixture({
      documentNo: 'QT-1', grandTotalAmount: 110, summedLineAmount: 100,
      'businessPartner$_identifier': 'ACME Corp', 'currency$_identifier': 'USD', orderDate: '2026-10-30',
      validUntil: '2026-11-30', etgoTotalDiscount: 0, 'partnerAddress$_identifier': 'Elm St 2',
    }, [
      { lineNo: 10, 'product$_identifier': 'Gadget', orderedQuantity: 4, unitPrice: 25,
        'tax$_identifier': 'VAT 10%', lineNetAmount: 100 },
    ], { organization: { name: 'Org SL' } });

    const data = await buildQuotationData('QT1', '/sws/neo', 'tok', null);

    expect(data).toEqual({
      companyName: 'Org SL', companyAddress1: null, companyAddress2: null, companyCityLine: null,
      companyTaxId: null, companyLogoDataUrl: null, hasCustomerAddress: true,
      customerAddressLines: ['Elm St 2'],
      documentNo: 'QT-1', currencyCode: 'USD', invoiceDate: '2026-10-30', validUntil: '2026-11-30',
      customerName: 'ACME Corp', paymentMethod: null, paymentTerms: null, notes: null,
      // Not rejected (no documentStatus CJ): no "Motivo" line. Mirrored by PrintableDataTest.
      rejectReason: null,
      lines: [{ lineNo: 10, productCode: '—', productName: 'Gadget', quantity: 4, unitPrice: 25,
        discount: null, taxName: 'VAT 10%', lineTotal: 100 }],
      netAmount: 100, taxAmount: 10, grandTotal: 110,
      grossAmount: null, discountPerProduct: null, etgoTotalDiscount: null, totalDiscountAmt: null,
      exchangeRate: null, orgCurrencyCode: null, orgGrandTotal: null, rateDecimals: 4,
    });
  });
});

/**
 * The movement family uses the same server template on both render paths. The data fixtures are mirrored by PrintableDataTest's
 * movement tests (the Java MovementPrintableData ports).
 */
describe('movement printables — manifest matches the private renderer, and the shared data fixtures', () => {
  const HEADER = {
    documentNo: 'MV-1', movementDate: '2026-10-30', 'businessPartner$_identifier': 'ACME Corp',
    'warehouse$_identifier': 'Main WH', description: 'Fragile', 'partnerAddress$_identifier': 'Elm St 2',
    'salesOrder$_identifier': 'SO-7 - 30-10-2026', documentStatus: 'CO', 'documentStatus$_identifier': 'Completed',
    sourceReceiptDocNo: 'GR-3', sourceShipmentDocNo: 'GS-4',
    issuerOrg: { name: 'Org SL', address1: 'Calle 1', cityLine: '08001 - Barcelona', taxId: 'B123' },
  };
  const LINES = [
    { lineNo: 20, 'product$_identifier': 'Widget', 'product$_value': 'W-1', movementQuantity: 2, orderLineQty: 3, orderQuantity: 5 },
    { lineNo: 10, 'product$_identifier': 'Gadget', movementQuantity: 1.5 },
  ];
  const COMPANY = {
    companyName: 'Org SL', companyAddress1: 'Calle 1', companyAddress2: null,
    companyCityLine: '08001 - Barcelona', companyTaxId: 'B123', companyLogoDataUrl: null,
  };
  const ui = (key) => key;

  it.each([
    ['goods-shipment', generateShipmentPdf, getShipmentPdfLabels],
    ['return-to-vendor-shipment', generateReturnToVendorPdf, getReturnToVendorPdfLabels],
    ['return-material-receipt', generateReturnReceiptPdf, getReturnReceiptPdfLabels],
  ])('%s: the manifest carries the server template, css, helpers, chrome and labels', async (document, generate, labelsOf) => {
    apiFetchMock.mockResolvedValueOnce(new Response('%PDF', { headers: { 'Content-Type': 'application/pdf' } }));
    await generate('MV1', '/sws/neo/' + document, 'tok', labelsOf(ui));
    const [path, init] = apiFetchMock.mock.calls.at(-1);
    expect(path).toBe('/api/reports/printables');
    const request = JSON.parse(init.body);
    expect(request).toEqual({
      kind: 'document', format: 'pdf', locale: expect.any(String), spec: document, recordIds: ['MV1'],
    });
    const sent = buildPrintable({ ...request, locale: 'en_US' }, { documentData: [HEADER] });
    const manifest = buildPrintableManifest(document, { en_US: enUS });
    expect(manifest.family).toBe('movement');
    expect(manifest.template.content).toBe(sent.template.content);
    expect(manifest.template.chrome).toEqual(sent.template.chrome);
    expect(manifest.css).toBe(sent.data.css);
    expect(manifest.helpers).toBe(sent.template.helpers);
    expect(manifest.labels.en_US).toEqual(sent.data.labels);
  });

  it('shipment: builds exactly the data the Java port must build', async () => {
    serveFixture(HEADER, LINES, {});
    expect(await buildShipmentData('MV1', '/sws/neo', 'tok')).toEqual({
      ...COMPANY, documentNo: 'MV-1', documentStatusLabel: 'Completed', documentStatusClass: 'status-co',
      movementDate: '2026-10-30', customerName: 'ACME Corp', customerAddressLines: ['Elm St 2'],
      warehouse: 'Main WH', salesOrderRef: 'SO-7', notes: 'Fragile',
      lines: [
        { lineNo: 1, productCode: '1', productName: 'Gadget', orderedQty: 0, deliveredQty: 1.5 },
        { lineNo: 2, productCode: 'W-1', productName: 'Widget', orderedQty: 3, deliveredQty: 2 },
      ],
    });
  });

  it('return to vendor: builds exactly the data the Java port must build', async () => {
    serveFixture(HEADER, LINES, {});
    expect(await buildReturnToVendorData('MV1', '/sws/neo', 'tok')).toEqual({
      ...COMPANY, documentNo: 'MV-1', movementDate: '2026-10-30', customerName: 'ACME Corp',
      customerAddressLines: ['Elm St 2'], warehouse: 'Main WH', sourceReceiptRef: 'GR-3', notes: 'Fragile',
      lines: [
        { lineNo: 1, productCode: '1', productName: 'Gadget', returnedQty: 1.5, originalQty: 0 },
        { lineNo: 2, productCode: 'W-1', productName: 'Widget', returnedQty: 2, originalQty: 5 },
      ],
    });
  });

  it('return receipt: builds exactly the data the Java port must build', async () => {
    serveFixture(HEADER, LINES, {});
    expect(await buildReceiptData('MV1', '/sws/neo', 'tok')).toEqual({
      ...COMPANY, documentNo: 'MV-1', movementDate: '2026-10-30', customerName: 'ACME Corp',
      customerAddressLines: ['Elm St 2'], warehouse: 'Main WH', sourceShipmentRef: 'GS-4', notes: 'Fragile',
      lines: [
        { lineNo: 1, productCode: '1', productName: 'Gadget', returnedQty: 1.5 },
        { lineNo: 2, productCode: 'W-1', productName: 'Widget', returnedQty: 2 },
      ],
    });
  });
});
