import { useState } from 'react';
import { BuildingsIcon, MagnifyingGlassIcon, UserPlusIcon } from '@phosphor-icons/react';
import { useUI } from '@/i18n';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatGroupedNumber } from '@/lib/formatCurrency.js';
import {
  buildOp, candidateSimilarity, extractedCountry, joinMeta, MAX_TEXT, vendorSimilarityPick, vendorView,
} from './invoiceInboxReviewModel.js';
import {
  AiChip, FieldError, OptionRow, ReviewField, ReviewTag, SectionTitle,
} from './InvoiceInboxReviewParts.jsx';
import { CommitInput } from './InvoiceInboxReviewInputs.jsx';
import { EntityPicker, VendorSelect } from './InvoiceInboxReviewPickers.jsx';
import { useReviewEditor } from './useInvoiceInboxReviewEditor.js';
import NewVendorAddress from './InvoiceInboxReviewVendorAddress.jsx';
import TaxIdKeyField from './InvoiceInboxReviewTaxIdKey.jsx';
import { countryIso, isCountryId } from './invoiceInboxCountry.js';

const NONE_VALUE = '__none__';
/** `matchedBy` of a linked vendor → `genericLabels` key. */
const MATCHED_BY_KEYS = Object.freeze({
  taxId: 'invoiceInboxReviewVendorLinkedByTaxId',
  name: 'invoiceInboxReviewVendorLinkedByName',
  manual: 'invoiceInboxReviewVendorLinkedManual',
});

let opSequence = 0;
/** A key no other operation shares: vendor resolutions never coalesce in the write queue. */
function uniqueKey(prefix) {
  opSequence += 1;
  return `${prefix}:${opSequence}`;
}

/** A ghost button. Without the panel's editor (a section rendered on its own) it is inert. */
function GhostButton({ label, testId, icon = null, onClick, editable }) {
  const ui = useUI();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-disabled={!editable || undefined}
      title={editable ? undefined : ui('invoiceInboxRowActionSoon', { action: label })}
      className={`flex-none ${editable ? '' : 'cursor-not-allowed opacity-60'}`}
      onClick={editable ? onClick : (event) => event.preventDefault()}
      data-testid={testId}>
      {icon}
      {label}
    </Button>
  );
}

/** Choosing / creating, as operations. `hint` is the display copy of the picked vendor. */
function useVendorActions() {
  const editor = useReviewEditor();
  return {
    editor,
    select: (id, hint) => editor.commit(uniqueKey('vendor'), buildOp.selectVendor(id), hint),
    createNew: () => editor.commit(uniqueKey('vendor'), buildOp.newVendor()),
    editField: (field, value) => editor.commit(`vendor:field:${field}`, buildOp.newVendor({ [field]: value })),
    // Country and region are ONE patch under ONE key: the server checks a region against the country of the same patch, and a
    // write queue that keeps one slot per key would otherwise replay a region before the country it belongs to (ETP-6361).
    editLocation: (fields) => editor.commit('vendor:field:location', buildOp.newVendor(fields)),
    // ETP-6843: the address of the document that will be created on a linked vendor without one (the same fields, its own op and keys).
    editAddressField: (field, value) => editor.commit(`vendor:address:field:${field}`, buildOp.linkedVendorAddress({ [field]: value })),
    editAddressLocation: (fields) => editor.commit('vendor:address:location', buildOp.linkedVendorAddress(fields)),
  };
}

/** The search similarity of a vendor candidate ("78 %"), nothing when it has none (an ambiguous tax id has no score). */
function VendorCandidateSimilarity({ candidate }) {
  const ui = useUI();
  const similarity = candidateSimilarity(candidate);
  if (similarity == null) return null;
  return (
    <span className="block text-[11px] text-muted-foreground" data-testid={`invoice-inbox-review-vendor-candidate-${candidate.id}-similarity`}>
      {ui('invoiceInboxReviewCandidateSimilarity', { similarity: formatGroupedNumber(similarity, { maximumFractionDigits: 0 }) })}
    </span>
  );
}

