// @covers tools/app-shell/src/pages/InviteAcceptancePage.jsx
/**
 * A second user of the admin's own client, with a NON-admin role, provisioned the way the product does it:
 *
 *   1. the admin creates the AD_User (`POST /sws/neo/user/user`), which mails a company invitation;
 *   2. the admin composes one of the fixed template roles onto the user's personal role
 *      (`POST /sws/neo/assignuserroles`, the webhook Settings › Users calls) — Sales by default: it reaches
 *      Contacts and Sales Order and not Settings, i.e. a "manual" role in the custom-fields sense;
 *   3. the invitee follows the link from the mail and creates its account (ETGO_Account with the same email).
 *
 * Needs the local email sink (E2E_EMAIL_SINK=1, backend pointed at it): `invitedUserPrecondition` says why a spec
 * must skip without it. `removeInvitedUser` deactivates the AD_User (the account row has no delete endpoint; an
 * inactive user reaches no environment, so the account is left with nothing to enter).
 */
import { expect } from '@playwright/test';
import { apiAuthHeaders } from './auth.js';
import { invitationLinkFromEmail, waitForEmail } from './email-sink.js';

const EMAIL_SINK_URL = process.env.E2E_EMAIL_SINK_URL || 'http://127.0.0.1:8025';

/** `null` when an invited user can be created here, otherwise the reason to skip. */
export async function invitedUserPrecondition(request) {
  try {
    const res = await request.get(`${EMAIL_SINK_URL}/health`, { timeout: 2_000 });
    if (res.ok()) return null;
  } catch { /* unreachable */ }
  return `no email sink at ${EMAIL_SINK_URL}: run with E2E_EMAIL_SINK=1 and the backend pointed at it (docs/e2e-testing-guide.md)`;
}

/** The NEO pseudo-spec bridge answers `{ result: "<json>" }`. */
function unwrapResult(body) {
  if (typeof body?.result === 'string') return JSON.parse(body.result);
  return body?.result && typeof body.result === 'object' ? body.result : body;
}

async function neoJson(page, method, path, data) {
  const headers = await apiAuthHeaders(page);
  const res = await page.request.fetch(path, {
    method, headers: data === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
    data: data === undefined ? undefined : JSON.stringify(data),
  });
  const text = await res.text();
  expect(res.ok(), `${method} ${path}: ${text.slice(0, 300)}`).toBe(true);
  return text ? JSON.parse(text) : null;
}

/**
 * Creates the invited user from the admin's logged-in `page` and accepts the invitation in a fresh context.
 * Answers `{ email, password, userId, roleId }`.
 */
export async function createInvitedUser(page, browser, { label = 'user', password, templateRole = /sales|ventas/i } = {}) {
  const email = `e2e-${label}-${Date.now()}@example.com`;
  const created = await neoJson(page, 'POST', '/sws/neo/user/user', { name: `E2E ${label}`, email });
  const userId = (created?.response?.data?.[0] ?? created?.data?.[0] ?? created?.user)?.id;
  expect(userId, 'created AD_User id').toEqual(expect.any(String));

  const templates = unwrapResult(await neoJson(page, 'GET', '/sws/neo/systemroletemplates'))?.roles ?? [];
  const template = templates.find((role) => templateRole.test(role.name ?? '')) ?? templates[0];
  expect(template?.id, 'a template role').toEqual(expect.any(String));
  const assigned = unwrapResult(await neoJson(page, 'POST',
    `/sws/neo/assignuserroles?UserId=${encodeURIComponent(userId)}&TemplateRoleIds=${encodeURIComponent(template.id)}`));
  expect(assigned?.success, JSON.stringify(assigned)).toBe(true);

  const mail = await waitForEmail(page.request, { recipient: email, template: 'custom', baseURL: EMAIL_SINK_URL, timeoutMs: 30_000 });
  const token = new URL(invitationLinkFromEmail(mail)).searchParams.get('token');
  const context = await browser.newContext({ baseURL: process.env.BASE_URL });
  try {
    const invitee = await context.newPage();
    await invitee.goto(`/invite?token=${encodeURIComponent(token)}`);
    await expect(invitee.getByTestId('invite-new-account')).toBeVisible({ timeout: 30_000 });
    await invitee.locator('#reg-name').fill(`E2E ${label}`);
    await invitee.locator('#reg-password').fill(password);
    await invitee.getByTestId('action-register-submit').click();
    await expect(invitee.getByTestId('invite-success-state')).toBeVisible({ timeout: 30_000 });
  } finally {
    await context.close();
  }
  return { email, password, userId, roleId: assigned.personalRoleId, templateRoleName: template.name };
}

/** Deactivates the invited AD_User (best effort, for teardown). */
export async function removeInvitedUser(page, userId) {
  if (!userId) return;
  const headers = await apiAuthHeaders(page);
  const read = await page.request.get(`/sws/neo/user/user/${userId}`, { headers });
  const row = read.ok() ? (await read.json())?.response?.data?.[0] : null;
  if (!row) return;
  await page.request.fetch(`/sws/neo/user/user/${userId}`, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    data: JSON.stringify({ id: userId, updated: row.updated, active: false }),
  });
}
