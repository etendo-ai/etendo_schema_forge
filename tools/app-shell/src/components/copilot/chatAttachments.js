/**
 * Files the user attaches in the agent chat (native support, plan 11-30 F4).
 *
 * A file is read in the browser as a base64 data URL and travels with the message as an AI SDK
 * `file` part. The AI BFF never gives the bytes to the model: it keeps them for the support person
 * (uploaded to the ticket when the Copilot escalates, or sent with the message while a person handles
 * the case). Same types and limits as ValerIA and the core: images, PDF, Word, Excel, CSV, text and
 * Markdown; at most 10 files of 10 MB per message, 20 MB in total.
 */

export const MAX_FILES = 10;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_TURN_BYTES = 20 * 1024 * 1024;

/** The value of the file input's `accept` attribute. */
export const ACCEPT = 'image/*,.pdf,.docx,.xlsx,.csv,.txt,.md';

const DOCUMENT_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'text/plain',
  'text/markdown',
]);

const TYPE_BY_EXTENSION = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  txt: 'text/plain',
  md: 'text/markdown',
};

/** The type a file is sent as (browsers often give none for .csv, .md or .docx), or '' when not allowed. */
export function attachableType(file) {
  let mime = String(file?.type || '').split(';')[0].trim().toLowerCase();
  if (!mime || mime === 'application/octet-stream') {
    const name = String(file?.name || '');
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    mime = TYPE_BY_EXTENSION[ext] || '';
  }
  if (mime.startsWith('image/')) return mime === 'image/svg+xml' ? '' : mime;
  return DOCUMENT_TYPES.has(mime) ? mime : '';
}

/**
 * Which of the picked files can be attached, given the ones already pending.
 *
 * @param {Array<{size: number}>} pending files already attached to the next message
 * @param {File[]} picked files just chosen
 * @returns {{ accepted: File[], rejected: Array<{name: string, reason: 'type'|'size'|'count'|'total'}> }}
 */
export function selectAttachable(pending, picked) {
  const accepted = [];
  const rejected = [];
  let count = pending.length;
  let total = pending.reduce((sum, file) => sum + (file.size || 0), 0);
  for (const file of picked) {
    if (!attachableType(file)) rejected.push({ name: file.name, reason: 'type' });
    else if (file.size > MAX_FILE_BYTES) rejected.push({ name: file.name, reason: 'size' });
    else if (count >= MAX_FILES) rejected.push({ name: file.name, reason: 'count' });
    else if (total + file.size > MAX_TURN_BYTES) rejected.push({ name: file.name, reason: 'total' });
    else {
      accepted.push(file);
      count += 1;
      total += file.size;
    }
  }
  return { accepted, rejected };
}

/** A File as the chat's pending attachment: an AI SDK file part plus its size (for the limits). */
export function readAttachment(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error(`Could not read ${file.name}`));
    reader.onload = () => resolve({
      type: 'file',
      mediaType: attachableType(file),
      filename: file.name,
      url: String(reader.result),
      size: file.size,
    });
    reader.readAsDataURL(file);
  });
}

/** What a pending attachment is sent as: the file part, without the bookkeeping size. */
export function toFilePart({ size, ...part }) {
  return part;
}

/**
 * The messages as the BFF should receive them: only the last one, when it is the user's, keeps the bytes
 * of its files. Earlier ones keep the file (name and type) with an empty data URL, so a long chat does
 * not send the same files again on every turn; the BFF already has them.
 */
export function withoutEarlierFileData(messages) {
  const last = messages.length - 1;
  return messages.map((message, index) => {
    if (!Array.isArray(message?.parts) || !message.parts.some(part => part?.type === 'file')) return message;
    if (index === last && message.role === 'user') return message;
    return {
      ...message,
      parts: message.parts.map(part => (part?.type === 'file'
        ? { ...part, url: `data:${part.mediaType || 'application/octet-stream'};base64,` }
        : part)),
    };
  });
}

/** `{ name }` of each file part of a message, for the chips under a user message. */
export function messageFiles(message) {
  return (message?.parts || [])
    .filter(part => part?.type === 'file')
    .map(part => ({ name: part.filename || 'archivo' }));
}
