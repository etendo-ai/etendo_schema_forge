// @covers artifacts/inventory-stock-report/report-contract.json
/**
 * Dynamic Stock report (contract `sql.query`, filled by the engine's own
 * `applyPlaceholders`) vs the classic computation of
 * `InventoryStockReportHandler` (m_storage_detail x etgo_product_cost).
 * With dateTo = today and the same filters both must return the same
 * warehouse x product pairs, units and value.
 *
 * DB-backed, read-only, same pattern as schema_forge_core's
 * etgo-get-delivery-status.test.js: skips when no Etendo DB is reachable
 * (CI runners without Postgres), and sub-cases skip when the local dataset
 * has no row of the shape they need (negative stock, product without cost).
 * The classic SQL below is the handler's query without the org-tree
 * predicates (the dynamic side runs with no orgId, i.e. the whole tenant).
 */
import { describe, it, before, after, afterEach } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { createDbPool } from '../../../cli/src/db.js';
import { loadReportCli } from '../../../tools/app-shell/vite-plugins/report-cli.js';

const contract = JSON.parse(readFileSync(new URL('../report-contract.json', import.meta.url), 'utf8'));

let pool;
let dbAvailable = false;
let applyPlaceholders;
let today;
let clientId;
let defaultClientId;

/** Points the helpers at the tenant that actually has a row of the shape a case needs; false when none does. */
async function useClientWhere(condition) {
  const { rows } = await pool.query(
    `SELECT sd.ad_client_id FROM m_storage_detail sd JOIN m_product p ON p.m_product_id = sd.m_product_id
     WHERE ${condition} LIMIT 1`);
  if (!rows[0]) return false;
  clientId = rows[0].ad_client_id;
  return true;
}

const num = (v) => (v === null || v === undefined ? null : Number(v));
const key = (r) => `${r.warehouse_id}|${r.product_id}`;

/** The dynamic report's rows (only those flagged in_report), through the engine's substitution. */
async function dynamicRows(params = {}) {
  const sql = applyPlaceholders(contract.sql.query, {
    clientId,
    params: { dateTo: today, ...params },
    contract,
    locale: 'en_US',
  });
  const { rows } = await pool.query(sql);
  return rows.filter((r) => r.in_report === true);
}

/** InventoryStockReportHandler's SELECT, ids instead of names, no org-tree predicates. */
async function classicRows({ warehouseId, categoryId, includeZero = false } = {}) {
  const args = [clientId];
  let extra = '';
  if (warehouseId) { args.push(warehouseId); extra += ` AND wh.m_warehouse_id = $${args.length}`; }
  if (categoryId) { args.push(categoryId); extra += ` AND p.m_product_category_id = $${args.length}`; }
  const sql = `
    SELECT wh.m_warehouse_id AS warehouse_id, p.m_product_id AS product_id,
           COALESCE(SUM(sd.qtyonhand), 0) AS qty,
           etgo_product_cost(p.m_product_id) AS unit_cost,
           COALESCE(SUM(sd.qtyonhand), 0) * etgo_product_cost(p.m_product_id) AS value
    FROM m_product p
    CROSS JOIN m_warehouse wh
    LEFT JOIN m_product_category pc ON pc.m_product_category_id = p.m_product_category_id
    LEFT JOIN m_locator l ON l.m_warehouse_id = wh.m_warehouse_id
    LEFT JOIN m_storage_detail sd ON sd.m_locator_id = l.m_locator_id AND sd.m_product_id = p.m_product_id
    WHERE p.ad_client_id = $1 AND p.isactive = 'Y'
      AND COALESCE(pc.em_etgo_issystemcategory, 'N') <> 'Y'
      AND wh.ad_client_id = $1 AND wh.isactive = 'Y' ${extra}
    GROUP BY wh.m_warehouse_id, p.m_product_id
    HAVING (COALESCE(SUM(sd.qtyonhand), 0) <> 0
      OR (${includeZero ? 'true' : 'false'} AND EXISTS (
        SELECT 1 FROM m_transaction t JOIN m_locator tl ON tl.m_locator_id = t.m_locator_id
        WHERE t.m_product_id = p.m_product_id AND tl.m_warehouse_id = wh.m_warehouse_id)))`;
  return (await pool.query(sql, args)).rows;
}

/** Same pairs, same units and same value (null cost stays null on both sides). */
function assertSameStock(dynamic, classic, label) {
  const byKey = (rows) => new Map(rows.map((r) => [key(r), r]));
  const d = byKey(dynamic);
  const c = byKey(classic);
  assert.deepEqual([...d.keys()].sort(), [...c.keys()].sort(), `${label}: warehouse x product pairs differ`);
  for (const [k, cr] of c) {
    const dr = d.get(k);
    assert.equal(num(dr.qty), num(cr.qty), `${label}: qty differs for ${k}`);
    assert.equal(num(dr.unit_cost), num(cr.unit_cost), `${label}: unit cost differs for ${k}`);
    assert.equal(num(dr.value), num(cr.value), `${label}: value differs for ${k}`);
  }
}

