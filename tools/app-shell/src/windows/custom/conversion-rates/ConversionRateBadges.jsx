import { StatusTag } from '@/components/ui/status-tag';
import { TONE_STYLES } from '@/components/ui/status-tag-tokens.js';
import { RATE_STATUS } from './conversionRatesModel.js';

/**
 * ETP-6365 — the small visual pieces the Currency Conversion window repeats on the cards, the
 * group headers and the rows. The pills are the app's shared `StatusTag` (tone tokens), wrapped
 * in a span only to carry the test id (StatusTag does not forward one).
 */

/** Origin pill: "Automática" (downloaded, `blue` tone) / "Manual" (`gray` tone). */
export function OriginBadge({ automatic, ui, radius, 'data-testid': testId }) {
  return (
    <span className="inline-flex" data-testid={testId}>
      <StatusTag
        tone={automatic ? 'blue' : 'gray'}
        label={ui(automatic ? 'convRateOriginAuto' : 'convRateOriginManual')}
        style={radius ? { borderRadius: radius } : undefined}
        data-testid="StatusTag__convrate-origin" />
    </span>
  );
}

const STATUS_TONE = {
  [RATE_STATUS.CURRENT]: { tone: 'success', key: 'convRateStatusCurrent' },
  [RATE_STATUS.HISTORIC]: { tone: 'gray', key: 'convRateStatusHistoric' },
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
  const box = {
    xs: 'h-6 w-6 text-[8px] leading-3',
    sm: 'h-8 w-8 text-[10px] leading-4',
  }[size] ?? 'h-10 w-10 text-xs leading-4';
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-[9px] border border-[hsl(var(--border-control))] bg-card font-semibold shadow-sm ${box}`}
      style={{ color: TONE_STYLES.gray.color }}
      data-testid={testId}>
      {iso}
    </span>
  );
}
