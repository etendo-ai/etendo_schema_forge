// ETP-6666 — the agent chat's text survives a tab reload in sessionStorage (per tab, gone when the
// tab closes). Only text is stored, never attachments nor messages. Every access is guarded: with no
// storage (or a full one) the chat behaves as if nothing were persisted.
export const COPILOT_DRAFT_KEY = 'etendo-go.copilot.draft';
export const COPILOT_PENDING_KEY = 'etendo-go.copilot.pendingMessage';

/** Returns the stored text, or `''` when the key is missing or storage throws. */
export function readStoredText(key) {
  try {
    return sessionStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

/** Blank or whitespace-only text removes the key. */
export function writeStoredText(key, text) {
  try {
    if (typeof text !== 'string' || !text.trim()) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, text);
  } catch {
    // ignore
  }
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
