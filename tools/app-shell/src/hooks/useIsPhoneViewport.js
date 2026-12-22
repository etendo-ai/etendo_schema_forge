import { useEffect, useState } from 'react';

/** Below this width (Tailwind `md`) the app shell uses its phone layout (ETP-6655). */
export const PHONE_BREAKPOINT_PX = 768;

const query = `(max-width: ${PHONE_BREAKPOINT_PX - 1}px)`;

function readIsPhone() {
  return typeof window !== 'undefined' && window.innerWidth < PHONE_BREAKPOINT_PX;
}

/**
 * True below 768 px. Same breakpoint as the core's `useIsMobile`, but (1) initialised from
 * `window.innerWidth`, so a phone never paints one desktop frame first, and (2) safe where
 * `matchMedia` does not exist (jsdom), where the core hook throws — so every existing desktop
 * unit test keeps rendering the desktop branch.
 */
export function useIsPhoneViewport() {
  const [isPhone, setIsPhone] = useState(readIsPhone);

  useEffect(() => {
    const update = () => setIsPhone(readIsPhone());
    update();
    if (typeof window.matchMedia !== 'function') return undefined;
    const mql = window.matchMedia(query);
    // iOS Safari < 14 only has the deprecated addListener/removeListener.
    if (typeof mql.addEventListener !== 'function') {
      mql.addListener(update);
      return () => mql.removeListener(update);
    }
    mql.addEventListener('change', update);
    return () => mql.removeEventListener('change', update);
  }, []);

  return isPhone;
}

export default useIsPhoneViewport;
