/**
 * ETP-6615 (D5b) — the review clock: how long a user really spent on each Invoice Inbox document
 * in the review panel. Pure and injectable (`now`), so it runs under plain `node --test`.
 *
 * Activity is a click, key, scroll or wheel inside the panel (the caller reports it through
 * `activity()`). Time is measured as GAPS between consecutive activities, and every gap is decided
 * the moment it closes:
 *
 * - a gap of at most `idleMs` (120 s) counts ENTIRELY;
 * - a longer gap is discarded ENTIRELY (no 2-minute allowance: the user was away, not working).
 *
 * The decided time is added to the document the panel had open. A gap still open (nothing has
 * closed it yet) is "undecided": `take()` never reports it, it is carried over to the next
 * activity. The undecided gap since the last activity is also decided, with the same limit, when
 * the observation ends: the panel switches document or closes (`switchTo`) or the tab is hidden
 * (`pause`). A hidden tab pauses the clock: the hidden time never counts, and showing the tab
 * (`resume`) counts as an activity (a new gap starts there).
 *
 * `take()` hands out what was decided since the last take; `restore()` puts a failed report back
 * so the next one carries it.
 */

/** A gap longer than this is idle time and is discarded as a whole. */
export const IDLE_MS = 120_000;

function defaultNow() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}

/**
 * @param {{ now?: () => number, idleMs?: number }} [options] `now` returns milliseconds on a
 *   monotonic clock (default `performance.now`)
 * @returns {{
 *   start: (id: string) => void,
 *   activity: () => void,
 *   pause: () => void,
 *   resume: () => void,
 *   switchTo: (id: string|null) => void,
 *   take: () => Array<{id: string, ms: number}>,
 *   restore: (entries: Array<{id: string, ms: number}>) => void,
 * }}
 */
export function createReviewClock({ now = defaultNow, idleMs = IDLE_MS } = {}) {
  /** Decided time not reported yet, by document id (ms). */
  const decided = new Map();
  let currentId = null;
  /** Start of the undecided gap: the last activity (or the moment the document was opened). */
  let gapStart = 0;
  let paused = false;

  function credit(id, ms) {
    if (ms > 0) decided.set(id, (decided.get(id) ?? 0) + ms);
  }

  /** Decides the gap that ends now: it counts as a whole when it is within the idle limit. */
  function closeGap() {
    const at = now();
    const gap = Math.max(0, at - gapStart);
    if (currentId !== null && gap <= idleMs) credit(currentId, gap);
    gapStart = at;
  }

  /** Decides the undecided gap at the end of an observation window (switch, close, hide). */
  function settle() {
    if (currentId !== null && !paused) closeGap();
  }

  /** Ends the observation of the current document (deciding its last gap) and starts `id`, or none. */
  function switchTo(id) {
    settle();
    currentId = id ?? null;
    gapStart = now();
  }

  return {
    /** Opens `id` (the same as `switchTo(id)`). */
    start: switchTo,

    /** A click, key, scroll or wheel in the panel: decides the gap it closes. */
    activity() {
      if (currentId === null || paused) return;
      closeGap();
    },

    /** The tab was hidden: decides the gap up to now, then stops counting. */
    pause() {
      if (paused) return;
      settle();
      paused = true;
    },

    /** The tab is visible again: that is an activity, the hidden time is never counted. */
    resume() {
      if (!paused) return;
      paused = false;
      gapStart = now();
    },

    /** The panel moved to another document (or closed: `null`): decides the gap of the previous one. */
    switchTo,

    /** The decided time since the last call, whole milliseconds per document. The undecided gap stays. */
    take() {
      const entries = [];
      for (const [id, ms] of decided) {
        const whole = Math.round(ms);
        if (whole > 0) entries.push({ id, ms: whole });
      }
      decided.clear();
      return entries;
    },

    /** Puts back entries a failed report did not deliver; they merge with what was decided meanwhile. */
    restore(entries) {
      for (const { id, ms } of entries ?? []) credit(id, ms);
    },
  };
}
