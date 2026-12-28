/**
 * @covers tools/app-shell/src/components/copilot/unifiedConversations.js
 */
import { describe, expect, it } from 'vitest';
import { toUiMessages } from '../agentHistory.js';
import { caseIdForChat, mergeByTime, mergeConversations, newLiveNoticeState, personMessagesAsUi, trackLiveNotices, supportMessagesAsUi, withClosureMarker } from '../unifiedConversations.js';

const CHAT = '0f8fad5b-d9cb-469f-a165-70867728950e';
const CASE = '0F8FAD5BD9CB469FA16570867728950E';

describe('unified Copilot + support conversations (11-26)', () => {
  it('a chat and its support case share the id (without dashes)', () => {
    expect(caseIdForChat(CHAT)).toBe(CASE);
    expect(caseIdForChat('nope')).toBeNull();
    expect(caseIdForChat(undefined)).toBeNull();
  });

  it('one list sorted strictly by last update; chats take their case unread flag (any cause) and activity', () => {
    const list = mergeConversations(
      [
        { conversation_id: 'aaaa', title: 'Cargar facturas', updated_at: '2026-11-29 10:00:00' },
        { conversation_id: CHAT, title: 'No me deja completar', updated_at: '2026-11-20 10:00:00' },
      ],
      [
        { id: CASE, subject: 'x', unread: true, status: 'closed', lastActivity: '2026-11-30T09:00:00Z' },
        { id: 'old', subject: 'Caso viejo', unread: false, lastActivity: '2026-11-25T09:00:00Z' },
      ],
    );
    // linked chat: max(chat, case) = 11-30, so it is first even though its own date is older
    expect(list.map((c) => c.title)).toEqual(['No me deja completar', 'Cargar facturas', 'Caso viejo']);
    expect(list[0].unread).toBe(true);
    expect(list[1].unread).toBeUndefined();
    expect(list[2]).toMatchObject({ kind: 'support', supportId: 'old', conversation_id: 'support:old' });
    expect(list.filter((c) => c.kind === 'support')).toHaveLength(1);
    // an unread older item does NOT jump ahead of a newer read one
    const l2 = mergeConversations([{ conversation_id: 'b', title: 'B', updated_at: '2026-11-30 10:00:00' }],
      [{ id: 'c', subject: 'C', unread: true, lastActivity: '2026-11-01T10:00:00Z' }]);
    expect(l2.map((c) => c.title)).toEqual(['B', 'C']);
  });

  it('carries the case ticket key and status onto the item only when the case has a ticket', () => {
    const list = mergeConversations(
      [{ conversation_id: CHAT, title: 'A', updated_at: '2026-11-30 10:00:00' }, { conversation_id: 'zzzz', title: 'B' }],
      [
        { id: CASE, subject: 'x', jiraTicketKey: 'EGS-627', status: 'closed', lastActivity: '2026-11-30T09:00:00Z' },
        { id: 'old', subject: 'Caso', jiraTicketKey: 'EGS-1', status: 'open' },
        { id: 'noticket', subject: 'Sin ticket', status: 'open' },
      ],
    );
    const by = Object.fromEntries(list.map((c) => [c.title, c]));
    expect(by.A).toMatchObject({ supportTicketKey: 'EGS-627', supportStatus: 'closed' });
    expect(by.Caso).toMatchObject({ supportTicketKey: 'EGS-1', supportStatus: 'open' });
    expect(by['Sin ticket'].supportTicketKey).toBeUndefined();
    expect(by.B.supportTicketKey).toBeUndefined();
  });

  it('only the person\'s replies are added to the chat (ValerIA\'s are already there)', () => {
    const msgs = personMessagesAsUi([
      { id: 1, sender: 'user', text: 'hola' },
      { id: 2, sender: 'ai', text: 'respuesta de ValerIA' },
      { id: 3, sender: 'human', senderName: 'Rocío', text: 'Ya está corregido, prueba de nuevo.' },
      { id: 4, sender: 'human', text: '  ' },
    ]);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ id: 'support-3', role: 'copilot' });
    expect(msgs[0].text).toContain('Rocío');
    expect(personMessagesAsUi([{ id: 1, sender: 'human', senderName: 'R', text: 'x' }], 'Support Team')[0].text).toContain('· Support Team');
    expect(msgs[0].text).toContain('Ya está corregido');
  });
});

