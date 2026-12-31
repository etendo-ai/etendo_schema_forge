/**
 * Vite plugin: Report API
 *
 * Exposes endpoints for migrated Jasper reports:
 *   GET  /api/reports                    — list available migrated reports
 *   POST /api/reports/printables       — authorized documents and list exports
 *   POST /api/reports/:id/query          — report data as JSON for the interactive view (ETP-6080)
 *   POST /api/reports/:id/render         — render via jsreport (returns HTML/PDF/etc)
 */

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
const _require = createRequire(import.meta.url);
import { resolve, join } from 'node:path';
import { registerReportHelpers, buildJsreportHelpersString, computeDocumentQrDataUrl } from '../../../templates/reports/helpers/report-html-helpers.js';
import { loadReportCli } from './report-cli.js';

// ETP-5460: every shared report-* module (plus the jasper extractor) is now
// loaded through loadReportCli() instead of a static import, so a
// LOCAL_CORE=1 dev run consumes schema_forge_core's own source (report-auth.js
// is new in this change and not yet published) while a normal run keeps
// resolving the published @etendo-ai/schema-forge-cli package exactly as
// every static import here always has. See report-cli.js / design id 455
// ("Local verification of the plugin") and tasks id 458 (WU3.1/WU3.2).
const { REPORT_UI_STRINGS, pickLabel, buildContractLabels } = await loadReportCli('report-i18n');
// buildRenderJournal / buildRenderLedger default to null (old export) until the published core carries ETP-6513 / ETP-6512.
// buildRenderTaxes (ETP-6618, the Tax Report's dynamic view) likewise.
const { resolveGrouping, buildNestedGroups, buildAccountReportTree, buildRenderAccountTree, buildRenderChartTree, foldOpeningBalance, foldAggregateRows, buildRenderJournal = () => null, buildRenderLedger = () => null, buildRenderTaxes = () => null } =
  await loadReportCli('report-grouping');
const { applyPlaceholders } = await loadReportCli('report-sql');
const { filterAndTransformParams } = await loadReportCli('report-filters');
const { hydrateDocumentBranding, resolveCompanyLogoDataUrl } = await loadReportCli('report-branding');

const LOGO_DB_TIMEOUT_MS = 3000;
const { resolveReportSession, reportAuthErrorBody, assertReportOrgAccess, assertReportAccess } = await loadReportCli('report-auth');
// isChartTreeRender defaults off until the published core carries ETP-6084.
// ETP-6942: resolveRenderParams (the groups format as the default of a grouped listing) leaves the params alone until then.
// ETP-6417: the same for the grouped listing (`tree: 'groups'`, the Stock report) and the access id a contract may borrow.
const { handleReportQuery, runReportSql, isChartTreeRender = () => false, isGroupsTreeRender = () => false, reportAccessId = (_dir, id) => id, invalidDateParam = () => null, resolveRenderParams = (_dir, _id, params) => params } = await loadReportCli('report-query');
const CHART_TREE_SUPPORTED = typeof buildRenderChartTree === 'function';
const { buildRenderGroupsTree, groupsTemplateFile } = await loadReportCli('report-groups').catch(() => ({}));
const GROUPS_TREE_SUPPORTED = typeof buildRenderGroupsTree === 'function';
const { buildPeriodMeta, normalizeCompareMode, maxPeriodBucketsFor } = await loadReportCli('report-periods');
// ETP-6711: the Excel opt-in (contract.xlsxSheet: autofilter + frozen header row), the SAME module the report server applies. It needs
// a core that ships it and jszip resolvable from there; otherwise the Excel simply comes out unfiltered, the export never fails.
const { xlsxSheetOptionsFor, applyXlsxSheetOptions } = await loadReportCli('xlsx-sheet-options').catch((e) => {
  console.warn(`[report-api] xlsxSheet post-processing disabled (${e.message.split('\n')[0]})`);
  return {};
});

const ARTIFACTS_DIR = resolve(import.meta.dirname, '../../../artifacts');
const ROOT = resolve(ARTIFACTS_DIR, '..');
const DEFAULT_ETENDO_URL = 'http://localhost:8080/etendo';
// ETP-5666 — set by the plugin factory from the `etendoUrl` / `jsreportUrl`
// options that vite.config.js resolves via loadEnv (.env.local). The
// ETENDO_URL / JSREPORT_URL env vars are only a fallback: Vite never copies
// .env.local into process.env, so reading them alone sent session checks to
// the default context (404 → 401 → logout).
let etendoUrl = DEFAULT_ETENDO_URL;
const loadTemplates = () => import('../../../templates/reports/printables.js');
const REPORT_PARTIALS_DIR = resolve(ROOT, 'templates', 'reports');

function expandReportPartials(templateContent) {
  const brandingPartial = readFileSync(join(REPORT_PARTIALS_DIR, 'document-branding.hbs'), 'utf8');
  return templateContent.replace(/\{\{>\s*document-branding\s*\}\}/g, brandingPartial);
}

// ETP-4314 — instance-wide currency separators, fetched once from the same
// NEO Headless config endpoint the browser reads (currencyFormatConfig.js),
// so both sides of the jsreport helper string bake in the same values instead
// of hardcoding them independently. Fails soft to '.'/',' — a config outage
// must never break report rendering.
let currencySeparatorsPromise = null;
async function getReportCurrencySeparators() {
  if (currencySeparatorsPromise) return currencySeparatorsPromise;
  currencySeparatorsPromise = fetch(`${etendoUrl}/sws/neo/currency-format`)
    .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`status ${res.status}`))))
    .then((data) => ({
      thousandsSeparator: typeof data?.thousandsSeparator === 'string' ? data.thousandsSeparator : '.',
      decimalSeparator: typeof data?.decimalSeparator === 'string' ? data.decimalSeparator : ',',
    }))
    .catch(() => ({ thousandsSeparator: '.', decimalSeparator: ',' }));
  return currencySeparatorsPromise;
}

