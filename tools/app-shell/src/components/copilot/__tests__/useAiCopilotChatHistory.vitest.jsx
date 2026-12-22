/**
 * @covers tools/app-shell/src/components/copilot/useAiCopilotChat.js
 * History wiring of the agent chat: lazy conversation creation, one batch append per finished
 * turn, no save on error/abort, hydration, and resilience to save failures.
 * `useChat` is replaced by a small controllable fake so turns can be scripted.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Created at module level so a describe block can run on its own.
globalThis.__chatApi ??= { sendMessage: vi.fn(), regenerate: vi.fn() };

vi.mock('@ai-sdk/react', async () => {
  const React = await import('react');
  const idle = () => ({
    messages: [], status: 'ready', error: undefined, sendMessage: vi.fn(), addToolOutput: vi.fn(),
    stop: vi.fn(), setMessages: vi.fn(), clearError: vi.fn(), regenerate: vi.fn(),
  });
  return {
    useChat: (options) => {
      if (options.id === 'etendo-go-page-help') return globalThis.__pageHelp ?? idle();
      const [messages, setMessages] = React.useState([]);
      const [status, setStatus] = React.useState('ready');
      const [error, setError] = React.useState(undefined);
      globalThis.__chat = { setMessages, setStatus, setError, messages };
      globalThis.__chatOptions = options;
      const api = globalThis.__chatApi;
      return {
        messages, status, error, setMessages,
        stop: vi.fn(() => setStatus('ready')),
        clearError: () => setError(undefined),
        sendMessage: api.sendMessage, addToolOutput: vi.fn(), regenerate: api.regenerate,
      };
    },
  };
});

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    DefaultChatTransport: class {
      constructor(options) { globalThis.__transportOptions = options; }
    },
  };
});

vi.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: '/', search: '', hash: '' }),
  useNavigate: () => vi.fn(),
}));
vi.mock('@/auth/api.js', () => ({ buildWriteHeaders: () => ({}) }));
vi.mock('@/i18n', () => ({ useMenuLabel: () => (key) => key, useUI: () => (key) => key }));

vi.mock('../agentChatApi.js', () => ({
  createAgentConversation: vi.fn().mockResolvedValue({ success: true }),
  appendAgentMessages: vi.fn().mockResolvedValue({ success: true }),
  getAgentConversationMessages: vi.fn().mockResolvedValue([]),
  getAgentConversations: vi.fn().mockResolvedValue([]),
  getArchivedAgentConversations: vi.fn().mockResolvedValue([]),
  renameAgentConversation: vi.fn(),
  archiveAgentConversation: vi.fn().mockResolvedValue({}),
  restoreAgentConversation: vi.fn(),
  permanentDeleteAgentConversation: vi.fn(),
}));

import * as api from '../agentChatApi.js';
import { COPILOT_DRAFT_KEY, COPILOT_PENDING_KEY } from '../copilotDraftStorage.js';
import { useAiCopilotChat, AGENT_REQUEST_MAX_CHARS } from '../useAiCopilotChat.js';

const text = (t) => ({ type: 'text', text: t });
const user = (id, t) => ({ id, role: 'user', parts: [text(t)] });
const assistant = (id, t, extra = []) => ({ id, role: 'assistant', parts: [...extra, text(t)] });

function setup() {
  return renderHook(() => useAiCopilotChat({ onOpenCopilot: vi.fn(), menuGroups: [] }));
}

/** Script one turn: user message sent, assistant streamed, then the chat settles on `end`. */
async function runTurn(messages, end = 'ready') {
  await act(async () => { globalThis.__chat.setMessages(messages.slice(0, -1)); globalThis.__chat.setStatus('submitted'); });
  await act(async () => { globalThis.__chat.setMessages(messages); globalThis.__chat.setStatus('streaming'); });
  await act(async () => { globalThis.__chat.setStatus(end); });
  await act(async () => { await Promise.resolve(); });
}

const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });

