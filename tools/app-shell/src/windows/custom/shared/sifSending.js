import { getInvoiceFiscalTargets, isSalesSpec, isSifEligibleByDate, isSiiInvoiceEligibleByDate } from './fiscalTargets.js';

/**
 * NEO serialises an AD `boolean` column either as a real JSON `true`/`false` or
 * as the raw AD character flag `'Y'`/`'N'`, depending on the read path. `'N'` is
 * a truthy JS string, so a bare `if (row.someFlag)` reports "sent" for an
 * unsent record — hence this explicit check (the same idiom `SifTab`,
 * `SifDataTabs` and `useSifFieldPatcher` use). Exported so the invoice LIST
 * columns can read `tbaiIssent`/`aeatsiiIssent` with the same semantics the
 * detail path uses (ETP-5087).
 */
export function isSent(value) {
  return value === true || value === 'Y';
}

const SII_ACCEPTED_STATUSES = ['CO', 'AE'];

/**
 * ETP-6284 — the SII records of an invoice, as `com.etendoerp.go` stamps them on the detail
 * header (`aeatsiiRecords`: the latest state of each record, e.g. the forwarder's F1 and one F5
 * per DUA of an import invoice). Empty when the invoice has no identified record (sent before
 * records were identified, never sent, or a list row, which does not carry them).
 *
 * @param {object} invoice the invoice record
 * @returns {Array<{type: string, number: string, estado: string, motivo: string,
 *   accepted: boolean, pending: boolean}>}
 */
export function getSiiRecords(invoice) {
  return Array.isArray(invoice?.aeatsiiRecords) ? invoice.aeatsiiRecords : [];
}

/**
 * ETP-6284 — true when at least one SII record never reached the AEAT: "Enviar a SII" then
 * re-sends those records (and only those) as new registrations (A0), even though the invoice
 * is already sent. The backend decides `pending` (`SIIRecordStatus`), so a record rejected after
 * having been accepted (a failed modification) is not pending.
 *
 * A list row carries no `aeatsiiRecords` (they are read per invoice, in the detail view only):
 * it carries `eTGOSiiPendingRecords`, the stored computed column
 * `C_Invoice.EM_ETGO_Sii_Pending_Records` that applies the same rule in SQL. The records win
 * when both are present.
 */
export function hasPendingSiiRecords(invoice) {
  const records = getSiiRecords(invoice);
  if (records.length > 0) {
    return records.some(record => record?.pending === true);
  }
  return isSent(invoice?.eTGOSiiPendingRecords);
}

/**
 * ETP-6284 — mirror of the Classic rule behind "Modificada error registral" (auxiliary input
 * `AEATSII_AnyRecordAccepted`) and of `AEATSII_REACTIVATE_INV`: true when the latest state of at
 * least one SII record is accepted (CO / AE), even if the header shows the worst one (IN). Without
 * per-record data it reads the header status, as before.
 */
export function isAnySiiRecordAccepted(invoice) {
  const records = getSiiRecords(invoice);
  if (records.length > 0) {
    return records.some(record => SII_ACCEPTED_STATUSES.includes(record?.estado));
  }
  return SII_ACCEPTED_STATUSES.includes(invoice?.aeatsiiEstado ?? '');
}

/**
 * @param {string} specName kebab-case spec (`sales-invoice`, `purchase-invoice`, ...)
 * @param {string|null|undefined} profile active fiscal profile from `useFiscalConfig`
 * @param {object} invoice the invoice record (needs `aeatsiiIssent`, `tbaiIssent`,
 *   `invoiceDate`, `accountingDate`)
 * @param {string|null} [territory] TBAI territory (`tbaiRecord.etsgSifTerritory`, ETP-5087) —
 *   only `BIZKAIA` enables TBAI for purchase documents; see `getInvoiceFiscalTargets`.
 * @param {object|null} [tbaiRecord] `useFiscalConfig().tbaiRecord` — carries `tbaisystemdate`
 *   (the org's TBAI adoption date). TBAI is never pending without it (ETP-5122):
 *   an invoice dated before the org's adoption date must not offer TicketBAI sending.
 *   Territory (ETP-5087) and date (ETP-5122) are independent gates and are ANDed:
 *   TBAI is only pending when the document's territory AND its date both qualify.
 * @param {string|null} [siiCutoverDate] `useFiscalConfig().earliestSiiCutoverDate` — the
 *   org's earliest-ever SII enrollment date (`fechaAcogidaSII`), across all config rows.
 *   ETP-5432 #3: SII used to have NO date gate at all here, so "Enviar a SIF" offered
 *   to send an invoice dated before the org was ever SII-enrolled — live-tested on
 *   invoice 10000075 (accountingDate 22/09/2026, fechaAcogidaSII 24/09/2026). Mirrors
 *   the TBAI gate above: without a cutover date on file, SII is never pending
 *   (fail-safe, same as `isSifEligibleByDate`'s own default).
 * @param {string|null} [tbaiCutoverDate] `useFiscalConfig().earliestTbaiCutoverDate` — the
 *   org's earliest-ever TBAI enrollment date, across all config rows (active or
 *   deactivated). ETP-5432 QA: the TBAI gate used to read `tbaiRecord?.tbaisystemdate`
 *   (the currently ACTIVE row's own date), so a "Change SIF" config swap could hide a
 *   genuinely-eligible invoice — dated after the org's TRUE earliest enrollment but
 *   before the new active row's later date — behind the wrong cutover. Mirrors the SII
 *   fix above: prefer the earliest-ever date, fall back to the active record's own date
 *   only when no earliest date is on file (e.g. tests/callers that don't thread it yet).
 */
