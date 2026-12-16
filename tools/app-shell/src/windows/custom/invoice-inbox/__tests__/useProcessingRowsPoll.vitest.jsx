// @covers tools/app-shell/src/windows/custom/invoice-inbox/useProcessingRowsPoll.js
import { renderHook, act } from '@testing-library/react';
import {
  useProcessingRowsPoll, nextPollDelay, POLL_DELAYS_MS, POLL_GIVE_UP_MS, FAST_POLL_MS, FAST_PHASE_MS,
} from '../useProcessingRowsPoll.js';

function setHidden(hidden) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  document.dispatchEvent(new Event('visibilitychange'));
}

const flush = async (ms) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

// Each poll re-arms the timer through a React state update, which is flushed when act() returns, so a
// run of polls must be advanced one poll at a time rather than with one big advance.
const flushPolls = async (count, delay) => { for (let i = 0; i < count; i += 1) await flush(delay); };
const FAST_POLLS = FAST_PHASE_MS / FAST_POLL_MS;

beforeEach(() => { vi.useFakeTimers(); setHidden(false); });
afterEach(() => { vi.useRealTimers(); setHidden(false); });

describe('nextPollDelay', () => {
  it('follows 3/5/8/13/20/30 s and repeats the last one', () => {
    expect(POLL_DELAYS_MS).toEqual([3000, 5000, 8000, 13000, 20000, 30000]);
    expect([0, 1, 2, 3, 4, 5, 6, 99].map(nextPollDelay)).toEqual([3000, 5000, 8000, 13000, 20000, 30000, 30000, 30000]);
  });
});

describe('fast-phase constants', () => {
  it('polls every 2.5 s for 2 minutes', () => {
    expect(FAST_POLL_MS).toBe(2500);
    expect(FAST_PHASE_MS).toBe(120_000);
  });
});

describe('useProcessingRowsPoll', () => {
  const setup = (props = {}) => {
    const poll = vi.fn().mockResolvedValue(false);
    const hook = renderHook((p) => useProcessingRowsPoll(p), { initialProps: { ids: ['a', 'b'], poll, resetKey: 0, ...props } });
    return { poll, ...hook };
  };

  it('does nothing when there are no PROCESSING ids', async () => {
    const { poll } = setup({ ids: [] });
    await flush(60_000);
    expect(poll).not.toHaveBeenCalled();
  });

  it('polls with the ids after 2.5 s, then every 2.5 s during the first 2 minutes', async () => {
    const { poll } = setup();
    await flush(FAST_POLL_MS - 1);
    expect(poll).not.toHaveBeenCalled();
    await flush(1);
    expect(poll).toHaveBeenCalledTimes(1);
    expect(poll).toHaveBeenLastCalledWith(['a', 'b']);
    await flushPolls(FAST_POLLS - 1, FAST_POLL_MS);
    // 120 s / 2.5 s = 48 polls, all at the fast cadence.
    expect(poll).toHaveBeenCalledTimes(FAST_POLLS);
  });

  it('switches to the 3/5/8/13/20/30 s backoff after 2 minutes without a change, counting from step 0', async () => {
    const { poll } = setup();
    await flushPolls(FAST_POLLS, FAST_POLL_MS);
    const fastCalls = poll.mock.calls.length;
    expect(fastCalls).toBe(FAST_POLLS);
    let calls = fastCalls;
    for (const delay of [3000, 5000, 8000, 13000, 20000, 30000, 30000]) {
      await flush(delay - 1);
      expect(poll).toHaveBeenCalledTimes(calls);
      await flush(1);
      calls += 1;
      expect(poll).toHaveBeenCalledTimes(calls);
    }
  });

  it('a poll that sees a change re-anchors the fast phase (and the backoff step goes back to 0)', async () => {
    const poll = vi.fn().mockResolvedValue(false);
    renderHook(() => useProcessingRowsPoll({ ids: ['a'], poll, resetKey: 0 }));
    await flushPolls(FAST_POLLS, FAST_POLL_MS);
    await flush(3000); // backoff poll 1
    await flush(5000); // backoff poll 2
    const before = poll.mock.calls.length;
    expect(before).toBe(FAST_POLLS + 2);
    poll.mockResolvedValueOnce(true);
    await flush(8000); // third backoff poll sees a change
    expect(poll).toHaveBeenCalledTimes(before + 1);
    await flush(FAST_POLL_MS - 1);
    expect(poll).toHaveBeenCalledTimes(before + 1);
    await flush(1);
    expect(poll).toHaveBeenCalledTimes(before + 2);
    // Still fast for 2 minutes after the change, then the backoff restarts at 3 s.
    await flushPolls(FAST_POLLS - 1, FAST_POLL_MS);
    const afterFast = poll.mock.calls.length;
    expect(afterFast).toBe(before + 1 + FAST_POLLS);
    await flush(2999);
    expect(poll).toHaveBeenCalledTimes(afterFast);
    await flush(1);
    expect(poll).toHaveBeenCalledTimes(afterFast + 1);
  });

  it('keeps going after a failed poll', async () => {
    const poll = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(false);
    renderHook(() => useProcessingRowsPoll({ ids: ['a'], poll, resetKey: 0 }));
    await flush(FAST_POLL_MS);
    await flush(FAST_POLL_MS);
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it('restarts the fast phase when resetKey changes (refresh or accepted upload)', async () => {
    const { poll, rerender } = setup();
    await flushPolls(FAST_POLLS, FAST_POLL_MS);
    await flush(3000); // fast phase over, one backoff poll done
    const calls = poll.mock.calls.length;
    rerender({ ids: ['a', 'b'], poll, resetKey: 1 });
    await flush(FAST_POLL_MS - 1);
    expect(poll).toHaveBeenCalledTimes(calls);
    await flush(1);
    expect(poll).toHaveBeenCalledTimes(calls + 1);
    await flush(FAST_POLL_MS);
    expect(poll).toHaveBeenCalledTimes(calls + 2);
  });

  it('gives up after 15 minutes without a change; a resetKey bump resumes it', async () => {
    const { poll, rerender } = setup();
    await flushPolls(FAST_POLLS, FAST_POLL_MS);
    for (const d of Array(60).fill(30_000)) await flush(d); // well past the 15 min give-up
    const callsAtGiveUp = poll.mock.calls.length;
    expect(callsAtGiveUp).toBeGreaterThan(0);
    await flush(120_000);
    expect(poll).toHaveBeenCalledTimes(callsAtGiveUp);
    rerender({ ids: ['a', 'b'], poll, resetKey: 1 });
    await flush(FAST_POLL_MS);
    expect(poll).toHaveBeenCalledTimes(callsAtGiveUp + 1);
  });

  it('pauses while the tab is hidden and resumes when it is visible again', async () => {
    const { poll } = setup();
    act(() => setHidden(true));
    await flush(60_000);
    expect(poll).not.toHaveBeenCalled();
    act(() => setHidden(false));
    await flush(FAST_POLL_MS);
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it('cleans up on unmount: no poll fires afterwards', async () => {
    const { poll, unmount } = setup();
    await flush(1000);
    unmount();
    await flush(60_000);
    expect(poll).not.toHaveBeenCalled();
  });
});
