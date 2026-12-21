/**
 * @covers tools/app-shell/src/components/copilot/chatEmojis.js
 */
import { describe, expect, it } from 'vitest';
import { CHAT_EMOJIS } from '../chatEmojis.js';

describe('CHAT_EMOJIS', () => {
  it('offers a non-empty list of non-empty strings', () => {
    expect(CHAT_EMOJIS.length).toBeGreaterThan(0);
    expect(CHAT_EMOJIS.every((emoji) => typeof emoji === 'string' && emoji.length > 0)).toBe(true);
  });

  it('has no duplicates, so the picker can key buttons by emoji', () => {
    expect(new Set(CHAT_EMOJIS).size).toBe(CHAT_EMOJIS.length);
  });
});
