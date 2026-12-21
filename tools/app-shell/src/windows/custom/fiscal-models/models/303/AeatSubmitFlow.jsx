import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useUI } from '@/i18n';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { useAuth } from '@/auth/AuthContext.jsx';
import { neoBase } from '@/components/related-documents/helpers.js';
import { BankIcon, CheckCircleIcon, CircleNotchIcon, DownloadSimpleIcon, InfoIcon, WarningIcon, WarningOctagonIcon } from '@phosphor-icons/react';
import { AeatResultBanner as Banner } from './AeatResultBanner.jsx';
import { formatAmount, formatPeriod, triggerBase64Download, applyIdentParams, applyBoxParams, isBankIbanRequired, withBox111NonZeroFlag, DECLARATION_TYPE_INGRESO, showIaeActivityReminder } from '../../fiscalModelsUtils.js';
import { isLastPeriodOfYear } from './fm303Layouts.js';
import { CheckboxField } from '@/windows/custom/shared/CheckboxField.jsx';
import { Input } from '@/components/ui/input';
import { useModalFocus } from '../../useModalFocus.js';

// ── Pure helpers (exported for unit testing — no DOM/React involved) ──────────

/**
 * Request body shape for POST /fiscal303/submit, per the ETP-4456 Phase 2
 * backend contract. `nrc`/`presenterNif`/`presenterName` are trimmed so an
 * accidental leading/trailing space (e.g. pasted NRC) doesn't reach AEAT.
 */
export function buildAeatSubmitBody({ testMode, nrc, presenterNif, presenterName, idi = 'ES' } = {}) {
  return {
    testMode: !!testMode,
    idi,
    nrc: (nrc ?? '').trim(),
    presenterNif: (presenterNif ?? '').trim(),
    presenterName: (presenterName ?? '').trim(),
  };
}

/**
 * Builds the confirmation-screen declaration data from data already known
 * client-side (decl + orgIdent + identChecks + the current computed summary)
 * — no extra API round-trip before the actual submission. The result screen
 * later shows the server's own `declarationData` (parsed from the real
 * generated file), which is the authoritative version.
 */
export function buildLocalDeclarationData({ decl, orgIdent, identChecks, summary } = {}) {
  return {
    nif: orgIdent?.nif ?? '',
    businessName: orgIdent?.nombre ?? '',
    fiscalYear: decl?.year ?? '',
    period: decl?.period ?? '',
    declarationType: identChecks?.tipo_declaracion ?? decl?.result?.kind ?? '',
    resultAmount: summary?.result ?? decl?.summary?.result ?? null,
    iban: identChecks?.bank_iban ?? '',
  };
}

/**
 * Returns true when NONE of the given `actividadesDelIae` rows (ETP-4975,
 * `EPIAE_OrgInfo_Epigraph` via the `organization` NEO spec) qualifies as the
 * Modelo 303 "default IAE activity" — `default = true` AND `epiaeCode` set.
 * That is exactly the condition the AEAT 303 backend requires on the last
 * period of the fiscal year (reused via reflection from Classic); without it,
 * GO currently raises an untranslated `IndexOutOfBoundsException` (see
 * docs/generated-custom-windows/organization.md "Actividades del IAE"). Pure
 * (no fetch) so it stays trivially unit-testable.
 */
export function isMissingDefaultIaeActivity(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return true;
  return !rows.some(r => (r?.default === true || r?.default === 'Y') && r?.epiaeCode);
}

/**
 * Runs the ETP-4975 missing-default-IAE-activity pre-flight guard, extracted
 * out of `handleSubmit` to keep its cognitive complexity within limits
 * (S3776) — behavior is unchanged from the inline version. Mirrors the IBAN
 * guard next to its call site. The last period of the fiscal year (4T
 * quarterly or month 12 monthly) needs the organization to have at least one
 * `actividadesDelIae` row with `default = true` AND `epiaeCode` set; without
 * it, GO's backend (reusing Classic's Modelo 303 code via reflection) throws
 * an untranslated `IndexOutOfBoundsException` instead of a translated error —
 * confirmed live: period=12 -> HTTP 500, period=8/11 -> 200 OK. Only runs for
 * the last period (the only period the backend actually needs this for) and
 * only when an organization id is resolvable; on any fetch/network error (or
 * a non-ok response) it fails OPEN (lets the submission proceed) rather than
 * blocking a submission that might otherwise succeed — same reasoning as
 * NeoExchangeRateService.hasRate (neo-headless.md §5, ETP-4838): a flaky
 * pre-check must never manufacture a false block, and the backend's own
 * (even if untranslated) guard remains the final authority.
 *
 * `apiFetch`'s base is already `neoBase(apiBaseUrl)` (the true `/sws/neo`
 * root — `apiBaseUrl` itself is scoped to this window's OWN spec, e.g.
 * `/sws/neo/fiscal-models`), so it reaches the `organization` spec's
 * `actividadesDelIae` entity the same way `useActividadesIae.js` does for
 * the Organization window itself, and reuses this file's existing auth
 * wiring instead of a second, parallel raw `fetch`.
 *
 * Returns `{ blocked: true, message }` when the submission must be stopped,
 * or `{ blocked: false }` for every other case (not the last period, no
 * resolvable org id, a non-ok response, no missing activity, or a
 * fetch/network error).
 */
export async function checkMissingIaeGuard({ decl, selectedOrg, apiFetch, t }) {
  if (!isLastPeriodOfYear(decl?.period) || !selectedOrg?.id) return { blocked: false };
  try {
    const iaeRes = await apiFetch(`/organization/actividadesDelIae?parentId=${selectedOrg.id}&_limit=100`);
    if (iaeRes.ok) {
      const iaeRows = (await iaeRes.json())?.response?.data ?? [];
      if (isMissingDefaultIaeActivity(iaeRows)) {
        return {
          blocked: true,
          message: t('fm.aeat.error.missingDefaultIae') ?? 'This organization needs at least one IAE activity marked as default, with a code assigned, before filing the last period\'s declaration.',
        };
      }
    }
  } catch (_) {
    // fail open — see docstring above.
  }
  return { blocked: false };
}

