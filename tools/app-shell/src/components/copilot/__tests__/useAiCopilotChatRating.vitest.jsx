/**
 * ETP-6557 — rating the agent chat's stored replies and the copilot Mixpanel funnel events
 * (copilot_session_started, copilot_task_resolved, copilot_correction_needed).
 * `useChat` is replaced by a small controllable fake so turns can be scripted.
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@ai-sdk/react', async () => {
  const React = await import('react');
  const idle = () => ({
    messages: [], status: 'ready', error: undefined, sendMessage: vi.fn(), addToolOutput: vi.fn(),
    stop: vi.fn(), setMessages: vi.fn(), clearError: vi.fn(), regenerate: vi.fn(),
  });
  return {
    useChat: (options) => {
      if (options.id === 'etendo-go-page-help') return idle();
      const [messages, setMessages] = React.useState([]);
      const [status, setStatus] = React.useState('ready');
      globalThis.__chat = { setMessages, setStatus };
      return {
        messages, status, error: undefined, setMessages,
        stop: vi.fn(() => setStatus('ready')),
        clearError: vi.fn(), sendMessage: vi.fn(), addToolOutput: vi.fn(), regenerate: vi.fn(),
      };
    },
  };
});

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, DefaultChatTransport: class {} };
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
  rateAgentMessage: vi.fn(),
}));

vi.mock('../copilotTelemetry.js', async (importOriginal) => ({
  ...(await importOriginal()),
  trackCopilotEvent: vi.fn(),
}));

import * as api from '../agentChatApi.js';
import { trackCopilotEvent } from '../copilotTelemetry.js';
import { useAiCopilotChat } from '../useAiCopilotChat.js';

const text = (t) => ({ type: 'text', text: t });
const user = (id, t) => ({ id, role: 'user', parts: [text(t)] });
const assistant = (id, t) => ({ id, role: 'assistant', parts: [text(t)] });

function setup(onOpenCopilot = vi.fn()) {
  return renderHook(() => useAiCopilotChat({ onOpenCopilot, menuGroups: [] }));
}

/** Script one turn: user message sent, assistant streamed, then the chat settles. */
async function runTurn(messages) {
  await act(async () => { globalThis.__chat.setMessages(messages.slice(0, -1)); globalThis.__chat.setStatus('submitted'); });
  await act(async () => { globalThis.__chat.setMessages(messages); globalThis.__chat.setStatus('streaming'); });
  await act(async () => { globalThis.__chat.setStatus('ready'); });
}

const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
const events = (name) => vi.mocked(trackCopilotEvent).mock.calls
  .filter(([event]) => event.name === name)
  .map(([, properties]) => properties);
const reply = (result, id) => result.current.messages.find(m => m.id === id);

