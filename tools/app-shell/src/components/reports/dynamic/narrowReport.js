/**
 * ETP-6601 — answers a filter change from rows already loaded, when they cover it, so it sends no request.
 *
 * `narrowJournal` / `narrowLedger(data, base, next)`: `data` is the answer to the params `base`; the result is what the
 * server would answer to `next` (tied lines may come in another order), or null = ask the server. They repeat the outer
 * filters of the contracts' `sql.query` / `openingQuery`: change both together (`narrowReport.vitest.js` checks the SQL).
 *
 * The dimensions (contact, product, project, cost centre) always go to the server: the Journal's SQL adds lines up after
 * filtering by them, so a loaded row can mix several contacts, and the Ledger's opening rows carry no dimension ids.
 */

/** Above this many loaded lines the server answers. */
export const NARROW_MAX_ROWS = 20000;

const ACCOUNT_RANGE = ['fromAccountId', 'toAccountId'];
const ENTRY_RANGE = ['fromEntryNo', 'toEntryNo'];
const JOURNAL_FILTERS = ['entryFamily', ...ENTRY_RANGE, ...ACCOUNT_RANGE];
const LEDGER_FILTERS = ['accountIds', ...ACCOUNT_RANGE];
const DIGITS = /^\d+$/;
/** The entry numbers the SQL accepts. */
const ENTRY_NO = /^\d{1,9}$/;

const valueOf = (params, name) => String(params?.[name] ?? '');
const differs = (base, next, name) => valueOf(base, name) !== valueOf(next, name);

/** True when every row of `next` is among the rows loaded for `base`: only `filters` changed, each one from empty. */
function covers(data, base, next, filters) {
  if (!Array.isArray(data?.rows) || data.rows.length > NARROW_MAX_ROWS) return false;
  return Object.keys({ ...base, ...next }).every((name) => !differs(base, next, name) || (filters.includes(name) && !valueOf(base, name)));
}

/** The database orders codes by locale and JS by character: they only agree for sure on digits. */
const comparable = (next, codes) => [...ACCOUNT_RANGE.map((name) => valueOf(next, name)).filter(Boolean), ...codes].every((code) => DIGITS.test(code));

const inAccountRange = (code, next) => {
  const [from, to] = ACCOUNT_RANGE.map((name) => valueOf(next, name));
  return (!from || code >= from) && (!to || code <= to);
};

/** The test of a comma-separated list param; no list accepts everything. */
function inList(value) {
  const set = value ? new Set(value.split(',')) : null;
  return (item) => !set || set.has(item);
}

const entryKey = (row) => `${row.fact_acct_group_id}|${row.dateacct}`;
/** Amounts are added as integers, so equal sums compare equal. */
const scaled = (amount) => Math.round(Number(amount) * 1e6);

/** Debit and credit of each entry, as one comparable text. */
function entrySums(rows) {
  const sums = new Map();
  for (const row of rows) {
    const sum = sums.get(entryKey(row)) ?? [0, 0];
    sum[0] += scaled(row.amtacctdr);
    sum[1] += scaled(row.amtacctcr);
    sums.set(entryKey(row), sum);
  }
  return new Map([...sums].map(([key, sum]) => [key, sum.join('|')]));
}

/** The lines inside the account range; an entry that lost amounts is marked partial, as the SQL does. */
function cutAccounts(rows, next) {
  const kept = rows.filter((row) => inAccountRange(row.account_no, next));
  const before = entrySums(rows);
  const after = entrySums(kept);
  return kept.map((row) => (before.get(entryKey(row)) === after.get(entryKey(row)) ? row : { ...row, entry_partial: true }));
}

export function narrowJournal(data, base, next) {
  if (!covers(data, base, next, JOURNAL_FILTERS)) return null;
  const [from, to] = ENTRY_RANGE.map((name) => valueOf(next, name));
  if ([from, to].some((no) => no && !ENTRY_NO.test(no))) return null;
  let { rows } = data;
  if (ACCOUNT_RANGE.some((name) => differs(base, next, name))) {
    // Partial is worked out on whole entries: a base already cut by type may not have them.
    if (valueOf(base, 'entryFamily') || !comparable(next, rows.map((row) => row.account_no))) return null;
    rows = cutAccounts(rows, next);
  }
  const ofFamily = inList(valueOf(next, 'entryFamily'));
  const inEntryRange = (no) => (!from && !to) || (no != null && (!from || Number(no) >= Number(from)) && (!to || Number(no) <= Number(to)));
  return { ...data, rows: rows.filter((row) => ofFamily(row.entry_family) && inEntryRange(row.entry_no)) };
}

export function narrowLedger(data, base, next) {
  if (!covers(data, base, next, LEDGER_FILTERS)) return null;
  const openingRows = data.openingRows ?? [];
  if (ACCOUNT_RANGE.some((name) => differs(base, next, name)) && !comparable(next, [...data.rows, ...openingRows].map((row) => row.value))) return null;
  const listed = inList(valueOf(next, 'accountIds'));
  const keep = (row) => listed(row.value) && inAccountRange(row.value, next);
  return { ...data, rows: data.rows.filter(keep), openingRows: openingRows.filter(keep) };
}
