/**
 * @covers tools/app-shell/src/components/CopilotWidget.jsx
 */
// Vitest render tests for CopilotWidget.jsx
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import React from 'react';

// ── Mocks ────────────────────────────────────────────────────────────────────

vi.mock('@/i18n', () => ({
  useUI: () => (key) => key,
}));

vi.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: '/sales-order' }),
}));

const mockActions = {
  loadBootstrap: vi.fn(),
  attachCurrentWindow: vi.fn(),
  syncAttachments: vi.fn(),
  selectAssistant: vi.fn(),
  resetConversation: vi.fn(),
  setFilter: vi.fn(),
  sendMessage: vi.fn(),
  uploadFile: vi.fn(),
  removeFile: vi.fn(),
  removeAttachment: vi.fn(),
  setInput: vi.fn(),
  selectConversation: vi.fn(),
  startNewConversation: vi.fn(),
  loadConversations: vi.fn(),
  loadArchivedConversations: vi.fn(),
  deleteConversation: vi.fn(),
  restoreConversation: vi.fn(),
  permanentDelete: vi.fn(),
  renameConversation: vi.fn(),
};

const mockState = {
  messages: [],
  input: '',
  isSending: false,
  assistants: [],
  selectedAssistant: null,
  filter: '',
  files: [],
  attachments: [],
  conversations: [],
  archivedConversations: [],
  conversationId: null,
  isLoadingAssistants: false,
  isLoadingConversations: false,
  labels: {},
  error: null,
};

let mockUnified = false;
let mockSending = false;
const mockSupportLoad = vi.fn();
let mockSupportConvs = [];
let mockSupportThread = { messages: [], activeConversationId: null };
let mockHumanTurns = false;
vi.mock('../copilot/useSupportHumanTurns.js', () => ({
  useSupportHumanTurns: (enabled) => enabled && mockHumanTurns,
}));
const mockSupportSelect = vi.fn();
const mockSupportLoadMessages = vi.fn();
let mockPendingUnread = false;
const mockClearPending = vi.fn();
vi.mock('../support/SupportChatContext.jsx', () => ({
  useSupportChatSafe: () => ({
    state: { conversations: mockSupportConvs, ...mockSupportThread },
    actions: {
      loadConversations: mockSupportLoad,
      selectConversation: mockSupportSelect,
      loadMessages: mockSupportLoadMessages,
    },
  }),
}));

let mockIsOpen = false;
let mockCloseFn = vi.fn();
let mockToggleFn = vi.fn();

vi.mock('../CopilotContext', () => ({
  useCopilot: () => {
    // maximized lives in the provider; a hook-local state stands in for it here.
    const [maximized, setMaximized] = React.useState(false);
    return {
    maximized,
    setMaximized,
    pendingUnread: mockPendingUnread,
    clearPendingUnread: mockClearPending,
    isOpen: mockIsOpen,
    close: mockCloseFn,
    toggle: mockToggleFn,
    state: { ...mockState, isSending: mockSending },
    actions: mockActions,
    unifiedSupport: mockUnified,
    };
  },
}));

vi.mock('../CurrentWindowContext', () => ({
  useCurrentWindowContext: () => ({ current: null }),
}));

vi.mock('@phosphor-icons/react', () => ({
  ArrowLeftIcon: (p) => <span {...p} />,
  RobotIcon: (p) => <span {...p} />,
  ClockCounterClockwiseIcon: (p) => <span {...p} />,
  PlusIcon: (p) => <span {...p} />,
  ArrowsOutIcon: (p) => <span {...p} />,
  ArrowsInIcon: (p) => <span {...p} />,
  SparkleIcon: (p) => <span {...p} />,
  XIcon: (p) => <span {...p} />,
  CircleNotchIcon: (p) => <span {...p} />,
}));

vi.mock('@/components/ui/button.jsx', () => ({
  Button: ({ children, onClick, ...rest }) => (
    <button onClick={onClick} {...rest}>{children}</button>
  ),
}));

vi.mock('@/components/ui/card.jsx', () => ({
  Card: ({ children, className }) => <div className={className}>{children}</div>,
  CardContent: ({ children, className }) => <div className={className}>{children}</div>,
  CardHeader: ({ children, className }) => <div className={className}>{children}</div>,
  CardTitle: ({ children, className }) => <div className={className}>{children}</div>,
}));

