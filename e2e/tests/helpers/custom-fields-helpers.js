// @covers tools/app-shell/src/pages/custom-fields/customFieldsApi.js
// @covers tools/app-shell/src/components/custom-fields/CustomFieldsTab.jsx
/**
 * Custom fields (KR3.2) — live-backend fixtures shared by the `@custom-fields` integration specs.
 *
 * Every write goes through the same NEO endpoints the app uses (Settings: spec `attribute-definition`; a record's
 * values: `/<spec>/<entity>/<id>?attrValues=true`), with the app's own session (`apiAuthHeaders`). Everything a spec
 * seeds is keyed by a code that starts with `e2e_`, so a crashed run is repaired by the next one:
 *
 * - `ensureCustomField` is idempotent: it finds the definition by its code and brings it back to the requested shape
 *   (active, NOT mandatory unless asked, the list options present) instead of creating a second one.
 * - `removeCustomField` leaves no binding field behind: it clears `mandatory`, then deletes the definition when it
 *   has no value and deactivates it when it has (the backend refuses deleting a definition in use, ETP-6588).
 * - A definition is never mandatory except when a spec passes `mandatory: true` explicitly (only the isolated
 *   mandatory spec does): an active mandatory field refuses every completion of its window.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect } from '@playwright/test';
import { apiAuthHeaders } from './auth.js';

export const CUSTOM_FIELDS_TAG = '@custom-fields';
export const CF_CODE_PREFIX = 'e2e_';
export const CF_LIST_OPTIONS = Object.freeze(['Alpha', 'Beta', 'Gamma']);

const NEO = '/sws/neo';
const DEFINITIONS = `${NEO}/attribute-definition/attributeDefinition`;
const OPTIONS = `${NEO}/attribute-definition/enumOption`;
export const CUSTOM_FIELDS_TAB = 'tab-custom:customFields';
const CUSTOM_FIELDS_MORE_ITEM = 'detail-tab-more-item-custom:customFields';

const ARTIFACTS_DIR = resolve(import.meta.dirname, '../../../artifacts');

/**
 * The target specs Settings › Custom fields offers: those whose generated contract opts into `window.customFields`.
 * Same rule as the app (`customFieldWindows.js` → `isCustomFieldsWindow`), read from the same contracts.
 */
export function settingsWindowSpecs(targets) {
  return targets.map((target) => target.spec).filter((spec) => {
    const file = join(ARTIFACTS_DIR, spec, 'contract.json');
    if (!existsSync(file)) return false;
    const contract = JSON.parse(readFileSync(file, 'utf8'));
    const cfg = (contract?.frontendContract ?? contract)?.window?.customFields;
    return cfg === true || (typeof cfg === 'object' && cfg !== null && cfg.enabled !== false);
  });
}

/** The 3 target windows the backend accepts that have no record tab yet (values reachable through the API only). */
export const API_ONLY_TARGETS = Object.freeze(['payment-term', 'return-from-customer', 'return-to-vendor']);

async function neo(page, method, path, data) {
  const headers = await apiAuthHeaders(page);
  const res = await page.request.fetch(path, {
    method,
    timeout: 60_000, // a cold backend answers the first attribute-definition read slowly
    headers: data === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
    data: data === undefined ? undefined : JSON.stringify(data),
  });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status(), body };
}

const rowsOf = (body) => body?.response?.data ?? [];

/**
 * One page of a target window's list as the grid asks for it: `attrGrid=true` plus the custom-field filters
 * (`[{definitionId, operator, value}]`, AND-ed) and sort. Answers the row ids in the order the backend gave them.
 */
export async function readCustomFieldGrid(page, target, { filters = [], sortDef, sortDir = 'asc' } = {}) {
  const params = new URLSearchParams({ _startRow: '0', _endRow: '99', attrGrid: 'true' });
  if (filters.length) params.set('attrFilters', JSON.stringify(filters));
  if (sortDef) { params.set('attrSortDef', sortDef); params.set('attrSortDir', sortDir); }
  const { status, body } = await neo(page, 'GET', `${target.url}?${params}`);
  if (status !== 200) throw new Error(`grid read of ${target.spec} answered ${status}: ${JSON.stringify(body).slice(0, 300)}`);
  return rowsOf(body).map((row) => row.id);
}

