// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxConfirm.js
import { renderHook, act, waitFor } from '@testing-library/react';

const mockConfirm = vi.fn();
vi.mock('../invoiceInboxApi.js', () => ({
  confirmInboxDocument: (...a) => mockConfirm(...a),
}));

import { confirmRow, runConfirmQueue, useInvoiceInboxConfirm } from '../useInvoiceInboxConfirm.js';

const apiFetch = () => {};
const row = (id, status = 'READY', extra = {}) => ({ id, fileName: `${id}.pdf`, status, ...extra });
const OK = (documentNo, extra = {}) => ({ status: 'confirmed', result: { invoice: { id: `inv-${documentNo}`, documentNo }, createdProducts: 0, ...extra } });
const fail = (code, httpStatus = 409, extra = {}) => ({ status: 'failed', code, httpStatus, ...extra });
const networkErr = () => Object.assign(new Error('Sin conexión'), { name: 'NetworkError', code: 'NETWORK' });

/** A promise the test resolves by hand, to prove the queue waits for it. */
function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => { mockConfirm.mockReset(); });

describe('confirmRow', () => {
  it('maps a confirmed answer to an entry', async () => {
    mockConfirm.mockResolvedValue(OK('FC1', { createdProducts: '2', createdVendor: true, alreadyConfirmed: false, totalMismatch: 'Y' }));
    expect(await confirmRow(apiFetch, row('a'))).toEqual({
      ok: true,
      entry: { id: 'a', documentNo: 'FC1', invoiceId: 'inv-FC1', createdProducts: 2, createdVendor: true, alreadyConfirmed: false, totalMismatch: true, matching: [] },
    });
    expect(mockConfirm).toHaveBeenCalledWith(apiFetch, 'a', null, { shareMs: 0 });
  });
  it('carries the normalized matching of the answer, also for an alreadyConfirmed replay', async () => {
    const matching = [{ lineNo: 10, product: { id: 'p', name: 'Widget' }, invoicedQty: 3, links: [{ kind: 'receipt', documentNo: 'R1', lineNo: 20, qty: 2.5 }], unlinkedQty: 0.5 }];
    mockConfirm.mockResolvedValue(OK('FC1', { alreadyConfirmed: true, matching }));
    const out = await confirmRow(apiFetch, row('a'));
    expect(out.entry.alreadyConfirmed).toBe(true);
    expect(out.entry.matching).toEqual([{
      lineNo: 10, productName: 'Widget', invoicedQty: 3,
      links: [{ kind: 'receipt', documentNo: 'R1', lineNo: 20, qty: 2.5 }], unlinkedQty: 0.5,
    }]);
  });
  it.each([[undefined], [null], ['garbage'], [{}]])('matching %j in the answer (older backend) becomes []', async (matching) => {
    mockConfirm.mockResolvedValue(OK('FC1', { matching }));
    expect((await confirmRow(apiFetch, row('a'))).entry.matching).toEqual([]);
  });
  it('an answer with no invoice still confirms with null numbers', async () => {
    mockConfirm.mockResolvedValue({ status: 'confirmed', result: {} });
    const out = await confirmRow(apiFetch, row('a'));
    expect(out.entry).toMatchObject({ documentNo: null, invoiceId: null, createdProducts: 0, totalMismatch: false });
  });
  it.each([
    ['org_not_allowed', 409, false],
    ['price_list_tax_included', 422, false],
    ['duplicate_invoice', 409, false],
    ['missing_exchange_rate', 422, false],
    ['vendor_address_missing', 422, false],
    ['vendor_exists', 409, false],
    ['product_exists', 409, false],
    ['not_valid', 422, false],
    ['confirm_failed', 500, false],
    ['feature_disabled', 403, true],
    ['QUOTA_EXCEEDED', 402, true],
  ])('code %s %s stops=%s', async (code, httpStatus, stops) => {
    mockConfirm.mockResolvedValue(fail(code, httpStatus, { detail: 'why' }));
    const out = await confirmRow(apiFetch, row('a'));
    expect(out).toMatchObject({ ok: false, stops, failure: { id: 'a', fileName: 'a.pdf', code, detail: 'why' } });
  });
  it.each([
    ['vendor_exists', 'invoiceInboxConfirmReasonVendorExists'],
    ['product_exists', 'invoiceInboxConfirmReasonProductExists'],
  ])('%s carries its own reason key into the batch failure (ETP-6843)', async (code, reasonKey) => {
    mockConfirm.mockResolvedValue(fail(code, 409));
    const out = await confirmRow(apiFetch, row('a'));
    expect(out).toMatchObject({ ok: false, stops: false, failure: { id: 'a', code, reasonKey } });
  });
  it('the identifier of a confirm_failed travels with the failure', async () => {
    mockConfirm.mockResolvedValue(fail('confirm_failed', 422, { detail: 'why', detailInfo: { code: 'refused', params: { message: 'why' } } }));
    expect(await confirmRow(apiFetch, row('a'))).toMatchObject({ failure: { detailInfo: { code: 'refused', params: { message: 'why' } } } });
  });
  it('a code-less 403 stops as access_denied; a 404 is not_found and does not stop', async () => {
    mockConfirm.mockResolvedValue({ status: 'failed', code: null, httpStatus: 403 });
    expect(await confirmRow(apiFetch, row('a'))).toMatchObject({ stops: true, failure: { code: 'access_denied', reasonKey: 'invoiceInboxConfirmReasonAccess' } });
    mockConfirm.mockResolvedValue({ status: 'failed', code: null, httpStatus: 404 });
    expect(await confirmRow(apiFetch, row('a'))).toMatchObject({ stops: false, failure: { code: 'not_found' } });
  });
  it('invalid_request and unknown codes use the generic reason', async () => {
    mockConfirm.mockResolvedValue(fail('invalid_request', 400));
    expect((await confirmRow(apiFetch, row('a'))).failure.reasonKey).toBe('invoiceInboxConfirmReasonGeneric');
  });
  it('a network error stops with its translated text; any other throw does not stop', async () => {
    mockConfirm.mockRejectedValue(networkErr());
    expect(await confirmRow(apiFetch, row('a'))).toMatchObject({ ok: false, stops: true, failure: { code: 'network', reasonText: 'Sin conexión' } });
    mockConfirm.mockRejectedValue(new Error('boom'));
    expect(await confirmRow(apiFetch, row('a'))).toMatchObject({ ok: false, stops: false, failure: { code: null, reasonKey: 'invoiceInboxConfirmReasonGeneric' } });
  });
});

