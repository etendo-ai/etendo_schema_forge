#!/usr/bin/env node
/**
 * Mini CLI for the feature-flags panel (https://flags.jc.proxy.vpn.etendo.cloud).
 *
 * The panel sits behind Tinyauth (Google login). `login` is an OAuth-style authorization
 * code with PKCE driven by the panel itself: the browser (already signed in) approves the
 * CLI, and the panel issues an 8 h access token plus a 30-day refresh token. They live in
 * ~/.config/etendo-flags/session.json (dir 700, file 600, outside the repo) and renew by
 * themselves; every other command calls the panel's JSON API with `Authorization: Bearer`
 * — the same endpoints the web UI uses. Accounts listed in FF_READ_ONLY_USERS on the panel
 * can read but every write answers 403.
 *
 * Rollout model (same as the UI): a flag has a stage (off|alpha|beta|ga), an
 * environment and two rings (alpha, beta) of emails and @groups. Editing the
 * stage or rings only changes the panel's desired state; `apply` pushes it to
 * Datadog, after showing the plan.
 *
 * Usage: node cli/src/flags-panel.js help   (or: make flags ARGS="help")
 */

import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const BASE = process.env.ETENDO_FLAGS_URL || 'https://flags.jc.proxy.vpn.etendo.cloud';
const SESSION_DIR = process.env.ETENDO_FLAGS_CONFIG_DIR || path.join(os.homedir(), '.config', 'etendo-flags');
const SESSION_FILE = path.join(SESSION_DIR, 'session.json');
const STAGES = ['off', 'alpha', 'beta', 'ga'];
const RINGS = ['alpha', 'beta'];

const HELP = `flags-panel — read and edit the feature-flags panel

  login                         Sign in: approve the CLI in your browser (the code comes back by
                                itself, or paste it here if the browser is on another machine;
                                the paste prompt only shows in an interactive terminal).
                                The session renews itself; you should not need this again
  logout                        Revoke the session in the panel and forget it locally
  whoami                        Signed-in user, role (write | read-only), session expiry and the
                                GitHub owner used by --mine

  list [filters] [--json]       List flags
      --mine                    Flags I own OR whose alpha/beta audience includes me
      --owner <github>          Owner (GitHub login)
      --member <email>          Email in the alpha/beta audience (groups resolved)
      --team <team>             Team
      --stage <off|alpha|beta|ga|unmanaged>
      --search <text>           Substring of key or description
  show <key> [--json]           Detail: owner, team, stage, rings, sync, recent history

  stage <key> <off|alpha|beta|ga>
  ring <key> <alpha|beta> add|rm <email|@group>...
  env <key> <environment>       Target environment (Production, Experimental)
  owner <key> <github>  |  team <key> <team>  |  type <key> <type>
  create <key> [--team <team>] [--env Production,Experimental] --yes
                                Create in Datadog a flag that is in flags-registry.json but not in
                                Datadog yet, in its safe state: the code's default for everyone, no
                                rules. Nobody sees a change until a ring is applied. Without --yes
                                it only says what it would create
  plan <key>                    What apply would change in Datadog
  apply <key> --yes [--force]   Push the desired state to Datadog, then verify it with check
                                (--force is required when someone loses access)
  check <key> [--email a,b] [--env production]
                                Ask Datadog's flag CDN what each ring member (and you, or
                                --email) really gets; exit 2 when it differs from the panel.
                                --env defaults to the flag's rollout environment, else production.
                                check/apply read the SPA's Datadog client token with gh (GitHub
                                Actions variables); see ETENDO_FLAGS_DD_* below

  comms <key> [--json]          Message versions, sends, and the testers not notified yet
  comms <key> save --subject <s> --body-file <file.md> [--channel email|release-notes]
                                Save a new version (Markdown body), based on the latest one
  comms <key> draft [--instructions <text>] [--channel email|release-notes]
                                Ask the panel's AI for a new version
  comms <key> preview [--version N]
                                Render a version to an HTML file, as recipients will see it
  notify <key> [--version N] [--emails a,b] --yes [--force]
                                Email the stage's testers not notified yet (or only --emails);
                                a release-notes version is published. Without --yes it only
                                lists the recipients. --force is needed while the stage is not
                                applied in Datadog yet
  notify <key> --test [<email>] Send a test of the version to yourself (or to email) right
                                away, like the panel's test button; testers are not counted

  docs <key> [--json]           Pages of help.etendo.ai that document the flag, suggested pages
                                and documentation PRs
  docs <key> search <text>      etendo-docs pages not linked yet, by title or path
  docs <key> link <path> --yes  Open a PR in etendo-docs that declares the flag in that page
                                (frontmatter features); without --yes it only says what it would do
  docs <key> draft --area <area> [--instructions <text>] [--out <file.md>]
                                Ask the panel's AI for a new page; writes the Markdown to a file
                                and prints the suggested path. Publishes nothing
  docs <key> preview --file <file.md>
                                Render a page to an HTML file
  docs <key> propose --path <path.md> --file <file.md> --yes
                                Open a PR in etendo-docs with that new page; nothing is published
                                until the PR is reviewed and merged

  debt [--team <team>] [--owner <github>] [--mine] [--json]
                                Technical debt of the flags as the panel scores it, worst first:
                                grade A-E, points, estimated hours, weeks of interest, state, TTL
                                and signals (ttl-overdue, no-docs, ...), plus the totals
  debt <key> [--json]           One flag: what its points come from, hours, signals, docs

  prompts list [--json]        List functional prompts and their status
  prompts show <action> [--json]
                               Print the effective prompt for an action
  prompts set <action> --file <path>
                               Save a functional prompt from a text file
  prompts reset <action> --yes  Restore the default prompt

  raw <METHOD> <path> [json]    Call any panel endpoint, e.g. raw GET /api/kpis

Read-only accounts (FF_READ_ONLY_USERS in the panel) can use every reading command; commands that
change something fail with "Read-only account". Not signed in: run login. "Cannot reach": check
the URL (ETENDO_FLAGS_URL / ETENDO_MONITOR_URL) and that the service is up.

Environment: ETENDO_FLAGS_URL (panel URL), ETENDO_FLAGS_OWNER (GitHub login for --mine;
default: \`gh api user\`), ETENDO_FLAGS_NO_BROWSER=1 (login: only print the URL),
ETENDO_FLAGS_CONFIG_DIR (where session.json lives; default ~/.config/etendo-flags),
ETENDO_FLAGS_DD_CLIENT_TOKEN / ETENDO_FLAGS_DD_APPLICATION_ID / ETENDO_FLAGS_DD_SITE (check/apply:
override the Datadog client credentials otherwise read via gh; site default datadoghq.eu).`;

// ---------- session & HTTP ----------
// The session is an access token (8 h) plus a refresh token (30 days, rotated on every use) that the
// panel issued after the browser approval in `login`. Nothing about Tinyauth is stored here.

const REFRESH_MARGIN_MS = 5 * 60_000;
const LOGIN_TIMEOUT_MS = 5 * 60_000;
const LOGIN_HINT = 'Run: make flags ARGS=login';