export function getPendingSifTargets(specName, profile, invoice, territory = null, tbaiRecord = null, siiCutoverDate = null, tbaiCutoverDate = null) {
  const { showSii, showTbai } = getInvoiceFiscalTargets(specName, profile, territory);
  // ETP-6598: SII scope by date is direction-specific (sales: invoice date,
  // purchases: accounting date) — see getSiiReferenceDate.
  const siiEligibleByDate = showSii && isSiiInvoiceEligibleByDate(invoice, isSalesSpec(specName), siiCutoverDate);
  const tbaiEligibleByDate = showTbai
    && isSifEligibleByDate(invoice?.invoiceDate, tbaiCutoverDate ?? tbaiRecord?.tbaisystemdate);

  // ETP-5272: a registry-error correction (`aeatsiiErrorRegistral = 'Y'`/`true`) needs
  // a fresh SII send even when the invoice was already sent once (`aeatsiiIssent` stays
  // `true` forever — the classic backend never resets it after the correction cycle).
  // Without this OR, the "Send to SIF" button never reappears for a corrected invoice.
  const pendingRegistralCorrection = isSent(invoice?.aeatsiiErrorRegistral);
  // ETP-6284 (CP-43): an invoice sent as several records (import F1 + F5) with a record the AEAT
  // rejected is sent again — only that record, as A0 — without reactivating it.
  const pendingSiiRecords = hasPendingSiiRecords(invoice);

  return {
    sendSii: siiEligibleByDate
      && (!isSent(invoice?.aeatsiiIssent) || pendingRegistralCorrection || pendingSiiRecords),
    sendTbai: tbaiEligibleByDate && !isSent(invoice?.tbaiIssent),
  };
}

// ETP-5027: for a PURCHASE invoice, TBAI eligibility (gated by fiscalTargets.js
// to the Bizkaia territory — see ETP-5087) always means the invoice is being sent
// to Batuz specifically, never to the generic TicketBAI scheme. Sales invoices
// keep the generic "TicketBAI" wording regardless of territory, since TBAI is
// always eligible for them (fiscalTargets.js never gates sales by territory).
export function getSifBodyKey(specName, { sendSii, sendTbai }) {
  const isPurchase = specName === 'purchase-invoice';
  if (sendSii && sendTbai) return isPurchase ? 'sendToSifBodyBothPurchase' : 'sendToSifBodyBoth';
  if (sendTbai) return isPurchase ? 'sendToSifBodyTbaiPurchase' : 'sendToSifBodyTbai';
  return 'sendToSifBodySii';
}

/**
 * ETP-5700 — the caption of every "send to the fiscal system" entry point (detail
 * preview button, form kebab item, grid row kebab item). It used
 * to be the generic `sendToSif` ("Enviar a SIF") whatever the invoice was going to;
 * it now names the system(s) the invoice is actually pending for, with the same
 * sales/purchase split as {@link getSifBodyKey}: a purchase invoice's TBAI target is
 * always Batuz (fiscalTargets.js grants it only under BIZKAIA — ETP-5087), so it
 * reads "Enviar a Batuz" rather than "Enviar a TicketBAI".
 *
 * Only meaningful when at least one target is pending — every caller renders the
 * action only in that case. With nothing pending it falls back to the SII caption,
 * mirroring getSifBodyKey's own default.
 *
 * @param {string} specName kebab-case spec (`sales-invoice`, `purchase-invoice`, ...)
 * @param {{sendSii: boolean, sendTbai: boolean}} pendingTargets from {@link getPendingSifTargets}
 * @returns {string} i18n key
 */