describe('runConfirmQueue', () => {
  it('is strictly sequential: the second request is not sent before the first resolves', async () => {
    const first = deferred();
    mockConfirm.mockImplementationOnce(() => first.promise).mockResolvedValue(OK('FC2'));
    const run = runConfirmQueue(apiFetch, [row('a'), row('b')]);
    await Promise.resolve();
    await Promise.resolve();
    expect(mockConfirm).toHaveBeenCalledTimes(1);
    first.resolve(OK('FC1'));
    const result = await run;
    expect(mockConfirm.mock.calls.map((c) => c[1])).toEqual(['a', 'b']);
    expect(result.ok.map((e) => e.documentNo)).toEqual(['FC1', 'FC2']);
  });
  it('a per-document refusal does not stop the run: [ok, org_not_allowed, ok] gives 2 ok, 1 failed', async () => {
    mockConfirm.mockResolvedValueOnce(OK('FC1')).mockResolvedValueOnce(fail('org_not_allowed', 403)).mockResolvedValueOnce(OK('FC2'));
    const result = await runConfirmQueue(apiFetch, [row('a'), row('b'), row('c')]);
    expect(result).toMatchObject({ total: 3, stopped: null, notSent: [] });
    expect(result.ok.map((e) => e.id)).toEqual(['a', 'c']);
    expect(result.failed.map((f) => f.id)).toEqual(['b']);
  });
  it.each(['QUOTA_EXCEEDED', 'feature_disabled', 'access_denied'])('%s stops the run and leaves the rest as notSent', async (code) => {
    mockConfirm.mockResolvedValueOnce(OK('FC1')).mockResolvedValueOnce(fail(code, 403)).mockResolvedValue(OK('FC3'));
    const result = await runConfirmQueue(apiFetch, [row('a'), row('b'), row('c')]);
    expect(mockConfirm).toHaveBeenCalledTimes(2);
    expect(result.stopped).toMatchObject({ id: 'b', code });
    expect(result.notSent).toEqual(['c']);
    expect(result.ok.map((e) => e.id)).toEqual(['a']);
  });
  it.each(['price_list_tax_included', 'duplicate_invoice', 'missing_exchange_rate', 'vendor_address_missing', 'vendor_exists', 'product_exists', 'not_valid', 'confirm_failed'])('%s does NOT stop the run', async (code) => {
    mockConfirm.mockResolvedValueOnce(fail(code, 422)).mockResolvedValueOnce(OK('FC2'));
    const result = await runConfirmQueue(apiFetch, [row('a'), row('b')]);
    expect(result.stopped).toBeNull();
    expect(result.ok).toHaveLength(1);
    expect(result.notSent).toEqual([]);
  });
  it('a network error stops the run with its text', async () => {
    mockConfirm.mockRejectedValueOnce(networkErr());
    const result = await runConfirmQueue(apiFetch, [row('a'), row('b')]);
    expect(result.stopped).toMatchObject({ code: 'network', reasonText: 'Sin conexión' });
    expect(result.notSent).toEqual(['b']);
  });
  it('isActive false stops sending: the rest is notSent', async () => {
    mockConfirm.mockResolvedValue(OK('FC1'));
    let active = true;
    mockConfirm.mockImplementation(async () => { active = false; return OK('FC1'); });
    const result = await runConfirmQueue(apiFetch, [row('a'), row('b'), row('c')], { isActive: () => active });
    expect(mockConfirm).toHaveBeenCalledTimes(1);
    expect(result.notSent).toEqual(['b', 'c']);
  });
  it('reports progress before the first request and after each one', async () => {
    mockConfirm.mockResolvedValueOnce(OK('FC1')).mockResolvedValueOnce(fail('not_valid', 422));
    const seen = [];
    await runConfirmQueue(apiFetch, [row('a'), row('b')], { onProgress: (p) => seen.push(p) });
    expect(seen).toEqual([{ done: 0, total: 2 }, { done: 1, total: 2 }, { done: 2, total: 2 }]);
  });
  it('an empty queue sends nothing', async () => {
    const result = await runConfirmQueue(apiFetch, []);
    expect(mockConfirm).not.toHaveBeenCalled();
    expect(result).toMatchObject({ total: 0, ok: [], failed: [], notSent: [] });
  });
});

