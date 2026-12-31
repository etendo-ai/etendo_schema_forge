// @covers tools/app-shell/src/components/reports/dynamic/useReportQuery.js
import { act, renderHook } from '@testing-library/react';
import { NetworkError } from '@etendo-ai/app-shell-core/auth';

const apiFetchMock = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => apiFetchMock }));

import { useReportQuery, isQueryReady, QUERY_DEBOUNCE_MS } from '../useReportQuery.js';

const READY = { orgId: 'O1', acctSchemaId: 'S1', dateFrom: '2026-01-01', dateTo: '2026-12-31' };
const json = (body, { ok = true, status = 200 } = {}) => ({ ok, status, json: () => Promise.resolve(body) });

/** A request that settles when the test says so, and rejects like fetch when its signal aborts. */
function deferredRequest() {
  let resolve;
  apiFetchMock.mockImplementationOnce((url, init) => new Promise((res, rej) => {
    resolve = res;
    init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  }));
  return (value) => act(async () => { resolve(value); });
}

const flushDebounce = () => act(async () => { vi.advanceTimersByTime(QUERY_DEBOUNCE_MS); });
// `o`: options that change between renders, on top of the fixed `opts`.
const render = (params, opts) => renderHook(({ p, o }) => useReportQuery('profit-loss', p, { locale: 'es_ES', ...opts, ...o }), { initialProps: { p: params } });

