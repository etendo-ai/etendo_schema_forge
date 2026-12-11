import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CopyIcon } from '@phosphor-icons/react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ConfirmDialog } from '@/components/OAuth2ClientDialog';
import { useUI, useLocaleSwitch } from '@/i18n';
import { useHasCapability, useAuth } from '@/auth/AuthContext.jsx';
import { SEPA_REMITTANCES_CAPABILITY } from '@/lib/capabilityVisibility.js';
import SepaCreditorIdSection from './SepaCreditorIdSection.jsx';
import { useAccountCreditorId } from './useAccountCreditorId.js';
import { useAccountMutations } from '@/hooks/useAccountMutations.js';
import { useBankConnectionActions, launchSaltEdgePopup } from '@/hooks/useBankConnectionActions';
import { useFinancialAccountAccounting } from '@/hooks/useFinancialAccountAccounting.js';
import { getApiBase } from '@/hooks/useNeoResource.js';
import { Field, ChipSelect } from '@/components/forms/fields';
import { CreatableSearchSelect } from '@/components/contract-ui/CreatableSearchSelect';
import { AccountSelect } from '@/components/contract-ui/AccountSelect.jsx';
import { useGLItemLookup } from '@/hooks/useMovementLookups.js';
import { ACCOUNT_TYPE } from '@/components/financial-accounts/tokens';
import { canConnectToSaltEdge } from '@/components/financial-accounts/saltEdgeEligibility.js';
import { normalizeIban } from '@/lib/validateIban.js';
import {
  stripTrailingPeriods,
  translateBackendError,
  isDuplicateConflict,
  hasMappedMessageKey,
  extractBackendMessageKeys,
  extractBackendMessageParams,
} from '@/lib/backendErrors.js';
import { validateIbanForCountry, countryLacksIbanConfig } from '@/lib/countryIban.js';
import { formatCalendarDate } from '@/lib/dateOnly.js';
import BankConnectionDeleteConfirmModal from './BankConnectionDeleteConfirmModal';
import { importSettingsIncomplete } from './BankImportSettingsFields.jsx';
import { importFromBeyondFetchInterval } from './bankImportSettingsShared.js';
import { BankConnectionSection } from './EditAccountBankConnection.jsx';
import { EditFooter } from './EditAccountFooter.jsx';
import { EditAccountChip } from './EditAccountChip.jsx';
import { ToleranceStepper } from './ToleranceStepper.jsx';
import { usePsd2ImportSettingsFlag } from '@/hooks/usePsd2ImportSettingsFlag.js';
import { useBankSync } from './BankSyncContext.jsx';

const EDIT_TAB_GENERAL = 'general';
const EDIT_TAB_ACCOUNTING = 'accounting';

// ETP-4872 — the accounting fields, grouped the way the "Contabilidad" tab renders them.
// Banco renders all 3 groups (7 fields); Caja/Tarjeta render only paymentIn/paymentOut (4 fields)
// — the "General" group is OMITTED for those types, not merely hidden (see
// AccountingConfigurationSection). No field is required (Global Constraints, ETP-4872 plan).
//
// ETP-5207 — `clearedPaymentAccount` (Payment IN) / `clearedPaymentAccountOUT` (Payment OUT) are
// deliberately ABSENT from paymentIn/paymentOut below, not merely hidden behind a flag: the
// functional default for both is always empty (core's FIN_FINANCIAL_ACCOUNT_TRG seeds them with
// the ledger asset account on creation, and FinancialAccountAccountingDefaultsSupport explicitly
// clears them right after — see the backend). A non-null cleared account is what makes a
// reconciliation post, so surfacing an editable field here would let a user re-introduce the very
// bug ETP-5207 fixes. The two DAL properties themselves are NOT removed from the entity/handler —
// only this window's UI stops exposing them. `saveAccountingConfiguration` (useFinancialAccountAccounting.js)
// still sends both as an explicit `null` on every save, which reinforces the empty state as a
// side effect of this omission rather than needing separate logic.
const ACCOUNTING_FIELD_GROUPS = {
  general: [
    { key: 'fINBankrevaluationgainAcct', id: 'edit-account-bank-revaluation-gain-acct', labelKey: 'financeAccountsAccountingBankRevaluationGain' },
    { key: 'fINBankrevaluationlossAcct', id: 'edit-account-bank-revaluation-loss-acct', labelKey: 'financeAccountsAccountingBankRevaluationLoss' },
    { key: 'fINBankfeeAcct', id: 'edit-account-bank-fee-acct', labelKey: 'financeAccountsAccountingBankFee' },
  ],
  paymentIn: [
    { key: 'inTransitPaymentAccountIN', id: 'edit-account-in-transit-payment-in-acct', labelKey: 'financeAccountsAccountingInTransitIn' },
    { key: 'depositAccount', id: 'edit-account-deposit-acct', labelKey: 'financeAccountsAccountingDeposit' },
  ],
  paymentOut: [
    { key: 'fINOutIntransitAcct', id: 'edit-account-in-transit-payment-out-acct', labelKey: 'financeAccountsAccountingInTransitOut' },
    { key: 'withdrawalAccount', id: 'edit-account-withdrawal-acct', labelKey: 'financeAccountsAccountingWithdrawal' },
  ],
};

const ACCOUNTING_FIELDS = [
  ...ACCOUNTING_FIELD_GROUPS.general,
  ...ACCOUNTING_FIELD_GROUPS.paymentIn,
  ...ACCOUNTING_FIELD_GROUPS.paymentOut,
].map((fieldMeta) => fieldMeta.key);

// The "General" group (bank revaluation/fee accounts) only applies to Banco — mirrors the group
// selection AccountingConfigurationSection renders (see its own `groups` derivation below).
const ACCOUNTING_FIELDS_ALL_TYPES = [
  ...ACCOUNTING_FIELD_GROUPS.paymentIn,
  ...ACCOUNTING_FIELD_GROUPS.paymentOut,
].map((fieldMeta) => fieldMeta.key);

