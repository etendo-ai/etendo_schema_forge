// @covers tools/app-shell/src/windows/custom/invoice-inbox/useCountryIdByName.js
// New file justification: no existing test covers this hook (ETP-6361); the vendor address suite only
// observes it through the region picker, and the lookup contract (one request per name, stale answers,
// failures) is only visible by driving the hook directly.
import { renderHook, waitFor, act } from '@testing-library/react';

const mockApiFetch = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => mockApiFetch }));

import { useCountryByName, useCountryIdByName, matchCountryOption, clearCountryListCache } from '../useCountryIdByName.js';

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
  clearCountryListCache();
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
    const { result: empty } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'Atlantis', enabled: true }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(empty.current).toBeNull();
    mockApiFetch.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    const { result: noItems } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'Atlantis', enabled: true }));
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
    const { result: refused } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'Atlantis', enabled: true }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(refused.current).toBeNull();
    mockApiFetch.mockImplementation(async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad json'); } }));
    const { result: broken } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'Atlantis', enabled: true }));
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

describe('a country printed in another language or as an ISO code (ETP-6361)', () => {
  const ES_LIST = [{ id: 'C-ES', label: 'España' }, { id: 'C-SK', label: 'Eslovaquia' }, { id: 'C-FR', label: 'Francia' }];
  const EN_LIST = [{ id: 'C-ES', label: 'Spain' }, { id: 'C-FR', label: 'France' }];
  /** The selector answers in ONE language, whatever q is (the answer is what the session language labels). */
  const answerWith = (items) => mockApiFetch.mockImplementation(async () => okResponse(items));

  it.each([['Spain'], ['Espana'], ['ES'], ['es'], ['España'], ['SPAIN']])('%s resolves to the Spanish option in es_ES', async (printed) => {
    answerWith(ES_LIST);
    const { result } = renderHook(() => useCountryByName({ apiBaseUrl: API, name: printed, locale: 'es_ES', enabled: true }));
    await waitFor(() => expect(result.current.id).toBe('C-ES'));
    expect(result.current.label).toBe('España');
  });

  it.each([['España'], ['Spain'], ['ES']])('%s resolves to the English option in en_US', async (printed) => {
    answerWith(EN_LIST);
    const { result } = renderHook(() => useCountryByName({ apiBaseUrl: API, name: printed, locale: 'en_US', enabled: true }));
    await waitFor(() => expect(result.current.id).toBe('C-ES'));
    expect(result.current.label).toBe('Spain');
  });

  it('asks the selector for the name in the UI language first, then English, then the text as printed', async () => {
    answerWith([]);
    renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'ES', locale: 'es_ES', enabled: true }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(3));
    expect(mockApiFetch.mock.calls.map(queryOf)).toEqual(['España', 'Spain', 'ES']);
  });

  it('stops asking at the first query that finds the country', async () => {
    answerWith(ES_LIST);
    const { result } = renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'Spain', locale: 'es_ES', enabled: true }));
    await waitFor(() => expect(result.current.id).toBe('C-ES'));
    expect(mockApiFetch).toHaveBeenCalledTimes(1);
  });

  it('never takes a prefix for the country: "ES" does not become Eslovaquia', async () => {
    answerWith([{ id: 'C-SK', label: 'Eslovaquia' }]);
    const { result } = renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'ES', locale: 'es_ES', enabled: true }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(3));
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toEqual({ id: null, label: '' });
  });

  it('a new locale looks the country up again', async () => {
    answerWith(ES_LIST);
    const { result, rerender } = renderHook((props) => useCountryByName(props), {
      initialProps: { apiBaseUrl: API, name: 'ES', locale: 'es_ES', enabled: true },
    });
    await waitFor(() => expect(result.current.label).toBe('España'));
    answerWith(EN_LIST);
    rerender({ apiBaseUrl: API, name: 'ES', locale: 'en_US', enabled: true });
    expect(result.current.id).toBeNull();
    await waitFor(() => expect(result.current.label).toBe('Spain'));
  });

  it('useCountryIdByName is the id of useCountryByName', async () => {
    answerWith(ES_LIST);
    const { result } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'Francia', locale: 'es_ES', enabled: true }));
    await waitFor(() => expect(result.current).toBe('C-FR'));
  });

  it('an option that exposes its ISO code matches by it', () => {
    expect(matchCountryOption([{ id: 'X', label: 'Reino de Zzz', isoCode: 'ES' }], 'ES', 'es_ES')?.id).toBe('X');
    expect(matchCountryOption([], 'ES', 'es_ES')).toBeNull();
  });
});

