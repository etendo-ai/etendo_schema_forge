// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxConfirmPreview.js
// New file justification: the hook had no dedicated test (it was only exercised through
// InvoiceInboxPage.vitest.jsx / InvoiceInboxReviewDrawer.vitest.jsx); no existing file is about it.
import { renderHook, act, waitFor } from '@testing-library/react';

const mockFetchReview = vi.fn();
vi.mock('../invoiceInboxApi.js', () => ({ fetchReview: (...args) => mockFetchReview(...args) }));

import { useInvoiceInboxConfirmPreview } from '../useInvoiceInboxConfirmPreview.js';

const apiFetch = vi.fn();
const row = (id, status = 'READY', extra = {}) => ({ id, status, ...extra });
const okReview = (extra = {}) => ({
  status: 'ok',
  review: { status: 'READY', document: { header: {} }, ...extra },
});

function deferred() {
  let resolve; let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => { mockFetchReview.mockReset(); });

describe('useInvoiceInboxConfirmPreview', () => {
  it('starts closed with no preview', () => {
    const { result } = renderHook(() => useInvoiceInboxConfirmPreview(apiFetch));
    expect(result.current.preview).toBeNull();
  });

  it('is loading while the reviews are read, then ready with the prepared rows', async () => {
    const d = deferred();
    mockFetchReview.mockReturnValue(d.promise);
    const rows = [row('A')];
    const { result } = renderHook(() => useInvoiceInboxConfirmPreview(apiFetch));
    let opening;
    act(() => { opening = result.current.open(rows); });
    expect(result.current.preview).toEqual({ rows, status: 'loading' });
    await act(async () => { d.resolve(okReview()); await opening; });
    expect(result.current.preview.status).toBe('ready');
    expect(result.current.preview.rows[0]).toMatchObject({ id: 'A', confirmationBlocked: false });
    expect(mockFetchReview).toHaveBeenCalledWith(apiFetch, 'A', expect.any(AbortSignal));
  });

  it('reads only confirmable rows and leaves the others untouched', async () => {
    mockFetchReview.mockResolvedValue(okReview());
    const processing = row('P', 'PROCESSING');
    const { result } = renderHook(() => useInvoiceInboxConfirmPreview(apiFetch));
    await act(async () => { await result.current.open([row('A'), processing]); });
    expect(mockFetchReview).toHaveBeenCalledTimes(1);
    expect(result.current.preview.rows[1]).toBe(processing);
  });

  it('copies status, errorCode and proposedPaymentTerms (reactivate) from the review header', async () => {
    const terms = { reactivate: true, paymentTermId: 'T1' };
    mockFetchReview.mockResolvedValue(okReview({
      status: 'PENDING_REVIEW', errorCode: undefined, document: { header: { proposedPaymentTerms: terms } },
    }));
    const { result } = renderHook(() => useInvoiceInboxConfirmPreview(apiFetch));
    await act(async () => { await result.current.open([row('A')]); });
    expect(result.current.preview.rows[0]).toMatchObject({
      status: 'PENDING_REVIEW', proposedPaymentTerms: terms, confirmationBlocked: false,
    });
  });

  it('totalMismatch comes from the live review, not from the (stale) list row flag', async () => {
    const lines = [{ quantity: 1, unitPrice: 100, taxRate: 21 }];
    mockFetchReview
      .mockResolvedValueOnce(okReview({ document: { header: { totalSource: 'printed', totalAmount: 121 }, lines } }))
      .mockResolvedValueOnce(okReview({ document: { header: { totalSource: 'printed', totalAmount: 150 }, lines } }));
    const { result } = renderHook(() => useInvoiceInboxConfirmPreview(apiFetch));
    await act(async () => { await result.current.open([row('A', 'READY', { totalMismatch: 'Y' }), row('B', 'READY', { totalMismatch: 'N' })]); });
    expect(result.current.preview.rows[0].totalMismatch).toBe(false);
    expect(result.current.preview.rows[1].totalMismatch).toBe(true);
  });

  it('blocks a row the live review finds not confirmable', async () => {
    mockFetchReview.mockResolvedValue(okReview({ status: 'CONFIRMED' }));
    const { result } = renderHook(() => useInvoiceInboxConfirmPreview(apiFetch));
    await act(async () => { await result.current.open([row('A')]); });
    expect(result.current.preview.rows[0]).toMatchObject({ status: 'CONFIRMED', confirmationBlocked: true });
  });

  it('a failed review read blocks only that row; the others stay confirmable', async () => {
    mockFetchReview.mockImplementation(async (_f, id) => {
      if (id === 'BAD') throw new Error('boom');
      return okReview();
    });
    const { result } = renderHook(() => useInvoiceInboxConfirmPreview(apiFetch));
    await act(async () => { await result.current.open([row('BAD'), row('GOOD')]); });
    const { status, rows } = result.current.preview;
    expect(status).toBe('ready');
    expect(rows[0].confirmationBlocked).toBe(true);
    expect(rows[1].confirmationBlocked).toBe(false);
  });

  it('a non-ok review answer blocks that row', async () => {
    mockFetchReview.mockResolvedValue({ status: 'failed', code: 'not_found' });
    const { result } = renderHook(() => useInvoiceInboxConfirmPreview(apiFetch));
    await act(async () => { await result.current.open([row('A')]); });
    expect(result.current.preview.rows[0].confirmationBlocked).toBe(true);
  });

  it('reads a large selection in chunks of 6 at a time', async () => {
    let inFlight = 0; let peak = 0;
    mockFetchReview.mockImplementation(async () => {
      inFlight += 1; peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return okReview();
    });
    const rows = Array.from({ length: 14 }, (_, i) => row(`R${i}`));
    const { result } = renderHook(() => useInvoiceInboxConfirmPreview(apiFetch));
    await act(async () => { await result.current.open(rows); });
    expect(mockFetchReview).toHaveBeenCalledTimes(14);
    expect(peak).toBe(6);
    expect(result.current.preview.rows).toHaveLength(14);
  });

  it('a cancelled read ends in the failed state with the original rows', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    mockFetchReview.mockRejectedValue(abort);
    const rows = [row('A')];
    const { result } = renderHook(() => useInvoiceInboxConfirmPreview(apiFetch));
    await act(async () => { await result.current.open(rows); });
    expect(result.current.preview).toEqual({ rows, status: 'failed' });
  });

  it('close clears the preview and ignores the pending result', async () => {
    const d = deferred();
    mockFetchReview.mockReturnValue(d.promise);
    const { result } = renderHook(() => useInvoiceInboxConfirmPreview(apiFetch));
    let opening;
    act(() => { opening = result.current.open([row('A')]); });
    act(() => { result.current.close(); });
    expect(result.current.preview).toBeNull();
    await act(async () => { d.resolve(okReview()); await opening; });
    expect(result.current.preview).toBeNull();
  });

  it('a newer open ignores the stale result of the previous selection', async () => {
    const first = deferred();
    const second = deferred();
    mockFetchReview.mockImplementation((_f, id) => (id === 'OLD' ? first.promise : second.promise));
    const { result } = renderHook(() => useInvoiceInboxConfirmPreview(apiFetch));
    let p1; let p2;
    act(() => { p1 = result.current.open([row('OLD')]); });
    act(() => { p2 = result.current.open([row('NEW')]); });
    await act(async () => { second.resolve(okReview()); await p2; });
    await act(async () => { first.resolve(okReview({ status: 'CONFIRMED' })); await p1; });
    await waitFor(() => expect(result.current.preview.rows[0].id).toBe('NEW'));
    expect(result.current.preview.rows[0].confirmationBlocked).toBe(false);
  });

  it('aborts the in-flight read on unmount', async () => {
    let signal;
    mockFetchReview.mockImplementation((_f, _id, s) => { signal = s; return new Promise(() => {}); });
    const { result, unmount } = renderHook(() => useInvoiceInboxConfirmPreview(apiFetch));
    act(() => { result.current.open([row('A')]); });
    await waitFor(() => expect(signal).toBeDefined());
    unmount();
    expect(signal.aborted).toBe(true);
  });
});
