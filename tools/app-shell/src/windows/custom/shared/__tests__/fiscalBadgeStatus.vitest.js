// @covers tools/app-shell/src/windows/custom/shared/fiscalBadgeStatus.js
import { describe, it, expect } from 'vitest';
import { resolveInvoiceFiscalBadges, siiBadgeStatus, tbaiBadgeStatus, verifactuBadgeStatus } from '../fiscalBadgeStatus.js';

const ALL = { showSii: true, showTbai: true, showVerifactu: true };
const CUTOVERS = { earliestSiiCutoverDate: '2026-01-01T00:00:00', earliestVerifactuCutoverDate: '2026-01-01T00:00:00Z' };
// ETP-6598: this module serves SALES rows, so SII gates on the invoice date.
const ELIGIBLE = { invoiceDate: '2026-03-10', created: '2026-03-10T09:00:00Z' };

describe('fiscal badge status (grid + record toolbar)', () => {
  it.each([
    ['sii: eligible, never sent defaults to PE', () => siiBadgeStatus(ELIGIBLE, CUTOVERS.earliestSiiCutoverDate), 'PE'],
    ['sii: persisted state wins', () => siiBadgeStatus({ ...ELIGIBLE, aeatsiiEstado: 'CO' }, CUTOVERS.earliestSiiCutoverDate), 'CO'],
    ['sii: dated before the cutover → not applicable', () => siiBadgeStatus({ invoiceDate: '2025-12-31' }, CUTOVERS.earliestSiiCutoverDate), null],
    ['sii: invoiced before the cutover, accounted after it → not applicable (ETP-6598)', () => siiBadgeStatus({ invoiceDate: '2025-12-31', accountingDate: '2026-01-02' }, CUTOVERS.earliestSiiCutoverDate), null],
    ['sii: invoiced after the cutover, accounted before it → applicable (ETP-6598)', () => siiBadgeStatus({ invoiceDate: '2026-01-02', accountingDate: '2025-12-31' }, CUTOVERS.earliestSiiCutoverDate), 'PE'],
    ['sii: no cutover on file → not applicable', () => siiBadgeStatus(ELIGIBLE, undefined), null],
    ['tbai: missing value defaults to Pendiente', () => tbaiBadgeStatus({}), 'Pendiente'],
    ['tbai: NoAplica → not applicable', () => tbaiBadgeStatus({ eTGOTbaiStatus: 'NoAplica' }), null],
    ['verifactu: eligible, never sent defaults to PE then normalises', () => verifactuBadgeStatus(ELIGIBLE, CUTOVERS.earliestVerifactuCutoverDate), 'vf_pending'],
    ['verifactu: persisted code is normalised', () => verifactuBadgeStatus({ ...ELIGIBLE, etvfacInvoiceStatus: 'AC' }, CUTOVERS.earliestVerifactuCutoverDate), 'accepted'],
    ['verifactu: created before the cutover → not applicable', () => verifactuBadgeStatus({ created: '2025-06-01T00:00:00Z' }, CUTOVERS.earliestVerifactuCutoverDate), null],
  ])('%s', (_name, run, expected) => {
    expect(run()).toBe(expected);
  });

  it('lists only the systems the org profile enables and that apply, in grid order', () => {
    const row = { ...ELIGIBLE, eTGOTbaiStatus: 'NoAplica' };
    expect(resolveInvoiceFiscalBadges(ALL, row, CUTOVERS).map((b) => b.system)).toEqual(['sii', 'verifactu']);
    expect(resolveInvoiceFiscalBadges({ showSii: false, showTbai: true, showVerifactu: false }, ELIGIBLE, CUTOVERS))
      .toEqual([{ system: 'tbai', status: 'Pendiente' }]);
    expect(resolveInvoiceFiscalBadges({ showSii: false, showTbai: false, showVerifactu: false }, ELIGIBLE, CUTOVERS)).toEqual([]);
  });
});
