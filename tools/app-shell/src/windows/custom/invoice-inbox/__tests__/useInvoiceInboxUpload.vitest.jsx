// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxUpload.js
import { renderHook, act, waitFor } from '@testing-library/react';
import { isNetworkError } from '@etendo-ai/app-shell-core/auth';

const mockUpload = vi.fn();
vi.mock('../invoiceInboxApi.js', () => ({ uploadInboxFile: (...args) => mockUpload(...args) }));

import { useInvoiceInboxUpload, UPLOAD_CONCURRENCY } from '../useInvoiceInboxUpload.js';

const apiFetch = vi.fn();
const files = (n) => Array.from({ length: n }, (_, i) => ({ name: `f${i}.pdf` }));

function deferred() {
  let resolve; let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function networkError(message) {
  const err = Object.assign(new Error(message), { name: 'NetworkError', code: 'NETWORK', reason: 'offline' });
  return err;
}

const statuses = (result) => result.current.items.map((i) => i.status);

beforeEach(() => { mockUpload.mockReset(); localStorage.clear(); });

describe('useInvoiceInboxUpload', () => {
  it('sends one request per file and counts the files the server answered for as X of N', async () => {
    mockUpload.mockResolvedValue({ status: 'accepted', id: 'D' });
    const onAccepted = vi.fn();
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch, { onAccepted }));
    act(() => result.current.enqueue(files(3)));
    await waitFor(() => expect(result.current.finished).toBe(true));
    expect(mockUpload).toHaveBeenCalledTimes(3);
    expect(mockUpload.mock.calls.map(([, f]) => f.name)).toEqual(['f0.pdf', 'f1.pdf', 'f2.pdf']);
    expect(result.current.done).toBe(3);
    expect(result.current.total).toBe(3);
    expect(onAccepted).toHaveBeenCalledTimes(3);
  });

  it('runs at most 2 requests at the same time', async () => {
    const gates = [deferred(), deferred(), deferred(), deferred()];
    let inFlight = 0; let peak = 0;
    mockUpload.mockImplementation(async (_api, file) => {
      inFlight += 1; peak = Math.max(peak, inFlight);
      const out = await gates[Number(file.name[1])].promise;
      inFlight -= 1;
      return out;
    });
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    act(() => result.current.enqueue(files(4)));
    expect(UPLOAD_CONCURRENCY).toBe(2);
    expect(mockUpload).toHaveBeenCalledTimes(2);
    expect(statuses(result)).toEqual(['uploading', 'uploading', 'queued', 'queued']);
    expect(result.current.done).toBe(0);
    await act(async () => { gates[0].resolve({ status: 'accepted', id: '0' }); });
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(3));
    expect(result.current.done).toBe(1);
    await act(async () => { gates.slice(1).forEach((g, i) => g.resolve({ status: 'accepted', id: String(i) })); });
    await waitFor(() => expect(result.current.finished).toBe(true));
    expect(peak).toBe(2);
  });

  it('is closable (finished) only when every item is delivered or refused', async () => {
    const gate = deferred();
    mockUpload.mockReturnValue(gate.promise);
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    expect(result.current.finished).toBe(false);
    act(() => result.current.enqueue(files(1)));
    expect(result.current.finished).toBe(false);
    await act(async () => { gate.resolve({ status: 'accepted', id: 'x' }); });
    await waitFor(() => expect(result.current.finished).toBe(true));
    act(() => result.current.clear());
    expect(result.current.items).toEqual([]);
    expect(result.current.finished).toBe(false);
  });

  it('marks a per-file refusal with its reason key and keeps the queue going', async () => {
    mockUpload
      .mockResolvedValueOnce({ status: 'rejected', code: 'unsupported_type' })
      .mockResolvedValueOnce({ status: 'accepted', id: 'D' });
    const onStopped = vi.fn();
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch, { onStopped }));
    act(() => result.current.enqueue(files(2)));
    await waitFor(() => expect(result.current.finished).toBe(true));
    expect(result.current.items[0]).toMatchObject({ status: 'rejected', reasonKey: 'invoiceInboxFileUnsupportedType' });
    expect(result.current.items[1].status).toBe('accepted');
    expect(onStopped).not.toHaveBeenCalled();
  });

  it('a new upload adds to the open tray (N grows)', async () => {
    mockUpload.mockResolvedValue({ status: 'accepted', id: 'D' });
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    act(() => result.current.enqueue(files(1)));
    await waitFor(() => expect(result.current.finished).toBe(true));
    act(() => result.current.enqueue(files(2)));
    expect(result.current.total).toBe(3);
    await waitFor(() => expect(result.current.finished).toBe(true));
    expect(result.current.done).toBe(3);
  });

  describe.each(['feature_disabled', 'access_denied', 'org_not_allowed'])('stopping code %s', (code) => {
    it('stops the queue: the files still queued are not sent and are marked refused, with ONE notice', async () => {
      mockUpload.mockResolvedValue({ status: 'failed', code });
      const onStopped = vi.fn();
      const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch, { onStopped }));
      act(() => result.current.enqueue(files(5)));
      await waitFor(() => expect(result.current.finished).toBe(true));
      // concurrency 2: only the first two were ever sent
      expect(mockUpload).toHaveBeenCalledTimes(2);
      expect(statuses(result)).toEqual(Array(5).fill('rejected'));
      expect(result.current.items[4].reasonKey).toBeTruthy();
      // both concurrent requests answered with a stop code, the notice must still fire once
      expect(onStopped).toHaveBeenCalledTimes(1);
    });
  });

  it('too_many_files does not stop the queue', async () => {
    mockUpload.mockResolvedValue({ status: 'failed', code: 'too_many_files' });
    const onStopped = vi.fn();
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch, { onStopped }));
    act(() => result.current.enqueue(files(3)));
    await waitFor(() => expect(result.current.finished).toBe(true));
    expect(mockUpload).toHaveBeenCalledTimes(3);
    expect(onStopped).not.toHaveBeenCalled();
  });

  it('a NetworkError stops the queue with ONE notice carrying the translated message', async () => {
    const err = networkError('No se pudo completar la acción. Intenta nuevamente.');
    expect(isNetworkError(err)).toBe(true);
    mockUpload.mockRejectedValue(err);
    const onStopped = vi.fn();
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch, { onStopped }));
    act(() => result.current.enqueue(files(5)));
    await waitFor(() => expect(result.current.finished).toBe(true));
    expect(mockUpload).toHaveBeenCalledTimes(2);
    expect(statuses(result)).toEqual(Array(5).fill('rejected'));
    expect(onStopped).toHaveBeenCalledTimes(1);
    expect(onStopped.mock.calls[0][0]).toEqual({ reasonText: err.message });
    expect(result.current.items[4]).toMatchObject({ status: 'rejected', reasonText: err.message });
  });

  it('a non-network exception only fails that file', async () => {
    mockUpload.mockRejectedValueOnce(new Error('boom')).mockResolvedValue({ status: 'accepted', id: 'D' });
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    act(() => result.current.enqueue(files(3)));
    await waitFor(() => expect(result.current.finished).toBe(true));
    expect(result.current.items[0]).toMatchObject({ status: 'rejected', reasonKey: 'invoiceInboxUploadFailed' });
    expect(result.current.items[1].status).toBe('accepted');
    expect(result.current.items[2].status).toBe('accepted');
  });

  it('an AbortError (session changed mid-request) is unconfirmed, not refused, and refreshes the list', async () => {
    const abort = new DOMException('The request belongs to a superseded session.', 'AbortError');
    mockUpload.mockRejectedValueOnce(abort).mockResolvedValue({ status: 'accepted', id: 'D' });
    const onAccepted = vi.fn();
    const onStopped = vi.fn();
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch, { onAccepted, onStopped }));
    act(() => result.current.enqueue(files(3)));
    await waitFor(() => expect(result.current.finished).toBe(true));
    expect(result.current.items[0]).toMatchObject({ status: 'unconfirmed', reasonKey: 'invoiceInboxUploadUnconfirmed' });
    expect(statuses(result).slice(1)).toEqual(['accepted', 'accepted']);
    expect(result.current.done).toBe(3);
    // the list is refreshed for the unconfirmed file too: it is the only place that can tell
    expect(onAccepted).toHaveBeenCalledTimes(3);
    expect(onStopped).not.toHaveBeenCalled();
  });

  it('an effect re-run that keeps the state resumes the queue instead of leaving files queued', async () => {
    const gates = [deferred(), deferred()];
    let n = 0;
    mockUpload.mockImplementation(() => gates[n++]?.promise ?? Promise.resolve({ status: 'accepted', id: 'x' }));
    // A new apiFetch re-runs the hook's effect (cleanup + setup) with its state kept, the same
    // shape React Fast Refresh produces in development.
    const { result, rerender } = renderHook(({ api }) => useInvoiceInboxUpload(api), { initialProps: { api: apiFetch } });
    act(() => result.current.enqueue(files(4)));
    expect(statuses(result)).toEqual(['uploading', 'uploading', 'queued', 'queued']);
    rerender({ api: vi.fn() });
    await act(async () => { gates.forEach((g) => g.resolve({ status: 'accepted', id: 'x' })); });
    await waitFor(() => expect(result.current.finished).toBe(true));
    expect(mockUpload).toHaveBeenCalledTimes(4);
    expect(statuses(result)).toEqual(Array(4).fill('accepted'));
  });

  it('on unmount the queue stops: no further sends and no state update', async () => {
    const gates = [deferred(), deferred()];
    let n = 0;
    mockUpload.mockImplementation(() => gates[n++]?.promise ?? Promise.resolve({ status: 'accepted', id: 'x' }));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    act(() => result.current.enqueue(files(5)));
    expect(mockUpload).toHaveBeenCalledTimes(2);
    unmount();
    await act(async () => { gates.forEach((g) => g.resolve({ status: 'accepted', id: 'x' })); });
    await new Promise((r) => setTimeout(r, 0));
    expect(mockUpload).toHaveBeenCalledTimes(2);
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});