/** The radios of the candidates plus "none · create new"; `checkedId` / `noneChecked` say what is committed. */
function CandidateRadios({ view, readOnly, checkedId = null, noneChecked = false, onSelect }) {
  const ui = useUI();
  const { candidates } = view;
  // Flagged lists: only the `probable` candidate is tagged. Legacy lists (no candidate carries the key,
  // stored before the flag existed) keep the tag on the first one. None probable: "none" goes first.
  const flagged = candidates.some((candidate) => candidate && 'probable' in candidate);
  const noneFirst = flagged && candidates.length > 0 && !candidates.some((candidate) => candidate?.probable === true);
  const noneOption = (
    <OptionRow
      value={NONE_VALUE}
      checked={noneChecked}
      onSelect={onSelect}
      readOnly={readOnly}
      testId="invoice-inbox-review-vendor-none-option"
      data-testid="OptionRow__3b4318">
      <span className="block text-sm font-medium text-primary">{ui('invoiceInboxReviewVendorCreateNew')}</span>
    </OptionRow>
  );
  return (
    <div className="flex flex-col gap-2" role="radiogroup" aria-label={ui('invoiceInboxReviewSectionVendor')}>
      {noneFirst && noneOption}
      {candidates.map((candidate, position) => {
        const likely = flagged ? candidate.probable === true : position === 0;
        return (
        <OptionRow
          key={candidate.id}
          value={candidate.id}
          checked={checkedId === candidate.id}
          onSelect={onSelect}
          readOnly={readOnly}
          testId={`invoice-inbox-review-vendor-candidate-${candidate.id}`}
          badge={likely
            ? <ReviewTag
            tone="info"
            label={ui('invoiceInboxReviewMostLikely')}
            testId={`invoice-inbox-review-vendor-likely-${candidate.id}`}
            data-testid="ReviewTag__3b4318" />
            : null}
          data-testid="OptionRow__3b4318">
          <span className="block truncate text-sm font-semibold">{candidate.name}</span>
          <span className="block truncate tabular-nums text-xs text-muted-foreground">
            {joinMeta([candidate.taxId, candidate.city])}
          </span>
          <VendorCandidateSimilarity candidate={candidate} data-testid="VendorCandidateSimilarity__3b4318" />
        </OptionRow>
        );
      })}
      {!noneFirst && noneOption}
    </div>
  );
}

/** The search over the Etendo vendors (`purchase-invoice` selector); picking one links it. */
function VendorSearch({ view, apiBaseUrl, actions }) {
  const ui = useUI();
  return (
    <div data-testid="invoice-inbox-review-vendor-search">
      <EntityPicker
        kind="vendor"
        apiBaseUrl={apiBaseUrl}
        value={view.state === 'linked' ? view.vendor.id : null}
        label={view.state === 'linked' ? view.name : ''}
        placeholder={ui('invoiceInboxReviewVendorNoneHint')}
        fieldKey="inbox-vendor"
        onPick={({ id, name, option }) => {
          if (view.state === 'linked' && view.vendor.id === id) return;
          actions.select(id, { name, taxId: option?.taxId, city: option?.city });
        }}
        data-testid="EntityPicker__vendor" />
    </div>
  );
}

/** What a radio click does: the candidate is selected, "none" creates the vendor from the extracted data. */
function radioHandler(view, actions) {
  return (value) => {
    if (value === NONE_VALUE) {
      if (view.state !== 'new') actions.createNew();
      return;
    }
    const candidate = view.candidates.find((item) => item.id === value);
    if (!candidate || (view.state === 'linked' && view.vendor.id === candidate.id)) return;
    actions.select(candidate.id, { name: candidate.name, taxId: candidate.taxId, city: candidate.city });
  };
}