vi.mock('@/components/ui/separator.jsx', () => ({
  Separator: () => <hr />,
}));

vi.mock('@/lib/utils', () => ({
  cn: (...args) => args.filter(Boolean).join(' '),
}));

vi.mock('../copilot/AssistantSelector.jsx', () => ({
  AssistantSelector: (props) => <div data-testid="assistant-selector">AssistantSelector</div>,
}));

vi.mock('../copilot/ConversationSidebar.jsx', () => ({
  ConversationSidebar: (props) => (
    <div data-testid="conversation-sidebar">
      {(props.conversations || []).map((c) => (
        <button key={c.conversation_id} onClick={() => props.onSelect(c)}>
          {c.title}
          {c.unread && <span data-testid="unread-dot" />}
        </button>
      ))}
    </div>
  ),
}));

let lastChatProps = null;
vi.mock('../copilot/ChatView.jsx', () => ({
  ChatView: (props) => {
    lastChatProps = props;
    return <div data-testid="chat-view" data-welcome={props.welcomeMessage}>ChatView</div>;
  },
}));

// ── Import under test ───────────────────────────────────────────────────────

import { render, screen, fireEvent, act } from '@testing-library/react';
import { CopilotWidget } from '../CopilotWidget.jsx';

// ── Tests ───────────────────────────────────────────────────────────────────

describe('CopilotWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsOpen = false;
  });

  it('renders the FAB button by default', () => {
    render(<CopilotWidget />);
    const fab = screen.getByRole('button', { name: 'openCopilot' });
    expect(fab).toBeTruthy();
  });

  it('hides FAB when hideTrigger=true', () => {
    render(<CopilotWidget hideTrigger />);
    expect(screen.queryByRole('button', { name: 'openCopilot' })).toBeNull();
  });

  it('calls toggle when FAB is clicked', () => {
    render(<CopilotWidget />);
    fireEvent.click(screen.getByRole('button', { name: 'openCopilot' }));
    expect(mockToggleFn).toHaveBeenCalled();
  });

  it('panel has pointer-events-none when closed', () => {
    const { container } = render(<CopilotWidget />);
    const panel = container.querySelector('.fixed.z-50');
    expect(panel.className).toContain('pointer-events-none');
  });

  it('shows AssistantSelector when no assistant is selected and panel is open', () => {
    mockIsOpen = true;
    render(<CopilotWidget />);
    expect(screen.getByTestId('assistant-selector')).toBeTruthy();
  });

  it('shows panel with pointer-events-auto when open', () => {
    mockIsOpen = true;
    const { container } = render(<CopilotWidget />);
    const panel = container.querySelector('.fixed.z-50');
    expect(panel.className).toContain('pointer-events-auto');
  });

  it('renders close button(s) when open', () => {
    mockIsOpen = true;
    render(<CopilotWidget />);
    const closeBtns = screen.getAllByRole('button', { name: 'closeCopilot' });
    // Header close + FAB (when open, FAB shows X with closeCopilot label)
    expect(closeBtns.length).toBeGreaterThanOrEqual(1);
  });

  it('renders maximize button in header when open', () => {
    mockIsOpen = true;
    render(<CopilotWidget />);
    const maxBtn = screen.getByRole('button', { name: 'copilotMaximize' });
    expect(maxBtn).toBeTruthy();
  });

  it('shows "copilot" title when no assistant selected', () => {
    mockIsOpen = true;
    render(<CopilotWidget />);
    expect(document.body.textContent).toContain('copilot');
  });
});

