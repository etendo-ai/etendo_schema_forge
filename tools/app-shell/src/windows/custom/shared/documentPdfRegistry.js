import { COMMERCIAL_DOC_TYPES } from '@/lib/docTemplateConfigApi.js';
import { requestDocumentPdf } from '@/lib/printables.js';
import { loadDocTemplateConfig } from './docTemplateConfig.js';

// These windows share the server-owned printable with MCP and portal downloads.
// All other windows keep their existing print-* report. Print-button visibility
// remains a decision of the window and does not confer access to the record.
const DOCUMENT_SPECS = new Set([
  ...COMMERCIAL_DOC_TYPES, 'goods-shipment', 'return-to-vendor-shipment', 'return-material-receipt',
]);

export function hasClientPdf(windowName) {
  return DOCUMENT_SPECS.has(windowName);
}

/** The preview panel, Download, Print and Send use one trusted template per spec. */
export async function buildClientPdfBlob({ windowName, documentId, documentIds, apiBaseUrl, token, ui }) {
  if (!hasClientPdf(windowName)) throw new Error(ui('pdfGenerationFailed'));
  const base = (apiBaseUrl || '').replace(/\/[^/]+$/, '');
  const settings = COMMERCIAL_DOC_TYPES.includes(windowName)
    ? await loadDocTemplateConfig(windowName, base, token)
    : null;
  return requestDocumentPdf(windowName, documentIds ?? [documentId], { token, translate: ui, settings });
}
