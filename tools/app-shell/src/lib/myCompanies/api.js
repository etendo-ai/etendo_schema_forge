import { apiFetch } from '@etendo-ai/app-shell-core/auth/api';

/*
 * ETP-5734 — the two account-level reads behind the "Mis empresas" page, and (ETP-6733) the two
 * writes that answer a pending invitation from it.
 *
 * All go through the shared `apiFetch`, which carries the active session credential and, for the
 * writes, the CSRF proof the cookie session requires. A 401 is left to `apiFetch`'s default
 * handling: the page lives inside the authenticated app, where a dead session means logging out,
 * not a page-local error state.
 *
 * The core subpath, never the `@/auth/api.js` barrel: the barrel re-exports `.jsx`, which plain
 * `node --test` cannot load.
 */

// Written out in full, never as `…/${action}`: the smoke test of the front release extracts the
// `/sws/go/` routes from the built bundle and calls them, and it can only check a whole route.
const INVITATION_ROUTES = Object.freeze({
  accept: '/sws/go/company-invitations/mine/accept',
  decline: '/sws/go/company-invitations/mine/decline',
});
const COMPANY_ROUTES = Object.freeze({
  rename: '/sws/go/companies/rename',
  leave: '/sws/go/companies/leave',
});

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function requestError(response) {
  const error = new Error(`Request failed with status ${response.status}`);
  error.status = response.status;
  return error;
}

/**
 * The list under `key`, or a rejection when a successful answer does not carry one. A 200 with an
 * HTML body (an SPA fallback or a proxy page) or without the array is not "no companies": reading
 * it as empty would show the empty state to an account that has companies, with no way to retry.
 */
async function readList(response, key) {
  if (!response.ok) throw requestError(response);
  const data = await readJson(response);
  if (!Array.isArray(data?.[key])) {
    const error = new Error(`Malformed response: missing ${key} array`);
    error.status = response.status;
    throw error;
  }
  return data[key];
}

/**
 * Lists the account's environments WITH the per-company details only this page needs
 * (`userCount`, `ownerName`, role fields). `details=true` is opt-in on the backend so the
 * environment list every app load reads stays cheap.
 *
 * @param {string} baseUrl backend context path (`/etendo`, or `''` at the domain root)
 * @returns {Promise<object[]>} one entry per company organization, as `/environments` returns them
 */
export async function fetchCompanyEnvironments(baseUrl) {
  const response = await apiFetch('/sws/go/environments?details=true', { baseUrl });
  return readList(response, 'environments');
}

/**
 * Lists the company invitations addressed to the signed-in account, whatever their status.
 *
 * @param {string} baseUrl backend context path
 * @returns {Promise<object[]>} the invitations as `/company-invitations/mine` returns them
 */
export async function fetchMyInvitations(baseUrl) {
  const response = await apiFetch('/sws/go/company-invitations/mine', { baseUrl });
  return readList(response, 'invitations');
}

/**
 * Backend codes an in-app answer can fail with, as `answerInvitation` rejects them in `error.code`.
 * `closed` covers every "this invitation is no longer open" refusal: expired, revoked or declined.
 */
export const INVITATION_ANSWER_ERRORS = Object.freeze({
  notFound: 'INVITATION_NOT_FOUND',
  closed: 'INVITATION_CLOSED',
  alreadyAccepted: 'INVITATION_ALREADY_ACCEPTED',
});

const CLOSED_INVITATION_CODES = new Set(['INVITATION_CLOSED', 'EXPIRED_TOKEN']);

/**
 * Accepts or declines, without the email link, an invitation addressed to the signed-in account
 * (ETP-6733). The invitation is named by the `id` that `fetchMyInvitations` lists.
 *
 * @param {string} baseUrl backend context path
 * @param {string} invitationId the invitation's id
 * @param {'accept'|'decline'} answer what to do with it
 * @returns {Promise<object>} the backend answer (`{ status: 'success', clientName }`)
 * @throws {Error} with `status` and `code` (one of `INVITATION_ANSWER_ERRORS`, or the raw backend
 *     code) when the backend refuses
 */
export async function answerInvitation(baseUrl, invitationId, answer) {
  const route = answer === 'accept' ? INVITATION_ROUTES.accept : INVITATION_ROUTES.decline;
  const response = await apiFetch(route, {
    method: 'POST',
    baseUrl,
    body: JSON.stringify({ invitationId }),
  });
  const data = await readJson(response);
  if (!response.ok) {
    const error = requestError(response);
    const code = data?.error?.code;
    error.code = CLOSED_INVITATION_CODES.has(code) ? INVITATION_ANSWER_ERRORS.closed : code;
    throw error;
  }
  return data;
}

/** ETP-6733 — the codes the backend refuses a rename or a leave with, as the page maps them. */
export const COMPANY_ACTION_ERRORS = Object.freeze({
  notFound: 'COMPANY_NOT_FOUND',
  notOwner: 'NOT_COMPANY_OWNER',
  nameRequired: 'COMPANY_NAME_REQUIRED',
  nameTooLong: 'COMPANY_NAME_TOO_LONG',
  nameInUse: 'CLIENT_NAME_IN_USE',
  ownerCannotLeave: 'OWNER_CANNOT_LEAVE',
  ownerUnknown: 'COMPANY_OWNER_UNKNOWN',
});

/** Longest company name the backend accepts (`AD_CLIENT.NAME`). */
export const MAX_COMPANY_NAME_LENGTH = 60;

async function postCompanyAction(baseUrl, route, payload) {
  const response = await apiFetch(route, {
    method: 'POST',
    baseUrl,
    body: JSON.stringify(payload),
  });
  const data = await readJson(response);
  if (!response.ok) {
    const error = requestError(response);
    error.code = data?.error?.code;
    throw error;
  }
  return data;
}

/**
 * Renames a company the signed-in account owns (ETP-6733).
 *
 * @param {string} baseUrl backend context path
 * @param {string} clientId the company
 * @param {string} name the new name
 * @returns {Promise<object>} `{ status: 'success', clientId, clientName }`
 * @throws {Error} with `status` and `code` (one of `COMPANY_ACTION_ERRORS`) when refused
 */
export function renameCompany(baseUrl, clientId, name) {
  return postCompanyAction(baseUrl, COMPANY_ROUTES.rename, { clientId, name });
}

/**
 * Leaves a company the signed-in account joined by invitation (ETP-6733). The owner cannot.
 *
 * @param {string} baseUrl backend context path
 * @param {string} clientId the company
 * @returns {Promise<object>} `{ status: 'success', clientId, clientName }`
 * @throws {Error} with `status` and `code` (one of `COMPANY_ACTION_ERRORS`) when refused
 */
export function leaveCompany(baseUrl, clientId) {
  return postCompanyAction(baseUrl, COMPANY_ROUTES.leave, { clientId });
}