/** Maps a /fiscal303/submit response to one of the 3 result-screen outcomes. */
export function classifySubmitOutcome(data) {
  if (!data || typeof data !== 'object') return 'unknown';
  if (data.status === 'SUCCESS') return 'success';
  if (data.status === 'TEST_SUCCESS') return 'test_success';
  if (data.status === 'ERROR') return 'error';
  return 'unknown';
}

/**
 * Returns the i18n key for a specific, actionable message for the known
 * pre-flight/idempotency error codes that need dedicated UI copy. Returns
 * null for any other code (including SUBMISSION_FAILED) — the caller falls
 * back to rendering the generic `errors[]` list from AEAT.
 */
export function resolveErrorCodeKey(errorCode) {
  if (errorCode === 'MISSING_PRESENTER') return 'fm.aeat.error.missingPresenter';
  if (errorCode === 'NO_CERTIFICATE') return 'fm.aeat.error.noCertificate';
  // ETP-5716: the validation that precedes a real presentation got no answer AND the server is
  // set to stop on that. Today it is not: FiscalAeatSubmissionSupport.PRESENT_WHEN_VALIDATOR_
  // UNANSWERED is true, so in production an unanswered validator — the EV0 "model not loaded"
  // answer included — goes ahead to the presentation and this code is never sent. Kept for the
  // day the policy flips.
  if (errorCode === 'VALIDATION_UNAVAILABLE') return 'fm.aeat.error.validationUnavailable';
  // ETP-5716: "Validar sin presentar" (test mode) answered by a validator that failed on its side
  // (AEAT EV0: model / exercise not loaded yet, or its own service down): no verdict about the
  // file. Test mode only — in production the same answer proceeds to the presentation.
  if (errorCode === 'NOT_VALIDATED') return 'fm.aeat.error.notValidated';
  // ETP-5716: a REAL presentation the AEAT filing service could not take — it answered with its
  // own outage (EV0 + a service-failure marker) or did not answer. Nothing was presented and
  // nothing was judged: draft, no incident stored, "try again later" (amber, not "errors").
  if (errorCode === 'AEAT_UNAVAILABLE') return 'fm.aeat.error.aeatUnavailable';
  // ETP-5716 review W1: the real filing was SENT but the AEAT did not answer (read timeout, reset
  // after sending). It may have been filed, so never "try again": check the AEAT Sede and register
  // it if it appears as filed. Draft, no incident stored (amber).
  if (errorCode === 'AEAT_UNCONFIRMED') return 'fm.aeat.error.aeatUnconfirmed';
  if (errorCode === 'ALREADY_SUBMITTED') return 'fm.aeat.error.alreadySubmitted';
  // Modelo 390 only (ETP-5716): the backend refuses a filing with blocking incidents.
  if (errorCode === 'BLOCKING_INCIDENTS') return 'fm.aeat.error.blockingIncidents';
  // Modelo 390 only (ETP-5716): the exercise has no periods in the fiscal calendar.
  if (errorCode === 'INCOMPLETE_FISCAL_YEAR') return 'fm.aeat.error.incompleteFiscalYear';
  return null;
}

/**
 * Title of the error result: a presentation stopped by the validator's errors (`stage:
 * validation`), a "Validar sin presentar" that could not be completed (`testMode`: it was a
 * validation, never a presentation — ETP-5716 OBS-15), or a presentation that failed.
 */
export function submitErrorTitle(response, specificKey, t) {
  if (response?.errorCode === 'AEAT_UNCONFIRMED') {
    // ETP-5716 review W1: sent, unanswered — it may have been filed, so not "not submitted".
    return t('fm.aeat.result.unconfirmed.title') ?? 'Submission not confirmed';
  }
  if (response?.stage === 'validation' && !specificKey) {
    // ETP-5716: the server validates before a real presentation; the validator's errors stopped
    // it — nothing was presented.
    return t('fm.aeat.result.validation_rejected.title') ?? 'Declaration not submitted: the AEAT found errors when validating it';
  }
  if (response?.testMode === true) {
    return t('fm.aeat.result.test_error.title') ?? 'The validation could not be completed';
  }
  // ETP-5716 — a real presentation that failed says so plainly: nothing was presented.
  return t('fm.aeat.result.error.title') ?? 'The declaration was not submitted';
}

/**
 * True when a real presentation went ahead without a verdict from the validation that precedes
 * it (the server's `preValidation: "NOT_VALIDATED"` — no answer, or EV0 "model not available";
 * ETP-5716). Never true in test mode: the field is only sent on a real presentation.
 */
export function wasPresentedWithoutValidation(response) {
  return response?.preValidation === 'NOT_VALIDATED';
}

// The info note under a real presentation's result when the file was not validated first: the
// presentation went ahead anyway (PRESENT_WHEN_VALIDATOR_UNANSWERED). `presented` picks the text:
// accepted by the AEAT, or sent but not presented.
function PreValidationNote({ response, t, presented, "data-testid": testId }) {
  if (!wasPresentedWithoutValidation(response)) return null;
  const key = presented ? 'fm.aeat.result.pre_validation_skipped.success' : 'fm.aeat.result.pre_validation_skipped.failure';
  return (
    <div style={{ marginTop: 12 }} data-testid={testId}>
      <Banner
        tone="info"
        icon={<InfoIcon size={18} data-testid="Info__aeatPreValidation" />}
        title={t(key)}
        data-testid="Banner__aeatPreValidationSkipped" />
    </div>
  );
}

