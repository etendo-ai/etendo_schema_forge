/**
 * agentChatApi.js — the agent chat history client (/sws/agent-chat/*).
 * Runs the real apiFetch over a mocked fetch, with a registered session whose 401 handler is a spy.
 */
import { registerApiSession, resetApiSessionForTests } from '@etendo-ai/app-shell-core/auth/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appendAgentMessages,
  archiveAgentConversation,
  createAgentConversation,
  getAgentConversationMessages,
  getAgentConversations,
  getArchivedAgentConversations,
  permanentDeleteAgentConversation,
  RATING_COMMENT_MAX,
  rateAgentMessage,
  renameAgentConversation,
  restoreAgentConversation,
} from '../agentChatApi.js';

const onUnauthorized = vi.fn();

function respond(status, data) {
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    text: async () => (data === undefined ? '' : JSON.stringify(data)),
  });
}
const lastCall = () => {
  const [url, init] = globalThis.fetch.mock.calls[0];
  return { url, init, body: init.body ? JSON.parse(init.body) : undefined };
};

describe('agentChatApi', () => {
  beforeEach(() => {
    onUnauthorized.mockClear();
    registerApiSession({ getToken: () => null, onUnauthorized, baseUrl: '' });
  });
  afterEach(() => resetApiSessionForTests());

  it('lists active and archived conversations from /sws/agent-chat, normalized, without any app id', async () => {
    respond(200, { conversations: [{ id: 'C1', title: 'Hola' }] });
    const list = await getAgentConversations();
    expect(lastCall().url).toMatch(/\/sws\/agent-chat\/conversations$/);
    expect(lastCall().init.method).toBe('GET');
    expect(list).toEqual([expect.objectContaining({ conversation_id: 'C1', title: 'Hola' })]);

    respond(200, { conversations: [{ id: 'C9' }] });
    await getArchivedAgentConversations();
    expect(lastCall().url).toMatch(/\/sws\/agent-chat\/conversations\/archived$/);
  });

  it('reads messages of a conversation, encoding the id', async () => {
    respond(200, { messages: [{ id: 'm1', role: 'USER', content: 'hi' }] });
    const messages = await getAgentConversationMessages('a b/c');
    expect(lastCall().url).toMatch(/\/sws\/agent-chat\/conversations\/a%20b%2Fc\/messages$/);
    expect(messages[0].text).toBe('hi');
  });

  it('creates a conversation and appends a batch with POST bodies', async () => {
    respond(200, { success: true, conversation_id: 'X1', created: true });
    await createAgentConversation({ title: 'T', external_id: 'X1' });
    expect(lastCall().url).toMatch(/\/sws\/agent-chat\/conversations$/);
    expect(lastCall().init.method).toBe('POST');
    expect(lastCall().body).toEqual({ title: 'T', external_id: 'X1' });

    const messages = [{ role: 'user', text: 'a', external_id: 'm1' }];
    respond(200, { success: true, saved: 1, skipped: 0 });
    await appendAgentMessages({ conversation_id: 'X1', messages });
    expect(lastCall().url).toMatch(/\/sws\/agent-chat\/conversations\/X1\/messages$/);
    expect(lastCall().body).toEqual({ messages });
  });

  it.each([
    ['rename', () => renameAgentConversation('C1', 'New'), 'rename', { title: 'New' }],
    ['archive', () => archiveAgentConversation('C1'), 'archive', {}],
    ['restore', () => restoreAgentConversation('C1'), 'restore', {}],
    ['permanent delete', () => permanentDeleteAgentConversation('C1'), 'permanent-delete', {}],
  ])('%s POSTs to the matching action route', async (_name, call, route, body) => {
    respond(200, { success: true });
    await call();
    expect(lastCall().url).toMatch(new RegExp(`/sws/agent-chat/conversations/C1/${route}$`));
    expect(lastCall().init.method).toBe('POST');
    expect(lastCall().body).toEqual(body);
  });

  it.each([401, 404])('a %i is an error with its status and never logs the user out', async (status) => {
    respond(status);
    await expect(getAgentConversations()).rejects.toMatchObject({ status });
    await expect(createAgentConversation({ external_id: 'X' })).rejects.toMatchObject({ status });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('surfaces the backend error message', async () => {
    respond(400, { error: 'Invalid role' });
    await expect(appendAgentMessages({ conversation_id: 'X', messages: [] })).rejects.toThrow('Invalid role');
  });

  // ETP-6557 — thumbs up/down on a stored reply.
  describe('rateAgentMessage', () => {
    const ROUTE = /\/sws\/agent-chat\/conversations\/C%201\/messages\/m%2F1\/rating$/;

    it('POSTs a thumbs up with no comment, encoding both ids', async () => {
      respond(200, { rating: 'up' });
      await expect(rateAgentMessage({ conversationId: 'C 1', messageId: 'm/1', rating: 'up' })).resolves.toEqual({ rating: 'up' });
      expect(lastCall().url).toMatch(ROUTE);
      expect(lastCall().init.method).toBe('POST');
      expect(lastCall().body).toEqual({ rating: 'up', comment: null, target: 'agent-chat' });
    });

    it('never sends a comment with a thumbs up', async () => {
      respond(200, { rating: 'up' });
      await rateAgentMessage({ conversationId: 'C 1', messageId: 'm/1', rating: 'up', comment: 'great' });
      expect(lastCall().body).toEqual({ rating: 'up', comment: null, target: 'agent-chat' });
    });

    it('POSTs a thumbs down without a comment, and a blank one as null', async () => {
      respond(200, { rating: 'down' });
      await rateAgentMessage({ conversationId: 'C 1', messageId: 'm/1', rating: 'down' });
      expect(lastCall().body).toEqual({ rating: 'down', comment: null, target: 'agent-chat' });

      respond(200, { rating: 'down' });
      await rateAgentMessage({ conversationId: 'C 1', messageId: 'm/1', rating: 'down', comment: '   ' });
      expect(lastCall().body).toEqual({ rating: 'down', comment: null, target: 'agent-chat' });
    });

    it('POSTs a thumbs down with its trimmed comment and the given target', async () => {
      respond(200, { rating: 'down' });
      await rateAgentMessage({ conversationId: 'C 1', messageId: 'm/1', rating: 'down', comment: '  wrong total  ', target: 'agent-chat' });
      expect(lastCall().body).toEqual({ rating: 'down', comment: 'wrong total', target: 'agent-chat' });
    });

    it('accepts a comment of exactly the limit and rejects a longer one without calling the backend', async () => {
      expect(RATING_COMMENT_MAX).toBe(1000);
      respond(200, { rating: 'down' });
      await rateAgentMessage({ conversationId: 'C1', messageId: 'm1', rating: 'down', comment: 'x'.repeat(1000) });
      expect(lastCall().body.comment).toHaveLength(1000);

      respond(200, { rating: 'down' });
      await expect(rateAgentMessage({ conversationId: 'C1', messageId: 'm1', rating: 'down', comment: 'x'.repeat(1001) }))
        .rejects.toBeInstanceOf(RangeError);
      expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('rejects an unknown rating without calling the backend', async () => {
      respond(200, {});
      await expect(rateAgentMessage({ conversationId: 'C1', messageId: 'm1', rating: 'meh' })).rejects.toBeInstanceOf(RangeError);
      expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('surfaces the backend refusal with its status', async () => {
      respond(404, { error: 'Conversation not found' });
      await expect(rateAgentMessage({ conversationId: 'C1', messageId: 'm1', rating: 'up' })).rejects.toMatchObject({ status: 404 });
      expect(onUnauthorized).not.toHaveBeenCalled();
    });
  });
});