describe('a country stored by id, id:<c_country_id> (ETP-6361, NEW-1)', () => {
  // Real core ids: numeric legacy ones ('100' US, '105' NL, '106' ES).
  const callOf = (index) => new URL(mockApiFetch.mock.calls[index][0], 'http://x').searchParams;
  const listOf = (us) => [{ id: '105', label: 'Holanda' }, { id: '100', label: us }];

  it.each([
    ['es_ES', 'Estados Unidos de América'], ['es_AR', 'Estados Unidos de América'], ['en_US', 'United States of America'],
  ])('resolves the marker to the selector option of the language of the session (%s)', async (locale, label) => {
    mockApiFetch.mockImplementation(async () => okResponse(listOf(label)));
    const { result } = renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'id:100', locale, enabled: true }));
    await waitFor(() => expect(result.current.id).toBe('100'));
    expect(result.current.label).toBe(label);
  });

  it('reads the whole list in ONE call (empty q, the selector cap as the limit), not a search by text', async () => {
    mockApiFetch.mockImplementation(async () => okResponse(listOf('Estados Unidos de América')));
    const { result } = renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'id:100', locale: 'es_ES', enabled: true }));
    await waitFor(() => expect(result.current.id).toBe('100'));
    expect(mockApiFetch).toHaveBeenCalledTimes(1);
    expect(callOf(0).get('limit')).toBe('1000');
    expect(callOf(0).get('q') ?? '').toBe('');
  });

  it('a bare number is NOT an id (only the marker is): it is looked up as text, never as c_country_id', async () => {
    mockApiFetch.mockImplementation(async () => okResponse(listOf('Estados Unidos de América')));
    const { result } = renderHook(() => useCountryByName({ apiBaseUrl: API, name: '100', locale: 'es_ES', enabled: true }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toEqual({ id: null, label: '' });
    expect(callOf(0).get('q')).toBe('100');
  });

  it('ids are compared exactly, like the backend: a lowercased hex does not match the option', async () => {
    mockApiFetch.mockImplementation(async () => okResponse([{ id: '0123456789ABCDEF0123456789ABCDEF', label: 'Isla' }]));
    const { result } = renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'id:0123456789abcdef0123456789abcdef', locale: 'es_ES', enabled: true }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toEqual({ id: null, label: '' });
  });

  it('an id the list does not carry resolves to nothing (never guessed)', async () => {
    mockApiFetch.mockImplementation(async () => okResponse([{ id: '105', label: 'Holanda' }]));
    const { result } = renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'id:100', locale: 'es_ES', enabled: true }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toEqual({ id: null, label: '' });
  });
});

