import { forwardRef } from 'react';
import { CloudArrowUpIcon, CopyIcon, EnvelopeSimpleIcon, UploadSimpleIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { useUI } from '@/i18n';
import { ACCEPT_ATTRIBUTE } from './invoiceInboxUploadPolicy.js';

const CARD_CLASS = 'flex min-w-0 items-center gap-2 rounded-xl p-5';
const ICON_BOX_CLASS = 'flex h-8 w-8 flex-none items-center justify-center rounded-lg border border-border bg-card text-muted-foreground';

/**
 * ETP-6049 — the hidden multi-file input behind "Cargar facturas" and the drop card. Rendered
 * once by the page; both triggers click it through the forwarded ref.
 */
export const InvoiceInboxFileInput = forwardRef(function InvoiceInboxFileInput({ onFiles }, ref) {
  return (
    <input
      ref={ref}
      type="file"
      multiple
      accept={ACCEPT_ATTRIBUTE}
      className="hidden"
      onChange={(event) => {
        const files = Array.from(event.target.files ?? []);
        // Reset so picking the same file again still fires a change.
        event.target.value = '';
        if (files.length) onFiles(files);
      }}
      data-testid="invoice-inbox-file-input"
    />
  );
});

/**
 * ETP-6049 — "Or forward them to…" card. A MOCKUP in this story: there is no inbound e-mail yet
 * (out of phase 1), so the address is a translated example and "Copiar" is disabled.
 */
function InvoiceInboxEmailCard() {
  const ui = useUI();
  const comingSoon = ui('comingSoon');
  return (
    <div className={`${CARD_CLASS} bg-muted`} data-testid="invoice-inbox-email-card">
      <span className={ICON_BOX_CLASS}>
        <EnvelopeSimpleIcon className="h-5 w-5" aria-hidden="true" data-testid="Mail__6da916" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-xs text-muted-foreground">{ui('invoiceInboxEmailLabel')}</div>
        <div className="truncate tabular-nums text-base font-bold">{ui('invoiceInboxEmailExample')}</div>
      </div>
      {/* A disabled button gets no pointer events, so the tooltip lives on the wrapper. */}
      <span title={comingSoon} className="inline-flex">
        <button
          type="button"
          disabled
          aria-label={`${ui('invoiceInboxEmailCopy')} — ${comingSoon}`}
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
          data-testid="invoice-inbox-email-copy"
        >
          <CopyIcon className="h-3.5 w-3.5" aria-hidden="true" data-testid="Copy__6da916" />
          {ui('invoiceInboxEmailCopy')}
        </button>
      </span>
    </div>
  );
}

/**
 * ETP-6049 — the upload cards above the list: the drop / pick card and the e-mail mockup.
 *
 * ETP-6361 (design): the drop card carries its own primary "Cargar facturas" button on the right (the toolbar
 * no longer has one), a dashed card with a bordered cloud icon, the title, "O selecciona los archivos desde tu
 * equipo." and the format hint. Dragging files onto the page still works (the page owns the drop); the button is
 * the keyboard-reachable way to open the picker.
 *
 * @param {object} props
 * @param {() => void} props.onPick opens the file picker
 */
export default function InvoiceInboxDropZone({ onPick }) {
  const ui = useUI();
  return (
    <div className="grid gap-3 grid-cols-1 lg:[grid-template-columns:minmax(0,3fr)_minmax(0,2fr)]">
      <div
        className={`${CARD_CLASS} border-[1.5px] border-dashed border-border bg-card`}
        data-testid="invoice-inbox-dropzone"
      >
        <span className={ICON_BOX_CLASS}>
          <CloudArrowUpIcon className="h-5 w-5" aria-hidden="true" data-testid="Upload__6da916" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{ui('invoiceInboxDropTitle')}</span>
          <span className="block text-xs text-foreground">{ui('invoiceInboxDropSubtitle')}</span>
          <span className="mt-1 block text-xs text-muted-foreground">{ui('invoiceInboxDropHint')}</span>
        </span>
        <Button type="button" onClick={onPick} className="h-10 flex-none rounded-lg" data-testid="invoice-inbox-upload-button">
          <UploadSimpleIcon aria-hidden="true" data-testid="Upload__button" />
          {ui('invoiceInboxUploadButton')}
        </Button>
      </div>
      <InvoiceInboxEmailCard data-testid="InvoiceInboxEmailCard__6da916" />
    </div>
  );
}
