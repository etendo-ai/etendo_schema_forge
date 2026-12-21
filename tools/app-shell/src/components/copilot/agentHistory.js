/**
 * Pure helpers that map the agent chat (AI SDK UIMessages) to and from the conversation
 * history stored by the Copilot backend (ETCOP_CONVERSATION / ETCOP_MESSAGE).
 */

export const CONVERSATION_TITLE_MAX = 60;
const TOOL_DONE_STATES = ['output-available', 'output-error', 'output-denied'];

/** The note a sent attachment is reduced to; it labels the file, it is not message text. */
export const ATTACHED_NOTE = /^\[Archivo adjunto "(.*)"\]$/;

/** Builds the note; must stay byte-identical with `attachmentNotes` in the AI BFF (history cache). */
export const attachedNote = name => `[Archivo adjunto "${name}"]`;

/**
 * Text parts of one message belong to different agent steps (text, tool calls, more text): they
 * are separate paragraphs. Deltas of a single part are already one string, so streaming is unaffected.
 */
export const TEXT_PARTS_SEPARATOR = '\n\n';

/**
 * Text of a UIMessage: only `text` parts, never tool inputs, outputs or attachment notes.
 * A message typed literally as `[Archivo adjunto "x"]` is treated as a note and left out.
 */
export function uiMessageText(message) {
  if (typeof message?.content === 'string') return message.content;
  return (message?.parts || [])
    .filter(part => part.type === 'text' && !ATTACHED_NOTE.test(part.text))
    .map(part => part.text)
    .filter(text => text && text.trim())
    .join(TEXT_PARTS_SEPARATOR);
}

/** Conversation title from the first user message, single-line and truncated. */
export function conversationTitle(text) {
  const oneLine = String(text || '').replace(/\s+/g, ' ').trim();
  return oneLine.length > CONVERSATION_TITLE_MAX
    ? `${oneLine.slice(0, CONVERSATION_TITLE_MAX - 1).trimEnd()}…`
    : oneLine;
}

/** True while the last assistant message still waits for a tool result. */
export function hasPendingTool(message) {
  return (message?.parts || []).some(part => (
    part.type?.startsWith('tool-') && !TOOL_DONE_STATES.includes(part.state)
  ));
}

/**
 * The messages of a finished turn that have not been saved yet, as the backend expects
 * them. Messages without text (a tool-only assistant message) are left out.
 *
 * @param {Array} uiMessages — chat.messages
 * @param {Set<string>} savedIds — ids already stored (or deliberately skipped)
 * @returns {Array<{id: string, role: 'user'|'assistant', text: string, external_id: string}>}
 */
export function unsavedMessages(uiMessages, savedIds) {
  const out = [];
  for (const message of uiMessages || []) {
    if (savedIds.has(message.id)) continue;
    if (message.role !== 'user' && message.role !== 'assistant') continue;
    const text = uiMessageText(message).trim();
    // A user message with only files has no text but is still part of the history.
    const hasFiles = message.role === 'user' && (message.parts || []).some(part => part.type === 'file');
    if (!text && !hasFiles) continue;
    out.push({ id: message.id, role: message.role, text, external_id: message.id });
  }
  return out;
}

const ASSISTANT_ROLES = ['assistant', 'copilot', 'bot'];

/** Maps a backend role to a UIMessage role; anything unknown (error/system) yields null. */
function toUiRole(role) {
  if (role === 'user') return 'user';
  if (ASSISTANT_ROLES.includes(role)) return 'assistant';
  return null;
}

/**
 * Id of a stored message in the chat: its `external_id` (the UIMessage id it was saved with, and
 * what the rating endpoint addresses), or the row id for a message saved without one.
 */
export function storedMessageId(msg) {
  return msg?.external_id || msg?.id;
}

/**
 * Server timestamps ("2026-11-26 15:18:07.123" from Copilot, ISO without zone from support), as
 * epoch millis (zoneless ones read as UTC, the server clock); null when missing or unreadable. Used to place the
 * replies of a person from support in time order among the chat's own messages (11-26).
 */
export function parseServerTime(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let iso = value.trim().replace(' ', 'T');
  // The core sends naive timestamps in the server's clock (UTC), not the browser's. Reading them as
  // browser-local shifted them by the browser's offset against live messages (Date.now()), which put
  // a user's message above an earlier reply from support (12-03).
  if (/T\d{2}:\d{2}/.test(iso) && !/(Z|[+-]\d{2}(:?\d{2})?)$/i.test(iso)) iso += 'Z';
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

/** Backend message -> UIMessage for `chat.setMessages`. Unknown roles (error/system) are dropped. */
export function toUiMessages(backendMessages) {
  const out = [];
  for (const msg of backendMessages || []) {
    const role = String(msg.role || '').toLowerCase();
    const uiRole = toUiRole(role);
    const text = msg.text || msg.content || msg.message || '';
    if (!uiRole || !text) continue;
    const at = parseServerTime(msg.timestamp);
    out.push({ id: storedMessageId(msg), role: uiRole, parts: [{ type: 'text', text }], ...(at ? { metadata: { at } } : {}) });
  }
  return out;
}

const RATING_VALUES = ['up', 'down'];

/**
 * What can be rated in a stored conversation: the assistant replies saved with an `external_id`
 * (a reply without one cannot be addressed by the rating endpoint), and the rating each already has.
 *
 * @param {Array} backendMessages — the conversation's stored messages
 * @returns {{rateableIds: Set<string>, ratings: Record<string, {value: 'up'|'down', comment: string|null}>}}
 */
export function storedRatings(backendMessages) {
  const rateableIds = new Set();
  const ratings = {};
  for (const msg of backendMessages || []) {
    if (toUiRole(String(msg.role || '').toLowerCase()) !== 'assistant' || !msg.external_id) continue;
    rateableIds.add(msg.external_id);
    const value = msg.rating?.value;
    if (RATING_VALUES.includes(value)) ratings[msg.external_id] = { value, comment: msg.rating.comment ?? null };
  }
  return { rateableIds, ratings };
}
