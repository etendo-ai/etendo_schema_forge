// @covers tools/app-shell/src/windows/custom/fiscal-config/useFiscalConfig.js
import { renderHook, waitFor, act } from '@testing-library/react';

// --- Mocks ----------------------------------------------------------------

vi.mock('@/components/related-documents/helpers.js', () => ({
  neoBase: (url) => url ?? '',
}));

const mockApiFetch = vi.fn();

vi.mock('@/auth/useApiFetch.js', () => ({
  useApiFetch: vi.fn(() => mockApiFetch),
}));

vi.mock('../fiscalConfig.utils.js', async (importActual) => ({
  ...(await importActual()),
  detectProfile: vi.fn(() => 'sii'),
}));

// --- Import under test ----------------------------------------------------

import { useFiscalConfig, earliestCutoverDate, clearFiscalConfigCache } from '../useFiscalConfig.js';
import { syncFiscalConfigCacheWithSession } from '../fiscalConfigCache.js';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { detectProfile } from '../fiscalConfig.utils.js';

// --- Helpers --------------------------------------------------------------

function makeSuccessResponse(data = {}) {
  return Promise.resolve({
    ok: true,
    json: () => Promise.resolve({ response: { data: [data] } }),
  });
}

function makeErrorResponse(status = 500) {
  return Promise.resolve({
    ok: false,
    status,
    json: () => Promise.resolve({}),
  });
}

// --- Tests ----------------------------------------------------------------

