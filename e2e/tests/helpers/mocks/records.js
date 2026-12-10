/**
 * Pure data builders for mocked NEO records (no Playwright import, so they unit-test under
 * `node --test`). Each builder returns a complete record (the header builders a DRAFT one);
 * a spec passes only the fields its test is about. Overrides are a SHALLOW spread: pass the `$_identifier` sibling
 * together with the id it describes.
 *
 * Required header fields are populated on purpose: `buildSaveGate` disables Confirm when a
 * required+editable field is empty, and a blocked button looks exactly like a broken selector.
 */

const KINDS = {
  sales: {
    prefix: 'so',
    partnerLabel: 'Cliente E2E, S.L.',
    priceListLabel: 'Tarifa venta E2E',
    documentNo: 'SO/E2E-0001',
    invoiceNo: 'FV/E2E-0001',
    priceListInvoiceLabel: 'Tarifa ventas',
  },
  purchase: {
    prefix: 'po',
    partnerLabel: 'Proveedor E2E, S.L.',
    priceListLabel: 'Tarifa compra E2E',
    documentNo: 'PO/E2E-0001',
    invoiceNo: 'FC/E2E-0001',
    priceListInvoiceLabel: 'Lista de compra',
  },
};

function kindOf(kind) {
  const cfg = KINDS[kind];
  if (!cfg) throw new Error(`Unknown record kind "${kind}" (expected "sales" or "purchase")`);
  return cfg;
}

/** Order header (sales-order / purchase-order), draft. */
export function orderHeader({ kind = 'sales', ...overrides } = {}) {
  const k = kindOf(kind);
  const p = `${k.prefix}-mock`;
  return {
    id: `${p}-order-1`,
    documentNo: k.documentNo,
    documentStatus: 'DR',
    'documentStatus$_identifier': 'Borrador',
    processed: false,
    orderDate: '2026-09-01',
    // Only a purchase order has an expected delivery date.
    ...(kind === 'purchase' ? { scheduledDeliveryDate: '2026-09-15' } : {}),
    businessPartner: `${p}-bp-1`,
    'businessPartner$_identifier': k.partnerLabel,
    partnerAddress: `${p}-loc-1`,
    'partnerAddress$_identifier': 'Calle Falsa 123 - 28001 - Madrid',
    warehouse: `${p}-wh-1`,
    'warehouse$_identifier': 'Almacén E2E',
    paymentTerms: `${p}-pt-1`,
    'paymentTerms$_identifier': '30 días',
    paymentMethod: `${p}-pm-1`,
    'paymentMethod$_identifier': 'Transferencia',
    priceList: `${p}-pl-1`,
    'priceList$_identifier': k.priceListLabel,
    currency: `${p}-cur-1`,
    'currency$_identifier': 'EUR',
    summedLineAmount: 1000,
    grandTotalAmount: 1210,
    etgoTotalDiscount: 0,
    ...overrides,
  };
}

/**
 * Order line. One line is what `draftMode.disableWhenEmpty` needs to keep Confirm enabled.
 * A service product, which is what makes a shipment/receipt fail server-side.
 */
export function orderLine(overrides = {}) {
  return {
    id: 'mock-line-1',
    lineNo: 10,
    product: 'mock-prod-1',
    'product$_identifier': 'Servicio de mantenimiento E2E',
    orderedQuantity: 1,
    deliveredQuantity: 0,
    invoicedQuantity: 0,
    netUnitPrice: 1000,
    lineNetAmount: 1000,
    'currency$_identifier': 'EUR',
    ...overrides,
  };
}

/** Invoice header (sales-invoice / purchase-invoice), draft. Fields from the existing invoice specs. */
export function invoiceHeader({ kind = 'sales', ...overrides } = {}) {
  const k = kindOf(kind);
  const p = `${k.prefix}-mock`;
  return {
    id: `${p}-invoice-1`,
    documentNo: k.invoiceNo,
    invoiceDate: '2026-07-01',
    businessPartner: `${p}-bp-1`,
    'businessPartner$_identifier': k.partnerLabel,
    partnerAddress: `${p}-loc-1`,
    'partnerAddress$_identifier': 'Calle Test 1',
    paymentMethod: `${p}-pm-1`,
    'paymentMethod$_identifier': 'Transferencia',
    paymentTerms: `${p}-pt-1`,
    'paymentTerms$_identifier': '30 días',
    priceList: `${p}-pl-1`,
    'priceList$_identifier': k.priceListInvoiceLabel,
    currency: `${p}-cur-1`,
    'currency$_identifier': 'EUR',
    documentStatus: 'DR',
    'documentStatus$_identifier': 'Borrador',
    documentAction: 'CO',
    processed: false,
    posted: 'N',
    grandTotalAmount: 100,
    summedLineAmount: 100,
    outstandingAmount: 100,
    ...overrides,
  };
}

/** Invoice line. */
export function invoiceLine(overrides = {}) {
  return {
    id: 'mock-invoice-line-1',
    product: 'mock-prod-1',
    'product$_identifier': 'Test Product',
    quantity: 1,
    unitPrice: 10,
    lineNetAmount: 10,
    ...overrides,
  };
}

/** Business partner. */
export function businessPartner(overrides = {}) {
  return {
    id: 'mock-bp-1',
    searchKey: 'BP-E2E',
    name: 'Tercero E2E, S.L.',
    _identifier: 'Tercero E2E, S.L.',
    customer: true,
    vendor: true,
    ...overrides,
  };
}

/** Product (an item that is bought, sold and stocked). */
export function product(overrides = {}) {
  return {
    id: 'mock-prod-1',
    searchKey: 'PROD-E2E',
    name: 'Producto E2E',
    _identifier: 'Producto E2E',
    productType: 'I',
    'productType$_identifier': 'Artículo',
    purchase: true,
    sale: true,
    stocked: true,
    ...overrides,
  };
}
