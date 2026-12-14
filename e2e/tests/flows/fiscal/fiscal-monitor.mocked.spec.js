/**
 * Mocked E2E for the Fiscal Monitor window.
 *   - SII section has no current/previous period toggle (ETP-5432)
 *   - Verifactu table empty state (ETP-3778)
 *   - Error status pill opens the Contact Detail popup (ETP-3778)
 *   - Tax ID Key custom dropdown lists the selector options (ETP-3778)
 *
 * All tests run in mock mode (no real Etendo backend required).
 * Run: cd e2e && npx playwright test tests/flows/fiscal/fiscal-monitor.mocked.spec.js
 */

// @covers tools/app-shell/src/windows/custom/fiscal-monitor/SiiMonitorSection.jsx
// @covers tools/app-shell/src/windows/custom/fiscal-monitor/VerifactuMonitorSection.jsx
// @covers tools/app-shell/src/windows/custom/fiscal-monitor/ContactDetailModal.jsx

import { test, expect } from '../../helpers/test.js';
import { login, navigateTo } from '../../helpers/auth.js';
import { t } from '../../helpers/i18n.js';

// ── NEO API response envelope ─────────────────────────────────────────────────

function neoOk(records, totalRows) {
  return {
    response: {
      status: 0,
      data: records,
      totalRows: totalRows ?? records.length,
    },
  };
}

function neoCount(count) {
  return neoOk([], count);
}

// ── Fixture config records (same as fiscal-config spec) ───────────────────────

const SII_CFG = { configuracinSII: 'e2e-sii-001', navarra: 'N', guipuzcoa: 'N' };
const TBAI_CFG = { tbaiConfigID: 'e2e-tbai-001', etsgSifTerritory: 'ARABA' };
const VF_CFG   = { verifactuConfig: 'e2e-vf-001', tAXType: '01' };

const BP_ID = 'bp-e2e-001';

const VF_ROW_ACCEPTED = {
  id: 'vf1',
  invoiceDate: '2025-04-14',
  invoice: 'SV-2025-1001',
  issuerTaxID: 'B28912345',
  typeOperation: 'F1',
  cSV: 'VFT-8A3F-KL02',
  verifactuSendingStatus: 'accepted',
  businessPartner: null,
  codeError: null,
  errorReason: null,
};

const VF_ROW_REJECTED = {
  id: 'vf2',
  invoiceDate: '2025-04-17',
  invoice: 'SV-2025-1002',
  issuerTaxID: 'B99887766',
  typeOperation: 'F1',
  cSV: null,
  verifactuSendingStatus: 'rejected',
  businessPartner: BP_ID,
  codeError: '3005',
  errorReason: 'NIF del emisor no registrado en el sistema Verifactu',
};

const SII_ROW_ERROR = {
  id: 'sii1',
  _siiTab: 'issued',
  invoiceDate: '2025-04-14',
  documentNo: 'EV-2025-0321',
  businessPartner: BP_ID,
  businessPartnerIdentifier: 'Logística Norte S.A.',
  aeatsiiClaveTipo: 'F1',
  grandTotalAmount: '28.710,00',
  aeatsiiEstado: 'AE',
  aeatsiiErrorCode: '1106',
  aeatsiiErrorMsg: 'Período de liquidación no coincide',
};

const SII_ROW_OK = {
  id: 'sii2',
  _siiTab: 'issued',
  invoiceDate: '2025-04-01',
  documentNo: 'EV-2025-0318',
  businessPartner: 'bp-ok-001',
  businessPartnerIdentifier: 'Acme Distribución S.L.',
  aeatsiiClaveTipo: 'F1',
  grandTotalAmount: '12.100,00',
  aeatsiiEstado: 'CO',
};

const BP_RECORD = {
  id: BP_ID,
  name: 'Logística Norte S.A.',
  taxID: 'A99887766',
  oBTIKTaxIDKey: '',
};

