// @covers scripts/check-neo-validation-drift.js
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  canonical,
  compareSpec,
  loadColumnNames,
  parseRows,
  run,
} from '../check-neo-validation-drift.js';

const COLUMN_SQL = 'SELECT DISTINCT c.ad_table_id, c.ad_column_id, c.columnname FROM ad_column c';

function xmlOf(table, rows) {
  const body = rows.map((row) => {
    const cols = Object.entries(row)
      .map(([k, v]) => `<!--${k}--><${k}><![CDATA[${v}]]></${k}>`).join('\n');
    return `<!--ROW-->  <${table}>\n${cols}\n</${table}>`;
  }).join('\n');
  return `<?xml version='1.0' encoding='UTF-8'?>\n<data>\n${body}\n</data>\n`;
}

const DISCOUNT_RULE = { min: 0, max: 100 };

// One spec (S1) with tab T1 → entity E1; column C1 = discount, C2 = qty.
function baseXml({ mcpDiscount = JSON.stringify({ validation: DISCOUNT_RULE }), mcpQty = '' } = {}) {
  return {
    specs: [{ ETGO_SF_SPEC_ID: 'S1', NAME: 'sales-order' }],
    entities: [{ ETGO_SF_ENTITY_ID: 'E1', ETGO_SF_SPEC_ID: 'S1', AD_TAB_ID: 'T1' }],
    fields: [
      { ETGO_SF_ENTITY_ID: 'E1', AD_COLUMN_ID: 'C1', MCP_CONFIG: mcpDiscount },
      { ETGO_SF_ENTITY_ID: 'E1', AD_COLUMN_ID: 'C2', MCP_CONFIG: mcpQty },
    ],
  };
}

const COLUMNS = new Map([['C1', 'discount'], ['C2', 'qty'], ['C3', 'ad_client_id']]);

function contractOf(fields, tabId = 'T1') {
  return { backendContract: { entities: { lines: { tabId, fields } } } };
}

describe('parseRows', () => {
  it('reads the CDATA value of each column per row and ignores the <!--ID--> prefixes', () => {
    const xml = xmlOf('ETGO_SF_FIELD', [
      { ETGO_SF_FIELD_ID: 'F1', MCP_CONFIG: '{"validation":{"max":100}}' },
      { ETGO_SF_FIELD_ID: 'F2', MCP_CONFIG: '' },
    ]);
    assert.deepEqual(parseRows(xml, 'ETGO_SF_FIELD'), [
      { ETGO_SF_FIELD_ID: 'F1', MCP_CONFIG: '{"validation":{"max":100}}' },
      { ETGO_SF_FIELD_ID: 'F2', MCP_CONFIG: '' },
    ]);
  });

  it('returns no rows for another table', () => {
    assert.deepEqual(parseRows(xmlOf('ETGO_SF_SPEC', [{ NAME: 'x' }]), 'ETGO_SF_FIELD'), []);
  });
});

describe('canonical', () => {
  it('ignores key order, also in nested objects', () => {
    assert.equal(canonical({ b: 1, a: { y: 2, x: [1, 2] } }), canonical({ a: { x: [1, 2], y: 2 }, b: 1 }));
  });

  it('treats {}, null and undefined as none', () => {
    assert.equal(canonical({}), null);
    assert.equal(canonical(null), null);
    assert.equal(canonical(undefined), null);
  });

  it('keeps different values different', () => {
    assert.notEqual(canonical({ max: 100 }), canonical({ max: 99 }));
  });
});

