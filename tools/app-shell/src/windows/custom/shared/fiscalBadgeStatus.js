import { isSiiInvoiceEligibleByDate, isVerifactuEligibleByDate, isTbaiStatusNotApplicable } from './fiscalTargets.js';
import { normalizeVerifactuStatus } from './FiscalStatusBadge.jsx';

/**
 * The status each fiscal system shows for one sales invoice row. Single source of truth for the
 * list grid (`InvoiceHeaderTable`) and the record toolbar badges (`InvoiceFiscalBadges`): both
 * must agree on eligibility, defaults and code normalisation.
 *
 * `null` means "does not apply to this invoice" (the grid draws a dash, the toolbar draws nothing).
 * An eligible invoice that was not sent yet is NOT `null`: it shows the system's own "pending"
 * code (SII / Verifactu `'PE'`, TicketBAI `'Pendiente'`) — ETP-5229 item #17.
 */

/**
 * SII gates a SALES invoice on its invoice date against the earliest SII cutover of the org
 * (ETP-6598 — see `getSiiReferenceDate`; this module only serves sales rows).
 */
export function siiBadgeStatus(row, earliestSiiCutoverDate) {
  return isSiiInvoiceEligibleByDate(row, true, earliestSiiCutoverDate) ? (row?.aeatsiiEstado ?? 'PE') : null;
}

/** TicketBAI: the adoption-date gate already lives in the stored column; `NoAplica` is a dash. */
export function tbaiBadgeStatus(row) {
  return isTbaiStatusNotApplicable(row?.eTGOTbaiStatus) ? null : (row?.eTGOTbaiStatus ?? 'Pendiente');
}

/** Verifactu gates on the record creation timestamp against the earliest Verifactu cutover. */
export function verifactuBadgeStatus(row, earliestVerifactuCutoverDate) {
  return isVerifactuEligibleByDate(row?.created, earliestVerifactuCutoverDate)
    ? normalizeVerifactuStatus(row?.etvfacInvoiceStatus ?? 'PE')
    : null;
}

/**
 * Applicable fiscal badges of an invoice, in the grid's column order (SII, TicketBAI, Verifactu).
 *
 * @param {{showSii:boolean, showTbai:boolean, showVerifactu:boolean}} targets `getInvoiceFiscalTargets(...)`
 * @param {object} row the invoice
 * @param {{earliestSiiCutoverDate?:string, earliestVerifactuCutoverDate?:string}} cutovers
 * @returns {{system:'sii'|'tbai'|'verifactu', status:string}[]}
 */
export function resolveInvoiceFiscalBadges(targets, row, { earliestSiiCutoverDate, earliestVerifactuCutoverDate } = {}) {
  const candidates = [
    targets.showSii && { system: 'sii', status: siiBadgeStatus(row, earliestSiiCutoverDate) },
    targets.showTbai && { system: 'tbai', status: tbaiBadgeStatus(row) },
    targets.showVerifactu && { system: 'verifactu', status: verifactuBadgeStatus(row, earliestVerifactuCutoverDate) },
  ];
  return candidates.filter((badge) => badge && badge.status != null);
}