// ── UI ──────────────────────────────────────────────────────────────────────

// Reuses the same labels as the tipo_declaracion dropdown (fm303Layouts.js) instead of a
// separate fm.result.* set, which only ever covered C/I/N/V (a different, older context) and
// would otherwise need to be kept in sync by hand every time a declaration type is added.
const DECL_TYPE_LABEL_KEY = {
  C: 'fm.ident.decl.compensacion',
  D: 'fm.ident.decl.devolucion',
  I: 'fm.ident.decl.ingreso',
  U: 'fm.ident.decl.domiciliacion',
  N: 'fm.ident.decl.resultado_cero',
  V: 'fm.ident.decl.dev_cta_corriente',
  X: 'fm.ident.decl.dev_transferencia_ext',
};

function resolveDeclTypeLabel(declarationType, t) {
  if (!declarationType) return null;
  const key = DECL_TYPE_LABEL_KEY[declarationType];
  if (key) return t(key);
  return declarationType;
}

// ── Model adapters (ETP-5716) ──────────────────────────────────────────────
//
// The flow (confirm → POST submit → result screen) is the same for every model filed through the
// AEAT direct-presentation service; what differs per model lives in an adapter, passed as the
// `adapter` prop. The default is the Modelo 303 adapter below, which is exactly the logic this
// component always had inline — a 303 page passes nothing and behaves as before. The 390 adapter
// lives next to its page (models/390/submission390.js).
//
// Adapter shape:
//   buildLocalData({ decl, orgIdent, identChecks, summary })  → confirm-screen data
//   showNrc(localData)                     → whether the NRC field applies (and is required)
//   declTypeLabel(localData, t)            → "Tipo de declaración" row value
//   preflight(ctx)                         → null | { stop: true } | { error: message }
//   submitPath({ decl, localData, identChecks, manualOverrides }) → NEO path of the POST
//   pdfName(decl, kind)                    → download name, kind = 'justificante' | 'borrador'
//   requireConformity                      → the "Declaro que los datos … son conformes" check

function tipoOf(localData, decl) {
  return localData.declarationType || decl?.result?.kind || 'N';
}

/** The Modelo 303 adapter — the default, unchanged rules of this flow. */
export const AEAT_SUBMIT_303 = Object.freeze({
  buildLocalData: buildLocalDeclarationData,
  showNrc: localData => localData.declarationType === DECLARATION_TYPE_INGRESO,
  declTypeLabel: (localData, t) => resolveDeclTypeLabel(localData.declarationType, t),
  requireConformity: false,
  async preflight({ decl, selectedOrg, apiFetch, t, navigate, localData, identChecks, liveBoxes, nrc, nrcRequired }) {
    // ETP-4975 pre-flight guard — see checkMissingIaeGuard's docstring for
    // the full rationale (fail-open semantics, why it only runs on the last
    // period, etc.). ETP-5432 pt.10 follow-up — feedback is the same
    // `showIaeActivityReminder` toast used everywhere else this check
    // appears (page mount, "Generar fichero 303"), not the `connError`
    // banner below: that banner is shared with IBAN/NRC/connection errors,
    // but user feedback was specifically that THIS message must never be a
    // fixed inline banner. The hard block (`return` before submitting) is
    // unchanged.
    const iaeGuard = await checkMissingIaeGuard({ decl, selectedOrg, apiFetch, t });
    if (iaeGuard.blocked) {
      showIaeActivityReminder(t, navigate, { severity: 'error' });
      return { stop: true };
    }
    const tipo = tipoOf(localData, decl);
    // Mirrors fm303Layouts.js's `_BANK_IBAN_REQUIRED_WHEN` (ETP-5393 [B1] re-review fix): the
    // bank section — and its required bank_iban field — is shown whenever tipo_declaracion is
    // U/D/X, OR rectificativa is checked AND box 111 (Rectificación - Importe) is non-zero.
    // This pre-flight guard must fire under the exact same condition, otherwise (a) a
    // rectificativa filed under e.g. tipo 'I' with a non-zero box 111 shows the IBAN field as
    // required but lets the user submit with it empty, round-tripping to the backend for an
    // untranslated AEAT303_section_bank_empty 500 instead of failing fast with the existing
    // translated fm.aeat.error.ibanRequired message; or (b) — the bug this fixes — a
    // rectificativa with box 111 === 0 blocks submission over a field that isn't even shown,
    // because the old check ignored box 111 entirely.
    const ibanRequired = isBankIbanRequired(tipo, withBox111NonZeroFlag(identChecks ?? {}, liveBoxes));
    if (ibanRequired && !identChecks?.bank_iban?.trim()) {
      return { error: t('fm.aeat.error.ibanRequired') ?? 'IBAN is required to submit this declaration type. Fill in the IBAN field in the Identification section.' };
    }
    // Same shape as the IBAN guard above, but driven by the shared `nrcRequired`
    // expression (see its declaration above for why it uses the strict
    // `localData.declarationType` and why test mode lifts it). Without the guard an empty
    // NRC round-trips to the AEAT and fails there with an untranslated error (ETP-5027).
    if (nrcRequired && !nrc?.trim()) {
      return { error: t('fm.aeat.error.nrcRequired') ?? 'The NRC is required to file a declaration with an amount due.' };
    }
    return null;
  },
  submitPath({ decl, localData, identChecks, manualOverrides }) {
    const params = new URLSearchParams({ year: decl.year, period: decl.period, tipo: tipoOf(localData, decl), id: decl.id });
    if (identChecks) applyIdentParams(params, identChecks, { year: decl.year });
    // ETP-5431 — mirrors generate303File (fiscalModelsUtils.js): without this, any
    // manually-overridden box (111, 70, 108, 109, ...) reached "Generar fichero 303" but
    // never the actual AEAT telematic submission, so the file the user reviewed and the
    // file AEAT actually received could silently diverge.
    if (manualOverrides) applyBoxParams(params, manualOverrides, identChecks, { period: decl.period, year: decl.year });
    return `/fiscal303/submit?${params}`;
  },
  pdfName: (decl, kind) => `303_${kind}_${decl.year}_${decl.period}.pdf`,
});

