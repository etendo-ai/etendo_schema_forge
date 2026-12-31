import { uploadAndMarkMainAttachment } from '../copilot/ocr/listAttachments.js';

import { apiFetch } from '@etendo-ai/app-shell-core/auth/api';
export function resolveNeoBaseUrl(apiBaseUrl) {
  return apiBaseUrl ? apiBaseUrl.replace(/\/[^/]+$/, '') : '/sws/neo';
}

// ETP-4315 / ETP-5588 — the cached preview is the record's "main" Attachment (C_File), bound to
// the table of the window's primary entity (see attachmentTable.js), so no window is listed here.
// Only document windows pass a real pdfBlob/pdfBlobUrl into SendDocumentModal; the rest skip
// caching instead of falling back to the retired preview-file cache. A caller that already knows
// the table passes `attachmentTable`; otherwise it is read from the generated contract, through a
// lazily imported Vite-only module so this file stays importable from plain Node.
async function resolveTable(specName, attachmentTable) {
  if (attachmentTable) return attachmentTable;
  const { resolveAttachmentTable } = await import('./windowAttachmentTable.js');
  return resolveAttachmentTable(specName);
}

export function resolveDocumentEmailContract(windowName) {
  return `${windowName}-send`;
}

/**
 * The send modal's default-message key per email contract whose module catalog declares its own
 * `<contract>.body` (ETP-6209). Supplier documents keep «usted» («Le enviamos su …»); every other
 * contract falls back to `document.body` («Te enviamos tu …») and so to `sendModalDefaultMessage`.
 *
 * Keyed by CONTRACT, the same name the backend reads its catalog with, not by window: a contract
 * the catalog declares a body for must appear here, which `defaultCopyInSync.vitest.js` checks
 * against the catalog. `return-to-vendor-send` has no send trigger today (see
 * `DefaultDocumentSendEmailContract#getSpecName`); it is listed so the two tables stay identical.
 */
export const DOCUMENT_EMAIL_BODY_KEYS = Object.freeze({
  'purchase-order-send': 'sendModalDefaultMessageSupplier',
  'return-to-vendor-send': 'sendModalDefaultMessageSupplier',
  'return-to-vendor-shipment-send': 'sendModalDefaultMessageSupplier',
});

/** The i18n key of the send modal's default message for a window (its contract's body). */
export function documentEmailBodyKey(windowName) {
  return DOCUMENT_EMAIL_BODY_KEYS[resolveDocumentEmailContract(windowName)] ?? 'sendModalDefaultMessage';
}

export function buildEmailContractCommand(contractName, documentId, options = {}) {
  const command = {
    version: 'v1',
    recordId: documentId,
    intent: 'send-document',
  };
  // ETP-5003 — without this the backend falls back to Spanish for every recipient, whatever
  // locale the operator is working in.
  if (options.language) {
    command.language = options.language;
  }
  // ETP-4717 — opt-in, mirrors recipientEdits: only present when the operator
  // actually changed subject/message away from their auto-derived defaults,
  // so an untouched send stays byte-identical with the legacy payload shape.
  if (options.messageEdits) {
    command.messageEdits = options.messageEdits;
  }
  if (options.recipientEdits) {
    // Server derives the idempotency key from the final recipient set.
    command.recipientEdits = options.recipientEdits;
    return command;
  }
  command.idempotencyKey = `${contractName}:${documentId}:send:v1`;
  return command;
}

export async function readEmailContractResponse(res) {
  try {
    const payload = await res.json();
    return payload?.response?.data ?? payload?.data ?? payload ?? {};
  } catch {
    return {};
  }
}

export function buildPreviewFileName(specName, documentNo, documentId) {
  const safeSpecName = sanitizeFileNamePart(specName) || 'document';
  const safeDocumentName = sanitizeFileNamePart(documentNo ?? documentId) || documentId;
  return `${safeSpecName}-${safeDocumentName}.pdf`;
}

function sanitizeFileNamePart(value) {
  const raw = String(value ?? '');
  let safeValue = '';
  let lastWasDash = false;

  for (const char of raw) {
    if (isSafeFileNameChar(char)) {
      safeValue += char;
      lastWasDash = false;
    } else if (!lastWasDash) {
      safeValue += '-';
      lastWasDash = true;
    }
  }

  return trimDashes(safeValue);
}

function isSafeFileNameChar(char) {
  const code = char.charCodeAt(0);
  return (code >= 48 && code <= 57)
    || (code >= 65 && code <= 90)
    || (code >= 97 && code <= 122)
    || char === '.'
    || char === '_'
    || char === '-';
}

function trimDashes(value) {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === '-') start += 1;
  while (end > start && value[end - 1] === '-') end -= 1;
  return value.slice(start, end);
}

export async function cacheDocumentPreviewFile({
  apiBaseUrl,
  token,
  specName,
  documentId,
  documentNo,
  pdfBlob,
  pdfBlobUrl,
  attachmentTable,
  signal,
}) {
  const previewBlob = await resolvePreviewBlob(pdfBlob, pdfBlobUrl);
  if (!previewBlob) return { skipped: true };
  const tableName = await resolveTable(specName, attachmentTable);
  if (!tableName) return { skipped: true };
  signal?.throwIfAborted();
  const created = await uploadAndMarkMainAttachment({
    token,
    tableName,
    recordId: documentId,
    file: previewBlob,
    fileName: buildPreviewFileName(specName, documentNo, documentId),
    apiBaseUrl,
  });
  if (!created || !created.id) {
    throw new Error('Preview file cache failed');
  }
  return { skipped: false };
}

async function resolvePreviewBlob(pdfBlob, pdfBlobUrl) {
  if (pdfBlob) return pdfBlob;
  if (!pdfBlobUrl) return null;
  // raw-fetch-ok: a blob: URL created by the preview, NOT an API endpoint — it takes no
  // auth headers and no base URL (ETP-5022).
  const res = await fetch(pdfBlobUrl);
  if (!res.ok) {
    throw new Error(`Preview PDF fetch failed (${res.status})`);
  }
  return res.blob();
}

export async function sendDocumentEmail({
  apiBaseUrl,
  token,
  documentId,
  windowName,
  documentNo,
  pdfBlob,
  pdfBlobUrl,
  attachmentTable,
  recipientEdits,
  messageEdits,
  language,
  signal,
}) {
  const contractName = resolveDocumentEmailContract(windowName);
  const cached = await cacheDocumentPreviewFile({
    apiBaseUrl,
    token,
    specName: windowName,
    documentId,
    documentNo,
    pdfBlob,
    pdfBlobUrl,
    attachmentTable,
    signal,
  });
  // A changed document or session invalidates this send while the upload is in flight.
  signal?.throwIfAborted();
  if (cached.skipped && (pdfBlob || pdfBlobUrl)) throw new Error('Preview attachment unavailable');
  const res = await apiFetch(`${resolveNeoBaseUrl(apiBaseUrl)}/email-contracts/${contractName}/send`, {
    method: 'POST',
    baseUrl: '',
    token,
    signal,
    body: JSON.stringify(buildEmailContractCommand(contractName, documentId, { recipientEdits, messageEdits, language })),
  });
  return readEmailContractResponse(res);
}
