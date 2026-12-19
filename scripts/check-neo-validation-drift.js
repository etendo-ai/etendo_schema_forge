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

/** ETGO_SF_FIELD rows of one entity grouped by lower-case column name, plus the rows whose column is unknown. */
function rowsOfEntity(sfEntity, xml, columnNames) {
  const byColumn = new Map();
  let unresolved = 0;
  for (const row of xml.fields) {
    if (row.ETGO_SF_ENTITY_ID !== sfEntity.ETGO_SF_ENTITY_ID) continue;
    const name = columnNames.get(row.AD_COLUMN_ID);
    if (!name) {
      if (row.AD_COLUMN_ID) unresolved++;
      continue;
    }
    // Two SF rows on one column (sf-push-neo writes the first): every one is checked.
    byColumn.set(name, [...(byColumn.get(name) ?? []), row]);
  }
  return { byColumn, unresolved };
}

/** Drift findings of one contract entity against its exported ETGO_SF_ENTITY rows. */
export function compareEntity(entityKey, entity, sfEntity, xml, columnNames) {
  const columnFields = (entity.fields ?? []).filter((f) => f.column);
  if (!sfEntity) {
    return columnFields.some((f) => canonical(f.validation))
      ? [{ entity: entityKey, field: '-', reason: `entity not exported (tab ${entity.tabId})` }]
      : [];
  }
  const { byColumn, unresolved } = rowsOfEntity(sfEntity, xml, columnNames);
  const findings = [];
  for (const field of columnFields) {
    const expected = canonical(field.validation);
    const rows = byColumn.get(field.column.toLowerCase());
    if (!rows) {
      // The row may be one whose AD_COLUMN_ID the AD cache does not know: unverifiable, not OK.
      if (unresolved > 0 && expected) {
        findings.push({ entity: entityKey, field: field.column, reason: `AD cache missing column (${unresolved} unresolved row(s) in entity; refresh cli/cache/ad-snapshot)` });
      }
      // Otherwise, as in sf-push-neo: a column without an ETGO_SF_FIELD row (AD_Client_ID,
      // Created...) is never written, so there is nothing a push could fix.
      continue;
    }
    for (const row of rows) {
      const actual = canonical(mcpValidation(row.MCP_CONFIG));
      if (expected !== actual) {
        findings.push({ entity: entityKey, field: field.column, expected, actual, reason: 'validation differs' });
      }
    }
  }
  return findings;
}

/**
 * Returns the drift findings of one window: each is { entity, field, expected, actual, reason }.
 * `xml` = { specs, entities, fields } parsed rows; `columnNames` = ad_column_id → lower-case name.
 */
export function compareSpec(specName, contract, xml, columnNames) {
  const spec = xml.specs.find((s) => s.NAME === specName);
  if (!spec) return [{ entity: '-', field: '-', reason: 'spec not exported (no ETGO_SF_SPEC row)' }];
  return Object.entries(contract.backendContract?.entities ?? {}).flatMap(([entityKey, entity]) => {
    const sfEntity = xml.entities.find(
      (e) => e.ETGO_SF_SPEC_ID === spec.ETGO_SF_SPEC_ID && e.AD_TAB_ID === String(entity.tabId),
    );
    return compareEntity(entityKey, entity, sfEntity, xml, columnNames);
  });
}

function formatFinding(f) {
  const values = f.expected !== undefined ? ` contract=${f.expected ?? 'none'} exported=${f.actual ?? 'none'}` : '';
  return `    ${f.entity}.${f.field}: ${f.reason}${values}`;
}

/** Report lines of one window; `failed` is true when it breaks the check. */
function specReport(spec, contract, ctx) {
  const isEnforced = ctx.enforced.includes(spec);
  if (!contract.backendContract?.entities) {
    return isEnforced
      ? { failed: true, lines: [`FAIL  ${spec}: enforced but contract.json has no backendContract.entities`] }
      : { failed: false, lines: [] };
  }
  const findings = compareSpec(spec, contract, ctx.xml, ctx.columnNames);
  if (findings.length === 0) {
    return { failed: false, lines: isEnforced || ctx.verbose ? [`OK    ${spec}`] : [] };
  }
  const head = isEnforced
    ? `FAIL  ${spec}: ${findings.length} field(s) drift`
    : `WARN  ${spec}: ${findings.length} field(s) drift (not enforced yet, ETP-6839)`;
  const details = isEnforced || ctx.verbose ? findings.map(formatFinding) : [];
  return { failed: isEnforced, lines: [head, ...details] };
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
  const ctx = { xml, columnNames, enforced, verbose };
  for (const spec of specs) {
    const contract = JSON.parse(readFileSync(join(artifactsDir, spec, 'contract.json'), 'utf8'));
    const report = specReport(spec, contract, ctx);
    if (report.failed) failed++;
    lines.push(...report.lines);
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
  const xmlArg = xmlIdx >= 0 ? args[xmlIdx + 1] : undefined;
  const { code, lines } = xmlIdx >= 0 && (!xmlArg || xmlArg.startsWith('--'))
    ? { code: 2, lines: ['Usage: node scripts/check-neo-validation-drift.js [--xml-dir <sourcedata>] [--verbose]'] }
    : run({ xmlDir: xmlArg ? resolve(xmlArg) : undefined, verbose: args.includes('--verbose') });
  (code ? console.error : console.log)(lines.join('\n'));
  process.exit(code);
}