describe('CopilotWidget — unified support (Epic ETP-3504)', () => {
  it('re-reads the support cases as soon as a Copilot answer ends', async () => {
    const { render } = await import('@testing-library/react');
    const { CopilotWidget } = await import('../CopilotWidget.jsx');
    mockUnified = true;
    mockIsOpen = true;
    mockSending = true;
    const view = render(<CopilotWidget />);
    mockSupportLoad.mockClear();
    mockSending = false;
    view.rerender(<CopilotWidget />);
    expect(mockSupportLoad).toHaveBeenCalledTimes(1);
    view.unmount();
    mockUnified = false;
    mockIsOpen = false;
  });

  it.each([
    [true, 'copilotWelcomeValeria'],
    [false, 'copilotWelcome'],
  ])('unified=%s: welcome message key is %s; Sparkles next to the title only when unified', (unified, key) => {
    mockUnified = unified;
    mockIsOpen = true;
    mockState.selectedAssistant = { app_id: 'etendo-go-ai', name: unified ? 'ValerIA' : 'Etendo AI' };
    try {
      render(<CopilotWidget />);
      expect(screen.getByTestId('chat-view').getAttribute('data-welcome')).toBe(key);
      expect(screen.queryByTestId('UnifiedSparkles__bbc4ba') !== null).toBe(unified);
      if (unified) {
        expect(screen.getByTestId('UnifiedSparkles__bbc4ba').nextElementSibling.textContent).toBe('ValerIA');
      }
    } finally {
      mockState.selectedAssistant = null;
      mockUnified = false;
      mockIsOpen = false;
    }
  });

  describe('back arrow', () => {
    const setup = (unified) => {
      mockUnified = unified;
      mockIsOpen = true;
      mockState.selectedAssistant = { app_id: 'etendo-go-ai', name: 'X' };
    };
    afterEach(() => {
      mockState.selectedAssistant = null;
      mockUnified = false;
      mockIsOpen = false;
    });

    it('unified + small + chat: the arrow opens the conversation list', () => {
      setup(true);
      render(<CopilotWidget />);
      expect(screen.getByTestId('chat-view')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'copilotBackToProfiles' }));
      expect(mockActions.loadConversations).toHaveBeenCalled();
      expect(mockActions.selectAssistant).not.toHaveBeenCalled();
      expect(screen.getByTestId('conversation-sidebar')).toBeTruthy();
      // While the list is shown there is no arrow.
      expect(screen.queryByRole('button', { name: 'copilotBackToProfiles' })).toBeNull();
    });

    it('unified + maximized: no arrow', () => {
      setup(true);
      render(<CopilotWidget />);
      fireEvent.click(screen.getByRole('button', { name: 'copilotMaximize' }));
      expect(screen.queryByRole('button', { name: 'copilotBackToProfiles' })).toBeNull();
    });

    it('flag off: the arrow still goes back to the assistant selection', () => {
      setup(false);
      mockActions.selectAssistant.mockClear();
      render(<CopilotWidget />);
      fireEvent.click(screen.getByRole('button', { name: 'copilotBackToProfiles' }));
      expect(mockActions.selectAssistant).toHaveBeenCalledWith(null);
    });
  });

  it('opened from the help menu with unread support activity: lands on the newest unread case', async () => {
    mockUnified = true;
    mockIsOpen = true;
    mockPendingUnread = true;
    mockState.selectedAssistant = { app_id: 'etendo-go-ai', name: 'ValerIA' };
    mockSupportConvs = [
      { id: 'OLD1', subject: 'Viejo', unread: true, lastActivity: '2026-11-01T10:00:00Z' },
      { id: 'NEW1', subject: 'Nuevo', unread: true, lastActivity: '2026-11-30T10:00:00Z' },
      { id: 'READ', subject: 'Leido', unread: false, lastActivity: '2026-11-30T12:00:00Z' },
    ];
    try {
      render(<CopilotWidget />);
      expect(await screen.findByTestId('SupportCaseView')).toBeTruthy();
      expect(mockClearPending).toHaveBeenCalled();
      expect(screen.queryByTestId('conversation-sidebar')).toBeNull();
    } finally {
      mockUnified = false;
      mockIsOpen = false;
      mockPendingUnread = false;
      mockState.selectedAssistant = null;
      mockSupportConvs = [];
    }
  });

  it.each([
    ['a ticket', { jiraTicketKey: 'EGS-627', status: 'open' }, true],
    ['no ticket', {}, false],
  ])('header chips for a linked chat with %s', (_name, extra, expected) => {
    mockUnified = true;
    mockIsOpen = true;
    mockState.selectedAssistant = { app_id: 'etendo-go-ai', name: 'ValerIA' };
    mockState.conversationId = '0f8fad5b-d9cb-469f-a165-70867728950e';
    mockSupportConvs = [{ id: '0F8FAD5BD9CB469FA16570867728950E', subject: 'x', ...extra }];
    try {
      render(<CopilotWidget />);
      expect(screen.queryByTestId('SupportTicketChips') !== null).toBe(expected);
      if (expected) expect(screen.getByTestId('SupportTicketChips').textContent).toContain('EGS-627');
    } finally {
      mockUnified = false;
      mockIsOpen = false;
      mockState.selectedAssistant = null;
      mockState.conversationId = null;
      mockSupportConvs = [];
    }
  });

  describe('a linked case is only loaded (and marked read) while its chat is on screen', () => {
    const chatId = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const caseId = '0F8FAD5BD9CB469FA16570867728950E';
    const supportCase = (lastActivity, unread) => [{ id: caseId, subject: 'x', lastActivity, unread }];
    const newReply = (view) => {
      mockSupportConvs = supportCase('2026-12-23T10:05:00Z', true);
      view.rerender(<CopilotWidget />);
    };
    const showList = () => fireEvent.click(screen.getByRole('button', { name: 'copilotConversations' }));
    beforeEach(() => {
      vi.clearAllMocks();
      mockUnified = true;
      mockIsOpen = true;
      mockState.selectedAssistant = { app_id: 'etendo-go-ai', name: 'ValerIA' };
      mockState.conversationId = chatId;
      mockState.conversations = [{ conversation_id: chatId, title: 'Mi chat' }];
      mockSupportConvs = supportCase('2026-12-23T10:00:00Z', false);
    });
    afterEach(() => {
      mockUnified = false;
      mockIsOpen = false;
      mockState.selectedAssistant = null;
      mockState.conversationId = null;
      mockState.conversations = [];
      mockSupportConvs = [];
    });

    it('small window on the list: a new reply is not loaded and the row shows the unread dot', () => {
      const view = render(<CopilotWidget />);
      showList();
      expect(mockSupportSelect).toHaveBeenLastCalledWith(null);
      mockSupportLoadMessages.mockClear();
      newReply(view);
      expect(mockSupportLoadMessages).not.toHaveBeenCalled();
      expect(screen.getByTestId('unread-dot')).toBeTruthy();
    });

    it('selecting the already active conversation in the list loads it right away', () => {
      const view = render(<CopilotWidget />);
      showList();
      newReply(view);
      mockSupportLoadMessages.mockClear();
      fireEvent.click(screen.getByRole('button', { name: 'Mi chat' }));
      expect(mockSupportLoadMessages).toHaveBeenCalledWith(caseId, true);
      expect(mockSupportSelect).toHaveBeenLastCalledWith(caseId);
    });

    it.each([
      ['the chat on screen', () => {}],
      ['the window maximized from the list', () => {
        showList();
        fireEvent.click(screen.getByRole('button', { name: 'copilotMaximize' }));
      }],
    ])('with %s a new reply is loaded', (_name, arrange) => {
      const view = render(<CopilotWidget />);
      arrange();
      mockSupportLoadMessages.mockClear();
      newReply(view);
      expect(mockSupportLoadMessages).toHaveBeenCalledWith(caseId, true);
    });

    it('panel closed: nothing is loaded', () => {
      mockIsOpen = false;
      const view = render(<CopilotWidget />);
      newReply(view);
      expect(mockSupportLoadMessages).not.toHaveBeenCalled();
    });
  });

  it.each([
    ['on', true, [true, false]],
    ['off', false, [false, false]],
  ])('capability supportHumanTurns %s: what the case stored from the user is noted in the chat', (_name, on, expected) => {
    const caseId = '0F8FAD5BD9CB469FA16570867728950E';
    mockUnified = true;
    mockIsOpen = true;
    mockHumanTurns = on;
    mockState.selectedAssistant = { app_id: 'etendo-go-ai', name: 'ValerIA' };
    mockState.conversationId = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const at = Date.parse('2026-12-24T10:00:00Z');
    mockState.messages = [
      { id: 'a', role: 'user', text: 'te puedo llamar?', at },
      { id: 'b', role: 'user', text: '¿cómo creo un cliente?', at: at + 60000 },
    ];
    mockSupportConvs = [{ id: caseId, subject: 'x' }];
    mockSupportThread = {
      activeConversationId: caseId,
      messages: [{ id: 'm1', sender: 'user', text: 'te puedo llamar?', timestamp: '2026-12-24T10:00:02' }],
    };
    try {
      render(<CopilotWidget />);
      expect(lastChatProps.messages.map((m) => Boolean(m.sentToTeam))).toEqual(expected);
    } finally {
      mockUnified = false;
      mockIsOpen = false;
      mockHumanTurns = false;
      mockState.selectedAssistant = null;
      mockState.conversationId = null;
      mockState.messages = [];
      mockSupportConvs = [];
      mockSupportThread = { messages: [], activeConversationId: null };
    }
  });

  it('the chat gets a new conversation key each time the panel is reopened', () => {
    mockState.selectedAssistant = { app_id: 'a1', name: 'Assistant' };
    mockState.conversationId = 'conv-1';
    mockIsOpen = true;
    try {
      const view = render(<CopilotWidget />);
      const first = lastChatProps.conversationKey;
      expect(first).toContain('conv-1');
      mockIsOpen = false;
      view.rerender(<CopilotWidget />);
      expect(lastChatProps.conversationKey).toBe(first);
      mockIsOpen = true;
      view.rerender(<CopilotWidget />);
      expect(lastChatProps.conversationKey).not.toBe(first);
    } finally {
      mockState.selectedAssistant = null;
      mockState.conversationId = null;
      mockIsOpen = false;
    }
  });

  it('a new reply re-reads the linked case without selecting it again (the thread is not emptied)', () => {
    mockUnified = true;
    mockIsOpen = true;
    mockState.selectedAssistant = { app_id: 'etendo-go-ai', name: 'ValerIA' };
    mockState.conversationId = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const caseAt = (lastActivity) => [{ id: '0F8FAD5BD9CB469FA16570867728950E', subject: 'x', lastActivity }];
    mockSupportConvs = caseAt('2026-12-23T10:00:00Z');
    try {
      const view = render(<CopilotWidget />);
      mockSupportSelect.mockClear();
      mockSupportLoadMessages.mockClear();
      mockSupportConvs = caseAt('2026-12-23T10:05:00Z');
      view.rerender(<CopilotWidget />);
      expect(mockSupportLoadMessages).toHaveBeenCalledTimes(1);
      expect(mockSupportSelect).not.toHaveBeenCalled();
    } finally {
      mockUnified = false;
      mockIsOpen = false;
      mockState.selectedAssistant = null;
      mockState.conversationId = null;
      mockSupportConvs = [];
    }
  });

  describe('a background browser tab does not read the linked case', () => {
    const caseId = '0F8FAD5BD9CB469FA16570867728950E';
    const supportCase = (lastActivity, unread) => [{ id: caseId, subject: 'x', lastActivity, unread }];
    const setTab = (visibility) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    };
    beforeEach(() => {
      vi.clearAllMocks();
      mockUnified = true;
      mockIsOpen = true;
      mockState.selectedAssistant = { app_id: 'etendo-go-ai', name: 'ValerIA' };
      mockState.conversationId = '0f8fad5b-d9cb-469f-a165-70867728950e';
      mockState.conversations = [{ conversation_id: mockState.conversationId, title: 'Mi chat' }];
      mockSupportConvs = supportCase('2026-12-23T10:00:00Z', false);
    });
    afterEach(() => {
      delete document.visibilityState;
      mockUnified = false;
      mockIsOpen = false;
      mockState.selectedAssistant = null;
      mockState.conversationId = null;
      mockState.conversations = [];
      mockSupportConvs = [];
    });

    it('hidden: a new reply is not loaded and stays unread; visible again: loaded once, never unselected', () => {
      const view = render(<CopilotWidget />);
      mockSupportLoadMessages.mockClear();
      mockSupportSelect.mockClear();
      setTab('hidden');
      mockSupportConvs = supportCase('2026-12-23T10:05:00Z', true);
      view.rerender(<CopilotWidget />);
      expect(mockSupportLoadMessages).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'copilotConversations' }));
      expect(screen.getByTestId('unread-dot')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Mi chat' }));
      expect(mockSupportLoadMessages).not.toHaveBeenCalled();
      mockSupportSelect.mockClear();
      setTab('visible');
      expect(mockSupportLoadMessages).toHaveBeenCalledTimes(1);
      expect(mockSupportLoadMessages).toHaveBeenCalledWith(caseId, true);
      // Selecting again (or unselecting) empties the thread.
      expect(mockSupportSelect).not.toHaveBeenCalled();
    });

    it('hiding and showing the tab does not unselect the case', () => {
      render(<CopilotWidget />);
      mockSupportSelect.mockClear();
      setTab('hidden');
      setTab('visible');
      expect(mockSupportSelect).not.toHaveBeenCalled();
    });
  });

  describe('header chips only while a conversation is displayed', () => {
    const setup = () => {
      mockUnified = true;
      mockIsOpen = true;
      mockState.selectedAssistant = { app_id: 'etendo-go-ai', name: 'ValerIA' };
      mockState.conversationId = '0f8fad5b-d9cb-469f-a165-70867728950e';
      mockSupportConvs = [{ id: '0F8FAD5BD9CB469FA16570867728950E', subject: 'x', jiraTicketKey: 'EGS-1', status: 'open' }];
    };
    afterEach(() => {
      mockUnified = false;
      mockIsOpen = false;
      mockState.selectedAssistant = null;
      mockState.conversationId = null;
      mockSupportConvs = [];
    });

    it('small + chat: chips; small + list shown: none; wide: chips', () => {
      setup();
      render(<CopilotWidget />);
      expect(screen.queryByTestId('SupportTicketChips')).not.toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'copilotConversations' }));
      expect(screen.queryByTestId('conversation-sidebar')).not.toBeNull();
      expect(screen.queryByTestId('SupportTicketChips')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'copilotMaximize' }));
      expect(screen.queryByTestId('SupportTicketChips')).not.toBeNull();
    });
  });
});