// ETP-5584 P7 — full-width field (label above, input spanning the modal body),
// matching the app's standard form layout. The inputs themselves are the shared
// `Input` component, so text and placeholder use the app's standard typography
// (the NRC placeholder used to be monospace).
function Field({ label, children, required, htmlFor, error, errorTestId }) {
  return (
    <div className="fm-aeat-field">
      <label className="fm-aeat-field__label" htmlFor={htmlFor}>
        {label}{required && <span className="fm-aeat-required-mark" aria-hidden="true">*</span>}
      </label>
      {children}
      {error && (
        <span id={`${htmlFor}-error`} role="alert" className="fm-aeat-field__error" data-testid={errorTestId}>
          {error}
        </span>
      )}
    </div>
  );
}

function InfoRow({ label, value }) {
  if (value == null || value === '') return null;
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '9px 0', borderBottom: '1px solid hsl(var(--border-subtle))', fontSize: 14 }}>
      <span style={{ color: 'hsl(var(--muted-foreground))' }}>{label}</span>
      <span style={{ color: 'hsl(var(--foreground))', fontWeight: 500, textAlign: 'right' }}>{value}</span>
    </div>
  );
}

// --- Result step (split out of AeatSubmitFlow to keep its cognitive complexity low) ---

/** The body of the result step, one block per `classifySubmitOutcome` value. */
function SubmitResultBody({ outcome, response, decl, adapter, t, navigate }) {
  if (outcome === 'success') return (
    <SubmitSuccessResult
      response={response}
      decl={decl}
      adapter={adapter}
      t={t}
      data-testid="SubmitSuccessResult__fc2aac" />
  );
  if (outcome === 'test_success') return (
    <SubmitTestResult
      response={response}
      decl={decl}
      adapter={adapter}
      t={t}
      data-testid="SubmitTestResult__fc2aac" />
  );
  if (outcome === 'error') return (
    <SubmitErrorResult
      response={response}
      t={t}
      navigate={navigate}
      data-testid="SubmitErrorResult__fc2aac" />
  );
  if (outcome === 'unknown') {
    // Defensive fallback — should never trigger against the documented contract (status is
    // always SUCCESS/TEST_SUCCESS/ERROR), kept so an unexpected backend value degrades to a
    // message instead of a blank body.
    return (
      <Banner
        tone="danger"
        icon={<WarningOctagonIcon size={18} data-testid="OctagonAlert__aeatUnknown" />}
        title={t('fm.aeat.result.unknown.title') ?? 'The result of the submission could not be confirmed'}
        body={t('fm.aeat.error.generic') ?? 'Unknown error. Please try again.'}
        data-testid="Banner__aeatUnknown" />
    );
  }
  return null;
}

function SubmitSuccessResult({ response, decl, adapter, t }) {
  return (
    <>
      <Banner
        tone="success"
        icon={<CheckCircleIcon size={18} data-testid="CircleCheck__aeatSuccess" />}
        title={t('fm.aeat.result.success.title') ?? 'Declaration submitted successfully'}
        data-testid="Banner__aeatSuccess" />
      <PreValidationNote response={response} t={t} presented data-testid="AeatSubmitFlow__preValidationNoteSuccess" />
      <div style={{ marginTop: 16 }}>
        <InfoRow
          label={t('fm.aeat.result.success.csv') ?? 'CSV'}
          value={response?.csv}
          data-testid="InfoRow__fc2aac" />
        <InfoRow
          label={t('fm.aeat.result.success.date') ?? 'Presentation date'}
          value={response?.presentationDate}
          data-testid="InfoRow__fc2aac" />
        <InfoRow
          label={t('fm.aeat.result.success.registry') ?? 'Registry number'}
          value={response?.registryNumber}
          data-testid="InfoRow__fc2aac" />
        <InfoRow
          label={t('fm.aeat.result.success.justificante') ?? 'Receipt number'}
          value={response?.justificanteNumber}
          data-testid="InfoRow__fc2aac" />
      </div>
      <SuccessReceiptPdf
        response={response}
        decl={decl}
        adapter={adapter}
        t={t}
        data-testid="SuccessReceiptPdf__fc2aac" />
      <SubmitWarnings warnings={response?.warnings} t={t} data-testid="SubmitWarnings__fc2aac" />
    </>
  );
}

/** Receipt PDF of a real submission: a warning when it could not be fetched, else the download. */
function SuccessReceiptPdf({ response, decl, adapter, t }) {
  if (response?.pdfDownloadFailed) {
    return (
      <div style={{ marginTop: 16 }}>
        <Banner
          tone="warning"
          icon={<WarningIcon size={16} data-testid="TriangleAlert__aeatPdfFailed" />}
          title={t('fm.aeat.result.pdf_failed') ?? 'The declaration was submitted successfully, but the receipt PDF could not be retrieved.'}
          data-testid="Banner__aeatPdfFailed" />
      </div>
    );
  }
  if (!response?.pdfBase64) return null;
  return (
    <button
      type="button"
      className="fm-btn"
      style={{ marginTop: 16, display: 'inline-flex', alignItems: 'center', gap: 6 }}
      onClick={() => triggerBase64Download(
        response.pdfBase64,
        adapter.pdfName(decl, 'justificante'),
      )}
    >
      <DownloadSimpleIcon size={14} data-testid="Download__aeatPdf" />
      {t('fm.aeat.action.download_pdf') ?? 'Download receipt (PDF)'}
    </button>
  );
}

