import { useRef } from 'react';
import { ArrowsClockwiseIcon, CircleNotchIcon } from '@phosphor-icons/react';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog.jsx';
import { Button } from '@/components/ui/button.jsx';
import { useUI } from '@/i18n';
import { PopupCloseButton } from '@/components/contract-ui/PopupButton.jsx';

/** Radix dismissal events (Escape, click outside) are cancelled outright while the request runs. */
function preventWhile(locked) {
  return locked ? (event) => event.preventDefault() : undefined;
}

/**
 * ETP-6361 — confirmation of "Reprocesar" for the batch bar, the row action and the review panel's header
 * (`count` 1). The copy is the design's: the AI reads the document(s) again, empty or wrong fields are
 * filled in when they can be read now, the document stays "Procesando" meanwhile, and what the user typed
 * is kept. Nothing is lost, so the primary button is not destructive. Opens with the focus on Cancel; while
 * `running`: `aria-busy`, both buttons disabled, Escape and outside clicks ignored, a spinner on the button.
 *
 * @param {{open: boolean, count: number, running?: boolean, onConfirm: () => void,
 *   onClose: () => void}} props
 */
export default function InvoiceInboxReprocessDialog({ open, count, running = false, onConfirm, onClose }) {
  const ui = useUI();
  const cancelRef = useRef(null);
  const lock = preventWhile(running);
  const one = count === 1;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => { if (!next && !running) onClose?.(); }}
      data-testid="Dialog__invoice-inbox-reprocess">
      <DialogContent
        className="max-w-sm"
        hideClose
        aria-busy={running || undefined}
        onOpenAutoFocus={(event) => { event.preventDefault(); cancelRef.current?.focus(); }}
        onEscapeKeyDown={lock}
        onPointerDownOutside={lock}
        onInteractOutside={lock}
        data-testid="invoice-inbox-reprocess-dialog">
        {!running && <PopupCloseButton onClick={onClose} data-testid="invoice-inbox-reprocess-dialog-close" />}
        <DialogHeader data-testid="DialogHeader__invoice-inbox-reprocess">
          <DialogTitle data-testid="invoice-inbox-reprocess-dialog-title">
            {one ? ui('invoiceInboxReprocessTitleOne') : ui('invoiceInboxReprocessTitleMany', { count })}
          </DialogTitle>
          <DialogDescription asChild data-testid="invoice-inbox-reprocess-dialog-body">
            <div className="flex flex-col gap-2.5" aria-live="polite">
              <span>{ui(one ? 'invoiceInboxReprocessBodyOne' : 'invoiceInboxReprocessBodyMany')}</span>
              <span className="text-[13px] font-medium text-foreground">{ui('invoiceInboxReprocessKeepsEdits')}</span>
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter data-testid="DialogFooter__invoice-inbox-reprocess">
          <Button
            ref={cancelRef}
            type="button"
            variant="outline"
            size="sm"
            disabled={running}
            onClick={onClose}
            data-testid="invoice-inbox-reprocess-cancel">
            {ui('cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={running}
            onClick={onConfirm}
            data-testid="invoice-inbox-reprocess-confirm">
            {running
              ? <CircleNotchIcon
                  aria-hidden="true"
                  className="!size-3.5 animate-spin [animation-duration:0.8s]"
                  data-testid="invoice-inbox-reprocess-spinner" />
              : <ArrowsClockwiseIcon aria-hidden="true" data-testid="RefreshCw__invoice-inbox-reprocess" />}
            {ui(running ? 'invoiceInboxReprocessing' : 'invoiceInboxBulkReprocess')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