/** Drops a saved advanced-filter preset of a window (presets are per user and outlive the run). */
export async function deleteFilterPreset(page, windowName, name) {
  await neo(page, 'DELETE', `${NEO}/filters/${windowName}/${encodeURIComponent(name)}`);
}

/**
 * The custom-fields flag for the logged-in account: `'on'`, `'off'` (403 `feature_disabled`) or `'forbidden'`
 * (another 403: the role may not use Settings › Custom fields). `E2E_CUSTOM_FIELDS_FLAG=on|off` (set by CI)
 * answers without asking.
 */
export async function customFieldsFlagState(page) {
  const forced = process.env.E2E_CUSTOM_FIELDS_FLAG;
  if (forced === 'on' || forced === 'off') return forced;
  let status;
  let body;
  // Bounded retry: a timeout or a 5xx on a cold start must neither fail the spec nor skip it as "off".
  for (let attempt = 1; ; attempt += 1) {
    try {
      ({ status, body } = await neo(page, 'GET', `${DEFINITIONS}?attributeTargets=true`));
      if (status < 500 || attempt === 3) break;
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }
  if (status === 200) return 'on';
  if (status === 403) return body?.error?.code === 'feature_disabled' ? 'off' : 'forbidden';
  throw new Error(`custom-fields flag probe answered ${status}`);
}

/** True when the custom-fields flag is on for the logged-in account (see `customFieldsFlagState`). */
export async function isCustomFieldsOn(page) {
  return (await customFieldsFlagState(page)) === 'on';
}

/** The windows the backend accepts (`spec`, `specId`, `entity`, `url`, …), in the backend's order. */
export async function customFieldTargets(page) {
  const { status, body } = await neo(page, 'GET', `${DEFINITIONS}?attributeTargets=true`);
  expect(status, 'attribute targets').toBe(200);
  return rowsOf(body);
}

/** Every definition of the client, active or not. */
export async function listDefinitions(page) {
  const { status, body } = await neo(page, 'GET', `${DEFINITIONS}?_startRow=0&_endRow=1000`);
  expect(status, 'definition list').toBe(200);
  return rowsOf(body);
}

export async function readDefinition(page, id) {
  const { status, body } = await neo(page, 'GET', `${DEFINITIONS}/${id}`);
  return status === 200 ? rowsOf(body)[0] ?? null : null;
}

export async function definitionOptions(page, id) {
  const criteria = encodeURIComponent(JSON.stringify({ fieldName: 'attributeDefinition', operator: 'equals', value: id }));
  const { status, body } = await neo(page, 'GET', `${OPTIONS}?criteria=${criteria}&_startRow=0&_endRow=500`);
  expect(status, 'list options').toBe(200);
  return rowsOf(body);
}

async function updateDefinition(page, id, changes) {
  const current = await readDefinition(page, id);
  if (!current) throw new Error(`custom field ${id} could not be read`);
  const { status, body } = await neo(page, 'PUT', `${DEFINITIONS}/${id}`, { id, updated: current.updated, ...changes });
  if (status !== 200) throw new Error(`update of custom field ${current.searchKey} answered ${status}: ${JSON.stringify(body).slice(0, 300)}`);
  return rowsOf(body)[0];
}

/**
 * Finds (by `code`) or creates a definition on `spec` and brings it to the requested shape. Answers the definition
 * plus `options` (`[{ id, value, name }]`, for a list). `mandatory` defaults to false and is forced false otherwise.
 */
export async function ensureCustomField(page, { spec, code, name, dataType, options = CF_LIST_OPTIONS, sequenceNumber = 900, mandatory = false }) {
  if (!code.startsWith(CF_CODE_PREFIX)) throw new Error(`a seeded custom field code must start with ${CF_CODE_PREFIX}`);
  const target = (await customFieldTargets(page)).find((row) => row.spec === spec);
  if (!target) throw new Error(`window ${spec} does not accept custom fields`);
  let definition = (await listDefinitions(page)).find((row) => row.searchKey === code);
  if (definition && (definition.dataType !== dataType || definition.spec !== target.specId)) {
    await removeCustomField(page, definition);
    definition = null; // a definition with values keeps its code: fall back to a fresh, suffixed one
    code = `${code}_${Date.now().toString(36)}`;
  }
  if (!definition) {
    const { status, body } = await neo(page, 'POST', DEFINITIONS, {
      searchKey: code, name, spec: target.specId, dataType, sequenceNumber, mandatory: false,
    });
    if (status !== 200) throw new Error(`create of custom field ${code} answered ${status}: ${JSON.stringify(body).slice(0, 300)}`);
    definition = rowsOf(body)[0];
  }
  if (!definition.active || definition.mandatory || definition.name !== name) {
    definition = await updateDefinition(page, definition.id, { active: true, mandatory: false, name });
  }
  let optionRows = [];
  if (dataType === 'L') {
    optionRows = await definitionOptions(page, definition.id);
    for (const [index, label] of options.entries()) {
      const key = label.toUpperCase();
      const existing = optionRows.find((row) => row.value === key);
      if (existing?.active !== false && existing) continue;
      if (existing) {
        await neo(page, 'PUT', `${OPTIONS}/${existing.id}`, { id: existing.id, updated: existing.updated, active: true });
      } else {
        const { status, body } = await neo(page, 'POST', OPTIONS, {
          attributeDefinition: definition.id, value: key, name: label, sequenceNumber: (index + 1) * 10,
        });
        if (status !== 200) throw new Error(`option ${label} of ${code} answered ${status}: ${JSON.stringify(body).slice(0, 300)}`);
      }
    }
    optionRows = (await definitionOptions(page, definition.id)).filter((row) => row.active !== false);
  }
  if (mandatory) definition = await updateDefinition(page, definition.id, { mandatory: true });
  return { ...definition, spec, options: optionRows.map(({ id, value, name: label }) => ({ id, value, name: label })) };
}

/** One definition of each type on `spec`, codes `e2e_<scope>_<t|n|d|l>`: `{ T, N, D, L }`. */
export async function ensureCustomFieldSet(page, spec, scope) {
  const set = {};
  for (const [index, [dataType, label]] of [['T', 'Text'], ['N', 'Number'], ['D', 'Date'], ['L', 'List']].entries()) {
    set[dataType] = await ensureCustomField(page, {
      spec,
      code: `${CF_CODE_PREFIX}${scope}_${dataType.toLowerCase()}`,
      name: `E2E ${label} ${scope}`,
      dataType,
      sequenceNumber: 900 + index * 10,
    });
  }
  return set;
}

/**
 * Leaves no binding field: not mandatory, then deleted when it has no value, deactivated when it has (or when the
 * delete is refused). Accepts a definition or its id; a missing definition is not an error.
 */
export async function removeCustomField(page, definitionOrId) {
  const id = typeof definitionOrId === 'string' ? definitionOrId : definitionOrId?.id;
  if (!id) return;
  let current = await readDefinition(page, id);
  if (!current) return;
  if (current.mandatory) current = await updateDefinition(page, id, { mandatory: false });
  if (Number(current.valueCount) === 0) {
    const { status } = await neo(page, 'DELETE', `${DEFINITIONS}/${id}`);
    if (status === 200) return;
  }
  if (current.active) await updateDefinition(page, id, { active: false });
}

/** `removeCustomField` for every definition whose code starts with `prefix` (default: every e2e one). */
export async function removeCustomFieldsByPrefix(page, prefix = CF_CODE_PREFIX) {
  for (const row of await listDefinitions(page)) {
    if (row.searchKey?.startsWith(prefix) && (row.active || row.mandatory)) await removeCustomField(page, row);
  }
}

// ── Records ──────────────────────────────────────────────────────────────────────────────────────────────────

/** One record read with its custom fields: `{ row, definitions, editable, values, version }`. */
export async function readRecordCustomFields(page, target, id) {
  const { status, body } = await neo(page, 'GET', `${target.url}/${id}?attrValues=true`);
  expect(status, `${target.spec} record read`).toBe(200);
  const row = rowsOf(body)[0];
  return {
    row,
    definitions: body?.response?.customFields?.definitions ?? [],
    editable: row?._customFieldsEditable === true,
    values: row?._customFields ?? {},
    version: row?._customFieldsVersion,
  };
}

/** Writes custom values through the record's window (the tab's own PATCH). Answers `{ status, body }`. */
export async function writeRecordCustomFields(page, target, id, values) {
  const { row, version } = await readRecordCustomFields(page, target, id);
  return neo(page, 'PATCH', `${target.url}/${id}?attrValues=true`, {
    updated: row.updated, _customFieldsVersion: version, _customFields: values,
  });
}

// Fields never copied from a source record: identity, audit, lifecycle and derived amounts.
const NOT_COPIED = /^(id|_.*|\$ref|created|updated|createdBy|updatedBy|recordTime|documentNo|documentStatus|documentAction|processed|processing|posted|active|client|.*\$_identifier|.*Amount|(delivered|invoiced|reserved)Quantity|searchKey|name)$/;
// A window with no record of its own is cloned from the window that shares its table, without the source's
// document type (the target window defaults its own).
const CLONE_FROM = Object.freeze({
  'sales-quotation': 'sales-order',
  'return-material-receipt': 'goods-shipment',
  'return-to-vendor-shipment': 'goods-receipt',
});
const DOCUMENT_TYPE_FIELDS = ['documentType', 'transactionDocument'];
// Return windows: a header POSTed (or PATCHed) to them with the client's return document type ("RFC Order",
// "RTV Order") is saved with the ordinary order type instead, so the window refuses its custom fields as outside
// it (ETP-6592, checked on a live backend). Only an existing return order is used.
const NOT_CREATABLE = Object.freeze(['return-from-customer', 'return-to-vendor']);

function copyable(source) {
  return Object.fromEntries(Object.entries(source)
    .filter(([key, value]) => !NOT_COPIED.test(key) && value !== null && typeof value !== 'object'));
}

/**
 * POSTs `body`, dropping each field the backend names in a 422 (a reference the window does not offer for a new
 * record, a read-only column). Answers the created row or `null`.
 */
async function postDroppingRefused(page, url, body) {
  const payload = { ...body };
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const { status, body: answer } = await neo(page, 'POST', url, payload);
    if (status === 200) return rowsOf(answer)[0] ?? null;
    const field = answer?.field ?? answer?.error?.field;
    if (status !== 422 || !field || !(field in payload)) return null;
    delete payload[field];
  }
  return null;
}

