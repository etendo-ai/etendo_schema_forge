/**
 * @covers tools/app-shell/src/components/copilot/useAiCopilotChat.js
 * safe-sw-update: the user's message is saved when sent; busy registry while answering.
 * History wiring of the agent chat: lazy conversation creation, one batch append per finished
 * turn, no save on error/abort, hydration, and resilience to save failures.
 * `useChat` is replaced by a small controllable fake so turns can be scripted.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
      if (options.id === 'etendo-go-page-help') return idle();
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

const flag = vi.hoisted(() => ({ on: true }));
vi.mock('@/lib/flags', () => ({ SAFE_SW_UPDATE: 'safe-sw-update', useFeatureFlag: () => flag.on }));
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
import { useAiCopilotChat } from '../useAiCopilotChat.js';
import { hasWorkInProgress, resetWorkInProgress } from '@/lib/workInProgress.js';

const user = (id, t) => ({ id, role: 'user', parts: [{ type: 'text', text: t }] });
const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
const setup = () => renderHook(() => useAiCopilotChat({ onOpenCopilot: vi.fn(), menuGroups: [] }));

describe('agent chat safe-sw-update', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    flag.on = true;
    resetWorkInProgress();
    api.createAgentConversation.mockResolvedValue({ success: true });
    api.appendAgentMessages.mockResolvedValue({ success: true });
  });

  it('saves the user message as soon as it is sent, before the answer ends', async () => {
    setup();
    await act(async () => { globalThis.__chat.setMessages([user('u1', 'hola')]); globalThis.__chat.setStatus('submitted'); });
    await flush();
    expect(api.createAgentConversation).toHaveBeenCalledTimes(1);
    expect(api.appendAgentMessages).toHaveBeenCalledTimes(1);
    expect(api.appendAgentMessages.mock.calls[0][0].messages).toEqual([{ role: 'user', text: 'hola', external_id: 'u1' }]);
  });

  it('marks work in progress and installs beforeunload only while answering', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    setup();
    expect(hasWorkInProgress()).toBe(false);
    await act(async () => { globalThis.__chat.setMessages([user('u1', 'hola')]); globalThis.__chat.setStatus('streaming'); });
    expect(hasWorkInProgress()).toBe(true);
    expect(add.mock.calls.some(c => c[0] === 'beforeunload')).toBe(true);
    await act(async () => { globalThis.__chat.setStatus('ready'); });
    expect(hasWorkInProgress()).toBe(false);
  });

  it('flag off: no early save and no work registered', async () => {
    flag.on = false;
    setup();
    await act(async () => { globalThis.__chat.setMessages([user('u1', 'hola')]); globalThis.__chat.setStatus('submitted'); });
    await flush();
    expect(api.appendAgentMessages).not.toHaveBeenCalled();
    expect(hasWorkInProgress()).toBe(false);
  });
});
