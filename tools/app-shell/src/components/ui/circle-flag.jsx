import { useEffect, useState } from 'react';

/**
 * Round country flags (`circle-flags`), shared by the Currency Conversion avatars and the language
 * menu. One lazy loader per flag SVG (`flags/<code>.svg`, lowercase ISO 3166 alpha-2 plus regions),
 * keyed by file name without `.svg`. Each loader is a dynamic import of `<code>.svg?url`, so the
 * build emits every flag as its own tiny chunk that resolves to the image URL (a hashed asset, or a
 * `data:` URI for SVGs under Vite's `assetsInlineLimit`, which is most flags). The main bundle only
 * carries this map of loaders, never the flags; a flag is fetched the first time it is shown. The
 * map is also the "does a flag exist" check: a code with no file has no loader.
 * `circle-flags-svg` is a `resolve.alias` (vite.config.js and vitest.config.js) to the package's
 * `flags` folder; `exhaustive` is required because Vite skips `node_modules` in globs by default.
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
export function useFlagUrl(code) {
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
 * Decorative round flag of a lowercase country `code`, sized by `className` (the SVG is already a
 * circle: no crop or border). Renders nothing while it loads or when the code has no flag.
 */
export function CircleFlag({ code, className = 'h-5 w-5', 'data-testid': testId }) {
  const url = useFlagUrl(code);
  const [failedUrl, setFailedUrl] = useState(null);
  if (!url || failedUrl === url) return null;
  return (
    <img
      src={url}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`block shrink-0 ${className}`}
      onError={() => setFailedUrl(url)}
      data-flag={code}
      data-testid={testId} />
  );
}
