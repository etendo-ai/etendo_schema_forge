// @covers tools/app-shell/src/windows/custom/invoice-inbox/useCountryIdByName.js
// New file justification: no existing test covers this hook (ETP-6361); the vendor address suite only
// observes it through the region picker, and the lookup contract (one request per name, stale answers,
// failures) is only visible by driving the hook directly.
import { renderHook, waitFor, act } from '@testing-library/react';

const mockApiFetch = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => mockApiFetch }));

import { useCountryIdByName } from '../useCountryIdByName.js';

const COUNTRIES = [
  { id: 'ES', label: 'España' },
  { id: 'FR', label: 'Francia' },
  { id: 'AR', name: 'Argentina' },
];
const okResponse = (items) => ({ ok: true, status: 200, json: async () => ({ items, hasMore: false }) });
const API = '/sws/neo/invoice-inbox';

/** The `q` of a lookup call. */
const queryOf = (call) => new URL(call[0], 'http://x').searchParams.get('q');

beforeEach(() => {
  mockApiFetch.mockReset();
  mockApiFetch.mockImplementation(async () => okResponse(COUNTRIES));
});

describe('useCountryIdByName', () => {
  it('resolves the id of the country whose label matches the name', async () => {
    const { result } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'España', enabled: true }));
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe('ES'));
  });

  it('asks the contacts country selector for the name, with a limit of 20 and no base URL of its own', async () => {
    renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'Francia', enabled: true }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(1));
    const [url, options] = mockApiFetch.mock.calls[0];
    const parsed = new URL(url, 'http://x');
    expect(parsed.pathname).toContain('/contacts/locationAddress/selectors/C_Country_ID');
    expect(parsed.searchParams.get('q')).toBe('Francia');
    expect(parsed.searchParams.get('limit')).toBe('20');
    expect(options).toEqual({ baseUrl: '' });
  });

  it('matches without accents or case and falls back to the option name when it has no label', async () => {
    const { result: accents } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'ESPANA', enabled: true }));
    await waitFor(() => expect(accents.current).toBe('ES'));
    const { result: byName } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'argentina', enabled: true }));
    await waitFor(() => expect(byName.current).toBe('AR'));
  });

  it('stays null when no option matches, without guessing an id', async () => {
    mockApiFetch.mockImplementation(async () => okResponse([{ id: 'JP', label: 'Japón' }]));
    const { result } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'Atlantis', enabled: true }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toBeNull();
  });

  it('stays null for an empty list and for an answer without items', async () => {
    mockApiFetch.mockImplementation(async () => okResponse([]));
    const { result: empty } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'España', enabled: true }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(empty.current).toBeNull();
    mockApiFetch.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    const { result: noItems } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'España', enabled: true }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
    await act(async () => { await Promise.resolve(); });
    expect(noItems.current).toBeNull();
  });

  it('stays null (no throw) when the request fails', async () => {
    mockApiFetch.mockRejectedValue(new Error('network down'));
    const { result } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'España', enabled: true }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toBeNull();
  });

  it('stays null when the answer is not ok or its body cannot be read', async () => {
    mockApiFetch.mockImplementation(async () => ({ ok: false, status: 500, json: async () => ({ items: COUNTRIES }) }));
    const { result: refused } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'España', enabled: true }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(refused.current).toBeNull();
    mockApiFetch.mockImplementation(async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad json'); } }));
    const { result: broken } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'España', enabled: true }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
    await act(async () => { await Promise.resolve(); });
    expect(broken.current).toBeNull();
  });

  it('sends no request when disabled or when the name is empty', async () => {
    const { result: off } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'España', enabled: false }));
    const { result: blank } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: '', enabled: true }));
    await act(async () => { await Promise.resolve(); });
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(off.current).toBeNull();
    expect(blank.current).toBeNull();
  });

  it('looks up once per name: a re-render with the same name does not ask again', async () => {
    const { result, rerender } = renderHook((props) => useCountryIdByName(props), {
      initialProps: { apiBaseUrl: API, name: 'España', enabled: true },
    });
    await waitFor(() => expect(result.current).toBe('ES'));
    rerender({ apiBaseUrl: API, name: 'España', enabled: true });
    await act(async () => { await Promise.resolve(); });
    expect(mockApiFetch).toHaveBeenCalledTimes(1);
    expect(result.current).toBe('ES');
  });

  it('a new name drops the previous id at once and resolves the new one', async () => {
    const { result, rerender } = renderHook((props) => useCountryIdByName(props), {
      initialProps: { apiBaseUrl: API, name: 'España', enabled: true },
    });
    await waitFor(() => expect(result.current).toBe('ES'));
    rerender({ apiBaseUrl: API, name: 'Francia', enabled: true });
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe('FR'));
    expect(mockApiFetch.mock.calls.map(queryOf)).toEqual(['España', 'Francia']);
  });

  it('ignores an answer that arrives after the name changed', async () => {
    let releaseFirst;
    mockApiFetch
      .mockImplementationOnce(() => new Promise((resolve) => { releaseFirst = () => resolve(okResponse(COUNTRIES)); }))
      .mockImplementation(async () => okResponse(COUNTRIES));
    const { result, rerender } = renderHook((props) => useCountryIdByName(props), {
      initialProps: { apiBaseUrl: API, name: 'España', enabled: true },
    });
    rerender({ apiBaseUrl: API, name: 'Francia', enabled: true });
    await waitFor(() => expect(result.current).toBe('FR'));
    await act(async () => { releaseFirst(); await Promise.resolve(); });
    expect(result.current).toBe('FR');
  });

  it('ignores the answer when it unmounts before it arrives', async () => {
    let release;
    mockApiFetch.mockImplementation(() => new Promise((resolve) => { release = () => resolve(okResponse(COUNTRIES)); }));
    const { result, unmount } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'España', enabled: true }));
    unmount();
    await act(async () => { release(); await Promise.resolve(); });
    expect(result.current).toBeNull();
  });
});
