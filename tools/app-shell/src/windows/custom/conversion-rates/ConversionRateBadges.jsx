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
 * One lazy loader per round flag SVG of `circle-flags` (`flags/<code>.svg`, lowercase ISO 3166
 * alpha-2 plus regions), keyed by file name without `.svg`. Each loader is a dynamic import of
 * `<code>.svg?url`, so the build emits every flag as its own tiny chunk that resolves to the image
 * URL (a hashed asset, or a `data:` URI for SVGs under Vite's `assetsInlineLimit`, which is most
 * flags). The main bundle only carries this map of loaders, never the flags; a flag is fetched the
 * first time it is shown. This map is also the "does a flag exist" check: a code with no file has
 * no loader and keeps the ISO avatar.
 * `circle-flags-svg` is a `resolve.alias` (vite.config.js and vitest.config.js) to the package's
 * `flags` folder, resolved with `require.resolve` wherever npm installed it; `exhaustive` is
 * required because Vite skips `node_modules` in globs by default.
 */
const FLAG_URL_LOADERS = Object.fromEntries(
  Object.entries(import.meta.glob(
    'circle-flags-svg/*.svg',
    { query: '?url', import: 'default', exhaustive: true },
  )).map(([path, load]) => [path.slice(path.lastIndexOf('/') + 1, -'.svg'.length), load]),
);

function flagLoader(code) {
  return Object.hasOwn(FLAG_URL_LOADERS, code) ? FLAG_URL_LOADERS[code] : null;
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
 * country's round flag (`circle-flags`, drawn as is — the SVG is already a circle) when there is
 * one, otherwise a circle with the ISO code ("XOF"), bordered like the app's avatars. The ISO
 * circle is also what shows while the flag loads and if the image fails. Decorative (`aria-hidden`, `alt=""`): the row names the currency in text (name,
 * and the ISO code next to the avatar in the dialog / after the rate in the list).
 * `size`: `md` 40px, `sm` 32px, `xs` 24px (dialog).
 * `variant="code"` (the list row, Figma "Fila Divisas"): never a flag — a 40px rounded-square chip
 * with the ISO code (white, 1px border, soft shadow, Inter 12/16 semibold); no flag is loaded.
 */
export function CurrencyIsoAvatar({ variant = 'flag', ...props }) {
  return variant === 'code' ? <CurrencyCodeChip {...props} /> : <CurrencyFlagAvatar {...props} />;
}

function CurrencyCodeChip({ iso, 'data-testid': testId = 'convrate-currency-avatar' }) {
  return (
      <span
        aria-hidden="true"
        className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[8.89px] border border-[#C7CBD3] bg-white p-[8.9px] text-center text-xs font-semibold leading-4 tracking-[-0.005em] text-[#40465C] shadow-[0_1.11px_2.22px_rgba(27,26,31,0.05)]"
        data-testid={testId}>
        {iso}
      </span>
  );
}

function CurrencyFlagAvatar({ iso, size = 'md', 'data-testid': testId = 'convrate-currency-avatar' }) {
  const flagCode = currencyFlagCode(iso);
  const url = useFlagUrl(flagCode);
  const [failedUrl, setFailedUrl] = useState(null);
  const showFlag = Boolean(url) && failedUrl !== url;
  const box = {
    xs: 'h-6 w-6 text-[8px] leading-3',
    sm: 'h-8 w-8 text-[10px] leading-4',
  }[size] ?? 'h-10 w-10 text-xs leading-4';
  // The round SVG needs no crop, border or fill; the ISO fallback is a bordered circle of the same size.
  const chrome = showFlag ? '' : 'border border-[hsl(var(--border-control))] bg-card shadow-sm';
  return (
    <span
      aria-hidden="true"
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${chrome} ${box}`}
      style={{ color: TONE_STYLES.gray.color }}
      data-flag={showFlag ? flagCode : undefined}
      data-testid={testId}>
      {showFlag ? (
        <img
          src={url}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="block h-full w-full"
          onError={() => setFailedUrl(url)}
          data-testid={`convrate-flag-${iso}`} />
      ) : iso}
    </span>
  );
}
