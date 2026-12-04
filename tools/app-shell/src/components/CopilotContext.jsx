import { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { useCopilotChat } from './copilot/useCopilotChat.js';
import { useAiCopilotChat } from './copilot/useAiCopilotChat.js';
import { COPILOT_EVENTS, COPILOT_TARGETS, trackCopilotEvent } from './copilot/copilotTelemetry.js';
import { useAuth } from '@/auth/AuthContext.jsx';
import { useCapabilitiesSafe } from '@/hooks/useCapabilitiesSafe.js';
import { COPILOT_NATIVE_SUPPORT_CAPABILITY, isCapabilityVisible, isUnifiedSupportEnabled } from '@/lib/capabilityVisibility.js';
import { ACCEPT } from './copilot/chatAttachments.js';

const CopilotContext = createContext(null);

/**
 * @param {object} props
 * @param {Array} [props.menuGroups] — the access-filtered menu groups the
 *   sidebar renders. They are the allow-list the agent's navigation tools
 *   resolve window names against (see copilot/windowRoutes.js).
 */
export function CopilotProvider({ children, menuGroups }) {
  const [isOpen, setIsOpen] = useState(false);
  // Lives here (not in the widget) so it survives the widget remounting, e.g. on returning to the tab.
  const [maximized, setMaximized] = useState(false);
  // Set when opened from the help menu: the widget then jumps to the newest unread support activity.
  const [pendingUnread, setPendingUnread] = useState(false);
  const { token } = useAuth();
  const legacy = useCopilotChat({ token });
  // ETP-6557 — the surface that opened the panel: the floating page-help suggestion passes
  // `{ target: 'page-help' }`; every other caller (buttons, the help menu, the agent's open_copilot
  // tool) is the chat.
  const openTargetRef = useRef(COPILOT_TARGETS.AGENT_CHAT);
  const open = useCallback((options) => {
    openTargetRef.current = options?.target === COPILOT_TARGETS.PAGE_HELP
      ? COPILOT_TARGETS.PAGE_HELP
      : COPILOT_TARGETS.AGENT_CHAT;
    setIsOpen(true);
  }, []);
  const openAtUnread = useCallback(() => {
    openTargetRef.current = COPILOT_TARGETS.AGENT_CHAT;
    setPendingUnread(true);
    setIsOpen(true);
  }, []);
  const clearPendingUnread = useCallback(() => setPendingUnread(false), []);
  // Unified help and support (Epic ETP-3504): the backend's per-account verdict (the agent chat is always on).
  const capabilities = useCapabilitiesSafe();
  const unifiedSupport = isUnifiedSupportEnabled(capabilities);
  // Native support (F4): the user's files go to the support person, so the chat can take any support file.
  const attachmentsEnabled = unifiedSupport && isCapabilityVisible(capabilities, COPILOT_NATIVE_SUPPORT_CAPABILITY);
  const ai = useAiCopilotChat({ onOpenCopilot: open, menuGroups, unifiedSupport, attachmentsEnabled });

  // copilot_panel_opened: once per closed → open transition of the panel.
  const wasOpenRef = useRef(false);
  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (!isOpen || wasOpen) return;
    trackCopilotEvent(COPILOT_EVENTS.PANEL_OPENED, { target: openTargetRef.current, conversationId: ai.conversationId });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fires on the open transition only
  }, [isOpen]);
  const state = useMemo(() => ({
    ...legacy.state,
    conversations: ai.conversations,
    archivedConversations: ai.archivedConversations,
    conversationId: ai.conversationId,
    isLoadingConversations: ai.isLoadingConversations,
    isLoadingArchivedConversations: ai.isLoadingArchivedConversations,
    isLoadingMessages: ai.isLoadingMessages,
    selectedAssistant: {
      app_id: 'etendo-go-ai',
      name: unifiedSupport ? 'ValerIA' : 'Etendo AI',
    },
    messages: ai.messages,
    input: ai.input,
    // With native support the chat's own pending files (any support type) replace the queued tables.
    files: attachmentsEnabled ? ai.files.map(file => ({ name: file.filename, size: file.size })) : ai.files,
    ...(attachmentsEnabled ? { fileAccept: ACCEPT } : {}),
    isSending: ai.isSending,
    error: ai.error,
    errorRetryable: ai.errorRetryable,
    pageHelpSuggestion: ai.pageHelpSuggestion,
    pageHelpError: ai.pageHelpError,
    pageHelpActive: ai.pageHelpActive,
    pageHelpLoading: ai.pageHelpLoading,
  }), [attachmentsEnabled, ai.archivedConversations, ai.conversationId, ai.conversations, ai.error, ai.errorRetryable, ai.files, ai.input, ai.isLoadingArchivedConversations, ai.isLoadingConversations, ai.isLoadingMessages, ai.isSending, ai.messages, ai.pageHelpActive, ai.pageHelpError, ai.pageHelpLoading, ai.pageHelpSuggestion, legacy.state, unifiedSupport]);
  const actions = useMemo(() => ({
    ...legacy.actions,
    loadBootstrap: () => {},
    // History: same backend and list shape as the legacy copilot, driven by the agent chat.
    loadConversations: ai.actions.loadConversations,
    loadArchivedConversations: ai.actions.loadArchivedConversations,
    selectConversation: ai.actions.selectConversation,
    deleteConversation: ai.actions.deleteConversation,
    restoreConversation: ai.actions.restoreConversation,
    permanentDelete: ai.actions.permanentDelete,
    renameConversation: ai.actions.renameConversation,
    retry: ai.actions.retry,
    dismissError: ai.actions.dismissError,
    sendMessage: ai.actions.sendMessage,
    // The clip must queue files for the agent, not upload them to the legacy copilot service.
    uploadFile: ai.actions.uploadFile,
    removeFile: ai.actions.removeFile,
    setInput: ai.actions.setInput,
    resetConversation: ai.actions.resetConversation,
    startNewConversation: ai.actions.startNewConversation,
    requestPageHelp: ai.actions.requestPageHelp,
    showPageHelp: ai.actions.showPageHelp,
    // Native support only: all the picked files at once, so the limits see them together.
    ...(attachmentsEnabled ? { attachFiles: ai.actions.attachFiles } : {}),
    // ETP-6557: thumbs up/down on a stored reply.
    rateMessage: ai.actions.rateMessage,
  }), [attachmentsEnabled, ai.actions, legacy.actions]);

  const close = useCallback(() => {
    setIsOpen(false);
    // Closing the panel (not minimize/maximize) clears any auto-attached context.
    actions.clearAttachments();
  }, [actions]);
  const toggle = useCallback(() => {
    openTargetRef.current = COPILOT_TARGETS.AGENT_CHAT;
    setIsOpen(prev => {
      const next = !prev;
      if (!next) {
        actions.clearAttachments();
      }
      return next;
    });
  }, [actions]);

  const value = useMemo(
    // unifiedSupport: the Copilot is the help & support window (backend flag `unified-support-copilot`).
    () => ({ isOpen, open, openAtUnread, pendingUnread, clearPendingUnread, close, toggle, maximized, setMaximized, state, actions, token, unifiedSupport }),
    [isOpen, open, openAtUnread, pendingUnread, clearPendingUnread, close, toggle, maximized, state, actions, token, unifiedSupport],
  );

  return (
    <CopilotContext.Provider value={value}>
      {children}
    </CopilotContext.Provider>
  );
}

/**
 * Same context as `useCopilot`, but `null` instead of throwing when there is no
 * `CopilotProvider` above (embedded/chromeless renders, isolated tests). For an
 * optional entry point that should simply not render without the panel.
 */
export function useCopilotOptional() {
  return useContext(CopilotContext);
}

export function useCopilot() {
  const ctx = useContext(CopilotContext);
  if (!ctx) throw new Error('useCopilot must be used within CopilotProvider');
  return ctx;
}