describe('compareSpec', () => {
  it('reports no finding when contract and export validation are equal (any key order)', () => {
    const xml = baseXml({ mcpDiscount: JSON.stringify({ validation: { max: 100, min: 0 } }) });
    assert.deepEqual(compareSpec('sales-order', contractOf([{ column: 'Discount', validation: DISCOUNT_RULE }]), xml, COLUMNS), []);
  });

  it('reports a finding when the validation differs', () => {
    const xml = baseXml({ mcpDiscount: JSON.stringify({ validation: { min: 0, max: 50 } }) });
    const findings = compareSpec('sales-order', contractOf([{ column: 'Discount', validation: DISCOUNT_RULE }]), xml, COLUMNS);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].field, 'Discount');
    assert.equal(findings[0].reason, 'validation differs');
    assert.equal(findings[0].expected, canonical(DISCOUNT_RULE));
    assert.equal(findings[0].actual, canonical({ min: 0, max: 50 }));
  });

  it('reports a stale export validation when the contract has none', () => {
    const findings = compareSpec('sales-order', contractOf([{ column: 'discount' }]), baseXml(), COLUMNS);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].expected, null);
    assert.equal(findings[0].actual, canonical(DISCOUNT_RULE));
  });

  it('counts an MCP_CONFIG with other sections but no validation as none', () => {
    const xml = baseXml({ mcpDiscount: JSON.stringify({ fields: { a: 1 } }) });
    assert.deepEqual(compareSpec('sales-order', contractOf([{ column: 'discount' }]), xml, COLUMNS), []);
    const findings = compareSpec('sales-order', contractOf([{ column: 'discount', validation: DISCOUNT_RULE }]), xml, COLUMNS);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].actual, null);
  });

  it('reports an unparseable MCP_CONFIG as drift', () => {
    const xml = baseXml({ mcpDiscount: '{not json' });
    const findings = compareSpec('sales-order', contractOf([{ column: 'discount' }]), xml, COLUMNS);
    assert.equal(findings.length, 1);
    assert.match(findings[0].actual, /__unparseableMcpConfig/);
  });

  it('skips a column with no ETGO_SF_FIELD row', () => {
    const contract = contractOf([{ column: 'AD_Client_ID', validation: { required: true } }]);
    assert.deepEqual(compareSpec('sales-order', contract, baseXml(), COLUMNS), []);
  });

  it('matches column names case-insensitively', () => {
    const contract = contractOf([{ column: 'QTY', validation: { min: 1 } }]);
    const findings = compareSpec('sales-order', contract, baseXml(), COLUMNS);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].field, 'QTY');
  });

  it('returns one "spec not exported" finding when the spec has no ETGO_SF_SPEC row', () => {
    const findings = compareSpec('purchase-order', contractOf([{ column: 'discount', validation: DISCOUNT_RULE }]), baseXml(), COLUMNS);
    assert.equal(findings.length, 1);
    assert.match(findings[0].reason, /spec not exported/);
  });

  it('matches the entity by spec and tab, never mixing in the same tab under another spec', () => {
    const xml = baseXml();
    xml.specs.push({ ETGO_SF_SPEC_ID: 'S2', NAME: 'sales-quotation' });
    xml.entities.push({ ETGO_SF_ENTITY_ID: 'E2', ETGO_SF_SPEC_ID: 'S2', AD_TAB_ID: 'T1' });
    xml.fields.push({ ETGO_SF_ENTITY_ID: 'E2', AD_COLUMN_ID: 'C1', MCP_CONFIG: '' });
    const contract = contractOf([{ column: 'discount', validation: DISCOUNT_RULE }]);
    assert.deepEqual(compareSpec('sales-order', contract, xml, COLUMNS), []);
    const findings = compareSpec('sales-quotation', contract, xml, COLUMNS);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].actual, null);
  });
});

describe('loadColumnNames', () => {
  let dir;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'neo-drift-cache-'));
    writeFileSync(join(dir, 'columns.json'), JSON.stringify({
      sql: `  ${COLUMN_SQL}`,
      versions: {
        v1: { rows: [{ ad_column_id: 'C1', columnname: 'Discount' }] },
        v2: { rows: [{ ad_column_id: 'C2', columnname: 'QtyOrdered' }] },
      },
    }));
    writeFileSync(join(dir, 'other.json'), JSON.stringify({
      sql: 'SELECT ad_column_id, columnname FROM ad_field',
      versions: { v1: { rows: [{ ad_column_id: 'C9', columnname: 'Other' }] } },
    }));
    writeFileSync(join(dir, 'notes.txt'), 'not json');
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  it('reads only the ad_column query file, across all its versions, lower-casing names', () => {
    assert.deepEqual([...loadColumnNames(dir)].sort(), [['C1', 'discount'], ['C2', 'qtyordered']]);
  });

  it('returns an empty map when the cache dir does not exist', () => {
    assert.equal(loadColumnNames(join(dir, 'missing')).size, 0);
  });
});

