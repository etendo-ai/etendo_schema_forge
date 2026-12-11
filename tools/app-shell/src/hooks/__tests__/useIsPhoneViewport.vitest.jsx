// @covers tools/app-shell/src/hooks/useIsPhoneViewport.js
import { renderHook, act } from '@testing-library/react';
import { useIsPhoneViewport, PHONE_BREAKPOINT_PX } from '../useIsPhoneViewport.js';

describe('useIsPhoneViewport', () => {
  const originalMatchMedia = window.matchMedia;
  const originalWidth = window.innerWidth;
  const setWidth = (value) => Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    setWidth(originalWidth);
  });

  it('is true below 768px from the very first render (no desktop frame on a phone)', () => {
    setWidth(390);
    const seen = [];
    renderHook(() => { const v = useIsPhoneViewport(); seen.push(v); return v; });
    expect(seen[0]).toBe(true);
  });

  it('is false at 768px and above', () => {
    setWidth(PHONE_BREAKPOINT_PX);
    expect(renderHook(() => useIsPhoneViewport()).result.current).toBe(false);
    setWidth(1280);
    expect(renderHook(() => useIsPhoneViewport()).result.current).toBe(false);
  });

  it('does not throw where matchMedia does not exist (jsdom)', () => {
    window.matchMedia = undefined;
    setWidth(1024);
    expect(() => renderHook(() => useIsPhoneViewport())).not.toThrow();
  });

  it('follows a viewport change reported by matchMedia and detaches on unmount', () => {
    let listener;
    const removeEventListener = vi.fn();
    window.matchMedia = vi.fn(() => ({
      addEventListener: (_e, cb) => { listener = cb; },
      removeEventListener,
    }));
    setWidth(1024);
    const { result, unmount } = renderHook(() => useIsPhoneViewport());
    expect(result.current).toBe(false);
    act(() => { setWidth(500); listener(); });
    expect(result.current).toBe(true);
    unmount();
    expect(removeEventListener).toHaveBeenCalled();
  });
});