/** The first rows of a list URL, at most `count + 1` (`_endRow` is inclusive); `[]` on any error. */
export async function firstRows(page, url, count) {
  const { status, body } = await neo(page, 'GET', `${url}?_startRow=0&_endRow=${count}`);
  return status === 200 ? rowsOf(body) : [];
}

/**
 * A record of `target` whose custom fields the backend lets change (`_customFieldsEditable`): an existing one, else
 * a new draft cloned from a record of the window (or of the window sharing its table), else a minimal master record.
 * Answers `{ id, created }` or `{ skipReason }`. A created record is reused by the next run (it stays editable).
 */
export async function ensureEditableRecord(page, target, targets, scope = 'e2e') {
  for (const row of await firstRows(page, target.url, 15)) {
    if ((await readRecordCustomFields(page, target, row.id)).editable) return { id: row.id, created: false };
  }
  if (NOT_CREATABLE.includes(target.spec)) {
    return { skipReason: `${target.spec}: no editable record, and the window cannot create one on its own (the backend saves a POSTed return order with the ordinary order type, outside this window)` };
  }
  const sourceTarget = targets.find((row) => row.spec === CLONE_FROM[target.spec]) ?? target;
  const [source] = await firstRows(page, sourceTarget.url, 1);
  const stamp = Date.now().toString(36).toUpperCase();
  const body = source
    ? copyable(source)
    : { name: `E2E ${scope} ${target.spec}`, searchKey: `E2E-${stamp}`, description: 'e2e custom fields' };
  if (source && sourceTarget !== target) for (const field of DOCUMENT_TYPE_FIELDS) delete body[field];
  if (source && 'name' in source) Object.assign(body, { name: `E2E ${scope} ${stamp}`, searchKey: `E2E-${stamp}` });
  const created = await postDroppingRefused(page, target.url, body);
  if (!created?.id) return { skipReason: `${target.spec}: no editable record and none could be created through ${target.url}` };
  if (!(await readRecordCustomFields(page, target, created.id)).editable) {
    return { skipReason: `${target.spec}: the created record ${created.id} is not editable` };
  }
  return { id: created.id, created: true };
}