before(async () => {
  try {
    pool = createDbPool();
    await pool.query('SELECT 1');
    ({ applyPlaceholders } = await loadReportCli('report-sql'));
    today = (await pool.query(`SELECT to_char(current_date, 'YYYY-MM-DD') AS d`)).rows[0].d;
    // The tenant with the most movement history: the richest dataset for the comparison.
    const { rows } = await pool.query(
      `SELECT ad_client_id FROM m_transaction GROUP BY ad_client_id ORDER BY count(*) DESC LIMIT 1`);
    clientId = rows[0]?.ad_client_id;
    defaultClientId = clientId;
    dbAvailable = Boolean(clientId);
  } catch {
    dbAvailable = false;
  }
});

after(async () => {
  if (pool) await pool.end();
});

describe('inventory-stock-report dynamic SQL vs classic stock computation (dateTo = today)', () => {
  afterEach(() => { clientId = defaultClientId; });

  it('no filters: same warehouse x product pairs, units and value', async (t) => {
    if (!dbAvailable) return t.skip('Etendo DB not reachable');
    const dynamic = await dynamicRows();
    assert.ok(dynamic.length > 0, 'dataset has stock rows to compare');
    assertSameStock(dynamic, await classicRows(), 'no filters');
  });

  it('one warehouse filter', async (t) => {
    if (!dbAvailable) return t.skip('Etendo DB not reachable');
    const all = await classicRows();
    const warehouseId = all[0]?.warehouse_id;
    if (!warehouseId) return t.skip('no stock rows');
    const dynamic = await dynamicRows({ M_Warehouse_ID: warehouseId });
    assert.ok(dynamic.every((r) => r.warehouse_id === warehouseId));
    assertSameStock(dynamic, await classicRows({ warehouseId }), 'one warehouse');
  });

  it('one category filter', async (t) => {
    if (!dbAvailable) return t.skip('Etendo DB not reachable');
    const { rows } = await pool.query(
      `SELECT DISTINCT p.m_product_category_id AS id FROM m_product p
       JOIN m_storage_detail sd ON sd.m_product_id = p.m_product_id
       WHERE p.ad_client_id = $1 AND sd.qtyonhand <> 0 AND p.m_product_category_id IS NOT NULL LIMIT 1`, [clientId]);
    const categoryId = rows[0]?.id;
    if (!categoryId) return t.skip('no categorised product with stock');
    const dynamic = await dynamicRows({ M_Product_Category_ID: categoryId });
    assert.ok(dynamic.length > 0);
    assertSameStock(dynamic, await classicRows({ categoryId }), 'one category');
  });

  it('includeZeroStock on: the zero-stock pairs that had movement are the same', async (t) => {
    if (!dbAvailable) return t.skip('Etendo DB not reachable');
    const dynamic = await dynamicRows({ includeZeroStock: 'true' });
    const classic = await classicRows({ includeZero: true });
    assertSameStock(dynamic, classic, 'includeZero');
    assert.ok(classic.length >= (await classicRows()).length);
  });

  it('a product without cost keeps a null unit cost and value on both sides', async (t) => {
    if (!dbAvailable) return t.skip('Etendo DB not reachable');
    await useClientWhere('sd.qtyonhand <> 0 AND etgo_product_cost(sd.m_product_id) IS NULL');
    const classic = (await classicRows()).filter((r) => r.unit_cost === null);
    if (classic.length === 0) return t.skip('dataset has no stocked product without cost');
    const dynamic = (await dynamicRows()).filter((r) => r.unit_cost === null);
    assert.deepEqual(dynamic.map(key).sort(), classic.map(key).sort());
    assert.ok(dynamic.every((r) => r.value === null && num(r.qty) !== 0));
  });

  it('a product with negative stock keeps its negative units and negative value', async (t) => {
    if (!dbAvailable) return t.skip('Etendo DB not reachable');
    await useClientWhere('sd.qtyonhand < 0');
    const classic = (await classicRows()).filter((r) => num(r.qty) < 0);
    if (classic.length === 0) return t.skip('dataset has no negative stock');
    const dynamic = (await dynamicRows()).filter((r) => num(r.qty) < 0);
    assert.deepEqual(dynamic.map(key).sort(), classic.map(key).sort());
    for (const r of dynamic) {
      const c = classic.find((x) => key(x) === key(r));
      assert.equal(num(r.qty), num(c.qty));
      assert.equal(num(r.value), num(c.value));
    }
  });
});
