// @covers templates/reports/helpers/report-html-helpers.js
// @covers artifacts/report-general-ledger/template-csv.hbs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Handlebars from 'handlebars';
import {
  csvField,
  neutralizeSpreadsheetCell,
  buildJsreportHelpersString,
  registerReportHelpers,
} from '../../../templates/reports/helpers/report-html-helpers.js';

// ETP-5032 / SEC-04 — spreadsheet formula neutralization for the report CSV exports.
//
// `csvField` used to be hand-copied into nine `artifacts/*/helpers.js` files, and every
// copy only quoted the value: a business-partner name or entry description stored as
// `=HYPERLINK("http://attacker","Click")` exported as an ACTIVE formula in the
// recipient's spreadsheet (CWE-1236). It now lives once, in the canonical helper set.
//
// Three things have to hold, and each is asserted below against the SAME canonical
// fixture table (ADR-0004 D2 — the table is the contract, not any one implementation):
//   1. the live helper (used by the local HTML render path and by tests),
//   2. the SOURCE TEXT jsreport actually receives (a separate copy by necessity — the
//      container has no shared module system with this repo),
//   3. a real `template-csv.hbs` rendered end to end, which is what a user downloads.
//
// The fixture table is imported from the published core package with the repo's
// pre-publish idiom (same as `statusBadge.coreParity.test.js`): until the release that
// ships it lands, the fixture-driven suites skip and the hand-written cases below still
// run, so this file is never a merge blocker for the core bump.
let fixtures = null;
try {
  const mod = await import('@etendo-ai/app-shell-core/lib/csv/csvNeutralizationFixtures.js');
  if (Array.isArray(mod.CSV_NEUTRALIZATION_FIXTURES)) fixtures = mod;
} catch {
  // Subpath not resolvable yet (pre-publish); the fixture-driven suites are skipped.
}

const fixtureSkip = fixtures
  ? false
  : '@etendo-ai/app-shell-core/lib/csv/csvNeutralizationFixtures.js is not published yet';

const ARTIFACT_DIR = resolve(import.meta.dirname, '../../../artifacts/report-general-ledger');

/** The `csvField` jsreport really gets, recovered from the emitted helpers string. */
function emittedCsvField() {
  const built = buildJsreportHelpersString();
  const fn = new Function(`${built}\nreturn csvField;`)();
  assert.equal(typeof fn, 'function', 'buildJsreportHelpersString did not emit csvField');
  return fn;
}

