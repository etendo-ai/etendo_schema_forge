import { useCallback, useEffect, useRef, useState } from 'react';
import { isNetworkError } from '@etendo-ai/app-shell-core/auth';
import { REPROCESS_MAX, reprocessInboxDocuments } from './invoiceInboxApi.js';
import { isSelectableRow } from './invoiceInboxFilters.js';

/**
 * Rows the reprocess accepts: PENDING_REVIEW, READY and ERROR (any error code). PROCESSING (already being
 * read), CONFIRMED and DISCARDED are not: the same set the batch bar lets the user check.
 */
export function reprocessableRows(rows) {
  return (rows ?? []).filter(isSelectableRow);
}

/** True when `rows` hold more reprocessable documents than one request takes (the bar disables itself). */
export function overReprocessLimit(rows) {
  return reprocessableRows(rows).length > REPROCESS_MAX;
}

/**
 * Sends `rows` to the reprocess endpoint (ONE request, at most `REPROCESS_MAX` documents) and folds the
 * per-document answer.
 *
 * @returns {Promise<{total: number, queued: string[], skipped: {id: string, fileName?: string, reason: string|null,
 *   status: string|null}[], failed: {code: string|null, reasonText?: string}|null}>}
 *   `failed` = the whole request did not go through (nothing queued): a refusal code, or a network error's
 *   already translated text
 */
export async function runReprocess(apiFetch, rows) {
  const targets = reprocessableRows(rows);
  const result = { total: targets.length, queued: [], skipped: [], failed: null };
  if (targets.length > REPROCESS_MAX) return { ...result, failed: { code: 'too_many_documents' } };
  const names = new Map(targets.map((row) => [row.id, row.fileName]));
  try {
    const outcome = await reprocessInboxDocuments(apiFetch, targets.map((row) => row.id));
    if (outcome.status !== 'done') return { ...result, failed: { code: outcome.code } };
    for (const entry of outcome.results) {
      if (entry.outcome === 'queued') result.queued.push(entry.id);
      else result.skipped.push({ id: entry.id, fileName: names.get(entry.id), reason: entry.reason ?? null, status: entry.status ?? null });
    }
    // A document the answer does not mention was not queued: it must not vanish from the count.
    const seen = new Set(outcome.results.map((entry) => entry.id));
    for (const row of targets) if (!seen.has(row.id)) result.skipped.push({ id: row.id, fileName: row.fileName, reason: null, status: null });
    return result;
  } catch (err) {
    if (isNetworkError(err)) return { ...result, failed: { code: 'network', reasonText: err.message } };
    return { ...result, failed: { code: null } };
  }
}

/**
 * ETP-6361 — the reprocess of the Invoice Inbox: one request for the whole batch (`runReprocess`). `running`
 * blocks a second batch while one is in flight (double click). `reprocess` resolves to the batch result, or
 * null when a batch is already running or there is nothing reprocessable; the caller must not touch its
 * state after leaving the page (check its own mounted flag).
 *
 * @param {Function} apiFetch from `useApiFetch(apiBaseUrl)`
 */
export function useInvoiceInboxReprocess(apiFetch) {
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const reprocess = useCallback(async (rows) => {
    if (runningRef.current || reprocessableRows(rows).length === 0) return null;
    runningRef.current = true;
    setRunning(true);
    try {
      return await runReprocess(apiFetch, rows);
    } finally {
      runningRef.current = false;
      if (mountedRef.current) setRunning(false);
    }
  }, [apiFetch]);

  return { reprocess, running };
}
