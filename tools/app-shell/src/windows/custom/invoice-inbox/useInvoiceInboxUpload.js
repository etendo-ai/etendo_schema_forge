import { useCallback, useEffect, useRef, useState } from 'react';
import { isNetworkError } from '@etendo-ai/app-shell-core/auth';
import { uploadInboxFile } from './invoiceInboxApi.js';
import {
  fileResultLabelKey,
  QUEUE_STOPPING_CODES,
  uploadErrorLabelKey,
} from './invoiceInboxMessages.js';

/** Files sent at the same time. One request per file, so "Uploading X of N" counts delivered files. */
export const UPLOAD_CONCURRENCY = 2;

export const ITEM_QUEUED = 'queued';
export const ITEM_UPLOADING = 'uploading';
export const ITEM_ACCEPTED = 'accepted';
export const ITEM_REJECTED = 'rejected';
/** The request was sent but its answer was discarded: the file may or may not have been created. */
export const ITEM_UNCONFIRMED = 'unconfirmed';

const FAILED_KEY = 'invoiceInboxUploadFailed';
const UNCONFIRMED_KEY = 'invoiceInboxUploadUnconfirmed';

let nextItemKey = 0;

/** Whether a tray item is finished (delivered, refused, or sent without a usable answer). */
export function isItemDone(item) {
  return item.status === ITEM_ACCEPTED || item.status === ITEM_REJECTED || item.status === ITEM_UNCONFIRMED;
}

/**
 * The outcome of one upload as a tray item patch, plus the request code when it must stop the
 * rest of the queue.
 */
export function outcomePatch(outcome) {
  if (outcome.status === 'accepted') return { patch: { status: ITEM_ACCEPTED }, stopCode: null };
  // A file the server refused (200 answer) would be refused again: no retry. A refused REQUEST may not be.
  if (outcome.status === 'rejected') {
    return { patch: { status: ITEM_REJECTED, reasonKey: fileResultLabelKey(outcome.code), retryable: false }, stopCode: null };
  }
  const reasonKey = uploadErrorLabelKey(outcome.code);
  return {
    patch: { status: ITEM_REJECTED, reasonKey, retryable: true },
    stopCode: QUEUE_STOPPING_CODES.has(outcome.code) ? outcome.code : null,
  };
}

/**
 * A thrown upload as a tray item patch, plus whether it must stop the rest of the queue. A network
 * error stops it (no other file would get through) and carries its own, already translated, text.
 *
 * An `AbortError` is not a failure: `apiFetch` throws it when the session changed while the
 * request was in flight (a role or organization switch, a refresh that changed the access maps,
 * the auth provider remounting), and it does so AFTER the server answered, so the document may
 * well exist. It is reported as unconfirmed, never as refused. Any other unexpected error only
 * fails that file.
 */
export function errorOutcome(err) {
  if (isNetworkError(err)) return { patch: { status: ITEM_REJECTED, reasonText: err.message, retryable: true }, stops: true };
  if (err?.name === 'AbortError') return { patch: { status: ITEM_UNCONFIRMED, reasonKey: UNCONFIRMED_KEY, retryable: false }, stops: false };
  return { patch: { status: ITEM_REJECTED, reasonKey: FAILED_KEY, retryable: true }, stops: false };
}

/** The reason fields of a refused item: `{ reasonKey }` (i18n key) or `{ reasonText }` (translated). */
function reasonOf(patch) {
  return patch.reasonText ? { reasonText: patch.reasonText } : { reasonKey: patch.reasonKey };
}

/** Turns the 0..1 upload fractions into whole percents and reports only when the percent changes. */
function createProgressReporter(onPercent) {
  let lastPercent = null;
  return (fraction) => {
    const percent = Math.min(100, Math.floor(fraction * 100));
    if (percent === lastPercent) return;
    lastPercent = percent;
    onPercent(percent);
  };
}

