// @covers cli/src/flags-panel.js
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import {
  rolesFor,
  filterFlags,
  impactOf,
  applyRingChange,
  expectedAudience,
  pickVersion,
  baseVersion,
  notifyTargets,
  searchDocs,
  linkablePage,
  debtRows,
  signalText,
  parse,
  pkcePair,
  callbackResult,
  pastedCode,
  ghVariableArgs,
} from '../src/flags-panel.js';
import crypto from 'node:crypto';

/** A flag as GET /api/state returns it: `audience.beta` is cumulative (it includes alpha). */
function flag(overrides = {}) {
  return {
    key: 'sample-flag',
    owner: 'Alice',
    teams: ['plataforma'],
    description: 'Sample flag',
    rollout: { stage: 'alpha', environment: 'Production' },
    audience: { alpha: ['alice@etendo.ai'], beta: ['alice@etendo.ai', 'bob@etendo.ai'] },
    sync: { state: 'applied' },
    ...overrides,
  };
}

const emptyRings = () => ({
  environment: 'Production',
  alpha: { groups: [], emails: [] },
  beta: { groups: [], emails: [] },
});

describe('rolesFor', () => {
  it('matches the owner case-insensitively', () => {
    assert.deepEqual(rolesFor(flag(), { owner: 'alice' }), ['owner']);
  });

  it('puts an alpha member only in alpha, although the beta audience repeats them', () => {
    assert.deepEqual(rolesFor(flag(), { email: 'alice@etendo.ai' }), ['alpha']);
  });

  it('puts a beta-only member in beta', () => {
    assert.deepEqual(rolesFor(flag(), { email: 'bob@etendo.ai' }), ['beta']);
  });

  it('returns no role for someone unrelated', () => {
    assert.deepEqual(rolesFor(flag(), { owner: 'carol', email: 'carol@etendo.ai' }), []);
  });
});

describe('filterFlags', () => {
  const flags = [
    flag(),
    flag({ key: 'unmanaged-flag', owner: 'Carol', rollout: undefined, audience: {}, sync: undefined }),
    flag({ key: 'beta-flag', owner: 'Dave', rollout: { stage: 'beta' }, teams: ['finanzas'] }),
  ];
  const keys = (list) => list.map((f) => f.key);

  it('--mine keeps flags owned by or targeting the user', () => {
    const mine = filterFlags(flags, { mine: true }, { owner: 'carol', email: 'bob@etendo.ai' });
    assert.deepEqual(keys(mine), ['sample-flag', 'unmanaged-flag', 'beta-flag']);
    const none = filterFlags(flags, { mine: true }, { owner: 'zoe', email: 'zoe@etendo.ai' });
    assert.deepEqual(keys(none), []);
  });

  it('--stage unmanaged selects flags the panel does not roll out', () => {
    assert.deepEqual(keys(filterFlags(flags, { stage: 'unmanaged' }, {})), ['unmanaged-flag']);
  });

  it('--member, --team and --search narrow the list', () => {
    assert.deepEqual(keys(filterFlags(flags, { member: 'BOB@etendo.ai' }, {})), ['sample-flag', 'beta-flag']);
    assert.deepEqual(keys(filterFlags(flags, { team: 'finanzas' }, {})), ['beta-flag']);
    assert.deepEqual(keys(filterFlags(flags, { search: 'UNMANAGED' }, {})), ['unmanaged-flag']);
  });
});

describe('impactOf', () => {
  it('is empty for an applied flag, whatever the stale impact says', () => {
    assert.equal(impactOf(flag({ sync: { state: 'applied', impact: { lose: 3 } } })), '');
  });

  it('describes what applying a pending flag would remove or grant', () => {
    assert.equal(impactOf(flag({ sync: { state: 'pending', impact: { lose: 2, rulesLost: 1 } } })), '2 lose, 1 rule(s) removed');
    assert.equal(impactOf(flag({ sync: { state: 'pending', impact: { loseAll: true, lose: 9 } } })), 'everyone loses');
    assert.equal(impactOf(flag({ sync: { state: 'pending', impact: { gainAll: true } } })), 'everyone gains');
  });
});

describe('applyRingChange', () => {
  it('adds an @group to groups and an email, lowercased, to emails', () => {
    const body = emptyRings();
    applyRingChange(body, 'alpha', 'add', ['@salva', 'Someone@Etendo.ai']);
    assert.deepEqual(body.alpha, { groups: ['salva'], emails: ['someone@etendo.ai'] });
    assert.deepEqual(body.beta, { groups: [], emails: [] });
  });

  it('does not duplicate an entry that differs only in case', () => {
    const body = emptyRings();
    body.beta.emails.push('someone@etendo.ai');
    applyRingChange(body, 'beta', 'add', ['SOMEONE@etendo.ai']);
    assert.deepEqual(body.beta.emails, ['someone@etendo.ai']);
  });

  it('removes entries case-insensitively and ignores ones that are absent', () => {
    const body = emptyRings();
    body.alpha.groups.push('comite');
    body.alpha.emails.push('salva@skalo.ai', 'keep@etendo.ai');
    applyRingChange(body, 'alpha', 'rm', ['@COMITE', 'Salva@Skalo.ai', 'missing@etendo.ai']);
    assert.deepEqual(body.alpha, { groups: [], emails: ['keep@etendo.ai'] });
  });
});