/**
 * The tag of a linked vendor: how it was matched. A vendor the server chose by name similarity (ETP-6361) carries the
 * "Chosen by Copilot · N %" chip, the style of the product's; every other match keeps its green tag.
 */
function LinkedVendorTag({ view, pick }) {
  const ui = useUI();
  if (view.vendor.matchedBy === 'similarity') {
    const label = pick?.similarity == null
      ? ui('invoiceInboxReviewVendorLinkedBySimilarity')
      : ui('invoiceInboxReviewVendorLinkedBySimilarityPct', {
        similarity: formatGroupedNumber(pick.similarity, { maximumFractionDigits: 0 }),
      });
    return <AiChip label={label} testId="invoice-inbox-review-vendor-matched-by" data-testid="AiChip__vendor-similarity" />;
  }
  const matchedKey = MATCHED_BY_KEYS[view.vendor.matchedBy];
  if (!matchedKey) return null;
  return (
    <ReviewTag
      tone="success"
      label={ui(matchedKey)}
      testId="invoice-inbox-review-vendor-matched-by"
      data-testid="ReviewTag__3b4318" />
  );
}

/** "N other probable vendors", under the chosen one while the candidates are collapsed. */
function OtherProbableVendors({ count }) {
  const ui = useUI();
  if (count <= 0) return null;
  return (
    <p className="truncate text-xs text-muted-foreground" data-testid="invoice-inbox-review-vendor-others">
      {count === 1
        ? ui('invoiceInboxReviewVendorOthersProbableOne')
        : ui('invoiceInboxReviewVendorOthersProbable', { count })}
    </p>
  );
}

/** The panel under a linked vendor: the vendor search and the candidates (the candidates first for a similarity choice). */
function LinkedVendorPanel({ view, pick, apiBaseUrl, actions }) {
  const ui = useUI();
  const search = <VendorSearch view={view} apiBaseUrl={apiBaseUrl} actions={actions} data-testid="VendorSearch__3b4318" />;
  const radios = view.candidates.length > 0 && (
    <CandidateRadios
      view={view}
      readOnly={false}
      checkedId={view.vendor.id}
      onSelect={radioHandler(view, actions)}
      data-testid="CandidateRadios__3b4318" />
  );
  // With candidates the "none · create new" radio already creates; without them the panel offers "+ Crear proveedor" (ETP-6361).
  const create = view.candidates.length === 0 && (
    <div>
      <GhostButton
        label={ui('invoiceInboxReviewVendorCreateEntry')}
        testId="invoice-inbox-review-vendor-change-create"
        editable
        onClick={actions.createNew}
        data-testid="GhostButton__change-create" />
    </div>
  );
  return (
    <div className="flex flex-col gap-2" data-testid="invoice-inbox-review-vendor-change-panel">
      {pick ? <>{radios}{search}</> : <>{search}{radios}{create}</>}
    </div>
  );
}

/**
 * ETP-6843 (CP-01) — a vendor that EXISTS in Etendo but has no address at all, while the document printed one
 * (`vendor.addressCreatable`): the person reviews that address here, pre-filled from `addressDraft`, with the same form
 * as a new vendor's (`NewVendorAddress`: street / number / building or the flat lines, postal code, city, country, region,
 * structured or plain depending on the flag), and it is created on the vendor's record when the invoice is confirmed.
 * Edits go as `linkedVendorAddress` operations. The tax id shown in the form is the vendor's own and read only.
 */
