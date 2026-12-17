import { useState } from 'react';
import { WarningIcon, CircleNotchIcon } from '@phosphor-icons/react';
import { useUI } from '@/i18n';
import { Button } from '@/components/ui/button';
import { InfoBanner } from '@/components/InfoBanner.jsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.jsx';

/**
 * "Añadir SII" confirmation dialog (ETP-6759).
 *
 * Adding SII to an organization that already runs TicketBAI activates SII at once, in the same
 * environment as the TicketBAI configuration — production included. The kebab item used to fire
 * the activation on a single click; it now opens this dialog and the activation only runs on
 * "Confirm". Same shape as ChangeSifDialog: the dialog stays open while the call is in flight
 * (spinner on the confirm button, cancel disabled) and shows the failure inside itself.
 *
 * Props:
 *  - open / onOpenChange: controlled visibility
 *  - isProduction: whether the organization's current configuration is in production — adds a
 *    warning banner saying SII will be activated in production
 *  - onConfirm: async () => void — runs the activation; a rejection is shown in the dialog via
 *    `describeError(err)` and the dialog stays open; on success the dialog closes
 *  - describeError: (err) => string — the text shown for a failure
 */
export default function AddSiiDialog({ open, onOpenChange, isProduction, onConfirm, describeError }) {
  const ui = useUI();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  function close() {
    if (saving) return;
    setError(null);
    onOpenChange(false);
  }

  async function handleConfirm() {
    setSaving(true);
    setError(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (err) {
      setError(describeError ? describeError(err) : String(err?.message ?? err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={close} data-testid="AddSiiDialog__root">
      <DialogContent data-testid="AddSiiDialog__content">
        <DialogHeader data-testid="AddSiiDialog__header">
          <DialogTitle data-testid="AddSiiDialog__title">
            {ui('fiscal.addComplementary.confirm.title')}
          </DialogTitle>
          <DialogDescription data-testid="AddSiiDialog__description">
            {ui('fiscal.addComplementary.confirm.body')}
          </DialogDescription>
        </DialogHeader>

        {isProduction && (
          <InfoBanner
            tone="warning"
            icon={WarningIcon}
            dismissible={false}
            data-testid="AddSiiDialog__productionWarning">
            {ui('fiscal.addComplementary.confirm.production')}
          </InfoBanner>
        )}

        {error && (
          <p className="text-sm text-destructive" data-testid="AddSiiDialog__error">{error}</p>
        )}

        <DialogFooter data-testid="AddSiiDialog__footer">
          <Button
            variant="outline"
            onClick={close}
            disabled={saving}
            data-testid="AddSiiDialog__cancel">
            {ui('fiscal.changeSif.cancel')}
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={saving}
            data-testid="AddSiiDialog__confirm">
            {saving && <CircleNotchIcon size={14} className="mr-1.5 animate-spin" data-testid="AddSiiDialog__spinner" />}
            {saving ? ui('fiscal.addComplementary.creating') : ui('fiscal.addComplementary.confirm.action')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
