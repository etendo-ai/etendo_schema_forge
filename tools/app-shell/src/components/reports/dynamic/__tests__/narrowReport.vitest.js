// @covers tools/app-shell/src/components/reports/dynamic/narrowReport.js
// @covers artifacts/report-journal-entries/report-contract.json
// @covers artifacts/report-general-ledger/report-contract.json
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NARROW_MAX_ROWS, narrowJournal, narrowLedger } from '../narrowReport.js';

const line = (group, no, family, account, dr, cr, extra = {}) => ({
  fact_acct_group_id: group, dateacct: '2026-01-10', entry_no: no, entry_family: family, account_no: account,
  amtacctdr: dr, amtacctcr: cr, entry_balanced: true, entry_partial: false, ...extra,
});
const ROWS = [
  line('G1', 1, 'invoice', '430', 100, 0),
  line('G1', 1, 'invoice', '700', 0, 100),
  line('G2', 2, 'payment', '572', 50, 0),
  line('G2', 2, 'payment', '400', 0, 50),
  line('G3', null, 'goods', '300', 10, 10),
];
const journal = (next, { base = {}, rows = ROWS } = {}) => narrowJournal({ kind: 'rows', rows }, base, next);
const accountsOf = (answer) => answer.rows.map((r) => r.account_no);

describe('narrowJournal - filters', () => {
  it('keeps the rows of the listed types, in order, and the rest of the answer', () => {
    const answer = journal({ entryFamily: 'goods,invoice' });
    expect(accountsOf(answer)).toEqual(['430', '700', '300']);
    expect(answer.kind).toBe('rows');
  });

  it('keeps the rows from an entry number on; a row with no number is out of the range', () => {
    expect(accountsOf(journal({ fromEntryNo: '2' }))).toEqual(['572', '400']);
  });

  it('keeps the rows up to an entry number', () => {
    expect(accountsOf(journal({ toEntryNo: '1' }))).toEqual(['430', '700']);
  });

  it('keeps the rows inside the account range', () => {
    expect(accountsOf(journal({ fromAccountId: '400', toAccountId: '572' }))).toEqual(['430', '572', '400']);
  });
});

describe('narrowJournal - asks the server (null)', () => {
  it('when more than NARROW_MAX_ROWS rows are loaded', () => {
    expect(NARROW_MAX_ROWS).toBe(20000);
    const rows = Array.from({ length: NARROW_MAX_ROWS }, () => ROWS[0]);
    expect(journal({ entryFamily: 'invoice' }, { rows })).not.toBeNull();
    expect(journal({ entryFamily: 'invoice' }, { rows: [...rows, ROWS[0]] })).toBeNull();
  });

  it('when another param differs, "" and undefined being the same', () => {
    expect(journal({ entryFamily: 'invoice', bPartnerId: 'B1' })).toBeNull();
    expect(journal({ entryFamily: 'invoice' }, { base: { bPartnerId: 'B1' } })).toBeNull();
    expect(journal({ entryFamily: 'invoice' }, { base: { bPartnerId: '' } })).not.toBeNull();
  });

  it.each(['entryFamily', 'fromEntryNo', 'toEntryNo', 'fromAccountId', 'toAccountId'])('when %s is set in the base and different now', (name) => {
    expect(journal({ [name]: '2' }, { base: { [name]: '1' } })).toBeNull();
    expect(journal({}, { base: { [name]: '1' } })).toBeNull();
  });

  it('when the account range changes and a limit is not digits only', () => {
    expect(journal({ fromAccountId: '4A' })).toBeNull();
    expect(journal({ toAccountId: '4.3' })).toBeNull();
  });

  it('when the account range changes and a loaded code is not digits only, but not for other filters', () => {
    const rows = [...ROWS, line('G4', 4, 'other', '43X', 1, 1)];
    expect(journal({ fromAccountId: '400' }, { rows })).toBeNull();
    expect(journal({ entryFamily: 'invoice' }, { rows })).not.toBeNull();
  });

  it('when the account range changes on a base already filtered by type', () => {
    expect(journal({ entryFamily: 'invoice', fromAccountId: '400' }, { base: { entryFamily: 'invoice' } })).toBeNull();
  });

  it.each(['fromEntryNo', 'toEntryNo'])('when %s is not 1 to 9 digits', (name) => {
    expect(journal({ [name]: '1234567890' })).toBeNull();
    expect(journal({ [name]: '1a' })).toBeNull();
    expect(journal({ [name]: '123456789' })).not.toBeNull();
  });
});