function LinkedVendorAddress({ view, missing, readOnly, apiBaseUrl, actions }) {
  const ui = useUI();
  const editable = Boolean(actions.editor) && !readOnly;
  const draft = view.addressDraft;
  const fieldActions = { editor: actions.editor, editField: actions.editAddressField };
  const field = (key, label, extra = {}) => {
    const own = key === 'taxId';
    return (
      <NewVendorField
        field={key}
        label={label}
        testId={`invoice-inbox-review-vendor-address-${extra.testSuffix ?? key.toLowerCase()}`}
        actions={fieldActions}
        {...extra}
        value={own ? view.taxId : draft[key]}
        readOnly={readOnly || own}
        data-testid="NewVendorField__linked-address" />
    );
  };
  return (
    <div
      className="flex flex-col gap-3 rounded-xl border border-border bg-muted/50 p-3.5"
      data-testid="invoice-inbox-review-vendor-address">
      <p className="text-[13px] leading-normal text-muted-foreground [overflow-wrap:anywhere]" data-testid="invoice-inbox-review-vendor-address-note">
        {ui('invoiceInboxReviewVendorAddressCreateNote')}
      </p>
      <NewVendorAddress
        field={field}
        extracted={draft}
        missing={missing}
        detail={view.addressDetail}
        editable={editable}
        readOnly={readOnly}
        apiBaseUrl={apiBaseUrl}
        onEditLocation={actions.editAddressLocation}
        data-testid="NewVendorAddress__linked" />
    </div>
  );
}

/**
 * A linked vendor: the card (name, meta, how it matched, "Cambiar") and, under it, the search and the candidates. A vendor
 * the server chose by name similarity (ETP-6361) starts with its candidate list EXPANDED when the best similarity is 70-80
 * and COLLAPSED (with how many other probables there are) above 80; the user's toggle wins over that default.
 */
function LinkedVendor({ view, missing, readOnly, apiBaseUrl }) {
  const ui = useUI();
  const actions = useVendorActions();
  const editable = Boolean(actions.editor) && !readOnly;
  const pick = vendorSimilarityPick(view);
  const [toggled, setToggled] = useState(null);
  const open = toggled ?? Boolean(pick?.expanded);
  const meta = joinMeta([view.taxId, view.city]);
  return (
    <div className="flex flex-col gap-2">
      <div
        className="flex items-center gap-3 rounded-xl border border-border p-3"
        data-testid="invoice-inbox-review-vendor-linked">
        <span className="flex h-9 w-9 flex-none items-center justify-center rounded-[9px] bg-muted text-muted-foreground">
          <BuildingsIcon className="h-[18px] w-[18px]" aria-hidden="true" data-testid="Building2__review-vendor" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold" data-testid="invoice-inbox-review-vendor-name">{view.name}</p>
          {meta && (
            <p className="truncate tabular-nums text-xs text-muted-foreground" data-testid="invoice-inbox-review-vendor-meta">
              {meta}
            </p>
          )}
          {pick && !open && <OtherProbableVendors count={pick.others} data-testid="OtherProbableVendors__3b4318" />}
        </div>
        <LinkedVendorTag view={view} pick={pick} data-testid="LinkedVendorTag__3b4318" />
        <GhostButton
          label={ui('invoiceInboxReviewVendorChange')}
          testId="invoice-inbox-review-vendor-change"
          editable={editable}
          onClick={() => setToggled(!open)}
          data-testid="GhostButton__3b4318" />
      </div>
      {editable && open && (
        <LinkedVendorPanel view={view} pick={pick} apiBaseUrl={apiBaseUrl} actions={actions} data-testid="LinkedVendorPanel__3b4318" />
      )}
      {view.addressCreatable && (
        <LinkedVendorAddress
          view={view}
          missing={missing}
          readOnly={readOnly}
          apiBaseUrl={apiBaseUrl}
          actions={actions}
          data-testid="LinkedVendorAddress__3b4318" />
      )}
    </div>
  );
}

/** A confirmed or discarded document: the vendor as plain text. */
function PlainVendor({ view }) {
  const name = view.name || view.extracted.name || '';
  const taxId = view.taxId || view.extracted.taxId || '';
  return (
    <div data-testid="invoice-inbox-review-vendor-plain">
      <p className="text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]" data-testid="invoice-inbox-review-vendor-name">{name}</p>
      {taxId && (
        <p className="tabular-nums text-xs text-muted-foreground [overflow-wrap:anywhere]" data-testid="invoice-inbox-review-vendor-meta">{taxId}</p>
      )}
    </div>
  );
}