const TAX_ID_KEY_OPTIONS = [
  { id: 'nif', label: 'NIF' },
  { id: 'noi', label: 'NOI' },
  { id: 'pasaporte', label: 'Pasaporte' },
];

// ── Route helpers ─────────────────────────────────────────────────────────────

async function installFiscalMonitorMocks(page, {
  siiCfg   = null,
  tbaiCfg  = null,
  vfCfg    = null,
  siiCount = 5,
  tbaiCount = 3,
  vfCount   = 2,
} = {}) {
  // Config records (profile detection)
  await page.route('**/sws/neo/sii-config/**', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(neoOk(siiCfg ? [siiCfg] : [])),
    });
  });
  await page.route('**/sws/neo/tbai-config/**', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(neoOk(tbaiCfg ? [tbaiCfg] : [])),
    });
  });
  await page.route('**/sws/neo/verifactu-config/**', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(neoOk(vfCfg ? [vfCfg] : [])),
    });
  });

  // SII monitor data
  await page.route('**/sws/neo/sii-monitor/**', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(neoCount(siiCount)),
    });
  });

  // TBAI monitor data
  await page.route('**/sws/neo/tbai-facturas-enviadas/**', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(neoCount(tbaiCount)),
    });
  });

  // Verifactu monitor data
  await page.route('**/sws/neo/monitor-verifactu/**', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(neoCount(vfCount)),
    });
  });
}

async function loginWithOrg(page) {
  await page.addInitScript(() => {
    localStorage.setItem('sf_auth_selected_role', JSON.stringify({ id: 'r1', name: 'Admin', orgList: [] }));
    localStorage.setItem('sf_auth_rolelist', JSON.stringify([{ id: 'r1', name: 'Admin', orgList: [] }]));
    localStorage.setItem('sf_auth_selected_org', JSON.stringify({ id: 'ORG_E2E', name: 'E2E Test Org' }));
  });
  await login(page);
}

async function installVfMocksWithRows(page, rows) {
  await page.route('**/sws/neo/verifactu-config/**', async route => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(neoOk([VF_CFG])),
    });
  });
  await page.route('**/sws/neo/sii-config/**', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(neoOk([])) });
  });
  await page.route('**/sws/neo/tbai-config/**', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(neoOk([])) });
  });
  await page.route('**/sws/neo/monitor-verifactu/**', async route => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(neoOk(rows)),
    });
  });
}

async function installSiiMocksWithRows(page, rows) {
  await page.route('**/sws/neo/sii-config/**', async route => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(neoOk([SII_CFG])),
    });
  });
  await page.route('**/sws/neo/tbai-config/**', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(neoOk([])) });
  });
  await page.route('**/sws/neo/verifactu-config/**', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(neoOk([])) });
  });

  // General sii-monitor catch-all: returns data rows (registered first = lower priority)
  await page.route('**/sws/neo/sii-monitor/**', async route => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(neoOk(rows)),
    });
  });

  // SiiMonitorSection needs a non-null parentId: fetchSiiParentId() queries the
  // sii-monitor/organizations endpoint. Register AFTER the catch-all so it wins (LIFO).
  await page.route(/sws\/neo\/sii-monitor\/organizations/, async route => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(neoOk([{ id: 'sii-parent-e2e-001' }])),
    });
  });
}

async function installContactMocks(page) {
  // contactsApiBase = neoBase(apiBaseUrl) + '/contacts'
  // neoBase strips the last path segment: '/sws/neo' → '/sws'
  // So the actual fetch prefix is /sws/contacts, NOT /sws/neo/contacts.
  await page.route(`**/sws/contacts/businessPartner/${BP_ID}`, async route => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify(neoOk([BP_RECORD])),
      });
    } else {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    }
  });
  await page.route('**/sws/contacts/locationAddress{/**,}**', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(neoOk([])) });
  });
  // Use a regex (not a glob) so this intercepts before the login() catch-all
  // which also matches '/selectors/' paths via url.includes('/selectors/').
  await page.route(/\/contacts\/businessPartner\/selectors\//, async route => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ items: TAX_ID_KEY_OPTIONS }),
    });
  });
}