describe('run', () => {
  let root;
  let xmlDir;

  function writeContract(spec, fields, tabId = 'T1') {
    mkdirSync(join(root, 'artifacts', spec), { recursive: true });
    writeFileSync(join(root, 'artifacts', spec, 'contract.json'), JSON.stringify(contractOf(fields, tabId)));
  }

  before(() => {
    root = mkdtempSync(join(tmpdir(), 'neo-drift-run-'));
    xmlDir = join(root, 'sourcedata');
    mkdirSync(xmlDir);
    mkdirSync(join(root, 'cli/cache/ad-snapshot'), { recursive: true });
    writeFileSync(join(root, 'cli/cache/ad-snapshot/cols.json'), JSON.stringify({
      sql: COLUMN_SQL,
      versions: { v1: { rows: [{ ad_column_id: 'C1', columnname: 'Discount' }] } },
    }));
    writeFileSync(join(xmlDir, 'ETGO_SF_SPEC.xml'), xmlOf('ETGO_SF_SPEC', [
      { ETGO_SF_SPEC_ID: 'S1', NAME: 'sales-order' },
      { ETGO_SF_SPEC_ID: 'S2', NAME: 'product' },
    ]));
    writeFileSync(join(xmlDir, 'ETGO_SF_ENTITY.xml'), xmlOf('ETGO_SF_ENTITY', [
      { ETGO_SF_ENTITY_ID: 'E1', ETGO_SF_SPEC_ID: 'S1', AD_TAB_ID: 'T1' },
      { ETGO_SF_ENTITY_ID: 'E2', ETGO_SF_SPEC_ID: 'S2', AD_TAB_ID: 'T1' },
    ]));
    writeFileSync(join(xmlDir, 'ETGO_SF_FIELD.xml'), xmlOf('ETGO_SF_FIELD', [
      { ETGO_SF_ENTITY_ID: 'E1', AD_COLUMN_ID: 'C1', MCP_CONFIG: '{"fields":{}}' },
      { ETGO_SF_ENTITY_ID: 'E2', AD_COLUMN_ID: 'C1', MCP_CONFIG: '' },
    ]));
    writeContract('sales-order', [{ column: 'Discount', validation: DISCOUNT_RULE }]);
    writeContract('product', [{ column: 'Discount', validation: DISCOUNT_RULE }]);
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  it('fails an enforced spec with drift and lists its fields', () => {
    const { code, lines } = run({ root, xmlDir, enforced: ['sales-order'] });
    assert.equal(code, 1);
    assert.ok(lines.some((l) => l.startsWith('FAIL') && l.includes('sales-order: 1 field(s) drift')), lines.join('\n'));
    assert.ok(lines.some((l) => l.includes('lines.Discount: validation differs')), lines.join('\n'));
  });

  it('warns without failing for a non-enforced spec and hides its fields unless verbose', () => {
    writeContract('sales-order', [{ column: 'Discount' }]);
    try {
      const { code, lines } = run({ root, xmlDir, enforced: ['sales-order'] });
      assert.equal(code, 0);
      assert.ok(lines.some((l) => l.startsWith('WARN') && l.includes('product: 1 field(s) drift')), lines.join('\n'));
      assert.ok(lines.includes('OK    sales-order'), lines.join('\n'));
      assert.ok(!lines.some((l) => l.includes('lines.Discount')), lines.join('\n'));

      const verbose = run({ root, xmlDir, enforced: ['sales-order'], verbose: true });
      assert.ok(verbose.lines.some((l) => l.includes('lines.Discount: validation differs')), verbose.lines.join('\n'));
    } finally {
      writeContract('sales-order', [{ column: 'Discount', validation: DISCOUNT_RULE }]);
    }
  });

  it('fails an enforced spec without contract.json', () => {
    const { code, lines } = run({ root, xmlDir, enforced: ['purchase-order'] });
    assert.equal(code, 1);
    assert.ok(lines.some((l) => l.includes('purchase-order: enforced but artifacts/purchase-order/contract.json is missing')),
      lines.join('\n'));
  });

  it('exits 2 when the XML dir is missing', () => {
    const { code, lines } = run({ root, xmlDir: join(root, 'nope') });
    assert.equal(code, 2);
    assert.match(lines[0], /ETGO_SF_\*\.xml not found/);
  });
});
