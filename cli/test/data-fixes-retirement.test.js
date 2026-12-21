// @covers cli/src/data-fixes/retired.json
// @covers cli/src/data-fixes/run.js
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  loadCatalog,
  loadRetiredList,
  verifyRetiredList,
  loadCatalogWithRetirement,
  applyChain,
  cmdTargetedFix,
  computeWatermark,
} from '../src/data-fixes/run.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SQL_DIR = join(__dirname, '..', 'src', 'data-fixes', 'sql');
const RETIRED_R16_ID = '20260727T114306Z__R16-tenant-roles-and-webhook-access';
const RETIRED_R14_ID = '20260716T120000Z__R14-payment-method-multicurrency';
const RETIRED_R17_SII_ID = '20260803T120000Z__R17-sii-cause-exemption';
const RETIRED_R40_SII_ID = '20260924T120000Z__R40-aeatsii-cause-exemption-catalog';
const R61_SII_ID = '20261214T150000Z__R61-sii-cause-exemption-dedupe';
const RETIRED_SEQUENCE_REWIND_IDS = [
  '20260902T120000Z__R31-document-sequence-startno',
  '20260919T120000Z__R38-document-sequence-series-prefixes',
  '20260922T120000Z__R39-ap-invoice-fc-series',
];
const R65_SEQUENCE_REALIGN_ID = '20261221T150000Z__R65-sequence-currentnext-forward-realign';
const RETIRED_R18_ID = '20260803T140000Z__R18-stuck-average-cost-anchor';

async function sha256Of(fixId) {
  const text = await readFile(join(SQL_DIR, `${fixId}.sql`), 'utf-8');
  return createHash('sha256').update(text, 'utf-8').digest('hex');
}

describe('loadRetiredList (ETP-4877)', () => {
  it('loads the real retired.json and finds the R16 entry', async () => {
    const retired = await loadRetiredList();
    assert.ok(retired.has(RETIRED_R16_ID), 'retired.json must list R16 as retired');
    const entry = retired.get(RETIRED_R16_ID);
    assert.equal(typeof entry.checksum, 'string');
    assert.equal(entry.checksum.length, 64, 'sha256 hex digest is 64 chars');
    assert.equal(entry.retiredBy, 'ETP-4877');
  });

  it('loads the real retired.json and finds the R18 Average-cost anchor entry', async () => {
    const retired = await loadRetiredList();
    assert.ok(retired.has(RETIRED_R18_ID), 'retired.json must list R18 as retired');
    const entry = retired.get(RETIRED_R18_ID);
    assert.equal(typeof entry.checksum, 'string');
    assert.equal(entry.checksum.length, 64, 'sha256 hex digest is 64 chars');
    assert.match(entry.reason, /Average/i);
    assert.match(entry.reason, /Standard/i);
  });

  /**
   * R14 forced multicurrency OFF on the bank-transfer link of PSD2-connected Bank accounts
   * (ETP-4503). ETP-5084 removed that exception, so R14 must never run again — on an untouched
   * tenant it would re-apply it, and on a repaired one it would fight R29 on every run.
   */
  it('lists the R14 multicurrency fix as retired, superseded by R29', async () => {
    const retired = await loadRetiredList();
    assert.ok(retired.has(RETIRED_R14_ID), 'retired.json must list R14 as retired');
    const entry = retired.get(RETIRED_R14_ID);
    assert.equal(entry.retiredBy, 'ETP-5084');
    assert.equal(entry.checksum.length, 64);
    assert.deepEqual(entry.supersededBy, ['20260831T120000Z__R29-transfer-link-multicurrency']);
  });

  it('the recorded R14 checksum matches the live file, so the retirement is honored', async () => {
    const retired = await loadRetiredList();
    assert.equal(retired.get(RETIRED_R14_ID).checksum, await sha256Of(RETIRED_R14_ID));
  });

  /**
   * R17 seeds per-client SII exemption causes without looking at the System rows R40 added, so
   * running it again would bring back the duplicates R61 removes from the invoice selector.
   */
  it('lists the R17 SII exemption cause seed as retired, superseded by R40 and R61', async () => {
    const entry = (await loadRetiredList()).get(RETIRED_R17_SII_ID);
    assert.ok(entry, 'retired.json must list R17-sii-cause-exemption as retired');
    assert.equal(entry.retiredBy, 'ETP-6720');
    assert.equal(entry.checksum, await sha256Of(RETIRED_R17_SII_ID));
    assert.deepEqual(entry.supersededBy, [
      '20260924T120000Z__R40-aeatsii-cause-exemption-catalog',
      '20261214T150000Z__R61-sii-cause-exemption-dedupe',
    ]);
    const catalogIds = (await loadCatalog()).map(f => f.fixId);
    for (const id of entry.supersededBy) assert.ok(catalogIds.includes(id), `${id} must exist`);
  });

  /**
   * R40 was meant for System only, but a full run also gave every client older than it a private
   * copy of the causes. The module script that replaces it is not a data-fix: supersededBy is empty.
   */
  it('lists the R40 SII exemption catalog seed as retired, replaced by the module script', async () => {
    const entry = (await loadRetiredList()).get(RETIRED_R40_SII_ID);
    assert.ok(entry, 'retired.json must list R40-aeatsii-cause-exemption-catalog as retired');
    assert.equal(entry.retiredBy, 'ETP-6720');
    assert.equal(entry.checksum, await sha256Of(RETIRED_R40_SII_ID));
    assert.deepEqual(entry.supersededBy, []);
    assert.match(entry.reason, /EnsureSiiExemptionCausesScript/);
  });
});

