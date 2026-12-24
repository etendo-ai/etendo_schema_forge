/**
 * @covers tools/app-shell/src/components/copilot/useAiCopilotChat.js
 * Flag `support-human-turns`: a message that goes to the person from support gets a silent answer with a
 * transient mark. The real `useChat` reads it: nothing stays "typing", no assistant bubble, the message is marked.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: '/', search: '', hash: '' }),
  useNavigate: () => vi.fn(),
}));
vi.mock('@/auth/api.js', () => ({ buildWriteHeaders: () => ({}) }));
vi.mock('@/i18n', () => ({ useMenuLabel: () => (key) => key, useUI: () => (key) => key, getStoredLocale: () => 'es_ES' }));
vi.mock('../agentChatApi.js', () => ({
  createAgentConversation: vi.fn().mockResolvedValue({ success: true }),
  appendAgentMessages: vi.fn().mockResolvedValue({ success: true }),
  getAgentConversationMessages: vi.fn().mockResolvedValue([]),
  getAgentConversations: vi.fn().mockResolvedValue([]),
  getArchivedAgentConversations: vi.fn().mockResolvedValue([]),
}));

import * as api from '../agentChatApi.js';
import { useAiCopilotChat } from '../useAiCopilotChat.js';

const sse = (chunks) => new Response(
  `${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('')}data: [DONE]\n\n`,
  { headers: { 'Content-Type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' } },
);
const SENT = [{ type: 'data-sent-to-team', data: {}, transient: true }];
const ANSWER = [{ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: 'Desde Contactos.' }, { type: 'text-end', id: 't' }];
// Like a real request, the answer takes a moment: the chat is seen busy before it is done.
const answering = (chunks) => new Promise((resolve) => setTimeout(() => resolve(sse(chunks())), 150));
const setup = () => renderHook(() => useAiCopilotChat({ onOpenCopilot: vi.fn(), menuGroups: [] }));

describe('messages that go to the person from support', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('a silent turn ends at once, marked, with no assistant bubble, and is saved', async () => {
    vi.stubGlobal('fetch', vi.fn(() => answering(() => SENT)));
    const { result } = setup();
    let sending;
    act(() => { sending = result.current.actions.sendMessage('te puedo llamar?'); });
    await waitFor(() => expect(result.current.isSending).toBe(true));
    await act(async () => { await sending; });
    await waitFor(() => expect(result.current.isSending).toBe(false));
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]).toMatchObject({ role: 'user', text: 'te puedo llamar?', sentToTeam: true });
    expect(result.current.error).toBeFalsy();
    await waitFor(() => expect(api.appendAgentMessages).toHaveBeenCalled());
    expect(api.appendAgentMessages.mock.calls[0][0].messages.map((m) => m.role)).toEqual(['user']);
  });

  it('a repeated text is marked only on the turn that went to the person', async () => {
    const replies = [ANSWER, SENT];
    vi.stubGlobal('fetch', vi.fn(() => answering(() => replies.shift())));
    const { result } = setup();
    await act(async () => { await result.current.actions.sendMessage('si'); });
    await waitFor(() => expect(result.current.isSending).toBe(false));
    await act(async () => { await result.current.actions.sendMessage('si'); });
    await waitFor(() => expect(result.current.isSending).toBe(false));
    const mine = result.current.messages.filter((m) => m.role === 'user');
    expect(mine.map((m) => Boolean(m.sentToTeam))).toEqual([false, true]);
  });
});