describe('useInvoiceInboxConfirm', () => {
  it('only sends confirmable rows, in order', async () => {
    mockConfirm.mockResolvedValue(OK('FC'));
    const { result } = renderHook(() => useInvoiceInboxConfirm(apiFetch));
    let run;
    await act(async () => {
      run = await result.current.confirm([
        row('a'), row('b', 'CONFIRMED'), row('c', 'ERROR', { errorCode: 'UNREADABLE' }), row('d', 'ERROR', { errorCode: 'CONFIRM_FAILED' }), row('e', 'PROCESSING'), row('f', 'PENDING_REVIEW'),
      ]);
    });
    expect(mockConfirm.mock.calls.map((c) => c[1])).toEqual(['a', 'd', 'f']);
    expect(run.total).toBe(3);
  });
  it('exposes running and progress while in flight and clears them after', async () => {
    const gate = deferred();
    mockConfirm.mockImplementationOnce(() => gate.promise).mockResolvedValue(OK('FC2'));
    const { result } = renderHook(() => useInvoiceInboxConfirm(apiFetch));
    expect(result.current.running).toBe(false);
    let run;
    act(() => { run = result.current.confirm([row('a'), row('b')]); });
    await waitFor(() => expect(result.current.running).toBe(true));
    expect(result.current.progress).toEqual({ done: 0, total: 2 });
    await act(async () => { gate.resolve(OK('FC1')); await run; });
    expect(result.current.running).toBe(false);
    expect(result.current.progress).toBeNull();
  });
  it('a second confirm while one runs returns null and sends nothing more', async () => {
    const gate = deferred();
    mockConfirm.mockImplementationOnce(() => gate.promise);
    const { result } = renderHook(() => useInvoiceInboxConfirm(apiFetch));
    let first;
    act(() => { first = result.current.confirm([row('a')]); });
    let second;
    await act(async () => { second = await result.current.confirm([row('a')]); });
    expect(second).toBeNull();
    await act(async () => { gate.resolve(OK('FC1')); await first; });
    expect(mockConfirm).toHaveBeenCalledTimes(1);
  });
  it('can run again after one finished', async () => {
    mockConfirm.mockResolvedValue(OK('FC'));
    const { result } = renderHook(() => useInvoiceInboxConfirm(apiFetch));
    await act(async () => { await result.current.confirm([row('a')]); });
    let again;
    await act(async () => { again = await result.current.confirm([row('b')]); });
    expect(again).not.toBeNull();
    expect(mockConfirm).toHaveBeenCalledTimes(2);
  });
  it('after unmount it stops sending and still resolves, without touching state', async () => {
    const gate = deferred();
    mockConfirm.mockImplementationOnce(() => gate.promise).mockResolvedValue(OK('FC2'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useInvoiceInboxConfirm(apiFetch));
    let run;
    act(() => { run = result.current.confirm([row('a'), row('b'), row('c')]); });
    unmount();
    gate.resolve(OK('FC1'));
    const out = await run;
    expect(mockConfirm).toHaveBeenCalledTimes(1);
    expect(out.ok).toHaveLength(1);
    expect(out.notSent).toEqual(['b', 'c']);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe('useInvoiceInboxConfirm timing (ETP-6615, D1b)', () => {
  const run = async (rows, options) => {
    const { result } = renderHook(() => useInvoiceInboxConfirm(apiFetch));
    await act(async () => { await result.current.confirm(rows, options); });
  };

  it('sends each document round(dialogMs / N) as shareMs', async () => {
    mockConfirm.mockResolvedValue(OK('FC'));
    await run([row('a'), row('b'), row('c')], { dialogMs: 10_000 });
    expect(mockConfirm.mock.calls.map((c) => c[3])).toEqual([{ shareMs: 3333 }, { shareMs: 3333 }, { shareMs: 3333 }]);
  });

  it('N is the count after the confirmable filter', async () => {
    mockConfirm.mockResolvedValue(OK('FC'));
    await run([row('a'), row('b', 'CONFIRMED'), row('c', 'PROCESSING'), row('d')], { dialogMs: 8_000 });
    expect(mockConfirm.mock.calls.map((c) => [c[1], c[3].shareMs])).toEqual([['a', 4_000], ['d', 4_000]]);
  });

  it('sends shareMs 0 (no timing) without dialogMs', async () => {
    mockConfirm.mockResolvedValue(OK('FC'));
    await run([row('a')]);
    expect(mockConfirm.mock.calls[0][3]).toEqual({ shareMs: 0 });
  });

  it('one call sends { shareMs } in the request AND carries matching in the resulting entry', async () => {
    const matching = [{ lineNo: 10, product: { id: 'p', name: 'Widget' }, invoicedQty: 3, links: [{ kind: 'receipt', documentNo: 'R1', lineNo: 20, qty: 3 }], unlinkedQty: 0 }];
    mockConfirm.mockResolvedValueOnce(OK('FC1', { matching })).mockResolvedValueOnce(OK('FC2'));
    const { result } = renderHook(() => useInvoiceInboxConfirm(apiFetch));
    let out;
    await act(async () => { out = await result.current.confirm([row('a'), row('b')], { dialogMs: 6_000 }); });
    expect(mockConfirm.mock.calls.map((c) => c[3])).toEqual([{ shareMs: 3000 }, { shareMs: 3000 }]);
    expect(out.ok[0].matching).toEqual([{
      lineNo: 10, productName: 'Widget', invoicedQty: 3,
      links: [{ kind: 'receipt', documentNo: 'R1', lineNo: 20, qty: 3 }], unlinkedQty: 0,
    }]);
    expect(out.ok[1].matching).toEqual([]);
  });

  it('sends nothing and no timing when there is no confirmable row', async () => {
    await run([row('a', 'CONFIRMED')], { dialogMs: 5_000 });
    expect(mockConfirm).not.toHaveBeenCalled();
  });
});

describe('useInvoiceInboxConfirm timing when one document of the batch fails (ETP-6615, edge case 12)', () => {
  it('every request, also the ones after the failed one, carries the same round(dialogMs / N); nothing is redistributed', async () => {
    mockConfirm
      .mockResolvedValueOnce(OK('FC1'))
      .mockResolvedValueOnce(fail('duplicate_invoice', 409))
      .mockResolvedValueOnce(OK('FC3'))
      .mockResolvedValueOnce(OK('FC4'))
      .mockResolvedValueOnce(OK('FC5'));
    const { result } = renderHook(() => useInvoiceInboxConfirm(apiFetch));
    let run;
    await act(async () => {
      run = await result.current.confirm([row('a'), row('b'), row('c'), row('d'), row('e')], { dialogMs: 10_000 });
    });
    expect(run.failed.map((f) => f.id)).toEqual(['b']);
    expect(run.ok).toHaveLength(4);
    expect(mockConfirm.mock.calls.map((c) => [c[1], c[3]])).toEqual([
      ['a', { shareMs: 2000 }], ['b', { shareMs: 2000 }], ['c', { shareMs: 2000 }], ['d', { shareMs: 2000 }], ['e', { shareMs: 2000 }],
    ]);
  });

  it('N is counted after the confirmable filter, so a skipped row does not take a share', async () => {
    mockConfirm.mockResolvedValueOnce(OK('FC1')).mockResolvedValueOnce(fail('duplicate_invoice', 409)).mockResolvedValueOnce(OK('FC3'));
    const { result } = renderHook(() => useInvoiceInboxConfirm(apiFetch));
    await act(async () => {
      await result.current.confirm([row('a'), row('x', 'CONFIRMED'), row('b'), row('c')], { dialogMs: 9_000 });
    });
    expect(mockConfirm.mock.calls.map((c) => [c[1], c[3].shareMs])).toEqual([['a', 3000], ['b', 3000], ['c', 3000]]);
  });

  it('the failed document retried later (the panel path: no dialog time) sends no batch timing', async () => {
    mockConfirm.mockResolvedValueOnce(OK('FC1')).mockResolvedValueOnce(fail('confirm_failed', 422));
    const { result } = renderHook(() => useInvoiceInboxConfirm(apiFetch));
    await act(async () => { await result.current.confirm([row('a'), row('b')], { dialogMs: 6_000 }); });
    expect(mockConfirm.mock.calls[1][3]).toEqual({ shareMs: 3000 });
    mockConfirm.mockResolvedValueOnce(OK('FC2'));
    await act(async () => { await result.current.confirm([row('b', 'ERROR', { errorCode: 'CONFIRM_FAILED' })]); });
    expect(mockConfirm.mock.calls[2][1]).toBe('b');
    expect(mockConfirm.mock.calls[2][3]).toEqual({ shareMs: 0 });
  });
});