describe('verifyRetiredList (ETP-4877) — a retired fix is genuinely never evaluated', () => {
  it('accepts a retired fix whose live file checksum matches the recorded one', async () => {
    const checksum = await sha256Of(RETIRED_R16_ID);
    const catalog = [{ fixId: RETIRED_R16_ID }, { fixId: 'some-other-fix' }];
    const retired = new Map([[RETIRED_R16_ID, { fixId: RETIRED_R16_ID, checksum }]]);
    const retiredIds = await verifyRetiredList(catalog, retired);
    assert.ok(retiredIds.has(RETIRED_R16_ID));
    assert.equal(retiredIds.size, 1);
  });

  it('leaves an unretired fix unaffected — empty retired list is a no-op', async () => {
    const catalog = [{ fixId: RETIRED_R16_ID }, { fixId: 'some-other-fix' }];
    const retiredIds = await verifyRetiredList(catalog, new Map());
    assert.equal(retiredIds.size, 0);
  });

  it('fails loudly on a checksum mismatch, never silently skipping the wrong file', async () => {
    const catalog = [{ fixId: RETIRED_R16_ID }];
    const retired = new Map([
      [RETIRED_R16_ID, { fixId: RETIRED_R16_ID, checksum: '0'.repeat(64) }],
    ]);
    await assert.rejects(
      () => verifyRetiredList(catalog, retired),
      /checksum mismatch for retired fix/,
    );
  });

  it('fails loudly when a retired fixId is missing from the catalog (removed/renamed file)', async () => {
    const retired = new Map([
      ['20260101T000000Z__does-not-exist', { fixId: '20260101T000000Z__does-not-exist', checksum: '0'.repeat(64) }],
    ]);
    await assert.rejects(
      () => verifyRetiredList([{ fixId: 'unrelated-fix' }], retired),
      /not in the \.sql catalog/,
    );
  });

  it('is a pure no-op with an empty catalog and empty retired map', async () => {
    const retiredIds = await verifyRetiredList([], new Map());
    assert.equal(retiredIds.size, 0);
  });
});

