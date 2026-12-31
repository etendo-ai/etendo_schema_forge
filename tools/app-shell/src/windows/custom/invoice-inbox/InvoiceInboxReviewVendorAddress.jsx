import { useState } from 'react';
import { useUI, useLocaleSwitch } from '@/i18n';
import { Input } from '@/components/ui/input';
import { useCapabilitiesSafe } from '@/hooks/useCapabilitiesSafe.js';
import {
  ADDRESS_LINE_MAX_LENGTH,
  BUILDING_NAME_MAX_LENGTH,
  BUILDING_NUMBER_MAX_LENGTH,
  STREET_NAME_MAX_LENGTH,
} from '@etendo-ai/app-shell-core/lib/locationAddress.js';
import { extractedCountry, vendorAddressMissingParts, vendorAddressTooLongParts } from './invoiceInboxReviewModel.js';
import { countryDisplay, countryPickPatch, countryValueToStore, isCountryId, locationPatch } from './invoiceInboxCountry.js';
import { ReviewField } from './InvoiceInboxReviewParts.jsx';
import { EntityPicker } from './InvoiceInboxReviewPickers.jsx';
import { useCountryByName } from './useCountryIdByName.js';

/** The server refuses a city longer than 60 and a postal code longer than 10 characters (`invalid_value`). */
const CITY_MAX_LENGTH = 60;
const POSTAL_CODE_MAX_LENGTH = 10;
/** The region list opens at least this wide (px) whatever its narrow trigger: names like SANTA CRUZ DE TENERIFE stay readable. */
const REGION_DROPDOWN_MIN_WIDTH = 240;

/** Whether the structured address (street, number, building name) is on: the `structured-address-for-sepa` capability. */
export function useStructuredAddress() {
  return useCapabilitiesSafe()?.structuredAddressForSepa === true;
}

/**
 * ETP-6361 — the region of the new vendor's address, as in the Contacts location editor: an optional picker over the
 * regions of the chosen country, disabled ("Select a country first") until the country is known. Cleared with its X.
 */
function RegionField({ apiBaseUrl, editable, readOnly, countryId, regionId, regionLabel, onPick, onClear, className = 'min-w-[120px] sm:max-w-[50%]', dropdownMinWidth = 0 }) {
  const ui = useUI();
  let control = null;
  if (editable && !countryId) {
    control = (
      <Input
        disabled
        readOnly
        value=""
        placeholder={ui('selectCountryFirst')}
        aria-label={ui('regionLabel')}
        data-testid="invoice-inbox-review-vendor-new-region" />
    );
  } else if (editable) {
    control = (
      <EntityPicker
        key={countryId}
        kind="region"
        apiBaseUrl={apiBaseUrl}
        value={regionId || null}
        label={regionLabel}
        params={{ C_Country_ID: countryId, country: countryId }}
        placeholder={ui('regionLabel')}
        searchPlaceholder={ui('regionSearchPlaceholder')}
        emptyLabel={ui('invoiceInboxReviewNoRegions')}
        fieldKey="inbox-vendor-region"
        dropdownMinWidth={dropdownMinWidth}
        onPick={onPick}
        onClear={onClear}
        data-testid="EntityPicker__region" />
    );
  }
  return (
    <ReviewField
      className={className}
      label={ui('regionLabel')}
      value={regionLabel}
      readOnly={readOnly}
      testId="invoice-inbox-review-vendor-new-region-field"
      control={control}
      data-testid="ReviewField__region" />
  );
}

/** The country picker of the new vendor: it saves the country's ISO code, and hands its id to the region picker. */
function CountryField({ apiBaseUrl, editable, readOnly, country, countryKey, onPick, invalid = false, className = 'min-w-[120px] flex-[1_1_120px]' }) {
  const ui = useUI();
  return (
    <ReviewField
      className={className}
      label={ui('invoiceInboxReviewFieldCountry')}
      value={country}
      readOnly={readOnly}
      invalid={invalid}
      error={invalid ? ui('invoiceInboxReviewAddressCountryRequired') : null}
      testId="invoice-inbox-review-vendor-new-country"
      control={editable ? (
        <EntityPicker
          kind="country"
          apiBaseUrl={apiBaseUrl}
          value={countryKey}
          label={country}
          placeholder={ui('invoiceInboxReviewFieldCountry')}
          fieldKey="inbox-vendor-country"
          onPick={onPick}
          data-testid="EntityPicker__country" />
      ) : null}
      data-testid="ReviewField__3b4318" />
  );
}

/**
 * ETP-6843 (CP-30b): the invalid flag and the inline "Máximo N caracteres (M)" of a text that overflows its column (a seeded
 * value; the input caps what is typed). `over` is `{length, max}` or null. Spread into a field's options.
 */
function tooLongProps(ui, over) {
  return over ? { invalid: true, error: ui('invoiceInboxReviewAddressTooLong', { max: over.max, length: over.length }) } : {};
}

/**
 * The street of a structured address: required (empty: the "Enter the street" message), otherwise capped at 60 (an
 * overflowing seeded value shows the counter message instead).
 */