/** Applies the quoting rule so a fixture's expected CELL becomes the expected FIELD. */
function quoted(cell) {
  return /[",;\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

describe('canonical csvField — fixture contract', { skip: fixtureSkip }, () => {
  const emitted = emittedCsvField();

  for (const { description, input, expected } of fixtures?.CSV_NEUTRALIZATION_FIXTURES ?? []) {
    it(`live helper neutralizes: ${description}`, () => {
      assert.equal(neutralizeSpreadsheetCell(input), expected);
      assert.equal(csvField(input), quoted(expected));
    });

    it(`jsreport's emitted copy neutralizes: ${description}`, () => {
      assert.equal(emitted(input), quoted(expected));
    });
  }

  // The table's own invariants (every trigger has a fixture, no row encodes an outcome the
  // policy cannot produce) belong to whoever owns the table: they are asserted in
  // schema_forge_core's csvNeutralizationFixtures.test.js, not duplicated here. This file
  // only checks THIS repo's two implementations against it.
});

describe('canonical csvField — payloads from the ticket', () => {
  const emitted = emittedCsvField();

  it('neutralizes the HYPERLINK payload and keeps it one RFC 4180 field', () => {
    // The payload carries both a comma and quotes, so it also exercises the
    // neutralize-then-quote ordering: the apostrophe must be INSIDE the quotes.
    const field = csvField('=HYPERLINK("http://example.com","Click aqui")');
    assert.equal(field, '"\'=HYPERLINK(""http://example.com"",""Click aqui"")"');
    assert.equal(emitted('=HYPERLINK("http://example.com","Click aqui")'), field);
  });

  it('neutralizes the DDE payload', () => {
    assert.equal(csvField("+cmd|' /C calc'!A0"), "'+cmd|' /C calc'!A0");
  });

  it('quotes a value containing a comma — the corruption bug that shipped alongside', () => {
    assert.equal(csvField('Molina, S.L.'), '"Molina, S.L."');
  });

  it('leaves ordinary text alone', () => {
    assert.equal(csvField('Talleres Molina'), 'Talleres Molina');
  });
});

describe('template-csv.hbs renders neutralized cells end to end', () => {
  /** Renders the real general-ledger CSV template with one attacker-controlled row. */
  function renderCsv(name, { locale, amount = '100.00' } = {}) {
    const hb = Handlebars.create();
    registerReportHelpers(hb);
    const template = hb.compile(readFileSync(resolve(ARTIFACT_DIR, 'template-csv.hbs'), 'utf8'));
    return template({
      meta: {
        locale,
        labels: {
          value: 'Account', name: 'Name', dateacct: 'Date',
          amtacctdr: 'Debit', amtacctcr: 'Credit',
        },
        descriptionLabel: 'Description',
        params: {},
      },
      rows: [{
        value: '10000',
        name,
        dateacct: '2026-06-10',
        amtacctdr: amount,
        amtacctcr: '0.00',
        groupbyname: 'Ventas',
      }],
    });
  }

  it('exports a formula-shaped account name as literal text', () => {
    const csv = renderCsv('=HYPERLINK("http://example.com","Click")');
    assert.match(csv, /"'=HYPERLINK\(""http:\/\/example\.com"",""Click""\)"/);
    // No un-neutralized formula start anywhere in the file.
    assert.doesNotMatch(csv, /(^|,)=HYPERLINK/m);
  });

  it('does not HTML-escape the quotes it emits (the triple-stash requirement)', () => {
    const csv = renderCsv('=1+1');
    assert.doesNotMatch(csv, /&quot;/);
    assert.doesNotMatch(csv, /&#x27;/);
  });

  it('keeps a name containing a comma in a single cell', () => {
    const csv = renderCsv('Molina, S.L.');
    const dataLine = csv.trim().split('\n')[1];
    assert.match(dataLine, /"Molina, S\.L\."/);
  });

  it('leaves amount columns untouched — they never go through csvField', () => {
    const dataLine = renderCsv('Talleres Molina').trim().split('\n')[1];
    assert.match(dataLine, /;100,00;0,00;/);
  });

  // ETP-6719 — the separator and the number cell never depend on meta.locale.
  it('es_ES: ";" separator and "," decimal, a negative amount stays a number (no apostrophe)', () => {
    const [header, line] = renderCsv('Talleres', { locale: 'es_ES', amount: '-57.27' }).trim().split('\n');
    assert.equal(header.split(';').length, 6);
    assert.equal(line, '10000;Talleres;10/06/2026;-57,27;0,00;Ventas');
  });

  it('en_US uses the same ";" and "," decimal, and a negative amount is not neutralized either', () => {
    const line = renderCsv('Talleres', { locale: 'en_US', amount: '-57.27' }).trim().split('\n')[1];
    assert.equal(line, '10000;Talleres;10/06/2026;-57,27;0,00;Ventas');
  });

  it('a missing locale still uses ";" and the decimal comma', () => {
    const line = renderCsv('Talleres').trim().split('\n')[1];
    assert.equal(line, '10000;Talleres;10/06/2026;100,00;0,00;Ventas');
  });

  it('es_ES quotes a text cell containing ";" and still neutralizes a formula', () => {
    const lines = renderCsv('Molina; S.L.', { locale: 'es_ES' }).trim().split('\n');
    assert.match(lines[1], /^10000;"Molina; S\.L\.";/);
    assert.match(renderCsv('=1+1', { locale: 'es_ES' }), /;'=1\+1;/);
  });
});

// A date-only report value ('YYYY-MM-DD') is a calendar date: under a negative UTC
// offset, `new Date('2026-06-10')` is 9 June local time, so formatDate rendered the day
// before. CI runs in UTC and never saw it; pinning TZ makes every runner see it.
describe('formatDate keeps the calendar day under a negative UTC offset', () => {
  /** Runs `fn` with the process timezone pinned, restoring it afterwards. */
  function withTZ(tz, fn) {
    const original = process.env.TZ;
    process.env.TZ = tz;
    try {
      return fn();
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  }
  const TZ_MINUS_3 = 'America/Argentina/Buenos_Aires';

  function liveFormatDate() {
    const hb = Handlebars.create();
    registerReportHelpers(hb);
    return hb.helpers.formatDate;
  }
  function emittedFormatDate() {
    return new Function(`${buildJsreportHelpersString()}\nreturn formatDate;`)();
  }

  for (const [label, getFn] of [['live helper', liveFormatDate], ["jsreport's emitted copy", emittedFormatDate]]) {
    it(`${label}: a date-only value renders its own day`, () => {
      const formatDate = getFn();
      withTZ(TZ_MINUS_3, () => {
        assert.equal(formatDate('2026-06-10'), '10/06/2026');
        assert.equal(formatDate('2026-01-01'), '01/01/2026');
      });
    });

    it(`${label}: a zone-less midnight datetime (parsed as local time) renders its own day`, () => {
      const formatDate = getFn();
      withTZ(TZ_MINUS_3, () => {
        assert.equal(formatDate('2026-06-10T00:00:00'), '10/06/2026');
      });
    });

    it(`${label}: a SQL timestamp text renders its day, whatever its time or year`, () => {
      const formatDate = getFn();
      withTZ(TZ_MINUS_3, () => {
        assert.equal(formatDate('2026-06-10 23:59:59.123'), '10/06/2026');
        assert.equal(formatDate('0031-05-12 00:00:00'), '12/05/0031'); // new Date() rejects this year
      });
    });

    it(`${label}: empty and invalid input keep their behaviour`, () => {
      const formatDate = getFn();
      assert.equal(formatDate(null), '');
      assert.equal(formatDate(''), '');
      assert.equal(formatDate('not a date'), 'not a date');
    });
  }

  it('the CSV export keeps the row date under a negative UTC offset', () => {
    const hb = Handlebars.create();
    registerReportHelpers(hb);
    const template = hb.compile(readFileSync(resolve(ARTIFACT_DIR, 'template-csv.hbs'), 'utf8'));
    const csv = withTZ(TZ_MINUS_3, () => template({
      meta: { labels: {}, params: {} },
      rows: [{ value: '10000', name: 'Talleres', dateacct: '2026-06-10', amtacctdr: '1', amtacctcr: '0' }],
    }));
    assert.match(csv.trim().split('\n')[1], /;10\/06\/2026;/);
  });
});