describe('loadCatalogWithRetirement (ETP-4877) — end-to-end against the real catalog', () => {
  it('flags exactly the retired.json entries as .retired, and nothing else', async () => {
    const [catalog, retired] = await Promise.all([
      loadCatalogWithRetirement(), loadRetiredList(),
    ]);
    const retiredFixIds = catalog.filter(f => f.retired).map(f => f.fixId).sort();
    // Derived from retired.json rather than hardcoded: the hardcoded list this replaced had to be
    // edited by every retirement, and two of them landing in parallel (R18 on develop, R14 here)
    // is exactly how it goes stale. What the test guards is that the .retired flag matches the
    // list exactly — the ids below then pin that the list itself is complete.
    assert.deepEqual(retiredFixIds, [...retired.keys()].sort());
    assert.ok(retiredFixIds.includes(RETIRED_R16_ID));
    assert.ok(retiredFixIds.includes(RETIRED_R18_ID));
    assert.ok(retiredFixIds.includes(RETIRED_R14_ID));
    assert.ok(retiredFixIds.includes(RETIRED_R17_SII_ID));
    assert.ok(retiredFixIds.includes(RETIRED_R40_SII_ID));

    const unretiredSample = catalog.find(f => !f.retired);
    assert.ok(unretiredSample, 'catalog must contain at least one non-retired fix to compare against');
    assert.equal(unretiredSample.retired, false);
  });

  it('every catalog fix from loadCatalog() is still present after retirement flagging (no fixes dropped)', async () => {
    const [plain, withRetirement] = await Promise.all([loadCatalog(), loadCatalogWithRetirement()]);
    assert.equal(withRetirement.length, plain.length);
    assert.deepEqual(
      withRetirement.map(f => f.fixId).sort(),
      plain.map(f => f.fixId).sort(),
    );
  });
});

describe('retired SII exemption seeds (ETP-6720) — the runner against the real fix files', () => {
  const CLIENT = 'C'.repeat(32);
  const siiFixes = async () => (await loadCatalogWithRetirement())
    .filter(f => [RETIRED_R17_SII_ID, RETIRED_R40_SII_ID, R61_SII_ID].includes(f.fixId));

  /** Pool of a client with no private causes: every fix body is recorded and matches no row. */
  function poolWithoutCopies(ledgerRows) {
    const calls = { bodies: [], ledgerWrites: [] };
    return {
      calls,
      async query(sql, params) {
        if (sql.includes('FROM etgo_data_fix_history')) return { rows: ledgerRows };
        if (sql.includes('INSERT INTO etgo_data_fix_history')) {
          calls.ledgerWrites.push([params[3], params[4]]);
          return { rowCount: 1 };
        }
        calls.bodies.push(sql);
        return { rowCount: 0, rows: [] };
      },
    };
  }

  it('a full run for a new client seeds no copies and records R61 as SKIPPED_NOT_NEEDED', async (t) => {
    t.mock.method(console, 'log', () => {});
    const pool = poolWithoutCopies([
      { fix_id: '__baseline__', status: 'BASELINE', applied_utc: '2026-09-02T12:00:00Z' },
    ]);
    assert.equal(await applyChain(pool, await siiFixes(), CLIENT, new Map(), { dryRun: false }), false);
    assert.equal(pool.calls.bodies.length, 1, 'only the R61 @check runs');
    assert.doesNotMatch(pool.calls.bodies[0], /INSERT INTO/i);
    assert.deepEqual(pool.calls.ledgerWrites, [[R61_SII_ID, 'SKIPPED_NOT_NEEDED']]);
  });

  it('refuses --fix on R40, also for System, without running or recording anything', async () => {
    const pool = poolWithoutCopies([]);
    const catalog = await siiFixes();
    for (const client of ['0', CLIENT]) {
      for (const fix of [RETIRED_R40_SII_ID, 'R40-aeatsii-cause-exemption-catalog']) {
        await assert.rejects(() => cmdTargetedFix(pool, catalog, { client, fix, dryRun: false }), /is retired/);
      }
    }
    assert.deepEqual(pool.calls, { bodies: [], ledgerWrites: [] });
  });

  it('keeps the watermark of a client that already has R40 in its ledger', async () => {
    const ledger = new Map([
      ['__baseline__', { status: 'BASELINE', appliedUtc: '2026-09-02T12:00:00Z' }],
      [RETIRED_R40_SII_ID, { status: 'APPLIED', appliedUtc: '2026-12-15T00:00:00Z' }],
    ]);
    assert.equal(computeWatermark(await siiFixes(), ledger), Date.parse('2026-09-24T12:00:00Z'));
  });
});

