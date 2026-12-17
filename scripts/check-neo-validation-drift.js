#!/usr/bin/env node
// check-neo-validation-drift.js
//
// Compares every window's contract field `validation` (backendContract) with the
// `validation` section of the exported ETGO_SF_FIELD.MCP_CONFIG in com.etendoerp.go.
// NEO enforces only what is in MCP_CONFIG, so a contract constraint that never reached
// the export is silently unenforced (ETP-6817: discount 150 accepted on order lines).
//
// Windows in ENFORCED_SPECS fail the check (exit 1); every other window is reported
// without failing. ETP-6839 grows the list to all windows.
//
// Usage: node scripts/check-neo-validation-drift.js [--xml-dir <sourcedata>] [--verbose]

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENFORCED_SPECS = ['sales-order', 'sales-quotation', 'purchase-order'];

const DEFAULT_XML_DIRS = [
  '../modules/com.etendoerp.go/src-db/database/sourcedata',
  'etendo_core/modules/com.etendoerp.go/src-db/database/sourcedata',
];
// The AD cache query that lists ad_column_id + columnname for every table of a window.
const COLUMN_SQL_PREFIX = 'SELECT DISTINCT c.ad_table_id, c.ad_column_id, c.columnname';

/** Parses the rows of an exported sourcedata XML into plain objects (CDATA values only). */
export function parseRows(xml, table) {
  const rows = [];
  const rowRe = new RegExp(`<${table}>([\\s\\S]*?)</${table}>`, 'g');
  const colRe = /<([A-Z0-9_]+)><!\[CDATA\[([\s\S]*?)\]\]><\/\1>/g;
  for (const [, body] of xml.matchAll(rowRe)) {
    const row = {};
    for (const [, col, value] of body.matchAll(colRe)) row[col] = value;
    rows.push(row);
  }
  return rows;
}

/** Stable JSON so key order never counts as drift. */
export function canonical(value) {
  if (value == null || (typeof value === 'object' && Object.keys(value).length === 0)) return null;
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function mcpValidation(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw)?.validation ?? null;
  } catch {
    return { __unparseableMcpConfig: raw };
  }
}

/** ad_column_id → lower-case column name, from every version of the AD cache column query. */
export function loadColumnNames(cacheDir) {
  const names = new Map();
  if (!existsSync(cacheDir)) return names;
  for (const file of readdirSync(cacheDir).filter((f) => f.endsWith('.json'))) {
    const data = JSON.parse(readFileSync(join(cacheDir, file), 'utf8'));
    if (!data.sql?.trim().startsWith(COLUMN_SQL_PREFIX)) continue;
    for (const version of Object.values(data.versions ?? {})) {
      for (const row of version.rows ?? []) names.set(row.ad_column_id, row.columnname.toLowerCase());
    }
  }
  return names;
}

/**
 * Returns the drift findings of one window: each is { entity, field, expected, actual, reason }.
 * `xml` = { specs, entities, fields } parsed rows; `columnNames` = ad_column_id → lower-case name.
 */