describe('agent chat rating', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.createAgentConversation.mockResolvedValue({ success: true });
    api.appendAgentMessages.mockResolvedValue({ success: true });
    api.getAgentConversationMessages.mockResolvedValue([]);
    api.rateAgentMessage.mockImplementation(async ({ rating }) => ({ rating }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('a reply becomes rateable only once it is stored', async () => {
    const { result } = setup();
    let release;
    api.appendAgentMessages.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({ success: true }); }));
    await runTurn([user('u1', 'hola'), assistant('a1', 'que tal')]);
    await flush();
    expect(reply(result, 'a1')).toMatchObject({ rateable: false, rating: null });
    expect(reply(result, 'u1').rateable).toBeUndefined();

    await act(async () => { release(); });
    await flush();
    expect(reply(result, 'a1').rateable).toBe(true);
  });

  it('a failed save leaves the reply unrateable', async () => {
    const { result } = setup();
    api.appendAgentMessages.mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 500 }));
    await runTurn([user('u1', 'hola'), assistant('a1', 'que tal')]);
    await flush();
    expect(reply(result, 'a1').rateable).toBe(false);
  });

  it('thumbs up calls the endpoint with the external ids and fires copilot_task_resolved once', async () => {
    const { result } = setup();
    const id = result.current.conversationId;
    await runTurn([user('u1', 'hola'), assistant('a1', 'que tal')]);
    await flush();

    await act(async () => { await result.current.actions.rateMessage('a1', 'up'); });
    expect(api.rateAgentMessage).toHaveBeenCalledWith({
      conversationId: id, messageId: 'a1', rating: 'up', comment: null, target: 'agent-chat',
    });
    expect(reply(result, 'a1').rating).toEqual({ value: 'up', comment: null });
    expect(events('copilot_task_resolved')).toEqual([{ target: 'agent-chat', conversationId: id }]);

    // Rating up again is saved but is not a second resolution.
    await act(async () => { await result.current.actions.rateMessage('a1', 'up'); });
    expect(events('copilot_task_resolved')).toHaveLength(1);
  });

  it('thumbs down fires copilot_correction_needed once; adding its comment does not fire again', async () => {
    const { result } = setup();
    const id = result.current.conversationId;
    await runTurn([user('u1', 'hola'), assistant('a1', 'que tal')]);
    await flush();

    await act(async () => { await result.current.actions.rateMessage('a1', 'down'); });
    expect(reply(result, 'a1').rating).toEqual({ value: 'down', comment: null });
    await act(async () => { await result.current.actions.rateMessage('a1', 'down', '  wrong total '); });
    expect(api.rateAgentMessage).toHaveBeenLastCalledWith({
      conversationId: id, messageId: 'a1', rating: 'down', comment: '  wrong total ', target: 'agent-chat',
    });
    expect(reply(result, 'a1').rating).toEqual({ value: 'down', comment: 'wrong total' });
    expect(events('copilot_correction_needed')).toEqual([{ target: 'agent-chat', conversationId: id }]);

    // Changing the mind is a new outcome.
    await act(async () => { await result.current.actions.rateMessage('a1', 'up'); });
    expect(events('copilot_task_resolved')).toHaveLength(1);
    expect(reply(result, 'a1').rating).toEqual({ value: 'up', comment: null });
  });

  it('a refused rating rejects, keeps the previous rating and fires nothing', async () => {
    const { result } = setup();
    await runTurn([user('u1', 'hola'), assistant('a1', 'que tal')]);
    await flush();
    api.rateAgentMessage.mockRejectedValueOnce(Object.assign(new Error('nope'), { status: 404 }));

    await act(async () => {
      await expect(result.current.actions.rateMessage('a1', 'down')).rejects.toThrow('nope');
    });
    expect(reply(result, 'a1').rating).toBeNull();
    expect(events('copilot_correction_needed')).toHaveLength(0);
  });

  it('a stored conversation hydrates rateable replies and their ratings by external id', async () => {
    const { result } = setup();
    api.getAgentConversationMessages.mockResolvedValue([
      { id: 'R1', external_id: 'u1', role: 'user', text: 'pregunta' },
      { id: 'R2', external_id: 'a1', role: 'copilot', text: 'respuesta', rating: { value: 'down', comment: 'mal' } },
      { id: 'R3', role: 'copilot', text: 'antigua' },
    ]);
    await act(async () => { await result.current.actions.selectConversation({ conversation_id: 'OLD-1' }); });
    expect(result.current.messages).toEqual([
      { id: 'u1', role: 'user', text: 'pregunta', at: expect.any(Number) },
      { id: 'a1', role: 'copilot', text: 'respuesta', at: expect.any(Number), rateable: true, rating: { value: 'down', comment: 'mal' } },
      { id: 'R3', role: 'copilot', text: 'antigua', at: expect.any(Number), rateable: false, rating: null },
    ]);

    // Already down: re-rating down (with a comment) is no new correction.
    await act(async () => { await result.current.actions.rateMessage('a1', 'down', 'otra'); });
    expect(api.rateAgentMessage).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 'OLD-1', messageId: 'a1' }));
    expect(events('copilot_correction_needed')).toHaveLength(0);

    // A new conversation starts with nothing rated.
    act(() => { result.current.actions.startNewConversation(); });
    expect(result.current.messages).toEqual([]);
    await runTurn([user('u9', 'x'), assistant('a9', 'y')]);
    await flush();
    expect(reply(result, 'a9')).toMatchObject({ rateable: true, rating: null });
  });
});

describe('copilot_session_started', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getAgentConversationMessages.mockResolvedValue([]);
  });

  it('fires once on the first message of a conversation, again for a new one', async () => {
    const { result } = setup();
    const first = result.current.conversationId;
    await act(async () => { await result.current.actions.sendMessage('hola'); });
    await act(async () => { await result.current.actions.sendMessage('otra'); });
    expect(events('copilot_session_started')).toEqual([{ target: 'agent-chat', conversationId: first }]);

    act(() => { result.current.actions.startNewConversation(); });
    const second = result.current.conversationId;
    await act(async () => { await result.current.actions.sendMessage('nueva'); });
    expect(events('copilot_session_started')).toEqual([
      { target: 'agent-chat', conversationId: first },
      { target: 'agent-chat', conversationId: second },
    ]);
  });

  it('does not fire when continuing a stored conversation', async () => {
    const { result } = setup();
    api.getAgentConversationMessages.mockResolvedValue([
      { id: 'R1', external_id: 'u1', role: 'user', text: 'pregunta' },
      { id: 'R2', external_id: 'a1', role: 'copilot', text: 'respuesta' },
    ]);
    await act(async () => { await result.current.actions.selectConversation({ conversation_id: 'OLD-1' }); });
    await act(async () => { await result.current.actions.sendMessage('sigo'); });
    expect(events('copilot_session_started')).toHaveLength(0);
  });

  it('an empty message starts nothing', async () => {
    const { result } = setup();
    await act(async () => { await result.current.actions.sendMessage('   '); });
    expect(events('copilot_session_started')).toHaveLength(0);
  });

  it('opening from the page-help suggestion tells the panel it is page help', async () => {
    const onOpenCopilot = vi.fn();
    const { result } = setup(onOpenCopilot);
    act(() => { result.current.actions.showPageHelp(); });
    expect(onOpenCopilot).toHaveBeenCalledWith({ target: 'page-help' });
    // No suggestion: nothing was sent, so no session started.
    expect(events('copilot_session_started')).toHaveLength(0);
  });
});