function SubmitWarnings({ warnings, t }) {
  if (!warnings?.length) return null;
  return (
    <div style={{ marginTop: 16, fontSize: 13, color: 'hsl(var(--muted-foreground))' }}>
      <div style={{ fontWeight: 600, marginBottom: 4 }}>{t('fm.aeat.warnings.title') ?? 'Warnings'}</div>
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {warnings.map(w => <li key={w}>{w}</li>)}
      </ul>
    </div>
  );
}

function SubmitTestResult({ response, decl, adapter, t }) {
  return (
    <>
      <Banner
        tone="warning"
        icon={<WarningIcon size={18} data-testid="TriangleAlert__aeatTest" />}
        title={t('fm.aeat.result.test.title') ?? 'Test submission — declaration NOT filed'}
        body={t('fm.aeat.result.test.body') ?? 'This was a validation-only test against the AEAT test service. Nothing was actually submitted.'}
        data-testid="Banner__aeatTestSuccess" />
      <TestDraftPdf
        response={response}
        decl={decl}
        adapter={adapter}
        t={t}
        data-testid="TestDraftPdf__fc2aac" />
    </>
  );
}

function TestDraftPdf({ response, decl, adapter, t }) {
  if (!response?.pdfBase64) return null;
  return (
    <button
      type="button"
      className="fm-btn"
      style={{ marginTop: 16, display: 'inline-flex', alignItems: 'center', gap: 6 }}
      onClick={() => triggerBase64Download(
        response.pdfBase64,
        adapter.pdfName(decl, 'borrador'),
      )}
    >
      <DownloadSimpleIcon size={14} data-testid="Download__aeatDraftPdf" />
      {t('fm.aeat.action.download_pdf') ?? 'Download receipt (PDF)'}
    </button>
  );
}

function SubmitErrorResult({ response, t, navigate }) {
  const specificKey = resolveErrorCodeKey(response?.errorCode);
  const isNoCertificate = response?.errorCode === 'NO_CERTIFICATE';
  const errorBody = (
    <SubmitErrorBody
      response={response}
      specificKey={specificKey}
      t={t}
      data-testid="SubmitErrorBody__fc2aac" />
  );
  const { tone, icon } = errorBannerLook(response?.errorCode);
  return (
    <>
      <Banner
        tone={tone}
        icon={icon}
        title={submitErrorTitle(response, specificKey, t)}
        data-testid="Banner__aeatError">
        {errorBody}
      </Banner>
      <PreValidationNote response={response} t={t} presented={false} data-testid="AeatSubmitFlow__preValidationNoteFailure" />
      {isNoCertificate && <GoToCertConfigButton t={t} navigate={navigate} data-testid="GoToCertConfigButton__fc2aac" />}
    </>
  );
}

/** The error banner's body: the specific error-code text, else the AEAT error list, else a generic text. */
function SubmitErrorBody({ response, specificKey, t }) {
  if (specificKey) {
    // The "not confirmed" text names the real register action by its own label key.
    const params = specificKey === 'fm.aeat.error.aeatUnconfirmed'
      ? { action: t('fm.present.register_section.title') }
      : undefined;
    return <div style={{ marginTop: 4 }}>{t(specificKey, params) ?? specificKey}</div>;
  }
  if (response?.errors?.length > 0) {
    return (
      <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
        {response.errors.map(e => <li key={e}>{e}</li>)}
      </ul>
    );
  }
  return <div style={{ marginTop: 4 }}>{t('fm.aeat.error.generic') ?? 'Unknown error. Please try again.'}</div>;
}

/** Tone and icon of the error banner: a warning for NOT_VALIDATED / AEAT_UNAVAILABLE / AEAT_UNCONFIRMED. */
function errorBannerLook(errorCode) {
  if (errorCode === 'AEAT_UNAVAILABLE' || errorCode === 'AEAT_UNCONFIRMED') {
    return { tone: 'warning', icon: <WarningIcon size={18} data-testid="TriangleAlert__aeatUnavailable" /> };
  }
  if (errorCode === 'NOT_VALIDATED') {
    return { tone: 'warning', icon: <WarningIcon size={18} data-testid="TriangleAlert__aeatNotValidated" /> };
  }
  return { tone: 'danger', icon: <WarningOctagonIcon size={18} data-testid="OctagonAlert__aeatError" /> };
}

