import { renderHook, render, screen, fireEvent } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const flag = { on: true };
const caps = { value: {} };
const legacy = {
  state: { conversations: [{ conversation_id: 'LEG' }], archivedConversations: [], attachments: [], labels: {}, conversationId: null },
  actions: { clearAttachments: vi.fn(), loadConversations: vi.fn(), selectConversation: vi.fn() },
};
const aiActions = {
  loadConversations: vi.fn(), loadArchivedConversations: vi.fn(), selectConversation: vi.fn(),
  deleteConversation: vi.fn(), restoreConversation: vi.fn(), permanentDelete: vi.fn(), renameConversation: vi.fn(),
  sendMessage: vi.fn(), setInput: vi.fn(), resetConversation: vi.fn(), startNewConversation: vi.fn(),
  requestPageHelp: vi.fn(), showPageHelp: vi.fn(), retry: vi.fn(), dismissError: vi.fn(),
  attachFiles: vi.fn(), removeFile: vi.fn(),
};
const ai = {
  messages: [], input: '', isSending: false, error: '', pageHelpSuggestion: '', pageHelpError: '',
  pageHelpActive: false, pageHelpLoading: false, conversationId: 'AGENT-1',
  conversations: [{ conversation_id: 'AGENT-1', title: 'hola' }],
  archivedConversations: [{ conversation_id: 'ARC' }],
  isLoadingConversations: false, isLoadingArchivedConversations: false, isLoadingMessages: false,
  actions: aiActions,
  files: [{ type: 'file', filename: 'saldo.png', size: 3 }],
};

vi.mock('../copilot/useCopilotChat.js', () => ({ useCopilotChat: () => legacy }));
vi.mock('../copilot/useAiCopilotChat.js', () => ({ useAiCopilotChat: () => ai }));
vi.mock('@/auth/AuthContext.jsx', () => ({ useAuth: () => ({ token: 'tk' }) }));
vi.mock('@/lib/flags', () => ({ useFeatureFlag: () => flag.on, WEBMCP_AGENT_CHAT: 'webmcp-agent-chat' }));
vi.mock('@/hooks/useCapabilitiesSafe.js', () => ({ useCapabilitiesSafe: () => caps.value }));

import { CopilotProvider, useCopilot } from '../CopilotContext.jsx';

const wrapper = ({ children }) => <CopilotProvider>{children}</CopilotProvider>;

describe('CopilotProvider history wiring', () => {
  beforeEach(() => { flag.on = true; });

  it('agent mode exposes the real conversations, ids and history actions', () => {
    const { result } = renderHook(() => useCopilot(), { wrapper });
    expect(result.current.state.conversations).toEqual(ai.conversations);
    expect(result.current.state.archivedConversations).toEqual(ai.archivedConversations);
    expect(result.current.state.conversationId).toBe('AGENT-1');
    expect(result.current.state.selectedAssistant.name).toBe('Etendo AI');
    for (const name of ['loadConversations', 'loadArchivedConversations', 'selectConversation', 'deleteConversation',
      'restoreConversation', 'permanentDelete', 'renameConversation', 'startNewConversation', 'retry', 'dismissError']) {
      expect(result.current.actions[name]).toBe(aiActions[name]);
    }
  });

  it('legacy mode keeps the legacy state and actions untouched', () => {
    flag.on = false;
    const { result } = renderHook(() => useCopilot(), { wrapper });
    expect(result.current.state.conversations).toEqual(legacy.state.conversations);
    expect(result.current.actions.selectConversation).toBe(legacy.actions.selectConversation);
  });
});

describe('unified help and support (Epic ETP-3504)', () => {
  beforeEach(() => { flag.on = true; caps.value = {}; });

  it('needs the agent chat AND the backend capability; the browser never evaluates the flag', () => {
    caps.value = { unifiedSupportCopilot: true };
    expect(renderHook(() => useCopilot(), { wrapper }).result.current.unifiedSupport).toBe(true);
    caps.value = {};
    expect(renderHook(() => useCopilot(), { wrapper }).result.current.unifiedSupport).toBe(false);
    flag.on = false;
    caps.value = { unifiedSupportCopilot: true };
    expect(renderHook(() => useCopilot(), { wrapper }).result.current.unifiedSupport).toBe(false);
  });

  it('names the assistant ValerIA when unified, Etendo AI otherwise', () => {
    caps.value = { unifiedSupportCopilot: true };
    expect(renderHook(() => useCopilot(), { wrapper }).result.current.state.selectedAssistant.name).toBe('ValerIA');
    caps.value = {};
    expect(renderHook(() => useCopilot(), { wrapper }).result.current.state.selectedAssistant.name).toBe('Etendo AI');
  });

  it('native support (F4): the chat takes files itself; otherwise the legacy file state stays as it was', () => {
    legacy.state.files = [];
    caps.value = { unifiedSupportCopilot: true, copilotNativeSupport: true };
    const native = renderHook(() => useCopilot(), { wrapper }).result.current;
    expect(native.state.files).toEqual([{ name: 'saldo.png', size: 3 }]);
    expect(native.state.fileAccept).toBe('image/*,.pdf,.docx,.xlsx,.csv,.txt,.md');
    expect(native.actions.attachFiles).toBe(aiActions.attachFiles);
    expect(native.actions.removeFile).toBe(aiActions.removeFile);

    for (const value of [{ unifiedSupportCopilot: true }, { copilotNativeSupport: true }, {}]) {
      caps.value = value;
      const other = renderHook(() => useCopilot(), { wrapper }).result.current;
      expect(other.state.files).toEqual([]);
      expect(other.state.fileAccept).toBeUndefined();
      expect(other.actions.attachFiles).toBeUndefined();
    }
  });

  it('maximized lives in the provider: it survives an unmount/remount of the consumer', () => {
    function Consumer() {
      const { maximized, setMaximized } = useCopilot();
      return <button type="button" onClick={() => setMaximized(true)}>{maximized ? 'max' : 'min'}</button>;
    }
    const Tree = ({ show }) => <CopilotProvider>{show ? <Consumer /> : null}</CopilotProvider>;
    const view = render(<Tree show />);
    expect(screen.getByRole('button').textContent).toBe('min');
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByRole('button').textContent).toBe('max');
    // The widget unmounts (e.g. on returning to the tab) and mounts again under the same provider.
    view.rerender(<Tree show={false} />);
    expect(screen.queryByRole('button')).toBeNull();
    view.rerender(<Tree show />);
    expect(screen.getByRole('button').textContent).toBe('max');
  });
});
