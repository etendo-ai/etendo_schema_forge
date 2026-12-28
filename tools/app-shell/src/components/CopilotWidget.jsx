import * as React from 'react';
import { toast } from 'sonner';
import {
  ArrowLeftIcon,
  RobotIcon,
  ClockCounterClockwiseIcon,
  PlusIcon,
  ArrowsOutIcon,
  ArrowsInIcon,
  SparkleIcon,
  XIcon,
} from '@phosphor-icons/react';
import { useCopilot } from './CopilotContext';
import { useCurrentWindowContext } from './CurrentWindowContext';
import { Button } from '@/components/ui/button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card.jsx';
import { Separator } from '@/components/ui/separator.jsx';
import { cn } from '@/lib/utils';
import { useUI } from '@/i18n';
import { AssistantSelector } from './copilot/AssistantSelector.jsx';
import { ConversationSidebar } from './copilot/ConversationSidebar.jsx';
import { ChatView } from './copilot/ChatView.jsx';
import { SupportCaseClosure, SupportCaseView } from './copilot/SupportCases.jsx';
import { SupportTicketChips } from './copilot/SupportTicketChips.jsx';
import { caseIdForChat, markSentToTeam, mergeByTime, mergeConversations, newLiveNoticeState, personMessagesAsUi, trackLiveNotices, withClosureMarker } from './copilot/unifiedConversations.js';
import { useSupportHumanTurns } from './copilot/useSupportHumanTurns.js';
import { useSupportChatSafe } from './support/SupportChatContext.jsx';

/** When to re-read the support cases after an answer, in ms: the core posts the case number a little later. */
const POST_ANSWER_RELOADS_MS = [6000, 20000];
const DOCK_SHIFT = 'calc(100vw - 100% - 3rem)';

const subscribeVisibility = (onChange) => {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
};
const isTabVisible = () => document.visibilityState !== 'hidden';

function CopilotBody({ state, wide, unified, supportCaseId, onCloseCase, showSidebar, actions, sidebarProps, chatProps, onSelectAssistant, welcomeMessage, openSeq }) {
  if (!state.selectedAssistant) {
    return (
      <AssistantSelector
        assistants={state.assistants}
        filter={state.filter}
        onFilterChange={actions.setFilter}
        onSelect={onSelectAssistant}
        isLoading={state.isLoadingAssistants}
        welcomeMessage={welcomeMessage}
        error={state.error}
        data-testid="AssistantSelector__bbc4ba" />
    );
  }
  if (wide) {
    return (
      <div className="flex flex-1 min-h-0">
        <div className="w-64 shrink-0 border-r border-border overflow-y-auto">
          <ConversationSidebar {...sidebarProps} data-testid="ConversationSidebar__bbc4ba" />
        </div>
        <div className="flex flex-1 flex-col min-w-0">
          {unified && supportCaseId
            ? <SupportCaseView caseId={supportCaseId} openSeq={openSeq} data-testid="SupportCaseView__bbc4ba" />
            : <ChatView {...chatProps} data-testid="ChatView__bbc4ba" />}
        </div>
      </div>
    );
  }
  if (showSidebar) return <ConversationSidebar {...sidebarProps} data-testid="ConversationSidebar__bbc4ba" />;
  if (unified && supportCaseId) return <SupportCaseView caseId={supportCaseId} openSeq={openSeq} data-testid="SupportCaseView__bbc4ba" />;
  return <ChatView {...chatProps} data-testid="ChatView__bbc4ba" />;
}

// When the team closes the case: "conversation ended" + satisfaction survey (11-26), shown where
// the case was closed so that anything written afterwards appears below it.
function withCaseClosure(merged, linkedCase, supportActions) {
  if (linkedCase?.status !== 'closed') return merged;
  return withClosureMarker(merged, {
    id: 'support-case-closure',
    role: 'closure',
    closure: (
      <SupportCaseClosure
        supportConversation={linkedCase}
        onSubmitRating={(score, comment) => supportActions.submitRating(linkedCase.id, score, comment)}
        onDismissRating={() => supportActions.dismissRating(linkedCase.id)}
        data-testid="SupportCaseClosure__bbc4ba" />
    ),
  }, linkedCase.closedAt ?? linkedCase.lastActivity);
}

