// @covers tools/app-shell/src/lib/printables.js
// A hook requests only a record ID and an optional conversion display flag.
// The JS reference builders mirror the trusted data provided by NEO. Use
// them independently to check that the template retains the document currency.
vi.mock('@/i18n', () => ({
  useUI: () => (key) => key,
}));

import { renderHook, waitFor } from '@testing-library/react';
import { useOrderPdf } from '../useOrderPdf.js';
import { usePurchaseOrderPdf } from '../usePurchaseOrderPdf.js';
import { useInvoicePdf, buildInvoiceData } from '../useInvoicePdf.js';
import { useQuotationPdf, buildQuotationData } from '../useQuotationPdf.js';
import { resolveDocumentCurrencyCode, buildOrderData } from '../documentPdf.js';
import { installDocumentPdfFetchMock } from './testUtils/documentPdfNetworkMock.js';

import { buildPrintable } from '../../../../../../../templates/reports/printables.js';
import esES from '@/locales/es_ES.json';

const TOKEN = 'tok';
const DOC_CURRENCY = 'USD';
const ORG_CURRENCY = 'EUR';

// Deliberately different from DOC_CURRENCY — see the file header.
const CURRENCY_DATA = { orgCurrencyCode: ORG_CURRENCY, exchangeRate: 1.1 };

/**
 * One entry per commercial document. `hook` is invoked with the record id and
 * receives `currencyData` where the signature accepts it (the invoice's does
 * not — its template has no conversion row).
 */
const DOCUMENTS = [
  {
    name: 'sales-order',
    apiBase: 'https://api.example/sws/neo/sales-order',
    headerPath: '/sales-order/header/',
    linesPath: '/sales-order/lines',
    header: { documentNo: 'SO-1', grandTotalAmount: 121, summedLineAmount: 100 },
    lines: [{ lineNo: 1, orderedQuantity: 1, listPrice: 100, lineGrossAmount: 121 }],
    hook: (id, base) => useOrderPdf(id, base, TOKEN, CURRENCY_DATA),
  },
  {
    name: 'purchase-order',
    apiBase: 'https://api.example/sws/neo/purchase-order',
    headerPath: '/purchase-order/header/',
    linesPath: '/purchase-order/lines',
    header: { documentNo: 'PO-1', grandTotalAmount: 121, summedLineAmount: 100 },
    lines: [{ lineNo: 1, orderedQuantity: 1, listPrice: 100, lineGrossAmount: 121 }],
    hook: (id, base) => usePurchaseOrderPdf(id, base, TOKEN, CURRENCY_DATA),
  },
  {
    name: 'sales-invoice',
    apiBase: 'https://api.example/sws/neo/sales-invoice',
    headerPath: '/sales-invoice/header/',
    linesPath: '/sales-invoice/lines',
    header: { documentNo: 'INV-1', grandTotalAmount: 121, summedLineAmount: 100 },
    lines: [{ lineNo: 1, invoicedQuantity: 1, unitPrice: 100, lineNetAmount: 100 }],
    hook: (id, base) => useInvoicePdf(id, base, TOKEN),
  },
  {
    name: 'sales-quotation',
    apiBase: 'https://api.example/sws/neo/sales-quotation',
    headerPath: '/sales-quotation/quotation/',
    linesPath: '/sales-quotation/quotationLine',
    header: { documentNo: 'QUO-1', grandTotalAmount: 121, summedLineAmount: 100 },
    lines: [{ lineNo: 1, orderedQuantity: 1, unitPrice: 100, lineNetAmount: 100 }],
    hook: (id, base) => useQuotationPdf(id, base, TOKEN, CURRENCY_DATA),
  },
];

describe('resolveDocumentCurrencyCode (ETP-5125)', () => {
  it('returns the ISO code NEO exposes for the currency foreignKey', () => {
    expect(resolveDocumentCurrencyCode({ 'currency$_identifier': DOC_CURRENCY })).toBe(DOC_CURRENCY);
  });

  it.each([
    ['the field is missing', {}],
    ['the field is empty', { 'currency$_identifier': '' }],
    ['the header is null', null],
    ['the header is undefined', undefined],
  ])('returns null when %s', (_desc, header) => {
    expect(resolveDocumentCurrencyCode(header)).toBeNull();
  });

  // No fallback to session.currencyCode on purpose: printing the organization's
  // currency on a foreign-currency document states the wrong one.
  it('never falls back to the raw internal currency id', () => {
    expect(resolveDocumentCurrencyCode({ currency: '100' })).toBeNull();
  });
});

describe.each(DOCUMENTS)('$name printable — document currency (ETP-5125)', (doc) => {
  let printableRequests;
  let originalFetch;

  beforeEach(() => {
    printableRequests = [];
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function renderPdfFor(header) {
    installDocumentPdfFetchMock({
      headerPath: doc.headerPath,
      linesPath: doc.linesPath,
      header,
      lines: doc.lines,
      printableRequests,
      session: { currencyCode: ORG_CURRENCY },
    });
    return renderHook(() => doc.hook('REC1', doc.apiBase));
  }

  async function renderAndGetData(header) {
    const { result } = renderPdfFor(header);
    await waitFor(() => {
      expect(printableRequests).toHaveLength(1);
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.error).toBeNull();
    const [request] = printableRequests;
    expect(request).toEqual({
      kind: 'document', format: 'pdf', spec: doc.name, recordIds: ['REC1'], locale: 'es_ES',
      ...(doc.name !== 'sales-invoice' && { showExchangeRate: true }),
    });
    expect(globalThis.fetch.mock.calls.map(([url]) => url)).toEqual([
      expect.stringContaining('/doctemplateconfig?'), '/api/reports/printables',
    ]);
    const params = ['REC1', '/sws/neo', TOKEN];
    const data = doc.name === 'sales-invoice' ? await buildInvoiceData(...params)
      : doc.name === 'sales-quotation' ? await buildQuotationData(...params, CURRENCY_DATA)
        : await buildOrderData(doc.name, ...params, CURRENCY_DATA);
    return buildPrintable(request, { documentData: [data] }).data;
  }

  it('sends the document currency to jsreport, not the org currency', async () => {
    const data = await renderAndGetData({ ...doc.header, 'currency$_identifier': DOC_CURRENCY });
    expect(data.currencyCode).toBe(DOC_CURRENCY);
    expect(data.currencyCode).not.toBe(ORG_CURRENCY);
  });

  it('sends currencyCode: null when the header carries no currency', async () => {
    const data = await renderAndGetData(doc.header);
    expect(data.currencyCode).toBeNull();
  });

  it('carries a "currency" label so the header row is translated', async () => {
    const data = await renderAndGetData({ ...doc.header, 'currency$_identifier': DOC_CURRENCY });
    expect(data.labels.currency).toBe(esES.genericLabels.invoicePdfCurrency);
  });
});