describe('system notices in the chat (12-15)', () => {
  it('the case number message posted by the system is a plain assistant bubble, with no person label; user and ai messages are still not duplicated', () => {
    const msgs = personMessagesAsUi([
      { id: 1, sender: 'user', text: 'hola' },
      { id: 2, sender: 'ai', text: 'respuesta' },
      { id: 3, sender: 'system', senderName: 'Etendo', text: 'Abrimos el caso EGS-77 con tu sugerencia. Gracias.', timestamp: '2026-12-15T10:00:00.000' },
      { id: 4, sender: 'system', text: '   ' },
    ], 'Support Team');
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ id: 'support-3', role: 'copilot', text: 'Abrimos el caso EGS-77 con tu sugerencia. Gracias.' });
    expect(msgs[0].fromSupport).toBeUndefined();
    expect(msgs[0].text).not.toContain('Support Team');
  });

  it('a whole case view shows the system notice too', () => {
    const msgs = supportMessagesAsUi([{ id: 3, sender: 'system', text: 'Abrimos el caso EGS-77 para revisar el fallo.' }]);
    expect(msgs).toHaveLength(1);
    expect(msgs[0].role).toBe('copilot');
  });
});

describe('person replies in time order (11-26)', () => {
  it('a reply goes between the messages around its time, not at the end', async () => {
    const { mergeByTime } = await import('../unifiedConversations.js');
    const chat = [{ id: 'a', at: 100 }, { id: 'b', at: 300 }, { id: 'c', at: 500 }];
    const merged = mergeByTime(chat, [{ id: 'p', at: 400 }]);
    expect(merged.map((m) => m.id)).toEqual(['a', 'b', 'p', 'c']);
    expect(mergeByTime(chat, [{ id: 'late', at: 900 }]).map((m) => m.id)).toEqual(['a', 'b', 'c', 'late']);
    expect(mergeByTime(chat, [])).toBe(chat);
  });
});

import { supportMessagesAsUi } from '../unifiedConversations.js';

describe('supportMessagesAsUi (legacy case shown as a Copilot chat)', () => {
  it('maps user / ai / human, strips the escalation marker and zero-width chars, lists attachments', () => {
    const out = supportMessagesAsUi([
      { id: '1', sender: 'user', text: 'Hola', timestamp: '2026-11-30T10:00:00Z', attachments: [{ filename: 'a.png' }] },
      { id: '2', sender: 'ai', text: 'Te ayudo​##SUGGESTS_ESCALATION##' },
      { id: '3', sender: 'human', senderName: 'Ana', text: 'Soy Ana' },
      { id: '4', sender: 'ai', typing: true, text: '...' },
      { id: '5', sender: 'bot', text: 'welcome' },
    ]);
    expect(out.map((m) => m.role)).toEqual(['user', 'copilot', 'copilot']);
    expect(out[0].files).toEqual([{ name: 'a.png' }]);
    expect(out[1].text).toBe('Te ayudo');
    expect(supportMessagesAsUi([{ id: '9', sender: 'human', senderName: 'Ana', text: 'Hi' }], 'Support Team')[0].text)
      .toBe('**Ana** · Support Team\n\nHi');
    expect(out[2].fromSupport).toBe(true);
    expect(out[1].fromSupport).toBeUndefined();
    expect(out[2].text).toBe('**Ana** · Equipo de Soporte\n\nSoy Ana');
  });
});

describe('plain Copilot chats carry their last_msg (12-01)', () => {
  it('uses the backend last_msg for date and order, newest first, ahead of dated old chats', () => {
    const out = mergeConversations([
      { conversation_id: 'old', title: 'old', last_msg: '2026-07-16T09:00:00Z' },
      { conversation_id: 'new', title: 'new', last_msg: '2026-12-01T11:14:09.321Z' },
      { conversation_id: 'nodate', title: 'x' },
    ], []);
    expect(out.map((c) => c.conversation_id)).toEqual(['new', 'old', 'nodate']);
    expect(out[0].lastUpdate).toBe(Date.parse('2026-12-01T11:14:09.321Z'));
    expect(out[2].lastUpdate).toBeNull();
  });
});

describe('closure marker placement', () => {
  const marker = { id: 'closure', role: 'closure', closure: 'x' };
  const msgs = [{ id: 'a', at: 1000 }, { id: 'b', at: 2000 }, { id: 'c', at: 9000 }];

  it('goes where the case was closed, so later messages come after it', () => {
    expect(withClosureMarker(msgs, marker, 3000).map((m) => m.id)).toEqual(['a', 'b', 'closure', 'c']);
  });

  it('goes last when nothing is newer or the time is unknown', () => {
    expect(withClosureMarker(msgs, marker, 20000).map((m) => m.id)).toEqual(['a', 'b', 'c', 'closure']);
    expect(withClosureMarker(msgs, marker, null).map((m) => m.id)).toEqual(['a', 'b', 'c', 'closure']);
  });
});