describe('expectedAudience', () => {
  it('is null (everyone) for ga', () => {
    assert.equal(expectedAudience(flag({ rollout: { stage: 'ga' } })), null);
  });

  it('is the alpha ring for alpha and the cumulative audience for beta', () => {
    assert.deepEqual([...expectedAudience(flag())], ['alice@etendo.ai']);
    assert.deepEqual([...expectedAudience(flag({ rollout: { stage: 'beta' } }))].sort(), ['alice@etendo.ai', 'bob@etendo.ai']);
  });

  it('is nobody for off and for a flag the panel does not manage', () => {
    assert.equal(expectedAudience(flag({ rollout: { stage: 'off' } })).size, 0);
    assert.equal(expectedAudience(flag({ rollout: undefined })).size, 0);
  });
});

describe('pickVersion', () => {
  const comms = { versions: [{ version: 1, subject: 'first' }, { version: 2, subject: 'second' }] };

  it('defaults to the latest saved version', () => {
    assert.equal(pickVersion(comms).subject, 'second');
  });

  it('selects --version N, given as a string on the command line', () => {
    assert.equal(pickVersion(comms, '1').subject, 'first');
  });

  it('is undefined for an unknown version or a flag with no message yet', () => {
    assert.equal(pickVersion(comms, '7'), undefined);
    assert.equal(pickVersion({ versions: [] }), undefined);
  });
});

describe('baseVersion', () => {
  const comms = { versions: [
    { version: 3, channel: 'email', communication: 'email' },
    { version: 4, channel: 'email', communication: 'email' },
    { version: 5, channel: 'release-notes', communication: 'release-notes' },
  ] };

  it('bases a new version on the latest of its own channel, never on another channel', () => {
    assert.equal(baseVersion(comms, 'email'), 4);
    assert.equal(baseVersion(comms, 'release-notes'), 5);
  });

  it('is null for the first version of a channel (the release note after the beta emails)', () => {
    assert.equal(baseVersion({ versions: comms.versions.slice(0, 2) }, 'release-notes'), null);
    assert.equal(baseVersion({ versions: [] }, 'email'), null);
  });
});

describe('notifyTargets', () => {
  const recipients = { stage: 'beta', all: ['a@etendo.ai', 'b@etendo.ai', 'c@etendo.ai'], pending: ['a@etendo.ai', 'B@etendo.ai'] };

  it('emails every tester not notified yet when no --emails is given', () => {
    assert.deepEqual(notifyTargets(recipients), { to: ['a@etendo.ai', 'b@etendo.ai'], unknown: [] });
  });

  it('narrows to --emails, case-insensitively and without duplicates', () => {
    assert.deepEqual(notifyTargets(recipients, ['B@etendo.ai', ' b@etendo.ai ']), { to: ['b@etendo.ai'], unknown: [] });
  });

  it('reports addresses that already got the message or are not testers of the stage', () => {
    assert.deepEqual(notifyTargets(recipients, ['c@etendo.ai', 'zoe@etendo.ai']), { to: [], unknown: ['c@etendo.ai', 'zoe@etendo.ai'] });
  });
});

describe('parse', () => {
  it('reads a bare --test as "send the test to me"', () => {
    assert.deepEqual(parse(['notify', 'some-flag', '--test']).opts, { test: true });
    assert.deepEqual(parse(['notify', 'some-flag', '--test', '--version', '2']).opts, { test: true, version: '2' });
  });

  it('keeps an explicit --test address', () => {
    assert.deepEqual(parse(['notify', 'some-flag', '--test', 'qa@etendo.ai']), { pos: ['notify', 'some-flag'], opts: { test: 'qa@etendo.ai' } });
  });
});

