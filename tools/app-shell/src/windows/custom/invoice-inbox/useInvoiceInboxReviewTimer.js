import { useCallback, useEffect, useRef } from 'react';
import { REVIEW_TIME_PANEL, reportReviewTime } from './invoiceInboxApi.js';
import { createReviewClock } from './invoiceInboxReviewClock.js';
import { useDocumentHidden } from './useProcessingRowsPoll.js';

/** The clock's decided time is reported this often while a document is open. */
export const REVIEW_FLUSH_INTERVAL_MS = 30_000;
/**
 * `flush()` and `settled()` wait at most this long for the reports: a measurement must never hold up the
 * user's work (a hung `/review-time` request, which has no timeout). When the cap wins the caller goes on and
 * the late time is ignored by the server if the document was confirmed meanwhile.
 */
export const REVIEW_WAIT_CAP_MS = 2000;

/** Resolves when `promise` settles or after `capMs`, whichever comes first. Never rejects. */
function waitAtMost(promise, capMs) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, capMs);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    promise.then(done, done);
  });
}

/**
 * ETP-6615 — measures the time the user spends reviewing each document in the panel and reports it to
 * the server (`POST /review-time`, source `panel`). The rule is `createReviewClock` (D5b): the gap between
 * two consecutive activities counts as a whole when it is at most 120 s and is discarded as a whole
 * otherwise; a hidden tab pauses it.
 *
 * `openId` is the document the panel has open (null when closed); an effect on it covers every way the
 * panel changes document: close, silent close after a reprocess or discard, previous / next and the
 * auto-advance after a confirm. The decided time is reported every 30 s, on every switch or close, when the
 * tab is hidden, on `pagehide` and on unmount (those last three with `keepalive`, so they survive the page).
 * Entries a report did not deliver are put back and travel with the next one. It never shows anything and
 * never rejects: a measurement must not get in the way of the work.
 *
 * @param {string|null} openId
 * @param {Function} apiFetch from `useApiFetch(apiBaseUrl)`
 * @returns {{ activity: () => void, flush: () => Promise<void>, settled: () => Promise<void> }}
 *   `activity` is the panel's click / key / scroll / wheel callback. `flush` reports what is decided now and
 *   resolves when that report has finished. `settled` does the same and also waits for every report still in
 *   flight (an in-flight 30 s report must not land after a confirm commits: both confirms await it). Both
 *   resolve after `REVIEW_WAIT_CAP_MS` at the latest and never reject.
 */
export function useInvoiceInboxReviewTimer(openId, apiFetch) {
  const clockRef = useRef(null);
  if (clockRef.current === null) clockRef.current = createReviewClock();
  const clock = clockRef.current;
  const apiFetchRef = useRef(apiFetch);
  apiFetchRef.current = apiFetch;
  const inFlightRef = useRef(new Set());
  const hidden = useDocumentHidden();

  const send = useCallback((entries, keepalive) => {
    if (!entries.length) return Promise.resolve();
    const report = reportReviewTime(
      apiFetchRef.current,
      entries.map(({ id, ms }) => ({ id, ms, source: REVIEW_TIME_PANEL })),
      { keepalive },
    ).then(({ unsent }) => clock.restore(unsent), () => clock.restore(entries));
    inFlightRef.current.add(report);
    return report.finally(() => inFlightRef.current.delete(report));
  }, [clock]);

  const flushWith = useCallback((keepalive) => send(clock.take(), keepalive), [send, clock]);
  const flush = useCallback(() => waitAtMost(flushWith(false), REVIEW_WAIT_CAP_MS), [flushWith]);
  const settled = useCallback(() => {
    // `flushWith` registers its report synchronously, so this snapshot holds it and every earlier one.
    flushWith(false);
    return waitAtMost(Promise.allSettled([...inFlightRef.current]), REVIEW_WAIT_CAP_MS);
  }, [flushWith]);
  const activity = useCallback(() => clock.activity(), [clock]);

  // Another document (or none): the previous one's last gap is decided and its time reported.
  useEffect(() => {
    clock.switchTo(openId ?? null);
    flushWith(false);
  }, [openId, clock, flushWith]);

  // A hidden tab pauses the clock and reports what is known; showing it again counts as an activity.
  useEffect(() => {
    if (hidden) {
      clock.pause();
      flushWith(true);
    } else {
      clock.resume();
    }
  }, [hidden, clock, flushWith]);

  useEffect(() => {
    if (!openId) return undefined;
    const timer = setInterval(() => flushWith(false), REVIEW_FLUSH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [openId, flushWith]);

  // Leaving the page: the open document's last gap is decided and everything is sent so it survives the unload.
  // A page restored from the back/forward cache (`pageshow`) resumes the clock; showing it counts as an activity.
  useEffect(() => {
    const onPageHide = () => {
      clock.pause();
      flushWith(true);
    };
    const onPageShow = () => {
      if (document.visibilityState !== 'hidden') clock.resume();
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      clock.switchTo(null);
      flushWith(true);
    };
  }, [clock, flushWith]);

  return { activity, flush, settled };
}