test.describe('Fiscal Monitor — SII section has no period toggle', () => {
  test('the SII section renders with no Periodo actual/anterior toggle', async ({ page }) => {
    await loginWithOrg(page);
    await installFiscalMonitorMocks(page, { siiCfg: SII_CFG, siiCount: 10 });
    await navigateTo(page, 'fiscal-monitor');

    // SII section renders normally...
    await expect(page.getByTestId('fm-tabs').first()).toBeVisible({ timeout: 8_000 });

    // ...but the previous-period selector (standard segmented control + compact
    // dropdown) is gone for good — see docs/generated-custom-windows/fiscal-monitor.md
    // "Period toggle" and commit ac71bc772 (root cause deferred, not fixed).
    await expect(page.getByTestId('fm-period-toggle')).toHaveCount(0);
    await expect(page.getByText(t('fiscalMonitor.sii.period.previous'))).toHaveCount(0);
  });
});

// ── 8.1 Verifactu table structure ────────────────────────────────────────────
// Note: date column was removed (field not available in VF contract entities).

test.describe('Fiscal Monitor — Verifactu table structure', () => {

  test('empty tab shows the empty-state message — no layout shift', async ({ page }) => {
    await loginWithOrg(page);
    await installVfMocksWithRows(page, []);
    await navigateTo(page, 'fiscal-monitor');

    await expect(page.getByTestId('verifactu-tablecard')).toBeVisible({ timeout: 8_000 });

    await expect(page.getByText(t('fiscalMonitor.empty'))).toBeVisible({ timeout: 6_000 });
  });
});

// ── 8.2 Error pill → Contact Detail popup ────────────────────────────────────

test.describe('Fiscal Monitor — error status pill opens the Contact Detail popup', () => {
  test('clicking an error-status pill on an AE row opens the Contact Detail modal', async ({ page }) => {
    await loginWithOrg(page);
    await installSiiMocksWithRows(page, [SII_ROW_ERROR]);
    await installContactMocks(page);
    await navigateTo(page, 'fiscal-monitor');

    await expect(page.getByText(t('fiscalMonitor.sii.tab.issued'))).toBeVisible({ timeout: 8_000 });

    // Find and click the error status pill for the AE row
    const pill = page.locator('[data-testid="status-pill"]:is([data-status="warn"],[data-status="danger"])').first();
    await expect(pill).toBeVisible({ timeout: 6_000 });
    await pill.click();

    // Contact Detail modal should open
    await expect(page.getByText(t('contactDetail.title'))).toBeVisible({ timeout: 6_000 });
  });
});

// ── 8.3 Tax ID Key custom dropdown ───────────────────────────────────────────

test.describe('Fiscal Monitor — Tax ID Key dropdown in Contact Detail', () => {

  test('dropdown lists the options returned by the selector API', async ({ page }) => {
    await loginWithOrg(page);
    await installSiiMocksWithRows(page, [SII_ROW_ERROR]);
    await installContactMocks(page);
    await navigateTo(page, 'fiscal-monitor');

    await expect(page.getByText(t('fiscalMonitor.sii.tab.issued'))).toBeVisible({ timeout: 8_000 });

    const pill = page.locator('[data-testid="status-pill"]:is([data-status="warn"],[data-status="danger"])').first();
    await pill.click();
    await expect(page.getByText(t('contactDetail.taxIDKey'))).toBeVisible({ timeout: 6_000 });

    const trigger = page.locator('button[aria-haspopup="listbox"]');
    await trigger.click();

    // All three fixture options must be visible in the list
    for (const opt of TAX_ID_KEY_OPTIONS) {
      await expect(page.getByRole('option', { name: opt.label })).toBeVisible({ timeout: 4_000 });
    }
  });
});
