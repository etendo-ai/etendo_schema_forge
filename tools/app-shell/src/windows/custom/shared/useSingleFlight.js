import { useCallback, useRef } from 'react';

/**
 * Runs `action` once at a time: a call made while the previous one is still pending is ignored, so a
 * double click on a trigger that saves before opening does not save twice. Released when the action
 * settles, also when it fails or rejects.
 */
export function useSingleFlight(action) {
  const inFlight = useRef(false);
  return useCallback(async (...args) => {
    if (inFlight.current) return undefined;
    inFlight.current = true;
    try {
      return await action(...args);
    } finally {
      inFlight.current = false;
    }
  }, [action]);
}
