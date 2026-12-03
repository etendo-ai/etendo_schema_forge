import { createHash } from 'node:crypto';

/**
 * Files the user attaches in the Copilot chat (native support, plan 11-30 F4).
 *
 * They arrive as AI SDK `file` parts of the user message ({ type: 'file', mediaType, filename, url }
 * with `url` a base64 data URL). The model never sees the bytes: each file part is turned into a short
 * text note (`withAttachmentNotes`), so the Copilot knows a file exists without reading it. The bytes go
 * only to the support person: the core uploads them to the ticket when the Copilot escalates
 * (`escalate_to_person`, the chat's files kept in the {@link createAttachmentStore}) and, while a person
 * handles the case, with each message (`handOffToPerson`).
 *
 * Nothing is written to disk and the files are not stored twice: they live in memory for a while, per
 * chat, until they are escalated. The core re-validates everything (same limits, see
 * SupportJiraAttachments): these caps only keep the BFF's memory and the request bodies bounded.
 */

export const MAX_FILES = 10;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** What one chat turn may carry in total (the BFF's chat body limit is sized from it). */
export const MAX_TURN_BYTES = 20 * 1024 * 1024;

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
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

/** The type a file is sent as, or null when it is not allowed (same list as ValerIA's: images and documents, no svg). */
export function allowedMimeType(mimeType, name) {
  let mime = typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : '';
  if (!mime || mime === 'application/octet-stream') {
    const ext = typeof name === 'string' && name.includes('.') ? name.split('.').pop().trim().toLowerCase() : '';
    mime = TYPE_BY_EXTENSION[ext] || '';
  }
  if (mime.startsWith('image/')) return mime === 'image/svg+xml' ? null : mime;
  return DOCUMENT_TYPES.has(mime) ? mime : null;
}

const DATA_URL = /^data:([^;,]*)(?:;[^;,]*)*;base64,([A-Za-z0-9+/=\s]*)$/;

/** `{ mimeType, data }` of a base64 data URL, or null when it is not one (or has no bytes). */
export function parseDataUrl(url) {
  if (typeof url !== 'string') return null;
  const match = DATA_URL.exec(url);
  if (!match || !match[2]) return null;
  return { mimeType: match[1], data: match[2].replace(/\s+/g, '') };
}

/** Decoded size of a base64 string. */
export function base64Bytes(data) {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return Math.floor((data.length * 3) / 4) - padding;
}

function isFilePart(part) {
  return part?.type === 'file';
}

function cleanName(part, index) {
  const raw = typeof part.filename === 'string' ? part.filename : '';
  const name = raw.replace(/[\p{Cc}"]/gu, '_').split(/[\\/]/).pop().trim().slice(0, 120);
  return name || `archivo_${index + 1}`;
}

/**
 * The valid files of one UI message, in order. A file part whose `url` carries no bytes (the front
 * empties the ones of earlier turns) is not a file of this turn and is ignored without a mention.
 * Skipped, with the reason (never the content): a type that is not allowed, a file over
 * {@link MAX_FILE_BYTES}, anything beyond {@link MAX_FILES} files or {@link MAX_TURN_BYTES} bytes.
 *
 * @returns {{ files: Array<{name: string, mimeType: string, data: string, size: number}>, skipped: Array<{name: string, reason: string}> }}
 */
export function extractFiles(message) {
  const files = [];
  const skipped = [];
  let total = 0;
  const parts = Array.isArray(message?.parts) ? message.parts.filter(isFilePart) : [];
  parts.forEach((part, index) => {
    const parsed = parseDataUrl(part.url);
    if (!parsed) return;
    const name = cleanName(part, index);
    const mimeType = allowedMimeType(part.mediaType || parsed.mimeType, name);
    if (!mimeType) return skipped.push({ name, reason: 'type' });
    const size = base64Bytes(parsed.data);
    if (size <= 0) return;
    if (size > MAX_FILE_BYTES) return skipped.push({ name, reason: 'size' });
    if (files.length >= MAX_FILES) return skipped.push({ name, reason: 'count' });
    if (total + size > MAX_TURN_BYTES) return skipped.push({ name, reason: 'total' });
    total += size;
    files.push({ name, mimeType, data: parsed.data, size });
  });
  return { files, skipped };
}

/** The files of this turn: those of the last message, only when it is the user's. */
export function turnFiles(uiMessages) {
  const last = Array.isArray(uiMessages) ? uiMessages[uiMessages.length - 1] : null;
  return last?.role === 'user' ? extractFiles(last) : { files: [], skipped: [] };
}

/** The note the model sees instead of a file: its name and type only, so it is the same on every turn. */
export function attachmentNote(part, index = 0) {
  const name = cleanName(part, index);
  const type = typeof part.mediaType === 'string' && part.mediaType ? part.mediaType : 'unknown type';
  return `[Attached file: ${name} (${type})]`;
}

/**
 * The same messages with every file part replaced by a text note: the model never receives file bytes.
 * `keep(part, messageIndex)` may return true for a file part that must stay as it is (the tables of the
 * last message, which attachments.js turns into text).
 */
export function withAttachmentNotes(uiMessages, keep = () => false) {
  if (!Array.isArray(uiMessages)) return [];
  return uiMessages.map((message, messageIndex) => {
    if (!Array.isArray(message?.parts) || !message.parts.some(isFilePart)) return message;
    const parts = message.parts.map((part, index) => (
      isFilePart(part) && !keep(part, messageIndex) ? { type: 'text', text: attachmentNote(part, index) } : part
    ));
    return { ...message, parts };
  });
}

/** The core's wire format of a file ({@code attachments}: name, mimeType, base64 data). */
export function toWireAttachments(files) {
  return (files || []).map(f => ({ name: f.name, mimeType: f.mimeType, data: f.data }));
}

const digest = data => createHash('sha1').update(data).digest('hex');

/**
 * The chat's files, kept in memory until they are escalated: a chat's file is attached on one turn
 * and the escalation happens on a later one. Per-chat caps (files and bytes), a total cap with
 * least-recently-used eviction, and a time to live. It is a per-process cache like the history cache:
 * lost on restart, and an escalation then goes without those files (fail-soft, the core logs it).
 */
export function createAttachmentStore({
  ttlMs = 60 * 60 * 1000,
  maxFilesPerChat = MAX_FILES,
  maxBytesPerChat = MAX_TURN_BYTES,
  maxTotalBytes = 100 * 1024 * 1024,
  now = Date.now,
} = {}) {
  const chats = new Map(); // insertion order == least recently used first

  const bytesOf = chat => chat.files.reduce((sum, f) => sum + f.size, 0);

  function sweep() {
    const t = now();
    for (const [key, chat] of chats) if (chat.expiresAt <= t) chats.delete(key);
  }

  function evictOverTotal() {
    let total = 0;
    for (const chat of chats.values()) total += bytesOf(chat);
    for (const key of chats.keys()) {
      if (total <= maxTotalBytes) break;
      total -= bytesOf(chats.get(key));
      chats.delete(key);
    }
  }

  return {
    /** Adds the files of a turn (the same file twice counts once). Returns what was left out and why. */
    add(key, files) {
      const skipped = [];
      if (!key || !files?.length || ttlMs <= 0) return skipped;
      sweep();
      const chat = chats.get(key) || { files: [], expiresAt: 0 };
      chats.delete(key);
      let bytes = bytesOf(chat);
      for (const file of files) {
        const hash = digest(file.data);
        if (chat.files.some(f => f.hash === hash)) continue;
        if (chat.files.length >= maxFilesPerChat) { skipped.push({ name: file.name, reason: 'count' }); continue; }
        if (bytes + file.size > maxBytesPerChat) { skipped.push({ name: file.name, reason: 'total' }); continue; }
        chat.files.push({ ...file, hash });
        bytes += file.size;
      }
      chat.expiresAt = now() + ttlMs;
      if (chat.files.length) {
        chats.set(key, chat);
        evictOverTotal();
      }
      return skipped;
    },
    /** The chat's files, oldest first. */
    list(key) {
      const chat = chats.get(key);
      if (!chat) return [];
      if (chat.expiresAt <= now()) { chats.delete(key); return []; }
      return chat.files.map(({ hash, ...file }) => file);
    },
    clear(key) { chats.delete(key); },
    get size() { return chats.size; },
  };
}