function AmbiguousVendor({ view, missing, readOnly, apiBaseUrl }) {
  const ui = useUI();
  const actions = useVendorActions();
  const editable = Boolean(actions.editor) && !readOnly;
  const { extracted, candidates } = view;
  return (
    <div className="flex flex-col gap-2" data-testid="invoice-inbox-review-vendor-ambiguous">
      <div className="flex flex-wrap items-center gap-2">
        <AiChip
          label={candidates.length === 1
            ? ui('invoiceInboxReviewVendorAmbiguousTitleOne')
            : ui('invoiceInboxReviewVendorAmbiguousTitle', { count: candidates.length })}
          testId="invoice-inbox-review-vendor-ambiguous-title"
          data-testid="AiChip__3b4318" />
        <span className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]" data-testid="invoice-inbox-review-vendor-in-document">
          {ui('invoiceInboxReviewVendorInDocument', { name: extracted.name ?? '' })}
          {!String(extracted.taxId ?? '').trim() && ui('invoiceInboxReviewVendorNoTaxId')}
        </span>
      </div>
      <CandidateRadios
        view={view}
        readOnly={!editable}
        onSelect={editable ? radioHandler(view, actions) : undefined}
        data-testid="CandidateRadios__3b4318" />
      {editable && <VendorSearch view={view} apiBaseUrl={apiBaseUrl} actions={actions} data-testid="VendorSearch__3b4318" />}
      {missing.has('vendor') && (
        <FieldError
          testId="invoice-inbox-review-vendor-error"
          data-testid="FieldError__3b4318">{ui('invoiceInboxReviewVendorPickError')}</FieldError>
      )}
    </div>
  );
}

/** One text field of the new vendor: autosaves a `newVendor` patch of that key. */
function NewVendorField({
  field, label, value, readOnly, required = false, invalid = false, error = null, testId, actions, className = '',
  maxLength = MAX_TEXT, placeholder = undefined,
}) {
  return (
    <ReviewField
      label={label}
      className={className}
      readOnly={readOnly}
      required={required}
      invalid={invalid}
      error={error}
      value={value}
      testId={testId}
      control={actions.editor && !readOnly ? (
        <CommitInput
          id={testId}
          value={value ?? ''}
          display={(text) => String(text ?? '')}
          maxLength={maxLength}
          placeholder={placeholder}
          invalid={invalid}
          onCommit={(text) => actions.editField(field, text)}
          testId={testId}
          data-testid="CommitInput__3b4318" />
      ) : null}
      data-testid="ReviewField__3b4318" />
  );
}