describe('order of messages after a support reply (12-03)', () => {
  it.each(['UTC', 'America/Argentina/Buenos_Aires', 'Asia/Tokyo'])('user message after the reply stays below it (history and live) in %s', () => {
    // Core clock (naive, UTC): reply 10:00, user thanks at 10:05; same strings as the real data.
    const person = personMessagesAsUi([{ id: 'j1', sender: 'human', senderName: 'Ana', text: 'Prueba', timestamp: '2026-12-03T10:00:00.000' }]);
    const history = toUiMessages([
      { role: 'user', text: 'Hola', external_id: 'u1', timestamp: '2026-12-03 09:50:00.000' },
      { role: 'assistant', text: 'Escalo', external_id: 'a1', timestamp: '2026-12-03 09:51:00.000' },
      { role: 'user', text: '[PRUEBA] gracias, ya está', external_id: 'u2', timestamp: '2026-12-03 10:05:00.000' },
    ]).map((m) => ({ id: m.id, at: m.metadata.at }));
    expect(mergeByTime(history, person).map((m) => m.id)).toEqual(['u1', 'a1', 'support-j1', 'u2']);
    // Live: the browser stamps Date.now() (true UTC).
    const live = [...history.slice(0, 2), { id: 'u3', at: Date.parse('2026-12-03T10:05:00Z') }];
    expect(mergeByTime(live, person).map((m) => m.id)).toEqual(['u1', 'a1', 'support-j1', 'u3']);
  });

  describe('the system notice of an escalation sorts after the reply that asked for it (12-15)', () => {
    // The browser's clock (live messages) and the server's naive clock can be hours apart (a server not in UTC).
    const BROWSER_NOW = Date.parse('2026-12-15T15:10:59Z');
    const notice = { id: 'N1', sender: 'system', text: 'Abrimos el caso EGS-685 con tu sugerencia. Gracias.', timestamp: '2026-12-15T12:11:00.974' };
    const live = [
      { id: 'u1', role: 'user', text: 'Pasale al equipo esta sugerencia', at: BROWSER_NOW - 11000 },
      { id: 'a1', role: 'copilot', text: 'Estoy pasando tu sugerencia al equipo', at: BROWSER_NOW - 2000 },
    ];

    it('before the fix a live chat put the notice on top (server time read as UTC is 3 h older than the live messages)', () => {
      const merged = mergeByTime(live, personMessagesAsUi([notice]));
      expect(merged.map((m) => m.id)).toEqual(['support-N1', 'u1', 'a1']);
    });

    it('a case opened while the chat was open: its notice is timed by when this browser first saw it', () => {
      let st = trackLiveNotices(newLiveNoticeState(), { conversationId: CHAT, caseId: null, messageIds: [] }, BROWSER_NOW - 5000);
      st = trackLiveNotices(st, { conversationId: CHAT, caseId: CASE, messageIds: ['N1'] }, BROWSER_NOW + 6000);
      const merged = mergeByTime(live, personMessagesAsUi([notice], 'Equipo', st.seen));
      expect(merged.map((m) => m.id)).toEqual(['u1', 'a1', 'support-N1']);
      // the user writes again afterwards: still in order
      const next = [...live, { id: 'u2', role: 'user', text: 'otra cosa', at: BROWSER_NOW + 30000 }];
      expect(mergeByTime(next, personMessagesAsUi([notice], 'Equipo', st.seen)).map((m) => m.id)).toEqual(['u1', 'a1', 'support-N1', 'u2']);
    });

    it('a second notice in a case that already existed when the chat was opened is live; the first one is history', () => {
      const old = { id: 'N0', sender: 'system', text: 'Abrimos el caso EGS-600 con tu sugerencia. Gracias.', timestamp: '2026-12-15T12:05:00.000' };
      let st = trackLiveNotices(newLiveNoticeState(), { conversationId: CHAT, caseId: CASE, messageIds: ['N0'] }, BROWSER_NOW - 60000);
      expect(st.seen.size).toBe(0);
      st = trackLiveNotices(st, { conversationId: CHAT, caseId: CASE, messageIds: ['N0', 'N1'] }, BROWSER_NOW + 6000);
      expect([...st.seen.keys()]).toEqual(['N1']);
      const ui = personMessagesAsUi([old, notice], 'Equipo', st.seen);
      expect(ui[0].at).toBe(Date.parse('2026-12-15T12:05:00.000Z')); // history: server time
      expect(ui[1].at).toBe(BROWSER_NOW + 6000); // live: browser time
    });

    it('a chat reloaded from history orders by the server clock on both sides, in any time zone', () => {
      const history = toUiMessages([
        { role: 'USER', text: 'Pasale al equipo esta sugerencia', timestamp: '2026-12-15 12:10:48.708944' },
        { role: 'ASSISTANT', text: 'Estoy pasando tu sugerencia al equipo', timestamp: '2026-12-15 12:10:59.389975' },
        { role: 'USER', text: 'Otra pregunta', timestamp: '2026-12-15 12:12:50.816263' },
      ]).map((m) => ({ id: m.id, role: m.role === 'user' ? 'user' : 'copilot', text: m.parts[0].text, at: m.metadata.at }));
      let st = trackLiveNotices(newLiveNoticeState(), { conversationId: CHAT, caseId: CASE, messageIds: ['N1'] }, BROWSER_NOW + 99999);
      expect(st.seen.size).toBe(0);
      const merged = mergeByTime(history, personMessagesAsUi([notice], 'Equipo', st.seen));
      expect(merged.map((m) => m.text.slice(0, 12))).toEqual(['Pasale al eq', 'Estoy pasand', 'Abrimos el c', 'Otra pregunt']);
    });

    it('switching to another chat starts over', () => {
      let st = trackLiveNotices(newLiveNoticeState(), { conversationId: CHAT, caseId: null, messageIds: [] }, 1);
      st = trackLiveNotices(st, { conversationId: CHAT, caseId: CASE, messageIds: ['N1'] }, 2);
      expect(st.seen.size).toBe(1);
      st = trackLiveNotices(st, { conversationId: 'other', caseId: CASE, messageIds: ['N1'] }, 3);
      expect(st.seen.size).toBe(0);
    });
  });
});

