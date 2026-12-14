// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxReviewTimer.js
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const mockReport = vi.fn();
vi.mock('../invoiceInboxApi.js', () => ({
  REVIEW_TIME_PANEL: 'panel',
  reportReviewTime: (...args) => mockReport(...args),
}));

import { useInvoiceInboxReviewTimer, REVIEW_FLUSH_INTERVAL_MS, REVIEW_WAIT_CAP_MS } from '../useInvoiceInboxReviewTimer.js';

const apiFetch = vi.fn();
const ok = () => Promise.resolve({ applied: 1, ignored: 0, unsent: [] });

function setHidden(hidden) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  document.dispatchEvent(new Event('visibilitychange'));
}

/** All entries reported so far, flattened. */
const reported = () => mockReport.mock.calls.flatMap(([, entries]) => entries);
const sumFor = (id) => reported().filter((e) => e.id === id).reduce((n, e) => n + e.ms, 0);

beforeEach(() => {
  vi.useFakeTimers();
  mockReport.mockReset();
  mockReport.mockImplementation(ok);
  setHidden(false);
});

afterEach(() => {
  vi.useRealTimers();
  setHidden(false);
});

function mount(initial = 'A') {
  return renderHook(({ id }) => useInvoiceInboxReviewTimer(id, apiFetch), { initialProps: { id: initial } });
}

describe('useInvoiceInboxReviewTimer', () => {
  it('reports nothing while the panel was never open', () => {
    mount(null);
    act(() => { vi.advanceTimersByTime(REVIEW_FLUSH_INTERVAL_MS * 3); });
    expect(mockReport).not.toHaveBeenCalled();
  });

  it('flushes the decided time every 30 s while a document is open, as source panel', () => {
    const { result } = mount('A');
    act(() => { vi.advanceTimersByTime(20_000); result.current.activity(); });
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(mockReport).toHaveBeenCalledTimes(1);
    const [fetchArg, entries, options] = mockReport.mock.calls[0];
    expect(fetchArg).toBe(apiFetch);
    expect(entries).toEqual([{ id: 'A', ms: 20_000, source: 'panel' }]);
    expect(options).toEqual({ keepalive: false });
  });

  it('reports the previous document when openId switches (prev/next, auto-advance)', () => {
    const { result, rerender } = mount('A');
    act(() => { vi.advanceTimersByTime(15_000); });
    rerender({ id: 'B' });
    expect(reported()).toEqual([{ id: 'A', ms: 15_000, source: 'panel' }]);
    act(() => { vi.advanceTimersByTime(5_000); result.current.activity(); });
    rerender({ id: 'C' });
    expect(sumFor('B')).toBe(5_000);
  });

  it('reports the last gap when the panel closes (openId null)', () => {
    const { rerender } = mount('A');
    act(() => { vi.advanceTimersByTime(40_000); });
    mockReport.mockClear();
    rerender({ id: null });
    expect(reported()).toEqual([{ id: 'A', ms: 40_000, source: 'panel' }]);
  });

  it('stops the periodic flush once the panel is closed', () => {
    const { rerender } = mount('A');
    rerender({ id: null });
    mockReport.mockClear();
    act(() => { vi.advanceTimersByTime(REVIEW_FLUSH_INTERVAL_MS * 2); });
    expect(mockReport).not.toHaveBeenCalled();
  });

  it('flushes with keepalive when the tab is hidden and never counts the hidden time', () => {
    const { result } = mount('A');
    act(() => { vi.advanceTimersByTime(10_000); });
    mockReport.mockClear();
    act(() => { setHidden(true); });
    expect(mockReport).toHaveBeenCalledTimes(1);
    expect(mockReport.mock.calls[0][1]).toEqual([{ id: 'A', ms: 10_000, source: 'panel' }]);
    expect(mockReport.mock.calls[0][2]).toEqual({ keepalive: true });
    mockReport.mockClear();
    act(() => { vi.advanceTimersByTime(600_000); });
    act(() => { setHidden(false); });
    act(() => { vi.advanceTimersByTime(5_000); result.current.activity(); });
    act(() => { vi.advanceTimersByTime(REVIEW_FLUSH_INTERVAL_MS); });
    expect(sumFor('A')).toBe(5_000);
  });

  it('flushes with keepalive on pagehide', () => {
    mount('A');
    act(() => { vi.advanceTimersByTime(8_000); });
    mockReport.mockClear();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(mockReport.mock.calls[0][1]).toEqual([{ id: 'A', ms: 8_000, source: 'panel' }]);
    expect(mockReport.mock.calls[0][2]).toEqual({ keepalive: true });
  });

  it('flushes with keepalive on unmount', () => {
    const { unmount } = mount('A');
    act(() => { vi.advanceTimersByTime(12_000); });
    mockReport.mockClear();
    unmount();
    expect(mockReport.mock.calls[0][1]).toEqual([{ id: 'A', ms: 12_000, source: 'panel' }]);
    expect(mockReport.mock.calls[0][2]).toEqual({ keepalive: true });
  });

  it('restores entries a report did not deliver and merges them into the next one', async () => {
    mockReport.mockImplementationOnce(async (_f, entries) => ({ applied: 0, ignored: 0, unsent: entries }));
    const { result } = mount('A');
    act(() => { vi.advanceTimersByTime(10_000); result.current.activity(); });
    await act(async () => { vi.advanceTimersByTime(20_000); });
    // first report (at 30 s) carried 10 s and failed
    expect(mockReport.mock.calls[0][1]).toEqual([{ id: 'A', ms: 10_000, source: 'panel' }]);
    act(() => { result.current.activity(); });
    await act(async () => { await result.current.flush(); });
    const last = mockReport.mock.calls.at(-1)[1];
    expect(last).toEqual([{ id: 'A', ms: 30_000, source: 'panel' }]);
  });

  it('restores the entries when the report itself rejects', async () => {
    mockReport.mockImplementationOnce(() => Promise.reject(new Error('boom')));
    const { result } = mount('A');
    act(() => { vi.advanceTimersByTime(10_000); result.current.activity(); });
    await act(async () => { await result.current.flush(); });
    await act(async () => { await result.current.flush(); });
    expect(sumFor('A')).toBe(20_000);
  });

  it('flush() resolves only when its report has finished', async () => {
    let finish;
    mockReport.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const { result } = mount('A');
    act(() => { vi.advanceTimersByTime(5_000); result.current.activity(); });
    let done = false;
    const pending = result.current.flush().then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    await act(async () => { finish({ applied: 1, ignored: 0, unsent: [] }); await pending; });
    expect(done).toBe(true);
  });

  it('settled() also waits for reports already in flight', async () => {
    let finish;
    mockReport.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const { result, rerender } = mount('A');
    act(() => { vi.advanceTimersByTime(7_000); });
    rerender({ id: null }); // the closing report is now in flight
    let done = false;
    const pending = result.current.settled().then(() => { done = true; });
    await Promise.resolve();
    await Promise.resolve();
    expect(done).toBe(false);
    await act(async () => { finish({ applied: 1, ignored: 0, unsent: [] }); await pending; });
    expect(done).toBe(true);
  });

  it('does not report when there is no decided time', async () => {
    const { result } = mount('A');
    mockReport.mockClear();
    await act(async () => { await result.current.flush(); });
    expect(mockReport).not.toHaveBeenCalled();
  });
});

