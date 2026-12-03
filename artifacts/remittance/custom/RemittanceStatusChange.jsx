import { ArrowRightIcon, InfoIcon } from '@phosphor-icons/react';
import { StatusTag } from '@/components/ui/status-tag';
import DocumentStatusPill from '@/components/contract-ui/DocumentStatusPill.jsx';
import decisions from '../decisions.json';
import { useUI } from '@/i18n';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { settledStatusFor, useRemittanceDirection } from './remittanceDirection.js';

// The chip tone and label of each status a step moves between: the same map the grid chip and the
// detail pill read (decisions.json remittanceStatus.enumVariants / enumValues).
export const STEP_STATUS = {
  PR: { key: 'remittanceStatusPr', tone: 'warning' },
  SB: { key: 'remittanceStatusSb', tone: 'blue' },
  CT: { key: 'remittanceStatusCt', tone: 'success' },
  // ETP-6247 (CP-14) — the settled status of a payment remittance («Pagada»), shown instead of CT
  // wherever the remittance is a payment (settledStatusFor in remittanceDirection.js).
  PT: { key: 'remittanceStatusPt', tone: 'success' },
};

// ETP-6516 (Figma): the two chips of the status-change panel are larger than the shared StatusTag (14px text,
// 20px line, more padding). StatusTag sets its size inline, so the overrides are important utilities; the shared
// component's defaults are untouched.
const LARGE_CHIP = '!text-sm !leading-5 !px-3 !py-1';

// ETP-6516 (Figma): the gray frame (4px of gray around) and the white bordered card inset in it, shared by the
// status-change panel and the SEPA data panel.
export const GRAY_FRAME = 'flex flex-col gap-2 rounded-lg bg-[hsl(var(--muted))]/60 p-1';
export const WHITE_CARD = 'overflow-hidden rounded-lg border border-[hsl(var(--border-subtle))] bg-card';

const STATUS_VARIANTS =decisions.entities.remittance.fields.remittanceStatus.enumVariants;

/**
 * One status as the detail's standard status pill (DocumentStatusPill, the one every window's header renders:
 * 14px text, 4px 8px padding, 8px radius, tone icon), labelled and toned like the header chip. The status selector's
 * trigger and menu and the grid's «Cambiar estado» submenu use it, so the chip keeps its size when the status moves
 * between the selector (PR, SB) and the plain pill (CT, PT, ...).
 */
export function RemittanceStatusChip({ status }) {
  const ui = useUI();
  const entry = STEP_STATUS[status];
  return <DocumentStatusPill status={status} label={ui(entry.key)} enumVariants={STATUS_VARIANTS} showIcon={false} testId={`remittance-status-chip-${status}`} />;
}

/**
 * ETP-6247 (CP-14) — a flow status chip for one remittance, where the settled status follows the
 * remittance's direction: the «Cobrada» step (CT) reads «Pagada» (PT) on a payment remittance. Used by
 * the grid's row menu, whose rows each carry their own direction.
 */
export function RemittanceFlowChip({ status, record, apiBaseUrl }) {
  const apiFetch = useApiFetch(apiBaseUrl);
  const direction = useRemittanceDirection(record, apiFetch);
  return <RemittanceStatusChip status={status === 'CT' ? settledStatusFor(direction) : status} data-testid="RemittanceStatusChip__flow" />;
}

/**
 * ETP-6516 — the title + body of a notice banner (Figma «Al confirmar la remesa», «Efectos de la
 * confirmación», «Ten en cuenta»): InfoBanner wraps its children in a <p>, so both lines are spans.
 */
export function RemittanceBannerText({ title, children }) {
  return (
    <>
      <span className="block" data-testid="remittance-banner-title">{title}</span>
      <span className="block font-normal" data-testid="remittance-banner-body">{children}</span>
    </>
  );
}

/** ETP-6516 — the gray note with an info icon under the status change (Figma «Enviada al banco»). */
export function RemittanceStatusNote({ children, testId }) {
  return (
    <p className="m-0 flex items-start gap-2 px-1 pb-1 text-sm leading-6 text-[hsl(var(--muted-foreground))]" data-testid={testId}>
      <InfoIcon className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" data-testid="Info__status-note" />
      <span>{children}</span>
    </p>
  );
}

/**
 * ETP-6247 — «Pendiente de envío → Enviada al banco»: the status change a step of the remittance
 * flow makes. ETP-6516 (Figma «Enviada al banco»): a gray panel («El estado de la remesa cambiará
 * de:») holding one white card with two halves, «Estado actual» and «Nuevo estado», each a status
 * chip (the shared StatusTag, labelled exactly as the chip in the header), a round arrow between
 * them; `children` (the dialog's note) go inside the panel under the card.
 */
export default function RemittanceStatusChange({ from, to, children }) {
  const ui = useUI();
  const source = STEP_STATUS[from];
  const target = STEP_STATUS[to];
  return (
    <div className={GRAY_FRAME} data-testid="remittance-status-change" data-from={from} data-to={to}>
      <p className="m-0 px-3 pt-2 text-sm font-medium text-foreground" data-testid="remittance-status-change-heading">{ui('remittanceStatusChangeHeading')}</p>
      <div className={`relative grid grid-cols-2 ${WHITE_CARD}`}>
        <div className="flex flex-col items-start gap-1 px-4 py-3">
          <span className="text-sm text-[hsl(var(--muted-foreground))]">{ui('remittanceStatusCurrent')}</span>
          <StatusTag status={from} label={ui(source.key)} tone={source.tone} className={LARGE_CHIP} data-testid="StatusTag__from" />
        </div>
        <div className="flex flex-col items-start gap-1 border-l border-[hsl(var(--border-subtle))] px-4 py-3 pl-8">
          <span className="text-sm text-[hsl(var(--muted-foreground))]">{ui('remittanceStatusNew')}</span>
          <StatusTag status={to} label={ui(target.key)} tone={target.tone} className={LARGE_CHIP} data-testid="StatusTag__to" />
        </div>
        <span className="absolute left-1/2 top-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[hsl(var(--border-subtle))] bg-card">
          <ArrowRightIcon className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden="true" data-testid="ArrowRight__status-change" />
        </span>
      </div>
      {children}
    </div>
  );
}