/**
 * A new draft sales order with one line, cloned from an existing order and line of the tenant, ready to complete.
 * Answers `{ id }` or `{ skipReason }` (a tenant with no sales order line to copy).
 */
export async function createDraftSalesOrderWithLine(page) {
  const [line] = await firstRows(page, `${NEO}/sales-order/lines`, 1);
  if (!line) return { skipReason: 'the tenant has no sales order line to copy a draft from' };
  const { status, body } = await neo(page, 'GET', `${NEO}/sales-order/header/${line.salesOrder}`);
  if (status !== 200) return { skipReason: `the source sales order could not be read (${status})` };
  const header = await postDroppingRefused(page, `${NEO}/sales-order/header`, {
    ...copyable(rowsOf(body)[0]), orderDate: new Date().toISOString().slice(0, 10),
  });
  if (!header?.id) return { skipReason: 'a draft sales order could not be created' };
  const created = await postDroppingRefused(page, `${NEO}/sales-order/lines`, { ...copyable(line), salesOrder: header.id });
  if (!created?.id) return { skipReason: 'a line could not be added to the draft sales order' };
  return { id: header.id };
}

/** Deletes a record this suite created (best effort: a completed document cannot be deleted, and that is fine). */
export async function deleteRecord(page, target, id) {
  await neo(page, 'DELETE', `${target.url}/${id}`).catch(() => {});
}

