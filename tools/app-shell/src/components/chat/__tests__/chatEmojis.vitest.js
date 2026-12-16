/**
 * @covers tools/app-shell/src/components/chat/chatEmojis.js
 */
import { describe, it, expect } from 'vitest';
import { CHAT_EMOJIS } from '../chatEmojis.js';

describe('CHAT_EMOJIS', () => {
  it('is a non-empty list of non-empty strings', () => {
    expect(Array.isArray(CHAT_EMOJIS)).toBe(true);
    expect(CHAT_EMOJIS.length).toBeGreaterThan(0);
    for (const emoji of CHAT_EMOJIS) {
      expect(typeof emoji).toBe('string');
      expect(emoji.length).toBeGreaterThan(0);
    }
  });

  it('has no duplicates, so every option renders with a unique key', () => {
    expect(new Set(CHAT_EMOJIS).size).toBe(CHAT_EMOJIS.length);
  });
});
