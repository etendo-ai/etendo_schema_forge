import { useUI } from '@/i18n';

const CONFIG = {
  CO:                { tone: 'success', key: 'fiscalMonitor.status.sii.CO' },
  AE:                { tone: 'warning', key: 'fiscalMonitor.status.sii.AE' },
  IN:                { tone: 'destructive', key: 'fiscalMonitor.status.sii.IN' },
  PE:                { tone: 'warning', key: 'fiscalMonitor.status.sii.PE' },
  EE:                { tone: 'destructive', key: 'fiscalMonitor.status.sii.EE' },
  AN:                { tone: 'neutral', key: 'fiscalMonitor.status.sii.AN' },
  BA:                { tone: 'neutral', key: 'fiscalMonitor.status.sii.BA' },
  NR:                { tone: 'neutral', key: 'fiscalMonitor.status.sii.NR' },
  Recibido:          { tone: 'success', key: 'fiscalMonitor.tbai.status.Recibido' },
  // ETP-5087: "Enviada" is the ONLY thing the `EM_Tbai_Issent` boolean proves —
  // the invoice was submitted. It is deliberately NOT mapped to `Recibido`,
  // which means "accepted by the Diputación" and is a stronger claim the flag
  // cannot back. Tone stays `success` (the send succeeded) but the wording does
  // not promise acceptance.
  Enviada:           { tone: 'success', key: 'fiscalMonitor.tbai.status.Enviada' },
  Rechazado:         { tone: 'destructive', key: 'fiscalMonitor.tbai.status.Rechazado' },
  Error:             { tone: 'destructive', key: 'fiscalMonitor.tbai.status.Error' },
  Pendiente:         { tone: 'warning', key: 'fiscalMonitor.tbai.status.Pendiente' },
  accepted:          { tone: 'success', key: 'fiscalMonitor.status.vf.accepted' },
  partiallyAccepted: { tone: 'warning', key: 'fiscalMonitor.status.vf.partiallyAccepted' },
  rejected:          { tone: 'destructive', key: 'fiscalMonitor.status.vf.rejected' },
  invalid:           { tone: 'destructive', key: 'fiscalMonitor.status.vf.invalid' },
  vf_pending:        { tone: 'warning', key: 'fiscalMonitor.status.vf.pending' },
};

// The design's red label has a soft pink border, like the other tones. Core ships no
// `--status-destructive-border`, so it is mixed from the tone's own fg/bg (follows dark mode).
const DESTRUCTIVE_BORDER = 'color-mix(in srgb, var(--status-destructive-fg) 35%, var(--status-destructive-bg))';

const TONE_STYLE = {
  success: { color: 'var(--status-success-fg)', background: 'var(--status-success-bg)', borderColor: 'var(--status-success-border)' },
  warning: { color: 'var(--status-warning-fg)', background: 'var(--status-warning-bg)', borderColor: 'var(--status-warning-border)' },
  destructive: { color: 'var(--status-destructive-fg)', background: 'var(--status-destructive-bg)', borderColor: DESTRUCTIVE_BORDER },
  neutral: { color: 'var(--status-neutral-fg)', background: 'var(--status-neutral-bg)', borderColor: 'var(--status-neutral-border)' },
};

/**
 * The same status-label palette as Tailwind classes, for pills that style themselves with
 * `className` (the SIF tab). Keep it in step with `TONE_STYLE` and with
 * the Fiscal Monitor's `.fm-pill` tones (`fiscal-monitor.css`).
 */
export const FISCAL_TONE_CLS = {
  success: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)] border border-[var(--status-success-border)]',
  warning: 'bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)] border border-[var(--status-warning-border)]',
  destructive: 'bg-[var(--status-destructive-bg)] text-[var(--status-destructive-fg)] border border-[color-mix(in_srgb,var(--status-destructive-fg)_35%,var(--status-destructive-bg))]',
  neutral: 'bg-[var(--status-neutral-bg)] text-[var(--status-neutral-fg)] border border-[var(--status-neutral-border)]',
};

// Maps raw em_etvfac_invoice_status short codes → badge CONFIG keys.
// Passes through any value not in the map (e.g. already-normalised strings).
const VF_CODE_MAP = {
  AC: 'accepted',
  AE: 'partiallyAccepted',
  ER: 'rejected',
  IN: 'invalid',
  PE: 'vf_pending',
};

export function normalizeVerifactuStatus(raw) {
  if (!raw) return raw;
  return VF_CODE_MAP[raw] ?? raw;
}

/** Catalogue entry of a raw fiscal status (`{ tone, key }`), or `undefined` for an unknown code. */
export function fiscalStatusConfig(status) {
  return CONFIG[status];
}

/** The text the badge shows for a status, for consumers that need it without the pill (the list export). */
export function fiscalStatusText(status, ui) {
  if (!status) return '\u2014';
  const cfg = fiscalStatusConfig(status);
  return cfg ? ui(cfg.key) : status;
}

export function FiscalStatusBadge({ status, loading, 'data-testid': testId }) {
  const ui = useUI();
  if (loading) {
    return <span data-testid={testId} style={{ display: 'inline-block', height: 16, width: 52, borderRadius: 8, background: 'hsl(var(--muted))', animation: 'pulse 1.5s ease-in-out infinite' }} />;
  }
  if (!status) return <span data-testid={testId} style={{ color: 'hsl(var(--text-disabled))', fontSize: 12 }}>—</span>;
  const tone = TONE_STYLE[fiscalStatusConfig(status)?.tone ?? 'neutral'];
  return (
    <span data-testid={testId} style={{
      // Same 24px label as the core StatusTag (12px/16px, regular); the border is part of the padding.
      display: 'inline-flex',
      alignItems: 'center',
      padding: '3px 7px',
      borderRadius: 9999,
      fontSize: 12,
      fontWeight: 400,
      lineHeight: '16px',
      color: tone.color,
      background: tone.background,
      border: `1px solid ${tone.borderColor}`,
      whiteSpace: 'nowrap',
    }}>
      {fiscalStatusText(status, ui)}
    </span>
  );
}
