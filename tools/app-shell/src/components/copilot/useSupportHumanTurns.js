import * as React from 'react';
import { apiFetch } from '@etendo-ai/app-shell-core/auth/api';
import { detectBaseUrl } from './copilotApi.js';

/**
 * The `supportHumanTurns` capability of this account, read from the support capabilities once `enabled`.
 * With it, the user's messages that went to the support person are marked in the chat. Fails closed.
 */
export function useSupportHumanTurns(enabled) {
  const [on, setOn] = React.useState(false);
  React.useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const response = await apiFetch(`${detectBaseUrl()}/sws/support/capabilities`, { baseUrl: '', on401: 'ignore' });
        const data = response.ok ? await response.json() : null;
        if (!cancelled) setOn(data?.supportHumanTurns === true);
      } catch {
        // Not readable: no mark, as without the capability.
      }
    })();
    return () => { cancelled = true; };
  }, [enabled]);
  return Boolean(enabled) && on;
}
