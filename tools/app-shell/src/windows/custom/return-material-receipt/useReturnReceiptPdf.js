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
import { RETURN_RECEIPT_PDF_LABEL_KEYS, resolveLabelKeys } from '../shared/printableSources.js';

export async function buildReceiptData(receiptId, base, token) {
  const [header, linesRaw, session] = await Promise.all([
    fetchJson(`${base}/return-material-receipt/returnMaterialReceipt/${receiptId}`, token),
    fetchAll(`${base}/return-material-receipt/returnMaterialReceiptLine?parentId=${receiptId}&_startRow=0&_endRow=200`, token),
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
    sourceShipmentRef: header.sourceShipmentDocNo || null,
    notes: header.description || null,
    lines,
  };
}

export function useReturnReceiptPdf(receiptId, apiBaseUrl, token) {
  const ui = useUI();
  return usePdfGenerator(receiptId, apiBaseUrl, token, (id, _base, tok) =>
    requestDocumentPdf('return-material-receipt', [id], { token: tok, translate: ui }));
}

export function getReturnReceiptPdfLabels(ui) {
  // Key map in printableSources.js, which the build also publishes for the server-side
  // render (ETP-6013) — one definition, so the two cannot drift.
  return resolveLabelKeys(ui, RETURN_RECEIPT_PDF_LABEL_KEYS);
}

/** A hook-free download uses the same server-side printable as the preview. */
export function generateReturnReceiptPdf(recordId, _apiBaseUrl, token) {
  return requestDocumentPdf('return-material-receipt', [recordId], { token });
}
