#!/usr/bin/env node
// ETP-6490: seeds accounting volume into one GO tenant for the report benchmark (idea #20).
// Everything goes through the NEO API (the path the SPA and MCP use): no SQL into fact_acct.
//
//   node scripts/bench/seed-accounting.mjs --credentials e2e/.auth-credentials-bench-large.json \
//     [--base-url http://localhost:8080/etendogoclean] [--target-rows 6000] [--seed 42] [--concurrency 4]
//
// Steps: (1) previous fiscal year + its periods (a new tenant only has the current one), (2) open every
// period that started before today, (3) customers, vendors and products (idempotent by search key),
// (4) completed + posted sales and purchase invoices and GL journals spread over both years until
// about --target-rows accounting rows. Deterministic for a given --seed. Meant for a fresh tenant.
import { readFileSync } from 'node:fs';
import { connect } from './neo-client.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const BASE_URL = arg('base-url', 'http://localhost:8080/etendogoclean');
const TARGET_ROWS = Number(arg('target-rows', 6000));
const CONCURRENCY = Number(arg('concurrency', 4));
const credentialsPath = arg('credentials');
if (!credentialsPath) {
  console.error('usage: seed-accounting.mjs --credentials <file> [--base-url URL] [--target-rows N] [--seed N] [--concurrency N] [--sales-invoices N] [--purchase-invoices N]');
  process.exit(2);
}

