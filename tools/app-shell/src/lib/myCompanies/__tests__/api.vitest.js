// @covers tools/app-shell/src/lib/myCompanies/api.js

import {
  COMPANY_ACTION_ERRORS,
  INVITATION_ANSWER_ERRORS,
  answerInvitation,
  fetchCompanyEnvironments,
  fetchMyInvitations,
  leaveCompany,
  renameCompany,
} from '../api.js';

const apiFetchMock = vi.fn();

vi.mock('@etendo-ai/app-shell-core/auth/api', () => ({
  apiFetch: (...args) => apiFetchMock(...args),
}));

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

beforeEach(() => {
  apiFetchMock.mockReset();
});

describe('fetchCompanyEnvironments', () => {
  it('asks for the opt-in details through the shared apiFetch with the given base', async () => {
    apiFetchMock.mockResolvedValue(jsonResponse(200, { environments: [{ clientId: 'a' }] }));

    const environments = await fetchCompanyEnvironments('/etendo');

    expect(environments).toEqual([{ clientId: 'a' }]);
    expect(apiFetchMock).toHaveBeenCalledWith('/sws/go/environments?details=true', { baseUrl: '/etendo' });
  });

  it('returns an empty list when the backend answers one', async () => {
    apiFetchMock.mockResolvedValue(jsonResponse(200, { environments: [] }));

    await expect(fetchCompanyEnvironments('')).resolves.toEqual([]);
  });

  it('rejects, instead of reading "no companies", when the body carries no environments array', async () => {
    apiFetchMock.mockResolvedValue(jsonResponse(200, { environments: null }));

    await expect(fetchCompanyEnvironments('')).rejects.toThrow(/Malformed response/);
  });

  it('rejects when the body is not JSON', async () => {
    apiFetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } });

    await expect(fetchCompanyEnvironments('')).rejects.toMatchObject({ status: 200 });
  });

  it('rejects with the HTTP status on a failed request', async () => {
    apiFetchMock.mockResolvedValue(jsonResponse(500, {}));

    await expect(fetchCompanyEnvironments('')).rejects.toMatchObject({ status: 500 });
  });
});

describe('fetchMyInvitations', () => {
  it('reads the account invitations', async () => {
    apiFetchMock.mockResolvedValue(jsonResponse(200, { invitations: [{ id: 'i-1' }] }));

    const invitations = await fetchMyInvitations('/etendo');

    expect(invitations).toEqual([{ id: 'i-1' }]);
    expect(apiFetchMock).toHaveBeenCalledWith('/sws/go/company-invitations/mine', { baseUrl: '/etendo' });
  });

  it('rejects when the body carries no invitations array', async () => {
    apiFetchMock.mockResolvedValue(jsonResponse(200, {}));

    await expect(fetchMyInvitations('')).rejects.toThrow(/Malformed response/);
  });

  it('rejects with the HTTP status on a failed request', async () => {
    apiFetchMock.mockResolvedValue(jsonResponse(403, {}));

    await expect(fetchMyInvitations('')).rejects.toMatchObject({ status: 403 });
  });
});

// ETP-6733 — answering an invitation from "Mis empresas".
describe('answerInvitation', () => {
  it.each([
    ['accept', '/sws/go/company-invitations/mine/accept'],
    ['decline', '/sws/go/company-invitations/mine/decline'],
  ])('posts the invitation id to the %s endpoint', async (answer, path) => {
    apiFetchMock.mockResolvedValue(jsonResponse(200, { status: 'success', clientName: 'Acme' }));

    const result = await answerInvitation('/etendo', 'i-1', answer);

    expect(result).toEqual({ status: 'success', clientName: 'Acme' });
    expect(apiFetchMock).toHaveBeenCalledWith(path, {
      method: 'POST',
      baseUrl: '/etendo',
      body: JSON.stringify({ invitationId: 'i-1' }),
    });
  });

  it.each(['INVITATION_CLOSED', 'EXPIRED_TOKEN'])(
    'reports %s as a closed invitation',
    async (code) => {
      apiFetchMock.mockResolvedValue(jsonResponse(400, { error: { code } }));

      await expect(answerInvitation('', 'i-1', 'accept')).rejects.toMatchObject({
        status: 400, code: INVITATION_ANSWER_ERRORS.closed,
      });
    },
  );

  it('keeps any other backend code as it came', async () => {
    apiFetchMock.mockResolvedValue(jsonResponse(404, { error: { code: 'INVITATION_NOT_FOUND' } }));

    await expect(answerInvitation('', 'i-1', 'decline')).rejects.toMatchObject({
      status: 404, code: INVITATION_ANSWER_ERRORS.notFound,
    });
  });

  it('rejects with the HTTP status when the error body is not JSON', async () => {
    apiFetchMock.mockResolvedValue({ ok: false, status: 502, json: async () => { throw new SyntaxError('bad'); } });

    await expect(answerInvitation('', 'i-1', 'accept')).rejects.toMatchObject({ status: 502 });
  });
});

describe('renameCompany / leaveCompany (ETP-6733)', () => {
  it('posts the rename with the company id and the name', async () => {
    apiFetchMock.mockResolvedValue(jsonResponse(200, { status: 'success', clientName: 'Acme Labs' }));

    await expect(renameCompany('/etendo', 'c-1', 'Acme Labs'))
      .resolves.toEqual({ status: 'success', clientName: 'Acme Labs' });
    expect(apiFetchMock).toHaveBeenCalledWith('/sws/go/companies/rename', {
      method: 'POST',
      baseUrl: '/etendo',
      body: JSON.stringify({ clientId: 'c-1', name: 'Acme Labs' }),
    });
  });

  it('posts the leave with the company id', async () => {
    apiFetchMock.mockResolvedValue(jsonResponse(200, { status: 'success' }));

    await leaveCompany('/etendo', 'c-1');

    expect(apiFetchMock).toHaveBeenCalledWith('/sws/go/companies/leave', {
      method: 'POST',
      baseUrl: '/etendo',
      body: JSON.stringify({ clientId: 'c-1' }),
    });
  });

  it('rejects with the status and the backend code', async () => {
    apiFetchMock.mockResolvedValue(jsonResponse(409, { error: { code: 'CLIENT_NAME_IN_USE' } }));

    await expect(renameCompany('', 'c-1', 'Taken'))
      .rejects.toMatchObject({ status: 409, code: COMPANY_ACTION_ERRORS.nameInUse });
  });
});
