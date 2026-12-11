import { StatusTag } from '@/components/ui/status-tag';
import { TONE_STYLES } from '@/components/ui/status-tag-tokens.js';
import { useEffect, useState } from 'react';
import { RATE_STATUS, currencyFlagCode } from './conversionRatesModel.js';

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
 * One lazy loader per 3x2 flag SVG of `country-flag-icons`, keyed by file path. Each loader is a
 * dynamic import of `<flag>.svg?url`, so the build emits every flag as its own tiny chunk that
 * resolves to the image URL (a hashed asset, or a `data:` URI for SVGs under Vite's
 * `assetsInlineLimit`, which is most flags). The main bundle only carries this map of loaders,
 * never the flags; a flag is fetched the first time it is shown.
 * The path walks up to the workspace root `node_modules`, where the root `npm install` hoists the
 * package; `exhaustive` is required because Vite skips `node_modules` in globs by default. If the
 * package were not there the map would be empty and every avatar would keep the ISO fallback.
 */
const FLAG_URL_LOADERS = import.meta.glob(
  '../../../../../../node_modules/country-flag-icons/3x2/*.svg',
  { query: '?url', import: 'default', exhaustive: true },
);

function flagLoader(code) {
  const suffix = `/3x2/${code}.svg`;
  const key = Object.keys(FLAG_URL_LOADERS).find((path) => path.endsWith(suffix));
  return key ? FLAG_URL_LOADERS[key] : null;
}

/** URL of the flag asset of `code`, or `null` while it loads, when there is none, or on failure. */
function useFlagUrl(code) {
  const [loaded, setLoaded] = useState({ code: null, url: null });
  useEffect(() => {
    const load = code ? flagLoader(code) : null;
    if (!load) return undefined;
    let alive = true;
    load()
      .then((url) => { if (alive) setLoaded({ code, url }); })
      .catch(() => { if (alive) setLoaded({ code, url: null }); });
    return () => { alive = false; };
  }, [code]);
  return loaded.code === code ? loaded.url : null;
}

/**
 * Avatar of a currency in front of its name in the list and in the dialog's "Monedas" block: the
 * country flag (`currencyFlagCode`, cropped to a circle) when there is one, otherwise a rounded
 * square with the ISO code ("XOF"). The ISO square is also what shows while the flag loads and if
 * the image fails. Decorative (`aria-hidden`, `alt=""`): the row names the currency in text (name,
 * and the ISO code next to the avatar in the dialog / after the rate in the list).
 * `size`: `md` 40px (list), `sm` 32px, `xs` 24px (dialog).
 */
export function CurrencyIsoAvatar({ iso, size = 'md', 'data-testid': testId = 'convrate-currency-avatar' }) {
  const flagCode = currencyFlagCode(iso);
  const url = useFlagUrl(flagCode);
  const [failedUrl, setFailedUrl] = useState(null);
  const showFlag = Boolean(url) && failedUrl !== url;
  const box = {
    xs: 'h-6 w-6 text-[8px] leading-3',
    sm: 'h-8 w-8 text-[10px] leading-4',
  }[size] ?? 'h-10 w-10 text-xs leading-4';
  const shape = showFlag ? 'rounded-full overflow-hidden' : 'rounded-[9px]';
  return (
    <span
      aria-hidden="true"
      className={`relative inline-flex shrink-0 items-center justify-center ${shape} border border-[hsl(var(--border-control))] bg-card font-semibold shadow-sm ${box}`}
      style={{ color: TONE_STYLES.gray.color }}
      data-flag={showFlag ? flagCode : undefined}
      data-testid={testId}>
      {showFlag ? (
        <img
          src={url}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="h-full w-full rounded-full object-cover"
          onError={() => setFailedUrl(url)}
          data-testid={`convrate-flag-${iso}`} />
      ) : iso}
    </span>
  );
}
