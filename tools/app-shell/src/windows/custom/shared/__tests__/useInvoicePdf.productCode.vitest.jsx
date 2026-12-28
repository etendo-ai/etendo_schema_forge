// @covers tools/app-shell/src/windows/custom/shared/useInvoicePdf.js
// Keep the parity fixture independent from the HTTP contract. Only the
// report server can apply a template to the record fetched by NEO.
import { buildInvoiceData } from '../useInvoicePdf.js';
import { buildPrintable } from '../../../../../../../templates/reports/printables.js';
import { installDocumentPdfFetchMock } from './testUtils/documentPdfNetworkMock.js';

describe('Invoice printable product codes', () => {
  let original;
  beforeEach(() => { original = globalThis.fetch; });
  afterEach(() => { globalThis.fetch = original; });

  async function renderLines({ header, lines }) {
    installDocumentPdfFetchMock({
      headerPath: '/sales-invoice/header/', linesPath: '/sales-invoice/lines', header, lines,
    });
    const data = await buildInvoiceData('REC1', '/sws/neo', 'tok');
    return buildPrintable({ kind: 'document', spec: 'sales-invoice', format: 'pdf', locale: 'es_ES' },
      { documentData: [data] }).data.lines;
  }

  it('AC2: two lines with distinct SKUs — each row carries its own product SKU', async () => {
    const renderedLines = await renderLines({
      header: {
        documentNo: 'INV-001',
        grandTotalAmount: 25,
        summedLineAmount: 25,
        businessPartner$_identifier: 'ACME Corp',
      },
      lines: [
        { lineNo: 1, invoicedQuantity: 2, unitPrice: 10, lineNetAmount: 20, 'product$_value': 'MON-24HD', product$_identifier: 'Monitor 24" HD' },
        { lineNo: 2, invoicedQuantity: 1, unitPrice: 5, lineNetAmount: 5, 'product$_value': 'KEYB-01', product$_identifier: 'Keyboard' },
      ],
    });

    expect(renderedLines).toHaveLength(2);
    expect(renderedLines[0].productCode).toBe('MON-24HD');
    expect(renderedLines[1].productCode).toBe('KEYB-01');
    // Never the line number/index (the original ETP-4941 bug).
    expect(renderedLines[0].productCode).not.toBe(renderedLines[0].lineNo);
    expect(renderedLines[1].productCode).not.toBe(renderedLines[1].lineNo);
  });

  it('falls back to "—" (never the line number) when a line has no SKU', async () => {
    const renderedLines = await renderLines({
      header: { documentNo: 'INV-002', grandTotalAmount: 5, summedLineAmount: 5 },
      lines: [
        { lineNo: 7, invoicedQuantity: 1, unitPrice: 5, lineNetAmount: 5, product$_identifier: 'No-SKU Product' },
      ],
    });

    expect(renderedLines[0].productCode).toBe('—');
    expect(renderedLines[0].productCode).not.toBe('7');
  });

  it('mixed lines (direct productCode, product$_value-only, and no-SKU) resolve independently with no cross-line leakage', async () => {
    const renderedLines = await renderLines({
      header: { documentNo: 'INV-003', grandTotalAmount: 30, summedLineAmount: 30 },
      lines: [
        { lineNo: 1, invoicedQuantity: 1, unitPrice: 10, lineNetAmount: 10, productCode: 'DIRECT-A' },
        { lineNo: 2, invoicedQuantity: 1, unitPrice: 10, lineNetAmount: 10, 'product$_value': 'VALUE-B' },
        { lineNo: 3, invoicedQuantity: 1, unitPrice: 10, lineNetAmount: 10 },
      ],
    });

    expect(renderedLines[0].productCode).toBe('DIRECT-A');
    expect(renderedLines[1].productCode).toBe('VALUE-B');
    expect(renderedLines[2].productCode).toBe('—');
  });
});
