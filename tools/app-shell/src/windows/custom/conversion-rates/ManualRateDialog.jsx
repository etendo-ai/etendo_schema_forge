import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRightIcon, CalendarBlankIcon, GlobeIcon, InfoIcon, WarningCircleIcon, WarningIcon, XIcon } from '@phosphor-icons/react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog.jsx';
import { DateTimeField } from '@/components/ui/date-time-field';
import { splitWallClock, joinWallClock } from '@/components/ui/date-time-field-model.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InfoBanner } from '@/components/InfoBanner.jsx';
import { FIELD_HEIGHT } from '@/components/ui/formDensity';
import { Field, MaskedAmountInput } from '@/components/forms/fields.jsx';
import { CreatableSearchSelect } from '@/components/contract-ui/CreatableSearchSelect.jsx';
import PrefixedInput from '@/components/contract-ui/PrefixedInput.jsx';
import { MODAL_STYLES } from '@/components/contract-ui/modal-styles.js';
import { parseLocaleNumber } from '@/lib/parseLocaleNumber.js';
import { extractErrorMessage } from '@/hooks/useEntity.js';
import { CurrencyIsoAvatar, OriginBadge, RateStatusBadge } from './ConversionRateBadges.jsx';
import { formatRate } from './conversionRatesFormat.js';
import {
  fetchManualCurrencyOptions, fetchServerClock, previewManualRate,
  createManualCurrency, createManualRate, updateManualRate,
} from './conversionRatesApi.js';
import {
  NO_ZONE, nowWallClock,
  isOpenEnded, validToWallClock, addMillisToWallClock, isAfterWallClock,
  formatWallClock, formatInZone, withZone, dateDotTime,
  OVERLAP_KEY, overlapMessage, RATE_STATUS,
} from './conversionRatesModel.js';

/** Debounce of the preview request while the user types. */
export const PREVIEW_DEBOUNCE_MS = 350;


/**
 * The dialog modes:
 * - `newCurrency` — "Nueva divisa": the destination is picked among the active currencies that
 *   have no rates yet (`manualCurrencyOptions {withoutRates: true}`);
 * - `newRate` — "Nueva tasa · CHF": the destination is fixed (a manual card or group header);
 * - `edit` — "Modificar tasa · CHF": the RATE of a manual row only (any state), through action
 *   `updateManualRate`; the range is read-only (change it by deleting the rate and creating a new
 *   one). Saving asks for confirmation in a second dialog.
 */
export const DIALOG_MODES = Object.freeze({ NEW_CURRENCY: 'newCurrency', NEW_RATE: 'newRate', EDIT: 'edit' });

/** The start as `yyyy-MM-ddTHH:mm:00`, or null while the DateTimeField holds no valid value. */
export function normalizeValidFrom(value) {
  const parts = splitWallClock(value);
  return parts ? joinWallClock(parts.date, parts.time) : null;
}

/** The rate typed by the user, or null when empty / not a positive number. */
export function parseRateInput(text) {
  const { value, isValid } = parseLocaleNumber(text);
  return isValid && value != null && value > 0 ? value : null;
}

/**
 * Initial form. A new rate starts at `now` — the SERVER's minute (`serverClock`) once it is
 * known; the browser's minute is only the fallback while it loads or when it cannot be read.
 */
function initialState(mode, row, now = nowWallClock()) {
  if (mode === DIALOG_MODES.EDIT && row) {
    return {
      rateText: row.multipleRateBy == null ? '' : String(row.multipleRateBy),
      validFrom: row.validFromDate ?? '',
    };
  }
  return { rateText: '', validFrom: now };
}

/** Message keys whose refusal belongs to "Válido desde" when the answer names no field. */
const START_FIELD_ERROR_KEYS = ['ETGO_ConvRateOverlap', 'ETGO_ConvRateFutureStart', 'ETGO_ConvRateInvalidValidFrom'];

/**
 * The field a refusal belongs to (`toCurrency` | `multipleRateBy` | `validFromDate`), or null:
 * `errorField` of a `previewManualRate` answer, `field` of a write's `error` body, or — when
 * neither is present — `validFromDate` for one of {@link START_FIELD_ERROR_KEYS} in `errorKey` /
 * `messageKeys`.
 */
export function refusedField(answer) {
  if (!answer || typeof answer !== 'object') return null;
  const named = answer.errorField ?? answer.field;
  if (named) return named;
  const keys = [answer.errorKey, ...(Array.isArray(answer.messageKeys) ? answer.messageKeys : [])];
  return keys.some((k) => START_FIELD_ERROR_KEYS.includes(k)) ? 'validFromDate' : null;
}

/**
 * Whether a keydown is an Enter that submits the dialog's form: a plain Enter (no modifier, not
 * composing) on an input of the form itself. An input whose list is open (`aria-expanded="true"`,
 * the destination picker) keeps its Enter, and so does anything rendered outside the form's DOM
 * (the DateTimeField calendar popover, a select's portal list) — React bubbles those events
 * through the form, the DOM does not.
 */
export function isEnterSubmitKey(event, form) {
  if (event?.key !== 'Enter' || event.nativeEvent?.isComposing) return false;
  if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
  const target = event.target;
  if (!form || !target || !form.contains(target) || target.tagName !== 'INPUT') return false;
  return target.getAttribute('aria-expanded') !== 'true';
}

/**
 * A server wall clock in the viewer's zone, without the zone label: a summary line names the zone
 * once, at its end ({@link withSentenceZone}), instead of after every datetime.
 */
function shownTime(raw, zone) {
  return formatWallClock(zone.show(raw));
}

/**
 * `text (hora estándar de Argentina)`: the zone of the datetimes in `text`, named lowercase as
 * every sentence of the window names it (`zone.label`); `text` alone without a zone. The
 * capitalised `zone.fieldHint` is only for the standalone helper text under the date fields
 * (QA pass 4).
 */
function withSentenceZone(text, zone, ui) {
  return withZone(text, zone.label, ui);
}

function PreviewLine({ item, zone, ui }) {
  const range = isOpenEnded(item.validTo)
    ? ui('convRatePreviewOpenRange', { from: shownTime(item.validFrom, zone) })
    : ui('convRatePreviewClosedRange', { from: shownTime(item.validFrom, zone), to: shownTime(item.validTo, zone) });
  return (
    <div data-testid="convrate-dialog-summary-create">
      {`${item.fromIso} → ${item.toIso} · ${formatRate(item.rate)} · ${withSentenceZone(range, zone, ui)}`}
    </div>
  );
}

/**
 * Summary box: the rate that will be created (organization currency → the other one; the server
 * also writes its inverse, which the summary does not show — QA pass 3) and the open range it
 * closes; datetimes in the viewer's zone, named.
 */