describe('login helpers', () => {
  it('pkcePair gives an RFC 7636 verifier and its S256 challenge', () => {
    const { verifier, challenge } = pkcePair();
    assert.match(verifier, /^[A-Za-z0-9_-]{43,128}$/);
    assert.equal(challenge, crypto.createHash('sha256').update(verifier).digest('base64url'));
    assert.notEqual(pkcePair().verifier, verifier);
  });

  it('callbackResult accepts only /callback with our state and a code', () => {
    assert.deepEqual(callbackResult('/callback?code=abc&state=s1', 's1').code, 'abc');
    assert.equal(callbackResult('/callback?code=abc&state=other', 's1').status, 400);
    assert.equal(callbackResult('/callback?code=abc', 's1').status, 400);
    assert.equal(callbackResult('/elsewhere?code=abc&state=s1', 's1').status, 404);
    assert.equal(callbackResult('/callback?state=s1', 's1').status, 400);
    assert.equal(callbackResult('/callback?error=access_denied&state=s1', 's1').error, 'access_denied');
    assert.equal(callbackResult('/callback?code=abc&state=s1', 's1').error, undefined);
  });

  it('pastedCode takes a bare code or a callback URL with the right state', () => {
    assert.equal(pastedCode('  abc123  ', 's1'), 'abc123');
    assert.equal(pastedCode('', 's1'), null);
    assert.equal(pastedCode('http://127.0.0.1:5000/callback?code=abc&state=s1', 's1'), 'abc');
    assert.equal(pastedCode('http://127.0.0.1:5000/callback?code=abc&state=bad', 's1'), null);
  });
});

describe('ghVariableArgs', () => {
  it('reads the Actions variable from etendo-ai through gh api', () => {
    assert.deepEqual(ghVariableArgs('VITE_DATADOG_CLIENT_TOKEN_PRODUCTION'), [
      'api',
      'repos/etendo-ai/etendo_schema_forge/actions/variables/VITE_DATADOG_CLIENT_TOKEN_PRODUCTION',
      '--jq',
      '.value',
    ]);
  });
});

/** The flag's Documentation data as GET /api/flags/:key/docs returns it. */
const docsData = {
  feature: 'sample-flag',
  pages: [{ path: 'docs/es/comercial/ventas/factura.md', title: 'Cómo emitir una factura' }],
  all: [
    { path: 'docs/es/comercial/ventas/factura.md', title: 'Cómo emitir una factura' },
    { path: 'docs/es/comercial/contactos/como-crear-un-contacto.md', title: 'Cómo crear un contacto' },
    { path: 'docs/es/tesoreria/remesas.md', title: 'Remesas de cobro' },
  ],
};

describe('searchDocs', () => {
  it('matches every word against title and path, ignoring accents and case', () => {
    assert.deepEqual(searchDocs(docsData, 'COMO contacto').map((p) => p.path), ['docs/es/comercial/contactos/como-crear-un-contacto.md']);
    assert.deepEqual(searchDocs(docsData, 'tesoreria').map((p) => p.path), ['docs/es/tesoreria/remesas.md']);
  });

  it('leaves out the pages that already document the flag', () => {
    assert.deepEqual(searchDocs(docsData, 'factura'), []);
  });
});

describe('linkablePage', () => {
  it('resolves a known page that does not document the flag yet', () => {
    assert.equal(linkablePage(docsData, 'docs/es/tesoreria/remesas.md').page.title, 'Remesas de cobro');
  });

  it('refuses a page already linked and an unknown path, so no pointless PR is opened', () => {
    assert.match(linkablePage(docsData, 'docs/es/comercial/ventas/factura.md').error, /already documents/);
    assert.match(linkablePage(docsData, 'docs/es/nope.md').error, /No etendo-docs page/);
  });
});

/** The panel's debt view as GET /api/debt returns it (the fields the CLI reads). */
const debtData = {
  summary: { flags: 3, points: 60 },
  flags: [
    { key: 'b-flag', owner: 'Alice', teams: ['ventas'], score: { total: 10 } },
    { key: 'a-flag', owner: 'bob', teams: ['plataforma'], score: { total: 40 } },
    { key: 'c-flag', owner: 'alice', teams: ['plataforma'], score: { total: 10 } },
  ],
};

describe('debtRows', () => {
  it('puts the most indebted flag first, ties by key', () => {
    assert.deepEqual(debtRows(debtData).map((f) => f.key), ['a-flag', 'b-flag', 'c-flag']);
  });

  it('filters by team and by owner, case-insensitively', () => {
    assert.deepEqual(debtRows(debtData, { team: 'plataforma' }).map((f) => f.key), ['a-flag', 'c-flag']);
    assert.deepEqual(debtRows(debtData, { owner: 'ALICE' }).map((f) => f.key), ['b-flag', 'c-flag']);
  });

  it('reads --mine as the signed-in GitHub owner', () => {
    assert.deepEqual(debtRows(debtData, { mine: true }, { owner: 'bob' }).map((f) => f.key), ['a-flag']);
  });
});

describe('signalText', () => {
  it('shows the severity and the measure the signal carries', () => {
    assert.equal(signalText({ id: 'ttl-overdue', severity: 'high', weeks: 9 }), 'ttl-overdue (high): weeks 9');
    assert.equal(signalText({ id: 'no-docs' }), 'no-docs');
  });
});