describe('pending count', () => {
  it('returns pending = files still queued or sending', async () => {
    const gates = [deferred(), deferred(), deferred()];
    let n = 0;
    mockUpload.mockImplementation(() => gates[n++].promise);
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    expect(result.current.pending).toBe(0);
    act(() => result.current.enqueue(files(3)));
    expect(result.current.pending).toBe(3);
    await act(async () => { gates[0].resolve({ status: 'accepted', id: 'a' }); });
    await waitFor(() => expect(result.current.pending).toBe(2));
    await act(async () => { gates[1].resolve({ status: 'accepted', id: 'b' }); gates[2].resolve({ status: 'accepted', id: 'c' }); });
    await waitFor(() => expect(result.current.pending).toBe(0));
  });
});

describe('upload progress, cancel and retry (ETP-6361)', () => {
  const sized = (n) => Array.from({ length: n }, (_, i) => ({ name: `f${i}.pdf`, size: 1024 * 1024 * (i + 1) }));

  it('each item carries its size and a real progress that follows the request', async () => {
    const gate = deferred();
    let report;
    mockUpload.mockImplementation((_api, _file, options) => { report = options.onProgress; return gate.promise; });
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    act(() => result.current.enqueue(sized(1)));
    expect(result.current.items[0]).toMatchObject({ size: 1024 * 1024, status: 'uploading', progress: null });
    act(() => report(0.4));
    expect(result.current.items[0].progress).toBe(40);
    act(() => report(0.4012));
    expect(result.current.items[0].progress).toBe(40);
    await act(async () => { gate.resolve({ status: 'accepted', id: 'D' }); });
    await waitFor(() => expect(result.current.items[0]).toMatchObject({ status: 'accepted', progress: 100 }));
  });

  it('without any progress event (older core, no computable length) the progress stays null: no fake 0%', async () => {
    const gate = deferred();
    mockUpload.mockImplementation(() => gate.promise);
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    act(() => result.current.enqueue(sized(1)));
    expect(result.current.items[0]).toMatchObject({ status: 'uploading', progress: null });
    await act(async () => { gate.resolve({ status: 'rejected', code: 'unsupported_type' }); });
    await waitFor(() => expect(result.current.finished).toBe(true));
    expect(result.current.items[0].progress).toBeUndefined();
  });

  it('removing a queued file drops it without ever sending it', async () => {
    const gates = [deferred(), deferred()];
    mockUpload.mockImplementation((_api, file) => gates[Number(file.name[1])].promise);
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    act(() => result.current.enqueue(sized(3)));
    expect(mockUpload).toHaveBeenCalledTimes(2);
    const queuedKey = result.current.items[2].key;
    act(() => result.current.remove(queuedKey));
    expect(result.current.items.map((i) => i.name)).toEqual(['f0.pdf', 'f1.pdf']);
    await act(async () => { gates[0].resolve({ status: 'accepted', id: '0' }); gates[1].resolve({ status: 'accepted', id: '1' }); });
    await waitFor(() => expect(result.current.finished).toBe(true));
    expect(mockUpload).toHaveBeenCalledTimes(2);
  });

  it('removing an in-flight file aborts its request, drops the card, refreshes the list and shows no failure', async () => {
    const onAccepted = vi.fn();
    const onStopped = vi.fn();
    let signal;
    mockUpload.mockImplementation((_api, _file, options) => {
      signal = options.signal;
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
    });
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch, { onAccepted, onStopped }));
    act(() => result.current.enqueue(sized(1)));
    expect(signal.aborted).toBe(false);
    await act(async () => { result.current.remove(result.current.items[0].key); });
    expect(signal.aborted).toBe(true);
    expect(result.current.items).toEqual([]);
    await waitFor(() => expect(onAccepted).toHaveBeenCalledTimes(1));
    expect(onStopped).not.toHaveBeenCalled();
  });

  it('a user abort is not the unconfirmed case: the card is gone, not marked unconfirmed', async () => {
    mockUpload.mockImplementation((_api, _file, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    act(() => result.current.enqueue(sized(2)));
    await act(async () => { result.current.remove(result.current.items[0].key); });
    expect(result.current.items.map((i) => i.name)).toEqual(['f1.pdf']);
    expect(statuses(result)).not.toContain('unconfirmed');
  });

  it('a started file keeps its slot free for the next queued one after the abort', async () => {
    const calls = [];
    mockUpload.mockImplementation((_api, file, options) => new Promise((resolve, reject) => {
      calls.push(file.name);
      options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    act(() => result.current.enqueue(sized(3)));
    expect(calls).toEqual(['f0.pdf', 'f1.pdf']);
    await act(async () => { result.current.remove(result.current.items[0].key); });
    await waitFor(() => expect(calls).toEqual(['f0.pdf', 'f1.pdf', 'f2.pdf']));
  });

  it('dismissing a refused card removes it', async () => {
    mockUpload.mockResolvedValue({ status: 'rejected', code: 'unsupported_type' });
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    act(() => result.current.enqueue(sized(1)));
    await waitFor(() => expect(result.current.finished).toBe(true));
    act(() => result.current.remove(result.current.items[0].key));
    expect(result.current.items).toEqual([]);
  });

  it('a failed request is retryable: retry requeues just that file and restores the counters', async () => {
    mockUpload
      .mockResolvedValueOnce({ status: 'accepted', id: '0' })
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ status: 'accepted', id: '1' });
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    act(() => result.current.enqueue(sized(2)));
    await waitFor(() => expect(result.current.finished).toBe(true));
    expect(statuses(result)).toEqual(['accepted', 'rejected']);
    expect(result.current.items[1].retryable).toBe(true);
    expect(result.current.pending).toBe(0);
    act(() => result.current.retry(result.current.items[1].key));
    expect(result.current.items[1]).toMatchObject({ status: expect.stringMatching(/queued|uploading/), reasonKey: undefined, progress: null });
    expect(result.current.pending).toBe(1);
    await waitFor(() => expect(result.current.finished).toBe(true));
    expect(statuses(result)).toEqual(['accepted', 'accepted']);
    expect(mockUpload).toHaveBeenCalledTimes(3);
    expect(mockUpload.mock.calls[2][1].name).toBe('f1.pdf');
  });

  it('a file the server refused is not retryable, nor is an unconfirmed one', async () => {
    mockUpload
      .mockResolvedValueOnce({ status: 'rejected', code: 'unsupported_type' })
      .mockRejectedValueOnce(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    act(() => result.current.enqueue(sized(2)));
    await waitFor(() => expect(result.current.finished).toBe(true));
    expect(result.current.items.map((i) => i.retryable)).toEqual([false, false]);
    act(() => result.current.retry(result.current.items[0].key));
    expect(statuses(result)).toEqual(['rejected', 'unconfirmed']);
    expect(mockUpload).toHaveBeenCalledTimes(2);
  });

  it('files skipped by a stopping error are retryable, and a retry re-arms the one toast per batch', async () => {
    const onStopped = vi.fn();
    mockUpload
      .mockResolvedValueOnce({ status: 'failed', code: 'feature_disabled' })
      .mockResolvedValueOnce({ status: 'failed', code: 'feature_disabled' })
      .mockResolvedValueOnce({ status: 'accepted', id: 'D' });
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch, { onStopped }));
    act(() => result.current.enqueue(sized(3)));
    await waitFor(() => expect(result.current.finished).toBe(true));
    expect(onStopped).toHaveBeenCalledTimes(1);
    expect(result.current.items.map((i) => i.retryable)).toEqual([true, true, true]);
    act(() => result.current.retry(result.current.items[2].key));
    await waitFor(() => expect(result.current.items[2].status).toBe('accepted'));
  });
});