describe('agent chat history', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.createAgentConversation.mockResolvedValue({ success: true });
    api.appendAgentMessages.mockResolvedValue({ success: true });
    api.getAgentConversationMessages.mockResolvedValue([]);
    api.archiveAgentConversation.mockResolvedValue({});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('uses one UUID as external_id and as the BFF session header', async () => {
    const { result } = setup();
    const id = result.current.conversationId;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(globalThis.__transportOptions.headers()['x-opencode-session']).toBe(id);
    await runTurn([user('u1', 'hola'), assistant('a1', 'que tal')]);
    await flush();
    expect(api.createAgentConversation).toHaveBeenCalledWith({ title: 'hola', external_id: id });
  });

  it('creates the conversation once and appends each finished turn as one batch', async () => {
    const { result } = setup();
    const id = result.current.conversationId;
    const turn1 = [user('u1', 'hola'), assistant('a1', 'que tal')];
    await runTurn(turn1);
    await flush();
    expect(api.createAgentConversation).toHaveBeenCalledTimes(1);
    expect(api.appendAgentMessages).toHaveBeenCalledWith({
      conversation_id: id,
      messages: [
        { role: 'user', text: 'hola', external_id: 'u1' },
        { role: 'assistant', text: 'que tal', external_id: 'a1' },
      ],
    });
    await runTurn([...turn1, user('u2', 'otra'), assistant('a2', 'claro')]);
    await flush();
    expect(api.createAgentConversation).toHaveBeenCalledTimes(1);
    expect(api.appendAgentMessages).toHaveBeenCalledTimes(2);
    expect(api.appendAgentMessages.mock.calls[1][0].messages.map(m => m.external_id)).toEqual(['u2', 'a2']);
  });

  it('saves only text: tool parts never reach the backend', async () => {
    setup();
    const tool = { type: 'tool-etendo_list', state: 'output-available', input: { secret: 1 }, output: { rows: [1] } };
    await runTurn([user('u1', 'lista'), assistant('a1', 'hecho', [{ type: 'step-start' }, tool, { type: 'step-start' }])]);
    await flush();
    expect(JSON.stringify(api.appendAgentMessages.mock.calls)).not.toContain('secret');
    expect(api.appendAgentMessages.mock.calls[0][0].messages[1].text).toBe('hecho');
  });

  it('does not save while a tool round-trip is still in flight', async () => {
    setup();
    const pending = { type: 'tool-navigate_to', state: 'input-available', input: { path: '/x' } };
    await runTurn([user('u1', 'abre'), assistant('a1', 'voy', [pending])]);
    await flush();
    expect(api.createAgentConversation).not.toHaveBeenCalled();
    expect(api.appendAgentMessages).not.toHaveBeenCalled();
  });

  it('does not save a turn that ended in error, and saves the retry', async () => {
    setup();
    await runTurn([user('u1', 'hola'), assistant('a1', 'par')], 'error');
    await flush();
    expect(api.createAgentConversation).not.toHaveBeenCalled();
    await act(async () => { globalThis.__chat.setStatus('ready'); });
    await runTurn([user('u1', 'hola'), assistant('a2', 'respuesta completa')]);
    await flush();
    expect(api.appendAgentMessages.mock.calls[0][0].messages.map(m => m.external_id)).toEqual(['u1', 'a2']);
  });

  it('does not save the assistant text of a turn the user stopped', async () => {
    const { result } = setup();
    await act(async () => { globalThis.__chat.setMessages([user('u1', 'hola')]); globalThis.__chat.setStatus('submitted'); });
    await act(async () => { globalThis.__chat.setMessages([user('u1', 'hola'), assistant('a1', 'medio')]); globalThis.__chat.setStatus('streaming'); });
    await act(async () => { result.current.actions.stop(); });
    await flush();
    expect(api.appendAgentMessages).not.toHaveBeenCalled();
    await runTurn([user('u1', 'hola'), user('u2', 'de nuevo'), assistant('a2', 'listo')]);
    await flush();
    const saved = api.appendAgentMessages.mock.calls[0][0].messages.map(m => m.external_id);
    expect(saved).toEqual(['u1', 'u2', 'a2']);
  });

  it('a failing save never breaks the chat and is retried with the next turn without duplicates', async () => {
    const { result } = setup();
    api.appendAgentMessages.mockRejectedValueOnce(new Error('backend down'));
    await runTurn([user('u1', 'hola'), assistant('a1', 'que tal')]);
    await flush();
    expect(result.current.error).toBe('');
    expect(console.warn).toHaveBeenCalled();
    await runTurn([user('u1', 'hola'), assistant('a1', 'que tal'), user('u2', 'y?'), assistant('a2', 'si')]);
    await flush();
    expect(api.createAgentConversation).toHaveBeenCalledTimes(1);
    const last = api.appendAgentMessages.mock.calls.at(-1)[0].messages.map(m => m.external_id);
    expect(last).toEqual(['u1', 'a1', 'u2', 'a2']);
  });

  it('a failing create is also swallowed and retried on the next turn', async () => {
    const { result } = setup();
    api.createAgentConversation.mockRejectedValueOnce(new Error('nope'));
    await runTurn([user('u1', 'hola'), assistant('a1', 'ok')]);
    await flush();
    expect(result.current.error).toBe('');
    expect(api.appendAgentMessages).not.toHaveBeenCalled();
    await runTurn([user('u1', 'hola'), assistant('a1', 'ok'), user('u2', 'x'), assistant('a2', 'y')]);
    await flush();
    expect(api.createAgentConversation).toHaveBeenCalledTimes(2);
    expect(api.appendAgentMessages).toHaveBeenCalledTimes(1);
  });

  it('selecting a conversation reuses its id, hydrates the chat and does not re-save stored messages', async () => {
    const { result } = setup();
    api.getAgentConversationMessages.mockResolvedValue([
      { id: 'm1', role: 'USER', text: 'pregunta' },
      { id: 'm2', role: 'ASSISTANT', text: 'respuesta' },
    ]);
    await act(async () => { await result.current.actions.selectConversation({ conversation_id: 'OLD-1' }); });
    expect(result.current.conversationId).toBe('OLD-1');
    expect(api.getAgentConversationMessages).toHaveBeenCalledWith('OLD-1');
    // `at` (11-26): when each message happened, to order the replies of a person from support.
    expect(result.current.messages).toEqual([
      { id: 'm1', role: 'user', text: 'pregunta', at: expect.any(Number) },
      // Stored without an external_id: it cannot be addressed by the rating endpoint (ETP-6557).
      { id: 'm2', role: 'copilot', text: 'respuesta', at: expect.any(Number), rateable: false, rating: null },
    ]);
    expect(globalThis.__transportOptions.headers()['x-opencode-session']).toBe('OLD-1');
    const hydrated = [user('m1', 'pregunta'), assistant('m2', 'respuesta')];
    await runTurn([...hydrated, user('u3', 'mas'), assistant('a3', 'vale')]);
    await flush();
    expect(api.createAgentConversation).not.toHaveBeenCalled();
    expect(api.appendAgentMessages).toHaveBeenCalledWith({
      conversation_id: 'OLD-1',
      messages: [
        { role: 'user', text: 'mas', external_id: 'u3' },
        { role: 'assistant', text: 'vale', external_id: 'a3' },
      ],
    });
  });

  it('a slow history load that lost the race to another selection is ignored', async () => {
    const { result } = setup();
    let releaseFirst;
    api.getAgentConversationMessages
      .mockImplementationOnce(() => new Promise(resolve => { releaseFirst = () => resolve([{ id: 'x', role: 'USER', text: 'old' }]); }))
      .mockResolvedValueOnce([{ id: 'y', role: 'USER', text: 'new' }]);
    await act(async () => { result.current.actions.selectConversation({ conversation_id: 'A' }); });
    await act(async () => { await result.current.actions.selectConversation({ conversation_id: 'B' }); });
    await act(async () => { releaseFirst(); });
    expect(result.current.conversationId).toBe('B');
    expect(result.current.messages.map(m => m.text)).toEqual(['new']);
  });

  it('a failed history load shows the error and leaves the chat usable', async () => {
    const { result } = setup();
    api.getAgentConversationMessages.mockRejectedValueOnce(new Error('cannot load'));
    await act(async () => { await result.current.actions.selectConversation({ conversation_id: 'A' }); });
    expect(result.current.error).toBe('cannot load');
    expect(result.current.isLoadingMessages).toBe(false);
    act(() => { result.current.actions.dismissError(); });
    expect(result.current.error).toBe('');
  });

  it('shows localized text for a coded BFF failure and the generic text for anything else', async () => {
    const { result } = setup();
    await act(async () => { globalThis.__chat.setError(new Error('{"error":"raw upstream text","code":"provider_auth"}')); });
    expect(result.current.error).toBe('copilotErrorProviderAuth');
    for (const raw of ['An error occurred.', '<html>502 Bad Gateway</html>', 'Failed to fetch', '{"code":"made_up"}']) {
      await act(async () => { globalThis.__chat.setError(new Error(raw)); });
      expect(result.current.error).toBe('copilotErrorGeneric');
    }
  });

  it.each([
    ['ai_busy', 'copilotBusy', true],
    ['ai_rate_limited', 'copilotRateLimited', true],
    ['ai_quota_exhausted', 'copilotQuotaExhausted', true],
    ['ai_prompt_too_large', 'copilotPromptTooLarge', false],
    ['ai_request_too_large', 'copilotRequestTooLarge', false],
  ])('usage limits: %s shows its own text, and only offers a retry when it can help', async (code, key, retryable) => {
    const { result } = setup();
    await act(async () => { globalThis.__chat.setError(new Error(JSON.stringify({ error: 'raw', code }))); });
    expect(result.current.error).toBe(key);
    expect(result.current.errorRetryable).toBe(retryable);
  });

  it('after a failed request the chat stops loading and keeps its messages, retry regenerates once, dismiss leaves it usable', async () => {
    const { result } = setup();
    await runTurn([user('u1', 'hola'), assistant('a1', 'par')], 'error');
    await act(async () => { globalThis.__chat.setError(new Error('{"code":"timeout"}')); });
    expect(result.current.isSending).toBe(false);
    expect(result.current.messages).toHaveLength(2);
    expect(result.current.error).toBe('copilotErrorTimeout');

    await act(async () => { result.current.actions.retry(); });
    expect(globalThis.__chatApi.regenerate).toHaveBeenCalledTimes(1);

    await act(async () => { globalThis.__chat.setError(new Error('{"code":"timeout"}')); });
    act(() => { result.current.actions.dismissError(); });
    expect(result.current.error).toBe('');
    globalThis.__chatApi.sendMessage.mockClear();
    await act(async () => { await result.current.actions.sendMessage('otra vez'); });
    expect(globalThis.__chatApi.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('keeps one session header for every request of a conversation and changes it for a new one', async () => {
    const { result } = setup();
    const first = globalThis.__transportOptions.headers()['x-opencode-session'];
    await runTurn([user('u1', 'uno'), assistant('a1', 'r1')]);
    await runTurn([user('u1', 'uno'), assistant('a1', 'r1'), user('u2', 'dos'), assistant('a2', 'r2')]);
    expect(globalThis.__transportOptions.headers()['x-opencode-session']).toBe(first);
    act(() => { result.current.actions.startNewConversation(); });
    expect(globalThis.__transportOptions.headers()['x-opencode-session']).not.toBe(first);
  });

  it('page help: a retry after a failure clears the error and sends again, and loading ends', async () => {
    const clearError = vi.fn();
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    const pageHelp = (status, error) => ({
      messages: [], status, error, sendMessage,
      addToolOutput: vi.fn(), stop: vi.fn(), setMessages: vi.fn(), clearError, regenerate: vi.fn(),
    });
    globalThis.__pageHelp = pageHelp('submitted', undefined);
    try {
      const { result, rerender } = setup();
      expect(result.current.pageHelpLoading).toBe(true);
      globalThis.__pageHelp = pageHelp('error', new Error('{"code":"provider_unavailable"}'));
      rerender();
      expect(result.current.pageHelpLoading).toBe(false);
      expect(result.current.pageHelpError).toBe('copilotErrorProviderUnavailable');
      await act(async () => { await result.current.actions.requestPageHelp(); });
      expect(clearError).toHaveBeenCalledTimes(1);
      expect(sendMessage).toHaveBeenCalledTimes(1);
    } finally {
      delete globalThis.__pageHelp;
    }
  });

  it('a new conversation gets a fresh id, empty messages, and is created again on its first turn', async () => {
    const { result } = setup();
    const first = result.current.conversationId;
    await runTurn([user('u1', 'hola'), assistant('a1', 'ok')]);
    await flush();
    act(() => { result.current.actions.startNewConversation(); });
    expect(result.current.conversationId).not.toBe(first);
    expect(result.current.messages).toEqual([]);
    expect(globalThis.__transportOptions.headers()['x-opencode-session']).toBe(result.current.conversationId);
    await runTurn([user('u9', 'nuevo'), assistant('a9', 'si')]);
    await flush();
    expect(api.createAgentConversation).toHaveBeenCalledTimes(2);
    expect(api.createAgentConversation.mock.calls[1][0].external_id).toBe(result.current.conversationId);
  });

  it('archiving the open conversation starts a fresh chat', async () => {
    const { result } = setup();
    await act(async () => { await result.current.actions.selectConversation({ conversation_id: 'OPEN' }); });
    await act(async () => { await result.current.actions.loadConversations(); });
    await act(async () => { await result.current.actions.deleteConversation('OPEN'); });
    expect(result.current.conversationId).not.toBe('OPEN');
  });

  it('caps the title at 60 characters', async () => {
    setup();
    await runTurn([user('u1', 'p'.repeat(300)), assistant('a1', 'ok')]);
    await flush();
    expect(api.createAgentConversation.mock.calls[0][0].title.length).toBe(60);
  });

  it('a backend that refuses the session (401) is not retried every turn and never surfaces an error', async () => {
    const { result } = setup();
    const refused = Object.assign(new Error('Copilot request failed (401)'), { status: 401 });
    api.createAgentConversation.mockRejectedValue(refused);
    await runTurn([user('u1', 'hola'), assistant('a1', 'ok')]);
    await flush();
    await runTurn([user('u1', 'hola'), assistant('a1', 'ok'), user('u2', 'x'), assistant('a2', 'y')]);
    await flush();
    expect(api.createAgentConversation).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBe('');
  });

  it('a server without the history endpoints (404) is also given up on after the first attempt', async () => {
    setup();
    api.createAgentConversation.mockRejectedValue(Object.assign(new Error('Agent chat request failed (404)'), { status: 404 }));
    await runTurn([user('u1', 'hola'), assistant('a1', 'ok')]);
    await flush();
    await runTurn([user('u1', 'hola'), assistant('a1', 'ok'), user('u2', 'x'), assistant('a2', 'y')]);
    await flush();
    expect(api.createAgentConversation).toHaveBeenCalledTimes(1);
  });

  it('a history list that answers 401 leaves the sidebar empty without an error banner', async () => {
    const { result } = setup();
    const refused = Object.assign(new Error('Copilot request failed (401)'), { status: 401 });
    api.getAgentConversations.mockRejectedValue(refused);
    api.getArchivedAgentConversations.mockRejectedValue(refused);
    await act(async () => {
      await result.current.actions.loadConversations();
      await result.current.actions.loadArchivedConversations();
    });
    expect(result.current.conversations).toEqual([]);
    expect(result.current.archivedConversations).toEqual([]);
    expect(result.current.error).toBe('');
  });
});

const DRAFT = COPILOT_DRAFT_KEY;
const PENDING = COPILOT_PENDING_KEY;

// ETP-6666: the text of the box survives a reload; a sent message whose turn never ended returns to the
// box and is never resent. The draft-clear on conversation switch lives in CopilotWidget
// (handleNewConversation / handleSelectConversation call actions.setInput('')).
describe('agent chat draft persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getAgentConversationMessages.mockResolvedValue([]);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  // Restored here so a failing assertion cannot leak the throwing Storage spies into later tests.
  afterEach(() => { vi.restoreAllMocks(); });

  it('restores an unsent draft after a remount', async () => {
    const first = setup();
    await act(async () => { first.result.current.actions.setInput('hola'); });
    expect(sessionStorage.getItem(DRAFT)).toBe('hola');
    first.unmount();
    expect(setup().result.current.input).toBe('hola');
  });

  it('puts a sent message of an unfinished turn back in the box without resending it', async () => {
    const first = setup();
    await act(async () => { await first.result.current.actions.sendMessage('hola'); });
    expect(sessionStorage.getItem(PENDING)).toBe('hola');
    expect(globalThis.__chatApi.sendMessage).toHaveBeenCalledTimes(1);
    first.unmount();
    const second = setup();
    expect(second.result.current.input).toBe('hola');
    expect(globalThis.__chatApi.sendMessage).toHaveBeenCalledTimes(1);
    // promoted to the draft: emptying the box is final
    expect(sessionStorage.getItem(PENDING)).toBeNull();
    await act(async () => { second.result.current.actions.setInput(''); });
    second.unmount();
    expect(setup().result.current.input).toBe('');
  });

  it('drops the pending message when the turn ends, keeps it on error and on a tool round-trip', async () => {
    const { result } = setup();
    await act(async () => { await result.current.actions.sendMessage('uno'); });
    await runTurn([user('u1', 'uno'), assistant('a1', 'ok')], 'error');
    expect(sessionStorage.getItem(PENDING)).toBe('uno');
    const pendingTool = assistant('a2', '', [{ type: 'tool-navigate_to', state: 'input-available', toolCallId: 't1', input: {} }]);
    await runTurn([user('u1', 'uno'), pendingTool]);
    expect(sessionStorage.getItem(PENDING)).toBe('uno');
    await runTurn([user('u1', 'uno'), assistant('a3', 'listo')]);
    await flush();
    expect(sessionStorage.getItem(PENDING)).toBeNull();
  });

  it('a new or another conversation drops the pending message', async () => {
    const { result } = setup();
    await act(async () => { await result.current.actions.sendMessage('uno'); });
    await act(async () => { result.current.actions.startNewConversation(); });
    expect(sessionStorage.getItem(PENDING)).toBeNull();
    await act(async () => { await result.current.actions.sendMessage('dos'); });
    expect(sessionStorage.getItem(PENDING)).toBe('dos');
    await act(async () => { await result.current.actions.selectConversation({ conversation_id: 'c1' }); });
    expect(sessionStorage.getItem(PENDING)).toBeNull();
  });

  it('stores nothing as pending when a file cannot be read, and blank text removes the draft', async () => {
    const { result } = setup();
    await act(async () => { result.current.actions.setInput('abc'); });
    await act(async () => { result.current.actions.uploadFile({ name: 'c.csv', size: 1, type: 'text/csv' }); });
    await act(async () => { await result.current.actions.sendMessage('importa'); });
    expect(sessionStorage.getItem(PENDING)).toBeNull();
    await act(async () => { result.current.actions.setInput('   '); });
    expect(sessionStorage.getItem(DRAFT)).toBeNull();
  });

  it('native attachments: only the text is stored as pending, never file or message data', async () => {
    const { result } = renderHook(() => useAiCopilotChat({ onOpenCopilot: vi.fn(), menuGroups: [], attachmentsEnabled: true }));
    await act(async () => { await result.current.actions.attachFiles([new File(['a,b'], 'c.csv', { type: 'text/csv' })]); });
    await act(async () => { await result.current.actions.sendMessage('importa'); });
    expect(sessionStorage.getItem(PENDING)).toBe('importa');
    expect(Object.keys(sessionStorage).sort()).toEqual([PENDING]);
    // a files-only send has no text to put back
    sessionStorage.clear();
    await act(async () => { await result.current.actions.attachFiles([new File(['a,b'], 'd.csv', { type: 'text/csv' })]); });
    await act(async () => { await result.current.actions.sendMessage(''); });
    expect(sessionStorage.getItem(PENDING)).toBeNull();
  });

  it('a stopped turn drops the pending message', async () => {
    const { result } = setup();
    await act(async () => { await result.current.actions.sendMessage('hola'); });
    await act(async () => { globalThis.__chat.setMessages([user('u1', 'hola')]); globalThis.__chat.setStatus('submitted'); });
    await act(async () => { result.current.actions.stop(); });
    expect(sessionStorage.getItem(PENDING)).toBeNull();
  });

  it('works when sessionStorage throws', async () => {
    const boom = () => { throw new Error('denied'); };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(boom);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(boom);
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(boom);
    const { result } = setup();
    expect(result.current.input).toBe('');
    await act(async () => { result.current.actions.setInput('hola'); });
    await act(async () => { await result.current.actions.sendMessage('hola'); });
    expect(globalThis.__chatApi.sendMessage).toHaveBeenCalled();
  });
});

describe('agent chat file attachments', () => {
  beforeEach(() => { globalThis.__chatApi.sendMessage.mockClear(); globalThis.__chatApi.regenerate.mockClear(); });

  const file = (name, size = 10, type = 'text/csv', content = 'a,b') => {
    const f = new File([content], name, { type });
    Object.defineProperty(f, 'size', { value: size });
    return f;
  };

  it('queues supported files on the client and rejects bad extension or size', async () => {
    const { result } = setup();
    await act(async () => { result.current.actions.uploadFile(file('c.csv')); });
    expect(result.current.files).toHaveLength(1);
    await act(async () => { result.current.actions.uploadFile(file('a.pdf', 10, 'application/pdf')); });
    expect(result.current.files).toHaveLength(1);
    expect(result.current.error).toBe('copilotFileUnsupported');
    await act(async () => { result.current.actions.uploadFile(file('big.xlsx', 600 * 1024)); });
    expect(result.current.files).toHaveLength(1);
    expect(result.current.error).toBe('copilotFileTooLarge');
    await act(async () => { result.current.actions.removeFile(0); });
    expect(result.current.files).toHaveLength(0);
  });

  it('sends the queued files as file parts and empties the queue', async () => {
    const { result } = setup();
    await act(async () => { result.current.actions.uploadFile(file('c.csv')); });
    await act(async () => { await result.current.actions.sendMessage('importa'); });
    const chat = globalThis.__chatApi;
    expect(chat.sendMessage).toHaveBeenCalledWith({
      text: 'importa',
      files: [expect.objectContaining({ type: 'file', mediaType: 'text/csv', filename: 'c.csv', url: expect.stringMatching(/^data:text\/csv/) })],
    });
    expect(result.current.files).toHaveLength(0);
  });

  it('rejects a file that would push the queue over the total limit', async () => {
    const { result } = setup();
    await act(async () => { result.current.actions.uploadFile(file('a.csv', 400 * 1024)); });
    await act(async () => { result.current.actions.uploadFile(file('b.csv', 200 * 1024)); });
    expect(result.current.files).toHaveLength(1);
    expect(result.current.error).toBe('copilotFilesTotalTooLarge');
  });

  it('rejects a known MIME type that is not tabular', async () => {
    const { result } = setup();
    await act(async () => { result.current.actions.uploadFile(file('a.csv', 10, 'application/pdf')); });
    expect(result.current.files).toHaveLength(0);
    expect(result.current.error).toBe('copilotFileUnsupported');
  });

  it('dismissError clears a file error', async () => {
    const { result } = setup();
    await act(async () => { result.current.actions.uploadFile(file('a.pdf', 10, 'application/pdf')); });
    expect(result.current.error).toBeTruthy();
    await act(async () => { result.current.actions.dismissError(); });
    expect(result.current.error).toBeFalsy();
  });

  it('a file error is not retryable: retry clears it and never regenerates the last turn', async () => {
    const { result } = setup();
    await act(async () => { result.current.actions.uploadFile(file('a.pdf', 10, 'application/pdf')); });
    expect(result.current.error).toBe('copilotFileUnsupported');
    expect(result.current.errorRetryable).toBe(false);
    await act(async () => { result.current.actions.retry(); });
    expect(globalThis.__chatApi.regenerate).not.toHaveBeenCalled();
    expect(result.current.error).toBeFalsy();
    expect(result.current.errorRetryable).toBe(true);
  });

  it('keeps the queue and the text when a file cannot be read', async () => {
    const { result } = setup();
    await act(async () => { result.current.actions.uploadFile({ name: 'c.csv', size: 1, type: 'text/csv' }); });
    await act(async () => { await result.current.actions.sendMessage('importa'); });
    expect(result.current.files).toHaveLength(1);
    expect(result.current.error).toBe('copilotFileReadError');
    expect(globalThis.__chatApi.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ files: expect.anything() }));
  });

  it('replaces sent file parts with a note so later turns do not resend the data URL', async () => {
    const { result } = setup();
    await act(async () => { result.current.actions.uploadFile(file('c.csv')); });
    await act(async () => {
      globalThis.__chat.setMessages([{ id: 'u1', role: 'user', parts: [{ type: 'file', mediaType: 'text/csv', filename: 'c.csv', url: 'data:text/csv;base64,YSxi' }, text('importa')] }]);
    });
    await act(async () => { await result.current.actions.sendMessage('importa'); });
    // Raw useChat state: this is what the next request would resend.
    const [sent] = globalThis.__chat.messages;
    expect(sent.parts.some(part => part.type === 'file')).toBe(false);
    expect(sent.parts[0]).toEqual({ type: 'text', text: '[Archivo adjunto "c.csv"]' });
    expect(JSON.stringify(globalThis.__chat.messages)).not.toContain('data:');
    expect(result.current.messages[0]).toEqual({ id: 'u1', role: 'user', text: 'importa', files: [{ name: 'c.csv' }], at: expect.any(Number) });
  });

  it('keeps the file part while the turn is pending and turns it into a note once it settles', async () => {
    const { result } = setup();
    await act(async () => { result.current.actions.uploadFile(file('c.csv')); });
    let settle;
    globalThis.__chatApi.sendMessage.mockImplementationOnce(() => new Promise(resolve => { settle = resolve; }));
    await act(async () => {
      globalThis.__chat.setMessages([{ id: 'u1', role: 'user', parts: [{ type: 'file', mediaType: 'text/csv', filename: 'c.csv', url: 'data:text/csv;base64,YSxi' }, text('importa')] }]);
    });
    let sending;
    await act(async () => { sending = result.current.actions.sendMessage('importa'); });
    await waitFor(() => expect(settle).toBeTypeOf('function'));
    // Simulated automatic client-tool resend while sendMessage is still pending.
    await act(async () => { await globalThis.__chatOptions.sendAutomaticallyWhen({ messages: globalThis.__chat.messages }); });
    expect(globalThis.__chat.messages[0].parts[0]).toMatchObject({ type: 'file', url: 'data:text/csv;base64,YSxi' });
    await act(async () => { settle(); await sending; });
    expect(globalThis.__chat.messages[0].parts.some(part => part.type === 'file')).toBe(false);
    expect(globalThis.__chat.messages[0].parts[0]).toEqual({ type: 'text', text: '[Archivo adjunto "c.csv"]' });
  });

  it('refuses up front a send whose whole request exceeds the budget, keeping the file queued', async () => {
    const { result } = setup();
    await act(async () => { result.current.actions.uploadFile(file('c.csv', 10, 'text/csv', 'a,b')); });
    await act(async () => {
      globalThis.__chat.setMessages([{ id: 'a1', role: 'assistant', parts: [{ type: 'text', text: 'x'.repeat(AGENT_REQUEST_MAX_CHARS) }] }]);
    });
    await act(async () => { await result.current.actions.sendMessage('importa'); });
    expect(globalThis.__chatApi.sendMessage).not.toHaveBeenCalled();
    expect(result.current.error).toBe('copilotRequestTooLarge');
    expect(result.current.files).toHaveLength(1);
  });
});
