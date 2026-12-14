// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxReprocess.js
// New file justification: the reprocess hook and its pure helpers are new in ETP-6361 and had no suite.
import { renderHook, act } from '@testing-library/react';

const mockReprocess = vi.fn();
vi.mock('../invoiceInboxApi.js', () => ({
  REPROCESS_MAX: 20,
  reprocessInboxDocuments: (...a) => mockReprocess(...a),
}));
const networkError = Object.assign(new Error('Sin conexión'), { name: 'NetworkError' });
vi.mock('@etendo-ai/app-shell-core/auth', () => ({ isNetworkError: (err) => err?.name === 'NetworkError' }));

import { reprocessableRows, overReprocessLimit, runReprocess, useInvoiceInboxReprocess } from '../useInvoiceInboxReprocess.js';

const row = (id, status = 'READY', over = {}) => ({ id, status, fileName: `${id}.pdf`, ...over });
const many = (n, status = 'READY') => Array.from({ length: n }, (_, i) => row(`d${i}`, status));
const apiFetch = vi.fn();

beforeEach(() => vi.clearAllMocks());

describe('reprocessableRows / overReprocessLimit', () => {
  it('keeps PENDING_REVIEW, READY and ERROR (any code) rows only', () => {
    const rows = [row('a', 'PENDING_REVIEW'), row('b', 'READY'), row('c', 'ERROR', { errorCode: 'UNREADABLE' }),
      row('d', 'PROCESSING'), row('e', 'CONFIRMED'), row('f', 'DISCARDED')];
    expect(reprocessableRows(rows).map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('tolerates null and undefined', () => {
    expect(reprocessableRows(null)).toEqual([]);
    expect(reprocessableRows(undefined)).toEqual([]);
  });

  it('is over the limit from 21 reprocessable rows, ignoring the ones that cannot be reprocessed', () => {
    expect(overReprocessLimit(many(20))).toBe(false);
    expect(overReprocessLimit(many(21))).toBe(true);
    expect(overReprocessLimit([...many(20), ...many(5, 'CONFIRMED')])).toBe(false);
  });
});

describe('runReprocess', () => {
  it('sends ONE request with the ids of the reprocessable rows and folds the queued ones', async () => {
    mockReprocess.mockResolvedValue({ status: 'done', queued: 2, skipped: 0, results: [{ id: 'a', outcome: 'queued' }, { id: 'b', outcome: 'queued' }] });
    const out = await runReprocess(apiFetch, [row('a'), row('b'), row('c', 'CONFIRMED')]);
    expect(mockReprocess).toHaveBeenCalledTimes(1);
    expect(mockReprocess).toHaveBeenCalledWith(apiFetch, ['a', 'b']);
    expect(out).toEqual({ total: 2, queued: ['a', 'b'], skipped: [], failed: null });
  });

  it('folds skipped documents with their file name, reason and status', async () => {
    mockReprocess.mockResolvedValue({
      status: 'done', queued: 1, skipped: 1,
      results: [{ id: 'a', outcome: 'queued' }, { id: 'b', outcome: 'skipped', reason: 'processing', status: 'PROCESSING' }],
    });
    const out = await runReprocess(apiFetch, [row('a'), row('b')]);
    expect(out.queued).toEqual(['a']);
    expect(out.skipped).toEqual([{ id: 'b', fileName: 'b.pdf', reason: 'processing', status: 'PROCESSING' }]);
  });

  it('a document the answer does not mention counts as skipped with no reason', async () => {
    mockReprocess.mockResolvedValue({ status: 'done', queued: 1, skipped: 0, results: [{ id: 'a', outcome: 'queued' }] });
    const out = await runReprocess(apiFetch, [row('a'), row('b')]);
    expect(out.skipped).toEqual([{ id: 'b', fileName: 'b.pdf', reason: null, status: null }]);
  });

  it('over 20 documents it refuses locally with too_many_documents and sends nothing', async () => {
    const out = await runReprocess(apiFetch, many(21));
    expect(out.failed).toEqual({ code: 'too_many_documents' });
    expect(mockReprocess).not.toHaveBeenCalled();
  });

  it('a refused request carries the server code', async () => {
    mockReprocess.mockResolvedValue({ status: 'failed', code: 'feature_disabled', httpStatus: 403 });
    const out = await runReprocess(apiFetch, [row('a')]);
    expect(out.failed).toEqual({ code: 'feature_disabled' });
    expect(out.queued).toEqual([]);
  });

  it('a network error is a failure with its already translated text', async () => {
    mockReprocess.mockRejectedValue(networkError);
    const out = await runReprocess(apiFetch, [row('a')]);
    expect(out.failed).toEqual({ code: 'network', reasonText: 'Sin conexión' });
  });

  it('any other error is a failure with a null code', async () => {
    mockReprocess.mockRejectedValue(new Error('boom'));
    expect((await runReprocess(apiFetch, [row('a')])).failed).toEqual({ code: null });
  });
});

describe('useInvoiceInboxReprocess', () => {
  it('resolves to the batch result and toggles running around the request', async () => {
    let release;
    mockReprocess.mockReturnValue(new Promise((resolve) => { release = () => resolve({ status: 'done', queued: 1, skipped: 0, results: [{ id: 'a', outcome: 'queued' }] }); }));
    const { result } = renderHook(() => useInvoiceInboxReprocess(apiFetch));
    expect(result.current.running).toBe(false);
    let pending;
    act(() => { pending = result.current.reprocess([row('a')]); });
    expect(result.current.running).toBe(true);
    await act(async () => { release(); });
    expect((await pending).queued).toEqual(['a']);
    expect(result.current.running).toBe(false);
  });

  it('a second batch while one runs resolves to null and sends nothing more', async () => {
    let release;
    mockReprocess.mockReturnValue(new Promise((resolve) => { release = () => resolve({ status: 'done', queued: 1, skipped: 0, results: [] }); }));
    const { result } = renderHook(() => useInvoiceInboxReprocess(apiFetch));
    let first;
    let second;
    act(() => {
      first = result.current.reprocess([row('a')]);
      second = result.current.reprocess([row('a')]);
    });
    expect(await second).toBeNull();
    await act(async () => { release(); });
    await first;
    expect(mockReprocess).toHaveBeenCalledTimes(1);
  });

  it('resolves to null with nothing reprocessable, without a request', async () => {
    const { result } = renderHook(() => useInvoiceInboxReprocess(apiFetch));
    let out;
    await act(async () => { out = await result.current.reprocess([row('c', 'CONFIRMED')]); });
    expect(out).toBeNull();
    expect(mockReprocess).not.toHaveBeenCalled();
  });

  it('can run again once the batch ended', async () => {
    mockReprocess.mockResolvedValue({ status: 'done', queued: 1, skipped: 0, results: [{ id: 'a', outcome: 'queued' }] });
    const { result } = renderHook(() => useInvoiceInboxReprocess(apiFetch));
    await act(async () => { await result.current.reprocess([row('a')]); });
    await act(async () => { await result.current.reprocess([row('a')]); });
    expect(mockReprocess).toHaveBeenCalledTimes(2);
  });

  it('does not update state after unmount', async () => {
    let release;
    mockReprocess.mockReturnValue(new Promise((resolve) => { release = () => resolve({ status: 'done', queued: 0, skipped: 0, results: [] }); }));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useInvoiceInboxReprocess(apiFetch));
    let pending;
    act(() => { pending = result.current.reprocess([row('a')]); });
    unmount();
    release();
    await pending;
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