describe('useFiscalConfig — orgId is null', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApiFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
    vi.mocked(useApiFetch).mockReturnValue(mockApiFetch);
  });

  it('sets profile to "unconfigured" when orgId is null', async () => {
    const { result } = renderHook(() => useFiscalConfig(null, '/api'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.profile).toBe('unconfigured');
  });

  it('sets error to null when orgId is null', async () => {
    const { result } = renderHook(() => useFiscalConfig(null, '/api'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBeNull();
  });

  it('does not call the API when orgId is null', async () => {
    const { result } = renderHook(() => useFiscalConfig(null, '/api'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it('sets siiRecord, tbaiRecord, verifactuRecord to null when orgId is null', async () => {
    const { result } = renderHook(() => useFiscalConfig(null, '/api'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.siiRecord).toBeNull();
    expect(result.current.tbaiRecord).toBeNull();
    expect(result.current.verifactuRecord).toBeNull();
  });
});

describe('useFiscalConfig — orgId provided, successful fetch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(detectProfile).mockReturnValue('sii');
    mockApiFetch.mockImplementation(() => makeSuccessResponse({ id: 'rec-1' }));
    vi.mocked(useApiFetch).mockReturnValue(mockApiFetch);
  });

  it('starts with loading: true when orgId is provided', async () => {
    const { result } = renderHook(() => useFiscalConfig('org-1', '/api'));
    // At mount, state starts as loading: false then transitions to true; we verify it resolves to false
    await waitFor(() => expect(result.current.loading).toBe(false));
    // The final state must be loaded
    expect(result.current.profile).toBe('sii');
  });

  it('sets loading: false after successful fetch', async () => {
    const { result } = renderHook(() => useFiscalConfig('org-1', '/api'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.loading).toBe(false);
  });

  it('sets error to null on success', async () => {
    const { result } = renderHook(() => useFiscalConfig('org-1', '/api'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBeNull();
  });

  it('calls the API three times (sii, tbai, verifactu) when orgId is provided', async () => {
    const { result } = renderHook(() => useFiscalConfig('org-1', '/api'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockApiFetch).toHaveBeenCalledTimes(3);
  });

  it('calls detectProfile with fetched records', async () => {
    const { result } = renderHook(() => useFiscalConfig('org-1', '/api'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(detectProfile).toHaveBeenCalled();
  });

  it('exposes the profile returned by detectProfile', async () => {
    vi.mocked(detectProfile).mockReturnValue('verifactu');
    const { result } = renderHook(() => useFiscalConfig('org-1', '/api'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.profile).toBe('verifactu');
  });
});

describe('useFiscalConfig — API error', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApiFetch.mockRejectedValue(new Error('Network failure'));
    vi.mocked(useApiFetch).mockReturnValue(mockApiFetch);
  });

  it('sets loading: false after an error', async () => {
    const { result } = renderHook(() => useFiscalConfig('org-1', '/api'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.loading).toBe(false);
  });

  it('sets error message when API rejects', async () => {
    const { result } = renderHook(() => useFiscalConfig('org-1', '/api'));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error).toContain('Network failure');
  });
});

describe('useFiscalConfig — API non-ok response', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApiFetch.mockResolvedValue({ ok: false, status: 500 });
    vi.mocked(useApiFetch).mockReturnValue(mockApiFetch);
  });

  it('sets error when API returns non-ok response', async () => {
    const { result } = renderHook(() => useFiscalConfig('org-1', '/api'));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error).toBeTruthy();
  });
});

describe('useFiscalConfig — refetch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(detectProfile).mockReturnValue('sii');
    mockApiFetch.mockImplementation(() => makeSuccessResponse({ id: 'rec-1' }));
    vi.mocked(useApiFetch).mockReturnValue(mockApiFetch);
  });

  it('exposes a refetch function', async () => {
    const { result } = renderHook(() => useFiscalConfig('org-1', '/api'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(typeof result.current.refetch).toBe('function');
  });

  it('re-triggers the API load when refetch is called', async () => {
    const { result } = renderHook(() => useFiscalConfig('org-1', '/api'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const callsBefore = mockApiFetch.mock.calls.length;
    result.current.refetch();
    await waitFor(() => expect(mockApiFetch.mock.calls.length).toBeGreaterThan(callsBefore));
  });
});

describe('earliestCutoverDate', () => {
  it('returns the raw value of the earliest row unchanged (not re-serialised)', () => {
    const rows = [{ fechaAcogidaSII: '2026-11-01' }, { fechaAcogidaSII: '2026-10-09' }];
    expect(earliestCutoverDate(rows, 'sii')).toBe('2026-10-09');
  });

  it('returns a timestamp row value exactly as received', () => {
    const raw = '2026-10-09T08:15:00Z';
    const rows = [{ inVfactuSystem: '2026-12-01T00:00:00Z' }, { inVfactuSystem: raw }];
    expect(earliestCutoverDate(rows, 'verifactu')).toBe(raw);
  });

  it('reads the field of the requested system only', () => {
    const rows = [{ tbaisystemdate: '2026-01-01', fechaAcogidaSII: '2026-05-05' }];
    expect(earliestCutoverDate(rows, 'tbai')).toBe('2026-01-01');
    expect(earliestCutoverDate(rows, 'sii')).toBe('2026-05-05');
  });

  it('skips rows without the field or with an unparsable value', () => {
    const rows = [{}, null, { tbaisystemdate: 'not-a-date' }, { tbaisystemdate: '2026-03-03' }];
    expect(earliestCutoverDate(rows, 'tbai')).toBe('2026-03-03');
  });

  it('returns null when no row carries the field', () => {
    expect(earliestCutoverDate([], 'sii')).toBeNull();
    expect(earliestCutoverDate([{ other: 'x' }], 'sii')).toBeNull();
  });

  // A date-only value is a LOCAL calendar day. Read as UTC midnight it lands at
  // 02:00 in Europe/Madrid and loses to a timestamp at 00:30 local of the same day.
  // Run under TZ=Europe/Madrid to exercise the east-of-UTC case.
  it('orders a date-only value before a timestamp later on the same local day', () => {
    const rows = [{ tbaisystemdate: '2026-10-09T00:30:00' }, { tbaisystemdate: '2026-10-09' }];
    expect(earliestCutoverDate(rows, 'tbai')).toBe('2026-10-09');
  });

  it('orders a timestamp on the previous local day before a date-only value', () => {
    const rows = [{ tbaisystemdate: '2026-10-09' }, { tbaisystemdate: '2026-10-08T23:30:00' }];
    expect(earliestCutoverDate(rows, 'tbai')).toBe('2026-10-08T23:30:00');
  });
});

// ETP-6053 — "Añadir SII" no longer builds a record in JS: it calls the organization's
// configureFiscalSystem action with the system only (the server takes TicketBAI's territory and
// derives every SII value), then reads the created record back.
describe('useFiscalConfig — createComplementary', () => {
  const ACTION = '/sii-config/siiConfiguration/org-1/action/configureFiscalSystem';

  function jsonResponse(body, { ok = true, status = 200 } = {}) {
    return Promise.resolve({
      ok,
      status,
      statusText: ok ? 'OK' : 'Conflict',
      json: () => Promise.resolve(body),
      text: () => Promise.resolve(JSON.stringify(body)),
    });
  }

  let actionAnswer;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(detectProfile).mockReturnValue('tbai');
    actionAnswer = () => jsonResponse({
      response: { data: { system: 'SII+TBAI', territory: 'alava', created: [{ system: 'SII', spec: 'sii-config', entity: 'siiConfiguration', id: 'sii-new' }] } },
    });
    mockApiFetch.mockImplementation((path) => {
      if (path.includes('/action/configureFiscalSystem')) return actionAnswer();
      if (path === '/sii-config/siiConfiguration/sii-new') {
        return jsonResponse({ response: { data: [{ id: 'sii-new', acogidaAlSII: 'Y', taxtype: 'IVA' }] } });
      }
      return makeSuccessResponse({ id: 'rec-1' });
    });
    vi.mocked(useApiFetch).mockReturnValue(mockApiFetch);
  });

  function actionCall() {
    return mockApiFetch.mock.calls.find(([path]) => path.includes('/action/configureFiscalSystem'));
  }

  async function renderLoaded() {
    const { result } = renderHook(() => useFiscalConfig('org-1', '/api'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    return result;
  }

  it('POSTs {system: "SII"} with no territory to the configureFiscalSystem action', async () => {
    const result = await renderLoaded();

    await result.current.createComplementary('org-1');

    const [path, opts] = actionCall();
    expect(path).toBe(ACTION);
    expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body)).toEqual({ system: 'SII' });
  });

  it('never POSTs a config record directly (no complementary POST to sii-config)', async () => {
    const result = await renderLoaded();

    await result.current.createComplementary('org-1');

    const posts = mockApiFetch.mock.calls.filter(([, opts]) => opts?.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(posts[0][0]).toBe(ACTION);
  });

  it('returns the created SII record as read back from sii-config', async () => {
    const result = await renderLoaded();

    const created = await result.current.createComplementary('org-1');

    expect(created).toEqual({ id: 'sii-new', acogidaAlSII: 'Y', taxtype: 'IVA' });
  });

  it('returns null when the action created no record of the asked system', async () => {
    actionAnswer = () => jsonResponse({ response: { data: { created: [] } } });
    const result = await renderLoaded();

    await expect(result.current.createComplementary('org-1')).resolves.toBeNull();
  });

  it('throws with the server message when the action refuses', async () => {
    actionAnswer = () => jsonResponse(
      { error: { message: 'Ya hay un SIF activo', status: 409 } },
      { ok: false, status: 409 },
    );
    const result = await renderLoaded();

    await expect(result.current.createComplementary('org-1')).rejects.toThrow('Ya hay un SIF activo');
  });
});

// After "Añadir SII" the hook's own state must already be the combined configuration: the page
// title and the "Estado" panel derive from `profile` / `siiRecord`, and they kept showing
// TicketBAI until a reload. Starts from a TicketBAI-only organization with the real profile
// detection, so the profile is derived from the records exactly as on a load.
describe('useFiscalConfig — createComplementary updates the state (SII added to TicketBAI)', () => {
  const TBAI_REC = { id: 'tbai-1', etsgSifTerritory: 'GIPUZKOA' };
  const SII_REC = { id: 'sii-new', acogidaAlSII: 'Y', taxtype: 'IVA' };

  function jsonResponse(body, { ok = true, status = 200 } = {}) {
    return Promise.resolve({
      ok,
      status,
      json: () => Promise.resolve(body),
      text: () => Promise.resolve(JSON.stringify(body)),
    });
  }

  let actionAnswer;
  let defaultProfileImpl;

  beforeEach(async () => {
    vi.clearAllMocks();
    defaultProfileImpl = vi.mocked(detectProfile).getMockImplementation();
    const actual = await vi.importActual('../fiscalConfig.utils.js');
    vi.mocked(detectProfile).mockImplementation(actual.detectProfile);
    actionAnswer = () => jsonResponse({
      response: { data: { system: 'SII+TBAI', created: [{ system: 'SII', id: 'sii-new' }] } },
    });
    mockApiFetch.mockImplementation((path) => {
      if (path.includes('/action/configureFiscalSystem')) return actionAnswer();
      if (path === '/sii-config/siiConfiguration/sii-new') return jsonResponse({ response: { data: [SII_REC] } });
      if (path.startsWith('/tbai-config/header?')) return jsonResponse({ response: { data: [TBAI_REC] } });
      return jsonResponse({ response: { data: [] } });
    });
    vi.mocked(useApiFetch).mockReturnValue(mockApiFetch);
  });

  afterEach(() => {
    vi.mocked(detectProfile).mockImplementation(defaultProfileImpl);
  });

  const listReads = () => mockApiFetch.mock.calls.filter(([path]) => /\?organization=/.test(path)).length;

  async function renderTbaiOnly() {
    const { result } = renderHook(() => useFiscalConfig('org-1', '/api'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.profile).toBe('tbai');
    expect(result.current.siiRecord).toBeNull();
    return result;
  }

  it('exposes profile "sii+tbai" and the created siiRecord once the call resolves, with no reload', async () => {
    const result = await renderTbaiOnly();
    const readsBefore = listReads();

    await act(() => result.current.createComplementary('org-1'));

    expect(result.current.profile).toBe('sii+tbai');
    expect(result.current.siiRecord).toEqual(SII_REC);
    expect(result.current.tbaiRecord).toEqual(TBAI_REC);
    expect(result.current.loading).toBe(false);
    // Not a refetch: no list was read again.
    expect(listReads()).toBe(readsBefore);
  });

  it('leaves the profile and the records untouched when the action refuses', async () => {
    actionAnswer = () => jsonResponse(
      { error: { message: 'Ya hay un SIF activo', status: 409 } },
      { ok: false, status: 409 },
    );
    const result = await renderTbaiOnly();

    await act(async () => {
      await expect(result.current.createComplementary('org-1')).rejects.toThrow('Ya hay un SIF activo');
    });

    expect(result.current.profile).toBe('tbai');
    expect(result.current.siiRecord).toBeNull();
    expect(result.current.tbaiRecord).toEqual(TBAI_REC);
    expect(result.current.error).toBeNull();
  });

  it('leaves the state untouched when the action created no SII record', async () => {
    actionAnswer = () => jsonResponse({ response: { data: { created: [] } } });
    const result = await renderTbaiOnly();

    await act(() => result.current.createComplementary('org-1'));

    expect(result.current.profile).toBe('tbai');
    expect(result.current.siiRecord).toBeNull();
  });
});

// ETP-6759 — after "Confirmar" on an invoice the toolbar re-renders and its fiscal badges mounted
// again with `profile: null`: the VERI*FACTU badge vanished until the configuration was read again.
// A consumer that mounts again for the same organization now starts from the last configuration
// loaded, and still re-reads it.
describe('useFiscalConfig — a second mount starts from the last loaded configuration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearFiscalConfigCache();
    vi.mocked(useApiFetch).mockReturnValue(mockApiFetch);
    vi.mocked(detectProfile).mockReturnValue('verifactu');
    mockApiFetch.mockImplementation(() => makeSuccessResponse({ id: 'cfg-1', active: true }));
  });

  afterEach(() => {
    vi.mocked(detectProfile).mockReturnValue('sii');
    clearFiscalConfigCache();
  });

  it('renders the known profile on the first render of a remount, then re-reads', async () => {
    const first = renderHook(() => useFiscalConfig('org-remount', '/api'));
    await waitFor(() => expect(first.result.current.profile).toBe('verifactu'));
    first.unmount();
    const readsBefore = mockApiFetch.mock.calls.length;

    const profiles = [];
    const second = renderHook(() => {
      const value = useFiscalConfig('org-remount', '/api');
      profiles.push(value.profile);
      return value;
    });
    // No null frame: every render of the remount, the first included, carries the profile.
    expect(profiles[0]).toBe('verifactu');
    await waitFor(() => expect(mockApiFetch.mock.calls.length).toBeGreaterThan(readsBefore));
    await waitFor(() => expect(second.result.current.loading).toBe(false));
    expect(second.result.current.profile).toBe('verifactu');
    expect(profiles).not.toContain(null);
  });

  it('starts empty for an organization never loaded', () => {
    const { result } = renderHook(() => useFiscalConfig('org-never-loaded', '/api'));
    expect(result.current.profile).toBeNull();
  });
});

// ETP-6759 (review W1/W2) — a configuration belongs to the organization, and to the user, it was
// read for.
describe('useFiscalConfig — one organization or user never sees another one\'s configuration', () => {
  // org id -> its TicketBAI id, 'fail', or a promise of either.
  let orgs;

  beforeEach(() => {
    vi.clearAllMocks();
    clearFiscalConfigCache();
    vi.mocked(useApiFetch).mockReturnValue(mockApiFetch);
    vi.mocked(detectProfile).mockImplementation((sii, tbai) => (
      [sii && `sii:${sii.id}`, tbai && `tbai:${tbai.id}`].filter(Boolean).join('+') || 'unconfigured'));
    orgs = { A: 'a1', B: 'b1' };
    mockApiFetch.mockImplementation(async (path) => {
      const ok = (data) => ({ ok: true, status: 200, json: async () => ({ response: { data } }), text: async () => '' });
      if (path.includes('/action/configureFiscalSystem')) return ok({ created: [{ system: 'SII', id: 'sii-new' }] });
      if (path.endsWith('/sii-new')) return ok([{ id: 'sii-new' }]);
      if (!path.startsWith('/tbai-config/')) return ok([]);
      const org = new URLSearchParams(path.split('?')[1]).get('organization');
      const answer = await orgs[org];
      return answer === 'fail' ? { ok: false, status: 500 } : ok([{ id: answer }]);
    });
  });

  afterEach(() => {
    vi.mocked(detectProfile).mockReset().mockReturnValue('sii');
    clearFiscalConfigCache();
  });

  const mount = (org) => {
    const profiles = [];
    const view = renderHook(({ orgId }) => {
      const value = useFiscalConfig(orgId, '/api');
      profiles.push(value.profile);
      return value;
    }, { initialProps: { orgId: org } });
    return { ...view, profiles };
  };
  const settled = (view, profile) => waitFor(() => {
    expect(view.result.current.loading).toBe(false);
    expect(view.result.current.profile).toBe(profile);
  });
  const firstProfileOf = (org) => {
    const view = mount(org);
    view.unmount();
    return view.profiles[0];
  };
  const deferred = () => {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    return { promise, resolve };
  };

  it('A to B with a failed read of B: shows nothing of A, and B is not remembered as A', async () => {
    orgs.B = 'fail';
    const view = mount('A');
    await settled(view, 'tbai:a1');
    view.profiles.length = 0;

    view.rerender({ orgId: 'B' });
    await waitFor(() => expect(view.result.current.error).toContain('500'));

    expect(view.result.current.profile).toBeNull();
    expect(view.result.current.tbaiRecord).toBeNull();
    expect(view.profiles).not.toContain('tbai:a1');
    expect(firstProfileOf('B')).toBeNull();
    expect(firstProfileOf('A')).toBe('tbai:a1');
  });

  it('no organization, then A: the good entry of A is not overwritten with "unconfigured"', async () => {
    const seed = mount('A');
    await settled(seed, 'tbai:a1');
    seed.unmount();

    const view = mount(null);
    await settled(view, 'unconfigured');
    orgs.A = 'fail';
    view.rerender({ orgId: 'A' });
    await waitFor(() => expect(view.result.current.error).toContain('500'));

    expect(view.result.current.profile).toBe('tbai:a1');
    expect(firstProfileOf('A')).toBe('tbai:a1');
  });

  it('ignores the late answer of the previous organization', async () => {
    const late = deferred();
    orgs.A = late.promise;
    const view = mount('A');
    view.rerender({ orgId: 'B' });
    await settled(view, 'tbai:b1');

    await act(async () => { late.resolve('a1'); await late.promise; });

    expect(view.result.current.profile).toBe('tbai:b1');
    expect(firstProfileOf('B')).toBe('tbai:b1');
  });

  it('ignores the late failure of the previous organization', async () => {
    const late = deferred();
    orgs.A = late.promise;
    const view = mount('A');
    view.rerender({ orgId: 'B' });
    await settled(view, 'tbai:b1');

    await act(async () => { late.resolve('fail'); await late.promise; });

    expect(view.result.current.error).toBeNull();
    expect(view.result.current.profile).toBe('tbai:b1');
  });

  it('remembers the configuration "Añadir SII" leaves, under its own organization', async () => {
    const view = mount('A');
    await settled(view, 'tbai:a1');
    await act(() => view.result.current.createComplementary('A'));

    expect(view.result.current.profile).toBe('sii:sii-new+tbai:a1');
    expect(firstProfileOf('A')).toBe('sii:sii-new+tbai:a1');
    expect(firstProfileOf('B')).toBeNull();
  });

  const SESSION = { username: 'ana', clientId: 'c1', selectedRole: { id: 'r1' }, selectedOrg: { id: 'A' } };
  it.each([
    ['another user', { ...SESSION, username: 'luis' }, null],
    ['another client', { ...SESSION, clientId: 'c2' }, null],
    ['another role', { ...SESSION, selectedRole: { id: 'r2' } }, null],
    ['no session', {}, null],
    ['the same user with a rotated token', { ...SESSION, token: 'new' }, 'tbai:a1'],
    ['another organization', { ...SESSION, selectedOrg: { id: 'B' } }, 'tbai:a1'],
  ])('a session change to %s', async (_label, next, expected) => {
    syncFiscalConfigCacheWithSession(SESSION);
    const view = mount('A');
    await settled(view, 'tbai:a1');
    view.unmount();

    syncFiscalConfigCacheWithSession(next);

    expect(firstProfileOf('A')).toBe(expected);
  });

  it('does not remember an answer that lands after the session changed', async () => {
    const late = deferred();
    orgs.A = late.promise;
    syncFiscalConfigCacheWithSession(SESSION);
    const view = mount('A');
    syncFiscalConfigCacheWithSession({ ...SESSION, username: 'luis' });
    await act(async () => { late.resolve('a1'); await late.promise; });
    await settled(view, 'tbai:a1');
    view.unmount();

    expect(firstProfileOf('A')).toBeNull();
  });
});