describe('useInvoiceInboxUpload — freshIds (ETP-6361)', () => {
  it('collects the id of every delivered document, and none for a refused, failed or unconfirmed file', async () => {
    mockUpload
      .mockResolvedValueOnce({ status: 'accepted', id: 'A' })
      .mockResolvedValueOnce({ status: 'rejected', code: 'unsupported_type' })
      .mockRejectedValueOnce(Object.assign(new Error('aborted'), { name: 'AbortError' }))
      .mockResolvedValueOnce({ status: 'accepted', id: 'B' });
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    expect(result.current.freshIds.size).toBe(0);
    act(() => result.current.enqueue(files(4)));
    await waitFor(() => expect(result.current.finished).toBe(true));
    expect([...result.current.freshIds].sort()).toEqual(['A', 'B']);
  });

  it('dismissFresh drops one id and ignores an unknown one without changing the set', async () => {
    mockUpload.mockResolvedValueOnce({ status: 'accepted', id: 'A' }).mockResolvedValueOnce({ status: 'accepted', id: 'B' });
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    act(() => result.current.enqueue(files(2)));
    await waitFor(() => expect(result.current.freshIds.size).toBe(2));
    act(() => result.current.dismissFresh('A'));
    expect([...result.current.freshIds]).toEqual(['B']);
    const before = result.current.freshIds;
    act(() => result.current.dismissFresh('nope'));
    expect(result.current.freshIds).toBe(before);
  });

  it('closing the tray keeps the ids', async () => {
    mockUpload.mockResolvedValue({ status: 'accepted', id: 'A' });
    const { result } = renderHook(() => useInvoiceInboxUpload(apiFetch));
    act(() => result.current.enqueue(files(1)));
    await waitFor(() => expect(result.current.finished).toBe(true));
    act(() => result.current.clear());
    expect(result.current.items).toEqual([]);
    expect([...result.current.freshIds]).toEqual(['A']);
  });
});