// Escape key: un-maximize first, then close
function useEscapeToClose(open, maximized, setMaximized, closePanel) {
  React.useEffect(() => {
    function handleKeyDown(event) {
      if (event.key !== 'Escape' || !open) return;
      if (maximized) setMaximized(false);
      else closePanel();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [closePanel, open, maximized, setMaximized]);
}

// The support case behind the open chat, if the Copilot already consulted support in it, and the
// case behind what is on screen (a linked chat or a legacy case): its ticket shows in the header.
function resolveSupportCases(unified, supportCaseId, supportConversations, chatId) {
  if (!unified) return { linkedCase: null, headerCase: null };
  if (supportCaseId) {
    return { linkedCase: null, headerCase: supportConversations.find((c) => c.id === supportCaseId) || null };
  }
  const linkedCase = supportConversations.find((c) => String(c.id).toUpperCase() === caseIdForChat(chatId)) || null;
  return { linkedCase, headerCase: linkedCase };
}

async function attachPickedFiles(actions, selectedFiles) {
  if (actions.attachFiles) {
    // Agent chat with native support: all the picked files at once, so the limits see them together.
    await actions.attachFiles(selectedFiles);
    return;
  }
  for (const file of selectedFiles) {
    await actions.uploadFile(file);
  }
}

function CopilotFab({ open, toggle, ui }) {
  return (
    <Button
      onClick={toggle}
      size="icon"
      className={cn(
        'fixed bottom-6 left-6 z-70 h-12 w-12 rounded-full shadow-lg translate-x-[var(--copilot-shift)] transition-transform duration-300 ease-out',
        !open && 'animate-pulse shadow-primary/25 shadow-xl'
      )}
      style={{ '--copilot-shift': DOCK_SHIFT }}
      aria-label={open ? ui('closeCopilot') : ui('openCopilot')}
      data-testid="Button__bbc4ba">
      {open ? (
        <XIcon className="h-5 w-5" data-testid="X__bbc4ba" />
      ) : (
        <span className="relative">
          <RobotIcon className="h-5 w-5" data-testid="Bot__bbc4ba" />
          <SparkleIcon
            className="absolute -top-1 -right-1 h-3 w-3 text-status-warning-foreground animate-spin [animation-duration:3s]"
            data-testid="Sparkles__bbc4ba" />
        </span>
      )}
    </Button>
  );
}

function HeaderActions({ showNew, onNew, showHistory, maximized, toggleSidebar, toggleMaximize, closePanel, ui }) {
  return (
    <div className="flex items-center gap-1">
      {showNew && (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          onClick={onNew}
          aria-label={ui('copilotNewConversation')}
          data-testid="Button__bbc4ba">
          {/* Bold, by exception (ETP-6155): the 1px Regular plus at 16px blurs and reads as disabled. */}
          <PlusIcon weight="bold" className="h-4 w-4" data-testid="NewConversation__bbc4ba" />
        </Button>
      )}
      {showHistory && (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          onClick={toggleSidebar}
          aria-label={ui('copilotConversations')}
          data-testid="Button__bbc4ba">
          <ClockCounterClockwiseIcon className="h-4 w-4" data-testid="History__bbc4ba" />
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7"
        onClick={toggleMaximize}
        aria-label={maximized ? ui('copilotMinimize') : ui('copilotMaximize')}
        data-testid="Button__bbc4ba">
        {maximized ? (
          <ArrowsInIcon className="h-4 w-4" data-testid="Minimize2__bbc4ba" />
        ) : (
          <ArrowsOutIcon className="h-4 w-4" data-testid="Maximize2__bbc4ba" />
        )}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7"
        onClick={closePanel}
        aria-label={ui('closeCopilot')}
        data-testid="Button__bbc4ba">
        <XIcon className="h-4 w-4" data-testid="X__bbc4ba" />
      </Button>
    </div>
  );
}

export function CopilotWidget({ hideTrigger = false }) {
  const { isOpen: open, close: closePanel, toggle, state, actions, unifiedSupport, maximized, setMaximized, pendingUnread, clearPendingUnread } = useCopilot();
  // Unified Copilot + ValerIA (11-26): with the flag on, the Copilot is THE help & support chat,
  // with the support cases in its conversation list. The window is the usual Copilot one (small
  // chat that can be expanded), as Salvador asked on 11-27.
  const unified = Boolean(unifiedSupport);
  // A support case opened outside the Copilot (before the unification), shown in the same list.
  const [supportCaseId, setSupportCaseId] = React.useState(null);
  const { state: supportState, actions: supportActions } = useSupportChatSafe();
  const supportActionsRef = React.useRef(supportActions);
  supportActionsRef.current = supportActions;
  const { current: currentWindow } = useCurrentWindowContext();
  const ui = useUI();

  const [showSidebar, setShowSidebar] = React.useState(false);
  const wide = maximized;
  // Counts the openings of the panel (it stays mounted while closed): the chat starts again at its end.
  const [openSeq, setOpenSeq] = React.useState(0);
  React.useLayoutEffect(() => {
    if (open) setOpenSeq((seq) => seq + 1);
  }, [open]);

  // Stable ref for actions — avoids re-render loops in effects.
  const actionsRef = React.useRef(actions);
  actionsRef.current = actions;

  const welcomeMessage = unified
    ? ui('copilotWelcomeValeria')
    : (state.labels.ETCOP_Welcome_Message || ui('copilotWelcome'));
  const inputPlaceholder = state.labels.ETCOP_Message_Placeholder || ui('askSomething');

  // Bootstrap data when panel opens + auto-attach current window context.
  // Auto-attach fires ONLY when attachments is empty and a window route is active.
  const hasAttachments = state.attachments.length > 0;
  React.useEffect(() => {
    if (open) {
      actionsRef.current.loadBootstrap();
      if (!hasAttachments && currentWindow) {
        actionsRef.current.attachCurrentWindow(currentWindow);
      }
    }
    // We intentionally don't depend on `currentWindow` — navigating must NOT
    // re-trigger auto-attach. The flag `hasAttachments` gates re-entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Live-sync attachments while the panel is open and a window route is active.
  // Mirrors currentWindow -> attachments with dismissal tracking. When the user
  // leaves a window route (currentWindow == null) we FREEZE to preserve chips.
  //
  // We key on a stable JSON signature so unrelated re-renders (e.g. keystrokes
  // in unrelated state) don't thrash the sync. CurrentWindowContext already
  // stabilizes `current`, but this is a cheap safety net.
  const currentWindowSig = React.useMemo(
    () => (currentWindow ? JSON.stringify(currentWindow) : null),
    [currentWindow]
  );
  React.useEffect(() => {
    if (!open) return;
    if (currentWindow == null) return; // freeze on non-window routes
    actionsRef.current.syncAttachments(currentWindow);
    // currentWindow is read fresh from the closure; the effect only RUNS when
    // `open` flips or the window signature changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, currentWindowSig]);

  // Load conversations when maximized + assistant selected (sidebar always visible)
  // Also reload when conversationId changes (new conv created mid-chat).
  const assistantAppId = state.selectedAssistant?.app_id;
  const conversationId = state.conversationId;
  React.useEffect(() => {
    if (wide && assistantAppId) {
      actionsRef.current.loadConversations();
      actionsRef.current.loadArchivedConversations();
    }
  }, [wide, assistantAppId, conversationId]);

  useEscapeToClose(open, maximized, setMaximized, closePanel);

  const handleSelectAssistant = React.useCallback((assistant) => {
    actions.selectAssistant(assistant);
    actions.setFilter('');
    setShowSidebar(false);
  }, [actions]);

  const handleBackToSelection = React.useCallback(() => {
    actions.selectAssistant(null);
    actions.resetConversation();
    actions.setFilter('');
    setShowSidebar(false);
  }, [actions]);

  const handleSendMessage = React.useCallback(() => {
    actions.sendMessage(state.input);
  }, [actions, state.input]);

  const handleFileChange = React.useCallback(async (event) => {
    await attachPickedFiles(actions, Array.from(event.target.files || []));
    event.target.value = '';
  }, [actions]);

  const handleSelectConversation = React.useCallback((conv) => {
    if (conv?.kind === 'support') {
      setSupportCaseId(conv.supportId);
      setShowSidebar(false);
      return;
    }
    setSupportCaseId(null);
    actions.selectConversation(conv);
    actions.setInput('');
    setShowSidebar(false);
  }, [actions]);

  const handleNewConversation = React.useCallback(() => {
    setSupportCaseId(null);
    actions.startNewConversation();
    actions.setInput('');
    setShowSidebar(false);
  }, [actions]);

  const toggleSidebar = React.useCallback(() => {
    if (!showSidebar) {
      actions.loadConversations();
      actions.loadArchivedConversations();
    }
    setShowSidebar(prev => !prev);
  }, [showSidebar, actions]);

  // Unified mode has a single fixed assistant: "back" means "open the conversation list".
  const handleBackToList = React.useCallback(() => {
    setSupportCaseId(null);
    if (!showSidebar) toggleSidebar();
  }, [showSidebar, toggleSidebar]);

  const toggleMaximize = React.useCallback(() => {
    setMaximized(prev => {
      if (!prev && state.selectedAssistant) {
        // Entering maximized: sidebar is always visible, hide the toggle view
        setShowSidebar(false);
      }
      return !prev;
    });
  }, [state.selectedAssistant, setMaximized]);

  // --- Unified conversations (11-26): one list; a chat and its support case are the same thing ---
  React.useEffect(() => {
    if (open && unified) supportActionsRef.current.loadConversations();
  }, [open, unified]);
  // When a Copilot answer ends, re-read the cases at once: that turn may have opened, reopened
  // or escalated this chat's case, and the survey / "ended" line must not wait for the next poll.
  const wasSendingRef = React.useRef(false);
  React.useEffect(() => {
    const finished = unified && wasSendingRef.current && !state.isSending;
    wasSendingRef.current = state.isSending;
    if (!finished) return undefined;
    supportActionsRef.current.loadConversations();
    // The case number is posted in this chat by the core a few seconds after the answer (the ticket is made in
    // the background); the 60 s poll is too slow for that, so look again shortly. Harmless when nothing is pending.
    const timers = POST_ANSWER_RELOADS_MS.map((ms) => setTimeout(() => supportActionsRef.current.loadConversations(), ms));
    return () => timers.forEach(clearTimeout);
  }, [unified, state.isSending]);
  const supportConversations = supportState.conversations;
  const listedConversations = React.useMemo(
    () => (unified ? mergeConversations(state.conversations, supportConversations) : state.conversations),
    [unified, state.conversations, supportConversations],
  );
  // Opened from the help menu with unread support activity: land on the newest unread chat or case
  // (the list is sorted by last update) instead of the empty chat. Reads fresh lists first.
  const [unreadScanReady, setUnreadScanReady] = React.useState(false);
  React.useEffect(() => {
    if (!open || !unified || !pendingUnread) return undefined;
    let cancelled = false;
    Promise.all([actions.loadConversations?.(), supportActionsRef.current.loadConversations?.()])
      .catch(() => {})
      .then(() => { if (!cancelled) setUnreadScanReady(true); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, unified, pendingUnread]);
  React.useEffect(() => {
    if (!unreadScanReady) return;
    setUnreadScanReady(false);
    clearPendingUnread?.();
    const target = listedConversations.find((c) => c.unread);
    if (target) handleSelectConversation(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unreadScanReady]);
  // Support-only items (kind 'support', id `support:<caseId>`) are renamed / deleted through the
  // support API; Copilot chats keep their own actions.
  const supportIdOf = (id) => (typeof id === 'string' && id.startsWith('support:') ? id.slice('support:'.length) : null);
  const handleRenameConversation = (id, title) => {
    const caseId = supportIdOf(id);
    if (caseId) supportActionsRef.current.renameConversation(caseId, title);
    else actions.renameConversation(id, title);
  };
  const handleDeleteConversation = async (id) => {
    const caseId = supportIdOf(id);
    if (!caseId) { actions.deleteConversation(id); return; }
    const result = await supportActionsRef.current.deleteConversation(caseId);
    if (result === 'busy') toast.error(ui('supportCaseHandledByPerson'));
    else if (result === 'ok' && supportCaseId === caseId) setSupportCaseId(null);
  };
  const { linkedCase, headerCase } = resolveSupportCases(unified, supportCaseId, supportConversations, state.conversationId);
  const hideBackButton = unified && (wide || showSidebar);
  const linkedCaseId = linkedCase?.id;
  const linkedCaseActivity = linkedCase?.lastActivity;
  // Same conditions as CopilotBody: the small window shows either the list or the conversation.
  const conversationShown = wide || !showSidebar;
  const chatOnScreen = open && Boolean(state.selectedAssistant) && conversationShown;
  // A background tab must not read the reply, or the other tabs never show it as unread.
  const tabVisible = React.useSyncExternalStore(subscribeVisibility, isTabVisible);
  React.useEffect(() => {
    if (!chatOnScreen || !linkedCaseId) return undefined;
    supportActionsRef.current.selectConversation(linkedCaseId);
    // Off screen it must not stay active: the provider would keep reading it (and muting its sound).
    return () => supportActionsRef.current.selectConversation(null);
  }, [chatOnScreen, linkedCaseId]);
  React.useEffect(() => {
    if (!chatOnScreen || !tabVisible || !linkedCaseId) return;
    // Loads (and marks read) the case; reloads whenever a new reply arrives (the provider polls).
    // Apart from the selection above, which empties the thread: a reply must not move the reader.
    supportActionsRef.current.loadMessages(linkedCaseId, true);
    // Hiding the tab only stops the loading: the case stays selected, so the thread is still there on return.
  }, [chatOnScreen, tabVisible, linkedCaseId, linkedCaseActivity]);
  const teamLabel = ui('supportTeamLabel');
  // Notices of the system that show up while the chat is open are timed by this browser (see trackLiveNotices).
  const liveNoticesRef = React.useRef(newLiveNoticeState());
  const personMessages = React.useMemo(() => {
    const inCase = linkedCaseId && supportState.activeConversationId === linkedCaseId;
    liveNoticesRef.current = trackLiveNotices(liveNoticesRef.current, {
      conversationId: state.conversationId,
      caseId: linkedCaseId || null,
      messageIds: inCase ? (supportState.messages || []).filter((m) => m?.sender === 'system').map((m) => m.id) : [],
    });
    return inCase ? personMessagesAsUi(supportState.messages, teamLabel, liveNoticesRef.current.seen) : [];
  }, [linkedCaseId, state.conversationId, supportState.activeConversationId, supportState.messages, teamLabel]);

  // Flag `support-human-turns`: the user's messages that went to the person are marked, from the case's own.
  const humanTurns = useSupportHumanTurns(Boolean(open && linkedCaseId));
  const chatMessages = humanTurns && supportState.activeConversationId === linkedCaseId
    ? markSentToTeam(state.messages, supportState.messages)
    : state.messages;

  // --- Shared sub-component props ---

  const sidebarProps = {
    conversations: listedConversations,
    archivedConversations: state.archivedConversations,
    activeConversationId: supportCaseId ? `support:${supportCaseId}` : state.conversationId,
    onSelect: handleSelectConversation,
    onNew: handleNewConversation,
    onDelete: handleDeleteConversation,
    onRestore: actions.restoreConversation,
    onPermanentDelete: actions.permanentDelete,
    onRename: handleRenameConversation,
    isLoading: state.isLoadingConversations,
    isLoadingArchived: state.isLoadingConversations,
  };

  const chatProps = {
    // The replies of the person from support (after an escalation) show in the same chat.
    messages: withCaseClosure(mergeByTime(chatMessages, personMessages), linkedCase, supportActions),
    input: state.input,
    onInputChange: actions.setInput,
    onSubmit: handleSendMessage,
    onFileChange: handleFileChange,
    onRemoveFile: actions.removeFile,
    files: state.files,
    accept: state.fileAccept,
    allowFileOnlySend: Boolean(actions.attachFiles),
    attachments: state.attachments,
    onRemoveAttachment: actions.removeAttachment,
    isSending: state.isSending,
    error: state.error,
    onRetry: state.errorRetryable === false ? undefined : actions.retry,
    onDismissError: actions.dismissError,
    onRateMessage: actions.rateMessage,
    conversationKey: `${openSeq}:${state.conversationId}`,
    welcomeMessage,
    inputPlaceholder,
  };

  return (
    <>
      {/* Panel */}
      <div
        data-copilot-panel=""
        className={cn(
          'fixed z-50',
          'transition-all duration-300 ease-out',
          maximized
            ? 'inset-4'
            : 'bottom-6 left-6 w-full max-w-md h-[min(36rem,calc(100vh-6rem))] translate-x-[var(--copilot-shift)]',
          open
            ? 'translate-y-0 opacity-100 pointer-events-auto'
            : 'translate-y-4 opacity-0 pointer-events-none'
        )}
        style={maximized ? undefined : { '--copilot-shift': DOCK_SHIFT }}
      >
        <Card
          className="flex h-full flex-col overflow-hidden border-border/50 shadow-2xl"
          data-testid="Card__bbc4ba">
          {/* Header */}
          <CardHeader
            className="flex flex-row items-center justify-between space-y-0 p-4"
            data-testid="CardHeader__bbc4ba">
            <div className="flex min-w-0 items-center gap-2">
              {state.selectedAssistant && !hideBackButton && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={unified ? handleBackToList : handleBackToSelection}
                  aria-label={ui('copilotBackToProfiles')}
                  data-testid="Button__bbc4ba">
                  <ArrowLeftIcon className="h-4 w-4" data-testid="ArrowLeft__bbc4ba" />
                </Button>
              )}
              {!state.selectedAssistant && (
                <SparkleIcon
                  className="h-4 w-4 shrink-0 text-primary animate-pulse"
                  data-testid="Sparkles__bbc4ba" />
              )}
              {unified && (
                <SparkleIcon className="h-4 w-4 shrink-0 text-primary" data-testid="UnifiedSparkles__bbc4ba" />
              )}
              <div className="min-w-0">
                <CardTitle className="truncate text-base" data-testid="CardTitle__bbc4ba">
                  {state.selectedAssistant ? state.selectedAssistant.name : ui('copilot')}
                </CardTitle>
                {headerCase?.jiraTicketKey && conversationShown && (
                  <div className="mt-1"><SupportTicketChips
                    ticketKey={headerCase.jiraTicketKey}
                    status={headerCase.status}
                    data-testid="SupportTicketChips__bbc4ba" /></div>
                )}
              </div>
            </div>
            <HeaderActions
              showNew={Boolean(state.selectedAssistant) && !wide}
              onNew={handleNewConversation}
              showHistory={Boolean(state.selectedAssistant) && !wide}
              maximized={maximized}
              toggleSidebar={toggleSidebar}
              toggleMaximize={toggleMaximize}
              closePanel={closePanel}
              ui={ui}
              data-testid="HeaderActions__bbc4ba" />
          </CardHeader>

          <Separator data-testid="Separator__bbc4ba" />

          {/* Body */}
          <CardContent
            className="flex flex-1 min-h-0 flex-col p-0"
            data-testid="CardContent__bbc4ba">
            <CopilotBody
              state={state}
              wide={wide}
              unified={unified}
              supportCaseId={supportCaseId}
              onCloseCase={() => setSupportCaseId(null)}
              showSidebar={showSidebar}
              actions={actions}
              sidebarProps={sidebarProps}
              chatProps={chatProps}
              onSelectAssistant={handleSelectAssistant}
              welcomeMessage={welcomeMessage}
              openSeq={openSeq}
              data-testid="CopilotBody__bbc4ba" />
          </CardContent>
        </Card>
      </div>
      {/* FAB button */}
      {!hideTrigger && <CopilotFab
        open={open}
        toggle={toggle}
        ui={ui}
        data-testid="CopilotFab__bbc4ba" />}
    </>
  );
}
