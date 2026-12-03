import { useState } from 'react';
import { toast } from '@/lib/notify.jsx';
import { ConfirmDialog } from '@/components/OAuth2ClientDialog';
import { useUI } from '@/i18n';
import { translateBackendError } from '@/lib/backendErrors.js';
import RemittanceConfirmDialog from './RemittanceConfirmDialog.jsx';
import RemittanceReturnDialog from './RemittanceReturnDialog.jsx';
import RemittanceCollectDialog from './RemittanceCollectDialog.jsx';
import RemittanceSentDialog from './RemittanceSentDialog.jsx';
import RemittancePendingSendDialog from './RemittancePendingSendDialog.jsx';
import RemittanceReactivateDialog from './RemittanceReactivateDialog.jsx';

/**
 * ETP-6148 — the window's `processConfirmModal` slot. DetailView routes a header process here
 * when its style is a danger one (`primary-danger`, «Reactivar») or when it declares
 * `confirmModal` (ETP-6247: «Confirmar», `processOverrides.confirm`; «Devolver», «Pasar a Cobrada»,
 * «Pasar a Enviada al banco» and «Volver a pendiente de envío»). «Confirmar» gets its own
 * dialog (RemittanceConfirmDialog), which runs the atomic `confirm` action itself, downloads the
 * SEPA file and refreshes through `onRefresh`. Reactivating deletes the payments the process created, so the
 * user confirms first, in its own dialog (RemittanceReactivateDialog, ETP-6516; any other danger process keeps
 * the generic ConfirmDialog). Confirming runs the process through the generic
 * `hook.handleProcess` (`onConfirm`), which toasts, then re-reads the header and the lines.
 * `handleProcess` reports its own refusals; anything `onConfirm` still throws (an unexpected
 * failure) is shown here rather than left as an unhandled rejection — same wording path as the
 * detail kebab's actions (`translateBackendError`, falling back to `actionFailed`).
 */
export default function RemittanceProcessConfirmModal({ process, onConfirm, onClose, record, apiBaseUrl, onRefresh }) {
  const ui = useUI();
  const [busy, setBusy] = useState(false);
  if (process?.name === 'confirm') {
    return (
      <RemittanceConfirmDialog
        process={process}
        record={record}
        apiBaseUrl={apiBaseUrl}
        onRefresh={onRefresh}
        onClose={onClose}
        data-testid="RemittanceConfirmDialog__remittance" />
    );
  }
  if (process?.name === 'returnLines') {
    return (
      <RemittanceReturnDialog
        record={record}
        apiBaseUrl={apiBaseUrl}
        onRefresh={onRefresh}
        onClose={onClose}
        data-testid="RemittanceReturnDialog__remittance" />
    );
  }
  if (process?.name === 'markSent') {
    return (
      <RemittanceSentDialog
        record={record}
        apiBaseUrl={apiBaseUrl}
        onRefresh={onRefresh}
        onClose={onClose}
        data-testid="RemittanceSentDialog__remittance" />
    );
  }
  if (process?.name === 'markPendingSend') {
    return (
      <RemittancePendingSendDialog
        record={record}
        apiBaseUrl={apiBaseUrl}
        onRefresh={onRefresh}
        onClose={onClose}
        data-testid="RemittancePendingSendDialog__remittance" />
    );
  }
  if (process?.name === 'markCollected') {
    return (
      <RemittanceCollectDialog
        record={record}
        apiBaseUrl={apiBaseUrl}
        onRefresh={onRefresh}
        onClose={onClose}
        data-testid="RemittanceCollectDialog__remittance" />
    );
  }
  const isReactivate = process?.name === 'reactivate' || process?.columnName === 'reactivate';
  if (isReactivate) {
    return (
      <RemittanceReactivateDialog
        record={record}
        onConfirm={onConfirm}
        onClose={onClose}
        data-testid="RemittanceReactivateDialog__remittance" />
    );
  }
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => { if (!open && !busy) onClose?.(); }}
      title={ui('confirm')}
      description=""
      confirmLabel={ui('confirm')}
      cancelLabel={ui('cancel')}
      variant="destructive"
      loading={busy}
      onConfirm={async () => {
        setBusy(true);
        try {
          await onConfirm?.();
        } catch (err) {
          toast.error(translateBackendError(err?.message, ui, {
            messageKeys: err?.messageKeys,
            messageParams: err?.messageParams,
          }) || ui('actionFailed'));
        } finally {
          setBusy(false);
        }
      }}
      data-testid="ConfirmDialog__remittance-process" />
  );
}