export function compareSpec(specName, contract, xml, columnNames) {
  const findings = [];
  const spec = xml.specs.find((s) => s.NAME === specName);
  if (!spec) return [{ entity: '-', field: '-', reason: 'spec not exported (no ETGO_SF_SPEC row)' }];

  for (const [entityKey, entity] of Object.entries(contract.backendContract?.entities ?? {})) {
    const columnFields = (entity.fields ?? []).filter((f) => f.column);
    const sfEntity = xml.entities.find(
      (e) => e.ETGO_SF_SPEC_ID === spec.ETGO_SF_SPEC_ID && e.AD_TAB_ID === String(entity.tabId),
    );
    if (!sfEntity) {
      if (columnFields.some((f) => canonical(f.validation))) {
        findings.push({ entity: entityKey, field: '-', reason: `entity not exported (tab ${entity.tabId})` });
      }
      continue;
    }
    const rowsByColumn = new Map();
    for (const row of xml.fields) {
      if (row.ETGO_SF_ENTITY_ID !== sfEntity.ETGO_SF_ENTITY_ID) continue;
      const name = columnNames.get(row.AD_COLUMN_ID);
      if (name) rowsByColumn.set(name, row);
    }
    for (const field of columnFields) {
      const expected = canonical(field.validation);
      const row = rowsByColumn.get(field.column.toLowerCase());
      // Same as sf-push-neo: a column without an ETGO_SF_FIELD row (system columns such as
      // AD_Client_ID, Created) is never written, so there is nothing a push could fix.
      if (!row) continue;
      const actual = canonical(mcpValidation(row.MCP_CONFIG));
      if (expected !== actual) {
        findings.push({ entity: entityKey, field: field.column, expected, actual, reason: 'validation differs' });
      }
    }
  }
  return findings;
}

function formatFinding(f) {
  const values = f.expected !== undefined ? ` contract=${f.expected ?? 'none'} exported=${f.actual ?? 'none'}` : '';
  return `    ${f.entity}.${f.field}: ${f.reason}${values}`;
}

export function run({ root = process.cwd(), xmlDir, verbose = false, enforced = ENFORCED_SPECS } = {}) {
  const dir = xmlDir ?? DEFAULT_XML_DIRS.map((d) => resolve(root, d)).find((d) => existsSync(d));
  if (!dir || !existsSync(join(dir, 'ETGO_SF_FIELD.xml'))) {
    return { code: 2, lines: [`check-neo-validation-drift: ETGO_SF_*.xml not found (pass --xml-dir <com.etendoerp.go/src-db/database/sourcedata>)`] };
  }
  const read = (t) => parseRows(readFileSync(join(dir, `${t}.xml`), 'utf8'), t);
  const xml = { specs: read('ETGO_SF_SPEC'), entities: read('ETGO_SF_ENTITY'), fields: read('ETGO_SF_FIELD') };
  const columnNames = loadColumnNames(resolve(root, 'cli/cache/ad-snapshot'));

  const artifactsDir = resolve(root, 'artifacts');
  const specs = readdirSync(artifactsDir).filter((d) => existsSync(join(artifactsDir, d, 'contract.json'))).sort();
  const lines = [];
  let failed = 0;
  for (const spec of specs) {
    const contract = JSON.parse(readFileSync(join(artifactsDir, spec, 'contract.json'), 'utf8'));
    if (!contract.backendContract?.entities) continue;
    const isEnforced = enforced.includes(spec);
    const findings = compareSpec(spec, contract, xml, columnNames);
    if (findings.length === 0) {
      if (isEnforced || verbose) lines.push(`OK    ${spec}`);
      continue;
    }
    if (isEnforced) failed++;
    lines.push(`${isEnforced ? 'FAIL ' : 'WARN '} ${spec}: ${findings.length} field(s) drift${isEnforced ? '' : ' (not enforced yet, ETP-6839)'}`);
    if (isEnforced || verbose) lines.push(...findings.map(formatFinding));
  }
  for (const spec of enforced.filter((s) => !specs.includes(s))) {
    failed++;
    lines.push(`FAIL  ${spec}: enforced but artifacts/${spec}/contract.json is missing`);
  }
  if (failed) {
    lines.push('', `${failed} enforced window(s) drift: push them to NEO (npx sf-push-neo <spec>) and run ./gradlew export.database, then commit the ETGO_SF_FIELD.xml diff.`);
  }
  return { code: failed ? 1 : 0, lines };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const xmlIdx = args.indexOf('--xml-dir');
  const { code, lines } = run({
    xmlDir: xmlIdx >= 0 ? resolve(args[xmlIdx + 1]) : undefined,
    verbose: args.includes('--verbose'),
  });
  (code ? console.error : console.log)(lines.join('\n'));
  process.exit(code);
}