function streetProps(ui, parts, tooLong) {
  const base = {
    required: true,
    invalid: parts.street,
    error: parts.street ? ui('invoiceInboxReviewAddressStreetRequired') : null,
    maxLength: STREET_NAME_MAX_LENGTH,
  };
  return { ...base, ...tooLongProps(ui, tooLong.address) };
}

/**
 * The tax id kind + the tax id and street + under them Number and Building name: the structured address of the Contacts
 * location editor. ETP-6843: `taxIdKeyRow` (the identification type) goes ABOVE the tax id / street row, so the type is
 * chosen before the number, and the address fields stay together.
 */
function StructuredStreet({ field, parts, tooLong, taxIdKeyRow = null }) {
  const ui = useUI();
  return (
    <>
      {taxIdKeyRow}
      <div className="grid grid-cols-[minmax(96px,160px)_minmax(0,1fr)] gap-3">
        {field('taxId', ui('invoiceInboxReviewFieldTaxId'), { testSuffix: 'taxid' })}
        {field('address', ui('streetNameLabel'), streetProps(ui, parts, tooLong))}
      </div>
      <div className="grid grid-cols-[minmax(96px,160px)_minmax(0,1fr)] gap-3" data-testid="invoice-inbox-review-vendor-new-building-row">
        {field('buildingNumber', ui('buildingNumberLabel'), {
          testSuffix: 'buildingnumber',
          maxLength: BUILDING_NUMBER_MAX_LENGTH,
          placeholder: ui('buildingNumberEmptyPlaceholder'),
          ...tooLongProps(ui, tooLong.buildingNumber),
        })}
        {field('buildingName', ui('buildingNameLabel'), {
          testSuffix: 'buildingname',
          maxLength: BUILDING_NAME_MAX_LENGTH,
          ...tooLongProps(ui, tooLong.buildingName),
        })}
      </div>
    </>
  );
}

/**
 * The flat layout (flag off): tax id + "Primera línea" (the single address line), then, under it, "Segunda línea" (optional,
 * `C_Location.ADDRESS2`, 60) beside the postal code. `postalField` is the form's postal code field, built by the caller.
 */
function FlatStreet({ field, postalField, tooLong, taxIdKeyRow = null }) {
  const ui = useUI();
  return (
    <>
      {taxIdKeyRow}
      <div className="grid grid-cols-[minmax(96px,160px)_minmax(0,1fr)] gap-3">
        {field('taxId', ui('invoiceInboxReviewFieldTaxId'), { testSuffix: 'taxid' })}
        {field('address', ui('invoiceInboxReviewFieldAddress'), { maxLength: STREET_NAME_MAX_LENGTH, ...tooLongProps(ui, tooLong.address) })}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-3" data-testid="invoice-inbox-review-vendor-new-address2-row">
        {field('address2', ui('invoiceInboxReviewFieldAddress2'), { maxLength: ADDRESS_LINE_MAX_LENGTH, ...tooLongProps(ui, tooLong.address2) })}
        {postalField()}
      </div>
    </>
  );
}

/**
 * ETP-6361 — the address block of the new-vendor form, mirroring the Contacts location editor
 * (`LocationEditorModal`). With `capabilities.structuredAddressForSepa` the first line is "Calle" (required, with the
 * city and the country) and a row under it takes Número and Nombre del edificio (optional, the editor's caps); without
 * the flag the flat layout stays: "Primera línea" next to the tax id, then "Segunda línea" (optional) beside the postal code, then
 * city, country and region. Región (optional) is shown in both. Changing the country clears the region.
 *
 * `field(key, label, extra)` builds one autosaving text field of the form (the parent owns the editor); `onEditLocation(fields)`
 * saves the country and the region as ONE `newVendor` patch.
 *
 * ETP-6843: `taxIdKeyRow` (optional node) is the new vendor's "Clave NIF País Residencia", drawn ABOVE the tax id
 * + street row (the type of identification before the number). A country pick sends the country alone; the server re-seeds the key and its answer carries it.
 *
 * @param {{field: Function, extracted: object, missing: Set<string>, editable: boolean, readOnly: boolean,
 *   apiBaseUrl: string, onEditLocation: (fields: {countryName?: string, region?: string}) => void,
 *   taxIdKeyRow?: import('react').ReactNode}} props
 */
