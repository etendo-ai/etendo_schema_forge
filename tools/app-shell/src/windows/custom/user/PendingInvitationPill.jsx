import { useUI } from '@/i18n';
import DocumentStatusPill from '@/components/contract-ui/DocumentStatusPill.jsx';

const PENDING_PILL = { tone: 'warning', label: 'pendingInvitationBadge', gridLabel: 'pendingInvitationGridBadge' };

/** Tone and i18n keys per invitation status; a status that is not listed renders nothing. */
const PILL_BY_STATUS = {
  PENDING: PENDING_PILL,
  SENT: PENDING_PILL,
  DELIVERY_FAILED: { tone: 'destructive', label: 'invitationDeliveryFailedBadge', gridLabel: 'invitationDeliveryFailedGridBadge' },
  EXPIRED: { tone: 'neutral', label: 'invitationExpiredBadge', gridLabel: 'invitationExpiredGridBadge' },
  DECLINED: { tone: 'neutral', label: 'invitationDeclinedBadge', gridLabel: 'invitationDeclinedGridBadge' },
  LEFT: { tone: 'neutral', label: 'invitationLeftBadge', gridLabel: 'invitationLeftGridBadge' },
  REVOKED: { tone: 'neutral', label: 'invitationRevokedBadge', gridLabel: 'invitationRevokedGridBadge' },
  ACCEPTED: { tone: 'success', label: 'invitationAcceptedBadge', gridLabel: 'invitationAcceptedGridBadge' },
};

export default function PendingInvitationPill({ status, compact = false, 'data-testid': dataTestId = 'PendingInvitationPill' }) {
  const ui = useUI();
  const pill = PILL_BY_STATUS[status];
  if (!pill) return null;
  return (
    <DocumentStatusPill
      status={status}
      tone={pill.tone}
      label={ui(compact ? pill.gridLabel : pill.label)}
      data-testid={dataTestId} />
  );
}
