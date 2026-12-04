// @covers tools/app-shell/src/pages/roles/useRolesOverviewData.js
// @covers tools/app-shell/src/menu.json
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/rolesApi.js', () => ({
  fetchRolesOverview: vi.fn(),
}));

import { buildMenuWindowIndex } from '../useRolesOverviewData.js';

/**
 * ETP-5116 — regression guard for the `fiscal-config` menu.json entry's `windowId`.
 *
 * Unlike `useRolesOverviewData.vitest.js` (which mocks `menu.json` with a synthetic
 * fixture to test `buildMenuWindowIndex`'s resolution RULES in isolation), this file
 * does NOT mock `menu.json` — it runs against the REAL file to lock in the actual
 * DATA. The roles-overview matrix's category/name override for a given window (see
 * `resolveMatrixRow` in `useRolesOverviewData.js`) only fires when the backend
 * window's raw `id` is present as a `windowId` on some menu.json item. `fiscal-monitor`
 * already proved this mechanism live (its matrix row shows as "Fiscal Monitor"/Finance
 * instead of the raw "SII Monitor" AD_Window name/category). `fiscal-config` was
 * missing its `windowId` entirely, so its 3 real underlying windows (SII
 * Configuration, Configuración TBAI, Configuración Verifactu) each surfaced as their
 * OWN separate matrix rows under their native "Gestión Financiera"/Finance category
 * instead of collapsing into one "Fiscal Configuration"/Settings row — confirmed via
 * a live screenshot during QA.
 *
 * If `fiscal-config`'s `windowId` is ever removed from menu.json (e.g. during an
 * unrelated menu reshuffle), this test fails loudly instead of silently regressing.
 * `rolesApi.js` is mocked purely to satisfy `useRolesOverviewData.js`'s top-level
 * import chain — this test never calls `fetchRolesOverview`.
 */
describe('ETP-5116 — fiscal-config menu.json windowId (roles matrix override)', () => {
  it('indexes fiscal-monitor by its real windowId, resolving to Taxes/"Fiscal Monitor" (pre-existing, proven mechanism)', () => {
    const index = buildMenuWindowIndex();
    const entry = index.get('FEF76C3E0F104F06A89AAD15A4A4A35C');
    expect(entry, 'fiscal-monitor windowId must still be indexed').toBeTruthy();
    // ETP-6380 — the fiscal windows live in the Impuestos group.
    expect(entry.group).toBe('Taxes');
    expect(entry.label).toBe('Fiscal Monitor');
  });

  it('indexes fiscal-config by its real windowId (SII Configuration), resolving to Taxes/"Fiscal Configuration"', () => {
    const index = buildMenuWindowIndex();
    const entry = index.get('C1D3A2A017AC4B82B9FEE6F4D2A0C55A');
    expect(
      entry,
      'fiscal-config windowId must be indexed — without it, the 3 fiscal-config windows leak into the matrix as separate rows under their native Finance category'
    ).toBeTruthy();
    expect(entry.group).toBe('Taxes');
    expect(entry.label).toBe('Fiscal Configuration');
  });

  // ETP-6365 — window 116 has two alternate entries (Settings «Currency Conversion», capability
  // currencyConversionV2; Finance «Conversion Rates», hideWhenCapability). The matrix keeps one row:
  // the current one, never the legacy alternate listed earlier.
  it('indexes window 116 under the current Settings entry, not its legacy alternate', () => {
    const entry = buildMenuWindowIndex().get('116');
    expect(entry.group).toBe('Settings');
    expect(entry.label).toBe('Currency Conversion');
    expect(entry.alternate).toBeUndefined();
  });

  // ETP-6388 — with the live capabilities known, window 116 follows the sidebar's alternate.
  it('resolves window 116 to Finance/"Conversion Rates" when currencyConversionV2 is false or missing', () => {
    for (const caps of [{ currencyConversionV2: false }, {}]) {
      const entry = buildMenuWindowIndex(caps).get('116');
      expect(entry.group).toBe('Finance');
      expect(entry.label).toBe('Conversion Rates');
    }
  });

  it('resolves window 116 to Settings/"Currency Conversion" when currencyConversionV2 is true', () => {
    const entry = buildMenuWindowIndex({ currencyConversionV2: true }).get('116');
    expect(entry.group).toBe('Settings');
    expect(entry.label).toBe('Currency Conversion');
  });

  it('keeps the static result for null capabilities and for no argument', () => {
    expect(buildMenuWindowIndex(null).get('116')).toEqual(buildMenuWindowIndex().get('116'));
    expect(buildMenuWindowIndex().get('116').group).toBe('Settings');
  });

  it('does not drop non-alternate capability-gated items when capabilities are passed', () => {
    const index = buildMenuWindowIndex({ currencyConversionV2: false, sepaRemittances: false });
    expect(index.get('FF8080812E71F7C7012E71FD0499001B')?.label).toBe('Remittance');
    expect(index.get('81AC659E93504927B459E0CAE80CE923')?.label).toBe('Invoice Inbox');
  });

  it('indexes invoice-inbox by its real windowId, resolving to Purchases/"Invoice Inbox" (not the backend-category fallback)', () => {
    const index = buildMenuWindowIndex();
    const entry = index.get('81AC659E93504927B459E0CAE80CE923');
    expect(entry, 'invoice-inbox windowId must be indexed').toBeTruthy();
    expect(entry.group).toBe('Purchases');
    expect(entry.label).toBe('Invoice Inbox');
  });

  // ETP-6247 (CP-27) — Remittance is gated by `accessWindowId` and declares no `windowId`; its
  // matrix row must still resolve to its sidebar group instead of the raw AD category.
  it('indexes remittance by its accessWindowId, resolving to Treasury/"Remittance"', () => {
    const entry = buildMenuWindowIndex().get('FF8080812E71F7C7012E71FD0499001B');
    expect(entry, 'remittance accessWindowId must be indexed').toBeTruthy();
    expect(entry.group).toBe('Treasury');
    expect(entry.label).toBe('Remittance');
    expect(entry.hidden).toBe(false);
  });

  it('does not index the report-viewer anchors or a sidebar-hidden accessWindowId item', () => {
    const index = buildMenuWindowIndex();
    // Shared "Informes" anchors of the report-viewer entries (`path` items).
    expect(index.has('D647D118F5014D00AF47A636B2CD0DD3')).toBe(false);
    expect(index.has('6346B88619F948F9A42224BDB0B239FA')).toBe(false);
    // smart-scan is hidden: indexing it would drop its window from the matrix.
    expect(index.has('33705E0F52874D91B0BB2FF8BB648B8E')).toBe(false);
  });
});
