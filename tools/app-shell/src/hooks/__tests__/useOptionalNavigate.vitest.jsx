// @covers tools/app-shell/src/hooks/useOptionalNavigate.js
import { renderHook, act } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useOptionalNavigate } from '../useOptionalNavigate';

function useProbe() {
  return { navigate: useOptionalNavigate(), location: useLocation() };
}

const wrapper = ({ children }) => (
  <MemoryRouter initialEntries={['/start']}>{children}</MemoryRouter>
);

describe('useOptionalNavigate', () => {
  it('returns a navigate function that changes the location inside a router', () => {
    const { result } = renderHook(useProbe, { wrapper });
    expect(typeof result.current.navigate).toBe('function');
    expect(result.current.location.pathname).toBe('/start');

    act(() => result.current.navigate('/remittance/42'));

    expect(result.current.location.pathname).toBe('/remittance/42');
  });

  it('returns null without throwing outside a router', () => {
    const { result } = renderHook(() => useOptionalNavigate());
    expect(result.current).toBeNull();
  });

  it('keeps hook order stable across re-renders inside a router', () => {
    const { result, rerender } = renderHook(useProbe, { wrapper });
    rerender();
    rerender();
    expect(typeof result.current.navigate).toBe('function');
  });

  it('keeps returning null across re-renders outside a router', () => {
    const { result, rerender } = renderHook(() => useOptionalNavigate());
    expect(() => rerender()).not.toThrow();
    expect(result.current).toBeNull();
  });
});
