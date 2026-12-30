/**
 * @covers tools/app-shell/src/components/copilot/useSupportHumanTurns.js
 */
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('@etendo-ai/app-shell-core/auth/api', () => ({ apiFetch }));

import { useSupportHumanTurns } from '../useSupportHumanTurns.js';

const answer = (body, ok = true) => ({ ok, json: async () => body });
const setup = (enabled = true) => renderHook(() => useSupportHumanTurns(enabled));

describe('useSupportHumanTurns', () => {
  beforeEach(() => { apiFetch.mockReset(); });

  it('reads the support capabilities once enabled', async () => {
    apiFetch.mockResolvedValue(answer({ supportHumanTurns: true }));
    const { result } = setup();
    await waitFor(() => expect(result.current).toBe(true));
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(apiFetch.mock.calls[0][0]).toMatch(/\/sws\/support\/capabilities$/);
  });

  it('asks nothing while not enabled', () => {
    const { result } = setup(false);
    expect(result.current).toBe(false);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it.each([
    ['the capability is false', () => apiFetch.mockResolvedValue(answer({ supportHumanTurns: false }))],
    ['the core refuses', () => apiFetch.mockResolvedValue(answer({ supportHumanTurns: true }, false))],
    ['the request fails', () => apiFetch.mockRejectedValue(new Error('down'))],
  ])('stays off when %s', async (_name, arrange) => {
    arrange();
    const { result } = setup();
    await waitFor(() => expect(apiFetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current).toBe(false);
  });
});
