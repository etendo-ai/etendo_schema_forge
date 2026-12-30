import { useUI } from '@/i18n';
import { requestDocumentPdf } from '@/lib/printables.js';
import {
  fetchJson,
  fetchAll,
  fetchOptionalJson,
  fetchLocationAddress,
  fetchImageDataUrl,
  buildLocationAddressLines,
  usePdfGenerator,
  buildReturnDocCommonFields,
  sortLinesByLineNo,
} from '../shared/pdfUtils.js';
import { RETURN_TO_VENDOR_PDF_LABEL_KEYS, resolveLabelKeys } from '../shared/printableSources.js';

export async function buildReturnToVendorData(shipmentId, base, token) {
  const [header, linesRaw, session] = await Promise.all([
    fetchJson(`${base}/return-to-vendor-shipment/returnToVendorShipment/${shipmentId}`, token),
    fetchAll(`${base}/return-to-vendor-shipment/returnToVendorShipmentLine?parentId=${shipmentId}&_startRow=0&_endRow=200`, token),
    fetchOptionalJson(`${base}/session`, token),
  ]);
  const [companyLogoDataUrl, partnerLocation] = await Promise.all([
    fetchImageDataUrl(session?.yourCompanyDocumentImageId, base, token),
    fetchLocationAddress(header.partnerAddress, base, token),
  ]);

  const lines = sortLinesByLineNo(linesRaw).map((l, idx) => ({
    lineNo: idx + 1,
    productCode: l.productCode || l['product$_value'] || String(idx + 1),
    productName: l['product$_identifier'] || l.description || '—',
    returnedQty: l.movementQuantity ?? 0,
    originalQty: l.orderQuantity ?? 0,
  }));

  const customerAddressLines = buildLocationAddressLines(
    partnerLocation,
    header['partnerAddress$_identifier'] || null,
  );

  return {
    ...buildReturnDocCommonFields(header, companyLogoDataUrl),
    customerName: header['businessPartner$_identifier'] || '—',
    customerAddressLines,
    warehouse: header['warehouse$_identifier'] || null,
    sourceReceiptRef: header.sourceReceiptDocNo || null,
    notes: header.description || null,
    lines,
  };
}

export function useReturnToVendorPdf(shipmentId, apiBaseUrl, token, cacheConfig = null) {
  const ui = useUI();
  return usePdfGenerator(shipmentId, apiBaseUrl, token, (id, _base, tok) =>
    requestDocumentPdf('return-to-vendor-shipment', [id], { token: tok, translate: ui }), cacheConfig);
}

export function getReturnToVendorPdfLabels(ui) {
  // Key map in printableSources.js, which the build also publishes for the server-side
  // render (ETP-6013) — one definition, so the two cannot drift.
  return resolveLabelKeys(ui, RETURN_TO_VENDOR_PDF_LABEL_KEYS);
}

/** A hook-free download uses the same server-side printable as the preview. */
export function generateReturnToVendorPdf(recordId, _apiBaseUrl, token) {
  return requestDocumentPdf('return-to-vendor-shipment', [recordId], { token });
}
