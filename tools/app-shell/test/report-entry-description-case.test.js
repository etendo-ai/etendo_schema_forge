// @covers artifacts/report-journal-entries/report-contract.json
// @covers artifacts/report-general-ledger/report-contract.json
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The fa.description CASE (what the user sees as the entry description) lives in
// the SQL of both report contracts. There is no Postgres in this suite, so each
// WHEN branch is evaluated in order with the JS equivalent of its PG regex
// (PG ARE '.' matches newline -> the `s` flag). Branch regexes are parsed out of
// the real contract text, never copied.
const ROOT = resolve(import.meta.dirname, '../../../artifacts');
const CASE_RE = /CASE WHEN fa\.description ~ .*? ELSE fa\.description END/g;
const load = (name) => readFileSync(resolve(ROOT, name, 'report-contract.json'), 'utf8');
const casesOf = (name) => {
  const out = [];
  const walk = (v) => {
    if (typeof v === 'string') out.push(...(v.match(CASE_RE) ?? []));
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(JSON.parse(load(name)));
  return out;
};

const journal = casesOf('report-journal-entries');
const ledger = casesOf('report-general-ledger');

// SQL literal '..' -> JS string (no escapes besides doubled quotes in our patterns)
function evalCase(sqlCase, desc) {
  const branches = [...sqlCase.matchAll(
    /WHEN fa\.description ~ '([^']*)'(?: OR fa\.description ~ '([^']*)')? THEN (?:substring\(fa\.description from '([^']*)'\)|'')/g,
  )];
  for (const [, p1, p2, sub] of branches) {
    const hit = [p1, p2].filter(Boolean).some((p) => new RegExp(p, 's').test(desc));
    if (hit) return sub ? (desc.match(new RegExp(sub, 's'))?.[1] ?? null) : '';
  }
  return desc;
}

describe('fa.description CASE in report contracts', () => {
  it('is present once in journal-entries and twice in general-ledger', () => {
    assert.equal(journal.length, 1);
    assert.equal(ledger.length, 2);
  });

  it('is the identical string in every copy', () => {
    assert.equal(new Set([...journal, ...ledger]).size, 1);
  });

  it('puts the bank-line branch before the automatic-prefix blanking branch', () => {
    const c = journal[0];
    const bank = c.indexOf("'^ # .* \\(.*\\)$'");
    assert.notEqual(bank, -1);
    assert.ok(bank < c.indexOf("'^\\S* # '"));
  });

  const cases = [
    ['bank line keeps the payment text', ' # Juan Perez (Invoice No.: 10000012. Order No.: 1000007)', 'Invoice No.: 10000012. Order No.: 1000007'],
    ['bank line with newline inside parentheses', ' # Juan Perez (Invoice No.: 1.\nOrder No.: 2)', 'Invoice No.: 1.\nOrder No.: 2'],
    ['automatic prefix is blanked', '10000012 # Juan Perez # 10', ''],
    ['automatic prefix with user note keeps the note', '10000012 # Juan Perez # 10 (my note)', 'my note'],
    ['invoice header with document number is not caught by the bank branch', '10000012 # Acme (Brand)', ''],
    ['leading-space note', ' (my note)', 'my note'],
    ['free text is unchanged', 'Rent December', 'Rent December'],
  ];
  for (const [name, input, expected] of cases) {
    it(name, () => {
      assert.equal(evalCase(journal[0], input), expected);
      assert.equal(evalCase(ledger[0], input), expected);
    });
  }
});