function NewVendor({ view, missing, readOnly, apiBaseUrl }) {
  const ui = useUI();
  const actions = useVendorActions();
  const editable = Boolean(actions.editor) && !readOnly;
  const [searching, setSearching] = useState(false);
  const { extracted } = view;
  // ETP-6843: the "Clave NIF País Residencia" is only EDITED here. A country pick sends the country alone: the server re-seeds
  // the key while it still equals the suggestion for the old values, and its answer carries the new `extracted.taxIdKey`.
  const pickTaxIdKey = (code) => actions.editField('taxIdKey', code);
  const country = extractedCountry(extracted);
  const countryCode = countryIso(country);
  // The vendor is read as Spanish when its country is blank, resolves to Spain, or is a printed text nobody recognises
  // (never a country stored by id: that one was picked and is not Spain, which always resolves to `ES`).
  const spanishCountry = !country || countryCode === 'ES' || (!countryCode && !isCountryId(country));
  const noName = missing.has('vendor') && !String(extracted.name ?? '').trim();
  const field = (key, label, extra = {}) => (
    <NewVendorField
      field={key}
      label={label}
      value={extracted[key]}
      readOnly={readOnly}
      testId={`invoice-inbox-review-vendor-new-${extra.testSuffix ?? key.toLowerCase()}`}
      actions={actions}
      {...extra}
      data-testid="NewVendorField__3b4318" />
  );
  // "Buscar existente" (ETP-6361): the data read from the document is hidden and only the vendor
  // selector stays, with "+ Crear proveedor" on top (back to the form below) and "Cancelar".
  if (editable && searching) {
    return (
      <div className="flex flex-col gap-1.5" data-testid="invoice-inbox-review-vendor-existing">
        <VendorSelect
          apiBaseUrl={apiBaseUrl}
          fieldKey="inbox-vendor-existing"
          onPick={({ id, name, option }) => actions.select(id, { name, taxId: option?.taxId, city: option?.city })}
          onCreate={() => setSearching(false)}
          data-testid="VendorSelect__existing" />
        <div>
          <GhostButton
            label={ui('cancel')}
            testId="invoice-inbox-review-vendor-search-cancel"
            editable
            onClick={() => setSearching(false)}
            data-testid="GhostButton__3b4318" />
        </div>
      </div>
    );
  }
  return (
    <div
      className="flex flex-col gap-3 rounded-xl border border-border bg-muted/50 p-3.5"
      data-testid="invoice-inbox-review-vendor-new">
      <div className="flex flex-wrap items-start gap-2.5">
        <UserPlusIcon className="mt-px h-[18px] w-[18px] flex-none text-primary" aria-hidden="true" data-testid="UserPlus__review-vendor" />
        <p className="min-w-[180px] flex-1 text-[13px] leading-normal text-muted-foreground [overflow-wrap:anywhere]" data-testid="invoice-inbox-review-vendor-new-hint">
          <b className="font-bold text-foreground" data-testid="invoice-inbox-review-vendor-new-title">
            {ui('invoiceInboxReviewVendorNewTitle')}.
          </b>
          {' '}
          {ui('invoiceInboxReviewVendorNewHint')}
        </p>
        <GhostButton
          label={ui('invoiceInboxReviewVendorSearchExisting')}
          testId="invoice-inbox-review-vendor-search-existing"
          icon={<MagnifyingGlassIcon className="h-3.5 w-3.5" aria-hidden="true" data-testid="Search__review-vendor" />}
          editable={editable}
          onClick={() => setSearching(true)}
          data-testid="GhostButton__3b4318" />
      </div>
      {field('name', ui('invoiceInboxReviewFieldName'), {
        required: true,
        invalid: noName,
        error: noName ? ui('invoiceInboxReviewVendorRequired') : null,
        testSuffix: 'name',
      })}
      <NewVendorAddress
        field={field}
        extracted={extracted}
        missing={missing}
        detail={view.addressDetail}
        editable={editable}
        readOnly={readOnly}
        apiBaseUrl={apiBaseUrl}
        onEditLocation={actions.editLocation}
        taxIdKeyRow={(
          <TaxIdKeyField
            value={view.taxIdKey}
            taxId={extracted.taxId}
            spanishCountry={spanishCountry}
            editable={editable}
            readOnly={readOnly}
            onChange={pickTaxIdKey}
            data-testid="TaxIdKeyField__3b4318" />
        )}
        data-testid="NewVendorAddress__3b4318" />
      <div className="grid grid-cols-2 gap-3">
        {field('email', ui('invoiceInboxReviewFieldEmail'))}
        {field('phone', ui('invoiceInboxReviewFieldPhone'))}
      </div>
    </div>
  );
}