/** The stored session, or `null` (also for the cookie-based file an older CLI wrote). */
function readSession() {
  try {
    const s = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
    return s.access_token && s.refresh_token ? s : null;
  } catch (e) {
    if (e.code === 'ENOENT' || e instanceof SyntaxError) return null;
    throw e;
  }
}

/** Atomic write, dir 0700, file 0600: the file holds live credentials. */
function writeSession(s) {
  fs.mkdirSync(SESSION_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${SESSION_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, SESSION_FILE);
}

const clearSession = () => fs.rmSync(SESSION_FILE, { force: true });

function sessionFromToken(t, base) {
  return {
    access_token: t.access_token,
    refresh_token: t.refresh_token,
    expires_at: Date.now() + t.expires_in * 1000,
    email: t.email,
    role: t.role,
    base,
  };
}

/** Why a request to `base` never got an answer: a wrong URL or a service that is down. */
function unreachable(base, e) {
  const why = e?.cause?.code || e?.cause?.message || e?.message || 'unknown error';
  fail(`Cannot reach ${base} (${why}). Check the URL (ETENDO_FLAGS_URL for the panel, ETENDO_MONITOR_URL for the monitor) and that the service is up.`);
}

/** Runs `fn` while holding a lock file, so two CLI processes never rotate the same refresh token. */
async function withSessionLock(fn) {
  const lock = `${SESSION_FILE}.lock`;
  fs.mkdirSync(SESSION_DIR, { recursive: true, mode: 0o700 });
  for (let waited = 0; ; waited += 100) {
    try {
      fs.closeSync(fs.openSync(lock, 'wx', 0o600));
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let age = 0;
      try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch { /* released meanwhile */ }
      if (age > 30_000 || waited >= 15_000) fs.rmSync(lock, { force: true }); // a crashed process left it
      else await new Promise((r) => setTimeout(r, 100));
    }
  }
  try { return await fn(); } finally { fs.rmSync(lock, { force: true }); }
}

/** POST /api/cli/token on the panel. Returns `{ status, json }`; a dead network ends the command. */
async function tokenCall(base, body) {
  let res;
  try {
    res = await fetch(`${base}/api/cli/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch (e) {
    unreachable(base, e);
  }
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

/**
 * Trades the refresh token for a new pair and stores it. `stale` is the session that just failed
 * (expired, or answered 401): when another process already rotated it, that newer session is used.
 */
async function refreshSession(stale) {
  return withSessionLock(async () => {
    const cur = readSession();
    if (!cur) fail(`No session. ${LOGIN_HINT}`);
    if (cur.access_token !== stale.access_token) return cur;
    const { status, json } = await tokenCall(cur.base, { grant_type: 'refresh_token', refresh_token: cur.refresh_token });
    if (status === 400 || status === 401) {
      clearSession();
      fail(`The panel rejected the session (${json.error || status}): it was revoked or expired. ${LOGIN_HINT}`);
    }
    if (status < 200 || status >= 300) fail(`Could not renew the session: ${status} ${json.error || ''}`.trim());
    const next = sessionFromToken(json, cur.base);
    writeSession(next);
    return next;
  });
}

/** The session to use now: refreshed when it expires within 5 minutes. */
async function freshSession() {
  let s = readSession();
  if (!s) fail(`No session. ${LOGIN_HINT}`);
  if (s.base !== BASE) fail(`The stored session is for ${s.base}, but ETENDO_FLAGS_URL is ${BASE}. ${LOGIN_HINT}`);
  if (s.expires_at - Date.now() < REFRESH_MARGIN_MS) s = await refreshSession(s);
  return s;
}

/**
 * One call to the panel, or to another app that accepts the panel's CLI tokens (the bot monitor).
 * Renews the session first when needed, and once after a 401 before giving up.
 */
export async function request(base, method, url, data) {
  let s = await freshSession();
  const send = () => fetch(base + url, {
    method,
    headers: { authorization: `Bearer ${s.access_token}`, ...(data ? { 'content-type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
    redirect: 'manual',
  }).catch((e) => unreachable(base, e));
  let res = await send();
  if (res.status === 401) {
    s = await refreshSession(s);
    res = await send();
  }
  if (res.status === 401) fail(`The panel rejected the session (401). ${LOGIN_HINT}`);
  if (res.status >= 300 && res.status < 400) {
    fail(base === BASE
      ? `${base} redirected to the web login instead of accepting the CLI token: the gateway (Caddyfile) does not let Bearer calls through yet. See etendo-feature-flags README, "Access and CLI login".`
      : `${base} redirected to its login: that app does not accept the panel's CLI tokens (${method} ${url}).`);
  }
  const text = await res.text();
  let json = {};
  if (text) {
    try { json = JSON.parse(text); } catch { if (res.ok) fail(`${method} ${url} → unexpected non-JSON answer from ${base}.`); }
  }
  if (res.status === 403 && json.error === 'read-only account') {
    fail(`Read-only account${s.email ? ` (${s.email})` : ''}: ${method} ${url} changes data, which this account cannot do.`);
  }
  if (!res.ok) fail(`${method} ${url} → ${res.status}: ${json.error || json.message || res.statusText}`);
  return json;
}
const api = (method, url, data) => request(BASE, method, url, data);

// ---------- login ----------

const b64url = (buf) => Buffer.from(buf).toString('base64url');
/** An error to print as a plain message (no stack trace). */
const expected = (msg) => Object.assign(new Error(msg), { expected: true });

/** A PKCE verifier and its S256 challenge (RFC 7636). */
export function pkcePair() {
  const verifier = b64url(crypto.randomBytes(32));
  return { verifier, challenge: b64url(crypto.createHash('sha256').update(verifier).digest()) };
}

/**
 * What a request to the local listener means: `{ status, body, code?, error? }`. Anything that is not
 * a well-formed `/callback` with our `state` is refused and the login keeps waiting.
 */
export function callbackResult(reqUrl, state) {
  const u = new URL(reqUrl, 'http://127.0.0.1');
  if (u.pathname !== '/callback') return { status: 404, body: 'Not found' };
  if (u.searchParams.get('state') !== state) return { status: 400, body: 'Invalid state. Start the login again from the terminal.' };
  if (u.searchParams.get('error')) return { status: 400, body: 'The approval was refused.', error: u.searchParams.get('error') };
  const code = u.searchParams.get('code');
  if (!code) return { status: 400, body: 'Missing code.' };
  return { status: 200, body: 'Signed in. You can close this tab and go back to the terminal.', code };
}

/** A pasted line: the bare code, or the whole callback URL (its `state` must then match). */
export function pastedCode(line, state) {
  const text = String(line || '').trim();
  if (!/^https?:\/\//i.test(text)) return text || null;
  try {
    const u = new URL(text);
    return u.searchParams.get('state') === state ? u.searchParams.get('code') : null;
  } catch { return null; }
}

function openBrowser(url) {
  if (process.env.ETENDO_FLAGS_NO_BROWSER) return;
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {}); // no browser here: the printed URL and the pasted code still work
    child.unref();
  } catch { /* same */ }
}

/**
 * One login path: the browser opens the panel's approval page, and the code comes back either through
 * the local callback or pasted in this terminal (when stdin is a TTY). Whichever arrives first wins.
 */
async function login() {
  const { verifier, challenge } = pkcePair();
  const state = b64url(crypto.randomBytes(16));
  const server = http.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const redirectUri = `http://127.0.0.1:${server.address().port}/callback`;
  const authorizeUrl = `${BASE}/cli/authorize?${new URLSearchParams({ code_challenge: challenge, code_challenge_method: 'S256', state, redirect_uri: redirectUri })}`;
  const paste = process.stdin.isTTY;

  let rl;
  let timer;
  let onSigint;
  const cleanup = () => {
    clearTimeout(timer);
    rl?.close();
    process.off('SIGINT', onSigint);
    server.close();
    server.closeIdleConnections?.();
    setTimeout(() => server.closeAllConnections?.(), 500).unref(); // let the browser finish reading its page
  };
  const code = await new Promise((resolve, reject) => {
    onSigint = () => reject(expected('Login cancelled.'));
    process.on('SIGINT', onSigint);
    timer = setTimeout(() => reject(expected('Timed out after 5 minutes waiting for the approval.')), LOGIN_TIMEOUT_MS);
    server.on('request', (req, res) => {
      const r = callbackResult(req.url, state);
      res.writeHead(r.status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      res.end(r.body);
      if (r.error) reject(expected(`Login refused in the browser (${r.error}).`));
      else if (r.code) resolve(r.code);
    });
    console.log(`Approve the login in your browser (opening it now). If it does not open, visit:\n\n  ${authorizeUrl}\n`);
    if (paste) {
      console.log('Browser on another machine? Approve there, press "Copy code for the terminal" and paste it here.');
      rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'code> ' });
      rl.on('SIGINT', onSigint);
      rl.on('line', (line) => {
        const c = pastedCode(line, state);
        if (c) resolve(c);
        else { console.log('That is not a valid code. Paste the code shown by the panel.'); rl.prompt(); }
      });
      rl.prompt();
    }
    openBrowser(authorizeUrl);
  }).finally(cleanup);

  const { status, json } = await tokenCall(BASE, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri });
  if (status !== 200) fail(`The panel refused the code (${json.error || status}). Run login again.`);
  writeSession(sessionFromToken(json, BASE));
  console.log(`Signed in as ${json.email} (${json.role}). Session saved to ${SESSION_FILE}; it renews itself.`);
}