describe('narrowJournal - partial entries after an account cut', () => {
  it('marks the entries whose debit or credit sum changed, leaving entry_balanced and the loaded rows alone', () => {
    const answer = journal({ fromAccountId: '430', toAccountId: '572' });
    expect(answer.rows.map((r) => [r.account_no, r.entry_partial, r.entry_balanced]))
      .toEqual([['430', true, true], ['572', true, true]]);
    expect(ROWS.every((r) => r.entry_partial === false)).toBe(true);
  });

  it('does not mark an entry that lost no amount', () => {
    const rows = [...ROWS, line('G1', 1, 'invoice', '999', 0, 0)];
    expect(journal({ toAccountId: '700' }, { rows }).rows.filter((r) => r.fact_acct_group_id !== 'G3').map((r) => r.entry_partial))
      .toEqual([false, false, false, false]);
  });

  it('keeps one already partial as partial', () => {
    const rows = [line('G1', 1, 'invoice', '430', 100, 0, { entry_partial: true })];
    expect(journal({ fromAccountId: '400' }, { rows }).rows[0].entry_partial).toBe(true);
  });

  it('tells two dates of the same group apart', () => {
    const rows = [line('G1', 1, 'invoice', '430', 100, 0), line('G1', 2, 'invoice', '700', 0, 100, { dateacct: '2026-01-11' })];
    expect(journal({ toAccountId: '430' }, { rows }).rows.map((r) => r.entry_partial)).toEqual([false]);
  });
});

const ledgerRows = ['700', '430', '572'].map((value) => ({ value }));
const openingRows = ['999', '430', '700'].map((value) => ({ value }));
const ledger = (next, base = {}, data = { rows: ledgerRows, openingRows }) => narrowLedger(data, base, next);
const values = (answer) => [answer.rows, answer.openingRows].map((list) => list.map((r) => r.value));

describe('narrowLedger', () => {
  it('keeps the listed accounts in rows and openingRows, in order', () => {
    expect(values(ledger({ accountIds: '430,700' }))).toEqual([['700', '430'], ['430', '700']]);
  });

  it('keeps the account range in rows and openingRows', () => {
    expect(values(ledger({ fromAccountId: '430' }))).toEqual([['700', '430', '572'], ['999', '430', '700']]);
    expect(values(ledger({ fromAccountId: '500', toAccountId: '700' }))).toEqual([['700', '572'], ['700']]);
  });

  it.each(['accountIds', 'fromAccountId', 'toAccountId'])('asks the server when %s is set in the base and different now', (name) => {
    expect(ledger({ [name]: '700' }, { [name]: '430' })).toBeNull();
  });

  it('asks the server when another param differs', () => {
    expect(ledger({ accountIds: '430', entryFamily: 'invoice' })).toBeNull();
  });

  it('asks the server over NARROW_MAX_ROWS rows', () => {
    expect(ledger({ accountIds: '430' }, {}, { rows: Array(NARROW_MAX_ROWS + 1).fill({ value: '430' }), openingRows: [] })).toBeNull();
  });

  it('asks the server for a range when a limit or a loaded code, opening rows included, is not digits only', () => {
    expect(ledger({ fromAccountId: '4A' })).toBeNull();
    const data = { rows: ledgerRows, openingRows: [{ value: '43X' }] };
    expect(ledger({ fromAccountId: '430' }, {}, data)).toBeNull();
    expect(ledger({ accountIds: '430' }, {}, data)).not.toBeNull();
  });
});

describe('the report SQL still has the filters the browser repeats', () => {
  const sqlOf = (report) => JSON.parse(readFileSync(resolve(__dirname, '../../../../../../../artifacts', report, 'report-contract.json'), 'utf8')).sql;
  const range = (column) => [
    `('__FROMACCOUNTID__' = '' OR ${column} >= '__FROMACCOUNTID__')`,
    `('__TOACCOUNTID__' = '' OR ${column} <= '__TOACCOUNTID__')`,
  ];
  const entryNo = (param, op) => `('__${param}__' = '' OR entry_no ${op} (CASE WHEN '__${param}__' ~ '^[0-9]{1,9}$' THEN '__${param}__'::integer END))`;
  const journalClauses = [
    "('__ENTRYFAMILY__' = '' OR entry_family = '__ENTRYFAMILY__')",
    entryNo('FROMENTRYNO', '>='),
    entryNo('TOENTRYNO', '<='),
    ...range('fa.acctvalue'),
  ];
  const ledgerClauses = [...range('ev.value'), "('__ACCOUNTIDS__' = '' OR ev.value = '__ACCOUNTIDS__')"];

  it.each([
    ['report-journal-entries', 'query', journalClauses],
    ['report-general-ledger', 'query', ledgerClauses],
    ['report-general-ledger', 'openingQuery', ledgerClauses],
  ])('%s sql.%s', (report, key, clauses) => {
    const sql = sqlOf(report)[key];
    for (const clause of clauses) {
      expect(sql, `the SQL filter changed: update narrowReport.js (components/reports/dynamic) to match, then this test. Missing: ${clause}`).toContain(clause);
    }
  });
});
