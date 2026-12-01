// ETP-6247 (CP-14) — whether a remittance is a COLLECTION (cobro: customers, receipts, «Cobrada») or a
// PAYMENT (pago: suppliers, transfers, «Pagada»), read in ONE place. Every dialog, banner and chip that
// words the flow asks this module instead of guessing, so a payment remittance never reads «Cobrada».
//
// Sources, first one that answers wins:
//   1. the status, once settled: CT / CP are a collection, PT / PP a payment (the backend picks the code);
//   2. the remittance type's `direction` on the type selector (fetchRemittanceTypeDirection), known
//      before the remittance is saved and on every status before it is settled;
//   3. `sepaFileData.collection` / `returnState.collection` (a boolean), when the caller already holds it;
//   4. the readiness `scheme`: CORE is a direct debit (collection), SCT a credit transfer (payment).
// When none answers, the direction is `null` and the wording falls back to the collection one, which
// is what the window said before this ticket.

import { useEffect, useState } from 'react';
import { fetchRemittanceTypeDirection } from './sepaFileDataApi.js';

export const DIRECTION_COLLECTION = 'collection';
export const DIRECTION_PAYMENT = 'payment';

const STATUS_DIRECTION = { CT: DIRECTION_COLLECTION, CP: DIRECTION_COLLECTION, PT: DIRECTION_PAYMENT, PP: DIRECTION_PAYMENT };

/** The direction a settled status implies, or null for a status that says nothing (PE, PR, SB, AN). */
export function directionFromStatus(status) {
  return STATUS_DIRECTION[status] ?? null;
}

function directionFromCollection(collection) {
  if (collection === true) return DIRECTION_COLLECTION;
  if (collection === false) return DIRECTION_PAYMENT;
  return null;
}

function directionFromScheme(scheme) {
  if (scheme === 'CORE' || scheme === 'B2B') return DIRECTION_COLLECTION;
  if (scheme === 'SCT') return DIRECTION_PAYMENT;
  return null;
}

/**
 * The first source that answers (see the module header), or null.
 *
 * @param {{ status?: string, typeDirection?: string|null, collection?: boolean|null, scheme?: string|null }} sources
 * @returns {'collection'|'payment'|null}
 */
export function resolveRemittanceDirection({ status, typeDirection, collection, scheme } = {}) {
  return directionFromStatus(status)
    ?? (typeDirection === DIRECTION_COLLECTION || typeDirection === DIRECTION_PAYMENT ? typeDirection : null)
    ?? directionFromCollection(collection)
    ?? directionFromScheme(scheme);
}

export function isPaymentDirection(direction) {
  return direction === DIRECTION_PAYMENT;
}

/** The settled status of the direction: PT (Pagada) for a payment, CT (Cobrada) otherwise. */
export function settledStatusFor(direction) {
  return isPaymentDirection(direction) ? 'PT' : 'CT';
}

/**
 * The translation key for the direction: the payment variant is the collection key with a `Payment`
 * suffix (`remittanceCollectTitle` -> `remittanceCollectTitlePayment`). Collection and unknown keep the
 * base key.
 */
export function directionalKey(key, direction) {
  return isPaymentDirection(direction) ? `${key}Payment` : key;
}

// One selector request per (account, type) for the whole page: the banner, the status selector and the
// step dialogs all ask the same question about the same remittance.
const typeDirectionCache = new Map();

/** Clears the per-page cache of type directions (tests). */
export function clearRemittanceDirectionCache() {
  typeDirectionCache.clear();
}

function cachedTypeDirection(apiFetch, accountId, typeId) {
  const key = `${accountId}|${typeId}`;
  if (!typeDirectionCache.has(key)) {
    const request = fetchRemittanceTypeDirection(apiFetch, accountId, typeId).then((found) => {
      // A failed or unknown answer is not cached, so a later render can ask again.
      if (found == null) typeDirectionCache.delete(key);
      return found;
    });
    typeDirectionCache.set(key, request);
  }
  return typeDirectionCache.get(key);
}

/**
 * The direction of a remittance record (`remittanceStatus`, `financialAccount`, `remittanceType`), for
 * a component: the status answers at once; otherwise the type's direction is read from the type
 * selector (once per account and type). `known` lets a caller pass a source it already holds
 * (`collection`, `scheme`), used only when the status and the type say nothing.
 *
 * @param {object|null} record - the remittance header
 * @param {Function} apiFetch - `useApiFetch(apiBaseUrl)` of the remittance spec
 * @param {{ collection?: boolean|null, scheme?: string|null }} [known]
 * @returns {'collection'|'payment'|null}
 */
export function useRemittanceDirection(record, apiFetch, known = {}) {
  const status = record?.remittanceStatus;
  const accountId = record?.financialAccount || null;
  const typeId = record?.remittanceType || null;
  const fromStatus = directionFromStatus(status);
  const [typeDirection, setTypeDirection] = useState(null);
  useEffect(() => {
    setTypeDirection(null);
    if (fromStatus || !accountId || !typeId || typeof apiFetch !== 'function') return undefined;
    let cancelled = false;
    cachedTypeDirection(apiFetch, accountId, typeId).then((found) => { if (!cancelled) setTypeDirection(found ?? null); });
    return () => { cancelled = true; };
  }, [apiFetch, accountId, typeId, fromStatus]);
  return resolveRemittanceDirection({ status, typeDirection, collection: known.collection, scheme: known.scheme });
}