function PreviewSummary({ preview, mode, destIso, orgIso, zone, ui }) {
  if (!preview?.creates?.length) return null;
  const forwardCreate = preview.creates.find((c) => c.fromIso === orgIso) ?? preview.creates[0];
  const closes = preview.closes ?? [];
  const forwardClose = closes.find((c) => c.fromIso === orgIso) ?? closes[0];
  return (
    <InfoBanner
      tone="blue"
      dismissible={false}
      data-testid="convrate-dialog-summary"
      title={mode === DIALOG_MODES.NEW_CURRENCY
        ? ui('convRatePreviewNewCurrencyTitle', { currency: destIso })
        : ui('convRatePreviewNewRateTitle')}>
      <PreviewLine item={forwardCreate} zone={zone} ui={ui} data-testid="PreviewLine__51f9a2" />
      {forwardClose && (
        <div data-testid="convrate-dialog-summary-close">
          {ui('convRatePreviewCloses', {
            currency: destIso,
            from: formatInZone(forwardClose.validFrom, zone, ui),
            to: formatInZone(forwardClose.newValidTo, zone, ui),
          })}
        </div>
      )}
    </InfoBanner>
  );
}

/**
 * Old → new of the rate being modified (organization currency → the other one), from the server's
 * `updateManualRate` proposal (never computed in the browser); while the proposal for the typed
 * rate is loading, the typed rate. Only this direction is shown: the inverse row is still saved
 * with it, by the server.
 */
export function editLines(row, rate, proposal) {
  const forward = proposal?.forward;
  return {
    forwardOld: formatRate(forward?.old ?? row.multipleRateBy),
    forwardNew: formatRate(forward?.new ?? rate ?? row.multipleRateBy),
  };
}

/** Edit summary: the rate being modified, old value → new value. */
function EditSummary({ lines, destIso, orgIso, ui }) {
  return (
    <InfoBanner tone="blue" dismissible={false} title={ui('convRateEditSummaryTitle')} data-testid="convrate-dialog-summary">
      <div data-testid="convrate-dialog-summary-forward">
        {`${orgIso} → ${destIso} · ${lines.forwardOld} → ${lines.forwardNew}`}
      </div>
    </InfoBanner>
  );
}

/**
 * "¿Confirma el cambio de tasa?" — the second step of Modificar (design PopupEditarConfirmar):
 * an alert dialog over the edit dialog. "Volver" returns to the edit dialog with its values;
 * "Confirmar cambio" is the only action that saves.
 */
function ConfirmRateChangeDialog({ open, lines, row, destIso, orgIso, saving, onBack, onConfirm, zone, ui }) {
  const period = withSentenceZone(row && !isOpenEnded(row.validToDate)
    ? ui('convRateConfirmPeriodClosed', { from: shownTime(row.validFromDate, zone), to: shownTime(validToWallClock(row), zone) })
    : ui('convRateConfirmPeriodOpen', { from: shownTime(row?.validFromDate, zone) }), zone, ui);
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !saving) onBack(); }} data-testid="Dialog__convrate-confirm">
      <DialogContent
        role="alertdialog"
        className="flex w-[460px] max-w-[calc(100vw-32px)] flex-col gap-0 rounded-[14px] border-0 bg-card p-0 [&>button]:hidden"
        aria-busy={saving || undefined}
        data-testid="convrate-confirm-dialog">
        <div className="flex items-start gap-3.5 px-[22px] pb-2 pt-[22px]">
          <span
            aria-hidden="true"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
            style={{ background: '#FFF6E5', color: '#B45309' }}>
            <WarningIcon className="h-5 w-5" data-testid="WarningIcon__convrate" />
          </span>
          <div>
            <DialogTitle className="mb-2 text-[17px] font-semibold" data-testid="convrate-confirm-title">
              {ui('convRateConfirmTitle')}
            </DialogTitle>
            <DialogDescription asChild data-testid="DialogDescription__convrate-confirm">
              <div className="flex flex-col gap-2.5 leading-normal text-foreground/80">
                <div className="rounded-[10px] bg-muted/60 px-3 py-2.5 text-[13px] text-foreground" data-testid="convrate-confirm-summary">
                  <div data-testid="convrate-confirm-forward">{`${orgIso} → ${destIso} · ${lines.forwardOld} → `}<b className="font-semibold">{lines.forwardNew}</b></div>
                  <div className="mt-1 text-muted-foreground" data-testid="convrate-confirm-period">{period}</div>
                </div>
                <p className="m-0">{ui('convRateConfirmNewDocs')}</p>
                <p className="m-0">{ui('convRateConfirmExistingDocs')}</p>
              </div>
            </DialogDescription>
          </div>
        </div>
        <div className="flex justify-end gap-2.5 px-[22px] py-[18px]">
          <Button type="button" variant="outline" onClick={onBack} disabled={saving} data-testid="convrate-confirm-back">
            {ui('convRateConfirmBack')}
          </Button>
          <Button type="button" onClick={onConfirm} disabled={saving} data-testid="convrate-confirm-submit">
            {saving ? ui('saving') : ui('convRateConfirmSubmit')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Amber note of the edit dialog: posted invoices keep their rate. */
function EditNote({ ui }) {
  return (
    <div
      role="note"
      className="flex items-start gap-2.5 rounded-[10px] px-3.5 py-3 text-[13px]"
      style={{ background: '#FFF6E5', color: '#7A3E00' }}
      data-testid="convrate-dialog-edit-note">
      <InfoIcon className="mt-px h-4 w-4 shrink-0" aria-hidden="true" data-testid="InfoIcon__convrate" />
      <span>{ui('convRateEditNote')}</span>
    </div>
  );
}

function ErrorBox({ message }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-[10px] bg-destructive/10 px-3.5 py-3 text-[13px] text-destructive"
      data-testid="convrate-dialog-error">
      <WarningCircleIcon className="mt-px h-4 w-4 shrink-0" aria-hidden="true" data-testid="WarningCircleIcon__convrate" />
      <span>{message}</span>
    </div>
  );
}

/** Field descriptor of the "Moneda destino" picker (the shared form selector needs a key/id). */
const DESTINATION_FIELD = { key: 'convRateToCurrency', id: 'convRateToCurrency', required: true };

const TITLE_KEYS = {
  [DIALOG_MODES.NEW_CURRENCY]: 'convRateNewCurrencyTitle',
  [DIALOG_MODES.NEW_RATE]: 'convRateNewRateTitle',
  [DIALOG_MODES.EDIT]: 'convRateEditTitle',
};
const SUBMIT_KEYS = {
  [DIALOG_MODES.NEW_CURRENCY]: 'convRateCreateCurrency',
  [DIALOG_MODES.NEW_RATE]: 'convRateCreateRate',
  [DIALOG_MODES.EDIT]: 'convRateSaveChanges',
};

