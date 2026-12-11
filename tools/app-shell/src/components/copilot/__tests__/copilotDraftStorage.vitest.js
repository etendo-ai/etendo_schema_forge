/**
 * @covers tools/app-shell/src/components/copilot/copilotDraftStorage.js
 * sessionStorage helpers behind the agent chat draft: blank text removes the key, and every access
 * is guarded so a missing or failing storage behaves as if nothing were persisted.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COPILOT_DRAFT_KEY,
  COPILOT_PENDING_KEY,
  clearStoredCopilotDraft,
  promoteRestoredCopilotInput,
  readRestoredCopilotInput,
  readStoredText,
  writeStoredText,
} from '../copilotDraftStorage';

describe('copilotDraftStorage', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('round-trips text through the given key', () => {
    writeStoredText(COPILOT_DRAFT_KEY, 'hello agent');
    expect(readStoredText(COPILOT_DRAFT_KEY)).toBe('hello agent');
    expect(readStoredText(COPILOT_PENDING_KEY)).toBe('');
  });

  it('removes the key for blank, whitespace-only or non-string text', () => {
    for (const blank of ['', '   \n', null, undefined, 42]) {
      sessionStorage.setItem(COPILOT_DRAFT_KEY, 'old');
      writeStoredText(COPILOT_DRAFT_KEY, blank);
      expect(sessionStorage.getItem(COPILOT_DRAFT_KEY)).toBeNull();
    }
  });

  it('clearStoredCopilotDraft removes both keys and leaves other keys alone', () => {
    sessionStorage.setItem(COPILOT_DRAFT_KEY, 'a');
    sessionStorage.setItem(COPILOT_PENDING_KEY, 'b');
    sessionStorage.setItem('other', 'c');
    clearStoredCopilotDraft();
    expect(sessionStorage.getItem(COPILOT_DRAFT_KEY)).toBeNull();
    expect(sessionStorage.getItem(COPILOT_PENDING_KEY)).toBeNull();
    expect(sessionStorage.getItem('other')).toBe('c');
  });

  it('never throws when storage fails', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('denied'); });
    expect(readStoredText(COPILOT_DRAFT_KEY)).toBe('');
    expect(() => writeStoredText(COPILOT_DRAFT_KEY, 'text')).not.toThrow();
    expect(() => writeStoredText(COPILOT_DRAFT_KEY, '')).not.toThrow();
    expect(() => clearStoredCopilotDraft()).not.toThrow();
  });

  it('restores the draft first, then the pending message, without writing while reading', () => {
    sessionStorage.setItem(COPILOT_PENDING_KEY, 'sent');
    expect(readRestoredCopilotInput()).toEqual({ text: 'sent', fromPending: true });
    expect(readRestoredCopilotInput()).toEqual({ text: 'sent', fromPending: true });
    sessionStorage.setItem(COPILOT_DRAFT_KEY, 'typing');
    expect(readRestoredCopilotInput()).toEqual({ text: 'typing', fromPending: false });
    sessionStorage.clear();
    expect(readRestoredCopilotInput()).toEqual({ text: '', fromPending: false });
  });

  it('promoting a pending restore drops the pending key; a draft restore leaves it', () => {
    sessionStorage.setItem(COPILOT_PENDING_KEY, 'sent');
    promoteRestoredCopilotInput({ fromPending: false });
    expect(sessionStorage.getItem(COPILOT_PENDING_KEY)).toBe('sent');
    promoteRestoredCopilotInput({ fromPending: true });
    expect(sessionStorage.getItem(COPILOT_PENDING_KEY)).toBeNull();
  });
});
