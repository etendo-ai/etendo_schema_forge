/**
 * @covers tools/app-shell/src/components/copilot/useAiCopilotChat.js
 * @covers tools/app-shell/src/components/copilot/chatAttachments.js
 */
/**
 * Files in the agent chat (native support, F4): picking, the limits, what is sent with the message, and what
 * the request body carries. `useChat` is a small fake whose sendMessage is observable.
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendMessage = vi.fn();

vi.mock('@ai-sdk/react', async () => {
  const React = await import('react');
  return {
    useChat: (options) => {
      const [messages, setMessages] = React.useState([]);
      if (options.id === 'etendo-go-page-help') {
        return { messages: [], status: 'ready', error: undefined, sendMessage: vi.fn(), addToolOutput: vi.fn(), stop: vi.fn(), setMessages: vi.fn(), clearError: vi.fn(), regenerate: vi.fn() };
      }
      globalThis.__setChatMessages = setMessages;
      return {
        messages, status: 'ready', error: undefined, setMessages, sendMessage,
        stop: vi.fn(), clearError: vi.fn(), addToolOutput: vi.fn(), regenerate: vi.fn(),
      };
    },
  };
});

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, DefaultChatTransport: class { constructor(options) { globalThis.__transportOptions = options; } } };
});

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
  renameAgentConversation: vi.fn(),
  archiveAgentConversation: vi.fn().mockResolvedValue({}),
  restoreAgentConversation: vi.fn(),
  permanentDeleteAgentConversation: vi.fn(),
}));

import { useAiCopilotChat } from '../useAiCopilotChat.js';

const setup = (attachmentsEnabled = true) => renderHook(() => useAiCopilotChat({ onOpenCopilot: vi.fn(), menuGroups: [], attachmentsEnabled }));
const pick = (result, ...files) => act(async () => { await result.current.actions.attachFiles(files); });
const text = (name, content = 'hola', type = 'text/plain') => new File([content], name, { type });

describe('agent chat attachments', () => {
  beforeEach(() => { sendMessage.mockReset(); sendMessage.mockResolvedValue(undefined); });

  it('keeps the picked files pending, with their names, until the message is sent', async () => {
    const { result } = setup();
    await pick(result, text('a.txt'), new File(['x'], 'b.png', { type: 'image/png' }));
    expect(result.current.files.map(f => f.filename)).toEqual(['a.txt', 'b.png']);
    expect(result.current.error).toBe('');
  });

  it('sends the text and the files as file parts, then clears them', async () => {
    const { result } = setup();
    await pick(result, text('a.txt', 'hola'));
    await act(async () => { await result.current.actions.sendMessage('mira esto'); });
    expect(sendMessage).toHaveBeenCalledWith({
      text: 'mira esto',
      files: [{ type: 'file', mediaType: 'text/plain', filename: 'a.txt', url: 'data:text/plain;base64,aG9sYQ==' }],
    });
    expect(result.current.files).toEqual([]);
  });

  it('sends a message with only a file; with neither text nor file it sends nothing', async () => {
    const { result } = setup();
    await act(async () => { await result.current.actions.sendMessage('   '); });
    expect(sendMessage).not.toHaveBeenCalled();
    await pick(result, text('a.txt'));
    await act(async () => { await result.current.actions.sendMessage(''); });
    expect(sendMessage).toHaveBeenCalledWith({
      files: [{ type: 'file', mediaType: 'text/plain', filename: 'a.txt', url: 'data:text/plain;base64,aG9sYQ==' }],
    });
  });

  it('a text-only message is sent exactly as before', async () => {
    const { result } = setup();
    await act(async () => { await result.current.actions.sendMessage(' hola '); });
    expect(sendMessage).toHaveBeenCalledWith({ text: 'hola' });
  });

  it('says what could not be attached and why, and still attaches the rest', async () => {
    const { result } = setup();
    await pick(result, text('ok.txt'), new File(['x'], 'voz.mp3', { type: 'audio/mpeg' }));
    expect(result.current.files.map(f => f.filename)).toEqual(['ok.txt']);
    expect(result.current.error).toContain('voz.mp3');
    expect(result.current.error).toContain('imágenes, PDF, Word, Excel, CSV y texto');
    act(() => result.current.actions.dismissError());
    expect(result.current.error).toBe('');
  });

  it('stops at 10 files', async () => {
    const { result } = setup();
    await pick(result, ...Array.from({ length: 12 }, (_, i) => text(`f${i}.txt`)));
    expect(result.current.files).toHaveLength(10);
    expect(result.current.error).toContain('máximo 10 archivos');
  });

  it('clears pending files on conversation switch and new conversation', async () => {
    const { result } = setup();
    await pick(result, text('a.txt'));
    await act(async () => { await result.current.actions.selectConversation({ conversation_id: 'conv-b' }); });
    expect(result.current.files).toEqual([]);
    await pick(result, text('c.txt'));
    act(() => result.current.actions.startNewConversation());
    expect(result.current.files).toEqual([]);
  });

  it('drops a read that finishes after the conversation switched', async () => {
    const { result } = setup();
    let pending;
    act(() => { pending = result.current.actions.attachFiles([text('late.txt')]); });
    await act(async () => { await result.current.actions.selectConversation({ conversation_id: 'conv-b' }); });
    await act(async () => { await pending; });
    expect(result.current.files).toEqual([]);
  });

  it('reserves slots synchronously: two quick picks cannot exceed 10 files', async () => {
    const { result } = setup();
    await act(async () => {
      const first = result.current.actions.attachFiles(Array.from({ length: 6 }, (_, i) => text(`a${i}.txt`)));
      const second = result.current.actions.attachFiles(Array.from({ length: 6 }, (_, i) => text(`b${i}.txt`)));
      await Promise.all([first, second]);
    });
    expect(result.current.files).toHaveLength(10);
  });

  it('gives the files back when the send fails', async () => {
    const { result } = setup();
    await pick(result, text('a.txt'));
    sendMessage.mockRejectedValueOnce(new Error('boom'));
    await act(async () => { await result.current.actions.sendMessage('hola').catch(() => {}); });
    expect(result.current.files.map(f => f.filename)).toEqual(['a.txt']);
  });

  it('removes a pending file', async () => {
    const { result } = setup();
    await pick(result, text('a.txt'), text('b.txt'));
    act(() => result.current.actions.removeFile(0));
    expect(result.current.files.map(f => f.filename)).toEqual(['b.txt']);
  });

  it('shows the names of the files of a user message under it', async () => {
    const { result } = setup();
    await act(async () => {
      globalThis.__setChatMessages([{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'mira' }, { type: 'file', mediaType: 'image/png', filename: 'saldo.png', url: 'data:image/png;base64,QQ==' }] }]);
    });
    expect(result.current.messages[0].files).toEqual([{ name: 'saldo.png' }]);
  });

  it('without attachments enabled (native support off) nothing is sent but the text', async () => {
    const { result } = setup(false);
    await pick(result, text('a.txt'));
    await act(async () => { await result.current.actions.sendMessage('hola'); });
    expect(sendMessage).toHaveBeenCalledWith({ text: 'hola' });
  });

  it('the request body carries the files of the message being sent only; earlier files keep their names, no bytes', () => {
    setup();
    const prepare = globalThis.__transportOptions.prepareSendMessagesRequest;
    const messages = [
      { id: 'm1', role: 'user', parts: [{ type: 'file', mediaType: 'image/png', filename: 'viejo.png', url: 'data:image/png;base64,QUJD' }] },
      { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: 'ok' }] },
      { id: 'm3', role: 'user', parts: [{ type: 'file', mediaType: 'image/png', filename: 'nuevo.png', url: 'data:image/png;base64,REVG' }] },
    ];
    const { body } = prepare({ id: 'chat-1', messages, body: { locale: 'es_ES' }, trigger: 'submit-message', messageId: undefined });
    expect(body.id).toBe('chat-1');
    expect(body.locale).toBe('es_ES');
    expect(body.trigger).toBe('submit-message');
    expect(body.messages[0].parts[0].url).toBe('data:image/png;base64,');
    expect(body.messages[2].parts[0].url).toBe('data:image/png;base64,REVG');
  });
});