export default function NewVendorAddress({ field, extracted, missing, detail = null, editable, readOnly, apiBaseUrl, onEditLocation, taxIdKeyRow = null }) {
  const ui = useUI();
  const { locale } = useLocaleSwitch();
  const structured = useStructuredAddress();
  const [picked, setPicked] = useState(null);
  const [regionLabel, setRegionLabel] = useState('');
  const stored = extractedCountry(extracted);
  const countryText = stored || ui('invoiceInboxReviewCountryDefault');
  // What the user picked holds only while the stored country is still the one it saved.
  const pickedNow = picked && picked.value === stored ? picked : null;
  // A country stored by id has no name the browser knows: its label always comes from the selector, even read only.
  const lookUp = (editable || isCountryId(countryText)) && !pickedNow;
  const found = useCountryByName({ apiBaseUrl, name: countryText, locale, enabled: lookUp });
  const parts = vendorAddressMissingParts(extracted, missing, structured, detail);
  // ETP-6843: the server lists the country as missing while the stored text is not one it resolves (a printed "UK", a name
  // of no country), even when the browser reads that text as a country. It is then NOT the vendor's country: show it as
  // not chosen (placeholder, no tick, region disabled) so the person picks it, instead of a name that looks selected.
  const unresolved = editable && parts.country && !pickedNow;
  const countryId = unresolved ? undefined : (pickedNow?.id ?? found.id);
  // The selector's label (its language), else the browser's name of the country in the UI language, else the text.
  const country = unresolved ? '' : (pickedNow?.label || found.label || countryDisplay(countryText, locale));
  const regionId = String(extracted.region ?? '');
  // ETP-6843 (CP-30b): the texts longer than their column; they also block the confirm (`withLocalAddressBlocker`).
  const tooLong = vendorAddressTooLongParts(extracted, structured);
  const pickCountry = ({ id, name }) => {
    const value = countryValueToStore(name, id);
    const patch = countryPickPatch({ value, stored, regionId, same: id === countryId });
    if (!patch) return;
    setPicked({ id, label: name, value });
    setRegionLabel('');
    onEditLocation(patch);
  };
  // The region travels with its country in ONE patch, so the server validates it against that country and a queued older write
  // can never replay the region before it.
  const pickRegion = ({ id, name }) => {
    setRegionLabel(name);
    onEditLocation(locationPatch(stored, id));
  };
  const postalField = (extra) => field('postalCode', ui('invoiceInboxReviewFieldPostalCode'), {
    testSuffix: 'postalcode',
    maxLength: POSTAL_CODE_MAX_LENGTH,
    // DEFENSIVE: the backend never requires the postal code today, so `parts.postal` stays false (its message key is kept for it).
    invalid: parts.postal,
    error: parts.postal ? ui('invoiceInboxReviewAddressPostalRequired') : null,
    ...extra,
  });
  const cityField = (extra) => field('city', ui('invoiceInboxReviewFieldCity'), {
    maxLength: CITY_MAX_LENGTH,
    required: structured,
    invalid: structured && parts.city,
    error: structured && parts.city ? ui('invoiceInboxReviewAddressCityRequired') : null,
    ...extra,
  });
  const countryField = (extra) => (
    <CountryField
      apiBaseUrl={apiBaseUrl}
      editable={editable}
      readOnly={readOnly}
      country={country}
      // Not chosen: an EMPTY value, so the picker shows its placeholder input (a non-empty one renders a chip).
      countryKey={unresolved ? '' : (countryId ?? `name:${countryText}`)}
      invalid={parts.country}
      onPick={pickCountry}
      data-testid="CountryField__3b4318"
      {...extra} />
  );
  const regionField = (extra) => (
    <RegionField
      apiBaseUrl={apiBaseUrl}
      editable={editable}
      readOnly={readOnly}
      countryId={countryId}
      regionId={regionId}
      regionLabel={regionId ? (regionLabel || String(extracted.regionName ?? '')) : ''}
      onPick={pickRegion}
      onClear={() => {
        setRegionLabel('');
        onEditLocation(locationPatch(stored, ''));
      }}
      data-testid="RegionField__3b4318"
      {...extra} />
  );
  // The locality row, in tab order: with the flag on, postal code | city | country | region; with it off the postal code sits beside
  // "Segunda línea" (see `FlatStreet`), so the row is city | country | region. Two groups (the region's options depend on the
  // country), so a narrow pane wraps cleanly into "postal code + city" (flag off: "city") over "country + region" (group A
  // needs 258px, group B 300px: they share a row from 570px; flag off, group A shrinks to 140px: from 452px).
  return (
    <>
      {structured
        ? <StructuredStreet field={field} parts={parts} tooLong={tooLong} taxIdKeyRow={taxIdKeyRow} data-testid="StructuredStreet__3b4318" />
        : <FlatStreet field={field} postalField={postalField} tooLong={tooLong} taxIdKeyRow={taxIdKeyRow} data-testid="FlatStreet__3b4318" />}
      <div className="flex flex-wrap gap-3" data-testid="invoice-inbox-review-vendor-new-locality-row">
        <div
          className={structured
            ? 'grid min-w-0 flex-[1000_1_258px] grid-cols-[96px_minmax(0,1fr)] gap-3'
            : 'min-w-0 flex-[1000_1_140px]'}
          data-testid="invoice-inbox-review-vendor-new-locality-city-group">
          {structured && postalField()}
          {cityField()}
        </div>
        <div
          className="grid min-w-0 flex-[1_1_300px] grid-cols-[118px_minmax(0,1fr)] gap-3"
          data-testid="invoice-inbox-review-vendor-new-locality-region-group">
          {countryField({ className: 'min-w-0' })}
          {regionField({ className: 'min-w-0', dropdownMinWidth: REGION_DROPDOWN_MIN_WIDTH })}
        </div>
      </div>
    </>
  );
}