/**
 * R31, R38 and R39 compared CURRENTNEXT with STARTNO / 1000000 and wrote it back, so on a tenant
 * that had issued documents they rewound the series and the next number was a duplicate (run
 * etendo-datafixes #31). They are retired by ETP-6876 and must never be evaluated again; R65 is
 * the only forward-only fix left on those series.
 */
describe('retired sequence-rewinding fixes (ETP-6876) — never run again', () => {
  const CLIENT = 'C'.repeat(32);

  it('lists R31, R38 and R39 as retired by ETP-6876 with the sha256 of the live files', async () => {
    const retired = await loadRetiredList();
    for (const id of RETIRED_SEQUENCE_REWIND_IDS) {
      const entry = retired.get(id);
      assert.ok(entry, `retired.json must list ${id}`);
      assert.equal(entry.retiredBy, 'ETP-6876');
      assert.equal(entry.checksumAlgorithm, 'sha256');
      assert.equal(entry.checksum, await sha256Of(id));
      assert.deepEqual(entry.supersededBy, []);
      assert.match(entry.reason, /R65-sequence-currentnext-forward-realign/);
    }
  });

  it('does not retire R65 itself', async () => {
    assert.equal((await loadRetiredList()).has(R65_SEQUENCE_REALIGN_ID), false);
    const r65 = (await loadCatalogWithRetirement()).find(f => f.fixId === R65_SEQUENCE_REALIGN_ID);
    assert.ok(r65, 'R65 must be in the catalog');
    assert.equal(r65.retired, false);
  });

  it('the catalog flags the three as retired', async () => {
    const catalog = await loadCatalogWithRetirement();
    for (const id of RETIRED_SEQUENCE_REWIND_IDS) {
      assert.equal(catalog.find(f => f.fixId === id)?.retired, true, id);
    }
  });

  it('a full run runs none of their bodies and runs the R65 @check', async (t) => {
    t.mock.method(console, 'log', () => {});
    const catalog = (await loadCatalogWithRetirement())
      .filter(f => [...RETIRED_SEQUENCE_REWIND_IDS, R65_SEQUENCE_REALIGN_ID].includes(f.fixId));
    const bodies = [];
    const pool = {
      async query(sql) {
        if (sql.includes('FROM etgo_data_fix_history')) {
          return { rows: [{ fix_id: '__baseline__', status: 'BASELINE', applied_utc: '2026-09-02T12:00:00Z' }] };
        }
        if (sql.includes('INSERT INTO etgo_data_fix_history')) return { rowCount: 1 };
        bodies.push(sql);
        return { rowCount: 0, rows: [] };
      },
    };
    await applyChain(pool, catalog, CLIENT, new Map(), { dryRun: false });
    assert.equal(bodies.length, 1, 'only the R65 @check reaches the database');
    assert.match(bodies[0], /sr\.currentnext <= i\.max_issued/);
    // R65's own text names the retired fix ids (its ledger map), and R31's id contains "startno",
    // so assert on the writes the retired bodies made, not on that word.
    assert.doesNotMatch(bodies[0], /\b(UPDATE|INSERT|DELETE)\b|IS DISTINCT FROM|\bstartno\s*=|\.startno\b|= 1000000/i);
    assert.match(bodies[0], /h\.status = 'APPLIED'/);
  });

  it('refuses --fix on each of them without touching the database', async () => {
    const catalog = await loadCatalogWithRetirement();
    const calls = [];
    const pool = { async query(sql) { calls.push(sql); return { rows: [], rowCount: 0 }; } };
    for (const id of RETIRED_SEQUENCE_REWIND_IDS) {
      await assert.rejects(() => cmdTargetedFix(pool, catalog, { client: CLIENT, fix: id, dryRun: false }), /is retired/);
    }
    assert.deepEqual(calls, []);
  });
});
