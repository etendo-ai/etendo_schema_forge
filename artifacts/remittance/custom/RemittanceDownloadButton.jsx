import { useState } from 'react';
import { DownloadSimpleIcon, CircleNotchIcon } from '@phosphor-icons/react';
import { toast } from '@/lib/notify.jsx';
import { useUI } from '@/i18n';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { FILE_STATUSES, downloadRemittanceFileNotifying } from './remittanceFileApi.js';

/**
 * ETP-6247 / ETP-6516 — «Descargar fichero SEPA» in the detail's top action bar (the `topbarSecondary` slot,
 * left of Reactivar / Guardar): always the labelled button with the download icon (Figma), never icon-only.
 * Visible on a confirmed remittance (PR, SB, CT, PT, CP, PP; the same rule as the row menu's item). The SEPA
 * file is not stored: the read-only `downloadFile` action generates it on the fly, like Classic, and it is
 * saved as a file (`downloadRemittanceFileNotifying`). A spinner shows while it runs; a file that still
 * carries returned receipts toasts an informative notice, and a refusal its translated message.
 */
export default function RemittanceDownloadButton({ data, apiBaseUrl }) {
  const ui = useUI();
  const apiFetch = useApiFetch(apiBaseUrl);
  const [busy, setBusy] = useState(false);
  if (!data?.id || !FILE_STATUSES.has(data.remittanceStatus)) return null;

  const download = async () => {
    setBusy(true);
    try {
      await downloadRemittanceFileNotifying(apiFetch, data.id, ui, toast);
    } finally {
      setBusy(false);
    }
  };

  const icon = busy
    ? <CircleNotchIcon className="h-5 w-5 animate-spin" aria-hidden="true" data-testid="Loader2__download" />
    : <DownloadSimpleIcon className="h-5 w-5" aria-hidden="true" data-testid="Download__download" />;
  return (
    <button
      type="button"
      onClick={download}
      disabled={busy}
      data-testid="remittance-file-download"
      data-labelled="true"
      className="h-10 inline-flex items-center gap-2 rounded-lg bg-card border border-[hsl(var(--border-control))] px-4 text-sm font-medium text-foreground shadow-[0px_1px_2px_0px_hsl(var(--foreground))0D] hover:bg-[hsl(var(--muted))] transition-colors disabled:opacity-60">
      {icon}
      {ui('remittanceFileDownloadSepa')}
    </button>
  );
}