/** Title and primary-button label of the dialog for `mode` (an unknown mode reads as Nueva divisa). */
export function dialogTexts(mode, destIso, ui) {
  const titleKey = TITLE_KEYS[mode] ?? TITLE_KEYS[DIALOG_MODES.NEW_CURRENCY];
  const title = titleKey === TITLE_KEYS[DIALOG_MODES.NEW_CURRENCY] ? ui(titleKey) : ui(titleKey, { currency: destIso });
  return { title, submitLabel: ui(SUBMIT_KEYS[mode] ?? SUBMIT_KEYS[DIALOG_MODES.NEW_CURRENCY]) };
}

const SUBTITLE_KEYS = {
  [DIALOG_MODES.NEW_CURRENCY]: 'convRateDialogSubtitleNewCurrency',
  [DIALOG_MODES.NEW_RATE]: 'convRateDialogSubtitleNewRate',
  [DIALOG_MODES.EDIT]: 'convRateDialogSubtitleEdit',
};

/** The line under the dialog title (an unknown mode reads as Nueva divisa). */
export function subtitleText(mode, destIso, ui) {
  return ui(SUBTITLE_KEYS[mode] ?? SUBTITLE_KEYS[DIALOG_MODES.NEW_CURRENCY], { currency: destIso });
}

/** The error under Válido desde: required when touched and empty, future when after `now`. */
function startError(touchedDate, validFrom, inFuture, ui) {
  if (touchedDate && validFrom == null) return ui('convRateValidFromRequired');
  return inFuture ? ui('convRateValidFromFuture') : null;
}

/**
 * The validation of the form: the parsed rate and start, the field errors, the upper bound of the
 * start (the server clock aged by the time the dialog has been open) and whether the inputs allow
 * the primary action. Modificar: only the rate is editable (the range is fixed).
 */
export function validationOf({ form, touched, isEdit, dest, nowBound, ui }) {
  const rate = parseRateInput(form.rateText);
  const validFrom = normalizeValidFrom(form.validFrom);
  // No future starts: the server refuses them, so they are refused here first.
  const inFuture = Boolean(validFrom && nowBound && isAfterWallClock(validFrom, nowBound));
  const createValid = Boolean(dest && rate != null && validFrom && !inFuture);
  return {
    rate,
    validFrom,
    rateError: touched.rate && rate == null ? ui('convRateRateRequired') : null,
    dateError: startError(touched.date, validFrom, inFuture, ui),
    inputsValid: isEdit ? rate != null : createValid,
  };
}

/** Whether a write answer is a refusal: a non-2xx, an in-band `error`, or what `extra` says. */
function isRefused(res, data, extra) {
  return !res.ok || Boolean(data?.error) || extra(data);
}

/**
 * The refusal of a write: a non-2xx answer (read through `extractErrorMessage`) or an in-band
 * `data.error`, with the field it belongs to.
 */
async function refusalOf(res, data, ui, describe) {
  if (!res.ok) {
    const body = await res.clone().json().catch(() => null);
    const error = body?.error ?? body;
    return { field: refusedField(error), message: describe(error) ?? (await extractErrorMessage(res, ui)) };
  }
  const message = typeof data?.error === 'string' ? data.error : ui('convRateSaveFailed');
  return { field: refusedField(data), message: describe(data) ?? message };
}

/**
 * Awaits a write and answers `{data}`, or `{refusal}` when it was refused (see {@link isRefused}).
 * `describe(answer)` may word the refusal itself (the overlap, in the viewer's zone); `null` keeps
 * the server's text.
 */
async function settle(request, ui, extra = () => false, describe = () => null) {
  const { res, data } = await request;
  if (isRefused(res, data, extra)) return { refusal: await refusalOf(res, data, ui, describe) };
  return { data };
}

/**
 * QA CP-13 — the overlap refusal worded in the viewer's zone from its structured instants
 * (`details` of a write's error body, `errorDetails` of a preview answer), or `null` for any other
 * refusal (its server text is kept).
 *
 * @param {object|null} answer the error body or the preview answer
 * @param {{fromIso: string, toIso: string}} isos
 * @param {object} zone the zone view
 * @param {Function} ui
 */
export function describeRefusal(answer, isos, zone, ui) {
  if (!answer || typeof answer !== 'object') return null;
  const keys = [answer.errorKey, ...(Array.isArray(answer.messageKeys) ? answer.messageKeys : [])];
  if (!keys.includes(OVERLAP_KEY)) return null;
  return overlapMessage(answer.errorDetails ?? answer.details, isos, zone, ui);
}

/**
 * Runs `task` unless another write is in flight (`inFlight`, a ref: state alone lets a fast double
 * click send twice); `onError` receives what it throws.
 */
async function runGuarded(inFlight, setSubmitting, task, onError) {
  if (inFlight.current) return;
  inFlight.current = true;
  setSubmitting(true);
  try {
    await task();
  } catch (e) {
    onError(e);
  } finally {
    inFlight.current = false;
    setSubmitting(false);
  }
}

/** Modificar with the rate it already has: saves nothing. */
function isUnchangedEdit(isEdit, rate, row) {
  return isEdit && rate === Number(row.multipleRateBy);
}

/**
 * The server's "now" (`serverClock`), read when a create dialog opens: the default of Válido desde
 * and its upper bound, both in the viewer's zone (`zone`), so the bound compares with what the
 * user types. Answers the minute aged by the browser time since the read, so the bound moves while
 * the dialog stays open without trusting the browser's own clock.
 */
