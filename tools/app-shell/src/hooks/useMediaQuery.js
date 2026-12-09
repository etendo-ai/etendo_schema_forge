import { useEffect, useState } from 'react';

function matches(query) {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia(query).matches;
}

/**
 * `true` while the CSS media query matches. Without `window.matchMedia` (jsdom, SSR) it is always
 * `false`, so callers must treat `false` as "no constraint". ETP-5612 (responsive record toolbar).
 */
export default function useMediaQuery(query) {
  const [isMatch, setIsMatch] = useState(() => matches(query));
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mql = window.matchMedia(query);
    const update = () => setIsMatch(mql.matches);
    update();
    mql.addEventListener?.('change', update);
    return () => mql.removeEventListener?.('change', update);
  }, [query]);
  return isMatch;
}