function GoToCertConfigButton({ t, navigate }) {
  return (
    <button
      type="button"
      className="fm-btn fm-btn--primary"
      style={{ marginTop: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}
      onClick={() => navigate('/fiscal-config')}
    >
      <BankIcon size={14} data-testid="Landmark__aeatGoToCertConfig" />
      {t('fm.aeat.action.go_to_cert_config') ?? 'Go to Fiscal Configuration'}
    </button>
  );
}

/** "Enviar a la AEAT": looks disabled whenever it is, its title says what is missing. */
function SubmitButton({ disabled, hint, submitting, submittingLabel, t, onClick }) {
  return (
    <button
      className={`fm-btn fm-btn--save-pill${disabled ? '' : ' fm-btn--save-pill--active'}`}
      disabled={disabled}
      title={hint || undefined}
      onClick={onClick}
      data-testid="AeatSubmitFlow__submit"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
    >
      {submitting
        ? <CircleNotchIcon size={14} style={{ animation: 'spin 1s linear infinite' }} data-testid="Loader2__aeatSubmitting" />
        : <BankIcon size={14} data-testid="Landmark__aeatSubmit" />}
      {submitting ? submittingLabel : (t('fm.aeat.action.submit') ?? 'Submit to AEAT')}
    </button>
  );
}

/** A mandatory presenter input (DIR-04): flagged invalid, with its error text, while blank. */
function PresenterField({ kind, label, errorText, missing, value, onChange, testIdSuffix }) {
  const id = `fm-aeat-presenter-${kind}`;
  return (
    <Field
      label={label}
      required
      htmlFor={id}
      error={missing ? errorText : null}
      errorTestId={`AeatSubmitFlow__presenter${testIdSuffix}Error`}
      data-testid="Field__fc2aac">
      <Input
        id={id}
        type="text"
        value={value}
        onChange={e => onChange(e.target.value)}
        aria-invalid={missing || undefined}
        aria-describedby={missing ? `${id}-error` : undefined}
        data-testid={`AeatSubmitFlow__presenter${testIdSuffix}`} />
    </Field>
  );
}

/**
 * Whether "Enviar a la AEAT" can be pressed, and why not: the presenter NIF / name are mandatory
 * in every mode (DIR-04) and the conformity check only for an adapter that asks for it (390).
 * The hint names the first thing missing (presenter before conformity); `null` when nothing is.
 */
export function submitReadiness({ submitting, requireConformity, conform, presenterNif, presenterName }) {
  const conformityMissing = !!requireConformity && !conform;
  const presenterNifMissing = !presenterNif.trim();
  const presenterNameMissing = !presenterName.trim();
  const presenterMissing = presenterNifMissing || presenterNameMissing;
  let submitHintKey = null;
  if (presenterMissing) submitHintKey = 'fm.aeat.submit_hint.presenter';
  else if (conformityMissing) submitHintKey = 'fm.aeat.submit_hint.conformity';
  return {
    presenterNifMissing,
    presenterNameMissing,
    submitDisabled: submitting || conformityMissing || presenterMissing,
    submitHintKey,
  };
}

// decl:      the declaration record (year, period, id, model, result?.kind, summary?.result)
// orgIdent:  { nif, nombre } — declarant identity, fetched from /neo/session by FmModel303Page
// identChecks: casillas identification state (tipo_declaracion, bank_iban, ...)
// summary:   currently displayed KPI summary { accrued, deductible, result }
// onSuccess:  called with 'submitted_ack' once AEAT confirms a production (non-test) submission
// onAttached: called (no args) whenever the backend response carries a receipt PDF
//             (`response.pdfBase64` truthy) — for BOTH SUCCESS and TEST_SUCCESS. Lets the
//             caller refresh the "Justificante" attachments tab even for a test-mode success,
//             which deliberately does NOT go through onSuccess/handleStatusChange (test mode
//             must never change the declaration's status).
// onIncidentsChanged: called (no args) whenever the backend returned a structured submission
//             result (SUCCESS/TEST_SUCCESS/ERROR — i.e. any `data.status`), regardless of outcome.
//             The backend replaces the declaration's persisted AEAT incidents on EVERY submission
//             attempt (test mode included), so the "Incidencias" tab must re-fetch after every
//             attempt, not just on success — see ETP-4456, `Fiscal303BoxesHandler#handleSubmit`.
// onResult:   called with the parsed response body whenever the backend returned a structured
//             result (any `data.status`) — lets a page keep the filing data (justificante, CSV)
//             without re-reading the declaration (ETP-5716, Modelo 390).
// adapter:    the per-model rules (see "Model adapters" above); defaults to AEAT_SUBMIT_303.
// onClose:    called to dismiss the flow (any step)
export default function AeatSubmitFlow({ decl, orgIdent, identChecks, liveBoxes, manualOverrides, summary, token, apiBaseUrl, onSuccess, onAttached, onIncidentsChanged, onResult, adapter = AEAT_SUBMIT_303, onClose }) {
  const ui = useUI();
  const t = ui;
  const navigate = useNavigate();
  const apiFetch = useApiFetch(neoBase(apiBaseUrl));
  // `selectedOrg` (AuthContext) is only needed for the IAE-activity guard below.
  // Requires an AuthProvider ancestor (`useAuth()` throws without one) — every
  // test that mounts this component must wrap it in one, or mock
  // `@/auth/AuthContext.jsx`, the same way it must already provide a Router
  // for `useNavigate()` above.
  const { selectedOrg } = useAuth();

  const localData = adapter.buildLocalData({ decl, orgIdent, identChecks, summary });

  const [step, setStep] = useState('confirm'); // 'confirm' | 'result'
  const [submitting, setSubmitting] = useState(false);
  // Every way out — Escape, the ✕, the overlay, Cancelar — is refused while the request is in
  // flight (BUG-1, ETP-5716): closing mid-request let the result and attach callbacks land on an
  // unmounted flow. Same rule as FileGenModal390's `close`.
  const close = () => { if (!submitting) onClose?.(); };
  // GEN-03: focus in, Tab trapped, Escape closes (not mid-request), focus back on close.
  const dialogRef = useModalFocus(close);
  const [connError, setConnError] = useState(null);
  const [response, setResponse] = useState(null);

  const [testMode, setTestMode] = useState(false);
  const [nrc, setNrc] = useState('');
  const [presenterNif, setPresenterNif] = useState(orgIdent?.nif ?? '');
  const [presenterName, setPresenterName] = useState(orgIdent?.nombre ?? '');
  // "Declaro que los datos de esta declaración son conformes" — only for an adapter that asks
  // for it (390); the submit button stays disabled until it is checked.
  const [conform, setConform] = useState(false);
  // "Enviar a la AEAT" looks disabled whenever it is (the `--active` modifier only when enabled,
  // as NewDeclModal's Crear), and its title says what is missing.
  // DIR-04 (ETP-5716) — the presenter (certificate holder) NIF and name are mandatory in every
  // mode: the backend answers MISSING_PRESENTER to a blank one, test mode included, so the
  // button must not offer a submission it would refuse. Trimmed like buildAeatSubmitBody.
  const { presenterNifMissing, presenterNameMissing, submitDisabled, submitHintKey } = submitReadiness({
    submitting, requireConformity: adapter.requireConformity, conform, presenterNif, presenterName,
  });
  const submitHint = submitHintKey ? t(submitHintKey) : null;

  // Single source of truth for "the NRC must be filled": drives BOTH the required asterisk
  // on the field and the pre-flight guard in handleSubmit. Keeping them on one expression is
  // deliberate — duplicating the condition is what let the asterisk keep promising a
  // requirement that test mode had already lifted (ETP-5027 follow-up).
  // DELIBERATELY keyed on `localData.declarationType` rather than the looser `tipo` computed
  // in handleSubmit — this is the exact expression that controls the NRC field's visibility in
  // the render below. Do not "harmonize" it to `tipo`: `tipo` falls back to decl.result.kind /
  // 'N', so a falsy declarationType with decl.result.kind === 'I' would make the guard fire
  // against a field the user cannot see, blocking submission with no way to satisfy it.
  // Excluded in test mode: "Validar sin presentar" only validates the file, nothing is actually
  // paid, so no NRC exists yet — the field stays visible but stops being required.
  const nrcShown = adapter.showNrc(localData);
  const nrcRequired = !testMode && nrcShown;

  async function handleSubmit() {
    setSubmitting(true);
    setConnError(null);
    try {
      const guard = await adapter.preflight({ decl, selectedOrg, apiFetch, t, navigate, localData, identChecks, liveBoxes, nrc, nrcRequired });
      if (guard?.stop) {
        setSubmitting(false);
        return;
      }
      if (guard?.error) {
        setConnError(guard.error);
        setSubmitting(false);
        return;
      }
      const res = await apiFetch(adapter.submitPath({ decl, localData, identChecks, manualOverrides }), {
        method: 'POST',
        body: JSON.stringify(buildAeatSubmitBody({ testMode, nrc, presenterNif, presenterName })),
      });
      const data = await res.json().catch(() => null);
      // Intentionally does not branch on `res.ok` — only `data.status` (SUCCESS/TEST_SUCCESS/
      // ERROR, all set by buildFailureJson-style responses, including MISSING_PRESENTER/
      // NO_CERTIFICATE). The backend's missing-id (400) and declaration-not-found (404) guards
      // return a different shape (`{error:{message,status}}`, no top-level `status`) and fall
      // through to the generic connection-error message below rather than a specific one — left
      // as-is (considered, not missed): `decl.id` is always supplied by this page itself, never
      // user-editable, so those two guards are not user-reachable in practice.
      if (!data || !data.status) {
        setConnError(t('fm.aeat.error.connection') ?? 'Connection error while submitting to the AEAT. Please try again.');
        setSubmitting(false);
        return;
      }
      setResponse(data);
      setStep('result');
      onResult?.(data);
      // Fired for SUCCESS, TEST_SUCCESS and ERROR alike — the backend replaces the persisted
      // AEAT incidents on every attempt (delete-then-reinsert, empty on success), so the
      // "Incidencias" tab needs a fresh fetch regardless of outcome, not just on success.
      onIncidentsChanged?.();
      if (data.status === 'SUCCESS') onSuccess?.('submitted_ack');
      // Fired for both SUCCESS and TEST_SUCCESS — the backend now attaches the
      // receipt PDF to the declaration's attachments in either case. Calling
      // this unconditionally on SUCCESS too is harmless: it just triggers an
      // extra remount of an already-fresh tab (a no-op refresh, not a bug).
      if (data.pdfBase64) onAttached?.();
    } catch (_) {
      setConnError(t('fm.aeat.error.connection') ?? 'Connection error while submitting to the AEAT. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  const outcome = step === 'result' ? classifySubmitOutcome(response) : null;
  // A real presentation is validated first by the server, in the same request.
  const submittingKey = testMode ? 'fm.aeat.action.submitting' : 'fm.aeat.action.validating_submitting';

  return (
    <div className="fm-modal-overlay" role="dialog" aria-modal="true" aria-busy={submitting} onClick={close} ref={dialogRef} tabIndex={-1}>
      <div className="fm-config-modal fm-aeat-modal" onClick={e => e.stopPropagation()} data-testid="AeatSubmitFlow__dialog">

        {/* Header */}
        <div className="fm-config-modal__header">
          <div className="fm-config-modal__titles">
            <div className="fm-config-modal__title">{t('fm.aeat.title') ?? 'AEAT direct submission'}</div>
            {step === 'confirm' && (
              <div className="fm-config-modal__sub">
                {t('fm.aeat.confirm.subtitle') ?? 'Review the data before sending to the Tax Agency'}
              </div>
            )}
          </div>
          <button className="fm-config-modal__close" onClick={close} disabled={submitting} aria-label={t('fm.action.close')} data-testid="AeatSubmitFlow__closeX">✕</button>
        </div>

        {/* Body */}
        <div className="fm-config-modal__body">
          {step === 'confirm' && (
            <>
              <div style={{ marginBottom: 16 }}>
                <InfoRow
                  label={t('fm.aeat.confirm.nif') ?? 'NIF'}
                  value={localData.nif}
                  data-testid="InfoRow__fc2aac" />
                <InfoRow
                  label={t('fm.aeat.confirm.business_name') ?? 'Business name'}
                  value={localData.businessName}
                  data-testid="InfoRow__fc2aac" />
                <InfoRow
                  label={t('fm.aeat.confirm.period') ?? 'Fiscal year / Period'}
                  value={`${localData.fiscalYear} / ${formatPeriod(localData.period)}`}
                  data-testid="InfoRow__fc2aac" />
                <InfoRow
                  label={t('fm.aeat.confirm.decl_type') ?? 'Declaration type'}
                  value={adapter.declTypeLabel(localData, t)}
                  data-testid="InfoRow__fc2aac" />
                <InfoRow
                  label={t('fm.aeat.confirm.result') ?? 'Result'}
                  value={formatAmount(localData.resultAmount)}
                  data-testid="InfoRow__fc2aac" />
                <InfoRow
                  label={t('fm.aeat.confirm.iban') ?? 'IBAN'}
                  value={localData.iban}
                  data-testid="InfoRow__fc2aac" />
              </div>

              <div style={{ fontWeight: 600, fontSize: 14, color: 'hsl(var(--foreground))', marginBottom: 12 }}>
                {t('fm.aeat.presenter.title') ?? 'Presenter (certificate holder)'}
              </div>
              <div className="fm-aeat-fields">
                <PresenterField
                  kind="nif"
                  label={t('fm.aeat.presenter.nif') ?? 'Presenter NIF'}
                  errorText={t('fm.aeat.presenter.nif_required')}
                  missing={presenterNifMissing}
                  value={presenterNif}
                  onChange={setPresenterNif}
                  testIdSuffix="Nif"
                  data-testid="PresenterField__fc2aac" />
                <PresenterField
                  kind="name"
                  label={t('fm.aeat.presenter.name') ?? 'Presenter name'}
                  errorText={t('fm.aeat.presenter.name_required')}
                  missing={presenterNameMissing}
                  value={presenterName}
                  onChange={setPresenterName}
                  testIdSuffix="Name"
                  data-testid="PresenterField__fc2aac" />
                {nrcShown && (
                  <Field
                    label={t('fm.aeat.nrc.label') ?? 'NRC'}
                    required={nrcRequired}
                    htmlFor="fm-aeat-nrc"
                    data-testid="Field__fc2aac">
                    <Input
                      id="fm-aeat-nrc"
                      type="text"
                      value={nrc}
                      onChange={e => setNrc(e.target.value)}
                      placeholder={t('fm.aeat.nrc.placeholder') ?? 'Complete Reference Number'}
                      data-testid="AeatSubmitFlow__nrc" />
                  </Field>
                )}
              </div>

              {/* ETP-5716 — the conformity check (390) comes first, right after the presenter
                  fields, so "Validar sin presentar" and what it reveals follow it with no gap. */}
              {adapter.requireConformity && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: 'hsl(var(--foreground))', cursor: 'pointer', marginBottom: 12 }}>
                  <CheckboxField
                    checked={conform}
                    onToggle={val => setConform(val)}
                    data-testid="AeatSubmitFlow__conformity" />
                  {t('fm.present.conformity')}
                </label>
              )}

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: 'hsl(var(--foreground))', cursor: 'pointer', marginBottom: 12 }}>
                <CheckboxField
                  checked={testMode}
                  onToggle={val => setTestMode(val)}
                  data-testid="AeatSubmitFlow__testMode" />
                {t('fm.aeat.test_mode.label') ?? 'Validate without filing'}
              </label>
              {/* ETP-5584 P7 — the warning is ALWAYS laid out and only toggled
                  visible, so checking "Validar sin presentar" never changes the
                  modal's height. `visibility: hidden` (not `display: none`) keeps
                  its exact box — the reserved space always matches the real
                  banner, whatever the locale/wrapping. Hidden from assistive tech
                  while unchecked so screen readers never announce it. With the conformity check
                  above it (390) the slot is the last row, so it collapses instead
                  (`--collapsible`): reserved space there is only blank space. */}
              <div
                className={`fm-aeat-testmode-slot${testMode ? ' fm-aeat-testmode-slot--visible' : ''}${adapter.requireConformity ? ' fm-aeat-testmode-slot--collapsible' : ''}`}
                aria-hidden={!testMode}
                data-testid="AeatSubmitFlow__testModeSlot"
              >
                <Banner
                  tone="warning"
                  icon={<WarningIcon size={16} data-testid="TriangleAlert__aeat" />}
                  title={t('fm.aeat.test_mode.warning') ?? 'This option only validates the file with the AEAT. The declaration is not filed.'}
                  data-testid="Banner__aeatTestWarning" />
              </div>

              {connError && (
                <div style={{ marginTop: 12 }}>
                  {/* ETP-5432 pt.10 follow-up — this banner used to grow a "Go to
                      Organization" CTA specifically for the missing-default-IAE-activity
                      guard (`missingIaeGuard`). That guard no longer feeds `connError` at
                      all (see handleSubmit) — it fires a toast instead — so `connError`
                      here is only ever IBAN-required/NRC-required/connection-failure,
                      none of which have a dedicated settings screen to link to. */}
                  <Banner
                    tone="danger"
                    icon={<WarningOctagonIcon size={16} data-testid="OctagonAlert__aeatConn" />}
                    title={connError}
                    data-testid="Banner__aeatConnError" />
                </div>
              )}
            </>
          )}

          {step === 'result' && (
            <SubmitResultBody
              outcome={outcome}
              response={response}
              decl={decl}
              adapter={adapter}
              t={t}
              navigate={navigate}
              data-testid="SubmitResultBody__fc2aac" />
          )}
        </div>

        {/* Footer */}
        <div className="fm-config-modal__footer">
          <button className="fm-btn fm-btn--cancel-pill" onClick={close} disabled={submitting} data-testid="AeatSubmitFlow__cancel">
            {step === 'result' ? (t('fm.action.close') ?? 'Close') : (t('fm.action.cancel') ?? 'Cancel')}
          </button>
          {step === 'confirm' && (
            <SubmitButton
              disabled={submitDisabled}
              hint={submitHint}
              submitting={submitting}
              submittingLabel={t(submittingKey) ?? 'Submitting to AEAT…'}
              t={t}
              onClick={handleSubmit}
              data-testid="SubmitButton__fc2aac" />
          )}
        </div>

      </div>
    </div>
  );
}