describe('messages that went to the person from support', () => {
  const at = (minute) => Date.parse(`2026-12-24T10:${String(minute).padStart(2, '0')}:00Z`);
  const stamp = (minute) => `2026-12-24T10:${String(minute).padStart(2, '0')}:00`;
  const chat = (id, text, minute, extra = {}) => ({ id, role: 'user', text, at: at(minute), ...extra });
  const stored = (text, minute, sender = 'user', extra = {}) => ({ id: `${sender}${minute}`, sender, text, timestamp: stamp(minute), ...extra });
  const marked = async (messages, caseMessages) => {
    const { markSentToTeam } = await import('../unifiedConversations.js');
    return markSentToTeam(messages, caseMessages).filter((m) => m.sentToTeam).map((m) => m.id);
  };

  it('marks what the case stored from the user, never what ValerIA answered', async () => {
    const messages = [chat('a', '¿cómo creo un cliente?', 0), { id: 'b', role: 'copilot', text: 'te puedo llamar?', at: at(5) }, chat('c', 'te  puedo llamar?', 5)];
    expect(await marked(messages, [stored('te puedo llamar?', 5), stored('que color?', 1, 'human')])).toEqual(['c']);
    expect(await marked(messages, [stored('¿cómo creo un cliente?', 0), stored('Desde Contactos.', 0, 'ai')])).toEqual([]);
  });

  it('a repeated text marks one message per stored one, the closest in time', async () => {
    const messages = [chat('toAi', 'si', 1), chat('toPerson', 'si', 3), chat('later', 'si', 4)];
    expect(await marked(messages, [stored('si', 3)])).toEqual(['toPerson']);
    expect(await marked(messages, [stored('si', 1), stored('si', 4)])).toEqual(['toAi', 'later']);
  });

  it('a message marked live claims its stored copy, so no second one is marked', async () => {
    const messages = [chat('toAi', 'si', 3), chat('live', 'si', 3, { sentToTeam: true })];
    expect(await marked(messages, [stored('si', 3)])).toEqual(['live']);
  });

  it('a message far in time, or with no case, is left alone', async () => {
    expect(await marked([chat('a', 'si', 0)], [stored('si', 30)])).toEqual([]);
    const { markSentToTeam } = await import('../unifiedConversations.js');
    const messages = [chat('a', 'si', 0)];
    expect(markSentToTeam(messages, [])).toBe(messages);
  });

  it('a message with only a file is matched by its name', async () => {
    const messages = [chat('f', '', 2, { files: [{ name: 'captura.png' }] })];
    expect(await marked(messages, [stored('', 2, 'user', { attachments: [{ filename: 'captura.png' }] })])).toEqual(['f']);
  });
});
