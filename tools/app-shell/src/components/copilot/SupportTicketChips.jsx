import * as React from 'react';
import { useUI } from '@/i18n';
import '@/components/support/support-chat.css';

/**
 * "Soporte" + ticket key + status chips, same classes as the old support list
 * (support/TicketList.jsx). Shown in the Copilot header when the open chat has a Jira ticket.
 */
export function SupportTicketChips({ ticketKey, status }) {
  const ui = useUI();
  if (!ticketKey) return null;
  const style = { marginTop: 0 };
  return (
    <div className="flex flex-wrap items-center gap-1" data-testid="SupportTicketChips">
      <span className="sc-t-status closed" style={style}>{ui('surveyChipSupport')}</span>
      <span className="sc-t-status closed" style={style}>{ticketKey}</span>
      {status === 'closed' ? (
        <span className="sc-t-status closed" style={style}>{ui('supportStatusClosed')}</span>
      ) : (
        <span className="sc-t-status open" style={style}>
          <svg width="6" height="6" viewBox="0 0 6 6" style={{ flexShrink: 0 }}><circle cx="3" cy="3" r="3" fill="currentColor" /></svg>
          {ui('supportStatusOpen')}
        </span>
      )}
    </div>
  );
}