// ── UI ───────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Opens the Custom fields tab of the record on screen and answers its panel. The tab sits in the detail's tab strip
 * (folded into its More menu when it does not fit), or among the tabs of a custom detail without that strip
 * (payments), so it is looked up on the whole page.
 */
export async function openCustomFieldsTab(page) {
  const tab = page.getByTestId(CUSTOM_FIELDS_TAB).first();
  const more = page.getByTestId('detail-tab-strip').getByTestId('detail-tab-more');
  await expect(tab.or(more).first(), 'the record shows a Custom fields tab').toBeVisible({ timeout: 45_000 });
  // The strip measures its width after the first paint: the More menu can show for a moment before the tab fits.
  if (await tab.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true, () => false)) {
    await tab.click();
  } else {
    await more.click();
    await page.getByTestId(CUSTOM_FIELDS_MORE_ITEM).click();
  }
  const panel = page.getByTestId('custom-fields-tab-panel');
  await expect(panel).toBeVisible({ timeout: 20_000 });
  return panel;
}

/** A calendar date typed into a DateField; day == month, so the digits read the same in dd/mm and mm/dd. */
export const CF_DATE = Object.freeze({ iso: '2026-03-03', digits: '03032026' });

/** The control of a custom field in the tab: a list with a value shows as a chip, anything else as `field-<id>`. */
export function customFieldControl(panel, definition) {
  return panel.getByTestId(`field-${definition.id}-chip`).or(panel.getByTestId(`field-${definition.id}`)).first();
}

