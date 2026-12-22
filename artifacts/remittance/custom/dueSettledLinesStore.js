import { useSyncExternalStore } from 'react';
import { isDueSettledProblem } from './remittanceFileApi.js';

// ETP-6516 — the lines flagged `ETGO_RemittanceFileLineDueSettled` by «Antes de confirmar» (RemittanceFileCard),
// shared with the remittance lines grid, which is another React subtree: the grid's ↺ of a flagged line does the
// same refresh the panel no longer offers as a button (the ↺ is the only way). A tiny module-level store (one remittance open at a
// time): the card writes it from the readiness it already fetched and clears it when it goes away; the route reads
// it through `useDueSettledLines`. The state object is replaced (never mutated) on each change.

const EMPTY = Object.freeze({ remittanceId: null, lines: Object.freeze({}) });
let state = EMPTY;
const listeners = new Set();

function publish(next) {
  state = next;
  listeners.forEach((listener) => listener());
}

/** The free part of the due reported by the problem (`params[2]`, positional), or null when it is not a number. */
export function dueSettledFreeAmount(problem) {
  const raw = Array.isArray(problem?.params) ? problem.params[2] : null;
  if (raw == null || raw === '') return null;
  const amount = Number(raw);
  return Number.isFinite(amount) ? amount : null;
}

/** Replaces the flagged lines of `remittanceId` with those of `problems` (nothing flagged = cleared). */
export function setDueSettledLines(remittanceId, problems) {
  const lines = {};
  (problems ?? []).filter(isDueSettledProblem).forEach((problem) => {
    lines[problem.lineId] = { amount: dueSettledFreeAmount(problem) };
  });
  if (Object.keys(lines).length === 0) {
    clearDueSettledLines(remittanceId);
    return;
  }
  publish({ remittanceId, lines });
}

/** Forgets the flagged lines, only when they belong to `remittanceId` (a newer card must not be wiped by an older one). */
export function clearDueSettledLines(remittanceId) {
  if (state !== EMPTY && state.remittanceId === remittanceId) publish(EMPTY);
}

// ETP-6516 — the in-place refresh after the ↺ (no page reload). The ↺ lives in the grid (route subtree) while the
// two things to re-read live elsewhere: DetailView's record + lines refetch (the `onRefresh` that DetailView hands
// to the window's topbarExtra, RemittanceStatusSelector) and the readiness check (RemittanceFileCard). Each registers
// a callback here, keyed by the remittance, and unregisters on unmount; `refreshRemittanceInPlace` runs both.
let recordRefresh = null;
let readinessRecheck = null;

/** Registers the record + lines refetch of `remittanceId`; returns the unregister function. */
export function registerRecordRefresh(remittanceId, fn) {
  const entry = { remittanceId, fn };
  recordRefresh = entry;
  return () => { if (recordRefresh === entry) recordRefresh = null; };
}

/** Registers the readiness re-check of `remittanceId`; returns the unregister function. */
export function registerReadinessRecheck(remittanceId, fn) {
  const entry = { remittanceId, fn };
  readinessRecheck = entry;
  return () => { if (readinessRecheck === entry) readinessRecheck = null; };
}

/** Re-runs the readiness check of `remittanceId`, when its card is on screen. */
export function recheckReadiness(remittanceId) {
  if (readinessRecheck && readinessRecheck.remittanceId === remittanceId) readinessRecheck.fn();
}

/**
 * Re-reads `remittanceId`'s lines (grid rows, total, line count) and re-runs the readiness check, in place.
 * Also used after adding invoices from the bottom panel.
 * Returns false when no record refresh is registered for it (the caller then applies its own fallback).
 */
export function refreshRemittanceInPlace(remittanceId) {
  if (!recordRefresh || recordRefresh.remittanceId !== remittanceId) return false;
  recordRefresh.fn();
  recheckReadiness(remittanceId);
  return true;
}

export function getDueSettledLines() {
  return state;
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** `{ remittanceId, lines: { [lineId]: { amount: number|null } } }`, re-rendering on change. */
export function useDueSettledLines() {
  return useSyncExternalStore(subscribe, getDueSettledLines, getDueSettledLines);
}

// ETP-6247 — whether «Antes de confirmar» (RemittanceFileCard) reports problems, shared with the header's «Confirmar»
// (draftMode.useConfirmBlock in the route, another React subtree). Written only for a loaded, failed-free check:
// loading / failed / no card = not blocked (the confirm dialog's own readiness check stays the safety net).
let blockedRemittanceId = null;
const blockedListeners = new Set();

/** Publishes whether the readiness of `remittanceId` has problems (false/clear = not blocked). */
export function setConfirmBlockedByReadiness(remittanceId, blocked) {
  const next = blocked ? remittanceId : null;
  if (next === blockedRemittanceId) return;
  if (!blocked && blockedRemittanceId !== remittanceId) return;
  blockedRemittanceId = next;
  blockedListeners.forEach((listener) => listener());
}

function subscribeBlocked(listener) {
  blockedListeners.add(listener);
  return () => blockedListeners.delete(listener);
}

const getBlockedId = () => blockedRemittanceId;

/** True while the readiness of `remittanceId` reports problems, re-rendering on change. */
export function useConfirmBlockedByReadiness(remittanceId) {
  const id = useSyncExternalStore(subscribeBlocked, getBlockedId, getBlockedId);
  return Boolean(remittanceId) && id === remittanceId;
}
