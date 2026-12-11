import { StatusTag } from '@/components/ui/status-tag';
import { RATE_STATUS } from './conversionRatesModel.js';

/**
 * ETP-6365 — the small visual pieces the Currency Conversion window repeats on the cards, the
 * group headers and the rows. The pills are the app's shared `StatusTag` (tone tokens), wrapped
 * in a span only to carry the test id (StatusTag does not forward one).
 */

/** Origin pill: "Automática" (downloaded, `info` tone) / "Manual" (`neutral` tone). */
export function OriginBadge({ automatic, ui, 'data-testid': testId }) {
  return (
    <span className="inline-flex" data-testid={testId}>
      <StatusTag
        tone={automatic ? 'info' : 'neutral'}
        label={ui(automatic ? 'convRateOriginAuto' : 'convRateOriginManual')}
        data-testid="StatusTag__convrate-origin" />
    </span>
  );
}

const STATUS_TONE = {
  [RATE_STATUS.CURRENT]: { tone: 'success', key: 'convRateStatusCurrent' },
  [RATE_STATUS.HISTORIC]: { tone: 'neutral', key: 'convRateStatusHistoric' },
};

/** Status pill of a history row: Vigente (rules now) / Histórico (no longer rules). */
export function RateStatusBadge({ status, ui, 'data-testid': testId }) {
  const def = STATUS_TONE[status];
  if (!def) return null;
  return (
    <span className="inline-flex" data-status={status} data-testid={testId}>
      <StatusTag tone={def.tone} label={ui(def.key)} data-testid="StatusTag__convrate-status" />
    </span>
  );
}

/**
 * Square avatar with the ISO code of a currency ("EUR", "ARS"), in front of the name in the list and
 * in the dialog. `size="sm"` is the compact variant of the dialog's currency cards.
 */
export function CurrencyIsoAvatar({ iso, size = 'md', 'data-testid': testId = 'convrate-currency-avatar' }) {
  const box = size === 'sm' ? 'h-8 w-8 text-[10px]' : 'h-10 w-10 text-xs';
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-lg border border-border bg-muted font-semibold tracking-wide text-foreground ${box}`}
      data-testid={testId}>
      {iso}
    </span>
  );
}
