/**
 * @covers tools/app-shell/src/components/copilot/agentHistory.js
 */
import { describe, expect, it } from 'vitest';
import {
  CONVERSATION_TITLE_MAX,
  conversationTitle,
  hasPendingTool,
  storedMessageId,
  storedRatings,
  parseServerTime,
  toUiMessages,
  unsavedMessages,
  uiMessageText,
} from '../agentHistory.js';

const text = (t) => ({ type: 'text', text: t });

describe('uiMessageText', () => {
  it('joins text parts and ignores tool parts', () => {
    const message = { parts: [text('a'), { type: 'tool-etendo_list', input: { secret: 1 }, output: 'big' }, text('b')] };
    expect(uiMessageText(message)).toBe('a\n\nb');
  });

  it('separates the text of different steps by a paragraph break (no glued sentences)', () => {
    const message = { parts: [text('Reintento con el precio.'), { type: 'tool-x', state: 'output-available' }, text('He creado el pedido.'), text('  '), text('Listo.')] };
    expect(uiMessageText(message)).toBe('Reintento con el precio.\n\nHe creado el pedido.\n\nListo.');
  });

  it('a single part (streamed deltas of one step) is left untouched', () => {
    expect(uiMessageText({ parts: [text('Hola mun'), ] })).toBe('Hola mun');
    expect(uiMessageText({ parts: [text('Hola mundo')] })).toBe('Hola mundo');
  });
});

describe('conversationTitle', () => {
  it('collapses whitespace and keeps short text as is', () => {
    expect(conversationTitle('  hola\n  mundo ')).toBe('hola mundo');
  });
  it('truncates long text to the title limit with an ellipsis', () => {
    const title = conversationTitle('x'.repeat(200));
    expect(title.length).toBe(CONVERSATION_TITLE_MAX);
    expect(title.endsWith('…')).toBe(true);
  });
  it('is empty for empty input', () => {
    expect(conversationTitle(undefined)).toBe('');
  });
});

describe('unsavedMessages', () => {
  const messages = [
    { id: 'u1', role: 'user', parts: [text('hi')] },
    { id: 'a1', role: 'assistant', parts: [{ type: 'tool-etendo_list', state: 'output-available' }] },
    { id: 'a2', role: 'assistant', parts: [text('answer')] },
    { id: 's1', role: 'system', parts: [text('ignored')] },
  ];
  it('returns text messages in order with their id as external_id, skipping tool-only and other roles', () => {
    expect(unsavedMessages(messages, new Set())).toEqual([
      { id: 'u1', role: 'user', text: 'hi', external_id: 'u1' },
      { id: 'a2', role: 'assistant', text: 'answer', external_id: 'a2' },
    ]);
  });
  it('leaves out messages already saved', () => {
    expect(unsavedMessages(messages, new Set(['u1'])).map(m => m.id)).toEqual(['a2']);
  });
});

describe('hasPendingTool', () => {
  it('is true while a tool part has no result', () => {
    expect(hasPendingTool({ parts: [{ type: 'tool-navigate_to', state: 'input-available' }] })).toBe(true);
  });
  it('is false once every tool part is resolved', () => {
    expect(hasPendingTool({ parts: [{ type: 'tool-navigate_to', state: 'output-available' }, text('ok')] })).toBe(false);
  });
});

describe('toUiMessages', () => {
  it('maps backend roles case-insensitively and drops error/system/empty rows', () => {
    const stored = [
      { id: 'm1', role: 'USER', text: 'q' },
      { id: 'm2', role: 'ASSISTANT', text: 'a' },
      { id: 'm3', role: 'copilot', content: 'b' },
      { id: 'm4', role: 'ERROR', text: 'boom' },
      { id: 'm5', role: 'SYSTEM', text: 'sys' },
      { id: 'm6', role: 'USER', text: '' },
    ];
    expect(toUiMessages(stored)).toEqual([
      { id: 'm1', role: 'user', parts: [text('q')] },
      { id: 'm2', role: 'assistant', parts: [text('a')] },
      { id: 'm3', role: 'assistant', parts: [text('b')] },
    ]);
  });

  it('uses the external_id as the message id when the row has one (ETP-6557)', () => {
    expect(toUiMessages([
      { id: 'ROW1', external_id: 'u1', role: 'USER', text: 'q' },
      { id: 'ROW2', external_id: 'a1', role: 'assistant', text: 'a' },
      { id: 'ROW3', role: 'assistant', text: 'old' },
    ]).map(m => m.id)).toEqual(['u1', 'a1', 'ROW3']);
    expect(storedMessageId({ id: 'ROW', external_id: 'x' })).toBe('x');
    expect(storedMessageId({ id: 'ROW' })).toBe('ROW');
  });
});

describe('storedRatings (ETP-6557)', () => {
  it('makes only assistant replies with an external_id rateable, with their stored rating', () => {
    const { rateableIds, ratings } = storedRatings([
      { id: 'R1', external_id: 'u1', role: 'user', text: 'q' },
      { id: 'R2', external_id: 'a1', role: 'copilot', text: 'a', rating: { value: 'down', comment: 'wrong' } },
      { id: 'R3', external_id: 'a2', role: 'ASSISTANT', text: 'b', rating: { value: 'up' } },
      { id: 'R4', external_id: 'a3', role: 'assistant', text: 'c', rating: { value: 'meh' } },
      { id: 'R5', role: 'assistant', text: 'no external id', rating: { value: 'up' } },
    ]);
    expect([...rateableIds]).toEqual(['a1', 'a2', 'a3']);
    expect(ratings).toEqual({
      a1: { value: 'down', comment: 'wrong' },
      a2: { value: 'up', comment: null },
    });
  });

  it('treats a JSON null external_id or rating as absent, as the backend sends them', () => {
    const stored = [
      { id: 'R1', external_id: null, role: 'assistant', text: 'old', rating: null },
      { id: 'R2', external_id: 'a1', role: 'assistant', text: 'new', rating: null },
    ];
    const { rateableIds, ratings } = storedRatings(stored);
    expect([...rateableIds]).toEqual(['a1']);
    expect(ratings).toEqual({});
    expect(toUiMessages(stored).map(m => m.id)).toEqual(['R1', 'a1']);
  });
});

describe('attachment notes in persisted text', () => {
  it('leaves the [Archivo adjunto] note out of the saved text', () => {
    const message = { id: 'u1', role: 'user', parts: [text('importa'), text('[Archivo adjunto "c.csv"]')] };
    expect(uiMessageText(message)).toBe('importa');
    expect(unsavedMessages([message], new Set())).toEqual([
      { id: 'u1', role: 'user', text: 'importa', external_id: 'u1' },
    ]);
  });
});

describe('parseServerTime', () => {
  it('reads zoneless server timestamps as UTC, whatever the browser zone', () => {
    expect(parseServerTime('2026-12-03 10:00:00.123')).toBe(Date.parse('2026-12-03T10:00:00.123Z'));
    expect(parseServerTime('2026-12-03T10:00:00.000')).toBe(Date.parse('2026-12-03T10:00:00Z'));
  });
  it('keeps explicit zones and rejects garbage', () => {
    expect(parseServerTime('2026-12-03T10:00:00Z')).toBe(Date.parse('2026-12-03T10:00:00Z'));
    expect(parseServerTime('2026-12-03T11:00:00+01:00')).toBe(Date.parse('2026-12-03T10:00:00Z'));
    expect(parseServerTime('')).toBeNull();
    expect(parseServerTime('nope')).toBeNull();
  });
});