/** Revokes the session on the panel (best effort) and forgets it locally. */
async function logout() {
  const s = readSession();
  if (!s) return console.log('No session.');
  let revoked = false;
  try {
    const res = await fetch(`${s.base}/api/cli/logout`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refresh_token: s.refresh_token }) });
    revoked = res.ok;
  } catch { /* offline: the local copy is still removed */ }
  clearSession();
  return console.log(revoked ? 'Signed out; the session was revoked in the panel.' : 'Local session removed, but the panel could not be reached to revoke it (it still expires by itself).');
}

// ---------- identity ----------

/** The signed-in user as the panel sees them: `{ email, name, role }` (name only when the gateway sent it). */
export async function signedInUser() {
  const w = await api('GET', '/api/whoami');
  return { email: (w.email || '').toLowerCase(), name: w.name || '', role: w.role };
}

/** The GitHub login behind --mine: ETENDO_FLAGS_OWNER, else `gh api user`, else empty. */
function githubOwner() {
  if (process.env.ETENDO_FLAGS_OWNER) return process.env.ETENDO_FLAGS_OWNER;
  try {
    return execFileSync('gh', ['api', 'user', '-q', '.login'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { return ''; /* gh missing or not logged in: --mine falls back to audience only */ }
}

async function me() {
  return { ...(await signedInUser()), owner: githubOwner() };
}

/** `whoami`: who the panel thinks I am, my role, the GitHub owner for --mine and the session's life. */
async function whoami() {
  const w = await api('GET', '/api/whoami');
  const s = readSession();
  return print({ ...w, owner: githubOwner(), panel: BASE, sessionExpires: s ? new Date(s.expires_at).toISOString() : null });
}

// ---------- reading ----------

const stageOf = (f) => f.rollout?.stage || 'unmanaged';
const audienceOf = (f, ring) => (f.audience?.[ring] || []).map((e) => e.toLowerCase());
/** The panel's beta audience is cumulative (it includes alpha); this returns each ring's own people. */
const ringPeople = (f, ring) => {
  const people = audienceOf(f, ring);
  if (ring === 'alpha') return people;
  const alpha = new Set(audienceOf(f, 'alpha'));
  return people.filter((e) => !alpha.has(e));
};

/** Why a flag concerns `who`: 'owner' and/or the ring ('alpha' or 'beta') that includes them. */
export function rolesFor(f, who) {
  const roles = [];
  if (who.owner && (f.owner || '').toLowerCase() === who.owner.toLowerCase()) roles.push('owner');
  for (const ring of RINGS) if (who.email && ringPeople(f, ring).includes(who.email)) roles.push(ring);
  return roles;
}

export function filterFlags(flags, opts, who) {
  const q = opts.search?.toLowerCase();
  return flags.filter((f) => {
    if (opts.mine && rolesFor(f, who).length === 0) return false;
    if (opts.owner && (f.owner || '').toLowerCase() !== opts.owner.toLowerCase()) return false;
    if (opts.member && !RINGS.some((r) => audienceOf(f, r).includes(opts.member.toLowerCase()))) return false;
    if (opts.team && !(f.teams || []).includes(opts.team)) return false;
    if (opts.stage && stageOf(f) !== opts.stage) return false;
    if (q && !`${f.key} ${f.description || ''}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

function table(rows, headers) {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i] ?? '').length)));
  const line = (cells) => cells.map((c, i) => String(c ?? '').padEnd(widths[i])).join('  ').trimEnd();
  console.log(line(headers));
  console.log(line(widths.map((w) => '-'.repeat(w))));
  rows.forEach((r) => console.log(line(r)));
}

const syncOf = (f) => (!f.rollout ? '' : f.sync?.state === 'applied' ? 'applied' : 'pending');
/** What applying a pending flag would remove, as the panel computes it (sync.impact). */
export function impactOf(f) {
  const i = f.sync?.state === 'pending' && f.sync.impact;
  if (!i) return '';
  return [
    i.loseAll ? 'everyone loses' : i.lose ? `${i.lose} lose` : '',
    i.rulesLost ? `${i.rulesLost} rule(s) removed` : '',
    i.gainAll ? 'everyone gains' : '',
  ].filter(Boolean).join(', ');
}
/** Datadog distribution channel: SERVER = backend only, CLIENT = front only, ALL = both. */
const channelOf = (f) => ({ SERVER: 'backend', CLIENT: 'front' })[f.channel] || '';

async function list(opts) {
  const state = await api('GET', '/api/state');
  const who = opts.mine ? await me() : {};
  if (opts.mine && !who.owner) console.error('warning: GitHub login unknown (set ETENDO_FLAGS_OWNER); --mine matches audience only');
  const flags = filterFlags(state.flags, opts, who);
  if (opts.json) return print(flags);
  const headers = ['KEY', 'STAGE', 'SYNC', 'OWNER', 'TEAM', 'α', 'β', 'ONLY', ...(opts.mine ? ['MINE'] : []), 'TTL', 'APPLY WOULD'];
  table(flags.map((f) => [
    f.key, stageOf(f), syncOf(f), f.owner || '', (f.teams || []).join(','),
    ringPeople(f, 'alpha').length, ringPeople(f, 'beta').length, channelOf(f),
    ...(opts.mine ? [rolesFor(f, who).join(',')] : []), f.ttl || '', impactOf(f),
  ]), headers);
  console.log(`\n${flags.length} of ${state.flags.length} flags`);
}

async function findFlag(key) {
  const state = await api('GET', '/api/state');
  const f = state.flags.find((x) => x.key === key);
  if (!f) fail(`Unknown flag "${key}". Try: list --search ${key}`);
  return { f, state };
}

async function show(key, opts) {
  const { f, state } = await findFlag(key);
  const history = state.state.flags?.[key]?.history || [];
  if (opts.json) return print({ ...f, history });
  const r = f.rollout;
  console.log(`${f.key}${f.unregistered ? '  (not in flags-registry.json)' : ''}`);
  if (f.description) console.log(`  ${f.description}`);
  console.log(`  owner ${f.owner || '-'} · team ${(f.teams || []).join(',') || '-'} · type ${state.state.types?.[key] || '-'} · jira ${f.jira || '-'} · ttl ${f.ttl || '-'}`);
  console.log(`  stage ${stageOf(f)}${r ? ` · env ${r.environment} · sync ${syncOf(f)}` : ''}${channelOf(f) ? ` · ${channelOf(f)} only` : ''}`);
  if (impactOf(f)) console.log(`  ⚠ apply would: ${impactOf(f)}`);
  for (const ring of RINGS) {
    if (!r) break;
    const groups = r[ring].groups.map((g) => `@${g}`);
    console.log(`  ${ring}: ${[...groups, ...r[ring].emails].join(', ') || '-'}  (${ringPeople(f, ring).length} people)`);
  }
  for (const env of f.environments || []) {
    console.log(`  datadog ${env.name}: ${env.everyone ? 'everyone' : `${env.emails} emails`}, ${env.otherRules} other rules`);
  }
  if (history.length) {
    console.log('  history:');
    for (const h of history.slice(-5)) {
      console.log(`    ${h.at.slice(0, 16).replace('T', ' ')} ${h.by} ${h.event}${h.from ? ` ${h.from}→${h.to}` : h.to ? ` →${h.to}` : ''}`);
    }
  }
}

// ---------- writing ----------

/** Body for PUT /api/flags/:key — the UI always sends the whole rollout. */
function rolloutBody(r) {
  return {
    environment: r.environment,
    alpha: { groups: [...r.alpha.groups], emails: [...r.alpha.emails] },
    beta: { groups: [...r.beta.groups], emails: [...r.beta.emails] },
  };
}

async function editRollout(key, mutate) {
  const { f } = await findFlag(key);
  const r = f.rollout || { environment: 'Production', alpha: { groups: [], emails: [] }, beta: { groups: [], emails: [] } };
  const body = rolloutBody(r);
  mutate(body);
  await api('PUT', `/api/flags/${key}`, body);
  console.log(`${key}: saved (not applied — run: plan ${key} / apply ${key} --yes)`);
}

export function applyRingChange(body, ring, op, items) {
  for (const item of items) {
    const isGroup = item.startsWith('@');
    const list = body[ring][isGroup ? 'groups' : 'emails'];
    const value = isGroup ? item.slice(1) : item.toLowerCase();
    const i = list.findIndex((x) => x.toLowerCase() === value.toLowerCase());
    if (op === 'add' && i === -1) list.push(value);
    if (op === 'rm' && i !== -1) list.splice(i, 1);
  }
}

async function plan(key) {
  const p = await api('GET', `/api/flags/${key}/plan`);
  const d = p.diff;
  console.log(`${key} → ${p.environment} (status ${p.status}${p.requiresApproval ? ', requires approval' : ''}${p.defaultIsTrue ? ', DEFAULT IS TRUE' : ''})`);
  if (d.everyoneAfter && !d.everyoneBefore) console.log('  gain: EVERYONE');
  else console.log(`  gain (${d.gain.length}): ${d.gain.join(', ') || '-'}`);
  if (d.everyoneBefore && !d.everyoneAfter) console.log('  lose: EVERYONE');
  else console.log(`  lose (${d.lose.length}): ${d.lose.join(', ') || '-'}`);
  if (d.unmanagedRulesLost.length) console.log(`  rules removed: ${d.unmanagedRulesLost.join('; ')}`);
  const risky = (d.everyoneBefore && !d.everyoneAfter) || d.lose.length > 0 || d.unmanagedRulesLost.length > 0;
  return { risky };
}

async function apply(key, opts) {
  const { risky } = await plan(key);
  if (!opts.yes) return console.log('\nDry run. Re-run with --yes to apply.');
  if (risky && !opts.force) fail('Someone loses access or a rule is removed. Re-run with --yes --force to confirm.');
  const r = await api('POST', `/api/flags/${key}/apply`);
  if (r.pendingApproval) return console.log('Submitted: pending approval in Datadog (nothing to verify yet).');
  console.log('Applied in the panel. Verifying what Datadog serves…\n');
  // Datadog's assignment CDN can lag the API: poll before calling it a mismatch.
  for (let attempt = 1; ; attempt++) {
    const quiet = attempt < VERIFY_ATTEMPTS;
    const { mismatches } = await check(key, { ...opts, quiet, strict: true });
    if (!mismatches) return undefined;
    if (!quiet) return process.exit(2);
    await new Promise((res) => setTimeout(res, VERIFY_DELAY_MS));
  }
}

const PANEL_REGISTRY_HINT = 'The panel reads flags-registry.json from its own schema_forge checkout:'
  + ' when the key is already on origin/main, that checkout is behind. Ask the panel owner to update it,'
  + ' or create the flag by hand in Datadog Feature Flags (boolean, the code default, no rules).';

/** Creates in Datadog a registered flag Datadog does not have yet, in the safe state the panel uses. */
async function create(key, opts) {
  const state = await api('GET', '/api/state');
  const f = state.flags.find((x) => x.key === key);
  if (!f) fail(`"${key}" is not in the panel. ${PANEL_REGISTRY_HINT}`);
  if (f.inDatadog) return console.log(`${key} already exists in Datadog: nothing to create.`);
  if (f.unregistered) fail(`${key} is not in the panel's flags-registry.json: register it there first.`);
  if (!f.boolean) fail(`${key} is not a boolean flag: create it in Datadog by hand.`);
  const environments = (opts.env || 'Production,Experimental').split(',').map((e) => e.trim()).filter(Boolean);
  const team = opts.team || f.teams?.[0] || null;
  console.log(`${key}: create in Datadog, boolean, default = the code default, no rules`);
  console.log(`  enabled in: ${environments.join(', ')} · team: ${team || '-'}`);
  if (!opts.yes) return console.log('\nDry run. Re-run with --yes to create it.');
  const r = await api('POST', `/api/flags/${key}/datadog`, { environments, ...(team ? { team } : {}) });
  return console.log(`Created (id ${r.id}), enabled in ${(r.environments || []).join(', ') || 'no environment'}.`);
}

// ---------- communication ----------
// Same endpoints as the panel's "Communication" tab: versioned messages per flag, one email per
// tester (sent by the panel's Gmail), and a "release-notes" channel that publishes to Novedades.

const CHANNELS = ['email', 'release-notes'];

/** The version to act on: `--version N`, else the latest. `undefined` when there is none. */
export function pickVersion(comms, n) {
  const versions = comms.versions || [];
  if (n === undefined) return versions.at(-1);
  return versions.find((v) => v.version === Number(n));
}

/**
 * The version a new one of `channel` is based on: the latest of that same communication. The
 * panel refuses a base from another one ("invalid base version"), e.g. a release note after the
 * alpha/beta emails. `null` when the channel has none yet.
 */
export function baseVersion(comms, channel) {
  const same = (comms.versions || []).filter((v) => (v.communication ?? v.channel) === channel);
  return same.at(-1)?.version ?? null;
}

/** Who a notify emails: the stage's testers not notified yet, optionally narrowed to `emails`. */
export function notifyTargets(recipients, emails) {
  const pending = (recipients?.pending || []).map((e) => e.toLowerCase());
  if (!emails?.length) return { to: pending, unknown: [] };
  const wanted = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  return { to: wanted.filter((e) => pending.includes(e)), unknown: wanted.filter((e) => !pending.includes(e)) };
}

const sendsOf = (c, version) => (c.sends || []).filter((s) => s.version === version);

function printComms(key, c) {
  console.log(`${key} · recipients stage ${c.recipients?.stage || '-'}`);
  console.log('versions:');
  if (!c.versions?.length) console.log('  - (none yet: comms <key> draft, or comms <key> save)');
  for (const v of c.versions || []) {
    const sends = sendsOf(c, v.version);
    const sent = sends.filter((s) => !s.test).reduce((n, s) => n + (s.sent?.length || 0), 0);
    const tests = sends.filter((s) => s.test).length;
    const published = sends.some((s) => s.published);
    console.log(`  v${v.version} ${v.at.slice(0, 10)} ${v.channel} [${v.stage}] ${v.source || '-'} by ${v.by || '-'} · ${published ? 'published' : `${sent} sent${tests ? `, ${tests} test(s)` : ''}`}`);
    console.log(`      ${v.subject || '(no subject)'}`);
  }
  const rc = c.recipients || { all: [], pending: [] };
  console.log(`testers (${rc.stage}): ${rc.all.length}, not notified yet: ${rc.pending.length}`);
  if (rc.pending.length) console.log(`  ${rc.pending.join(', ')}`);
}

async function comms(key, sub, opts) {
  const commsPath = `/api/flags/${key}/comms`;
  const c = await api('GET', commsPath);
  const latest = pickVersion(c);
  const channel = opts.channel || latest?.channel || 'email';
  need(CHANNELS.includes(channel), `--channel ${CHANNELS.join('|')}`);
  switch (sub) {
    case undefined:
      return opts.json ? print(c) : printComms(key, c);
    case 'save': {
      need(opts['body-file'] && (opts.subject || channel === 'release-notes'), 'comms <key> save --subject <s> --body-file <file.md> [--channel email|release-notes]');
      const body = fs.readFileSync(opts['body-file'], 'utf8');
      await api('POST', commsPath, { channel, subject: opts.subject || '', body, basedOn: baseVersion(c, channel) });
      const v = pickVersion(await api('GET', commsPath));
      return console.log(`${key}: saved v${v.version} (${v.channel}). Next: comms ${key} preview, then notify ${key}`);
    }
    case 'draft': {
      await api('POST', `${commsPath}/generate`, { channel, instructions: opts.instructions || '', basedOn: baseVersion(c, channel) });
      const v = pickVersion(await api('GET', commsPath));
      console.log(`${key}: AI drafted v${v.version} (${v.channel}). Review it before notifying.\n`);
      return console.log(`Subject: ${v.subject}\n\n${v.body}`);
    }
    case 'preview': {
      const v = pickVersion(c, opts.version);
      if (!v) fail(`No version ${opts.version ?? ''} for ${key}.`);
      const { html } = await api('POST', '/api/comms/render', { subject: v.subject, body: v.body, channel: v.channel, flag: key });
      const file = path.join(os.tmpdir(), `flags-${key}-v${v.version}.html`);
      fs.writeFileSync(file, html);
      return console.log(file);
    }
    default:
      return fail(`Unknown comms action "${sub}" (save | draft | preview).`);
  }
}

async function prompts(sub, args, opts) {
  const [action] = args;
  if (sub === 'list') {
    need(args.length === 0, 'prompts list [--json]');
    const { prompts: catalog } = await api('GET', '/api/prompts');
    return opts.json ? print(catalog) : table(catalog.map((item) => [item.id, item.customized ? 'customized' : 'default']), ['ACTION', 'STATUS']);
  }
  need(['show', 'set', 'reset'].includes(sub) && args.length === 1 && /^[a-z-]+$/.test(action || ''),
    'prompts list | show <action> | set <action> --file <path> | reset <action> --yes');
  const endpoint = `/api/prompts/${action}`;
  if (sub === 'show') {
    const result = await api('GET', endpoint);
    return opts.json ? print(result) : console.log(result.prompt);
  }
  if (sub === 'set') {
    need(opts.file, 'prompts set <action> --file <path>');
    await api('PUT', endpoint, { prompt: fs.readFileSync(opts.file, 'utf8') });
    return console.log(`${action}: saved`);
  }
  need(opts.yes, 'prompts reset <action> --yes');
  await api('PUT', endpoint, { prompt: null });
  return console.log(`${action}: default restored`);
}

async function notify(key, opts) {
  const { f } = await findFlag(key);
  const c = await api('GET', `/api/flags/${key}/comms`);
  const v = pickVersion(c, opts.version);
  if (!v) fail(`No saved version for ${key}${opts.version ? ` (v${opts.version})` : ''}. Run: comms ${key} draft, or comms ${key} save`);
  const dry = () => console.log('\nDry run. Re-run with --yes to send.');
  const report = (r) => {
    console.log(`sent ${r.sent.length}: ${r.sent.join(', ') || '-'}`);
    if (r.failed.length) fail(`failed ${r.failed.length}: ${r.failed.map((x) => `${x.email || x.to || '?'} (${x.error})`).join(', ')}`);
  };
  if (v.channel === 'release-notes') {
    console.log(`Publish v${v.version} "${v.subject}" in Novedades.`);
    if (!opts.yes) return dry();
    await api('POST', `/api/flags/${key}/comms/notify`, { version: v.version });
    return console.log('Published.');
  }
  if (opts.test) {
    // Like the panel's test button: one copy, no confirmation, nobody is marked as notified.
    const to = opts.test === true ? (await me()).email : opts.test;
    if (!to) fail('Signed-in email unknown: pass --test <email>.');
    console.log(`Test send of v${v.version} "${v.subject}" to ${to}.`);
    return report(await api('POST', `/api/flags/${key}/comms/notify`, { version: v.version, test: to }));
  }
  const rc = c.recipients || {};
  if (!RINGS.includes(rc.stage)) fail('Only Alpha or Beta testers are notified. At GA publish a release-notes version instead.');
  if (f.sync?.state === 'pending' && !opts.force) {
    fail(`${key} is pending in the panel: testers may not have access yet. Run apply ${key} --yes first, or notify with --force.`);
  }
  const { to, unknown } = notifyTargets(rc, opts.emails?.split(','));
  if (unknown.length) fail(`Not ${rc.stage} testers waiting for this message: ${unknown.join(', ')}`);
  if (!to.length) return console.log(`Every ${rc.stage} tester was already notified.`);
  console.log(`Email v${v.version} "${v.subject}" to ${to.length} ${rc.stage} tester(s), one email each:\n  ${to.join(', ')}`);
  if (!opts.yes) return dry();
  return report(await api('POST', `/api/flags/${key}/comms/notify`, { version: v.version, emails: to }));
}

// ---------- documentation ----------
// Same endpoints as the panel's "Documentation" tab. A help.etendo.ai page documents a flag when
// its frontmatter lists it under `features`. Linking a page or proposing a new one opens a PR in
// etendo-docs; nothing is published until that PR is reviewed and merged.

const normalizeSearch = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** etendo-docs pages not linked to the flag yet whose title or path holds every word of `query` (accents ignored). */
export function searchDocs(docs, query) {
  const linked = new Set((docs.pages || []).map((p) => p.path));
  const words = normalizeSearch(query).split(/\s+/).filter(Boolean);
  return (docs.all || [])
    .filter((p) => !linked.has(p.path))
    .filter((p) => {
      const text = normalizeSearch(`${p.title || ''} ${p.path}`);
      return words.every((w) => text.includes(w));
    });
}

/** The page `rel` names among etendo-docs' pages, or why it cannot be linked. */
export function linkablePage(docs, rel) {
  if ((docs.pages || []).some((p) => p.path === rel)) return { error: `${rel} already documents this flag.` };
  const page = (docs.all || []).find((p) => p.path === rel);
  return page ? { page } : { error: `No etendo-docs page ${rel}. Find one with: docs <key> search <text>` };
}

function printDocs(key, d) {
  console.log(`${key} · documentation (help.etendo.ai)`);
  console.log('pages:');
  if (!d.pages?.length) {
    console.log('  - none: the flag counts as documentation debt and customer emails cannot link a guide');
  }
  for (const p of d.pages || []) {
    console.log(`  - ${p.title || p.path}${p.updatedAt ? ` · updated ${String(p.updatedAt).slice(0, 10)}` : ''}`);
    console.log(`      ${p.path}${p.url ? `  ${p.url}` : ''}`);
  }
  if (d.suggestions?.length) {
    console.log('suggested:');
    for (const s of d.suggestions) {
      console.log(`  - ${s.title || s.path} [${s.source || '-'}]${s.reason ? ` — ${s.reason}` : ''}`);
      console.log(`      ${s.path}`);
    }
  }
  if (d.prs?.length) {
    console.log('documentation PRs:');
    for (const p of d.prs) console.log(`  - ${p.title}  ${p.url}  (${p.by || '-'}, ${String(p.at || '').slice(0, 10)})`);
  }
  console.log(`A page documents ${d.feature || key} when its frontmatter has features: [${d.feature || key}].`);
  console.log(`Next: docs ${key} search <text> · docs ${key} link <path> --yes · docs ${key} draft --area <area>`);
}

async function docs(key, sub, rest, opts) {
  const docsPath = `/api/flags/${key}/docs`;
  const d = await api('GET', docsPath);
  switch (sub) {
    case undefined:
      return opts.json ? print(d) : printDocs(key, d);
    case 'search': {
      need(rest.length, 'docs <key> search <text>');
      const found = searchDocs(d, rest.join(' '));
      if (!found.length) return console.log(`No unlinked page matches "${rest.join(' ')}".`);
      for (const p of found.slice(0, 30)) console.log(`${p.path}\n    ${p.title || ''}`);
      return found.length > 30 ? console.log(`… ${found.length - 30} more: narrow the search`) : undefined;
    }
    case 'link': {
      need(rest[0], 'docs <key> link <path> --yes');
      const { page, error } = linkablePage(d, rest[0]);
      if (error) fail(error);
      console.log(`Open a PR in etendo-docs that adds features: [${d.feature || key}] to ${page.path} (${page.title || '-'}).`);
      if (!opts.yes) return console.log('\nDry run. Re-run with --yes to open the PR.');
      const r = await api('POST', `${docsPath}/link`, { path: page.path });
      return console.log(`PR opened: ${r.url}`);
    }
    case 'draft': {
      need(opts.area, `docs <key> draft --area <area> [--instructions <text>] [--out <file.md>]\nareas: ${(d.areas || []).join(', ')}`);
      if (!(d.areas || []).includes(opts.area)) fail(`Unknown area "${opts.area}". Areas: ${(d.areas || []).join(', ')}`);
      const dr = await api('POST', `${docsPath}/draft`, { area: opts.area, instructions: opts.instructions || '' });
      const file = opts.out || path.join(os.tmpdir(), `flags-${key}-doc.md`);
      fs.writeFileSync(file, dr.markdown || '');
      console.log(`Draft written to ${file}\nSuggested path: ${dr.path}`);
      return console.log(`Review and edit it, then: docs ${key} preview --file ${file} · docs ${key} propose --path ${dr.path} --file ${file} --yes`);
    }
    case 'preview': {
      need(opts.file, 'docs <key> preview --file <file.md>');
      const { html } = await api('POST', '/api/docs/render', { markdown: fs.readFileSync(opts.file, 'utf8') });
      const file = path.join(os.tmpdir(), `flags-${key}-doc.html`);
      fs.writeFileSync(file, html);
      return console.log(file);
    }
    case 'propose': {
      need(opts.path && opts.file, 'docs <key> propose --path <path.md> --file <file.md> --yes');
      need(opts.path.endsWith('.md'), '--path must name a Markdown page (…/page.md)');
      if ((d.all || []).some((p) => p.path === opts.path)) fail(`${opts.path} already exists: link it with docs ${key} link ${opts.path}`);
      const markdown = fs.readFileSync(opts.file, 'utf8');
      console.log(`Open a PR in etendo-docs with the new page ${opts.path} (${markdown.length} characters from ${opts.file}).`);
      if (!opts.yes) return console.log('\nDry run. Re-run with --yes to open the PR.');
      const r = await api('POST', `${docsPath}/propose`, { path: opts.path, markdown });
      return console.log(`PR opened: ${r.url}`);
    }
    default:
      return fail(`Unknown docs action "${sub}" (search | link | draft | preview | propose).`);
  }
}

// ---------- technical debt ----------
// The panel's debt view (GET /api/debt): what each flag costs to keep, scored from how much code
// it touches, its tests and coverage, its lifecycle (TTL, age), deferred decisions and docs.

/** The flags' debt filtered like `list` (team; owner, or --mine as the GitHub owner), worst first. */
export function debtRows(debt, opts = {}, who = {}) {
  const owner = (opts.owner || (opts.mine ? who.owner : '') || '').toLowerCase();
  return (debt.flags || [])
    .filter((f) => !opts.team || (f.teams || []).includes(opts.team))
    .filter((f) => !owner || (f.owner || '').toLowerCase() === owner)
    .sort((a, b) => (b.score?.total ?? 0) - (a.score?.total ?? 0) || a.key.localeCompare(b.key));
}

/** One signal as text: its id, severity and whatever measure it carries (weeks, age, ...). */
export function signalText(s) {
  const extra = Object.entries(s).filter(([k]) => !['id', 'severity'].includes(k)).map(([k, v]) => `${k} ${v}`);
  return `${s.id}${s.severity ? ` (${s.severity})` : ''}${extra.length ? `: ${extra.join(', ')}` : ''}`;
}

function printDebtFlag(f) {
  const sc = f.score || {};
  console.log(`${f.key} · grade ${f.grade || '-'} · ${sc.total ?? 0} points · ~${f.hours ?? '?'} h to retire${f.range ? ` (${f.range.join('-')})` : ''} · ${f.readiness || '-'}`);
  console.log(`  owner ${f.owner || '-'} · team ${(f.teams || []).join(',') || '-'} · type ${f.type || '-'}${f.typeSource ? ` (${f.typeSource})` : ''} · jira ${f.jira || '-'}`);
  console.log(`  born ${f.born || '-'} · ${f.age ?? '?'} days old (expected life ${f.expectedLife ?? '?'}) · ttl ${f.ttl || '-'}${f.permanent ? ' · permanent' : ''}`);
  console.log(`  points: ${['touch', 'tests', 'coverage', 'lifecycle', 'deferred', 'docs'].map((k) => `${k} ${sc[k] ?? 0}`).join(' · ')}`);
  if (f.interestWeeks) console.log(`  interest: ${f.interestHours ?? 0} h over ${f.interestWeeks} week(s)`);
  console.log('  signals:');
  if (!f.signals?.length) console.log('    - none');
  for (const s of f.signals || []) console.log(`    - ${signalText(s)}`);
  console.log(`  docs: ${f.docs?.length ? f.docs.length + ' page(s)' : 'none'}${f.docsRequired ? '' : ' (not required for its type)'}`);
  if (f.transparencyMissing?.length) console.log(`  transparency ${f.transparency}% · missing: ${f.transparencyMissing.join(', ')}`);
}

async function debt(key, opts) {
  const d = await api('GET', '/api/debt');
  if (key) {
    const f = (d.flags || []).find((x) => x.key === key);
    if (!f) fail(`No debt data for ${key}: the panel scores only the flags it knows.`);
    return opts.json ? print(f) : printDebtFlag(f);
  }
  const who = opts.mine ? await me() : {};
  if (opts.mine && !who.owner) fail('GitHub login unknown: set ETENDO_FLAGS_OWNER to use --mine.');
  const rows = debtRows(d, opts, who);
  if (opts.json) return print({ summary: d.summary, flags: rows });
  const s = d.summary || {};
  console.log(`${s.flags ?? rows.length} flags · ${s.healthyPct ?? '?'}% healthy · ${s.points ?? '?'} points · ~${s.hours ?? '?'} h to retire · ${s.interestHours ?? 0} h of interest · grades ${Object.entries(s.grades || {}).map(([g, n]) => `${g}:${n}`).join(' ')}\n`);
  return table(rows.map((f) => [
    f.key, f.grade || '-', f.score?.total ?? '', f.hours ?? '', f.interestWeeks ? `${f.interestWeeks}w` : '',
    f.readiness || '', f.ttl || '', f.owner || '', (f.signals || []).map((x) => x.id).join(','),
  ]), ['KEY', 'GRADE', 'POINTS', 'HOURS', 'INTEREST', 'STATE', 'TTL', 'OWNER', 'SIGNALS']);
}

// ---------- Datadog verification ----------
// Asks Datadog's flag CDN — the same precompute-assignments call the SPA makes —
// what each person actually gets. Independent of the panel: it proves an apply
// reached Datadog, and a mismatch is concrete feedback for the panel.

const VERIFY_ATTEMPTS = 6;
const VERIFY_DELAY_MS = 10_000;
const GH_REPO = 'etendo-ai/etendo_schema_forge';

/** gh args that read Actions variable `name`; `gh api` works on every gh version, unlike `gh variable get`. */
export function ghVariableArgs(name) {
  return ['api', `repos/${GH_REPO}/actions/variables/${name}`, '--jq', '.value'];
}

function ghVariable(name) {
  try {
    return execFileSync('gh', ghVariableArgs(name), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

const ddClients = new Map();
/** Public browser credentials of the SPA build for `ddEnv` (GitHub Actions variables, not secrets). */
function datadogClient(ddEnv) {
  if (ddClients.has(ddEnv)) return ddClients.get(ddEnv);
  const suffix = ddEnv.toUpperCase();
  const client = {
    token: process.env.ETENDO_FLAGS_DD_CLIENT_TOKEN || ghVariable(`VITE_DATADOG_CLIENT_TOKEN_${suffix}`),
    appId: process.env.ETENDO_FLAGS_DD_APPLICATION_ID || ghVariable(`VITE_DATADOG_APPLICATION_ID_${suffix}`),
    site: process.env.ETENDO_FLAGS_DD_SITE || ghVariable('VITE_DATADOG_SITE') || 'datadoghq.eu',
  };
  if (!client.token) fail(`No Datadog client token for ${ddEnv}: set ETENDO_FLAGS_DD_CLIENT_TOKEN or log in with gh (reads ${GH_REPO} variables).`);
  ddClients.set(ddEnv, client);
  return client;
}

/** What Datadog serves `email` for `key` in `ddEnv`, built like the SPA's buildEvaluationContext. */
async function datadogAssignment(ddEnv, key, email) {
  const { token, appId, site } = datadogClient(ddEnv);
  const res = await fetch(`https://preview.ff-cdn.${site}/precompute-assignments?dd_env=${encodeURIComponent(ddEnv)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/vnd.api+json', 'dd-client-token': token, ...(appId ? { 'dd-application-id': appId } : {}) },
    body: JSON.stringify({ data: { type: 'precompute-assignments-request', attributes: {
      env: { dd_env: ddEnv },
      source: { sdk_name: 'browser', sdk_version: '2.1.0' },
      subject: { targeting_key: email, targeting_attributes: { targetingKey: email, email, Email: email } },
    } } }),
  });
  if (!res.ok) fail(`Datadog precompute-assignments ${ddEnv} → ${res.status} ${await res.text()}`);
  const flag = (await res.json()).data?.attributes?.flags?.[key];
  return flag ? { value: flag.variationValue, allocation: flag.allocationKey } : { value: undefined, allocation: '(flag not served)' };
}

/** Who the panel says must get the flag at its current stage. `null` = everyone. */
export function expectedAudience(f) {
  const stage = stageOf(f);
  if (stage === 'ga') return null;
  if (stage === 'alpha') return new Set(audienceOf(f, 'alpha'));
  if (stage === 'beta') return new Set(audienceOf(f, 'beta'));
  return new Set();
}

async function check(key, opts) {
  const { f } = await findFlag(key);
  if (f.channel === 'SERVER') {
    // Datadog keeps backend-only flags out of client SDKs, so the CDN cannot answer for them.
    console.log(`${key} is backend only (channel SERVER): Datadog's client CDN does not serve it, so check cannot verify it.`);
    return { mismatches: 0 };
  }
  const ddEnv = (opts.env || f.rollout?.environment || 'Production').toLowerCase();
  const expected = expectedAudience(f);
  const emails = new Set([...audienceOf(f, 'beta'), ...audienceOf(f, 'alpha')]);
  if (opts.email) opts.email.split(',').forEach((e) => emails.add(e.trim().toLowerCase()));
  else emails.add((await me()).email);
  // A pending flag's desired state has not been pushed yet: a gap is expected, not a defect.
  // apply passes strict, since right after an apply nothing may be left unserved.
  const pending = syncOf(f) === 'pending' && !opts.strict;
  const rows = [];
  let mismatches = 0;
  for (const email of emails) {
    const got = await datadogAssignment(ddEnv, key, email);
    const want = expected === null || expected.has(email);
    // Only "should have it and does not" is a mismatch: an unmanaged rule (e.g. a domain regex) may grant more.
    const bad = want && got.value !== true;
    if (bad && !pending) mismatches++;
    let status = 'ok';
    if (bad) status = pending ? 'not applied' : 'MISMATCH';
    else if (got.value === true && !want) status = 'extra rule';
    rows.push([email, want ? 'on' : '-', String(got.value), got.allocation, status]);
  }
  if (opts.quiet && mismatches) return { mismatches };
  if (opts.json) print(rows.map(([email, want, got, allocation, status]) => ({ email, want, got, allocation, status })));
  else {
    console.log(`${key} · stage ${stageOf(f)} · sync ${syncOf(f) || '-'} · dd_env ${ddEnv}`);
    table(rows, ['EMAIL', 'PANEL', 'DATADOG', 'ALLOCATION', 'STATUS']);
    if (mismatches) console.log(`\n${mismatches} mismatch(es): the panel expects access Datadog does not serve.`);
    else if (pending && rows.some((r) => r[4] === 'not applied')) console.log('\nPending in the panel: Datadog still serves the previous state (run apply).');
    else console.log('\nDatadog matches the panel.');
  }
  return { mismatches };
}

// ---------- entry ----------

function fail(msg) {
  console.error(msg);
  process.exit(1);
}
const print = (x) => console.log(JSON.stringify(x, null, 2));

/** Flags that take a value only when one follows (`--test` alone means "to me"). */
const OPTIONAL_VALUE = ['test'];

export function parse(argv) {
  const pos = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const name = a.slice(2);
    const next = argv[i + 1];
    if (['mine', 'json', 'yes', 'force'].includes(name)) opts[name] = true;
    else if (OPTIONAL_VALUE.includes(name) && (next === undefined || next.startsWith('--'))) opts[name] = true;
    else {
      if (next === undefined) fail(`--${name} needs a value`);
      opts[name] = argv[++i];
    }
  }
  return { pos, opts };
}

function need(cond, usage) {
  if (!cond) fail(`usage: ${usage}`);
}

async function main() {
  const { pos: [cmd, ...args], opts } = parse(process.argv.slice(2));
  switch (cmd) {
    case 'login': return login();
    case 'logout': return logout();
    case 'whoami': return whoami();
    case 'list': case 'ls':
      need(!opts.stage || [...STAGES, 'unmanaged'].includes(opts.stage), 'list --stage off|alpha|beta|ga|unmanaged');
      return list(opts);
    case 'show':
      need(args[0], 'show <key>');
      return show(args[0], opts);
    case 'stage':
      need(args[0] && STAGES.includes(args[1]), 'stage <key> <off|alpha|beta|ga>');
      await api('POST', `/api/flags/${args[0]}/stage`, { stage: args[1] });
      return console.log(`${args[0]}: stage ${args[1]} (not applied — run: plan ${args[0]} / apply ${args[0]} --yes)`);
    case 'ring': {
      const [key, ring, op, ...items] = args;
      need(key && RINGS.includes(ring) && ['add', 'rm'].includes(op) && items.length, 'ring <key> <alpha|beta> add|rm <email|@group>...');
      return editRollout(key, (body) => applyRingChange(body, ring, op, items));
    }
    case 'env':
      need(args[0] && args[1], 'env <key> <environment>');
      return editRollout(args[0], (body) => { body.environment = args[1]; });
    case 'owner': case 'team': case 'type':
      need(args[0] && args[1], `${cmd} <key> <value>`);
      await api('PUT', `/api/flags/${args[0]}/${cmd}`, { [cmd]: args[1] });
      return console.log(`${args[0]}: ${cmd} = ${args[1]}`);
    case 'create':
      need(args[0], 'create <key> [--team <team>] [--env Production,Experimental] --yes');
      return create(args[0], opts);
    case 'check': {
      need(args[0], 'check <key> [--email a,b] [--env production]');
      const { mismatches } = await check(args[0], opts);
      return mismatches ? process.exit(2) : undefined;
    }
    case 'plan':
      need(args[0], 'plan <key>');
      await plan(args[0]);
      return undefined;
    case 'apply':
      need(args[0], 'apply <key> --yes [--force]');
      return apply(args[0], opts);
    case 'comms':
      need(args[0], 'comms <key> [save|draft|preview]');
      return comms(args[0], args[1], opts);
    case 'prompts': return prompts(args[0] || 'list', args.slice(1), opts);
    case 'notify':
      need(args[0], 'notify <key> [--version N] [--emails a,b] [--test [<email>]] --yes [--force]');
      return notify(args[0], opts);
    case 'docs':
      need(args[0], 'docs <key> [search|link|draft|preview|propose]');
      return docs(args[0], args[1], args.slice(2), opts);
    case 'debt':
      return debt(args[0], opts);
    case 'raw': {
      const [method, url, json] = args;
      need(method && url?.startsWith('/'), 'raw <METHOD> </path> [json]');
      return print(await api(method.toUpperCase(), url, json ? JSON.parse(json) : undefined));
    }
    case undefined: case 'help': case '-h': case '--help':
      return console.log(HELP);
    default:
      fail(`Unknown command "${cmd}".\n\n${HELP}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => fail(e.expected ? e.message : e.stack || e.message));