// ETP-5207 — literal lookup, not a template-interpolated class name, so Tailwind's static scanner
// can see every class. Keyed by field count because "General" (3 fields) and paymentIn/paymentOut
// (2 fields each, since the "Cleared payment account" field was removed from both) no longer share
// one fixed column count.
const ACCOUNTING_GROUP_GRID_COLS = { 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3' };

/**
 * Accounting field keys that actually belong to `accountType`'s rendered layout (ETP-4872 BUG-1).
 * `accounting.values` is always keyed on all fields this window renders, regardless of type — the
 * field state map
 * itself is never reset when Type changes mid-edit, since a value picked while a since-hidden
 * group was still visible must not be silently thrown away if the user flips Type back before
 * Save. This helper is consulted only at save time (`persistAccountEdits`), so a value that
 * belongs to a group no longer applicable to the type actually being saved is nulled out in the
 * payload rather than carried over onto a row it doesn't apply to.
 */
function accountingFieldsForType(accountType) {
  return accountType === ACCOUNT_TYPE.BANK ? ACCOUNTING_FIELDS : ACCOUNTING_FIELDS_ALL_TYPES;
}

// ETP-6516 — one segment of the General | Contabilidad switch. `border-0` and the explicit colours win
// over the underline classes `TabsTrigger` ships with (class merge), the active one gets the raised card.
const SEGMENT_TAB_CLASS = 'flex-1 justify-center rounded-lg border-0 px-3 py-1.5 text-[hsl(var(--foreground))] [&[aria-selected=true]]:bg-card [&[aria-selected=true]]:shadow-sm [&[aria-selected=false]]:text-[hsl(var(--muted-foreground))]';
const FIELD_INPUT = 'bg-card shadow-[0_1px_2px_hsl(var(--foreground) / 0.05)]';

// ETP-4896 — Country field. `CreatableSearchSelect` over the live `C_Country_ID` selector (239
// countries need server search). Type and Currency use the same shared selector over static
// options (ETP-5728), exactly like the New Account wizard, so all three share the look and the
// clear (X). Type/Currency are mandatory on an account, so clearing one blocks Save (see
// `saveBlocked`) instead of persisting an empty value.
const EDIT_TYPE_FIELD = { key: 'edit-account-type', id: 'edit-account-type' };
const EDIT_CURRENCY_FIELD = { key: 'edit-account-currency', id: 'edit-account-currency' };
const EDIT_COUNTRY_FIELD = { key: 'edit-account-country', id: 'edit-account-country' };
const COUNTRY_SELECTOR_URL = `${getApiBase()}/sws/neo/financial-account/account/selectors/C_Country_ID`;

/**
 * Maps a validateIbanForCountry() error code to its i18n key — same base mapping as
 * AccountFormStep, plus `missingCountry` (EditAccountModal-only: Country isn't mandatory here the
 * way it is on the New Account form, so clearing it while a real IBAN remains is its own error,
 * not a code `validateIbanForCountry` itself produces).
 */
const IBAN_ERROR_KEYS = {
  invalid: 'financeAccountsNewIbanInvalid',
  countryMismatch: 'financeAccountsNewIbanCountryMismatch',
  lengthMismatch: 'financeAccountsNewIbanLengthMismatch',
  missingCountry: 'financeAccountsNewCountryRequiredForIban',
  noIbanConfig: 'financeAccountsNewIbanCountryNoConfig',
};

/**
 * Picks which IBAN error to surface. A plain function rather than a nested ternary (Sonar S3358,
 * the same reason ETP-4871 extracted the previous one in this file). The two country-derived codes
 * win over `validateIbanForCountry`'s own: they describe what the user just DID (cleared the
 * country, or picked one that cannot hold an IBAN), which is more actionable than the generic
 * checksum/format complaint that a mismatched pair also produces.
 */
function resolveIbanErrorCode(countryRequiredForIban, countryNoIbanConfig, checkCode) {
  if (countryRequiredForIban) return 'missingCountry';
  if (countryNoIbanConfig) return 'noIbanConfig';
  return checkCode;
}

// ---------------------------------------------------------------------------
// Pure helpers (kept top-level so the component/hooks stay simple)
// ---------------------------------------------------------------------------

/**
 * The tab the modal opens on: General, for every account type.
 *
 * Cash accounts used to land on Accounting, on the reasoning that it was the more relevant tab for
 * them. Two things undid that. ETP-4795 gave General real content for cash — the GL Item Difference
 * selector backing the cash-close residual — so Accounting was no longer the only tab with anything
 * to show. And landing on Accounting means the first thing the user sees is the required, empty
 * "Cuenta bancaria" field with Save disabled, which reads as an error the modal is reporting rather
 * than as the relevant place to start.
 *
 * Kept as a function, rather than inlining the constant, because both the initial state and the
 * reset-on-open effect have to agree on it — and the test asserts exactly that.
 */
export function initialEditTab() {
  return EDIT_TAB_GENERAL;
}

function formatTypeLabel(type, ui) {
  const labels = {
    [ACCOUNT_TYPE.BANK]: ui('financeAccountsNewTypeBank'),
    [ACCOUNT_TYPE.CASH]: ui('financeAccountsNewTypeCash'),
    [ACCOUNT_TYPE.CARD]: ui('financeAccountsNewTypeCard'),
  };
  return labels[type] || type;
}

/**
 * `true` when the modal's destructive footer action should offer a real delete instead of
 * archiving (ETP-4871): the account is not archived AND the row confirmed it has zero dependent
 * records anywhere (`deletable`, injected server-side — every FK into `FIN_Financial_Account` is
 * RESTRICT). Mirrors {@link isUnarchiveMode}'s style (a small pure predicate over the account
 * record) but lives here rather than in `ArchiveAccountDialog.jsx`: this is what picks WHICH
 * dialog the footer opens, one level above the direction `isUnarchiveMode` picks inside the
 * archive dialog itself.
 *
 * Deliberately independent of `isUnarchiveMode`: an archived account never enters delete mode
 * (it must be unarchived first), but a deletable, still-active account is offered Eliminar
 * instead of Archivar — Archivar/Desarchivar and Eliminar are separate actions, not two directions
 * of the same one, so the account can still be archived if the user prefers it over deleting.
 */
export function isDeleteMode(account) {
  return account?.active !== false && account?.deletable === true;
}

/**
 * ETP-5089. Whether the live status reports a connection that is still linked but has stopped
 * refreshing: Salt Edge says active, yet its last failed fetch is newer than its last success, so
 * the data is frozen. Only meaningful while connected — a deactivated account has its own state.
 */
function isStaleConnection(status) {
  return status?.connected === true && status?.stale === true;
}

/**
 * Localized re-auth banner text, or '' when there is nothing to show.
 *
 * A stale connection takes precedence over the consent countdown: it is a failure that already
 * happened and has already stopped the sync, whereas the countdown is a future one. Both share the
 * banner's "Re-autorizar" action, which runs the same reconnect flow either way.
 */
function buildReauthMessage(status, locale, ui) {
  if (isStaleConnection(status)) {
    // The bank's text usually carries its own closing period and the copy supplies another.
    const reason = stripTrailingPeriods(status.staleMessage);
    return reason
      ? ui('financeAccountsBankConnectionStaleBanner', { reason })
      : ui('financeAccountsBankConnectionStaleBannerNoReason');
  }
  if (status?.connected !== true || !status?.consentExpiresAt) {
    return '';
  }
  const date = formatCalendarDate(status.consentExpiresAt, locale);
  const days = status.daysUntilExpires;
  if (typeof days === 'number' && days <= 0) {
    return ui('financeAccountsBankConnectionReauthExpired', { date });
  }
  return ui('financeAccountsBankConnectionReauthBanner', { days, date });
}

/**
 * ETP-5181 QA CP-2. How urgent the re-auth banner should look.
 *
 * A PSD2 consent lasts 90 days and this banner is on screen for every single one of them, so the
 * amber treatment it used to carry unconditionally was permanent — which is exactly what makes a
 * warning stop being read, and what left the genuinely time-critical fetch-interval notice next to
 * it competing with a wall of yellow. Below the threshold it is INFORMATION ("your consent renews
 * on this date"); only inside the last week is it something the user has to act on.
 *
 * Follows the precedent set for the credit-limit notice in `contract-ui/BlockingBpBanner.jsx`
 * (info/blue rather than warning/amber, confirmed with product there): same reasoning, same tokens.
 *
 * An expired consent (`daysUntilExpires <= 0`, the `…ReauthExpired` copy) is covered by the same
 * comparison and stays amber — sync is already broken at that point.
 *
 * A non-numeric `daysUntilExpires` means the bridge did not publish a countdown; the banner still
 * renders (`buildReauthMessage` falls through to the countdown copy) but there is nothing to call
 * urgent, so it stays informational rather than guessing.
 */
const REAUTH_WARNING_DAYS = 7;

function buildReauthTone(status) {
  // A stale connection is already failing, so it is always something to act on (ETP-5089).
  if (isStaleConnection(status)) return 'warning';
  const days = status?.daysUntilExpires;
  if (typeof days !== 'number') return 'info';
  return days <= REAUTH_WARNING_DAYS ? 'warning' : 'info';
}

async function copyIbanToClipboard(account, ui) {
  try {
    await navigator.clipboard.writeText((account.iban || '').replace(/\s+/g, ''));
    toast.success(ui('financeAccountsBankConnectionIbanCopied'));
  } catch { /* ignore */ }
}

/**
 * The PUT body of the changed header fields and tolerances — only what is dirty, so an untouched form
 * sends nothing.
 */
function buildAccountUpdates(fields, reconciliation, glItemDifference) {
  const updates = {};
  if (fields.nameDirty) updates.name = fields.name.trim();
  if (fields.typeDirty) updates.type = fields.type;
  if (fields.ibanDirty) updates.iban = normalizeIban(fields.iban);
  if (fields.currencyDirty) updates.currencyId = fields.currencyId;
  // Country (ETP-4896) — always editable, so this can fire on its own even when nothing else on
  // the form changed; the `Object.keys(updates).length > 0` gate below already turns that into a
  // real PUT.
  if (fields.countryDirty) updates.countryId = fields.countryId;
  // Same normalization the New Account form applies (AccountFormStep), so a BIC saved from either
  // surface is stored identically. Sent only when dirty: an untouched field means no `swiftCode`
  // key in the PUT body, which the backend leaves at its stored value.
  if (fields.swiftDirty) updates.swiftCode = fields.swiftCode.trim().toUpperCase();
  // The `*Value` fields, never the raw strings the inputs hold — see useReconciliationSettings.
  if (reconciliation?.dateDirty) updates.dateTolerance = reconciliation.dateToleranceValue;
  if (reconciliation?.amountDirty) updates.amountTolerance = reconciliation.amountToleranceValue;
  // '' clears the limit back to "unset"; the mutation maps it to null.
  if (reconciliation?.writeoffDirty) updates.writeoffLimit = reconciliation.writeoffLimit;
  if (glItemDifference?.dirty) updates.glItemDifferenceId = glItemDifference.value?.id || '';
  return updates;
}

/**
 * Persists the changed account fields (name/iban/currency/tolerances), bank import settings and
 * the Accounting tab's accounting configuration (ETP-4530) in one go.
 */
async function persistAccountEdits({
  account, fields, settings, reconciliation, glItemDifference, accounting, creditorId, updateAccount,
  saveImportSettings, saveAccountingConfiguration,
}) {
  const updates = buildAccountUpdates(fields, reconciliation, glItemDifference);
  if (Object.keys(updates).length > 0) {
    // The version this form was opened on. Added alongside the changed fields, never instead of
    // the emptiness gate above, so an untouched form still issues no PUT at all.
    await updateAccount(account.id, { ...updates, updated: account.updated });
  }
  if (settings.dirty) {
    await saveImportSettings({ financialAccountId: account.id, ...settings.form });
  }
  if (accounting?.dirty) {
    // ETP-4872 BUG-1: build the payload against the type actually being saved — the pending
    // Type selection if it changed this edit, else the account's persisted type — not blindly
    // off `accounting.values`. A field whose group no longer applies to that type (e.g. a
    // Banco-only "General" field after switching to Cash pre-Save) is explicitly nulled here so
    // a stale, now-invisible value is never persisted against the new type's row.
    const applicableFields = accountingFieldsForType(fields.type || account.type);
    const payload = {};
    ACCOUNTING_FIELDS.forEach((field) => {
      payload[field] = applicableFields.includes(field)
        ? (accounting.values[field]?.value || null)
        : null;
    });
    await saveAccountingConfiguration(account.id, payload);
  }
  // ETP-6247: the SEPA creditor identifier is saved last, only when it changed and is not empty (the
  // backend cannot delete a saved one; an emptied value blocks the save instead, see useAccountCreditorId).
  if (creditorId?.dirty) {
    await creditorId.save();
  }
}

/**
 * Runs a "Sincronizar ahora", persisting the pending edits first (ETP-5104).
 *
 * Saving before syncing is not a convenience — it is the fix for two symptoms of the same bug. The
 * bridge reads the import date range from the DB, so an unsaved range was silently ignored and the
 * import ran with the previously stored dates; and `refresh()` below rewrites both `form` and
 * `initial` from the server, so whatever the user had typed was then overwritten in place ("los
 * campos se restablecen"). Persisting first makes the sync use the values on screen AND makes the
 * refresh a no-op for them.
 *
 * `beforeSync` is a REF, not a plain callback: it is filled in by the modal body, which is where
 * the other form hooks (fields / reconciliation / accounting) are declared — long after this hook
 * runs. It throws to abort; an error carrying `handled` was already reported with the save path's
 * own wording, so it is not toasted a second time.
 *
 * ETP-6154: the sync itself goes through the window's shared BankSyncContext, which owns the
 * in-flight guard (no second request while one runs, from here or any other entry point), the
 * polling of a sync still running server side, and the one result toast (bankSyncNotify.js). This
 * function only says what to reload once the sync is over — `refresh()` and `onSaved`, exactly as
 * before, however long that takes.
 */
async function runSync({ account, startSync, refresh, onSaved, beforeSync }) {
  // No modal-wide `busy` here (ETP-6154, product decision): while the sync runs only "Sincronizar
  // ahora" is disabled — it reads the shared `syncing` state — and the rest of the modal stays
  // usable. The save-before-sync step still locks the form on its own, through `saving`.
  await startSync(account.id, {
    beforeSync: () => beforeSync?.current?.(),
    onDone: async () => {
      await refresh();
      onSaved?.();
    },
  });
}

async function runReconnect({ account, reconnect, finishReconnect, refresh, onSaved, ui, setBusy }) {
  setBusy(true);
  try {
    const connectionId = await launchSaltEdgePopup(() => reconnect(account.id));
    // The popup resolves to null when the user closed it without finishing the bank's flow —
    // nothing was re-authorized, so leave the connection as it was.
    if (!connectionId) return;
    // Salt Edge redirects to an app route that only relays the id back here, so the SPA has to
    // ask the bridge to reactivate the connection. Skipping this leaves it inactive and the
    // account stuck showing as deactivated no matter how often the user reconnects.
    await finishReconnect(account.id, connectionId);
    await refresh();
    onSaved?.();
    toast.success(ui('financeAccountsBankConnectionReauthDone'));
  } catch (err) {
    toast.error(err.message === 'BANK_CONNECTION_TIMEOUT' ? ui('financeAccountsBankConnectionTimeout') : err.message);
  } finally {
    setBusy(false);
  }
}

/**
 * Performs a disconnect in one of the two modes offered by the footer split button.
 *
 * Confirmation is handled by the dialogs at the EditAccountModal render level, so this just runs
 * the call (no native window.confirm).
 *
 * Both modes close the modal: the account it was opened with is now stale (its `bankConnected` /
 * `bankReconnectable` flags no longer match reality), and the surrounding list re-reads them via
 * `onSaved`. Reopening then shows the correct state — including the "Reconectar" action after a
 * soft disconnect. Only the success message differs, and it reports what the bridge says actually
 * happened rather than what was requested, because a connection shared with other accounts is
 * always unlinked even when a soft disconnect was asked for.
 */
async function runDisconnect({
  account, disconnect, onSaved, onClose, ui, setBusy, permanentDeletion = false,
}) {
  setBusy(true);
  try {
    const res = await disconnect(account.id, { permanentDeletion });
    const wasPermanent = res?.permanent ?? permanentDeletion;
    toast.success(ui(wasPermanent
      ? 'financeAccountsBankConnectionDeleteDone'
      : 'financeAccountsBankConnectionDisconnectDone'));
    onSaved?.();
    onClose?.();
  } catch (err) {
    toast.error(err.message || ui(permanentDeletion
      ? 'financeAccountsBankConnectionDeleteError'
      : 'financeAccountsBankConnectionDisconnectError'));
  } finally {
    setBusy(false);
  }
}

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

/**
 * Editable account fields.
 *
 * - Name is always editable.
 * - Currency is editable only while the account BOTH has no bank link AND has no registered
 *   transactions yet (ETP-4530) — a stricter, distinct condition from the IBAN/connection one:
 *   an offline account can accumulate movements (manual statements, transfers) without ever
 *   connecting to the bank, and the currency must lock the moment real history exists so past
 *   balances/journal entries stay consistent.
 *
 * "Has a bank link" is deliberately broader than "is connected": a soft-disconnected account
 * (ETP-4764) is still bound to one specific Salt Edge account and can be revived with Reconectar,
 * so its type/currency must stay locked. Letting the currency change while deactivated would
 * silently desync the account from the bank account it re-binds to — the link filters the bank's
 * accounts by currency. These only unlock once the connection is deleted for good.
 *
 * - **Country** (ETP-4896) is always editable, in every state, unlike Type/Currency above: it is
 *   descriptive metadata, not something that rewrites past balances or that a Salt Edge link pins
 *   the way Currency does. Changing it does re-run the IBAN↔country pair check (see
 *   `validateIbanForCountry`), same as the New Account form.
 * - **IBAN** (ETP-4896 follow-up) is likewise always editable for non-cash accounts, including a
 *   live-connected one — this REVERSES the pre-ETP-4896 stance ("owned by the bank once linked").
 *   Locking it made an inconsistent (IBAN, country) pair on an already-linked account
 *   unfixable from this modal: Country could be changed freely but the IBAN it must pair with
 *   could not, so a legacy mismatch (or the demo/seed data kind) permanently blocked Save with no
 *   way out short of un-linking the bank first. A hand-edited IBAN here is metadata on this
 *   record, same as Country — it does not reach into Salt Edge and rewrite what the live
 *   connection itself considers the account's IBAN, so it cannot desync the sync feed the way
 *   changing Currency could.
 */
/**
 * IBAN verdicts of the edit form: whether the IBAN changed, whether the (IBAN, country) pair is
 * invalid and which error to show. Pure, so the three country-related rules below are unit-testable.
 */
function computeIbanState({
  isBankType, ibanEditable, iban, countryId, snapshot, countryIbanRules, selectedCountryMeta,
}) {
  const ibanCheck = isBankType
    ? validateIbanForCountry(iban, selectedCountryMeta)
    : { ok: true, code: null };
  // Distinct from `ibanCheck`: `validateIbanForCountry(iban, null)` deliberately treats "no
  // country yet" as nothing-to-cross-check (the New Account form's in-progress-typing case). Here
  // it must additionally require `countryId !== snapshot.countryId` (an ACTIVE clear during this
  // edit, not merely "this legacy account never had one") — mirroring the backend's own
  // `isExplicitClear` guard and its trigger-mirroring no-op rule: an account whose country was
  // already blank when the modal opened, left untouched, sends no `country` key in the PUT body
  // at all, so the backend never re-validates it either (same COALESCE-based no-op the trigger
  // uses). Without the dirty check, every legacy account with a stored IBAN and no country (a
  // common pre-ETP-4896 state) would show this error — and block Save — on open, for an edit that
  // has nothing to do with either field.
  // ETP-5473: editing the IBAN counts too (`ibanDirty`). The PUT then carries `iBAN`, so the
  // backend re-validates the pair against the stored country — and it no longer derives a missing
  // one from the IBAN prefix, so a legacy country-less bank account whose IBAN is edited while
  // Country stays empty would otherwise pass here and come back as a 400. A rename-only edit of
  // such an account (IBAN untouched) still saves.
  const ibanDirty = ibanEditable && normalizeIban(iban) !== normalizeIban(snapshot.iban);
  const countryRequiredForIban = isBankType && iban.trim() !== ''
    && countryId === '' && (countryId !== snapshot.countryId || ibanDirty);
  // The country IS set, but to one that cannot carry an IBAN (the ~198 without IBAN metadata) —
  // which the DB trigger rejects. Carries the SAME `countryId !== snapshot.countryId` dirty guard
  // as countryRequiredForIban above, and for the same reason: a legacy account already stored with
  // an IBAN and such a country, left untouched, sends no `country` key at all, so the backend
  // never re-validates the pair either. Without the guard, opening such an account to rename it
  // would show this error and block Save (ETP-4896 QA follow-up).
  const countryNoIbanConfig = isBankType && iban.trim() !== ''
    && countryId !== snapshot.countryId
    && countryLacksIbanConfig(countryId, countryIbanRules);
  const ibanInvalid = isBankType && iban.trim() !== ''
    && (!ibanCheck.ok || countryRequiredForIban || countryNoIbanConfig);
  const ibanErrorCode = resolveIbanErrorCode(
    countryRequiredForIban, countryNoIbanConfig, ibanCheck.code,
  );
  return { ibanDirty, ibanInvalid, ibanErrorCode };
}

/** The six editable header values of an account record, '' for any that is missing. */
function accountFormValues(account) {
  return {
    name: account.name ?? '',
    type: account.type ?? '',
    iban: account.iban ?? '',
    currencyId: account.currencyId ?? '',
    countryId: account.countryId ?? '',
    swiftCode: account.swiftCode ?? '',
  };
}

function useAccountFields(open, account, hasBankLink, hasTransactions) {
  const { fetchDefaults } = useAccountMutations();
  const [name, setName] = useState('');
  const [type, setType] = useState('');
  const [iban, setIban] = useState('');
  const [currencyId, setCurrencyId] = useState('');
  const [countryId, setCountryId] = useState('');
  // The picker's display label, sourced from `account.countryName` (both the W and R specs emit
  // it, ETP-4896) — NOT derived from `countryIbanRules` below, which only covers the ~45
  // countries with IBAN metadata and would render blank for the ~198 majority that lack it.
  const [countryLabel, setCountryLabel] = useState('');
  // ETP-4896 QA follow-up: BIC/SWIFT was only ever on the New Account form, so the field could
  // not be maintained from here at all. Optional and format-unvalidated, matching Classic (which
  // has no SWIFT format validation — only the FIN_FINACC_SHOWSWIFT_CHK presence constraint).
  const [swiftCode, setSwiftCode] = useState('');
  const [ibanTouched, setIbanTouched] = useState(false);
  const [currencies, setCurrencies] = useState([]);
  // ETP-4896: the ≤45-country IBAN-metadata catalog, same source/shape as AccountFormStep's —
  // used ONLY to cross-check the typed IBAN against the selected country, never as the picker's
  // option list (that comes from the live C_Country_ID selector in AccountFieldsGrid).
  const [countryIbanRules, setCountryIbanRules] = useState([]);
  const [snapshot, setSnapshot] = useState({
    name: '', type: '', iban: '', currencyId: '', countryId: '', swiftCode: '',
  });

  useEffect(() => {
    if (!open || !account) return;
    const initial = accountFormValues(account);
    setName(initial.name);
    setType(initial.type);
    setIban(initial.iban);
    setCurrencyId(initial.currencyId);
    setCountryId(initial.countryId);
    setCountryLabel(account.countryName ?? '');
    setSwiftCode(initial.swiftCode);
    setSnapshot(initial);
    setIbanTouched(false);
  }, [open, account]);

  // Type and Currency lock the moment real movement history exists (or the account is
  // bank-connected, where both are owned by the bank link) — a stricter condition than the
  // IBAN/connection one. Changing either on an account with movements would break past
  // balances/journal entries, so they become read-only info instead of inputs (ETP-4581).
  const typeEditable = !hasBankLink && !hasTransactions;
  const currencyEditable = !hasBankLink && !hasTransactions;
  // Country never locks (see the hook's own doc comment above) — kept as an explicit `true`
  // constant, not a computed condition, so the intent reads the same as its siblings above.
  const countryEditable = true;

  // ETP-4896: no longer gated on `currencyEditable` — the Country field needs this same catalog
  // for its IBAN cross-check regardless of whether Currency itself is locked, and Country is
  // always editable. Same single call as before, just one fewer condition, not an extra request.
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    fetchDefaults()
      .then((data) => {
        if (cancelled) return;
        setCurrencies(Array.isArray(data.currencies) ? data.currencies : []);
        setCountryIbanRules(Array.isArray(data.countryIbanRules) ? data.countryIbanRules : []);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [open, fetchDefaults]);

  // Reactive to the pending Type selection (falling back to the persisted value) so that
  // switching to/from Cash immediately reflows the IBAN field and the General tab before saving.
  const currentType = type || account?.type;
  const isCash = currentType === ACCOUNT_TYPE.CASH;
  // ETP-4896 follow-up: no longer gated on `hasBankLink` — see the hook's own doc comment above.
  const ibanEditable = !isCash;
  // Only the ~45 countries with IBAN metadata match here; for the rest `validateIbanForCountry`
  // skips the prefix/length checks and falls back to plain mod-97 (see `@/lib/countryIban.js`).
  const selectedCountryMeta = countryIbanRules.find((c) => c.id === countryId) || null;
  // Bank-type gate, NOT `ibanEditable`: the IBAN↔country pair must be re-checked even when the
  // IBAN box itself is read-only (bank-linked accounts), because Country stays editable there —
  // clearing Country while the account still has a real, stored IBAN is exactly as invalid as
  // typing a mismatched one. Without this, that combination sailed past every frontend check and
  // came back as the backend's raw, untranslated `A bank account with an IBAN must have a
  // country.` 400 (ETP-4896 follow-up).
  const isBankType = currentType === ACCOUNT_TYPE.BANK;
  const { ibanDirty, ibanInvalid, ibanErrorCode } = computeIbanState({
    isBankType, ibanEditable, iban, countryId, snapshot, countryIbanRules, selectedCountryMeta,
  });
  const nameDirty = name.trim() !== snapshot.name.trim();
  const typeDirty = typeEditable && type !== snapshot.type;
  const currencyDirty = currencyEditable && currencyId !== snapshot.currencyId;
  const countryDirty = countryEditable && countryId !== snapshot.countryId;
  // Compared case-insensitively on the normalized value actually persisted (trimmed + upper-cased,
  // same as AccountFormStep), so merely re-typing "bbvaesmm" over a stored "BBVAESMM" is not a
  // change. Bank-type-gated like the IBAN: the field is not even rendered for Cash/Card, and a
  // stale stored value on such an account must not make the form look dirty.
  const swiftDirty = isBankType
    && swiftCode.trim().toUpperCase() !== (snapshot.swiftCode ?? '').trim().toUpperCase();

  return {
    name, setName, type, setType, iban, setIban, currencyId, setCurrencyId,
    countryId, setCountryId, countryLabel, setCountryLabel, countryIbanRules,
    swiftCode, setSwiftCode,
    ibanTouched, setIbanTouched, currencies, isCash, isBankType,
    typeEditable, currencyEditable, countryEditable,
    ibanInvalid, ibanErrorCode, ibanEditable,
    nameDirty, typeDirty, ibanDirty, currencyDirty, countryDirty, swiftDirty,
  };
}

/**
 * True when both import dates are set and "Importar desde" is later than "Importar hasta".
 *
 * Compares the ISO strings exactly as `DateInput` emits them (`yyyy-mm-dd`, see
 * components/forms/fields.jsx) — in that format lexicographic order IS chronological order, so the
 * check is exact and completely timezone-free. Deliberately NOT `parseCalendarDate`: no `Date` is
 * ever constructed here, so the date-only shift this repo guards against (ETP-4850) cannot occur,
 * and pulling in a parser would only add a way to get it wrong.
 *
 * An empty box means "no bound" and never invalidates: a range with only one end is legal, and
 * blocking Save on a half-typed form would be worse than the bug this guards.
 */
function isImportRangeInvalid({ importFromDate, importToDate } = {}) {
  if (!importFromDate || !importToDate) return false;
  return importFromDate > importToDate;
}

/**
 * Bank connection panel state + actions.
 *
 * Covers both live connections and soft-disconnected ones: a deactivated connection still needs
 * its status fetched so the panel can offer "Reconectar" instead of pretending the account never
 * had a bank link (ETP-4764).
 */
function useBankConnection(
  open, account, bankConnected, onSaved, onClose, bankReconnectable, beforeSync,
) {
  const ui = useUI();
  // ETP-6151 — flag `psd2-statement-import-settings` (off: the pre-ETP-6151 import panel).
  const importSettingsEnabled = usePsd2ImportSettingsFlag();
  const { fetchStatus, disconnect, reconnect, finishReconnect } = useBankConnectionActions();
  const bankSync = useBankSync();
  const { startSync } = bankSync;
  const syncing = bankSync.isSyncing(account?.id);
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ importFromDate: '', importToDate: '', statementGrouping: '' });
  const [initial, setInitial] = useState({ importFromDate: '', importToDate: '', statementGrouping: '' });
  const hasBankLink = bankConnected || bankReconnectable;

  const refresh = useCallback(async () => {
    if (!account || !hasBankLink) return;
    setLoading(true);
    try {
      const data = await fetchStatus(account.id);
      setStatus(data);
      const values = {
        importFromDate: data.importFromDate ?? '',
        importToDate: data.importToDate ?? '',
        statementGrouping: data.statementGrouping ?? '',
      };
      setForm(values);
      setInitial(values);
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, [account, hasBankLink, fetchStatus]);

  // The modal stays mounted while closed, so a status left over from a previous open would still
  // be here on the next one. That matters for an account that has since lost its bank link (its
  // connection was deleted): nothing refetches for it, and the stale status would keep reporting
  // the old connection as live. Clear it explicitly instead.
  useEffect(() => {
    if (!open) return;
    if (hasBankLink) {
      refresh();
    } else {
      setStatus(null);
      setLoading(false);
    }
  }, [open, hasBankLink, refresh]);

  // ETP-5104 CP-4: an inverted range never reaches the bridge. Without this the sync fails deep
  // inside the PSD2 module (SaltEdgeConnectionHelper.validateDateRange), whose OBException is
  // caught and re-wrapped into PSD2_ErrorRetrievingRransactionsForTheAccount — an untranslated
  // toast carrying the Salt Edge connection id and raw Java timestamps.
  const handleSync = useCallback(
    () => {
      if (isImportRangeInvalid(form)) {
        toast.error(ui('financeAccountsBankConnectionImportRangeInvalid'));
        return Promise.resolve();
      }
      return runSync({ account, startSync, refresh, onSaved, beforeSync });
    },
    [account, startSync, refresh, onSaved, ui, form, beforeSync],
  );
  const handleReconnect = useCallback(
    () => runReconnect({ account, reconnect, finishReconnect, refresh, onSaved, ui, setBusy }),
    [account, reconnect, finishReconnect, refresh, onSaved, ui],
  );
  const handleDisconnect = useCallback(
    () => runDisconnect({ account, disconnect, onSaved, onClose, ui, setBusy }),
    [account, disconnect, onSaved, onClose, ui],
  );
  const handleDeleteConnection = useCallback(
    () => runDisconnect({
      account, disconnect, onSaved, onClose, ui, setBusy, permanentDeletion: true,
    }),
    [account, disconnect, onSaved, onClose, ui],
  );

  // `connected` is deliberately live-only: while the status is loading or its fetch failed we
  // must not claim the connection is usable just because the account record said so.
  const connected = status?.connected === true;
  // `reconnectable` prefers the live status and falls back to the record — the record goes stale
  // the moment the user reconnects from inside the modal.
  const reconnectable = status ? status.reconnectable === true : bankReconnectable === true;
  // Monotonic on purpose: the modal can only ever GAIN connectivity while open (a disconnect or a
  // delete closes it), so the record is a reliable lower bound. Without the record side, an
  // account whose status fetch failed would look like it never had a bank link at all.
  const liveHasBankLink = bankConnected || bankReconnectable || connected || reconnectable;
  const settingsDirty = bankConnected && (
    form.importFromDate !== initial.importFromDate
    || form.importToDate !== initial.importToDate
    || form.statementGrouping !== initial.statementGrouping
  );

  return {
    status, loading, busy, syncing, form, setForm, refresh, connected, reconnectable,
    // For the in-panel BankSyncBanner: this account only, named.
    syncingAccounts: syncing && account ? [{ id: account.id, name: account.name || null }] : [],
    hasBankLink: liveHasBankLink, settingsDirty, rangeInvalid: isImportRangeInvalid(form),
    // ETP-6151 — "Importar desde" and the grouping are required, but only once the bank section is
    // touched: a connection linked before they were mandatory may still hold a null date, and that
    // must not block saving the account's other fields. Touching the section means saving it, and
    // the bridge then requires both (import-settings).
    requiredMissing: importSettingsEnabled && settingsDirty && importSettingsIncomplete(form),
    // Flag off only: the ON rendering derives the advisory inside BankImportSettingsFields.
    fetchIntervalWarning: importSettingsEnabled
      ? null
      : importFromBeyondFetchInterval(form.importFromDate, status?.maxFetchInterval),
    importSettingsEnabled,
    handleSync, handleReconnect, handleDisconnect, handleDeleteConnection,
  };
}

// ---------------------------------------------------------------------------
// Reconciliation settings hook + section
// ---------------------------------------------------------------------------

/**
 * The two tolerances reach this modal under DIFFERENT key names depending on where it was
 * opened from, so both spellings have to be accepted (ETP-4764 follow-up):
 *   - from the Cuentas LIST, the row comes from the generic W spec, which names them by their
 *     contract/DAL key — `eTGODateTolerance` / `eTGOAmountTolerance`;
 *   - from the account DETAIL, the record comes from the older `financial-accounts-page` R spec
 *     (`FinancialAccountsPageHandler`), which hand-builds its JSON with the flat `dateTolerance`
 *     / `amountTolerance` names.
 * Reading only the flat names made the list-opened modal always fall back to the 3/0 defaults:
 * it never showed the stored values, and — because the dirty check compares against that wrong
 * snapshot — re-entering the stored value looked like "nothing changed" and was never sent,
 * while any other value saved fine but still redisplayed as 3/0 on reopen. Both read as "no se
 * persiste". Contract key first: it is the canonical one, the R spec is the legacy path.
 */
function readTolerances(account) {
  return {
    dateTolerance: Number(account.eTGODateTolerance ?? account.dateTolerance ?? 3),
    amountTolerance: Number(account.eTGOAmountTolerance ?? account.amountTolerance ?? 0),
  };
}

/**
 * The numeric value a raw tolerance input stands for. An empty box means "no tolerance" (0) —
 * the same value the field would otherwise have to spell out — and a half-typed `-`/`.` is not a
 * number yet, so both settle on 0 rather than propagating NaN into the payload.
 */
function toleranceValue(raw) {
  if (String(raw).trim() === '') return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

/** Highest amount tolerance that means anything: 100 % of the line is the whole line. */
const MAX_AMOUNT_TOLERANCE_PCT = 100;

/**
 * Constrains the amount tolerance to 0…100 — the last line of defence for the saved value.
 *
 * The input carries `min={0} max={100}`, but on `<input type="number">` those only bound the spinner
 * arrows and native form validation, and this modal saves through its own handler. Out-of-range
 * input is REJECTED visibly by {@link isAmountToleranceInvalid} rather than clamped behind the
 * user's back; this clamp stays as a belt-and-braces guard on the payload itself (the column is
 * `numeric(10,2)`, so a wild value would otherwise overflow it) and mirrors the server-side bound in
 * `FinancialAccountHandler.validateAmountTolerance`.
 */
function clampTolerancePct(value) {
  return Math.min(MAX_AMOUNT_TOLERANCE_PCT, Math.max(0, value));
}

/**
 * True when what the user typed is a real value outside 0…100. An empty box is not invalid — it
 * means "no tolerance" and settles on 0 — so clearing the field never blocks saving.
 */
function isAmountToleranceInvalid(raw) {
  const text = String(raw).trim();
  if (text === '') return false;
  const n = Number(text);
  return !Number.isFinite(n) || n < 0 || n > MAX_AMOUNT_TOLERANCE_PCT;
}

/**
 * Both tolerances are held as the RAW STRING the user typed, not as a number, so the box can be
 * emptied while editing. Storing `Number(e.target.value)` instead made the field impossible to
 * clear: `Number('')` is 0, so deleting the last character immediately re-rendered a "0" the
 * caret then sat behind, forcing every entry to read "0123" (ETP-4764 follow-up). Numbers are
 * recovered through `toleranceValue` at exactly two points — the dirty check and the save payload
 * — so an empty box still persists as 0 without ever forcing that 0 into the UI mid-edit.
 */
function useReconciliationSettings(open, account) {
  const [dateTolerance, setDateTolerance] = useState('3');
  const [amountTolerance, setAmountTolerance] = useState('0');
  // ETP-4797. Kept as a STRING so the box can be emptied: '' means "no limit", which is a real,
  // distinct value from a configured 0 (which would forbid every write-off). Coercing to a number
  // here would collapse the two.
  const [writeoffLimit, setWriteoffLimit] = useState('');
  const [snapshot, setSnapshot] = useState({ dateTolerance: 3, amountTolerance: 0, writeoffLimit: '' });

  useEffect(() => {
    if (!open || !account) return;
    const { dateTolerance: dt, amountTolerance: at } = readTolerances(account);
    const wl = account.writeoffLimit == null ? '' : String(account.writeoffLimit);
    setDateTolerance(String(dt));
    setAmountTolerance(String(at));
    setWriteoffLimit(wl);
    setSnapshot({ dateTolerance: dt, amountTolerance: at, writeoffLimit: wl });
  }, [open, account]);

  const dateToleranceValue = toleranceValue(dateTolerance);
  // Clamped here, at the single point where the raw string becomes the number that is both
  // dirty-checked and sent in the payload — so an out-of-range value can never be persisted, however
  // it was typed or pasted.
  const amountToleranceValue = clampTolerancePct(toleranceValue(amountTolerance));
  // Out-of-range input is surfaced, not silently rewritten: an earlier version clamped the text on
  // blur, which meant typing 500 and pressing Save stored 100 with no explanation and the value
  // "changed by itself" on reopening. The field now keeps what was typed, shows the error under it
  // and blocks Save via canSave's amountToleranceInvalid check.
  const amountToleranceInvalid = isAmountToleranceInvalid(amountTolerance);
  // Compared numerically, so re-typing the stored value in a different shape ("03", "3.0")
  // correctly reads as unchanged rather than triggering a pointless write.
  const dateDirty = dateToleranceValue !== snapshot.dateTolerance;
  const amountDirty = amountToleranceValue !== snapshot.amountTolerance;
  const writeoffDirty = String(writeoffLimit) !== String(snapshot.writeoffLimit);
  const dirty = dateDirty || amountDirty || writeoffDirty;
  return {
    dateTolerance, setDateTolerance, amountTolerance, setAmountTolerance,
    dateToleranceValue, amountToleranceValue, dateDirty, amountDirty,
    amountToleranceInvalid,
    writeoffLimit, setWriteoffLimit, writeoffDirty, dirty,
  };
}

// ETP-4797 — Classic gates the Write-off Limit field behind the AD_Field display logic
// `@WriteOffLimitPreference@='Y'`, and that preference does not exist in this instance, so Classic
// hides it here too; this hand-written modal does not go through the generic EntityForm, so it was
// rendering the field unconditionally. Hidden until functional confirms whether it should be exposed
// at all. Everything BEHIND it stays in place — the core column, the contract field, the state and
// save wiring below, and the server-side limit check in ReconciliationWriteoffSupport — so restoring
// it is just flipping this to true. With it hidden the value can never change, so `writeoffDirty`
// stays false and no write is ever attempted.
const SHOW_WRITEOFF_LIMIT_FIELD = false;

function ReconciliationSettingsSection({ ui, recon }) {
  return (
    <div data-testid="reconciliation-settings-section">
      <p className="text-sm font-medium text-[hsl(var(--foreground))] mb-3">
        {ui('financeAccountsReconciliationSection')}
      </p>
      {/* ETP-6516 — Figma: two small steppers (input − +) side by side, the unit in muted text after
          the label. Same min/max/step, same raw-string state and same validation as before. */}
      <div className="flex items-start gap-4">
        <ToleranceStepper
          label={ui('financeAccountsReconciliationDateTolerance')}
          value={recon.dateTolerance}
          onChange={recon.setDateTolerance}
          min={0}
          step={1}
          testId="recon-date-tolerance-input"
          decreaseLabel={ui('financeAccountsToleranceDecrease')}
          increaseLabel={ui('financeAccountsToleranceIncrease')}
          data-testid="ToleranceStepper__date" />
        <ToleranceStepper
          label={ui('financeAccountsReconciliationAmountTolerance')}
          value={recon.amountTolerance}
          onChange={recon.setAmountTolerance}
          min={0}
          max={MAX_AMOUNT_TOLERANCE_PCT}
          step={0.1}
          testId="recon-amount-tolerance-input"
          decreaseLabel={ui('financeAccountsToleranceDecrease')}
          increaseLabel={ui('financeAccountsToleranceIncrease')}
          error={recon.amountToleranceInvalid ? (
            <p className="text-xs text-destructive" data-testid="recon-amount-tolerance-error">
              {ui('financeAccountsReconciliationAmountToleranceInvalid')}
            </p>
          ) : null}
          data-testid="ToleranceStepper__amount" />
        {SHOW_WRITEOFF_LIMIT_FIELD && (
          <Field
            label={ui('writeoffAccountLimitLabel')}
            data-testid="Field__writeoff-limit">
            <Input
              type="number"
              min={0}
              step={0.01}
              value={recon.writeoffLimit}
              onChange={(e) => recon.setWriteoffLimit(e.target.value)}
              className={FIELD_INPUT}
              data-testid="recon-writeoff-limit-input"
            />
            <p className="text-xs text-[hsl(var(--text-disabled))]">
              {ui('writeoffAccountLimitHint')}
            </p>
          </Field>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// GL Item Difference hook + section (ETP-4795) — the accounting concept the
// cash-close / reconciliation-difference flows post the residual against.
// Unlike the tolerance fields above, this applies to every account type
// (bank, card AND cash), so it renders unconditionally on the General tab.
// ---------------------------------------------------------------------------

function useGlItemDifference(open, account) {
  const [value, setValue] = useState(null);
  const [snapshot, setSnapshot] = useState(null);

  useEffect(() => {
    if (!open || !account) return;
    const initial = account.glItemDifferenceId
      ? { id: account.glItemDifferenceId, name: account.glItemDifferenceName || '' }
      : null;
    setValue(initial);
    setSnapshot(initial);
  }, [open, account]);

  const dirty = (value?.id || '') !== (snapshot?.id || '');
  return { value, setValue, dirty };
}

/**
 * @param first when this is the tab's FIRST section, which drops the top margin.
 *
 * `mt-6` separates a section from the one above it (same as ReconciliationSettingsSection). For a
 * cash account the two sections that normally precede this one are skipped, so that margin would
 * sit directly under the tab row and stack with its own `pt-4` — 40px of dead space, against 16px
 * on the Accounting tab, which has no leading margin because its section is likewise the only one.
 */
function GlItemDifferenceSection({ ui, glItemDifference, first = false }) {
  return (
    <div
      className={`${first ? '' : 'mt-6 '}pb-2`}
      data-testid="gl-item-difference-section">
      <p className="text-sm font-medium text-[hsl(var(--foreground))] mb-3">
        {ui('financeAccountsGlItemDifferenceSection')}
      </p>
      {/* ETP-6516 — Figma: the select takes the left half of the row only (same width as the Name
          column); any further difference account would flow into the same two-column grid. */}
      <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2" data-testid="gl-item-difference-grid">
      <Field
        label={ui('financeAccountsGlItemDifferenceLabel')}
        data-testid="Field__gid73027d">
        <ChipSelect
          value={glItemDifference.value}
          onChange={glItemDifference.setValue}
          useLookup={useGLItemLookup}
          placeholder={ui('financeAccountsGlItemDifferencePlaceholder')}
          testId="gl-item-difference"
          data-testid="ChipSelect__73027d" />
      </Field>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Accounting configuration hook + section (ETP-4530 — Accounting tab)
// ---------------------------------------------------------------------------

/** Builds an empty { [field]: { value: '', label: '' } } map for every accounting field this window renders. */
function emptyAccountingValues() {
  return ACCOUNTING_FIELDS.reduce((acc, field) => {
    acc[field] = { value: '', label: '' };
    return acc;
  }, {});
}

/**
 * Loads and saves the account's accounting configuration (ETP-4872 — account-type-dependent
 * fields, replacing the old 2-field `fINAssetAcct`/`fINTransitoryAcct` set) used when generating
 * transaction journal entries. Backed by the `accountingConfiguration` entity, fully owned by
 * `FinancialAccountAccountingHandler`: GET resolves the account's ledger and finds-or-defaults
 * the row; save finds-or-creates it. The GET response also carries `catalogs.accounts` (active
 * accounting combinations for that ledger), used to populate every search select client-side
 * with no extra round-trip. No field is required (ETP-4872 plan, Global Constraints).
 *
 * ETP-5207 — the response's `clearedPaymentAccount`/`clearedPaymentAccountOUT` are read from the
 * server but intentionally NOT included in `ACCOUNTING_FIELDS`, so they never enter `values`: this
 * window no longer lets a user view or edit them (see `ACCOUNTING_FIELD_GROUPS`). The DAL
 * properties and the handler both keep them — only this UI stops surfacing them.
 */
function useAccountingConfiguration(open, account) {
  const { fetchAccountingConfiguration } = useFinancialAccountAccounting();
  const [values, setValues] = useState(emptyAccountingValues);
  const [catalog, setCatalog] = useState([]);
  const [ledgerConfigured, setLedgerConfigured] = useState(true);
  const [loading, setLoading] = useState(false);
  const [snapshot, setSnapshot] = useState(emptyAccountingValues);

  const accountId = account?.id;

  useEffect(() => {
    if (!open || !accountId) return undefined;
    let cancelled = false;
    // Reset to a clean slate before fetching — otherwise a failed or slow fetch for a
    // NEW account (opened right after a previously-loaded one) would leave the previous
    // account's values/catalog/snapshot in memory, making dirty derive from the wrong account.
    setValues(emptyAccountingValues());
    setCatalog([]);
    setSnapshot(emptyAccountingValues());
    setLedgerConfigured(true);
    setLoading(true);
    fetchAccountingConfiguration(accountId)
      .then((row) => {
        if (cancelled) return;
        const next = ACCOUNTING_FIELDS.reduce((acc, field) => {
          acc[field] = {
            value: row?.[field] || '',
            label: row?.[`${field}$_identifier`] || '',
          };
          return acc;
        }, {});
        setValues(next);
        setCatalog(Array.isArray(row?.catalogs?.accounts) ? row.catalogs.accounts : []);
        setLedgerConfigured(row?.ledgerConfigured !== false);
        setSnapshot(next);
      })
      .catch(() => {
        if (!cancelled) setLedgerConfigured(false);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
    // Keyed on accountId (not the `account` object reference) so a re-render that
    // produces a new `account` object for the SAME id doesn't trigger an unnecessary refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, accountId, fetchAccountingConfiguration]);

  const setFieldValue = useCallback((field, id, label) => {
    setValues((prev) => ({ ...prev, [field]: { value: id || '', label: label || '' } }));
  }, []);

  const dirty = ACCOUNTING_FIELDS.some((field) => values[field]?.value !== snapshot[field]?.value);

  return {
    values, setFieldValue, catalog, ledgerConfigured, loading, dirty,
  };
}

// ETP-4872 — no field is required anymore, so Save is never blocked by this tab: the old
// `assetAcctMissing` requiredness and the cross-tab `edit-account-accounting-error-summary`
// banner it drove are gone (see the caller in EditAccountModal below). The
// `financeAccountsAccountingBankAssetRequiredSummary` i18n key is left in the locale files —
// deliberately unused — pending QA confirmation the "no field required" behavior is final.
function AccountingConfigurationSection({ ui, accounting, accountType }) {
  // The catalog's `name` is already the full "<code> - <name>" label; drop `code` so AccountSelect
  // shows it as-is instead of prefixing the code a second time.
  const catalogOptions = useMemo(
    () => accounting.catalog.map((o) => ({ id: o.id, name: o.name })),
    [accounting.catalog],
  );
  if (accounting.loading) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="accounting-configuration-loading">
        {ui('financeAccountsAccountingLoading')}
      </p>
    );
  }

  if (!accounting.ledgerConfigured) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="accounting-configuration-unconfigured">
        {ui('financeAccountsAccountingNoLedger')}
      </p>
    );
  }

  // Banco gets all 3 groups (7 fields); Caja/Tarjeta omit the "General" group entirely (not just
  // hide it) — it has no bank connection, so bank revaluation/fee accounts don't apply.
  const groups = accountType === ACCOUNT_TYPE.BANK
    ? [
        { titleKey: 'financeAccountsEditTabGeneral', fields: ACCOUNTING_FIELD_GROUPS.general },
        { titleKey: 'financeAccountsAccountingSectionPaymentIn', fields: ACCOUNTING_FIELD_GROUPS.paymentIn },
        { titleKey: 'financeAccountsAccountingSectionPaymentOut', fields: ACCOUNTING_FIELD_GROUPS.paymentOut },
      ]
    : [
        { titleKey: 'financeAccountsAccountingSectionPaymentIn', fields: ACCOUNTING_FIELD_GROUPS.paymentIn },
        { titleKey: 'financeAccountsAccountingSectionPaymentOut', fields: ACCOUNTING_FIELD_GROUPS.paymentOut },
      ];

  return (
    <div className="flex flex-col gap-6" data-testid="accounting-configuration-section">
      {groups.map((group) => (
        <div key={group.titleKey} className="flex flex-col gap-3">
          {/* ETP-6516 — same element and classes as the General tab's section titles. It was an `<h4>`, which
              a global heading rule renders in regular weight whatever the utility says. */}
          <p className="text-sm font-medium text-[hsl(var(--foreground))]" data-testid="accounting-group-title">{ui(group.titleKey)}</p>
          {/* ETP-4872 — each group's column count matches its own field count (see
              ACCOUNTING_FIELD_GROUPS), so the row fills exactly instead of leaving an orphaned gap
              under a fixed sm:grid-cols-3. "General" still has 3 fields; paymentIn/paymentOut
              dropped to 2 when ETP-5207 removed their "Cleared payment account" field. Literal
              lookup, not a template-interpolated class name, so Tailwind's static scanner can see
              every possible class. Same fixed-column convention BankConnectionPanel already uses
              above for its own 3-item row. */}
          <div className={`grid grid-cols-1 gap-4 ${ACCOUNTING_GROUP_GRID_COLS[group.fields.length]}`}>
            {group.fields.map((fieldMeta) => (
              <Field
                key={fieldMeta.key}
                label={ui(fieldMeta.labelKey)}
                data-testid={`Field__accounting-${fieldMeta.key}`}>
                {/* ETP-5681 — the shared account search popup (AccountSelect → SearchPopup), the
                    same picker every other account field uses. */}
                <AccountSelect
                  value={accounting.values[fieldMeta.key]?.value || null}
                  displayValue={accounting.values[fieldMeta.key]?.label || ''}
                  onChange={(id, label) => accounting.setFieldValue(fieldMeta.key, id, label)}
                  options={catalogOptions}
                  popupTitle={ui(fieldMeta.labelKey)}
                  data-testid={fieldMeta.key} />
              </Field>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------

/** Maps a failed save onto the inline error or the toast the user should see (see the notes inside). */
function reportEditSaveError(err, ui, setError) {
  // 409 stopped meaning one single thing when ETP-5073 added optimistic locking: a concurrent
  // edit answers 409 too, with `error: "stale_record"`. Branching on the status alone told a user
  // whose only problem was a stale record that the account NAME was taken — a message about a
  // field they had not touched, and no hint that reloading is the way out. The code is the
  // discriminator; the status is not.
  if (err.code === 'stale_record' || err.body?.error === 'stale_record') {
    setError(ui('financeAccountsEditStaleRecord'));
  } else if (err.creditorIdMessage) {
    // ETP-6247: the creditor identifier was refused; its message is already translated (it can name
    // the check digits the server expects), so the generic backend-error mapping must not touch it.
    toast.error(err.creditorIdMessage);
  } else if (isDuplicateConflict(err.status, err.code) && !hasMappedMessageKey(extractBackendMessageKeys(err.body))) {
    // ETP-6148: a code-less 409 that names a translated message (ETGO_RemittanceProvisioningConflict)
    // is not a duplicate name; it falls through to the translated toast below.
    // ETP-5782: only `duplicate_key` (or a legacy code-less 409) means "name taken"; any other
    // 409 (record in use, retryable conflict) falls through to the server's own message.
    setError(ui('financeAccountsNewNameExists'));
  } else {
    // The shared mechanism (`@/lib/backendErrors.js`), not a local table: it already covers
    // this window's whole 400 family — including the String.format-interpolated country/IBAN
    // messages that an exact-match table structurally cannot reach (ETP-4896 QA follow-up).
    // useAccountFields' own pre-check is meant to catch these BEFORE the request fires; this
    // stays the safety net for what slips past (a stale/empty countryIbanRules, a race with
    // another tab, an API/MCP-shaped body).
    toast.error(translateBackendError(err.message, ui, {
      code: err.code,
      messageKeys: extractBackendMessageKeys(err.body),
      messageParams: extractBackendMessageParams(err.body),
    }) || ui('financeAccountsEditError'));
  }
}

/** The three account-record flags the connection hook is seeded from. */
function readAccountFlags(account) {
  return {
    bankConnected: account?.bankConnected === true,
    // Soft-disconnected: not connected, but the bank link survives so it can be revived through the
    // reconnect flow.
    bankReconnectable: account?.bankReconnectable === true,
    hasTransactions: account?.hasTransactions === true,
  };
}

/** True when anything the modal holds differs from what was loaded. */
function isFormDirty({ fields, creditorId, bankConnection, isCash, recon, glItemDifference, accounting }) {
  return fields.nameDirty || fields.typeDirty || fields.ibanDirty || fields.currencyDirty
    || fields.countryDirty || fields.swiftDirty || creditorId.dirty
    || bankConnection.settingsDirty || (!isCash && recon.dirty) || glItemDifference.dirty
    || accounting.dirty;
}

/**
 * What makes the form unsavable, independently of whether anything changed. Split out of `canSave`
 * because "Sincronizar ahora" needs the same verdict without the `dirty`/`saving` terms: it must
 * refuse to sync a form it cannot persist rather than sync stale dates.
 */
function isFormBlocked({ fields, recon, bankConnection, creditorId }) {
  return fields.name.trim() === '' || fields.ibanInvalid
    || (fields.typeEditable && fields.type === '')
    || (fields.currencyEditable && fields.currencyId === '')
    || recon.amountToleranceInvalid || bankConnection.rangeInvalid
    || bankConnection.requiredMissing || creditorId.blocked;
}

/**
 * The General / Contabilidad tab state. Resets to the default tab whenever the modal (re)opens for an
 * account (see initialEditTab) and — as its own effect, so it reacts purely to the Accounting tab
 * becoming unreachable (ETP-4530) — falls back to General when the showAccountingFields capability
 * has since resolved/changed to false (e.g. the role was switched mid-session). It must NOT re-run
 * the open/account-id reset, which would force non-cash accounts back to General any time the flag
 * changes while the user is legitimately on that tab.
 */
function useEditTab(open, accountId, canSeeAccounting) {
  const [editTab, setEditTab] = useState(() => initialEditTab());
  useEffect(() => {
    if (open) setEditTab(initialEditTab());
  }, [open, accountId]);
  useEffect(() => {
    if (editTab === EDIT_TAB_ACCOUNTING && !canSeeAccounting) {
      setEditTab(EDIT_TAB_GENERAL);
    }
  }, [editTab, canSeeAccounting]);
  return { editTab, setEditTab };
}

/**
 * Open flags of the two bank-connection confirmations. The modal stays mounted while closed, so a
 * confirmation left open when it was dismissed would still be showing the next time it opens: both
 * are cleared on close.
 */
function useConfirmFlags(open) {
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [deleteConnectionOpen, setDeleteConnectionOpen] = useState(false);
  useEffect(() => {
    if (!open) {
      setDisconnectOpen(false);
      setDeleteConnectionOpen(false);
    }
  }, [open]);
  return { disconnectOpen, setDisconnectOpen, deleteConnectionOpen, setDeleteConnectionOpen };
}

/**
 * Save handlers of the modal. `persistAll` persists everything the modal holds and nothing else — no
 * toast, no close — and is shared by «Guardar» (`handleSave`) and by the save-before-sync step
 * (`beforeSync`, ETP-5104), which must not close the modal. `beforeSync` reports anything it hits
 * HERE, with the save-path wording, and re-throws carrying `handled` so runSync aborts the sync
 * without toasting the same failure a second time in its own (raw `err.message`) wording.
 */
function useEditAccountSave({
  ui, account, fields, isCash, recon, glItemDifference, accounting, creditorId, bankConnection,
  dirty, saveBlocked, onSaved, onClose, updateAccount, saveImportSettings, saveAccountingConfiguration,
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const persistAll = async () => {
    setSaving(true);
    setError(null);
    try {
      await persistAccountEdits({
        account,
        fields,
        settings: { dirty: bankConnection.settingsDirty, form: bankConnection.form },
        reconciliation: isCash ? null : recon,
        glItemDifference,
        accounting,
        creditorId,
        updateAccount,
        saveImportSettings,
        saveAccountingConfiguration,
      });
    } finally {
      setSaving(false);
    }
  };

  const reportSaveError = (err) => reportEditSaveError(err, ui, setError);

  const handleSave = async () => {
    try {
      await persistAll();
      toast.success(ui('financeAccountsEditSuccess'));
      onSaved?.();
      onClose?.();
    } catch (err) {
      reportSaveError(err);
    }
  };

  const beforeSync = async () => {
    if (!dirty) return;
    if (saveBlocked) {
      toast.error(ui('financeAccountsEditError'));
      throw Object.assign(new Error('EDIT_ACCOUNT_FORM_INVALID'), { handled: true });
    }
    try {
      await persistAll();
    } catch (err) {
      reportSaveError(err);
      throw Object.assign(err, { handled: true });
    }
  };

  return { saving, error, handleSave, beforeSync };
}

/**
 * The General | Contabilidad switch and both panels (ETP-4530 / ETP-6516). Pure layout: every value
 * and handler comes from the modal.
 */
function EditAccountTabs({
  ui, account, editTab, onTabChange, canSeeAccounting, isCash, fields, bankConnection, busy,
  reauthMessage, reauthTone, onConnect, recon, creditorId, glItemDifference, accounting,
}) {
  return (
    <Tabs value={editTab} onValueChange={onTabChange} className="mt-1" data-testid="EditAccountTabs__73027d">
      {/* ETP-6516 — Figma: a full-width segmented pill switch (gray track, active segment raised on
          white), no icons. Still the shared Tabs primitives, so role/aria-selected and the
          testids are unchanged; only the classes override the underline look. */}
      <TabsList className="w-full items-center gap-1 rounded-xl bg-[hsl(var(--muted))] p-1" data-testid="EditAccountTabsList__73027d">
        {/* ETP-4795: the General tab always renders now — a cash account has no bank
            connection and no amount/date tolerances (see below), but it DOES have the GL
            Item Difference concept used to close the difference of a cash-close. */}
        <TabsTrigger value={EDIT_TAB_GENERAL} className={SEGMENT_TAB_CLASS} data-testid="edit-account-tab-general">
          {ui('financeAccountsEditTabGeneral')}
        </TabsTrigger>
        {/* ETP-4530 — the Accounting tab trigger itself must not render at all for a role
            without the showAccountingFields capability (not just disabled/hidden via CSS). */}
        {canSeeAccounting ? (
          <TabsTrigger value={EDIT_TAB_ACCOUNTING} className={SEGMENT_TAB_CLASS} data-testid="edit-account-tab-accounting">
            {ui('financeAccountsEditTabAccounting')}
          </TabsTrigger>
        ) : null}
      </TabsList>

      <TabsContent value={EDIT_TAB_GENERAL} className="pt-5" data-testid="edit-account-tabpanel-general">
        {!isCash ? (
          <>
            <BankConnectionSection
              ui={ui}
              bankConnection={bankConnection}
              busy={busy}
              reauthMessage={reauthMessage}
              reauthTone={reauthTone}
              onConnect={onConnect}
              onReconnect={bankConnection.handleReconnect}
              connectEligible={canConnectToSaltEdge(account)}
              data-testid="BankConnectionSection__73027d" />

          </>
        ) : null}

        {/* ETP-6516 — Figma: «Configuración de conciliación» on the left half, «Remesas» on the
            right half of one row. When Remesas is hidden, conciliación takes the row alone. */}
        {!isCash || creditorId.visible ? (
          <div
            className={`mt-6 grid grid-cols-1 gap-x-6 gap-y-4 border-b border-[hsl(var(--border-subtle))] pb-4 ${creditorId.visible ? 'sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]' : ''}`}
            data-testid="reconciliation-remittances-row">
            {!isCash ? (
              <ReconciliationSettingsSection
                ui={ui}
                recon={recon}
                data-testid="ReconciliationSettingsSection__73027d" />
            ) : null}
            <SepaCreditorIdSection ui={ui} creditorId={creditorId} disabled={busy} data-testid="SepaCreditorIdSection__73027d" />
          </div>
        ) : null}

        <GlItemDifferenceSection
          ui={ui}
          glItemDifference={glItemDifference}
          first={isCash}
          data-testid="GlItemDifferenceSection__73027d" />
      </TabsContent>

      {/* ETP-4530 — panel is gated the same as its trigger, so it's never mounted for a
          role without the showAccountingFields capability. */}
      {canSeeAccounting ? (
        <TabsContent value={EDIT_TAB_ACCOUNTING} className="pt-5" data-testid="edit-account-tabpanel-accounting">
          <AccountingConfigurationSection
            ui={ui}
            accounting={accounting}
            accountType={fields.type || account?.type}
            data-testid="AccountingConfigurationSection__73027d" />
        </TabsContent>
      ) : null}
    </Tabs>
  );
}

/**
 * Unified "Edit account" modal (ETP-4097 / T3, tabs added in ETP-4530). A single entry point that
 * replaced the former separate "Edit account" and "Edit bank connection" modals, since both
 * surfaced the same account data. Same width and footer (Archive / Cancel / Save changes) in
 * every state. The top section (Name | Type, IBAN | Currency) sits OUTSIDE both tabs, followed by
 * two tabs:
 *
 * - **General**: bank connection configuration, then reconciliation configuration, then the GL
 *   Item Difference selector (ETP-4795). The first two blocks are skipped for cash accounts
 *   (`isCash`), which have no bank connection and no per-account amount/date tolerances to
 *   configure, but the GL Item Difference selector renders for every account type — it backs
 *   both the cash-close residual (ETP-4795) and the bank/card reconciliation-difference flow
 *   (ETP-4796). Every account type opens here (see {@link initialEditTab}).
 * - **Accounting**: the accounting accounts used when generating transaction journal entries —
 *   asset account (required) and transitory account (optional). Backed by the
 *   `accountingConfiguration` entity / `FinancialAccountAccountingHandler` (ETP-4530). Gated by
 *   the `showAccountingFields` capability (`useHasCapability`, ETP-4520/ETP-4530): the trigger
 *   and panel are both omitted entirely (not disabled) for a role without it, and the modal
 *   falls back to General if it was sitting on Accounting when the capability turns off (e.g. a
 *   role switch mid-session).
 *
 * Field editability in the top section:
 * - **Name** is always editable. **Type** is always read-only. Cash accounts have no IBAN.
 * - **IBAN** is editable while the account is not bank-connected (owned by the bank once linked).
 * - **Currency** is editable only while the account is BOTH not bank-connected AND has no
 *   registered transactions yet (`account.hasTransactions`, injected server-side) — a stricter,
 *   independent condition from the IBAN/connection one (ETP-4530).
 * - **Connection block** (General tab, non-cash only): connected shows the live bank connection panel
 *   (provider, Sync now, import dates, statement grouping, re-auth banner) and a Disconnect
 *   footer button; not connected shows a single "Connect bank" button.
 *
 * Save persists every changed field across both tabs in one call.
 *
 * @param {{
 *   open: boolean,
 *   account: object,
 *   onClose: () => void,
 *   onSaved?: () => void,
 *   onArchive?: (account: object) => void,
 *   onDelete?: (account: object) => void,
 *   onConnect?: (account: object) => void,
 * }} props
 */
export function EditAccountModal({
  open, onClose, onSaved, account, onArchive, onDelete, onConnect,
}) {
  const ui = useUI();
  const { locale } = useLocaleSwitch();
  const { token } = useAuth();
  const { updateAccount } = useAccountMutations();
  const { saveImportSettings } = useBankConnectionActions();
  const { saveAccountingConfiguration } = useFinancialAccountAccounting();

  const { bankConnected, bankReconnectable, hasTransactions } = readAccountFlags(account);
  // Filled in below, once every form hook exists. "Sincronizar ahora" persists the whole form
  // before syncing (ETP-5104), and the connection hook is declared before the hooks holding the
  // rest of the form — a ref is the only way to hand it something it cannot see yet.
  const beforeSyncRef = useRef(null);
  const bankConnection = useBankConnection(
    open, account, bankConnected, onSaved, onClose, bankReconnectable, beforeSyncRef,
  );
  // Anything that must not diverge from the linked bank account keys off this, not off
  // `bankConnected`: a deactivated account is still bound to one Salt Edge account (ETP-4764).
  // Taken from the connection hook so it tracks a reconnect done from inside the modal, where the
  // account record this modal was opened with is already out of date.
  const hasBankLink = bankConnection.hasBankLink;
  const fields = useAccountFields(open, account, hasBankLink, hasTransactions);
  // Reactive to the pending Type selection (see useAccountFields) so the tab layout and IBAN
  // field reflow when the Type is changed on an account without transactions.
  const isCash = fields.isCash;
  const recon = useReconciliationSettings(open, account);
  const glItemDifference = useGlItemDifference(open, account);
  const accounting = useAccountingConfiguration(open, account);
  // ETP-4530 — the Accounting tab is only reachable for roles granted this capability (resolved
  // server-side, admin roles always pass). Fails closed to `false` until the capabilities map
  // loads, so it can flip false → true shortly after the modal mounts, or true → false mid-session
  // on a role switch — both handled by the reset effect below.
  const canSeeAccounting = useHasCapability('showAccountingFields');
  // ETP-6247 — the «Remesas» section: the sepaRemittances capability AND a Bank account (the pending
  // Type selection). The creditor identifier is one more field of this form, saved with «Guardar cambios».
  const sepaCapable = useHasCapability(SEPA_REMITTANCES_CAPABILITY);
  const creditorId = useAccountCreditorId({ open, account, capable: sepaCapable, active: fields.isBankType, ui });
  const { editTab, setEditTab } = useEditTab(open, account?.id, canSeeAccounting);
  const confirms = useConfirmFlags(open);
  const dirty = isFormDirty({ fields, creditorId, bankConnection, isCash, recon, glItemDifference, accounting });
  const saveBlocked = isFormBlocked({ fields, recon, bankConnection, creditorId });
  const { saving, error, handleSave, beforeSync } = useEditAccountSave({
    ui, account, fields, isCash, recon, glItemDifference, accounting, creditorId, bankConnection,
    dirty, saveBlocked, onSaved, onClose, updateAccount, saveImportSettings, saveAccountingConfiguration,
  });
  beforeSyncRef.current = beforeSync;

  if (!account) return null;

  const typeLabel = formatTypeLabel(account.type, ui);
  const reauthMessage = buildReauthMessage(bankConnection.status, locale, ui);
  const reauthTone = buildReauthTone(bankConnection.status);
  const canSave = dirty && !saving && !saveBlocked;
  const busy = saving || bankConnection.busy;

  const handleConnectClick = () => {
    onClose?.();
    onConnect?.(account);
  };

  return (
    <>
    <Dialog
      open={open}
      onOpenChange={(value) => { if (!value) onClose?.(); }}
      data-testid="Dialog__73027d">
      {/* The delete-connection cartel portals to <body>, so it lives OUTSIDE this content in the
          DOM: without these guards Radix reads every click on it (including its own Cancel and
          X) as an outside interaction and closes the edit modal instead. Escape is guarded for
          the same reason — it must dismiss the cartel, not the modal underneath it. */}
      <DialogContent
        // ETP-4872 — `flex … flex-col` + `max-h-[90vh]` caps the modal's own height and lets the
        // body below scroll internally instead of growing past the viewport (the Accounting tab
        // went from 2 to 9 fields and started pushing Save off screen). Deliberately NOT paired
        // with `overflow-hidden` (unlike the sibling Import/Manual statement modals): the footer's
        // `FooterSplitButton` menu is a plain absolutely-positioned child, not portaled, and relies
        // on DialogContent clipping nothing so its dropdown can render past the box edge (see that
        // component's own doc comment below) — `max-h` alone already bounds the visible layout via
        // flexbox without clipping that popover.
        // max-w bumped 1020px -> 1080px: at 1020px, in the Accounting tab's 3-column grid,
        // "Cuenta de ganancia por revalorización bancaria" (financeAccountsAccountingBankRevaluationGain)
        // wraps to 2 lines while its row siblings stay on 1, misaligning their controls — grid
        // cells stretch to a shared row height, but each Field's own select still sits right below
        // its OWN label, so a taller label pushes only that one control down. Measured against the
        // real bundled Tailwind/font (not estimated): wraps up to 1035px, fits from 1040px; 1080px
        // keeps a safety margin for font-rendering/zoom variance without widening the modal more
        // than needed. Re-measure this if that label's translation changes.
        className="flex max-h-[90vh] flex-col max-w-[1080px] bg-card p-0"
        onPointerDownOutside={(e) => { if (confirms.deleteConnectionOpen) e.preventDefault(); }}
        onInteractOutside={(e) => { if (confirms.deleteConnectionOpen) e.preventDefault(); }}
        onEscapeKeyDown={(e) => {
          if (confirms.deleteConnectionOpen) {
            e.preventDefault();
            confirms.setDeleteConnectionOpen(false);
          }
        }}
        data-testid="edit-account-modal">
        <DialogHeader className="px-6 pt-6" data-testid="DialogHeader__73027d">
          <div className="flex items-center gap-3 pr-8">
            <DialogTitle data-testid="DialogTitle__73027d">{ui('financeAccountsEditTitle')}</DialogTitle>
            {!fields.typeEditable ? (
              <AccountStatusInfo
                account={account}
                typeLabel={typeLabel}
                data-testid="AccountStatusInfo__73027d" />
            ) : null}
          </div>
        </DialogHeader>

        {/* ETP-4872 — the only scrollable region: header and footer stay pinned outside it (same
            shape as ImportStatementModal's body wrapper) so the Accounting tab can grow without
            pushing Cancel/Save out of view. */}
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-4">
          <AccountFieldsGrid
            ui={ui}
            account={account}
            isCash={isCash}
            hasBankLink={hasBankLink}
            fields={fields}
            token={token}
            data-testid="AccountFieldsGrid__73027d" />

          <EditAccountTabs
            ui={ui}
            account={account}
            editTab={editTab}
            onTabChange={setEditTab}
            canSeeAccounting={canSeeAccounting}
            isCash={isCash}
            fields={fields}
            bankConnection={bankConnection}
            busy={busy}
            reauthMessage={reauthMessage}
            reauthTone={reauthTone}
            onConnect={handleConnectClick}
            recon={recon}
            creditorId={creditorId}
            glItemDifference={glItemDifference}
            accounting={accounting}
            data-testid="EditAccountTabs__panel" />

          {/* ETP-4872 — no accounting field is required anymore, so Save is never blocked by the
              Contabilidad tab; the cross-tab error summary this used to show (ETP-4530 / BUG-1) is
              gone along with the requiredness that drove it. */}

          {error ? (
            <p className="text-xs text-[hsl(var(--destructive))]" data-testid="edit-account-error">{error}</p>
          ) : null}
        </div>

        <EditFooter
          ui={ui}
          account={account}
          connected={bankConnection.connected}
          reconnectable={bankConnection.reconnectable}
          busy={busy}
          canSave={canSave}
          deleteMode={isDeleteMode(account)}
          onArchive={onArchive}
          onDelete={onDelete}
          onDisconnect={() => confirms.setDisconnectOpen(true)}
          onDeleteConnection={() => confirms.setDeleteConnectionOpen(true)}
          onCancel={onClose}
          onSave={handleSave}
          data-testid="EditFooter__73027d" />
      </DialogContent>
    </Dialog>
    {/* Deliberately NOT `variant="destructive"`: the soft disconnect only deactivates the
        connection and is fully reversible. Reserving the red treatment — and the fuller warning
        cartel — for the permanent deletion is what keeps that warning meaningful. */}
    <ConfirmDialog
      open={confirms.disconnectOpen}
      onOpenChange={(o) => { if (!o) confirms.setDisconnectOpen(false); }}
      title={ui('financeAccountsBankConnectionDisconnectConfirm')}
      description={ui('financeAccountsBankConnectionDisconnectBody')}
      confirmLabel={ui('financeAccountsBankConnectionDisconnectAction')}
      cancelLabel={ui('cancel')}
      loading={bankConnection.busy}
      onConfirm={async () => { confirms.setDisconnectOpen(false); await bankConnection.handleDisconnect(); }}
      data-testid="DisconnectBankConfirmDialog__73027d" />
    {confirms.deleteConnectionOpen ? (
      <BankConnectionDeleteConfirmModal
        onConfirm={async () => {
          confirms.setDeleteConnectionOpen(false);
          await bankConnection.handleDeleteConnection();
        }}
        onClose={() => confirms.setDeleteConnectionOpen(false)}
        data-testid="DeleteConnectionConfirmModal__73027d" />
    ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

// IBAN field (ETP-4896 follow-up; copy button inside the input, ETP-6516).
function IbanField({ ui, account, hasBankLink, fields }) {
  return (
    <EditField
      label={ui('financeAccountsBankConnectionFieldIban')}
      data-testid="EditField__73027d">
      {/* ETP-4896 follow-up: editable even while bank-linked (see useAccountFields' own doc
          comment) — the copy button is kept alongside it for a connected/linked account so
          that existing convenience isn't lost just because the field became editable. */}
      <div className="relative">
        <Input
          value={fields.iban}
          onChange={(e) => fields.setIban(e.target.value)}
          onBlur={() => fields.setIbanTouched(true)}
          placeholder={ui('financeAccountsNewFieldIbanPlaceholder')}
          maxLength={42}
          data-testid="edit-account-iban"
          className={`${FIELD_INPUT} ${hasBankLink && account.iban ? 'pr-10' : ''}`}
        />
        {hasBankLink && account.iban ? (
          <button
            type="button"
            onClick={() => copyIbanToClipboard(account, ui)}
            aria-label={ui('financeAccountsCopyIban')}
            data-testid="edit-account-iban-copy"
            className="absolute right-3 top-1/2 -translate-y-1/2 text-[hsl(var(--text-disabled))] hover:text-[hsl(var(--foreground))]">
            <CopyIcon className="h-4 w-4" data-testid="Copy__73027d" />
          </button>
        ) : null}
      </div>
      {fields.ibanInvalid && fields.ibanTouched ? (
        <p className="text-xs text-[hsl(var(--destructive))]" data-testid="edit-account-iban-error">
          {ui(IBAN_ERROR_KEYS[fields.ibanErrorCode] || IBAN_ERROR_KEYS.invalid)}
        </p>
      ) : null}
    </EditField>
  );
}

// `hasBankLink`, not `bankConnected`: a deactivated-but-reconnectable account still belongs to the
// bank, so its IBAN stays a read-only value rather than turning back into an input (ETP-4764).
function AccountFieldsGrid({ ui, account, isCash, hasBankLink, fields, token }) {
  const typeOptions = useMemo(() => [
    { id: ACCOUNT_TYPE.BANK, name: ui('financeAccountsNewTypeBank') },
    { id: ACCOUNT_TYPE.CASH, name: ui('financeAccountsNewTypeCash') },
    { id: ACCOUNT_TYPE.CARD, name: ui('financeAccountsNewTypeCard') },
  ], [ui]);
  const currencyOptions = useMemo(
    () => fields.currencies.map((currency) => ({ id: currency.id, name: currency.iso })),
    [fields.currencies],
  );
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <EditField
        label={ui('financeAccountsBankConnectionFieldName')}
        data-testid="EditField__73027d">
        <Input
          value={fields.name}
          onChange={(e) => fields.setName(e.target.value)}
          maxLength={60}
          data-testid="edit-account-name"
          className={FIELD_INPUT}
        />
      </EditField>
      {/* Country (ETP-4896) — always editable, in every account state, unlike the IBAN/Type/
          Currency fields below which lock progressively. Placed right after Name so it reads
          before the IBAN it cross-checks against, mirroring AccountFormStep's field order. */}
      <EditField
        label={ui('financeAccountsBankConnectionFieldCountry')}
        data-testid="EditField__country">
        <CreatableSearchSelect
          field={EDIT_COUNTRY_FIELD}
          value={fields.countryId}
          displayValue={fields.countryLabel}
          onChange={(id, label) => {
            fields.setCountryId(id || '');
            fields.setCountryLabel(label || '');
            // Reuses the IBAN "touched" gate: a country change can flip `ibanInvalid` (mismatch,
            // or the missing-country case) on its own, without the IBAN input itself ever being
            // touched — without this, the error would compute correctly and Save would disable,
            // but nothing would explain why.
            fields.setIbanTouched(true);
          }}
          formData={{}}
          resolvedLabel={ui('financeAccountsBankConnectionFieldCountry')}
          selectorUrl={COUNTRY_SELECTOR_URL}
          token={token}
          serverSearch
          data-testid="edit-account-country" />
      </EditField>
      {!isCash ? (
        <IbanField ui={ui} account={account} hasBankLink={hasBankLink} fields={fields} data-testid="IbanField__73027d" />
      ) : null}
      {/* BIC/SWIFT (ETP-4896 QA follow-up). Gated on `isBankType`, NOT on `!isCash`, to honour the
          contract's own `displayLogic: "@Type@='B'"` — `!isCash` would also surface it on card
          accounts, which have no BIC. Optional and deliberately unvalidated: Classic has no SWIFT
          format validation either (no regex, no length rule, no cross-check against country), so
          there is no existing rule for the Country field to feed into. */}
      {fields.isBankType ? (
        <EditField
          label={ui('financeAccountsNewFieldBic')}
          data-testid="EditField__73027d">
          <Input
            value={fields.swiftCode}
            onChange={(e) => fields.setSwiftCode(e.target.value)}
            placeholder={ui('financeAccountsNewFieldBicPlaceholder')}
            maxLength={20}
            data-testid="edit-account-bic"
            className={FIELD_INPUT}
          />
        </EditField>
      ) : null}
      {/* Type / Currency are editable form fields (below Name/IBAN) only while the account has no
          transactions and is not bank-connected. Once locked they move out of the form and read as
          account info beside the title (AccountStatusInfo). typeEditable === currencyEditable. */}
      {fields.typeEditable ? (
        <EditField
          label={ui('financeAccountsBankConnectionFieldType')}
          data-testid="EditField__73027d">
          <CreatableSearchSelect
            field={EDIT_TYPE_FIELD}
            value={fields.type}
            displayValue={typeOptions.find((opt) => opt.id === fields.type)?.name || ''}
            onChange={(id) => fields.setType(id || '')}
            formData={{}}
            resolvedLabel={ui('financeAccountsBankConnectionFieldType')}
            staticOptions={typeOptions}
            data-testid="edit-account-type" />
        </EditField>
      ) : null}
      {fields.currencyEditable ? (
        <EditField
          label={ui('financeAccountsBankConnectionFieldCurrency')}
          data-testid="EditField__73027d">
          <CreatableSearchSelect
            field={EDIT_CURRENCY_FIELD}
            value={fields.currencyId}
            displayValue={currencyOptions.find((opt) => opt.id === fields.currencyId)?.name || ''}
            onChange={(id) => fields.setCurrencyId(id || '')}
            formData={{}}
            resolvedLabel={ui('financeAccountsBankConnectionFieldCurrency')}
            staticOptions={currencyOptions}
            data-testid="edit-account-currency" />
        </EditField>
      ) : null}
    </div>
  );
}

/**
 * Type and Currency shown as two small neutral chips right after the modal title (Figma «Editar
 * Cuenta», ETP-6516; before it was a labelled column pair on the right), used only once the account
 * is locked (has transactions or is bank-connected). While they are still editable they live in the
 * form grid instead (AccountFieldsGrid) — the caller renders this only then.
 */
function AccountStatusInfo({ account, typeLabel }) {
  return (
    <div className="flex shrink-0 items-center gap-1" data-testid="edit-account-status-chips">
      <EditAccountChip tone="gray" shape="rounded" testId="edit-account-type-info" data-testid="EditAccountChip__type">
        {typeLabel || '—'}
      </EditAccountChip>
      <EditAccountChip tone="gray" shape="rounded" testId="edit-account-currency-info" data-testid="EditAccountChip__currency">
        {account.currencyIso || '—'}
      </EditAccountChip>
    </div>
  );
}



function EditField({ label, children }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium leading-6 text-[hsl(var(--foreground))]">{label}</span>
      {children}
    </div>
  );
}