/** Fills one custom field of the open tab. `value`: text, an integer, `CF_DATE`, or a list option label. */
export async function fillCustomField(page, panel, definition, value) {
  if (definition.dataType === 'L') {
    // A list with a value renders as a chip (`field-<id>-chip`), an empty one as the select trigger.
    const trigger = customFieldControl(panel, definition);
    await expect(trigger).toBeVisible({ timeout: 10_000 });
    await trigger.click();
    await page.getByRole('option', { name: value, exact: true }).click();
    return;
  }
  const field = panel.getByTestId(`field-${definition.id}`);
  await expect(field).toBeVisible({ timeout: 10_000 });
  const input = (await field.evaluate((el) => el.tagName)) === 'INPUT' ? field : field.locator('input').first();
  await input.click();
  await input.fill('');
  if (definition.dataType === 'D') await input.pressSequentially(value.digits);
  else await input.fill(String(value));
  await input.blur();
}

/** Saves the open tab and waits for the record PATCH; answers the response. */
export async function saveCustomFieldsTab(page, panel) {
  const saved = page.waitForResponse((res) => res.request().method() === 'PATCH' && res.url().includes('attrValues=true'));
  await panel.getByTestId('custom-fields-save').click();
  return saved;
}

/** Confirms the sales order on screen through its own Confirmar dialog (no shipment, no invoice). */
export async function confirmSalesOrder(page) {
  await page.getByTestId('action-save').click();
  await page.getByTestId('sales-order-confirm-submit').click();
}

const COMPLETION_LOCK = join(tmpdir(), 'etendo-e2e-sales-order-completion.lock');
const STALE_LOCK_MS = 10 * 60_000;

/** A lock whose owner process is gone (a killed run), or older than STALE_LOCK_MS when the owner is unknown. */
function completionLockIsStale() {
  try {
    const pid = Number(readFileSync(join(COMPLETION_LOCK, 'pid'), 'utf8'));
    if (pid > 0) {
      try {
        process.kill(pid, 0);
        return false;
      } catch (error) {
        if (error.code === 'ESRCH') return true;
      }
    }
    return Date.now() - statSync(COMPLETION_LOCK).mtimeMs > STALE_LOCK_MS;
  } catch {
    return false; // released meanwhile, or the owner has not written its pid yet
  }
}

/**
 * Runs `fn` holding a machine-wide lock on sales-order completion. While the mandatory spec's definition is active,
 * EVERY sales-order completion is refused, so that spec holds this lock for its whole life and every other
 * custom-fields spec that completes a sales order takes it too: with any number of workers, the two never overlap.
 * An atomic `mkdir` is the lock, holding its owner's pid: one left by a killed run is taken over at once (its pid is
 * gone), or after STALE_LOCK_MS when no pid can be read.
 */
export async function withSalesOrderCompletionLock(fn, { waitMs = 9 * 60_000 } = {}) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      mkdirSync(COMPLETION_LOCK);
      writeFileSync(join(COMPLETION_LOCK, 'pid'), String(process.pid));
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (completionLockIsStale()) rmSync(COMPLETION_LOCK, { recursive: true, force: true });
      if (Date.now() > deadline) throw new Error(`sales-order completion lock still held after ${waitMs} ms: ${COMPLETION_LOCK}`);
      await new Promise((done) => setTimeout(done, 500));
    }
  }
  try {
    return await fn();
  } finally {
    rmSync(COMPLETION_LOCK, { recursive: true, force: true });
  }
}

/** Opens the sales order `id`, confirms it and waits for the CO status pill. */
export async function completeSalesOrder(page, id) {
  await withSalesOrderCompletionLock(async () => {
    await page.goto(`/sales-order/${id}`);
    await expect(page.getByTestId('action-save')).toBeEnabled({ timeout: 45_000 });
    await confirmSalesOrder(page);
    await expect(page.getByTestId('document-status-pill').first()).toHaveAttribute('data-status', 'CO', { timeout: 60_000 });
  });
}