// mulberry32: small deterministic PRNG so two seeds of the same size produce the same documents.
let state = Number(arg('seed', 42)) >>> 0;
const random = () => {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const between = (min, max) => Math.round((min + random() * (max - min)) * 100) / 100;
const pad = (n, w = 3) => String(n).padStart(w, '0');
// Valid Spanish NIF (8 digits + control letter): the contacts handler checks the control character.
const nif = (n) => `${String(n).padStart(8, '0')}${'TRWAGMYFPDXBNJZSQVHLCKE'[n % 23]}`;

const CUSTOMERS = 20;
const VENDORS = 10;
const PRODUCTS = 8;
const SALES_INVOICES = 150;
const PURCHASE_INVOICES = 80;
const ROWS_PER_INVOICE = 4; // measured: header receivable/payable + line revenue/expense + tax (+ rounding)

// Spanish PGC accounts by code; resolved to the tenant's valid combinations at start.
const ACCOUNTS = {
  bank: '57200000', cash: '57000000', income: ['70500000', '75900000'],
  expense: ['62100000', '62200000', '62800000', '62900000', '64000000', '64200000', '62600000'],
};

async function pool(items, worker) {
  let next = 0;
  let done = 0;
  const run = async () => {
    while (next < items.length) {
      const item = items[next++];
      await worker(item);
      done += 1;
      if (done % 50 === 0 || done === items.length) process.stdout.write(`  ${done}/${items.length}\n`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, run));
}

async function ensurePreviousYear(neo, today) {
  const years = await neo.list('fiscal-calendar/year', { _limit: 50 });
  const previous = String(today.getFullYear() - 1);
  if (years.some((y) => y.fiscalYear === previous)) return;
  const year = await neo.create('fiscal-calendar/year', { fiscalYear: previous, calendar: years[0].calendar });
  await neo.action('fiscal-calendar/year', year.id, 'processNow', { fieldValues: { FISCALYEARSTART: 'JANUARY', CREATEADJUSTMENT: 'N' } });
  console.log(`year ${previous} created with its periods`);
}

async function openPeriods(neo, today) {
  const periods = await neo.list('open-close-period-control/periodControl', { _limit: 100 });
  const closed = periods.filter((p) => p.status !== 'O' && new Date(p.startingDate) <= today);
  for (const p of closed) {
    await neo.action('open-close-period-control/periodControl', p.id, 'openClose', { fieldValues: { openClose: 'O' } });
  }
  console.log(`periods opened: ${closed.length}`);
  return periods;
}

async function resolveAccounts(neo) {
  const byCode = async (code) => {
    const { items } = await neo.request('GET', `manual-journals/gLJournalLine/selectors/accountingCombination?_limit=5&q=${code}`);
    const hit = items.find((i) => i.label.startsWith(code));
    if (!hit) throw new Error(`account ${code} not found in the tenant's chart`);
    return hit.id;
  };
  return {
    bank: await byCode(ACCOUNTS.bank), cash: await byCode(ACCOUNTS.cash),
    income: await Promise.all(ACCOUNTS.income.map(byCode)), expense: await Promise.all(ACCOUNTS.expense.map(byCode)),
  };
}

async function ensureMasterData(neo) {
  const existing = new Map();
  // The contacts handler replaces searchKey with its own sequence, so partners are matched by name.
  // shortcut: reads the first 500 partners/products and does not retry a partner whose location failed; fine for a fresh bench tenant, page through them if it ever seeds an established one.
  const byName = new Map((await neo.list('contacts/businessPartner', { _limit: 500 })).map((bp) => [bp.name, bp.id]));
  for (const p of await neo.list('product/product', { _limit: 500 })) existing.set(p.searchKey, p.id);
  const ops = [];
  const bp = (key, name, n, customer) => {
    if (byName.has(name)) { existing.set(key, byName.get(name)); return; }
    ops.push({ id: key, spec: 'contacts', entity: 'businessPartner',
      body: { searchKey: key, name, taxID: nif(12345000 + n), customer, vendor: !customer } });
    ops.push({ id: `${key}-loc`, spec: 'contacts', entity: 'locationAddress', parentRef: key,
      body: { addressLine1: `Calle Bench ${n}`, cityName: 'Madrid', postalCode: '28013', country: '106' } });
  };
  for (let i = 1; i <= CUSTOMERS; i += 1) bp(`BENCH-C${pad(i)}`, `Cliente Bench ${pad(i)}`, i, true);
  for (let i = 1; i <= VENDORS; i += 1) bp(`BENCH-V${pad(i)}`, `Proveedor Bench ${pad(i)}`, 500 + i, false);
  for (let i = 1; i <= PRODUCTS; i += 1) {
    const key = `BENCH-P${pad(i)}`;
    if (!existing.has(key)) ops.push({ id: key, spec: 'product', entity: 'product', body: { searchKey: key, name: `Servicio Bench ${pad(i)}`, productType: 'S', stocked: false } });
  }
  for (let i = 0; i < ops.length; i += 30) {
    const result = await neo.request('POST', 'batch', { _onlyReturnIds: true, operations: ops.slice(i, i + 30) });
    for (const op of result.operations) existing.set(op.id, op.recordId);
  }
  const ids = (prefix, n) => Array.from({ length: n }, (_, i) => existing.get(`${prefix}${pad(i + 1)}`));
  console.log(`master data: ${ops.length} records created`);
  return { customers: ids('BENCH-C', CUSTOMERS), vendors: ids('BENCH-V', VENDORS), products: ids('BENCH-P', PRODUCTS) };
}

function dateBetween(from, to) {
  const d = new Date(from.getTime() + random() * (to.getTime() - from.getTime()));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}`;
}

// Build (deterministic, sequential) and run (concurrent) are split so the PRNG order never depends on timing.
function buildInvoice(spec, { bp, products, date }) {
  const lines = 1 + Math.floor(random() * 3);
  const operations = [{ id: 'inv', spec, entity: 'header', body: { businessPartner: bp, invoiceDate: date, accountingDate: date } }];
  for (let i = 0; i < lines; i += 1) {
    const price = between(40, 900);
    operations.push({ id: `l${i}`, spec, entity: 'lines', parentRef: 'inv',
      body: { product: pick(products), invoicedQuantity: 1 + Math.floor(random() * 5), unitPrice: price, listPrice: price } });
  }
  return { spec, operations };
}

async function runInvoice(neo, { spec, operations }) {
  const { operations: done } = await neo.request('POST', 'batch', { _onlyReturnIds: true, operations });
  const id = done[0].recordId;
  await neo.action(`${spec}/header`, id, 'documentAction', { docAction: 'CO' });
  await neo.action(`${spec}/header`, id, 'post', {});
}

function buildJournal({ accounts, periodOf, date, kind }) {
  // Income: bank debit / income credit; expense: one to five expense debits / bank credit.
  // shortcut: no business partner on journals — NEO refuses one with REFERENCE_NOT_ALLOWED even when
  // the selector offers it (ETP-6490 ledger, follow-up); the invoices carry the bPartner data.
  const lines = [];
  if (kind === 'income') {
    const amount = between(100, 5000);
    lines.push([accounts.bank, amount, 0], [pick(accounts.income), 0, amount]);
  } else {
    const parts = 1 + Math.floor(random() * 5);
    let total = 0;
    for (let i = 0; i < parts; i += 1) {
      const amount = between(20, 1500);
      total += amount;
      lines.push([pick(accounts.expense), amount, 0]);
    }
    lines.push([random() < 0.2 ? accounts.cash : accounts.bank, 0, Math.round(total * 100) / 100]);
  }
  const operations = [{ id: 'j', spec: 'manual-journals', entity: 'gLJournal',
    body: { description: `Bench ${kind} ${date}`, accountingDate: date, documentDate: date, period: periodOf(date), opening: false, multigeneralLedger: false } }];
  lines.forEach(([account, debit, credit], i) => operations.push({ id: `l${i}`, spec: 'manual-journals', entity: 'gLJournalLine', parentRef: 'j',
    body: { lineNo: (i + 1) * 10, accountingCombination: account, foreignCurrencyDebit: debit, foreignCurrencyCredit: credit, openItems: false } }));
  return { operations };
}

async function runJournal(neo, { operations }) {
  const { operations: done } = await neo.request('POST', 'batch', { _onlyReturnIds: true, operations });
  const id = done[0].recordId;
  await neo.action('manual-journals/gLJournal', id, 'documentAction', { docAction: 'CO' });
  await neo.request('POST', `not-posted-documents/header/${id}/action/post`, { tableId: '224', recordId: id }); // 224 = GL_Journal
}

const credentials = JSON.parse(readFileSync(credentialsPath, 'utf8'));
const neo = await connect({ baseUrl: BASE_URL, ...credentials });
console.log(`tenant ${neo.env.clientName} (${neo.env.clientId}, ${neo.env.environmentType})`);
const today = new Date();
const from = new Date(today.getFullYear() - 1, 0, 1);
const until = new Date(today.getTime() - 24 * 3600 * 1000);
await ensurePreviousYear(neo, today);
const periods = await openPeriods(neo, today);
const periodOf = (date) => periods.find((p) => p.periodType === 'S' && p.startingDate <= date && p.endingDate >= date)?.id;
const accounts = await resolveAccounts(neo);
const master = await ensureMasterData(neo);
const started = Date.now();

const SALES = Number(arg('sales-invoices', SALES_INVOICES));
const PURCHASES = Number(arg('purchase-invoices', PURCHASE_INVOICES));
const sales = Array.from({ length: SALES }, () =>
  buildInvoice('sales-invoice', { bp: pick(master.customers), products: master.products, date: dateBetween(from, until) }));
const purchases = Array.from({ length: PURCHASES }, () =>
  buildInvoice('purchase-invoice', { bp: pick(master.vendors), products: master.products, date: dateBetween(from, until) }));
// Journals fill the rest: their lines are their accounting rows; the runner reads the exact count afterwards.
const journals = [];
for (let rows = (SALES + PURCHASES) * ROWS_PER_INVOICE; rows < TARGET_ROWS;) {
  const j = buildJournal({ accounts, periodOf,
    date: dateBetween(from, until), kind: random() < 0.35 ? 'income' : 'expense' });
  rows += j.operations.length - 1;
  journals.push(j);
}
console.log(`sales invoices: ${sales.length}`);
await pool(sales, (doc) => runInvoice(neo, doc));
console.log(`purchase invoices: ${purchases.length}`);
await pool(purchases, (doc) => runInvoice(neo, doc));
console.log(`journals: ${journals.length}`);
await pool(journals, (doc) => runJournal(neo, doc));
console.log(`done in ${Math.round((Date.now() - started) / 1000)} s`);