/**
 * ETP-6049 — the upload queue of the Invoice Inbox: one request per file, two at a time.
 *
 * `onAccepted` runs after every delivered file (the page refreshes the list so the new
 * PROCESSING row shows up), and also after an unconfirmed one: the list is the only place that
 * can tell whether that document was created. `onStopped(reason)` runs once per batch when no other file can get
 * through: the server refuses the whole request (flag off, no access, organization not
 * writable) or the network is down. The files still queued are not sent and are marked refused
 * with that reason. `reason` is `{ reasonKey }` (an i18n key) or `{ reasonText }` (already
 * translated, the network error's message) — never translate `reasonText` again.
 * Leaving the page stops the queue: nothing more is sent after unmount. The queue is paused, not
 * emptied, so an effect re-run that keeps the state (React Fast Refresh in development, a new
 * `apiFetch`) resumes it instead of leaving its files queued forever.
 *
 * ETP-6361 — each item carries `size` and `progress` (0..100, the share of the body the browser has
 * sent; real, through the core `apiFetch` option `onUploadProgress`; `null` until the first progress event, and for good
 * when none ever arrives). `remove(key)` is the card's X: a queued file is
 * dropped without being sent, an in-flight one is aborted and dropped; a refused/unconfirmed card is just
 * dismissed. A user abort is NOT the unconfirmed case (a session change): nothing is reported, no toast,
 * only a list refresh, because the server may already have received the file. `retry(key)` puts a failed
 * file (`retryable`) back in the same queue.
 *
 * ETP-6361 — `freshIds` (a `Set`) holds the id of every document an upload of this page session delivered
 * and `dismissFresh(id)` drops one (the review panel opened it). Closing the tray does not touch it.
 * `acceptedIds` (a `Set`) is the same list WITHOUT the dismissal: the page polls those documents so the
 * counters refresh when they finish being read even if their rows are not on screen (another tab or a
 * filter). Add-only, memory only.
 *
 * @param {Function} apiFetch from `useApiFetch(apiBaseUrl)`
 * @param {{ onAccepted?: () => void,
 *   onStopped?: (reason: {reasonKey?: string, reasonText?: string}) => void }} [handlers]
 */