describe('useInvoiceInboxReviewTimer — the wait is capped (REVIEW_WAIT_CAP_MS)', () => {
  const never = () => new Promise(() => {});

  it('the cap is 2 s', () => {
    expect(REVIEW_WAIT_CAP_MS).toBe(2000);
  });

  it('flush() resolves after the cap when /review-time never answers', async () => {
    mockReport.mockImplementation(never);
    const { result } = mount('A');
    act(() => { vi.advanceTimersByTime(5_000); result.current.activity(); });
    let done = false;
    const pending = result.current.flush().then(() => { done = true; });
    await act(async () => { await vi.advanceTimersByTimeAsync(REVIEW_WAIT_CAP_MS - 1); });
    expect(done).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); await pending; });
    expect(done).toBe(true);
  });

  it('settled() resolves after the cap when a report in flight never answers, and does not reject', async () => {
    mockReport.mockImplementation(never);
    const { result, rerender } = mount('A');
    act(() => { vi.advanceTimersByTime(7_000); });
    rerender({ id: null }); // the closing report is in flight and hangs
    let outcome = 'pending';
    const pending = result.current.settled().then(() => { outcome = 'resolved'; }, () => { outcome = 'rejected'; });
    await act(async () => { await vi.advanceTimersByTimeAsync(REVIEW_WAIT_CAP_MS - 1); });
    expect(outcome).toBe('pending');
    await act(async () => { await vi.advanceTimersByTimeAsync(1); await pending; });
    expect(outcome).toBe('resolved');
  });

  it('flush() and settled() do not reject when the report rejects', async () => {
    mockReport.mockImplementation(() => Promise.reject(new Error('boom')));
    const { result } = mount('A');
    act(() => { vi.advanceTimersByTime(3_000); result.current.activity(); });
    await act(async () => { await expect(result.current.flush()).resolves.toBeUndefined(); });
    act(() => { vi.advanceTimersByTime(3_000); result.current.activity(); });
    await act(async () => { await expect(result.current.settled()).resolves.toBeUndefined(); });
  });
});