describe('CopilotWidget — new conversation button and pasted files', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsOpen = true;
    mockState.selectedAssistant = { app_id: 'a1', name: 'Assistant' };
    delete mockActions.attachFiles;
  });
  afterEach(() => {
    mockIsOpen = false;
    mockState.selectedAssistant = null;
    delete mockActions.attachFiles;
  });

  it('compact view with an assistant: the header starts a new conversation and shows the chat', () => {
    render(<CopilotWidget />);
    fireEvent.click(screen.getByRole('button', { name: 'copilotConversations' }));
    expect(screen.queryByTestId('conversation-sidebar')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'copilotNewConversation' }));
    expect(mockActions.startNewConversation).toHaveBeenCalledTimes(1);
    expect(mockActions.setInput).toHaveBeenCalledWith('');
    expect(screen.queryByTestId('conversation-sidebar')).toBeNull();
    expect(screen.queryByTestId('chat-view')).not.toBeNull();
  });

  it('maximized: no new-conversation button in the header (the sidebar has its own)', () => {
    render(<CopilotWidget />);
    fireEvent.click(screen.getByRole('button', { name: 'copilotMaximize' }));
    expect(screen.queryByRole('button', { name: 'copilotNewConversation' })).toBeNull();
  });

  it('no assistant selected: no new-conversation button', () => {
    mockState.selectedAssistant = null;
    render(<CopilotWidget />);
    expect(screen.queryByRole('button', { name: 'copilotNewConversation' })).toBeNull();
  });

  it('pasted or dropped files go to attachFiles together in the agent chat', async () => {
    mockActions.attachFiles = vi.fn();
    render(<CopilotWidget />);
    const files = [new File(['x'], 'a.png', { type: 'image/png' })];
    await lastChatProps.onFileChange({ target: { files, value: '' } });
    expect(mockActions.attachFiles).toHaveBeenCalledWith(files);
    expect(mockActions.uploadFile).not.toHaveBeenCalled();
  });

  it('pasted or dropped files are uploaded one by one in the classic chat', async () => {
    render(<CopilotWidget />);
    const files = [new File(['x'], 'a.png', { type: 'image/png' }), new File(['y'], 'b.png', { type: 'image/png' })];
    await lastChatProps.onFileChange({ target: { files, value: '' } });
    expect(mockActions.uploadFile).toHaveBeenCalledTimes(2);
    expect(mockActions.uploadFile).toHaveBeenNthCalledWith(1, files[0]);
  });
});
