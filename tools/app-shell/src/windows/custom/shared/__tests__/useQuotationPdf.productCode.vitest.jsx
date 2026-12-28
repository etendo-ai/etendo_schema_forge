// @covers tools/app-shell/src/windows/custom/shared/useQuotationPdf.js
// Keep the parity fixture independent from the HTTP contract. Only the
// report server can apply a template to the record fetched by NEO.
import { buildQuotationData } from '../useQuotationPdf.js';
import { buildPrintable } from '../../../../../../../templates/reports/printables.js';
import { installDocumentPdfFetchMock } from './testUtils/documentPdfNetworkMock.js';

describe('Quotation printable product codes', () => {
  let original;
  beforeEach(() => { original = globalThis.fetch; });
  afterEach(() => { globalThis.fetch = original; });

  async function renderLines({ header, lines }) {
    installDocumentPdfFetchMock({
      headerPath: '/sales-quotation/quotation/', linesPath: '/sales-quotation/quotationLine', header, lines,
    });
    const data = await buildQuotationData('REC1', '/sws/neo', 'tok');
    return buildPrintable({ kind: 'document', spec: 'sales-quotation', format: 'pdf', locale: 'es_ES' },
      { documentData: [data] }).data.lines;
  }

  it('AC3: a product with no SKU renders "—" in productCode, never the line number', async () => {
    const renderedLines = await renderLines({
      header: { documentNo: 'QUO-001', grandTotalAmount: 10, summedLineAmount: 10 },
      lines: [
        // No productCode, no product$_value — the AC's "producto sin SKU" case.
        { lineNo: 10, orderedQuantity: 1, unitPrice: 10, lineNetAmount: 10, product$_identifier: 'Unbranded Widget' },
      ],
    });

    expect(renderedLines).toHaveLength(1);
    expect(renderedLines[0].productCode).toBe('—');
    expect(renderedLines[0].productCode).not.toBe('10');
    expect(renderedLines[0].productCode).not.toBe(renderedLines[0].lineNo);
  });

  it('mixed lines (SKU present vs. absent) resolve independently — no state leaks between lines', async () => {
    const renderedLines = await renderLines({
      header: { documentNo: 'QUO-002', grandTotalAmount: 20, summedLineAmount: 20 },
      lines: [
        { lineNo: 1, orderedQuantity: 1, unitPrice: 10, lineNetAmount: 10, 'product$_value': 'SKU-X' },
        { lineNo: 2, orderedQuantity: 1, unitPrice: 10, lineNetAmount: 10 },
        { lineNo: 3, orderedQuantity: 1, unitPrice: 10, lineNetAmount: 10, 'product$_value': 'SKU-Z' },
      ],
    });

    expect(renderedLines[0].productCode).toBe('SKU-X');
    expect(renderedLines[1].productCode).toBe('—');
    expect(renderedLines[2].productCode).toBe('SKU-Z');
  });
});