describe('the country list cache (ETP-6361, NEW-1)', () => {
  const US = [{ id: '100', label: 'Estados Unidos de América' }];

  it('one request serves every mount of the same base URL and locale, even the ones at the same time', async () => {
    mockApiFetch.mockImplementation(async () => okResponse(US));
    const one = renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'id:100', locale: 'es_ES', enabled: true }));
    const two = renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'id:100', locale: 'es_ES', enabled: true }));
    await waitFor(() => expect(one.result.current.id).toBe('100'));
    await waitFor(() => expect(two.result.current.id).toBe('100'));
    expect(mockApiFetch).toHaveBeenCalledTimes(1);
    const later = renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'id:100', locale: 'es_ES', enabled: true }));
    await waitFor(() => expect(later.result.current.id).toBe('100'));
    expect(mockApiFetch).toHaveBeenCalledTimes(1);
  });

  it('another locale (another language of the labels) or another base URL asks again', async () => {
    mockApiFetch.mockImplementation(async () => okResponse(US));
    const es = renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'id:100', locale: 'es_ES', enabled: true }));
    await waitFor(() => expect(es.result.current.id).toBe('100'));
    const en = renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'id:100', locale: 'en_US', enabled: true }));
    await waitFor(() => expect(en.result.current.id).toBe('100'));
    const other = renderHook(() => useCountryByName({ apiBaseUrl: '/sws/neo/other', name: 'id:100', locale: 'es_ES', enabled: true }));
    await waitFor(() => expect(other.result.current.id).toBe('100'));
    expect(mockApiFetch).toHaveBeenCalledTimes(3);
  });

  it('a failure (thrown, refused or empty answer) is not kept: the next mount asks again', async () => {
    mockApiFetch.mockRejectedValueOnce(new Error('down'));
    const failed = renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'id:100', locale: 'es_ES', enabled: true }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(failed.result.current.id).toBeNull();
    mockApiFetch.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    const refused = renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'id:100', locale: 'es_ES', enabled: true }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
    await act(async () => { await Promise.resolve(); });
    expect(refused.result.current.id).toBeNull();
    mockApiFetch.mockImplementation(async () => okResponse(US));
    const ok = renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'id:100', locale: 'es_ES', enabled: true }));
    await waitFor(() => expect(ok.result.current.id).toBe('100'));
    expect(mockApiFetch).toHaveBeenCalledTimes(3);
  });

  // ETP-6843: "República Argentina" (printed with its political dressing) resolves to the Argentina option of the selector.
  describe('a country printed with its dressing, "República Argentina" (ETP-6843)', () => {
    const AR_LIST = [{ id: 'C-AR', label: 'Argentina' }, { id: 'C-ES', label: 'España' }, { id: 'C-DO', label: 'República Dominicana' }];

    it.each([['República Argentina'], ['Rep. Argentina'], ['Republic of Argentina'], ['Buenos Aires, Argentina']])('%s picks the Argentina option', (printed) => {
      expect(matchCountryOption(AR_LIST, printed, 'es_ES')?.id).toBe('C-AR');
    });

    it('matchCountryOption: an option whose label is exactly the printed text wins over the tolerant reading', () => {
      expect(matchCountryOption(AR_LIST, 'República Dominicana', 'es_ES')?.id).toBe('C-DO');
    });

    it('matchCountryOption: a dressed name of a country that is not in the list is null', () => {
      expect(matchCountryOption([{ id: 'C-ES', label: 'España' }], 'República Argentina', 'es_ES')).toBeNull();
      expect(matchCountryOption(AR_LIST, 'República Atlantis', 'es_ES')).toBeNull();
    });

    it('the hook resolves the id of República Argentina in es_ES, asking the selector for "Argentina" first', async () => {
      mockApiFetch.mockImplementation(async () => okResponse(AR_LIST));
      const { result } = renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'República Argentina', locale: 'es_ES', enabled: true }));
      await waitFor(() => expect(result.current.id).toBe('C-AR'));
      expect(result.current.label).toBe('Argentina');
      expect(queryOf(mockApiFetch.mock.calls[0])).toBe('Argentina');
    });

    it('the hook resolves it in en_US against an English selector', async () => {
      mockApiFetch.mockImplementation(async () => okResponse([{ id: 'C-AR', label: 'Argentina' }, { id: 'C-ES', label: 'Spain' }]));
      const { result } = renderHook(() => useCountryByName({ apiBaseUrl: API, name: 'Republic of Argentina', locale: 'en_US', enabled: true }));
      await waitFor(() => expect(result.current.id).toBe('C-AR'));
    });

    it('useCountryIdByName gives the id', async () => {
      mockApiFetch.mockImplementation(async () => okResponse(AR_LIST));
      const { result } = renderHook(() => useCountryIdByName({ apiBaseUrl: API, name: 'República Argentina', locale: 'es_ES', enabled: true }));
      await waitFor(() => expect(result.current).toBe('C-AR'));
    });
  });
});
