import * as React from 'react';
import { useSupportChatSafe } from '@/components/support/SupportChatContext.jsx';
import { CheckCircleIcon } from '@phosphor-icons/react';
import { useUI } from '@/i18n';
import { CSATCard } from '@/components/support/ConversationView.jsx';
import { ChatView } from './ChatView.jsx';
import { supportMessagesAsUi } from './unifiedConversations.js';
import '@/components/support/support-chat.css';

/**
 * Unified Copilot + ValerIA (11-26): the support cases live inside the Copilot window.
 *
 * Cases opened in the old support chat (before the unification) have no Copilot chat behind them:
 * they are listed with the Copilot's conversations (copilot/unifiedConversations.js) and open here,
 * in the Copilot window. Cases opened by the Copilot ARE its chats and show inside them.
 */
/**
 * The thread of one support case (ValerIA and, after an escalation, the person from support),
 * shown with the Copilot's own ChatView: one chat, one header (the Copilot's), one composer.
 */
export function SupportCaseView({ caseId }) {
  const { state, actions } = useSupportChatSafe();
  const conversation = (state?.conversations || []).find((c) => c.id === caseId) || null;

  React.useEffect(() => {
    if (!caseId) return;
    actions.selectConversation(caseId);
    actions.loadMessages(caseId);
    return () => actions.selectConversation(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId]);

  const ui = useUI();
  const teamLabel = ui('supportTeamLabel');
  const messages = React.useMemo(() => supportMessagesAsUi(state?.messages, teamLabel), [state?.messages, teamLabel]);

  const handleSubmit = async () => {
    const text = state.input || '';
    const files = state.pendingFiles || [];
    if (!text.trim() && files.length === 0) return;
    // Writing in a closed case reopens it.
    if (conversation?.status === 'closed') await actions.reopenConversation(caseId);
    actions.sendMessage(caseId, text, files);
  };

  const handleFileChange = (event) => {
    for (const file of Array.from(event.target.files || [])) actions.addPendingFile(file);
    event.target.value = '';
  };

  const handlePasteFiles = (pasted) => {
    for (const file of pasted) actions.addPendingFile(file);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="SupportCaseView">
      <ChatView
        messages={messages}
        input={state.input || ''}
        onInputChange={actions.setInput}
        onSubmit={handleSubmit}
        onFileChange={handleFileChange}
        onPasteFiles={handlePasteFiles}
        onRemoveFile={actions.removePendingFile}
        files={state.pendingFiles || []}
        isSending={Boolean(state.isSending)}
        footer={conversation ? (
          <SupportCaseClosure
            supportConversation={conversation}
            onSubmitRating={(score, comment) => actions.submitRating(caseId, score, comment)}
            onDismissRating={() => actions.dismissRating(caseId)}
            data-testid="SupportCaseClosure__cases" />
        ) : null}
        data-testid="ChatView__cases" />
    </div>
  );
}

/**
 * Shown under a Copilot chat whose support case was closed by the team (ticket Done): the same
 * "conversation ended" line and satisfaction survey as the old support chat. Writing again in the
 * chat reopens the case (the BFF does it), so no separate "follow up" button is needed.
 */
export function SupportCaseClosure({ supportConversation, onSubmitRating, onDismissRating }) {
  const ui = useUI();
  if (supportConversation?.status !== 'closed') return null;
  const rated = supportConversation.rated === true;
  const dismissed = supportConversation.csatDismissed === true;
  return (
    <div className="space-y-2 px-3 pb-2" data-testid="SupportCaseClosure">
      <div className="sc-closed-bar">
        <CheckCircleIcon size={14} data-testid="CheckCircleIcon__8e7760" />
        {ui('supportConversationEnded')}
      </div>
      {!rated && !dismissed && <CSATCard
        onSubmit={onSubmitRating}
        onDismiss={onDismissRating}
        data-testid="CSATCard__8e7760" />}
      {rated && (
        <div className="sc-csat-thanks">
          <CheckCircleIcon data-testid="CheckCircleIcon__8e7760" />
          {ui('supportRatingThanks')}
        </div>
      )}
    </div>
  );
}