function useServerClock(open, mode, apiFetch, setForm, zone) {
  const [serverNow, setServerNow] = useState(null);
  const readAt = useRef(0);
  useEffect(() => {
    if (!open || mode === DIALOG_MODES.EDIT) return undefined;
    const ctrl = new AbortController();
    setServerNow(null);
    fetchServerClock(apiFetch, ctrl.signal)
      .then((clock) => {
        const now = clock?.now;
        if (!now) return;
        readAt.current = Date.now();
        setServerNow(now);
        setForm((f) => ({ ...f, validFrom: zone.show(now) }));
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [open, mode, apiFetch, setForm, zone]);
  return serverNow ? zone.show(addMillisToWallClock(serverNow, Date.now() - readAt.current)) : null;
}

/** "Nueva divisa": the currencies that can still receive a first manual rate. */
function useManualCurrencyOptions(open, isNewCurrency, apiFetch) {
  const [options, setOptions] = useState([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!open || !isNewCurrency) return undefined;
    const ctrl = new AbortController();
    setLoaded(false);
    fetchManualCurrencyOptions(apiFetch, ctrl.signal)
      .then((list) => {
        setOptions(list);
        setLoaded(true);
      })
      .catch((e) => {
        if (e?.name === 'AbortError') return;
        setOptions([]);
        setLoaded(true);
      });
    return () => ctrl.abort();
  }, [open, isNewCurrency, apiFetch]);
  return { options, optionsLoaded: loaded };
}

/**
 * Runs `request(signal)` debounced while `enabled`, keeping only the latest answer: an older
 * answer is aborted and ignored; disabled (or a failure) sets `null`.
 */
function useDebouncedAnswer(enabled, request, deps) {
  const [answer, setAnswer] = useState(null);
  const seqRef = useRef(0);
  useEffect(() => {
    if (!enabled) {
      setAnswer(null);
      return undefined;
    }
    const seq = ++seqRef.current;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      request(ctrl.signal)
        .then((data) => { if (seq === seqRef.current) setAnswer(data); })
        .catch((e) => { if (e?.name !== 'AbortError' && seq === seqRef.current) setAnswer(null); });
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `deps` lists what `request` reads
  }, [enabled, ...deps]);
  return [answer, setAnswer];
}

/** Modificar, "Guardar cambios": asks the server for the proposal and opens the confirmation. */
async function proposeChange(ctx) {
  const out = await settle(updateManualRate(ctx.apiFetch, { id: ctx.row.id, multipleRateBy: ctx.rate }), ctx.ui,
    (data) => !data?.proposal);
  if (out.refusal) return ctx.showRefusal(out.refusal);
  ctx.setProposal({ rate: ctx.rate, ...out.data.proposal });
  ctx.setConfirmOpen(true);
  return undefined;
}

/** "Crear divisa" / "Crear tasa"; the start typed in the viewer's zone is sent as server wall clock. */
async function createRate(ctx) {
  const create = ctx.isNewCurrency ? createManualCurrency : createManualRate;
  const body = { toCurrency: ctx.dest.currencyId, multipleRateBy: ctx.rate, validFromDate: ctx.zone.send(ctx.validFrom) };
  const describe = (answer) => describeRefusal(answer, { fromIso: ctx.orgIso, toIso: ctx.dest.isoCode }, ctx.zone, ctx.ui);
  const out = await settle(create(ctx.apiFetch, body), ctx.ui, undefined, describe);
  if (out.refusal) return ctx.showRefusal(out.refusal);
  ctx.onSaved();
  return undefined;
}

/** "Confirmar cambio": the only step of Modificar that saves (`updateManualRate` + `confirm`). */
async function confirmChangeTask(ctx) {
  const body = { id: ctx.row.id, multipleRateBy: ctx.rate, confirm: true };
  const out = await settle(updateManualRate(ctx.apiFetch, body), ctx.ui, (data) => data?.saved === false);
  ctx.setConfirmOpen(false);
  if (out.refusal) return ctx.showRefusal(out.refusal);
  ctx.onSaved();
  return undefined;
}

/**
 * The writes of the dialog, one at a time: Crear divisa / Crear tasa, Guardar cambios (asks for
 * the proposal and opens the confirmation) and Confirmar cambio (the only step of Modificar that
 * saves). A refusal is shown in the dialog with the field it belongs to.
 */
function useRateWrites(params) {
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [submitErrorField, setSubmitErrorField] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const inFlight = useRef(false);

  const ctx = {
    ...params,
    setConfirmOpen,
    showRefusal: (refusal) => {
      setSubmitErrorField(refusal.field);
      setSubmitError(refusal.message);
    },
  };
  const runOnce = (task) => runGuarded(inFlight, setSubmitting, () => task(ctx), (e) => {
    setConfirmOpen(false);
    setSubmitError(e?.message || params.ui('convRateSaveFailed'));
  });

  const submit = async (canSubmit) => {
    if (!canSubmit || inFlight.current) return;
    setSubmitError(null);
    setSubmitErrorField(null);
    // Modificar: an unchanged rate saves nothing; otherwise "Guardar cambios" only opens the
    // confirmation.
    if (isUnchangedEdit(params.isEdit, params.rate, params.row)) {
      params.onClose();
      return;
    }
    await runOnce(params.isEdit ? proposeChange : createRate);
  };

  const reset = () => {
    setConfirmOpen(false);
    setSubmitError(null);
    setSubmitting(false);
  };

  return {
    submitting,
    submitError,
    submitErrorField,
    confirmOpen,
    setConfirmOpen,
    submit,
    confirmChange: () => runOnce(confirmChangeTask),
    reset,
  };
}

/**
 * What the errors and the state of the writes mean for the form: the preview's refusal, the field
 * a refusal belongs to (overlap / future start → Válido desde), which fields show in error and
 * whether the primary action is enabled. `describe(preview)` may word the preview's refusal itself
 * (the overlap in the viewer's zone, see {@link describeRefusal}); `null` keeps the server's text.
 */
export function formStateOf({ preview, writes, rateError, dateError, inputsValid, describe = () => null }) {
  const previewError = preview?.error ? (describe(preview) ?? preview.error) : null;
  const previewField = previewError ? refusedField(preview) : null;
  const submitField = writes.submitError ? writes.submitErrorField : null;
  const errorField = previewField || submitField || null;
  return {
    previewError,
    rateInError: Boolean(rateError) || errorField === 'multipleRateBy',
    startInError: Boolean(dateError) || errorField === 'validFromDate',
    canSubmit: Boolean(inputsValid) && !writes.submitting && !previewError,
  };
}

/** The summary lines of Modificar for the typed rate: the server's proposal when it is for it. */
function editLinesFor(isEdit, row, rate, proposal) {
  if (!isEdit || !row) return null;
  return editLines(row, rate, proposal?.rate === rate ? proposal : null);
}

/**
 * Enter in a field submits the primary action. The submit is deferred one tick so a field that
 * commits on Enter (DateTimeField, the rate) has published its value; `submit` then judges the
 * fresh state, so a disabled action stays disabled.
 */
function enterSubmitHandler(formRef) {
  return (event) => {
    if (!isEnterSubmitKey(event, formRef.current)) return;
    event.preventDefault();
    setTimeout(() => formRef.current?.requestSubmit(), 0);
  };
}

/** Closing (Esc, overlay) is ignored while a write runs or the confirmation is open. */
function closeHandler(blocked, onClose) {
  return (next) => {
    if (!next && !blocked) onClose();
  };
}

/**
 * The shared modal footer (`MODAL_STYLES.footer`) with this dialog's 28px side padding and 64px
 * height (Figma), and the shared Cancel pill (`MODAL_STYLES.btnCancel`).
 */
const FOOTER_STYLE = { ...MODAL_STYLES.footer, padding: '12px 28px', height: '64px' };

function DialogFooterButtons({ submitting, canSubmit, submitLabel, submitWidth = 'min-w-[110px]', onClose, ui }) {
  return (
    <div style={FOOTER_STYLE} data-testid="convrate-dialog-footer">
      <Button
        type="button"
        variant="outline"
        onClick={onClose}
        disabled={submitting}
        style={MODAL_STYLES.btnCancel}
        className="leading-6 hover:!bg-muted"
        data-testid="convrate-dialog-cancel">
        {ui('cancel')}
      </Button>
      <Button
        type="submit"
        disabled={!canSubmit}
        className={`h-10 ${submitWidth} rounded-full px-5 text-sm font-medium leading-6`}
        data-testid="convrate-dialog-submit">
        {submitting ? ui('saving') : submitLabel}
      </Button>
    </div>
  );
}

const FIELD_LABEL_GAP = '!space-y-2';
const HELPER_TEXT = 'block text-xs font-normal leading-4 tracking-[-0.005em] text-muted-foreground';

function RateField({ value, onChange, onBlur, inError, error, orgIso, destIso, ui }) {
  return (
    <Field label={ui('convRateExchangeRate')} required className={`min-w-0 flex-1 ${FIELD_LABEL_GAP}`} data-testid="Field__convrate-rate">
      <PrefixedInput
        prefix={ui('convRateOneOrg', { currency: orgIso })}
        suffix={destIso || null}
        suffixTestId="convrate-dialog-rate-suffix"
        addonVariant="neutral"
        className={`${FIELD_HEIGHT} min-w-0 items-center rounded-lg text-sm leading-6 shadow-sm ${inError ? 'border-destructive' : 'border-[hsl(var(--border-control))]'}`}
        testId="convrate-dialog-rate-box">
        <MaskedAmountInput
          bare
          grouping={false}
          value={value}
          onChange={onChange}
          onBlur={onBlur}
          placeholder={formatRate(0)}
          isRawAllowed={(raw) => !String(raw).includes('-')}
          aria-label={ui('convRateExchangeRate')}
          aria-invalid={inError ? true : undefined}
          aria-describedby={error ? 'convrate-rate-error' : undefined}
          className="w-full min-w-0 border-0 bg-transparent px-3 outline-none placeholder:text-muted-foreground hover:bg-transparent focus:bg-transparent focus-visible:ring-0 tabular-nums"
          data-testid="convrate-dialog-rate" />
      </PrefixedInput>
      {error && (
        <span id="convrate-rate-error" className="block text-xs font-normal text-destructive" data-testid="convrate-dialog-rate-error">
          {error}
        </span>
      )}
      {destIso && (
        <span className={HELPER_TEXT} data-testid="convrate-dialog-rate-help">
          {ui('convRateRateHelp', { currency: destIso, org: orgIso })}
        </span>
      )}
    </Field>
  );
}

/**
 * Válido desde: in error (red border, aria-invalid) on a field error or on a server refusal of the
 * start (overlap, future); the hint stays under it, as in the error design. Typed in the viewer's
 * zone: the field holds date and time only; the zone is the read-only {@link ZoneField} next to it —
 * never a `GMT±n` offset inside the field.
 */
function ValidFromField({ value, onChange, onBlur, max, inError, error, ui }) {
  const label = ui('convRateValidFrom');
  return (
    <Field label={label} required className={`min-w-0 flex-1 ${FIELD_LABEL_GAP}`} data-testid="Field__convrate-from">
      <DateTimeField
        value={value}
        onChange={onChange}
        onBlur={onBlur}
        max={max ?? undefined}
        invalid={inError}
        required
        aria-label={label}
        data-testid="convrate-dialog-valid-from-input" />
      {error && (
        <span className="block text-xs font-normal text-destructive" data-testid="convrate-dialog-date-error">{error}</span>
      )}
      <span className={HELPER_TEXT}>{ui('convRateValidFromHint')}</span>
    </Field>
  );
}

const ZONE_INPUT_ID = 'convrate-dialog-zone-input';

/**
 * "Zona horaria" of the create dialogs: the shared `Input`, read-only, holding the browser zone name
 * (globe icon inside, on the left), labelled by its `Field`; no asterisk, not a dropdown. Dates are
 * typed in that zone and sent as the server's wall clock. Not rendered when the zone view is
 * inactive (the server zone is unknown, so nothing is converted and no zone is in use to name).
 */
function ZoneField({ zone, ui }) {
  if (!zone.active || !zone.fieldHint) return null;
  return (
    <Field label={ui('convRateTimeZone')} htmlFor={ZONE_INPUT_ID} className={`min-w-0 flex-1 ${FIELD_LABEL_GAP}`} data-testid="Field__convrate-zone">
      <div className="relative min-w-0" data-testid="convrate-dialog-zone">
        <GlobeIcon
          className="pointer-events-none absolute left-2 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
          data-testid="GlobeIcon__convrate" />
        <Input
          id={ZONE_INPUT_ID}
          readOnly
          value={zone.fieldHint}
          className="truncate bg-card pl-9 leading-6 text-foreground shadow-sm hover:bg-card"
          data-testid="convrate-dialog-valid-from-zone" />
      </div>
      <span className={HELPER_TEXT}>{ui('convRateTimeZoneHelp')}</span>
    </Field>
  );
}

/**
 * The viewer's zone under a dialog date field, in the field helper style (*Hora estándar de
 * Argentina*); nothing when the view names no zone (inactive: the server zone is unknown).
 */
function ZoneHint({ text, testId }) {
  if (!text) return null;
  return <span className="block text-xs font-normal text-muted-foreground" data-testid={testId}>{text}</span>;
}

/**
 * Modificar: the range of the row, read-only (in the viewer's zone, named below each field), and the
 * hint that only the rate can change.
 */
function EditRangeFields({ rateField, row, zone, ui }) {
  const fromLabel = ui('convRateValidFrom');
  const toLabel = ui('convRateValidTo');
  return (
    <>
      <div className="max-w-[240px]">{rateField}</div>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
        <Field label={fromLabel} className="min-w-0" data-testid="Field__convrate-from">
          <DateTimeField
            value={row?.validFromDate ? zone.show(row.validFromDate) : row?.validFromDate}
            readOnly
            aria-label={fromLabel}
            data-testid="convrate-dialog-valid-from" />
          <ZoneHint text={zone.fieldHint} testId="convrate-dialog-valid-from-zone" data-testid="ZoneHint__convrate-edit-from" />
        </Field>
        <Field label={toLabel} className="min-w-0" data-testid="Field__convrate-to">
          <DateTimeField
            value={isOpenEnded(row?.validToDate) ? null : zone.show(row.validToDate)}
            readOnly
            placeholder={ui('convRateOpenEnd')}
            aria-label={toLabel}
            data-testid="convrate-dialog-valid-to" />
          <ZoneHint
            text={isOpenEnded(row?.validToDate) ? null : zone.fieldHint}
            testId="convrate-dialog-valid-to-zone"
            data-testid="ZoneHint__convrate-edit-to" />
        </Field>
      </div>
      <div className="-mt-1.5 text-xs text-muted-foreground" data-testid="convrate-dialog-edit-hint">
        {ui('convRateEditOnlyRate')}
      </div>
    </>
  );
}

/** Label of a column of the "Monedas" table. */
const COLUMN_LABEL = 'text-xs leading-4 text-muted-foreground';
/**
 * A column of the "Monedas" table: at least 100px, padding 16x24, gap 4. A minimum, not a fixed
 * height: when a line wraps (the Tasa column's "Vigente desde …"), the row grows and every column
 * keeps its 16px bottom padding (the grid stretches the others to the same height).
 */
const CURRENCY_COLUMN = 'flex min-h-[100px] min-w-0 flex-col gap-1 px-6 py-4';

/** A currency of the "Monedas" table: the 24px mark and the ISO code, the name below. */
function CurrencyCell({ iso, name, testId }) {
  return (
    <div className="flex min-w-0 flex-col" data-testid={testId}>
      <div className="flex items-center gap-1">
        <CurrencyIsoAvatar iso={iso} size="xs" data-testid={`${testId}-avatar`} />
        <span className="text-xl font-semibold leading-7 text-foreground">{iso}</span>
      </div>
      {name && <span className="truncate text-sm leading-5 text-foreground">{name}</span>}
    </div>
  );
}

/** The 24px currency avatar (flag, or ISO fallback) before each destination option and the chip. */
function destinationOptionLeading(option) {
  return <CurrencyIsoAvatar iso={option.isoCode} size="xs" data-testid={`convrate-dest-avatar-${option.isoCode}`} />;
}

/** Destino: picked among the options (Nueva divisa), else the fixed currency, read-only. */
function DestinationField({ isNewCurrency, dest, destId, setDestId, options, optionsLoaded, ui }) {
  const destText = dest ? [dest.isoCode, dest.name].filter(Boolean).join(' · ') : '';
  const destinationOptions = useMemo(
    () => options.map((o) => ({ id: o.id, isoCode: o.isoCode, name: [o.isoCode, o.name].filter(Boolean).join(' · ') })),
    [options],
  );
  if (isNewCurrency) {
    // Nueva divisa: the destination is a form field (label + select), vertically centered.
    return (
      <Field
        label={ui('convRateDestinationCurrency')}
        required
        className="flex min-w-0 flex-col justify-center !space-y-0 gap-2 border-l border-border px-6 pb-2"
        data-testid="Field__convrate-destination">
        <div data-testid="convrate-dialog-destination">
          <CreatableSearchSelect
            // Seeds its options from staticOptions on mount only: remount once they load.
            key={optionsLoaded ? 'convrate-dest-loaded' : 'convrate-dest-loading'}
            field={DESTINATION_FIELD}
            value={destId ?? ''}
            displayValue={destText}
            onChange={(id) => setDestId(id || null)}
            resolvedLabel={ui('convRateDestinationCurrency')}
            placeholderOverride={ui('convRateSelectCurrency')}
            staticOptions={destinationOptions}
            optionLeading={destinationOptionLeading}
            disabled={optionsLoaded && options.length === 0}
            data-testid="CreatableSearchSelect__convrate-dest" />
        </div>
      </Field>
    );
  }
  return (
    <div className={`${CURRENCY_COLUMN} border-l border-border`} data-testid="Field__convrate-destination">
      <span className={COLUMN_LABEL}>{ui('convRateDestination')}</span>
      <CurrencyCell iso={dest?.isoCode ?? ''} name={dest?.name} testId="convrate-dialog-destination" />
    </div>
  );
}

/**
 * Third column of the "Monedas" table in Nueva tasa: the rate in force (Tasa + Vigente badge,
 * `1 EUR = X ARS`, since when — `dd/MM/yyyy · HH:mm (hora de Argentina)`, the readable zone name).
 * Nothing when the currency carries no rate.
 */
function CurrentRateColumn({ currency, orgIso, destIso, zone, ui }) {
  if (currency?.rate == null) return null;
  const shown = currency.validFrom ? zone.show(currency.validFrom) : null;
  // The zone name is one unbreakable unit (no-break spaces): a wrap may fall before its "(", never inside it.
  const zoneLabel = zone.labelAt(shown)?.replaceAll(' ', '\u00A0');
  const since = shown ? withZone(dateDotTime(formatWallClock(shown)), zoneLabel, ui) : null;
  return (
    <div className={`${CURRENCY_COLUMN} border-l border-border`} data-testid="Field__convrate-current">
      <div className="flex items-center gap-1">
        <span className={COLUMN_LABEL}>{ui('convRateRate')}</span>
        <RateStatusBadge status={RATE_STATUS.CURRENT} ui={ui} data-testid="convrate-dialog-current-badge" />
      </div>
      <div className="flex flex-col gap-1" data-testid="convrate-dialog-current">
        <span className="text-sm !font-semibold leading-5 text-foreground" data-testid="convrate-dialog-current-rate">
          {`1 ${orgIso} = ${formatRate(currency.rate)} ${destIso}`}
        </span>
        {since && (
          // Hanging indent: the text is its own box next to the icon, so a wrapped "(hora de …)"
          // line starts under the text, not under the icon.
          <span className="flex items-start gap-1 text-xs leading-4 text-muted-foreground" data-testid="convrate-dialog-current-since">
            <CalendarBlankIcon className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" data-testid="CalendarBlankIcon__convrate-current" />
            <span className="min-w-0">{ui('convRateInForceSince', { date: since })}</span>
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * "Monedas": a muted block holding a white bordered table — Origen, Destino (and, in Nueva tasa,
 * the rate in force) side by side, the round arrow button centered on the first divider — and, in
 * Nueva divisa, the note about which currencies can be added.
 */
function CurrenciesSection({ mode, noneAvailable, destinationField, orgIso, orgName, currency, destIso, zone, ui }) {
  const withRate = mode === DIALOG_MODES.NEW_RATE && currency?.rate != null;
  const isNewCurrency = mode === DIALOG_MODES.NEW_CURRENCY;
  let columns = 'grid-cols-[252px_minmax(0,1fr)]';
  if (withRate) columns = 'grid-cols-[252px_252px_minmax(0,1fr)]';
  else if (isNewCurrency) columns = 'grid-cols-2';
  return (
    <section className="flex flex-col gap-2" data-testid="convrate-dialog-currencies">
      <div className="rounded-lg bg-muted p-1">
        <h3 className="m-0 px-2 pb-1.5 pt-1 text-sm font-medium leading-5 text-foreground">{ui('convRateCurrenciesSection')}</h3>
        <div className={`relative grid ${columns} rounded-lg border border-border bg-card shadow-sm`}>
          <div className={CURRENCY_COLUMN} data-testid="Field__convrate-origin">
            <span className={COLUMN_LABEL}>{ui('convRateOrigin')}</span>
            <CurrencyCell iso={orgIso} name={orgName} testId="convrate-dialog-origin" />
          </div>
          {destinationField}
          {withRate && (
            <CurrentRateColumn currency={currency} orgIso={orgIso} destIso={destIso} zone={zone} ui={ui} data-testid="CurrentRateColumn__51f9a2" />
          )}
          <span
            className={`pointer-events-none absolute ${isNewCurrency ? 'left-1/2' : 'left-[252px]'} top-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[hsl(var(--border-control))] bg-card text-muted-foreground shadow-sm`}
            data-testid="convrate-dialog-arrow">
            <ArrowRightIcon className="h-5 w-5" aria-hidden="true" data-testid="ArrowRightIcon__convrate" />
          </span>
        </div>
        {isNewCurrency && (
          <div className="flex items-start gap-1 px-1 py-2" data-testid="convrate-dialog-hint">
            <InfoIcon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" data-testid="InfoIcon__convrate-hint" />
            <span className={HELPER_TEXT}>{noneAvailable ? ui('convRateNoCurrencyAvailable') : ui('convRateNewCurrencyHint')}</span>
          </div>
        )}
      </div>
    </section>
  );
}

/** Modificar: old → new of the modified rate and the note; a create: the preview, unless refused. */
function DialogSummary({ isEdit, row, lines, preview, previewError, mode, destIso, orgIso, zone, ui }) {
  if (isEdit) {
    if (!row) return null;
    return (
      <>
        <EditSummary lines={lines} destIso={destIso} orgIso={orgIso} ui={ui} data-testid="EditSummary__51f9a2" />
        <EditNote ui={ui} data-testid="EditNote__51f9a2" />
      </>
    );
  }
  if (previewError) return null;
  return (
    <PreviewSummary preview={preview} mode={mode} destIso={destIso} orgIso={orgIso} zone={zone} ui={ui} data-testid="PreviewSummary__51f9a2" />
  );
}

/** The resolved destination: the picked option (Nueva divisa) or the fixed `currency`. */
function useDestination(isNewCurrency, currency, options, destId) {
  return useMemo(() => {
    if (!isNewCurrency) return currency ?? null;
    const opt = options.find((o) => o.id === destId);
    return opt ? { currencyId: opt.id, isoCode: opt.isoCode, name: opt.name } : null;
  }, [isNewCurrency, currency, options, destId]);
}

/**
 * ETP-6365 — "Nueva divisa" / "Nueva tasa · X" / "Modificar tasa · X". The server owns every
 * rule (inverse rate, closing the previous open range at start − 1 minute, overlap refusal):
 * the dialog shows its preview (`previewManualRate`, debounced) and its refusal messages as is —
 * except the overlap, worded from its structured instants in the viewer's zone ({@link describeRefusal}).
 *
 * Tasa and Válido desde are required: the confirm button stays disabled and the field shows its
 * error until both are valid. Enter in a field submits — after the field commits its value
 * (see {@link isEnterSubmitKey}); the submit still refuses while the button would be disabled.
 * Esc and the corner X close. Every write is guarded against a double click: one request at a
 * time (`inFlight`), not only a disabled button, which a second click can beat.
 *
 * @param {object} props
 * @param {boolean} props.open
 * @param {string} props.mode one of {@link DIALOG_MODES}
 * @param {string} props.orgIso organization currency ISO ("EUR")
 * @param {string} [props.orgName] its display name ("Euro")
 * @param {{currencyId: string, isoCode: string, name?: string, rate?: number, validFrom?: string}} [props.currency]
 *   the fixed destination (newRate / edit)
 * @param {object} [props.row] the history row being edited (edit)
 * @param {Function} props.apiFetch
 * @param {object} [props.zone] the zone view (`createZoneView`): datetimes are shown and typed in
 *   the viewer's zone and sent as the server's wall clock; absent, nothing is converted
 * @param {() => void} props.onClose
 * @param {() => void} props.onSaved called after a successful write (the dialog then closes)
 * @param {(key: string, params?: object) => string} props.ui
 */
export function ManualRateDialog({
  open, mode, orgIso, orgName, currency, row, apiFetch, onClose, onSaved, ui, zone = NO_ZONE,
}) {
  const isEdit = mode === DIALOG_MODES.EDIT;
  const isNewCurrency = mode === DIALOG_MODES.NEW_CURRENCY;

  const [form, setForm] = useState(() => initialState(mode, row));
  const [destId, setDestId] = useState(null);
  const [touched, setTouched] = useState({ rate: false, date: false });
  const formRef = useRef(null);
  const nowBound = useServerClock(open, mode, apiFetch, setForm, zone);
  const { options, optionsLoaded } = useManualCurrencyOptions(open, isNewCurrency, apiFetch);
  const dest = useDestination(isNewCurrency, currency, options, destId);
  const destIso = dest?.isoCode ?? '';
  const destCurrencyId = dest?.currencyId ?? null;
  const { rate, validFrom, rateError, dateError, inputsValid } = validationOf({ form, touched, isEdit, dest, nowBound, ui });

  // Debounced preview of what creating the rate would do; stale answers are aborted.
  const [preview] = useDebouncedAnswer(open && !isEdit && inputsValid,
    (signal) => previewManualRate(apiFetch, {
      mode, toCurrency: destCurrencyId, multipleRateBy: rate, validFromDate: zone.send(validFrom),
    }, signal),
    [mode, apiFetch, destCurrencyId, rate, validFrom, zone]);
  // Modificar: debounced proposal (`updateManualRate` without `confirm`) for the typed rate — the
  // summary and the confirmation show the server's old → new of the modified rate.
  const rowId = row?.id ?? null;
  const [proposal, setProposal] = useDebouncedAnswer(open && isEdit && Boolean(rowId) && rate != null,
    (signal) => updateManualRate(apiFetch, { id: rowId, multipleRateBy: rate }, signal)
      .then(({ res, data }) => (res.ok && data?.proposal ? { rate, ...data.proposal } : null)),
    [rowId, rate, apiFetch]);
  const lines = editLinesFor(isEdit, row, rate, proposal);

  const writes = useRateWrites({
    apiFetch, ui, isEdit, isNewCurrency, row, rate, validFrom, dest, onSaved, onClose, setProposal, zone, orgIso,
  });

  // Reset every time the dialog opens (a new target or a new row).
  useEffect(() => {
    if (!open) return;
    setForm(initialState(mode, row));
    setDestId(null);
    setTouched({ rate: false, date: false });
    setProposal(null);
    writes.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset on open/target change only
  }, [open, mode, row]);

  const { previewError, rateInError, startInError, canSubmit } = formStateOf({
    preview, writes, rateError, dateError, inputsValid,
    describe: (answer) => describeRefusal(answer, { fromIso: orgIso, toIso: destIso }, zone, ui),
  });

  function submit(event) {
    event?.preventDefault();
    setTouched({ rate: true, date: true });
    return writes.submit(canSubmit);
  }

  const { title, submitLabel } = dialogTexts(mode, destIso, ui);
  const subtitle = subtitleText(mode, destIso, ui);
  const rateField = (
    <RateField
      value={form.rateText}
      onChange={(clean) => setForm((f) => ({ ...f, rateText: clean }))}
      onBlur={() => setTouched((t) => ({ ...t, rate: true }))}
      inError={rateInError}
      error={rateError}
      orgIso={orgIso}
      destIso={destIso}
      ui={ui}
      data-testid="RateField__51f9a2" />
  );
  const blocked = writes.submitting || writes.confirmOpen;

  return (
    <Dialog open={open} onOpenChange={closeHandler(blocked, onClose)} data-testid="Dialog__convrate">
      <DialogContent
        className="flex w-[920px] max-w-[calc(100vw-32px)] flex-col gap-0 rounded-lg border-0 bg-card px-0 py-2 shadow-none [&>button]:hidden"
        style={{ boxShadow: MODAL_STYLES.dialog.boxShadow }}
        aria-busy={writes.submitting || undefined}
        data-testid="convrate-dialog"
        data-mode={mode}>
        <form ref={formRef} onSubmit={submit} onKeyDown={enterSubmitHandler(formRef)} noValidate className="flex flex-col">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            disabled={writes.submitting}
            aria-label={ui('close')}
            title={ui('close')}
            className="absolute right-1 top-1 h-8 w-8 rounded-full text-muted-foreground"
            data-testid="convrate-dialog-close">
            <XIcon className="!size-5" aria-hidden="true" data-testid="XIcon__convrate" />
          </Button>
          <DialogHeader
            className="flex flex-col gap-0.5 space-y-0 px-7 py-3 text-left"
            data-testid="DialogHeader__51f9a2">
            <div className="flex items-center gap-2">
              <DialogTitle className="m-0 text-xl font-semibold leading-7 tracking-[-0.005em] text-foreground" data-testid="convrate-dialog-title">{title}</DialogTitle>
              <OriginBadge automatic={false} ui={ui} radius={8} data-testid="convrate-dialog-badge" />
            </div>
            <DialogDescription className="m-0 text-xs leading-4 text-foreground" data-testid="convrate-dialog-subtitle">
              {subtitle}
            </DialogDescription>
          </DialogHeader>

          <div className="flex max-h-[calc(100vh-240px)] flex-col gap-3 overflow-y-auto px-7 pb-3">
            <CurrenciesSection
              mode={mode}
              noneAvailable={optionsLoaded && options.length === 0}
              destinationField={(
                <DestinationField
                  isNewCurrency={isNewCurrency}
                  dest={dest}
                  destId={destId}
                  setDestId={setDestId}
                  options={options}
                  optionsLoaded={optionsLoaded}
                  ui={ui}
                  data-testid="DestinationField__51f9a2" />
              )}
              orgIso={orgIso}
              orgName={orgName}
              currency={currency}
              destIso={destIso}
              zone={zone}
              ui={ui}
              data-testid="CurrenciesSection__51f9a2" />

            <section className="flex flex-col gap-3 pb-2 pt-1" data-testid="convrate-dialog-conversion">
              <h3 className="m-0 text-sm font-semibold leading-5 text-foreground">
                {ui(mode === DIALOG_MODES.NEW_RATE ? 'convRateNewRateSection' : 'convRateConversionSection')}
              </h3>
              {isEdit ? <EditRangeFields
                rateField={rateField}
                row={row}
                zone={zone}
                ui={ui}
                data-testid="EditRangeFields__51f9a2" /> : (
                <div className="flex items-start gap-5">
                  {rateField}
                  <ValidFromField
                    value={form.validFrom}
                    onChange={(next) => {
                      setForm((f) => ({ ...f, validFrom: next }));
                      setTouched((t) => ({ ...t, date: true }));
                    }}
                    onBlur={() => setTouched((t) => ({ ...t, date: true }))}
                    max={nowBound}
                    inError={startInError}
                    error={dateError}
                    ui={ui}
                    data-testid="ValidFromField__51f9a2" />
                  <ZoneField zone={zone} ui={ui} data-testid="ZoneField__51f9a2" />
                </div>
              )}
            </section>

            <DialogSummary
              isEdit={isEdit}
              row={row}
              lines={lines}
              preview={preview}
              previewError={previewError}
              mode={mode}
              destIso={destIso}
              orgIso={orgIso}
              zone={zone}
              ui={ui}
              data-testid="DialogSummary__51f9a2" />
            <ErrorBox message={writes.submitError ?? previewError} data-testid="ErrorBox__51f9a2" />
          </div>

          <DialogFooterButtons
            submitting={writes.submitting}
            canSubmit={canSubmit}
            submitLabel={submitLabel}
            submitWidth={isNewCurrency ? 'min-w-[120px]' : undefined}
            onClose={onClose}
            ui={ui}
            data-testid="DialogFooterButtons__51f9a2" />
        </form>
      </DialogContent>
      {lines && (
        <ConfirmRateChangeDialog
          open={writes.confirmOpen}
          lines={lines}
          row={row}
          destIso={destIso}
          orgIso={orgIso}
          saving={writes.submitting}
          onBack={() => writes.setConfirmOpen(false)}
          onConfirm={writes.confirmChange}
          zone={zone}
          ui={ui}
          data-testid="ConfirmRateChangeDialog__51f9a2" />
      )}
    </Dialog>
  );
}

export default ManualRateDialog;
