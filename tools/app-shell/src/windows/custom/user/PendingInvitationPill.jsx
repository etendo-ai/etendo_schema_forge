import { useUI } from '@/i18n';
import DocumentStatusPill from '@/components/contract-ui/DocumentStatusPill.jsx';

const PENDING_PILL = { tone: 'warning', labelKey: 'pendingInvitationBadge', gridLabelKey: 'pendingInvitationGridBadge' };

/** Tone and i18n keys per invitation status; a status that is not listed renders nothing. */
const PILL_BY_STATUS = {
  PENDING: PENDING_PILL,
  SENT: PENDING_PILL,
  DELIVERY_FAILED: { tone: 'destructive', labelKey: 'invitationDeliveryFailedBadge', gridLabelKey: 'invitationDeliveryFailedGridBadge' },
  EXPIRED: { tone: 'neutral', labelKey: 'invitationExpiredBadge', gridLabelKey: 'invitationExpiredGridBadge' },
  DECLINED: { tone: 'neutral', labelKey: 'invitationDeclinedBadge', gridLabelKey: 'invitationDeclinedGridBadge' },
  LEFT: { tone: 'neutral', labelKey: 'invitationLeftBadge', gridLabelKey: 'invitationLeftGridBadge' },
  REVOKED: { tone: 'neutral', labelKey: 'invitationRevokedBadge', gridLabelKey: 'invitationRevokedGridBadge' },
  ACCEPTED: { tone: 'success', labelKey: 'invitationAcceptedBadge', gridLabelKey: 'invitationAcceptedGridBadge' },
};

export default function PendingInvitationPill({ status, compact = false, 'data-testid': dataTestId = 'PendingInvitationPill' }) {
  const ui = useUI();
  const pill = PILL_BY_STATUS[status];
  if (!pill) return null;
  return (
    <DocumentStatusPill
      status={status}
      tone={pill.tone}
      label={ui(compact ? pill.gridLabelKey : pill.labelKey)}
      data-testid={dataTestId} />
  );
}
