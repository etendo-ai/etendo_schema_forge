import { createContext, useContext, useState, useCallback, useMemo } from 'react';
import { useCopilotChat } from './copilot/useCopilotChat.js';
import { useAiCopilotChat } from './copilot/useAiCopilotChat.js';
import { useAuth } from '@/auth/AuthContext.jsx';
import { useFeatureFlag, WEBMCP_AGENT_CHAT } from '@/lib/flags';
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
  const open = useCallback(() => setIsOpen(true), []);
  const openAtUnread = useCallback(() => { setPendingUnread(true); setIsOpen(true); }, []);
  const clearPendingUnread = useCallback(() => setPendingUnread(false), []);
  const agentEnabled = useFeatureFlag(WEBMCP_AGENT_CHAT);
  // Unified help and support (Epic ETP-3504): the backend's per-account verdict, on top of the agent chat.
  const capabilities = useCapabilitiesSafe();
  const unifiedSupport = isUnifiedSupportEnabled(capabilities, agentEnabled);
  // Native support (F4): the user's files go to the support person, so the chat can take them.
  const attachmentsEnabled = unifiedSupport && isCapabilityVisible(capabilities, COPILOT_NATIVE_SUPPORT_CAPABILITY);
  const ai = useAiCopilotChat({ onOpenCopilot: open, menuGroups, unifiedSupport, attachmentsEnabled });
  const state = useMemo(() => {
    if (!agentEnabled) return legacy.state;
    return {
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
      isSending: ai.isSending,
      error: ai.error,
      pageHelpSuggestion: ai.pageHelpSuggestion,
      pageHelpError: ai.pageHelpError,
      pageHelpActive: ai.pageHelpActive,
      pageHelpLoading: ai.pageHelpLoading,
      // With attachments the chat's own pending files replace the legacy ones (those go to the old Copilot service).
      ...(attachmentsEnabled ? { files: ai.files.map(file => ({ name: file.filename, size: file.size })), fileAccept: ACCEPT } : {}),
    };
  }, [attachmentsEnabled, agentEnabled, ai.archivedConversations, ai.conversationId, ai.conversations, ai.error, ai.input, ai.isLoadingArchivedConversations, ai.isLoadingConversations, ai.isLoadingMessages, ai.isSending, ai.files, ai.messages, ai.pageHelpActive, ai.pageHelpError, ai.pageHelpLoading, ai.pageHelpSuggestion, legacy.state, unifiedSupport]);
  const actions = useMemo(() => {
    if (!agentEnabled) return legacy.actions;
    return {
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
      setInput: ai.actions.setInput,
      resetConversation: ai.actions.resetConversation,
      startNewConversation: ai.actions.startNewConversation,
      requestPageHelp: ai.actions.requestPageHelp,
      showPageHelp: ai.actions.showPageHelp,
      ...(attachmentsEnabled ? { attachFiles: ai.actions.attachFiles, removeFile: ai.actions.removeFile } : {}),
    };
  }, [agentEnabled, attachmentsEnabled, ai.actions, legacy.actions]);

  const close = useCallback(() => {
    setIsOpen(false);
    // Closing the panel (not minimize/maximize) clears any auto-attached context.
    actions.clearAttachments();
  }, [actions]);
  const toggle = useCallback(() => {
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
    () => ({ isOpen, open, openAtUnread, pendingUnread, clearPendingUnread, close, toggle, maximized, setMaximized, state, actions, token, agentEnabled, unifiedSupport }),
    [isOpen, open, openAtUnread, pendingUnread, clearPendingUnread, close, toggle, maximized, state, actions, token, agentEnabled, unifiedSupport],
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