// Find gradle.properties for DB connection
function findGradleProps() {
  const candidates = [
    process.env.ETENDO_GRADLE_PROPERTIES,
    resolve(ROOT, 'etendo_core/gradle.properties'),
    resolve(ROOT, '../gradle.properties'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

function parseGradleProps(path) {
  const content = readFileSync(path, 'utf8');
  const props = {};
  for (const line of content.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    props[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
  }
  return props;
}

// ---------------------------------------------------------------------------
// Rendered-report i18n (ETP-4898) now lives in @etendo-ai/schema-forge-cli
// (cli/src/report-i18n.js) and is imported above. It used to be defined right
// here, which is exactly why the production report-server never had it: code
// written inline in this plugin does not reach the server, only shared modules
// do. Do not re-add a local copy — extend the shared module instead.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Row grouping, opening balances and account trees now live in
// @etendo-ai/schema-forge-cli (cli/src/report-grouping.js) and are loaded
// above via loadReportCli(). They used to be defined right here, which is
// exactly why the production report-server never had them: code written
// inline in this plugin does not reach the server, only shared modules do.
// The re-export below keeps the existing `import { ... } from
// '../vite-plugins/report-api.js'` test entry points working. Do not re-add
// local copies — extend the shared module.
// ---------------------------------------------------------------------------
export { buildNestedGroups, buildAccountReportTree, foldOpeningBalance, foldAggregateRows };


/**
 * List all artifact dirs that have a report-contract.json
 */
function listReports() {
  const reports = [];
  for (const dir of readdirSync(ARTIFACTS_DIR, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const contractPath = join(ARTIFACTS_DIR, dir.name, 'report-contract.json');
    if (existsSync(contractPath)) {
      try {
        const contract = JSON.parse(readFileSync(contractPath, 'utf8'));
        // 'custom' contracts (ETP-4901) are internal NEO endpoints backing a specific
        // page's own data needs (e.g. financial-accounts-page powers the Cuentas
        // landing page's sidebar widgets) — real, still-served endpoints, just never
        // meant to show up as a runnable report a user picks from this catalog.
        if (contract.reportId && contract.outputs?.length > 0 && contract.type !== 'document' && contract.type !== 'custom' && (contract.source === 'jasper-migration' || contract.source === 'manual' || contract.source === 'sql' || contract.source === 'neo' || contract.mockDataFile)) {
          reports.push({
            id: contract.reportId,
            title: contract.title,
            type: contract.type,
            category: contract.category || 'other',
            orientation: contract.orientation,
            outputs: contract.outputs,
            parameters: contract.parameters || [],
            sections: contract.sections || [],
            // ETP-6084: the dynamic view's chart-tree contract (mirrors core's buildReportDescriptor).
            // Only when the loaded core can serve the chart path: with the published core (no
            // buildRenderChartTree) forwarding `tree` would open a dynamic view that cannot work.
            // A `tree: 'groups'` contract needs the loaded core to carry the groups builder (ETP-6417).
            ...(CHART_TREE_SUPPORTED && contract.tree !== undefined && (contract.tree !== 'groups' || GROUPS_TREE_SUPPORTED) ? { tree: contract.tree } : {}),
            ...(CHART_TREE_SUPPORTED && contract.amountColumns !== undefined ? { amountColumns: contract.amountColumns } : {}),
            // ETP-6511: the template opt-outs (mirrors core). A plain key, safe with any core: not gated.
            ...(contract.layout !== undefined ? { layout: contract.layout } : {}),
            // ETP-6513: the non-tree body (mirrors core). Not gated: the view it opens needs the core bump anyway.
            ...(contract.body !== undefined ? { body: contract.body } : {}),
          });
        }
      } catch { /* skip malformed */ }
    }
  }
  return reports;
}

/**
 * Fetch report data.
 * Mode is determined by VITE_MOCK env var (read from .env.local):
 *   VITE_MOCK=true  → use mock data files
 *   VITE_MOCK=false → use real data (NEO API or Jasper SQL)
 */
async function fetchReportData(reportId, { limit, session, params = {}, locale, format } = {}) {
  const contractPath = join(ARTIFACTS_DIR, reportId, 'report-contract.json');
  const contract = JSON.parse(readFileSync(contractPath, 'utf8'));

  // Check mock mode from env (VITE_MOCK in .env.local)
  const isMock = process.env.VITE_MOCK === 'true';

  if (isMock) {
    // Mock mode: use mock data file
    if (contract.mockDataFile) {
      const mockPath = join(ARTIFACTS_DIR, reportId, contract.mockDataFile);
      if (existsSync(mockPath)) {
        let rows = JSON.parse(readFileSync(mockPath, 'utf8'));
        if (limit && Array.isArray(rows)) rows = rows.slice(0, parseInt(limit, 10));
        return { rows, contract };
      }
    }
    throw new Error(`Mock data file not found for report '${reportId}'`);
  }

  // Real mode: NEO API (calls Etendo backend via NeoHandler). ETP-6417: a grouped listing
  // (`tree: 'groups'`) reads the contract's SQL instead; only the classic viewer keeps this path (ETP-6942).
  if (contract.neo?.endpoint && !isGroupsTreeRender(contract, params)) {
    const neoUrl = `${etendoUrl}${contract.neo.endpoint}`;
    const neoBody = { ...(contract.neo.body || {}), ...params };

    const neoRes = await fetch(neoUrl, {
      method: contract.neo.method || 'POST',
      headers: {
        'Content-Type': 'application/json',
        // ETP-5460: forwards the session's Cookie (+ Origin/Referer, + CSRF
        // when the caller's own request was unsafe) instead of a Bearer
        // token — see report-auth.js's resolveReportSession. The session is
        // already resolved (and any missing/invalid/CSRF-rejected session
        // already rejected) by the caller before fetchReportData runs.
        ...session.forwardHeaders,
        // The render's own locale, so the backend translates row VALUES to the
        // language the report was generated in — not to whatever the Etendo user's
        // default_ad_language happens to be (ETP-5013: Tax Report's country column
        // rendered "Spain" for one user and "España" for another, on the same
        // report). NeoAuthenticator.applyRequestLanguage reads exactly this header
        // and applies it to the OBContext, which is the same channel the window
        // selectors already translate through (NeoLanguage/NeoTrl). Only well-formed
        // active xx_YY codes are honoured server-side; anything else is ignored and
        // the context default stands, so an unset locale is safe.
        ...(locale ? { 'Accept-Language': locale } : {}),
      },
      body: JSON.stringify(neoBody),
    });

    if (!neoRes.ok) {
      const text = await neoRes.text().catch(() => '');
      throw new Error(`NEO ${neoRes.status}: ${text.slice(0, 200)}`);
    }

    const data = await neoRes.json();
    let rows = data;
    if (contract.neo.dataPath) {
      for (const key of contract.neo.dataPath.split('.')) {
        rows = rows?.[key];
      }
    }
    if (!Array.isArray(rows) && typeof rows !== 'object') throw new Error('NEO response did not contain valid data');
    if (limit && Array.isArray(rows)) rows = rows.slice(0, parseInt(limit, 10));

    // Extract backend meta (sibling of the data array in the response path)
    let neoMeta = {};
    if (contract.neo.dataPath) {
      const pathParts = contract.neo.dataPath.split('.');
      const metaParts = [...pathParts.slice(0, -1), 'meta'];
      let metaObj = data;
      for (const key of metaParts) metaObj = metaObj?.[key];
      if (metaObj && typeof metaObj === 'object') neoMeta = metaObj;
    }

    // Company logo (ETP-5013) — missed in the first pass: this branch has no
    // DB access at all (NEO does the data fetch remotely), so the SQL/Jasper
    // branch's orgId-based lookup below never ran for the 4 NEO-sourced
    // listing reports (Aging of Payables/Receivables, Tax Report, Inventory
    // Stock Report) — the logo silently never resolved for any of them. Opens
    // a short-lived pool just for this lookup, same per-request-Pool pattern
    // every other branch already uses.
    // The logo is optional and the DB is used for nothing else here: a failed
    // lookup (e.g. a gradle.properties pointing at a stopped DB) renders without
    // a logo instead of failing the whole report. A DB that accepts the
    // connection but never answers times out instead of hanging (ETP-6864).
    let companyLogoDataUrl;
    try {
      const gradlePath = findGradleProps();
      if (gradlePath) {
        const gradle = parseGradleProps(gradlePath);
        const pg = await import('pg');
        const logoPool = new pg.default.Pool({
          host: gradle['bbdd.host'] || 'localhost',
          port: parseInt(gradle['bbdd.port']) || 5432,
          user: gradle['bbdd.user'],
          password: gradle['bbdd.password'],
          database: gradle['bbdd.sid'],
          max: 1,
          // A DB that never answers must not hang the render: cap both the connect and the query.
          connectionTimeoutMillis: LOGO_DB_TIMEOUT_MS,
          query_timeout: LOGO_DB_TIMEOUT_MS,
        });
        try {
          companyLogoDataUrl = await resolveCompanyLogoDataUrl(logoPool, {
            clientId: session.clientId, orgId: params.orgId, authHeaders: session.forwardHeaders, etendoBase: etendoUrl,
          });
        } finally {
          await logoPool.end();
        }
      }
    } catch (err) {
      console.warn(`[report-api] company logo lookup failed, rendering without a logo: ${err.message}`);
    }

    return { rows, contract, neoMeta, companyLogoDataUrl };
  }

  // Document type: multiple queries (header + lines + taxes)
  if (contract.type === 'document' && contract.sql?.header) {
    const gradlePath = findGradleProps();
    if (!gradlePath) throw new Error('gradle.properties not found');
    const gradle = parseGradleProps(gradlePath);
    const pg = await import('pg');
    const pool = new pg.default.Pool({
      host: gradle['bbdd.host'] || 'localhost',
      port: parseInt(gradle['bbdd.port']) || 5432,
      user: gradle['bbdd.user'],
      password: gradle['bbdd.password'],
      database: gradle['bbdd.sid'],
      max: 3,
    });

    try {
      const clientId = session.clientId;
      const headerSql = applyPlaceholders(contract.sql.header, { clientId, params, contract, locale });
      // Keep branding generic for document contracts: existing reports use
      // `org` as the organization alias, while newer contracts may expose
      // `org_logo_id` explicitly. The fallback lets older print artifacts opt
      // into the shared branding partial without duplicating this subquery.
      const brandedHeaderSql = headerSql.includes('org_logo_id')
        ? headerSql
        : headerSql.replace(/^SELECT\s+/i,
          'SELECT (SELECT oi.your_company_document_image FROM ad_orginfo oi WHERE oi.ad_org_id = org.ad_org_id) AS org_logo_id, ');
      const linesSql = applyPlaceholders(contract.sql.lines, { clientId, params, contract, locale });

      const headerResult = await pool.query(brandedHeaderSql);
      const header = await hydrateDocumentBranding(headerResult.rows[0] || {}, {
        authHeaders: session.forwardHeaders,
        etendoBase: etendoUrl,
      });

      const linesResult = await pool.query(linesSql);
      const lines = linesResult.rows;

      let taxes = [];
      if (contract.sql.taxes) {
        const taxesSql = applyPlaceholders(contract.sql.taxes, { clientId, params, contract, locale });
        const taxResult = await pool.query(taxesSql);
        taxes = taxResult.rows;
      }

      // For document type, return structured data (not flat rows)
      return { rows: lines, contract, documentData: { header, lines, taxes } };
    } finally {
      await pool.end();
    }
  }

  // SQL query: either inline in contract or from Jasper jrxml
  let sql = null;

  // Source: inline SQL in contract
  if (contract.sql?.query) {
    sql = contract.sql.query;
  }

  // Source: Jasper jrxml SQL
  if (!sql && contract.jasper?.originalFile) {
    const jrxmlPath = resolve(ROOT, contract.jasper.originalFile);
    if (!existsSync(jrxmlPath)) {
      throw new Error(`JRXML not found: ${jrxmlPath}`);
    }
    const { parseJrxml } = await loadReportCli('extract-from-jasper');
    const parsed = parseJrxml(readFileSync(jrxmlPath, 'utf8'));
    sql = parsed.query;
  }

  if (!sql) {
    throw new Error(`No data source configured for report '${reportId}' (need neo, sql, jasper, or mockDataFile)`);
  }

  // Connect to DB
  const gradlePath = findGradleProps();
  if (!gradlePath) throw new Error('gradle.properties not found');
  const gradle = parseGradleProps(gradlePath);

  const pg = await import('pg');
  const pool = new pg.default.Pool({
    host: gradle['bbdd.host'] || 'localhost',
    port: parseInt(gradle['bbdd.port']) || 5432,
    user: gradle['bbdd.user'],
    password: gradle['bbdd.password'],
    database: gradle['bbdd.sid'],
    max: 3,
  });

  // __PLACEHOLDER__ substitution and SQL scoping live in the shared module
  // (report-sql.js) so the production report-server applies the IDENTICAL
  // rules — the optional-clause stripper used to be fixed here only, which
  // broke Balance Sheet and Profit & Loss on every server.

  try {
    // ETP-5460: clientId always comes from the already-resolved session —
    // resolveReportSession already rejected the request with 401 otherwise,
    // so there is no '0' (System scope) fallback left to fall into.
    const clientId = session.clientId;

    sql = applyPlaceholders(sql, { clientId, params, contract, locale });

    // Inject date filters for Jasper SQL queries that don't have __PLACEHOLDER__ tokens.
    // The contract can specify a dateColumn (e.g., "dateColumn": "DATEACCT" or "O.DATEORDERED").
    // If not specified, we try to detect the date column from the SQL.
    if (contract.jasper?.originalFile) {
      const dateParams = (contract.parameters || []).filter(p => p.type === 'date');
      const extraClauses = [];
      for (const p of dateParams) {
        const val = params[p.name];
        if (!val) continue;
        // Use contract-level dateColumn, or param-level column, or detect from SQL
        const col = p.column || contract.jasper.dateColumn
          || (sql.match(/\b(\w+\.)?DATEORDERED\b/i)?.[0])
          || (sql.match(/\b(\w+\.)?DATEACCT\b/i)?.[0])
          || 'DATEACCT';
        const escaped = String(val).replace(/'/g, "''");
        if (p.name.toLowerCase().includes('from')) {
          extraClauses.push(`${col} >= '${escaped}'::date`);
        } else if (p.name.toLowerCase().includes('to')) {
          extraClauses.push(`${col} <= '${escaped}'::date`);
        }
      }
      if (extraClauses.length > 0) {
        const insertPoint = sql.search(/\bGROUP\s+BY\b/i);
        if (insertPoint > 0) {
          sql = sql.slice(0, insertPoint) + 'AND ' + extraClauses.join(' AND ') + '\n' + sql.slice(insertPoint);
        } else {
          const orderPoint = sql.search(/\bORDER\s+BY\b/i);
          if (orderPoint > 0) {
            sql = sql.slice(0, orderPoint) + 'AND ' + extraClauses.join(' AND ') + '\n' + sql.slice(orderPoint);
          }
        }
      }
    }

    // A row cap would drop leaves of a grouped tree: the render statement timeout is its only bound.
    if (limit && !isGroupsTreeRender(contract, params)) sql = sql.replace(/;\s*$/, '') + ` LIMIT ${parseInt(limit, 10)}`;

    // Main query plus Libro Mayor's openingQuery (ETP-4898) and Profit & Loss's
    // operandsQuery (ETP-4899): core's runner, shared with `/query` and the report-server.
    // `periods` (ETP-6239) also returns periodRows/periodSpec; the cap depends on the format.
    const { rows, openingRows, operandRows, periodRows, periodSpec } = await runReportSql(pool, contract, { clientId, params, locale, mainSql: sql, maxPeriodBuckets: maxPeriodBucketsFor(format), chartTree: isChartTreeRender(contract, params) });

    // Company logo for listing reports (ETP-5013) — "document" contracts
    // (print-*) resolve org_logo_id from their own header SQL row (see the
    // `contract.type === 'document'` branch above); listing reports have no
    // `header` at all, so this reuses the shared orgId/clientId lookup
    // instead (falls back to the client's own logo when the report has no
    // `orgId` filter, e.g. Inventory Stock Report, Order Not Shipped).
    const companyLogoDataUrl = await resolveCompanyLogoDataUrl(pool, {
      clientId, orgId: params.orgId, authHeaders: session.forwardHeaders,
      etendoBase: etendoUrl,
    });

    return { rows, contract, openingRows, operandRows, periodRows, periodSpec, companyLogoDataUrl };
  } finally {
    await pool.end();
  }
}

/**
 * A pg pool on the Etendo DB from gradle.properties (same settings as
 * fetchReportData's). Synchronous: handleReportQuery calls it without await.
 */
function createReportPool() {
  const gradlePath = findGradleProps();
  if (!gradlePath) throw new Error('gradle.properties not found');
  const gradle = parseGradleProps(gradlePath);
  const pg = _require('pg');
  return new pg.Pool({
    host: gradle['bbdd.host'] || 'localhost',
    port: parseInt(gradle['bbdd.port']) || 5432,
    user: gradle['bbdd.user'],
    password: gradle['bbdd.password'],
    database: gradle['bbdd.sid'],
    max: 3,
  });
}

/**
 * ETP-6239 / ETP-6783: a bad `periods` keeps its message; any other render failure is a fixed code.
 * follow-up: Use the shared report id and error helpers in the dev report plugin
 */
function renderErrorBody(e, ReportRendererError) {
  if (e?.name === 'ReportPeriodsError') return { status: e.status, body: { error: e.message, code: e.code } };
  if (e instanceof ReportRendererError) return { status: 502, body: { error: 'REPORT_RENDER_FAILED', code: 'REPORT_RENDER_FAILED' } };
  return { status: 500, body: { error: 'RENDER_FAILED', code: 'RENDER_FAILED' } };
}

/**
 * ETP-6080: throws ReportAuthError(403) when the role cannot read the requested
 * org. Only SQL reports are checked (assertReportOrgAccess skips one whose SQL
 * never reads `__ORGID__`), so NEO and document reports open no pool at all.
 */
async function checkRenderOrgAccess(reportId, session, params) {
  const contractPath = join(ARTIFACTS_DIR, reportId, 'report-contract.json');
  if (!existsSync(contractPath)) return;
  const contract = JSON.parse(readFileSync(contractPath, 'utf8'));
  if (!contract.sql) return;
  // A `source: 'neo'` contract that also declares SQL (ETP-6417) only reads it for the groups render.
  if (contract.neo?.endpoint && !isGroupsTreeRender(contract, params)) return;
  // A date the SQL cannot read is the caller's mistake (400), as on /query, not a failed query.
  const badDate = invalidDateParam(contract, params);
  if (badDate) throw Object.assign(new Error(badDate.body.error), { name: 'ReportParamError', status: badDate.status, body: badDate.body });
  const pool = createReportPool();
  try {
    await assertReportOrgAccess(pool, session, { contract, params });
  } finally {
    await pool.end();
  }
}

/**
 * ETP-6786: refuses a selector the session's role cannot read, before any DB access. NEO's
 * `myreportaccess` lists the readable selector types (`selectors`), decided in com.etendoerp.go;
 * a missing list or an unanswered check refuses. Same rule as the report server's
 * `assertSelectorAccess`, kept here until the published CLI package exports it.
 */
async function assertSelectorAccess(session, type, etendoBase) {
  const refuse = (status, code) => Object.assign(new Error(code), { status, code });
  let data;
  try {
    const res = await fetch(`${etendoBase}/sws/neo/myreportaccess`, { headers: session.forwardHeaders });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const result = body?.result ?? body;
    data = typeof result === 'string' ? JSON.parse(result) : result;
  } catch {
    throw refuse(502, 'REPORT_ACCESS_UNAVAILABLE');
  }
  if (!Array.isArray(data?.selectors) || !data.selectors.includes(type)) {
    throw refuse(403, 'SELECTOR_ACCESS_DENIED');
  }
}

// The functional checkout may still be on the previous CLI pin during
// rollout. Allow unrelated Vite builds, but never fall back to forwarding a
// browser payload or bypassing the new record checks.
async function privateReportServices(res) {
  try {
    const [renderer, printables, documents] = await Promise.all([
      loadReportCli('jsreport-client'), loadReportCli('report-printables'), loadReportCli('report-documents'),
    ]);
    return { ...renderer, ...printables, ...documents };
  } catch {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ code: 'REPORT_SERVICE_UNAVAILABLE', error: 'REPORT_SERVICE_UNAVAILABLE' }));
    return null;
  }
}

export default function reportApiPlugin(options = {}) {
  etendoUrl = options.etendoUrl || process.env.ETENDO_URL || DEFAULT_ETENDO_URL;
  const rendererEnv = {
    JSREPORT_URL: options.jsreportUrl ?? process.env.JSREPORT_URL,
    JSREPORT_USERNAME: options.jsreportUsername ?? process.env.JSREPORT_USERNAME,
    JSREPORT_PASSWORD: options.jsreportPassword ?? process.env.JSREPORT_PASSWORD,
  };
  // The separators cache is keyed implicitly on etendoUrl — drop it so a
  // re-invoked factory (new base URL) never serves the previous instance's.
  currencySeparatorsPromise = null;
  const plugin = {
    name: 'report-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://localhost');
        const path = url.pathname;

        if (path === '/api/reports/printables') {
          const services = await privateReportServices(res);
          if (!services) return;
          await services.handlePrintable(req, res, {
            etendoBase: etendoUrl, artifactsDir: ARTIFACTS_DIR, rendererEnv,
            getSeparators: getReportCurrencySeparators,
            loadTemplates,
          });
          return;
        }

        // GET /sws/report-selectors/:type?q=search — search BP, Product, Org for report filters
        // Also matches legacy /api/report-selectors/ path used in older builds.
        const selectorMatch = path.match(/^\/(?:sws|api)\/report-selectors\/([\w-]+)$/);
        if (req.method === 'GET' && selectorMatch) {
          const type = selectorMatch[1];
          const q = (url.searchParams.get('q') || '').trim();
          const limit = Math.max(1, Math.min(parseInt(url.searchParams.get('limit') || '20', 10), 100));
          const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10));
          const selectedOrgId = (url.searchParams.get('selectedOrgId') || '').trim();
          const selectedAcctSchemaId = (url.searchParams.get('selectedAcctSchemaId') || '').trim();
          const selectedWarehouseIds = (url.searchParams.get('warehouseIds') || '')
            .split(',')
            .map(s => s.trim())
            .filter(Boolean);
          // ETP-6417: the Stock report narrows its product picker to the chosen categories (mirrors the servlet's `categoryIds`).
          const selectedCategoryIds = (url.searchParams.get('categoryIds') || '')
            .split(',')
            .map(s => s.trim())
            .filter(Boolean);
          // The role's organizations are NEVER read from the request (a client-supplied `roleOrgIds` is ignored, so a role limited to
          // org A cannot be widened to org B by a query string): they come from the session below, like the servlet's readable orgs.

          // ETP-5460: resolve identity from the session cookie BEFORE any DB
          // access — a missing/invalid/CSRF-rejected session must reach the
          // SPA with the exact status resolveReportSession decided
          // (401/403/502), never a generic 500, and must never touch the DB.
          let session;
          try {
            session = await resolveReportSession(req.headers, { method: req.method, etendoBase: etendoUrl });
            await assertSelectorAccess(session, type, etendoUrl);
          } catch (e) {
            const { status, body } = e.code === 'SELECTOR_ACCESS_DENIED' || e.code === 'REPORT_ACCESS_UNAVAILABLE'
              ? { status: e.status, body: { error: e.message, code: e.code } }
              : reportAuthErrorBody(e);
            res.statusCode = status;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(body));
            return;
          }

          try {
            const gradlePath = findGradleProps();
            if (!gradlePath) throw new Error('gradle.properties not found');
            const gradle = parseGradleProps(gradlePath);
            const pg = await import('pg');
            const pool = new pg.default.Pool({ host: gradle['bbdd.host'] || 'localhost', port: parseInt(gradle['bbdd.port']) || 5432, user: gradle['bbdd.user'], password: gradle['bbdd.password'], database: gradle['bbdd.sid'], max: 2 });
            try {
              // ETP-5460: clientId is always resolved by this point
              // (resolveReportSession already rejected the request with 401
              // otherwise) — the filter is therefore unconditional, unlike
              // the old token-derived value which could be null and
              // silently return every client's rows.
              const clientId = session.clientId;
              const byClient = (col) => `AND ${col} = '${clientId}'`;
              // The orgs the session's role can read (ETP-6417), exactly the servlet's `OBContext.getReadableOrganizations()`: the
              // natural tree of each org AD_Role_OrgAccess grants it (`session.roleOrgIds`, from the session body, the very list
              // the report org check uses), that is the org, everything below it AND its parents up to org '0' (the onboarding
              // warehouses and locators live there), never its siblings. None granted, none readable: the pickers answer empty.
              const roleOrgIds = (session.roleOrgIds || []).length === 0 ? [] : (await pool.query(
                `SELECT o.ad_org_id FROM ad_org o WHERE o.ad_client_id IN ($2, '0') AND EXISTS (SELECT 1 FROM unnest($1::varchar[]) r(id) WHERE ad_isorgincluded(o.ad_org_id, r.id, $2) <> -1 OR ad_isorgincluded(r.id, o.ad_org_id, $2) <> -1)`,
                [session.roleOrgIds, clientId],
              )).rows.map((row) => row.ad_org_id);
              const productQuery = {
                  // ETP-4967: excludes products under a category flagged EM_Etgo_IsSystemCategory='Y'
                  // (e.g. ETGO_DTO, category "Discounts") — mirrors ReportSelectorsServlet.buildProductQuery
                  // (com.etendoerp.go). This dev-only mock hits Postgres directly, so the real Java
                  // fix never runs against it; keep both in sync.
                  fromWhere: `FROM m_product WHERE isactive='Y' ${byClient('ad_client_id')} AND (name ILIKE $1 OR value ILIKE $1) AND NOT EXISTS (SELECT 1 FROM m_product_category mpc WHERE mpc.m_product_category_id = m_product.m_product_category_id AND mpc.em_etgo_issystemcategory = 'Y')`,
                  orderBy: 'ORDER BY value, name',
                  select: `SELECT m_product_id AS id, value AS "searchKey", name, value || ' - ' || name AS label`
                };
              const queries = {
                'bpartner': {
                  fromWhere: `FROM c_bpartner WHERE isactive='Y' ${byClient('ad_client_id')} AND name ILIKE $1`,
                  orderBy: 'ORDER BY name',
                  // ETP-6618: `identifier` (the tax id only) tells two contacts with the same name apart.
                  select: `SELECT c_bpartner_id AS id, name, name AS label, NULLIF(taxid, '') AS identifier`
                },
                // ETP-6631: flagged customers / vendors plus partners with open documents on that side (mirrors the servlet's bpartner-customer / bpartner-vendor;
                // the flag narrows the list, never an `ids` lookup, which labels a restored selection).
                'bpartner-customer': { fromWhere: `FROM c_bpartner WHERE isactive='Y' ${byClient('ad_client_id')} AND name ILIKE $1`, roleWhere: `AND (iscustomer='Y' OR EXISTS (SELECT 1 FROM c_invoice i JOIN fin_payment_schedule ps ON ps.c_invoice_id = i.c_invoice_id WHERE i.c_bpartner_id = c_bpartner.c_bpartner_id AND i.ad_client_id = c_bpartner.ad_client_id AND i.issotrx='Y' AND i.processed='Y' AND i.docstatus <> 'VO' AND ps.outstandingamt <> 0))`, orderBy: 'ORDER BY name', select: `SELECT c_bpartner_id AS id, name, name AS label` },
                'bpartner-vendor': { fromWhere: `FROM c_bpartner WHERE isactive='Y' ${byClient('ad_client_id')} AND name ILIKE $1`, roleWhere: `AND (isvendor='Y' OR EXISTS (SELECT 1 FROM c_invoice i JOIN fin_payment_schedule ps ON ps.c_invoice_id = i.c_invoice_id WHERE i.c_bpartner_id = c_bpartner.c_bpartner_id AND i.ad_client_id = c_bpartner.ad_client_id AND i.issotrx='N' AND i.processed='Y' AND i.docstatus <> 'VO' AND ps.outstandingamt <> 0))`, orderBy: 'ORDER BY name', select: `SELECT c_bpartner_id AS id, name, name AS label` },
                'product': productQuery,
                // ETP-6080: same query without the stock clause below (mirrors the servlet's stockScoped=false).
                // Scoped by the product's own org and the session's role orgs below, like the servlet.
                'product-all': productQuery,
                // ETP-6711: stockable products OR the ones with stock rows in scope (mirrors the servlet's buildStockableProductQuery; see below).
                'product-stockable': productQuery,
                'warehouse': {
                  fromWhere: `FROM m_warehouse WHERE isactive='Y' ${byClient('ad_client_id')} AND name ILIKE $1`,
                  orderBy: 'ORDER BY name',
                  select: `SELECT m_warehouse_id AS id, name, name AS label`
                },
                'product-category': {
                  // ETP-4967: mirrors ReportSelectorsServlet.buildProductCategoryQuery (see note above).
                  fromWhere: `FROM m_product_category WHERE isactive='Y' ${byClient('ad_client_id')} AND name ILIKE $1 AND COALESCE(em_etgo_issystemcategory, 'N') <> 'Y'`,
                  orderBy: 'ORDER BY name',
                  select: `SELECT m_product_category_id AS id, name, name AS label`
                },
                'project': {
                  fromWhere: `FROM c_project WHERE isactive='Y' ${byClient('ad_client_id')} AND name ILIKE $1`,
                  orderBy: 'ORDER BY name',
                  select: `SELECT c_project_id AS id, name, name AS label`
                },
                'costcenter': {
                  fromWhere: `FROM c_costcenter WHERE isactive='Y' ${byClient('ad_client_id')} AND name ILIKE $1`,
                  orderBy: 'ORDER BY name',
                  select: `SELECT c_costcenter_id AS id, name, name AS label`
                },
                'org': {
                  fromWhere: `FROM ad_org WHERE isactive='Y' AND ad_org_id != '0' ${byClient('ad_client_id')} AND name ILIKE $1`,
                  orderBy: 'ORDER BY name',
                  select: `SELECT ad_org_id AS id, name, name AS label`
                },
                'account': {
                  fromWhere: `FROM c_elementvalue ev WHERE ev.isactive='Y' AND ev.issummary='N' ${byClient('ev.ad_client_id')} AND (ev.value ILIKE $1 OR ev.name ILIKE $1)`,
                  orderBy: 'ORDER BY ev.value',
                  select: `SELECT ev.value AS id, ev.value || ' - ' || ev.name AS name, ev.value || ' - ' || ev.name AS label`
                },
                'accounting': {
                  fromWhere: `FROM c_acctschema WHERE isactive='Y' ${byClient('ad_client_id')} AND name ILIKE $1`,
                  orderBy: 'ORDER BY name',
                  select: `SELECT c_acctschema_id AS id, name, name AS label`
                },
                'acctschema': {
                  fromWhere: `FROM c_acctschema WHERE isactive='Y' ${byClient('ad_client_id')} AND name ILIKE $1`,
                  orderBy: 'ORDER BY name',
                  select: `SELECT c_acctschema_id AS id, name, name AS label`
                },
                'year': {
                  fromWhere: `FROM c_year y JOIN c_calendar c ON c.c_calendar_id = y.c_calendar_id WHERE y.isactive='Y' ${byClient('y.ad_client_id')} AND (y.year || ' (' || c.name || ')') ILIKE $1`,
                  orderBy: 'ORDER BY y.year DESC',
                  // ETP-6080: the year's first/last day (yyyy-MM-dd, from its periods) so the
                  // view can preload a July-to-June year. Mirrors ReportSelectorsServlet.buildYearQuery.
                  select: `SELECT y.c_year_id AS id, y.year || ' (' || c.name || ')' AS name, y.year || ' (' || c.name || ')' AS label,`
                    + ` (SELECT to_char(MIN(p.startdate), 'YYYY-MM-DD') FROM c_period p WHERE p.c_year_id = y.c_year_id) AS "startDate",`
                    + ` (SELECT to_char(MAX(p.enddate), 'YYYY-MM-DD') FROM c_period p WHERE p.c_year_id = y.c_year_id) AS "endDate"`
                },
                'currency': {
                  // Unlike every other selector above, this used to skip byClient(...) entirely
                  // and return the full ~150-row ISO currency table. Scoped down to mirror
                  // /sales-order's CurrencyRatePicker (client's base currency + anything with an
                  // active C_Conversion_Rate row for this client, either direction) — without its
                  // date-validity check, since a report has a dateFrom/dateTo range, not one single
                  // document date to convert against.
                  //
                  // The DEFAULT/first-choice currency prefers the ACTIVE ORGANIZATION's own
                  // currency (ad_org.c_currency_id — the same field /organization's "Moneda" shows),
                  // not just the client's base currency: a multi-org client can have organizations
                  // in different currencies. Falls back to the client's base currency when no
                  // selectedOrgId is passed (matches every other org-scoped selector's fallback).
                  // ETP-5460: clientId is always resolved by this point (same
                  // guarantee as byClient() above), so the old `clientId ?`
                  // branch (silently unscoped to the full ISO table when the
                  // token-derived clientId was null) is gone — this is
                  // always the scoped query now.
                  fromWhere: `FROM c_currency WHERE isactive='Y' AND (iso_code ILIKE $1 OR description ILIKE $1)
                        AND (
                          c_currency_id = (SELECT c_currency_id FROM ad_client WHERE ad_client_id = '${clientId}')
                          ${selectedOrgId ? `OR c_currency_id = (SELECT c_currency_id FROM ad_org WHERE ad_org_id = '${selectedOrgId}')` : ''}
                          OR EXISTS (
                            SELECT 1 FROM c_conversion_rate cr
                             WHERE cr.isactive = 'Y'
                               AND cr.ad_client_id IN ('${clientId}', '0')
                               AND (cr.c_currency_id = c_currency.c_currency_id OR cr.c_currency_id_to = c_currency.c_currency_id)
                          )
                        )`,
                  orderBy: selectedOrgId
                    ? `ORDER BY (CASE WHEN c_currency_id = (SELECT c_currency_id FROM ad_org WHERE ad_org_id = '${selectedOrgId}') THEN 0 ELSE 1 END), iso_code`
                    : `ORDER BY (CASE WHEN c_currency_id = (SELECT c_currency_id FROM ad_client WHERE ad_client_id = '${clientId}') THEN 0 ELSE 1 END), iso_code`,
                  select: `SELECT c_currency_id AS id, iso_code AS name, iso_code || ' - ' || description AS label`
                },
                // ETP-6618: the Tax Report's tax and category filters. Taxes and categories are mostly System rows (client '0'), so
                // both read the client's and System's; only active rows are listed (an `ids` lookup still resolves an inactive one).
                // Mirrors ReportSelectorsServlet.buildTaxQuery / buildTaxCategoryQuery (CLIENT_OR_SYSTEM_NAME_SEARCH); keep in sync.
                'tax': {
                  fromWhere: `FROM c_tax WHERE isactive='Y' AND ad_client_id IN ('${clientId}', '0') AND name ILIKE $1`,
                  orderBy: 'ORDER BY name',
                  select: `SELECT c_tax_id AS id, name, name AS label`
                },
                'tax-category': {
                  fromWhere: `FROM c_taxcategory WHERE isactive='Y' AND ad_client_id IN ('${clientId}', '0') AND name ILIKE $1`,
                  orderBy: 'ORDER BY name',
                  select: `SELECT c_taxcategory_id AS id, name, name AS label`
                },
              };
              // The id column each `ids`-capable selector resolves by (the servlet's IDS_LOOKUP_TYPES).
              const IDS_LOOKUP_COLUMNS = { 'bpartner': 'c_bpartner_id', 'bpartner-customer': 'c_bpartner_id', 'bpartner-vendor': 'c_bpartner_id', 'product': 'm_product_id', 'product-all': 'm_product_id', 'product-stockable': 'm_product_id', 'warehouse': 'm_warehouse_id', 'product-category': 'm_product_category_id', 'tax': 'c_tax_id', 'tax-category': 'c_taxcategory_id' };
              const PRODUCT_SELECTORS = ['product', 'product-all', 'product-stockable'];
              const UNSTOCKED_PRODUCT_SELECTOR = PRODUCT_SELECTORS[1]; // the one with no stock clause, scoped by the product's own org
              const queryCfg = queries[type];
              if (!queryCfg) throw new Error(`Unknown selector type: ${type}`);
              // ETP-6239: `ids` resolves exactly those rows (bpartner/product/product-all, and ETP-6417 warehouse and
              // product-category; q/limit/offset ignored, blank or invalid = empty, capped at 100). Mirrors
              // ReportSelectorsServlet's `ids`; keep both in sync.
              const idsRaw = url.searchParams.get('ids');
              const byIds = idsRaw !== null;
              let idList = [];
              if (byIds) {
                if (!IDS_LOOKUP_COLUMNS[type]) {
                  res.statusCode = 400;
                  res.setHeader('Content-Type', 'application/json');
                  res.end(JSON.stringify({ error: `ids is not supported for ${type}` }));
                  return;
                }
                // Invalid ids are dropped one by one (the servlet's charset), the valid ones kept; none left = empty.
                idList = [...new Set(idsRaw.split(',').map((s) => s.trim()))].filter((i) => /^[0-9A-Fa-f-]{1,36}$/.test(i)).slice(0, 100);
                if (idList.length === 0) {
                  res.setHeader('Content-Type', 'application/json');
                  res.end(JSON.stringify({ items: [], totalCount: 0, hasMore: false }));
                  return;
                }
              }
              const search = byIds ? '%' : `%${q}%`;
              // `ids` ignores isactive and the customer/vendor role predicate (`roleWhere`) like the servlet: a deactivated or
              // role-less contact/product still resolves its name.
              const whereFragments = [byIds ? queryCfg.fromWhere.replace("isactive='Y'", '1=1') : `${queryCfg.fromWhere}${queryCfg.roleWhere ? ` ${queryCfg.roleWhere}` : ''}`];
              // $1 = search; additional dynamic params start at $2
              const values = [search];

              // ETP-6080: the calendar the org actually uses — its own or the one it inherits
              // from its calendar owner; no owner (org not ready) = no years. Mirrors
              // ReportSelectorsServlet.buildYearQuery (com.etendoerp.go); keep both in sync.
              if (type === 'year' && selectedOrgId) {
                values.push(selectedOrgId);
                whereFragments.push(
                  `AND c.c_calendar_id = (SELECT o.c_calendar_id FROM ad_org o WHERE o.ad_org_id = ad_org_getcalendarowner($${values.length}))`
                );
              }

              // ETP-5573: mirrors ReportSelectorsServlet.buildWarehouseQuery() (com.etendoerp.go).
              // A warehouse is scoped by its OWN organization, not by an ad_org_warehouse
              // assignment row — Etendo GO never creates one, so requiring it hid every warehouse
              // created from the Warehouse window. Keep both implementations in sync.
              if (type === 'warehouse') {
                if (selectedOrgId) {
                  values.push(selectedOrgId);
                  whereFragments.push(`AND m_warehouse.ad_org_id IN ($${values.length}, '0')`);
                }

                values.push(roleOrgIds);
                whereFragments.push(`AND m_warehouse.ad_org_id = ANY($${values.length})`);
              }

              // ETP-6417: both product selectors narrow to the chosen categories, as the servlet does.
              if (PRODUCT_SELECTORS.includes(type) && selectedCategoryIds.length > 0) {
                values.push(selectedCategoryIds);
                whereFragments.push(`AND m_product.m_product_category_id = ANY($${values.length})`);
              }

              if (type === 'product') {
                if (selectedWarehouseIds.length > 0) {
                  values.push(selectedWarehouseIds);
                  whereFragments.push(
                    `AND EXISTS (SELECT 1 FROM m_storage_detail sd JOIN m_locator l ON l.m_locator_id = sd.m_locator_id WHERE sd.m_product_id = m_product.m_product_id AND l.m_warehouse_id = ANY($${values.length}))`
                  );
                }

                if (selectedOrgId) {
                  values.push(selectedOrgId);
                  whereFragments.push(
                    // ETP-6417: the org's natural tree (descendants AND parents, org '0' included), like the servlet:
                    // GO onboarding locators live in '0', a parent of the user's org.
                    `AND EXISTS (SELECT 1 FROM m_storage_detail sd JOIN m_locator l ON l.m_locator_id = sd.m_locator_id WHERE sd.m_product_id = m_product.m_product_id AND (ad_isorgincluded(l.ad_org_id, $${values.length}, m_product.ad_client_id) <> -1 OR ad_isorgincluded($${values.length}, l.ad_org_id, m_product.ad_client_id) <> -1))`
                  );
                }

                values.push(roleOrgIds);
                whereFragments.push(
                  `AND EXISTS (SELECT 1 FROM m_storage_detail sd JOIN m_locator l ON l.m_locator_id = sd.m_locator_id WHERE sd.m_product_id = m_product.m_product_id AND l.ad_org_id = ANY($${values.length}))`
                );
              }

              // ETP-6711: product-stockable = (active stockable product, isstocked 'Y' and producttype 'I', scoped by the product's own org
              // and the role's orgs, the latter always applied: an empty list matches nothing) OR (the "product" selector's stock rows in scope). Mirrors ReportSelectorsServlet.buildStockableProductQuery.
              if (type === 'product-stockable') {
                const stockable = ["m_product.isstocked = 'Y' AND m_product.producttype = 'I'"];
                values.push(roleOrgIds);
                stockable.push(`m_product.ad_org_id = ANY($${values.length})`);
                const history = [];
                if (selectedWarehouseIds.length > 0) {
                  values.push(selectedWarehouseIds);
                  history.push(`EXISTS (SELECT 1 FROM m_storage_detail sd JOIN m_locator l ON l.m_locator_id = sd.m_locator_id WHERE sd.m_product_id = m_product.m_product_id AND l.m_warehouse_id = ANY($${values.length}))`);
                }
                if (selectedOrgId) {
                  values.push(selectedOrgId);
                  const org = `$${values.length}`;
                  stockable.push(`(ad_isorgincluded(m_product.ad_org_id, ${org}, m_product.ad_client_id) <> -1 OR ad_isorgincluded(${org}, m_product.ad_org_id, m_product.ad_client_id) <> -1)`);
                  history.push(`EXISTS (SELECT 1 FROM m_storage_detail sd JOIN m_locator l ON l.m_locator_id = sd.m_locator_id WHERE sd.m_product_id = m_product.m_product_id AND (ad_isorgincluded(l.ad_org_id, ${org}, m_product.ad_client_id) <> -1 OR ad_isorgincluded(${org}, l.ad_org_id, m_product.ad_client_id) <> -1))`);
                }
                values.push(roleOrgIds);
                history.push(`EXISTS (SELECT 1 FROM m_storage_detail sd JOIN m_locator l ON l.m_locator_id = sd.m_locator_id WHERE sd.m_product_id = m_product.m_product_id AND l.ad_org_id = ANY($${values.length}))`);
                whereFragments.push(`AND ((${stockable.join(' AND ')}) OR (${history.join(' AND ')}))`);
              }

              // product-all is scoped by the product's own org (the servlet's `m_product.ad_org_id IN (:roleOrgIds)`).
              if (type === UNSTOCKED_PRODUCT_SELECTOR) {
                values.push(roleOrgIds);
                whereFragments.push(`AND m_product.ad_org_id = ANY($${values.length})`);
              }

              if (type === 'account' && selectedAcctSchemaId) {
                values.push(selectedAcctSchemaId);
                whereFragments.push(`AND ev.c_element_id IN (SELECT c_element_id FROM c_acctschema_element WHERE c_acctschema_id = $${values.length} AND c_element_id IS NOT NULL)`);
              }

              if (byIds) {
                values.push(idList);
                whereFragments.push(`AND ${IDS_LOOKUP_COLUMNS[type]} = ANY($${values.length})`);
              }
              const fullFromWhere = whereFragments.join(' ');
              const countSql = `SELECT COUNT(*)::int AS total ${fullFromWhere}`;
              // ETP-6618: every selector query here, not only the tax ones, gets `, id` appended to its own `orderBy` (every
              // select aliases its key column as `id`), so the paged order is total, as the servlet's ORDER_BY_ID_TIE_BREAK.
              const rowsSql = `${queryCfg.select} ${fullFromWhere} ${queryCfg.orderBy}, id LIMIT $${values.length + 1} OFFSET $${values.length + 2}`;

              const countResult = await pool.query(countSql, values);
              const totalCount = countResult.rows[0]?.total ?? 0;
              const { rows } = await pool.query(rowsSql, [...values, byIds ? 100 : limit, byIds ? 0 : offset]);
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({
                items: rows,
                totalCount,
                hasMore: offset + rows.length < totalCount,
              }));
            } finally { await pool.end(); }
          } catch (e) {
            // ETP-6783: a fixed code; the cause (SQL, DB message) stays in the log, as in the report server.
            console.error('[report-api] selector:', e?.message);
            res.statusCode = 500;
            res.end(JSON.stringify({ error: 'SELECTOR_FAILED', code: 'SELECTOR_FAILED' }));
          }
          return;
        }

        // GET /api/reports — list migrated reports
        if (req.method === 'GET' && path === '/api/reports') {
          try {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(listReports()));
          } catch (e) {
            console.error('[report-api] reports:', e?.message);
            res.statusCode = 500;
            res.end(JSON.stringify({ error: 'INTERNAL_ERROR', code: 'INTERNAL_ERROR' }));
          }
          return;
        }

        // POST /api/reports/:id/query — JSON data for the interactive view (ETP-6080).
        // The whole route (session, org check, SQL, response shape) is the shared
        // handleReportQuery, the same one the report-server runs.
        const queryMatch = path.match(/^\/api\/reports\/([\w-]+)\/query$/);
        if (req.method === 'POST' && queryMatch) {
          let body;
          try {
            let raw = '';
            for await (const chunk of req) raw += chunk;
            body = JSON.parse(raw || '{}');
          } catch {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Invalid JSON body', code: 'INVALID_BODY' }));
            return;
          }
          const result = await handleReportQuery(
            { reportId: queryMatch[1], headers: req.headers, method: req.method, body },
            { artifactsDir: ARTIFACTS_DIR, etendoBase: etendoUrl, createPool: createReportPool },
          );
          res.statusCode = result.status;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(result.body));
          return;
        }

        // POST /api/reports/:id/render — render via jsreport
        const renderMatch = path.match(/^\/api\/reports\/([\w-]+)\/render$/);
        if (req.method === 'POST' && renderMatch) {
          const reportId = renderMatch[1];
          // ETP-5460: resolve identity from the session cookie BEFORE any
          // report data fetch — a missing/invalid/CSRF-rejected session must
          // reach the SPA with the exact status resolveReportSession decided
          // (401/403/502), never a generic 500, and must never touch the DB
          // or call NEO at all.
          let session;
          try {
            session = await resolveReportSession(req.headers, { method: req.method, etendoBase: etendoUrl });
            // ETP-6080: the role must be allowed to open this report, as on /query.
            await assertReportAccess(session, reportAccessId(ARTIFACTS_DIR, reportId), { etendoBase: etendoUrl });
          } catch (e) {
            const { status, body: errorBody } = reportAuthErrorBody(e);
            res.statusCode = status;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(errorBody));
            return;
          }

          const services = await privateReportServices(res);
          if (!services) return;
          const { prepareReportRender, paginateDocuments, renderPrivateReport, ReportRendererError, sendPrintError } = services;
          let request;
          try {
            request = await prepareReportRender(req, reportId, { session, artifactsDir: ARTIFACTS_DIR, etendoBase: etendoUrl });
          } catch (e) {
            sendPrintError(res, e);
            return;
          }
          // `dynamicLabels` (ETP-6618): an interactive view's export names its filters as the panel does. Mirrors the report-server.
          const { format = 'html', limit, params: sentParams = {}, locale = 'en_US', dynamicLabels = false } = request;
          const params = resolveRenderParams(ARTIFACTS_DIR, reportId, sentParams);

          // ETP-6080: the same org check /query runs, before any report data is read.
          try {
            await checkRenderOrgAccess(reportId, session, params);
          } catch (e) {
            const { status, body: errorBody } = e?.name === 'ReportAuthError'
              ? reportAuthErrorBody(e)
              : e?.name === 'ReportParamError'
                ? { status: e.status, body: e.body }
                : { status: 500, body: { error: 'ORG_CHECK_FAILED', code: 'ORG_CHECK_FAILED' } };
            if (status === 500) console.error(`[report-api] org check ${reportId}:`, e?.message);
            res.statusCode = status;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(errorBody));
            return;
          }

          try {
            const result = await fetchReportData(reportId, { limit, session, params, locale, format });
            let { rows, contract, documentData, neoMeta = {}, openingRows, operandRows, companyLogoDataUrl } = result;

            // Account-report tree reports (ETP-4899 — Profit & Loss): the SQL returns
            // the FLAT node list, and the indented tree (roll-up, formula nodes,
            // account-level cutoff) is assembled here, replacing `rows` so
            // recordCount/totals and the Excel/CSV templates keep working unchanged.
            // ETP-6084: a chart-tree report (Trial Balance) asked for the interactive view's tree
            // (it sent `expandedNodeIds`): same branch as the report-server's resolveReportData.
            let chartMeta; let chartGrouping;
            // ETP-6618: the Tax Report's dynamic view (NEO answers an object; same branch as the report-server's).
            const taxes = contract.body === 'taxes' && rows && !Array.isArray(rows) ? buildRenderTaxes(rows, params, contract, locale) : null;
            if (isChartTreeRender(contract, params) && Array.isArray(rows)) {
              const chart = buildRenderChartTree(rows, params, result.periodRows
                ? { periodRows: result.periodRows, spec: result.periodSpec, compareMode: normalizeCompareMode(params.compareMode) } : null);
              rows = chart.rows;
              chartMeta = chart.meta;
              chartGrouping = resolveGrouping(contract, { ...params, groupBy: '' }, null, locale);
            } else if (GROUPS_TREE_SUPPORTED && isGroupsTreeRender(contract, params) && Array.isArray(rows)) {
              // ETP-6417: a grouped-listing report (Stock) asked for the interactive view's tree (same branch as the report-server's).
              const groups = buildRenderGroupsTree(rows, params, contract, locale);
              rows = groups.rows;
              chartMeta = groups.meta;
              chartGrouping = resolveGrouping(contract, { ...params, groupBy: '' }, null, locale);
            } else if (taxes) {
              chartMeta = { taxes };
              chartGrouping = resolveGrouping(contract, { ...params, groupBy: '' }, null, locale);
            } else if (contract.sql?.operandsQuery !== undefined && Array.isArray(rows)) {
              rows = buildRenderAccountTree(rows, operandRows, params, contract,
                result.periodRows ? { periodRows: result.periodRows, spec: result.periodSpec, compareMode: normalizeCompareMode(params.compareMode) } : null);
            }

            // Handle groupBy parameter: find the dimension param whose groupByValue matches and
            // re-sort rows by that field. `groupLabel` ("Account"/"Cuenta") and `descriptionLabel`
            // ("Description") stay FIXED — they must never be overwritten by the chosen dimension,
            // because grouping by a dimension nests inside Account, it doesn't replace it (ETP-4898:
            // "no perder la Cuenta al agrupar"). `name`/`value` (the row's account name/code) are
            // never touched either, for the same reason — the template needs them intact to keep
            // rendering the Account band nested under the dimension's own band.
            // Band labels, the grouped-by field, the dimension-folded rows and tbGroups —
            // all resolved by the module the report-server shares, so both engines group
            // identically instead of almost-identically.
            let groupLabel; let descriptionLabel; let dimensionLabel; let dimensionField; let tbGroups;
            ({ groupLabel, descriptionLabel, dimensionLabel, dimensionField, tbGroups, rows } =
              chartGrouping ? { ...chartGrouping, rows } : resolveGrouping(contract, params, rows, locale));
            // ETP-6513: the Journal list as the view shows it -> `meta.journal` (same as the report-server).
            const journal = contract.body === 'entries' && Array.isArray(rows) ? buildRenderJournal(rows, params, contract, locale) : null;
            if (journal) chartMeta = { ...chartMeta, journal };
            // ETP-6512: the General Ledger accounts as the view shows them -> `meta.ledger` (same as the report-server).
            const ledger = contract.body === 'ledger' && Array.isArray(rows) ? buildRenderLedger(rows, openingRows, params, contract, locale) : null;
            if (ledger) chartMeta = { ...chartMeta, ledger };
            const activeFilters = filterAndTransformParams(params, contract, locale, { dynamicLabels: dynamicLabels === true });
            const artifactDir = join(ARTIFACTS_DIR, reportId);
            // Excel/CSV get their own flat, calculation-friendly template when the report
            // declares one (ETP-4898). Both recipes render whatever markup/text they're given —
            // reusing the HTML/PDF template (grouped bands, formatted amounts, full <style>
            // block) makes a .xlsx that can't be summed/pivoted, and for CSV (recipe 'text',
            // which streams the compiled template output byte-for-byte) it means the ENTIRE
            // rendered HTML page — <style>, <div>s and all — gets dumped verbatim into a .csv
            // file. Falls back to the shared template.hbs otherwise — reports without a
            // per-format template are unaffected.
            // ETP-6417: the groups render has its own set (`template-groups*.hbs`): the report's regular templates read the NEO rows.
            const perFormatTemplateFile = GROUPS_TREE_SUPPORTED && isGroupsTreeRender(contract, params)
              ? groupsTemplateFile(format)
              : { xlsx: 'template-excel.hbs', csv: 'template-csv.hbs' }[format];
            const perFormatTemplatePath = perFormatTemplateFile ? join(artifactDir, perFormatTemplateFile) : null;
            const templatePath = (perFormatTemplatePath && existsSync(perFormatTemplatePath))
              ? perFormatTemplatePath
              : join(artifactDir, 'template.hbs');
            const templateContent = expandReportPartials(readFileSync(templatePath, 'utf8'));
            const helpersPath = join(artifactDir, 'helpers.js');
            const helpersCode = existsSync(helpersPath) ? readFileSync(helpersPath, 'utf8') : '';
            const cssPath = join(ROOT, 'templates', 'reports', 'base.css');
            const css = existsSync(cssPath) ? readFileSync(cssPath, 'utf8') : '';

            const recipeMap = { html: 'html', pdf: 'chrome-pdf', xlsx: 'html-to-xlsx', csv: 'text' };
            const recipe = recipeMap[format] || 'html';
            const title = pickLabel(contract.title, locale, reportId);
            const ui = REPORT_UI_STRINGS[locale] || REPORT_UI_STRINGS.en_US;
            const labels = buildContractLabels(contract, locale);

            // Document type: structured data (header + lines + taxes)
            // Listing type: flat rows
            const amountCols = (contract.columns || []).filter(c => c.type === 'amount');
            const recordCount = Array.isArray(rows) ? rows.length : undefined;
            // Always built (ETP-4898): every account — grouped by a dimension or not — needs
            // its opening balance / running balance / subtotal / total, so both the flat and
            // nested-card templates read the same `meta.groups` shape. Without a dimension,
            // `dimensionField` is undefined and buildNestedGroups folds everything into one
            // implicit group (`dimensionValue: null`).
            const groups = (!documentData && Array.isArray(rows))
              ? buildNestedGroups(rows, dimensionField, openingRows)
              : null;
            const totals = {};
            if (!documentData && amountCols.length && Array.isArray(rows)) {
              for (const col of amountCols) {
                totals[col.field] = rows.reduce((sum, r) => sum + (Number(r[col.field]) || 0), 0);
              }
            }
            // isInteractive (ETP-5013) — true only for the on-screen preview
            // (embedded in the app's iframe, where a drill-down `<span>`'s
            // onclick postMessage actually reaches a listening parent window).
            // PDF/Excel/CSV are static exports — the exact same onclick does
            // nothing there, so a template rendering it blue+underlined was
            // showing a false "this is clickable" affordance on a dead control.
            const isInteractive = format === 'html' || format === 'preview';
            const templateData = documentData
              ? { css, meta: { title, generatedAt: new Date().toISOString(), filters: activeFilters, params, locale, ui, labels, isInteractive }, header: documentData.header, lines: documentData.lines, taxes: documentData.taxes }
              : { css, meta: { title, generatedAt: new Date().toISOString(), recordCount, filters: activeFilters, params, locale, ui, labels, totals, groupLabel, descriptionLabel, dimensionLabel, dimensionField, groups, tbGroups, companyLogoDataUrl, isInteractive, ...neoMeta, ...chartMeta, ...buildPeriodMeta(result.periodSpec, { format, compareMode: params.compareMode }) }, rows };

            // Document (print-*) reports render a QR of the header. QRCode.toDataURL
            // is async while Handlebars.compile is sync, so the QR cannot be a helper
            // on the HTML path — precompute it once here, before the format branch, so
            // both the local HTML render and the jsreport PDF/XLSX payload see the same
            // {{header.qrDataUrl}}. A QR failure degrades to a report without QR
            // instead of failing the whole render.
            if (documentData?.header && templateData.header) {
              try {
                templateData.header.qrDataUrl = await computeDocumentQrDataUrl(documentData.header, { qrcode: _require('qrcode') });
              } catch (qrErr) {
                console.warn('[report-api] QR generation failed:', qrErr.message);
              }
            }

            // Direct HTML render — no jsreport needed for preview
            if (format === 'html') {
              const Handlebars = _require('handlebars');

              // Register the trusted in-repo helper set — no dynamic code execution.
              // helpersCode is read (not executed) only to preserve a report's
              // formatNumber decimals. Document QR codes are precomputed as data
              // (header.qrDataUrl) above — never as a helper.
              registerReportHelpers(Handlebars, helpersCode);

              const template = Handlebars.compile(templateContent);
              const html = template(templateData);
              res.setHeader('Content-Type', 'text/html; charset=utf-8');
              res.end(html);
              return;
            }

            // Serialize the same canonical helpers used above for the HTML preview,
            // plus only this report's specific extras — a single
            // source of truth for both render paths instead of a hand-maintained
            // copy per report. See buildJsreportHelpersString() for why jsreport
            // (a separate Docker container, reachable only over HTTP) can't just
            // import formatCurrency()/this module directly. Never inline a second
            // currency formatter here — see CLAUDE.md § Currency & Amount Formatting.
            const separators = await getReportCurrencySeparators();
            const payload = {
              template: { content: templateContent, engine: 'handlebars', recipe, helpers: buildJsreportHelpersString(helpersCode, undefined, separators) },
              data: templateData,
            };

            if (recipe === 'chrome-pdf') {
              // "Printed on <date>" + "Page N" footer (ETP-5013), matching Classic's
              // own JasperReports footer layout exactly (verified against a real
              // Classic PDF export). headerTemplate/footerTemplate are plain Puppeteer
              // HTML, NOT Handlebars — jsreport's chrome-pdf recipe forwards them
              // straight to Chrome's page.pdf(), so the label/date text below is
              // interpolated with plain JS BEFORE the request is built; only
              // `pageNumber` is a live per-page value Chrome itself replaces (Classic
              // doesn't show a page total either, so neither do we). headerTemplate is
              // an empty span on purpose: displayHeaderFooter alone would otherwise
              // show Chrome's default header (page URL + system date).
              const printedOnDate = new Date(templateData.meta.generatedAt);
              const printedOnStr = isNaN(printedOnDate.getTime()) ? '' :
                new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(printedOnDate);
              payload.template.chrome = {
                landscape: contract.orientation === 'landscape' || params.showLandscape === 'true',
                // marginBottom bumped from 10mm to 14mm (ETP-5013) to leave room for
                // the footer below — otherwise Chrome's native footer can overlap the
                // last table row on a full page.
                format: 'A4', marginTop: '10mm', marginBottom: '14mm', marginLeft: '10mm', marginRight: '10mm',
                displayHeaderFooter: true,
                headerTemplate: '<span></span>',
                footerTemplate: `<div style="width:100%;font-size:8px;color:#94a3b8;font-family:Arial,sans-serif;padding:0 10mm;display:flex;justify-content:space-between;box-sizing:border-box;"><span>${ui.printedOn} ${printedOnStr}</span><span>${ui.page} <span class="pageNumber"></span></span></div>`,
              };
            }

            await paginateDocuments(payload, request.documentIds, {
              loadTemplates,
              fetchDocument: documentId => fetchReportData(reportId, { session, params: { documentId }, locale, format }),
              computeQr: header => computeDocumentQrDataUrl(header, { qrcode: _require('qrcode') }),
            });
            const { contentType, body } = await renderPrivateReport(payload, rendererEnv);
            res.setHeader('Content-Type', contentType);
            // ETP-6719: a CSV starts with the UTF-8 BOM (same as the deployed report server), or Excel mangles accents.
            // ETP-6711: an Excel whose template opts in (contract.xlsxSheet) gets a frozen header row and an autofilter, exactly as in the report server.
            const xlsxOptions = format === 'xlsx' && xlsxSheetOptionsFor ? xlsxSheetOptionsFor(contract, perFormatTemplatePath === templatePath ? perFormatTemplateFile : 'template.hbs') : null;
            res.end(xlsxOptions ? await applyXlsxSheetOptions(body, xlsxOptions) : format === 'csv' ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) : body);
          } catch (e) {
            // ETP-6239 / ETP-6783: a bad `periods` is the caller's; anything else is a fixed code (cause in the log).
            if (e?.name !== 'ReportPeriodsError') console.error('[report-api] render:', e?.message);
            const { status, body: errorBody } = renderErrorBody(e, ReportRendererError);
            res.statusCode = status;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(errorBody));
          }
          return;
        }

        next();
      });
    },
  };
  plugin.configurePreviewServer = plugin.configureServer;
  return plugin;
}