export function useInvoiceInboxUpload(apiFetch, { onAccepted, onStopped } = {}) {
  const [items, setItems] = useState([]);
  // ETP-6361: ids of the documents delivered by uploads made since this page was shown (the list marks
  // them as new). Memory only: lost on reload and on leaving the page.
  const [freshIds, setFreshIds] = useState(() => new Set());
  const [acceptedIds, setAcceptedIds] = useState(() => new Set());
  const queueRef = useRef([]);
  const activeRef = useRef(0);
  const mountedRef = useRef(true);
  // One "stopped" notice per batch: both in-flight requests can hit the same refusal.
  const stoppedRef = useRef(false);
  // key -> the job of every file that may still be sent again (queued, in flight, or failed and retryable)
  const jobsRef = useRef(new Map());
  // key -> { controller, cancelled } of the requests in flight
  const abortersRef = useRef(new Map());
  const handlersRef = useRef({ onAccepted, onStopped });
  handlersRef.current = { onAccepted, onStopped };

  const patchItem = useCallback((key, patch) => {
    if (!mountedRef.current) return;
    setItems((prev) => prev.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  }, []);

  const stopQueue = useCallback((reason) => {
    const stopped = new Set(queueRef.current.map((job) => job.key));
    queueRef.current = [];
    if (!mountedRef.current) return;
    if (stopped.size) {
      setItems((prev) => prev.map((item) => (stopped.has(item.key)
        ? { ...item, status: ITEM_REJECTED, ...reason, retryable: true }
        : item)));
    }
    if (stoppedRef.current) return;
    stoppedRef.current = true;
    handlersRef.current.onStopped?.(reason);
  }, []);

  /** Remembers the id of a delivered document so the list marks it as new and the page polls it. */
  const trackAcceptedDocument = useCallback((result) => {
    if (result.status !== 'accepted' || !result.id || !mountedRef.current) return;
    setFreshIds((prev) => (prev.has(result.id) ? prev : new Set(prev).add(result.id)));
    setAcceptedIds((prev) => (prev.has(result.id) ? prev : new Set(prev).add(result.id)));
  }, []);

  /** Applies the answer of the server to the job's card; may stop the rest of the queue. */
  const settleAnswer = useCallback((job, aborter, result) => {
    trackAcceptedDocument(result);
    const { patch, stopCode } = outcomePatch(result);
    const accepted = patch.status === ITEM_ACCEPTED;
    if (accepted || !patch.retryable) jobsRef.current.delete(job.key);
    patchItem(job.key, { ...patch, progress: accepted ? 100 : undefined });
    if (accepted && mountedRef.current) handlersRef.current.onAccepted?.();
    if (stopCode && !aborter.cancelled) stopQueue(reasonOf(patch));
  }, [patchItem, stopQueue, trackAcceptedDocument]);

  /** Applies a thrown upload to the job's card: a user abort is silent, anything else fails the card. */
  const settleFailure = useCallback((job, aborter, err) => {
    if (aborter.cancelled) {
      // The user's own abort: the card is already gone and nothing is reported. The server may have
      // received the file before the abort, so the list is refreshed.
      if (mountedRef.current) handlersRef.current.onAccepted?.();
      return;
    }
    const { patch, stops } = errorOutcome(err);
    if (!patch.retryable) jobsRef.current.delete(job.key);
    patchItem(job.key, { ...patch, progress: undefined });
    if (patch.status === ITEM_UNCONFIRMED && mountedRef.current) handlersRef.current.onAccepted?.();
    if (stops) stopQueue(reasonOf(patch));
  }, [patchItem, stopQueue]);

  const runJob = useCallback(async (job) => {
    const aborter = { controller: new AbortController(), cancelled: false };
    abortersRef.current.set(job.key, aborter);
    patchItem(job.key, { status: ITEM_UPLOADING, progress: null });
    const onProgress = createProgressReporter((percent) => patchItem(job.key, { progress: percent }));
    try {
      const result = await uploadInboxFile(apiFetch, job.file, { signal: aborter.controller.signal, onProgress });
      settleAnswer(job, aborter, result);
    } catch (err) {
      settleFailure(job, aborter, err);
    } finally {
      abortersRef.current.delete(job.key);
    }
  }, [apiFetch, patchItem, settleAnswer, settleFailure]);

  const pump = useCallback(() => {
    while (mountedRef.current && activeRef.current < UPLOAD_CONCURRENCY && queueRef.current.length) {
      const job = queueRef.current.shift();
      activeRef.current += 1;
      runJob(job).finally(() => {
        activeRef.current -= 1;
        pump();
      });
    }
  }, [runJob]);

  // Pause on cleanup, resume on setup: see the hook's doc for why the queue is not emptied.
  useEffect(() => {
    mountedRef.current = true;
    pump();
    return () => {
      mountedRef.current = false;
    };
  }, [pump]);

  /** Queues already-validated files. A new upload adds to the open tray (N grows). */
  const enqueue = useCallback((files) => {
    const jobs = Array.from(files).map((file) => {
      nextItemKey += 1;
      return { key: `upload-${nextItemKey}`, file };
    });
    if (!jobs.length) return;
    stoppedRef.current = false;
    jobs.forEach((job) => jobsRef.current.set(job.key, job));
    setItems((prev) => [
      ...prev,
      ...jobs.map((job) => ({
        key: job.key, name: job.file.name, size: job.file.size, status: ITEM_QUEUED, progress: null,
      })),
    ]);
    queueRef.current.push(...jobs);
    pump();
  }, [pump]);

  /**
   * The card's X. A queued file leaves the queue without being sent; an in-flight one is aborted (the
   * request is cancelled in the browser); a finished card is dismissed. In every case the card goes away.
   */
  const remove = useCallback((key) => {
    const aborter = abortersRef.current.get(key);
    if (aborter) {
      aborter.cancelled = true;
      aborter.controller.abort();
    }
    queueRef.current = queueRef.current.filter((job) => job.key !== key);
    jobsRef.current.delete(key);
    if (!mountedRef.current) return;
    setItems((prev) => prev.filter((item) => item.key !== key));
  }, []);

  /** Sends a failed file again through the same queue (two at a time). */
  const retry = useCallback((key) => {
    const job = jobsRef.current.get(key);
    if (!job || abortersRef.current.has(key) || queueRef.current.some((queued) => queued.key === key)) return;
    stoppedRef.current = false;
    patchItem(key, {
      status: ITEM_QUEUED, progress: null, retryable: false, reasonKey: undefined, reasonText: undefined,
    });
    queueRef.current.push(job);
    pump();
  }, [patchItem, pump]);

  /** The user opened that document: it is no longer "new" (a no-op for any other id). */
  const dismissFresh = useCallback((id) => {
    setFreshIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  /** Closes the tray. Only offered once every item is done. */
  const clear = useCallback(() => {
    jobsRef.current.clear();
    setItems([]);
  }, []);

  const done = items.filter(isItemDone).length;
  return {
    items,
    done,
    total: items.length,
    finished: items.length > 0 && done === items.length,
    pending: items.length - done,
    enqueue,
    remove,
    retry,
    clear,
    freshIds,
    acceptedIds,
    dismissFresh,
  };
}
