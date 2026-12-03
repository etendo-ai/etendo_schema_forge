/**
 * Deadline for one agentic chat turn.
 *
 * A turn can chain many model steps and tool calls (reads, then `consult_support`, ...), so a
 * single timer for the whole turn cuts healthy work short. Instead:
 *  - idle timer (OPENCODE_TIMEOUT_MS, default 60 s): reset on every step finish and every
 *    tool start/result; fires only if nothing progresses for that long;
 *  - turn cap (AI_BFF_TURN_TIMEOUT_MS, default 170 s): absolute limit. Production CloudFront
 *    and ALB allow 120/130 s of IDLE connection; the response is streamed, so the connection
 *    stays alive while chunks flow and the turn may last longer than those values.
 */
export const TURN_ABORTED_MESSAGE = 'No pude terminar a tiempo. Inténtalo de nuevo en un momento.';

export function createTurnWatchdog({ idleMs = 60_000, turnMs = 170_000, onAbort } = {}) {
  const controller = new AbortController();
  let reason = null;
  let idleTimer = null;
  const fire = why => {
    if (reason) return;
    reason = why;
    console.error(`[ai-bff] turn aborted: ${why}`);
    clear();
    controller.abort(new Error(why));
    onAbort?.(why);
  };
  const turnTimer = setTimeout(() => fire(`turn exceeded ${turnMs} ms`), turnMs);
  const touch = () => {
    if (reason) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => fire(`no progress for ${idleMs} ms`), idleMs);
  };
  function clear() {
    clearTimeout(idleTimer);
    clearTimeout(turnTimer);
  }
  turnTimer.unref?.();
  touch();
  idleTimer.unref?.();
  return {
    signal: controller.signal,
    touch,
    clear,
    get reason() { return reason; },
    /** Wrap tool executes so a running tool counts as progress at start and end. */
    wrapTools(tools) {
      return Object.fromEntries(Object.entries(tools).map(([name, t]) => [
        name,
        typeof t?.execute === 'function'
          ? { ...t, execute: async (...args) => { touch(); try { return await t.execute(...args); } finally { touch(); } } }
          : t,
      ]));
    },
  };
}
