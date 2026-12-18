// ETP-6666 — the agent chat's text survives a tab reload in sessionStorage (per tab, gone when the
// tab closes). Only text is stored, never attachments nor messages. Every access is guarded: with no
// storage (or a full one) the chat behaves as if nothing were persisted.
export const COPILOT_DRAFT_KEY = 'etendo-go.copilot.draft';
export const COPILOT_PENDING_KEY = 'etendo-go.copilot.pendingMessage';

/**
 * Reads the text stored under a key.
 * @param {string} key sessionStorage key.
 * @returns {string} The stored text, or `''` when the key is missing or storage throws.
 */
export function readStoredText(key) {
  try {
    return sessionStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

/**
 * Stores text under a key; blank or whitespace-only text removes the key instead.
 * @param {string} key sessionStorage key.
 * @param {string} text Text to store; non-blank text is saved as is.
 * @returns {void}
 */
export function writeStoredText(key, text) {
  try {
    if (typeof text !== 'string' || !text.trim()) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, text);
  } catch {
    // ignore
  }
}

/**
 * Decides what the chat box starts with after a reload: the draft wins, else the message that was
 * sent but whose turn never finished. Read-only, so it is safe to run twice (StrictMode).
 * @returns {{ text: string, fromPending: boolean }}
 */
export function readRestoredCopilotInput() {
  const draft = readStoredText(COPILOT_DRAFT_KEY);
  if (draft) return { text: draft, fromPending: false };
  const text = readStoredText(COPILOT_PENDING_KEY);
  return { text, fromPending: !!text };
}

/**
 * Once a pending message sits in the box (and so becomes the draft), drops the pending copy.
 * @param {{ fromPending: boolean }} restored Result of `readRestoredCopilotInput`.
 * @returns {void}
 */
export function promoteRestoredCopilotInput({ fromPending }) {
  if (fromPending) writeStoredText(COPILOT_PENDING_KEY, '');
}

/** Forgets the draft and the sent-but-unconfirmed message (new conversation, logout). */
export function clearStoredCopilotDraft() {
  try {
    sessionStorage.removeItem(COPILOT_DRAFT_KEY);
    sessionStorage.removeItem(COPILOT_PENDING_KEY);
  } catch {
    // ignore
  }
}
