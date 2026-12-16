// @covers tools/app-shell/src/hooks/useServiceWorker.js
import { renderHook, act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useServiceWorker } from '../useServiceWorker';
import { readFeatureFlag } from '../../lib/flags/index.js';
import { beginWork, endWork, resetWorkInProgress } from '../../lib/workInProgress.js';

vi.mock('../../lib/flags/index.js', () => ({ SAFE_SW_UPDATE: 'safe-sw-update', readFeatureFlag: vi.fn(() => false) }));

/** safe-sw-update: a new version never reloads by itself; it loads on the next user navigation. */
describe('useServiceWorker with safe-sw-update', () => {
  let swListeners;
  let originalServiceWorker;
  let originalLocation;

  beforeEach(() => {
    swListeners = {};
    originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      writable: true,
      value: {
        controller: { scriptURL: 'sw.js' },
        addEventListener: (t, cb) => { (swListeners[t] = swListeners[t] || []).push(cb); },
        removeEventListener: (t, cb) => { swListeners[t] = (swListeners[t] || []).filter((l) => l !== cb); },
        getRegistration: () => Promise.resolve({ update: vi.fn() }),
      },
    });
    originalLocation = window.location;
    delete window.location;
    window.location = { ...originalLocation, href: 'http://localhost/x/y', reload: vi.fn(), assign: vi.fn() };
    vi.mocked(readFeatureFlag).mockReturnValue(true);
  });

  afterEach(() => {
    cleanup(); // unmount while the SW stub still exists
    if (originalServiceWorker) Object.defineProperty(navigator, 'serviceWorker', originalServiceWorker);
    else delete navigator.serviceWorker;
    delete window.location;
    window.location = originalLocation;
    resetWorkInProgress();
    vi.mocked(readFeatureFlag).mockReturnValue(false);
  });

  const fireControllerChange = () => (swListeners.controllerchange || []).forEach((cb) => cb(new Event('controllerchange')));

  it('controllerchange does not reload and marks the update pending', () => {
    const { result } = renderHook(() => useServiceWorker());
    act(() => fireControllerChange());
    expect(window.location.reload).not.toHaveBeenCalled();
    expect(window.location.assign).not.toHaveBeenCalled();
    // pending is observable through the next navigation
    act(() => { expect(result.current.applyPendingUpdate()).toBe(true); });
  });

  it('the next user navigation does a full navigation to the current URL, once', () => {
    const { result } = renderHook(() => useServiceWorker());
    act(() => fireControllerChange());
    act(() => { result.current.applyPendingUpdate(); });
    expect(window.location.assign).toHaveBeenCalledWith('http://localhost/x/y');
    act(() => { expect(result.current.applyPendingUpdate()).toBe(false); });
    expect(window.location.assign).toHaveBeenCalledTimes(1);
  });

  it('does nothing when no update is pending', () => {
    const { result } = renderHook(() => useServiceWorker());
    act(() => { expect(result.current.applyPendingUpdate()).toBe(false); });
    expect(window.location.assign).not.toHaveBeenCalled();
  });

  it('does not navigate while work is in progress, and does after it ends', () => {
    const { result } = renderHook(() => useServiceWorker());
    act(() => fireControllerChange());
    beginWork('copilot-responding');
    act(() => { expect(result.current.applyPendingUpdate()).toBe(false); });
    expect(window.location.assign).not.toHaveBeenCalled();
    expect(window.location.reload).not.toHaveBeenCalled();
    endWork('copilot-responding');
    act(() => { expect(result.current.applyPendingUpdate()).toBe(true); });
    expect(window.location.assign).toHaveBeenCalledTimes(1);
  });

  it('keeps the first-install guard', () => {
    navigator.serviceWorker.controller = null;
    const { result } = renderHook(() => useServiceWorker());
    act(() => fireControllerChange());
    act(() => { expect(result.current.applyPendingUpdate()).toBe(false); });
  });

  it('skips the full navigation when a page navigation is in flight (ETP-4425)', () => {
    const { result } = renderHook(() => useServiceWorker());
    act(() => fireControllerChange());
    act(() => { window.dispatchEvent(new Event('etendo-go:navigating')); });
    act(() => { expect(result.current.applyPendingUpdate()).toBe(false); });
  });

  it('flag off: reloads on controllerchange as before and never navigates fully', () => {
    vi.mocked(readFeatureFlag).mockReturnValue(false);
    const { result } = renderHook(() => useServiceWorker());
    act(() => fireControllerChange());
    expect(window.location.reload).toHaveBeenCalledTimes(1);
    act(() => { expect(result.current.applyPendingUpdate()).toBe(false); });
    expect(window.location.assign).not.toHaveBeenCalled();
  });
});
