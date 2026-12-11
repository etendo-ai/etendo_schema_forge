import { useCallback, useEffect, useRef, useState } from 'react';
import { isNetworkError } from '@etendo-ai/app-shell-core/auth';
import { fetchReview } from './invoiceInboxApi.js';
import { isConfirmableRow } from './invoiceInboxFilters.js';
import { canConfirm, reviewTotalMismatch } from './invoiceInboxReviewModel.js';

// Read only selected candidates. A limit keeps an arbitrarily large selection from flooding the API.
const PREVIEW_CONCURRENCY = 6;

// A row whose review cannot be read (another user just confirmed it, a network blip) is left out of the
// batch (counted as skipped) instead of failing the whole preview. A cancelled read still propagates.
async function readReview(apiFetch, id, signal) {
  try {
    const outcome = await fetchReview(apiFetch, id, signal);
    return outcome.status === 'ok' ? outcome.review : null;
  } catch (err) {
    if (signal?.aborted || (err?.name === 'AbortError' && !isNetworkError(err))) throw err;
    return null;
  }
}

async function confirmPreview(apiFetch, rows, signal) {
  const candidates = rows.filter(isConfirmableRow);
  const byId = new Map();
  for (let start = 0; start < candidates.length; start += PREVIEW_CONCURRENCY) {
    const chunk = candidates.slice(start, start + PREVIEW_CONCURRENCY);
    const reviews = await Promise.all(chunk.map(({ id }) => readReview(apiFetch, id, signal)));
    reviews.forEach((review, index) => byId.set(chunk[index].id, review));
  }
  return rows.map((row) => {
    if (!byId.has(row.id)) return row;
    const review = byId.get(row.id);
    if (!review) return { ...row, confirmationBlocked: true };
    return {
      ...row,
      // A row can still be pending in the list while the live review finds a missing field.
      confirmationBlocked: !canConfirm(review),
      status: review.status,
      errorCode: review.errorCode,
      proposedPaymentTerms: review.document?.header?.proposedPaymentTerms,
      // From the live review, not the list row's persisted flag (stale after any edit).
      totalMismatch: Boolean(reviewTotalMismatch(review)),
    };
  });
}

export function useInvoiceInboxConfirmPreview(apiFetch) {
  const [preview, setPreview] = useState(null);
  const request = useRef(null);
  const close = useCallback(() => {
    request.current?.abort();
    setPreview(null);
  }, []);

  useEffect(() => () => request.current?.abort(), []);

  const open = useCallback(async (rows) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPreview({ rows, status: 'loading' });
    try {
      const prepared = await confirmPreview(apiFetch, rows, controller.signal);
      if (!controller.signal.aborted) setPreview({ rows: prepared, status: 'ready' });
    } catch {
      if (!controller.signal.aborted) setPreview({ rows, status: 'failed' });
    }
  }, [apiFetch]);

  return { preview, open, close };
}
