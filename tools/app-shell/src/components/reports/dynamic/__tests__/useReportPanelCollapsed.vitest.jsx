// @covers tools/app-shell/src/components/reports/dynamic/useReportPanelCollapsed.js
let authValue = { username: 'ana' };
vi.mock('@etendo-ai/app-shell-core/auth', () => ({ useAuthOptional: () => authValue }));

import { act, renderHook } from '@testing-library/react';
import { useReportPanelCollapsed } from '../useReportPanelCollapsed.js';

const KEY = 'etendo.reports.panel.collapsed:';

beforeEach(() => {
  authValue = { username: 'ana' };
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('useReportPanelCollapsed', () => {
  it('starts expanded and persists a manual toggle under the username key', () => {
    const { result } = renderHook(() => useReportPanelCollapsed());
    expect(result.current.collapsed).toBe(false);
    act(() => result.current.setCollapsed(true));
    expect(result.current.collapsed).toBe(true);
    expect(localStorage.getItem(`${KEY}ana`)).toBe('1');
    act(() => result.current.setCollapsed(false));
    expect(localStorage.getItem(`${KEY}ana`)).toBe('0');
  });

  it('reads the saved value, and a different username has its own', () => {
    localStorage.setItem(`${KEY}ana`, '1');
    expect(renderHook(() => useReportPanelCollapsed()).result.current.collapsed).toBe(true);
    authValue = { username: 'bob' };
    expect(renderHook(() => useReportPanelCollapsed()).result.current.collapsed).toBe(false);
  });

  it('falls back to the anonymous key without auth', () => {
    authValue = null;
    const { result } = renderHook(() => useReportPanelCollapsed());
    act(() => result.current.setCollapsed(true));
    expect(localStorage.getItem(`${KEY}anonymous`)).toBe('1');
  });

  it('persist:false changes the state but writes nothing', () => {
    const { result } = renderHook(() => useReportPanelCollapsed());
    act(() => result.current.setCollapsed(true, { persist: false }));
    expect(result.current.collapsed).toBe(true);
    expect(localStorage.getItem(`${KEY}ana`)).toBeNull();
  });

  describe('phone-width default (ETP-6511)', () => {
    // jsdom has no matchMedia: each test stubs it, and it goes away afterwards.
    const mockViewport = (matches) => {
      const fn = vi.fn((query) => ({ matches, media: query }));
      vi.stubGlobal('matchMedia', fn);
      return fn;
    };
    afterEach(() => vi.unstubAllGlobals());

    it('with nothing saved, a phone-width screen starts collapsed and a wide one expanded', () => {
      mockViewport(true);
      expect(renderHook(() => useReportPanelCollapsed()).result.current.collapsed).toBe(true);
      mockViewport(false);
      expect(renderHook(() => useReportPanelCollapsed()).result.current.collapsed).toBe(false);
    });

    it('a saved choice wins over the viewport, and the default is not written', () => {
      mockViewport(true);
      localStorage.setItem(`${KEY}ana`, '0');
      expect(renderHook(() => useReportPanelCollapsed()).result.current.collapsed).toBe(false);
      localStorage.clear();
      renderHook(() => useReportPanelCollapsed());
      expect(localStorage.getItem(`${KEY}ana`)).toBeNull();
    });

    it('asks for the md breakpoint, the one where the panel turns into a side column', () => {
      const spy = mockViewport(false);
      renderHook(() => useReportPanelCollapsed());
      expect(spy).toHaveBeenCalledWith('(max-width: 767px)');
    });
  });

  it('tolerates a throwing localStorage (read and write) and still toggles', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    const { result } = renderHook(() => useReportPanelCollapsed());
    expect(result.current.collapsed).toBe(false);
    act(() => result.current.setCollapsed(true));
    expect(result.current.collapsed).toBe(true);
  });
});