function NoVendor({ view, missing, readOnly, apiBaseUrl }) {
  const ui = useUI();
  const actions = useVendorActions();
  const editable = Boolean(actions.editor) && !readOnly;
  const hasExtracted = Object.values(view.extracted).some((value) => String(value ?? '').trim());
  return (
    <div className="flex flex-col gap-2" data-testid="invoice-inbox-review-vendor-none">
      {editable ? (
        // ETP-6361 (QA D2): the same selector as "Buscar existente" (NIF · city sublines, "+ Crear proveedor" on top,
        // anchored to its field); it does not steal the focus when the panel opens on a document without vendor.
        <div data-testid="invoice-inbox-review-vendor-search">
          <VendorSelect
            apiBaseUrl={apiBaseUrl}
            fieldKey="inbox-vendor"
            autoFocus={false}
            onPick={({ id, name, option }) => actions.select(id, { name, taxId: option?.taxId, city: option?.city })}
            onCreate={actions.createNew}
            data-testid="VendorSelect__none" />
        </div>
      ) : (
        <Input
          readOnly
          aria-disabled="true"
          placeholder={ui('invoiceInboxReviewVendorNoneHint')}
          aria-invalid={missing.has('vendor') || undefined}
          className={missing.has('vendor') ? 'border-destructive' : undefined}
          data-testid="invoice-inbox-review-vendor-none-hint" />
      )}
      {editable && hasExtracted && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          onClick={actions.createNew}
          data-testid="invoice-inbox-review-vendor-create-new">
          <UserPlusIcon className="h-3.5 w-3.5" aria-hidden="true" data-testid="UserPlus__review-vendor-create" />
          {ui('invoiceInboxReviewVendorCreateNewButton')}
        </Button>
      )}
      {missing.has('vendor') && (
        <FieldError
          testId="invoice-inbox-review-vendor-error"
          data-testid="FieldError__3b4318">{ui('invoiceInboxReviewVendorRequired')}</FieldError>
      )}
    </div>
  );
}

/**
 * ETP-6050 F5/F6 — the "Proveedor" section, in its four states (`vendor.state`): linked (card with
 * the tag of how it was matched and "Cambiar", which opens the search and the candidates),
 * ambiguous (the AI chip, full-row candidates, "Ninguno · crear proveedor nuevo", the search, the
 * error while unresolved), new (block + the extracted data, all editable, the address STRUCTURED,
 * country by name with the Spain fallback — decision 8 — and "Buscar existente") and none (search,
 * or "crear nuevo" when data was extracted). Choosing and editing go through the panel's editor
 * (`selectVendor` / `newVendor`); nothing is created in Etendo until the confirm (ETP-6051).
 * `locked` (confirmed / discarded / not editable) shows the vendor as plain text.
 *
 * @param {{document: object, missing: Set<string>, readOnly?: boolean, locked?: boolean,
 *   apiBaseUrl?: string}} props
 */
export default function InvoiceInboxReviewVendor({
  document, missing, readOnly = true, locked = false, apiBaseUrl = '',
}) {
  const ui = useUI();
  const view = vendorView(document);
  const common = { view, missing, readOnly, apiBaseUrl };
  return (
    <section className="flex flex-col gap-3" data-testid="invoice-inbox-review-vendor" data-state={view.state}>
      <SectionTitle
        testId="invoice-inbox-review-vendor-title"
        data-testid="SectionTitle__3b4318">{ui('invoiceInboxReviewSectionVendor')}</SectionTitle>
      {locked && <PlainVendor view={view} data-testid="PlainVendor__3b4318" />}
      {!locked && view.state === 'linked' && <LinkedVendor {...common} data-testid="LinkedVendor__3b4318" />}
      {!locked && view.state === 'ambiguous' && <AmbiguousVendor {...common} data-testid="AmbiguousVendor__3b4318" />}
      {!locked && view.state === 'new' && <NewVendor {...common} data-testid="NewVendor__3b4318" />}
      {!locked && view.state === 'none' && <NoVendor {...common} data-testid="NoVendor__3b4318" />}
    </section>
  );
}