export function getSifButtonLabelKey(specName, { sendSii, sendTbai } = {}) {
  const isPurchase = specName === 'purchase-invoice';
  if (sendSii && sendTbai) return isPurchase ? 'sendToSifLabelBothPurchase' : 'sendToSifLabelBoth';
  if (sendTbai) return isPurchase ? 'sendToSifLabelTbaiPurchase' : 'sendToSifLabelTbai';
  return 'sendToSifLabelSii';
}

/**
 * ETP-6284 — the outcome of an "Enviar a SII" call that answered 2xx. The Classic process counts
 * successes per AEAT response line, so a send whose F1 was rejected and whose F5 was accepted used
 * to read as a plain success. `com.etendoerp.go` (`SiiSendOutcome`) now answers
 * `status: 'warning'` with `siiRecordIssues` (`[{type, number, estado, motivo}]`, rejected `IN`
 * first, then accepted-with-errors `AE`) and a worded `message`. The body is read at the top level
 * or under `response`, the two shapes a NEO action answer takes.
 *
 * @param {object|null|undefined} body the parsed response body
 * @returns {{ok: true, warning?: {rejected: object[], withErrors: object[], message: string}}}
 *   `ok` is always true (the invoice was sent); `warning` is present when the AEAT rejected, or
 *   accepted with errors, at least one record
 */
export function readSiiSendOutcome(body) {
  const payload = body?.response && typeof body.response === 'object' ? body.response : body;
  if (payload?.status !== 'warning') return { ok: true };
  const issues = Array.isArray(payload.siiRecordIssues) ? payload.siiRecordIssues : [];
  return {
    ok: true,
    warning: {
      rejected: issues.filter(issue => issue?.estado === 'IN'),
      withErrors: issues.filter(issue => issue?.estado !== 'IN'),
      message: typeof payload.message === 'string' ? payload.message : '',
    },
  };
}

/** ETP-6284 — one issue as the modal lists it: "F1: <AEAT error>". */
export function formatSiiRecordIssue(issue) {
  const type = issue?.type || '';
  const motivo = issue?.motivo || '';
  if (!type) return motivo;
  return motivo ? `${type}: ${motivo}` : type;
}

/**
 * ETP-5087: the RESULT copy must follow the same purchase/sales split the
 * confirmation copy already applies — a purchase invoice that was just sent to
 * Batuz used to report "Enviado a TicketBAI correctamente.", contradicting the
 * confirmation the user had just accepted. Only the TBAI outcome differs: SII is
 * SII in both directions, so `sendToSifSuccessSii`/`sendToSifErrorSii` stay
 * shared. There is no combined SII+TBAI result key — the modal renders one line
 * per target.
 */
export function getSifTbaiSuccessKey(specName) {
  return specName === 'purchase-invoice' ? 'sendToSifSuccessTbaiPurchase' : 'sendToSifSuccessTbai';
}

export function getSifTbaiErrorKey(specName) {
  return specName === 'purchase-invoice' ? 'sendToSifErrorTbaiPurchase' : 'sendToSifErrorTbai';
}

/**
 * ETP-5700 — the form-view kebab entry (`SifSendMenuItem`, wired through
 * `decisions.json → window.customComponents.moreMenuContent`) cannot host the send
 * modal itself: `DetailMoreActionsMenu` unmounts its content the moment the menu
 * closes, which a click inside the modal does. It hands the request — with the targets
 * it already computed — to `SifSendModalHost`, which each invoice window mounts next to
 * its form for as long as the record is open, through this window event (same mechanism
 * as the existing `${specName}:invoice-updated` event).
 *
 * The host must NOT be a component that is itself conditionally rendered: the first
 * version asked the former topbar `SendToSifButton` (removed in ETP-5700), which
 * rendered nothing on a completed invoice whose form was locked, so the kebab entry
 * did nothing.
 */
export const SIF_OPEN_SEND_EVENT = 'sif:open-send-modal';

/**
 * @param {string} specName kebab-case spec of the window
 * @param {string} recordId invoice id
 * @param {{sendSii: boolean, sendTbai: boolean}} pendingTargets targets to send, from
 *   {@link getPendingSifTargets}
 */
export function requestSifSendModal(specName, recordId, pendingTargets) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SIF_OPEN_SEND_EVENT, { detail: { specName, recordId, pendingTargets } }));
}

/**
 * Whether a {@link SIF_OPEN_SEND_EVENT} is addressed to this record of this window.
 * Ids are compared as strings, like `useInvoiceUpdatedListener`.
 *
 * @param {Event|null|undefined} event
 * @param {string} specName
 * @param {string} recordId
 * @returns {boolean}
 */
export function isSifSendRequestFor(event, specName, recordId) {
  const detail = event?.detail;
  return !!detail && detail.specName === specName && recordId != null
    && String(detail.recordId) === String(recordId);
}