beforeEach(() => {
  vi.useFakeTimers();
  apiFetchMock.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('isQueryReady', () => {
  it('needs org, schema and both dates', () => {
    expect(isQueryReady(READY)).toBe(true);
    for (const name of Object.keys(READY)) {
      expect(isQueryReady({ ...READY, [name]: '' })).toBe(false);
      expect(isQueryReady({ ...READY, [name]: undefined })).toBe(false);
    }
    expect(isQueryReady(null)).toBe(false);
  });
});

describe('useReportQuery', () => {
  it('sends nothing until the required params have resolved', async () => {
    const { rerender } = render({ ...READY, acctSchemaId: '' });
    await flushDebounce();
    expect(apiFetchMock).not.toHaveBeenCalled();

    apiFetchMock.mockResolvedValue(json({ kind: 'tree', rows: [] }));
    rerender({ p: READY });
    await flushDebounce();
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
  });

  it('POSTs the params and locale to the report query route, after the debounce', async () => {
    apiFetchMock.mockResolvedValue(json({ kind: 'tree', rows: [{ node_id: 'A' }] }));
    const { result } = render(READY);
    expect(result.current.loading).toBe(true);
    await act(async () => { vi.advanceTimersByTime(QUERY_DEBOUNCE_MS - 1); });
    expect(apiFetchMock).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(1); });

    const [url, init] = apiFetchMock.mock.calls[0];
    expect(url).toBe('/api/reports/profit-loss/query');
    expect(init).toMatchObject({ method: 'POST', baseUrl: '' });
    expect(JSON.parse(init.body)).toEqual({ params: READY, locale: 'es_ES' });
    expect(result.current).toMatchObject({ data: { rows: [{ node_id: 'A' }] }, loading: false, error: null });
  });

  it('debounceMs: 0 (a drill-down click) sends on the next tick, not after the filter wait', async () => {
    apiFetchMock.mockResolvedValue(json({ kind: 'rows', rows: [] }));
    render(READY, { debounceMs: 0 });
    await act(async () => { vi.advanceTimersByTime(0); });
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
  });

  it('a burst of changes sends one request, with the last params', async () => {
    apiFetchMock.mockResolvedValue(json({ rows: [] }));
    const { rerender } = render(READY);
    rerender({ p: { ...READY, bPartnerId: 'B1' } });
    rerender({ p: { ...READY, bPartnerId: 'B2' } });
    await flushDebounce();
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(apiFetchMock.mock.calls[0][1].body).params.bPartnerId).toBe('B2');
  });

  it('a new object with the same values sends no new request', async () => {
    apiFetchMock.mockResolvedValue(json({ rows: [] }));
    const { rerender } = render(READY);
    await flushDebounce();
    rerender({ p: { ...READY } });
    await flushDebounce();
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
  });

  it('an older answer never overwrites a newer one, and its abort is not an error', async () => {
    const settleOld = deferredRequest();
    const { result, rerender } = render(READY);
    await flushDebounce();

    apiFetchMock.mockResolvedValueOnce(json({ rows: [{ node_id: 'NEW' }] }));
    rerender({ p: { ...READY, productId: 'P1' } });
    await flushDebounce();
    await settleOld(json({ rows: [{ node_id: 'OLD' }] }));

    expect(apiFetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(result.current).toMatchObject({ data: { rows: [{ node_id: 'NEW' }] }, error: null, errorCode: null });
  });

  it('keeps the last good result while the next one loads', async () => {
    apiFetchMock.mockResolvedValueOnce(json({ rows: [{ node_id: 'FIRST' }] }));
    const { result, rerender } = render(READY);
    await flushDebounce();

    deferredRequest();
    rerender({ p: { ...READY, productId: 'P1' } });
    await flushDebounce();
    expect(result.current).toMatchObject({ loading: true, data: { rows: [{ node_id: 'FIRST' }] } });
  });

  it('an HTTP error keeps the data and reports the server code as the class', async () => {
    apiFetchMock.mockResolvedValueOnce(json({ rows: [{ node_id: 'FIRST' }] }));
    const { result, rerender } = render(READY);
    await flushDebounce();

    apiFetchMock.mockResolvedValueOnce(json({ error: 'ORG_ACCESS_DENIED', code: 'ORG_ACCESS_DENIED' }, { ok: false, status: 403 }));
    rerender({ p: { ...READY, orgId: 'O2' } });
    await flushDebounce();
    expect(result.current).toMatchObject({
      loading: false, errorCode: 'org_access_denied', error: 'ORG_ACCESS_DENIED', data: { rows: [{ node_id: 'FIRST' }] },
    });
  });

  it('a statement timeout is classed report_timeout (ETP-6146)', async () => {
    apiFetchMock.mockResolvedValueOnce(json({ error: 'REPORT_TIMEOUT', code: 'REPORT_TIMEOUT' }, { ok: false, status: 504 }));
    const { result } = render(READY);
    await flushDebounce();
    expect(result.current).toMatchObject({ loading: false, errorCode: 'report_timeout' });
  });

  it('an error body without a code is classed by status', async () => {
    apiFetchMock.mockResolvedValueOnce({ ok: false, status: 502, json: () => Promise.reject(new Error('not json')) });
    const { result } = render(READY);
    await flushDebounce();
    expect(result.current).toMatchObject({ errorCode: 'http_502', error: 'HTTP 502' });
  });

  it('a network failure shows its own (translated) message, class network', async () => {
    const err = new NetworkError({ reason: 'offline' });
    apiFetchMock.mockRejectedValueOnce(err);
    const { result } = render(READY);
    await flushDebounce();
    expect(result.current).toMatchObject({ loading: false, errorCode: 'network', error: err.message });
  });

  it('becoming not ready (or disabled) cancels the pending request and stops loading', async () => {
    deferredRequest();
    const { result, rerender } = render(READY);
    await flushDebounce();
    rerender({ p: { ...READY, dateTo: '' } });
    expect(apiFetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(result.current.loading).toBe(false);
  });

  it('enabled: false sends nothing', async () => {
    renderHook(() => useReportQuery('profit-loss', READY, { enabled: false }));
    await flushDebounce();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });
});

const rowsOf = (n) => Array.from({ length: n }, (_, i) => i);
const bodyOf = (call) => JSON.parse(call[1].body).params;

describe('useReportQuery - kept answers (cache) and refresh', () => {
  const at = (i) => ({ ...READY, productId: `P${i}` });
  /** Each request answers one row naming its params, so the answer shown can be told apart. */
  const answerByProduct = () => apiFetchMock.mockImplementation((url, init) => Promise.resolve(json({ rows: [JSON.parse(init.body).params.productId ?? 'all'] })));
  const start = async (params, opts) => {
    const hook = render(params, { cache: true, ...opts });
    await flushDebounce();
    const go = async (p) => {
      hook.rerender({ p });
      await flushDebounce();
    };
    return { ...hook, go };
  };

  it('going back to params already answered sends nothing and moves settled', async () => {
    answerByProduct();
    const { result, rerender, go } = await start(at(1));
    const firstAsOf = result.current.asOf;
    await go(at(2));
    const { settled } = result.current;

    rerender({ p: at(1) }); // no timer advanced: a hit answers in the effect
    expect(result.current).toMatchObject({ data: { rows: ['P1'] }, asOf: firstAsOf, loading: false, settled: settled + 1 });
    await flushDebounce();
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
  });

  it('asOf is null before the first answer and the answer time after it', async () => {
    answerByProduct();
    vi.setSystemTime(1000000);
    const { result } = render(READY, { cache: true });
    expect(result.current.asOf).toBeNull();
    await flushDebounce();
    expect(result.current.asOf).toBe(1000000 + QUERY_DEBOUNCE_MS);
  });

  it('a cache hit aborts the request in flight, whose late answer is ignored', async () => {
    answerByProduct();
    const { result, go } = await start(at(1));
    const settle = deferredRequest();
    await go(at(2));
    await go(at(1));
    await settle(json({ rows: ['LATE'] }));
    expect(apiFetchMock.mock.calls[1][1].signal.aborted).toBe(true);
    expect(result.current).toMatchObject({ data: { rows: ['P1'] }, loading: false, error: null });
  });

  it('refresh sends the same params again, updates asOf and drops every kept answer', async () => {
    answerByProduct();
    const { result, go } = await start(at(1));
    await go(at(2));
    const before = result.current.asOf;
    await act(async () => { result.current.refresh(); });
    await flushDebounce();
    expect(apiFetchMock).toHaveBeenCalledTimes(3);
    expect(bodyOf(apiFetchMock.mock.calls[2])).toEqual(at(2));
    expect(result.current.asOf).toBeGreaterThan(before);
    expect(result.current.refreshes).toBe(1);
    await go(at(1));
    expect(apiFetchMock).toHaveBeenCalledTimes(4);
  });

  it('refresh asks again after a failed request', async () => {
    apiFetchMock.mockResolvedValueOnce(json({ error: 'boom' }, { ok: false, status: 500 }));
    const { result } = await start(READY);
    expect(result.current.errorCode).toBe('http_500');
    answerByProduct();
    await act(async () => { result.current.refresh(); });
    await flushDebounce();
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
    expect(result.current).toMatchObject({ data: { rows: ['all'] }, error: null, errorCode: null });
  });

  it('a failed answer is not kept', async () => {
    answerByProduct();
    const { go } = await start(at(1));
    apiFetchMock.mockResolvedValueOnce(json({ error: 'boom' }, { ok: false, status: 500 }));
    await go(at(2));
    await go(at(1));
    await go(at(2));
    expect(apiFetchMock).toHaveBeenCalledTimes(3);
  });

  it('keeps 10 answers and drops the least recently used one', async () => {
    answerByProduct();
    const { go } = await start(at(0));
    for (let i = 1; i < 10; i += 1) await go(at(i));
    await go(at(0)); // used again: now 1 is the oldest
    await go(at(10));
    expect(apiFetchMock).toHaveBeenCalledTimes(11);
    await go(at(0));
    await go(at(2));
    expect(apiFetchMock).toHaveBeenCalledTimes(11);
    await go(at(1));
    expect(apiFetchMock).toHaveBeenCalledTimes(12);
  });

  it('keeps at most 40,000 rows, counting every top-level array', async () => {
    apiFetchMock.mockResolvedValueOnce(json({ rows: rowsOf(30000) }))
      .mockResolvedValueOnce(json({ rows: rowsOf(5000), openingRows: rowsOf(5000) }))
      .mockResolvedValue(json({ rows: rowsOf(1) }));
    const { go } = await start(at(1));
    await go(at(2)); // exactly 40,000
    await go(at(1));
    await go(at(2));
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
    await go(at(3)); // 40,001: the least recently used (1) leaves
    await go(at(2));
    expect(apiFetchMock).toHaveBeenCalledTimes(3);
    await go(at(1));
    expect(apiFetchMock).toHaveBeenCalledTimes(4);
  });

  it('the last answer used stays even when it alone is over 40,000 rows', async () => {
    apiFetchMock.mockResolvedValue(json({ data: rowsOf(50000) }));
    const { go } = await start(at(1));
    await go({ ...at(1), dateTo: '' });
    await go(at(1));
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
  });

  it('without cache every change sends a request', async () => {
    answerByProduct();
    const { go } = await start(at(1), { cache: false });
    await go(at(2));
    await go(at(1));
    expect(apiFetchMock).toHaveBeenCalledTimes(3);
  });

  describe('fold', () => {
    const sentBody = (i) => JSON.parse(apiFetchMock.mock.calls[i][1].body);
    const switchFold = async (hook, fold) => {
      hook.rerender({ p: READY, o: { fold } });
      await flushDebounce();
    };

    it('sends fold: true in the body only when asked', async () => {
      answerByProduct();
      const { go } = await start(at(1));
      expect(sentBody(0)).not.toHaveProperty('fold');
      render(READY, { fold: true });
      await flushDebounce();
      expect(sentBody(1)).toEqual({ params: READY, locale: 'es_ES', fold: true });
      await go(at(2));
      expect(sentBody(2)).not.toHaveProperty('fold');
    });

    it('a rows answer to a fold request is complete: unfolding sends nothing', async () => {
      apiFetchMock.mockResolvedValue(json({ kind: 'rows', rows: ['all'] }));
      const hook = await start(READY, { fold: true });
      expect(sentBody(0).fold).toBe(true);
      await switchFold(hook, false);
      expect(apiFetchMock).toHaveBeenCalledTimes(1);
      expect(hook.result.current.data.rows).toEqual(['all']);
    });

    it('an entries answer is not complete: unfolding asks once, and folding again shows the full answer', async () => {
      apiFetchMock.mockResolvedValueOnce(json({ kind: 'entries', entries: [{ key: 'G1|2026-02-10' }] }))
        .mockResolvedValue(json({ kind: 'rows', rows: ['full'] }));
      const hook = await start(READY, { fold: true });
      await switchFold(hook, false);
      expect(apiFetchMock).toHaveBeenCalledTimes(2);
      expect(sentBody(1)).not.toHaveProperty('fold');
      await switchFold(hook, true);
      expect(apiFetchMock).toHaveBeenCalledTimes(2);
      expect(hook.result.current.data).toEqual({ kind: 'rows', rows: ['full'] });
    });
  });

  describe('narrow', () => {
    /** Cuts a base that has no `only` down to the rows equal to it. */
    const narrow = (data, base, next) => (!base.only && next.only ? { rows: [`${data.rows[0]}:${next.only}`] } : null);

    it('cuts down the most recently used base that fits, sending nothing and keeping its asOf', async () => {
      answerByProduct();
      const { result, go } = await start(at(1), { narrow });
      const asOf1 = result.current.asOf;
      await go(at(2));
      await go(at(1)); // 1 is now the most recently used
      const { settled } = result.current;
      await go({ ...at(9), only: 'x' });
      expect(result.current).toMatchObject({ data: { rows: ['P1:x'] }, asOf: asOf1, loading: false, settled: settled + 1 });
      expect(apiFetchMock).toHaveBeenCalledTimes(2);
    });

    it('does not keep the cut answer: removing the filter goes back to the base with no request', async () => {
      answerByProduct();
      const spy = vi.fn(narrow);
      const { result, go } = await start(at(1), { narrow: spy });
      await go({ ...at(1), only: 'x' });
      await go(at(1));
      expect(result.current.data).toEqual({ rows: ['P1'] });
      await go({ ...at(1), only: 'x' });
      expect(spy).toHaveBeenCalledTimes(2); // cut again from the base
      expect(apiFetchMock).toHaveBeenCalledTimes(1);
    });

    it('asks the server when no base fits', async () => {
      answerByProduct();
      const { go } = await start(at(1), { narrow: () => null });
      await go({ ...at(1), only: 'x' });
      expect(apiFetchMock).toHaveBeenCalledTimes(2);
    });

    it('never cuts an answer of another locale', async () => {
      answerByProduct();
      const hook = renderHook(({ p, locale }) => useReportQuery('profit-loss', p, { locale, cache: true, narrow }), { initialProps: { p: at(1), locale: 'es_ES' } });
      await flushDebounce();
      hook.rerender({ p: { ...at(1), only: 'x' }, locale: 'en_US' });
      await flushDebounce();
      expect(apiFetchMock).toHaveBeenCalledTimes(2);
    });
  });
});
