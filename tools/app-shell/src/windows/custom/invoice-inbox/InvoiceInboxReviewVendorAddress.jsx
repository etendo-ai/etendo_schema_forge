import { useState } from 'react';
import { useUI, useLocaleSwitch } from '@/i18n';
import { Input } from '@/components/ui/input';
import { useCapabilitiesSafe } from '@/hooks/useCapabilitiesSafe.js';
import {
  BUILDING_NAME_MAX_LENGTH,
  BUILDING_NUMBER_MAX_LENGTH,
  STREET_NAME_MAX_LENGTH,
} from '@etendo-ai/app-shell-core/lib/locationAddress.js';
import { extractedCountry, vendorAddressMissingParts } from './invoiceInboxReviewModel.js';
import { countryDisplay, countryPickPatch, countryValueToStore, isCountryId, locationPatch } from './invoiceInboxCountry.js';
import { ReviewField } from './InvoiceInboxReviewParts.jsx';
import { EntityPicker } from './InvoiceInboxReviewPickers.jsx';
import { useCountryByName } from './useCountryIdByName.js';

/** The server refuses a city longer than 60 and a postal code longer than 10 characters (`invalid_value`). */
const CITY_MAX_LENGTH = 60;
const POSTAL_CODE_MAX_LENGTH = 10;

/** Whether the structured address (street, number, building name) is on: the `structured-address-for-sepa` capability. */
export function useStructuredAddress() {
  return useCapabilitiesSafe()?.structuredAddressForSepa === true;
}

/**
 * ETP-6361 — the region of the new vendor's address, as in the Contacts location editor: an optional picker over the
 * regions of the chosen country, disabled ("Select a country first") until the country is known. Cleared with its X.
 */
function RegionField({ apiBaseUrl, editable, readOnly, countryId, regionId, regionLabel, onPick, onClear }) {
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
        onPick={onPick}
        onClear={onClear}
        data-testid="EntityPicker__region" />
    );
  }
  return (
    <ReviewField
      className="min-w-[120px] sm:max-w-[50%]"
      label={ui('regionLabel')}
      value={regionLabel}
      readOnly={readOnly}
      testId="invoice-inbox-review-vendor-new-region-field"
      control={control}
      data-testid="ReviewField__region" />
  );
}

/** The country picker of the new vendor: it saves the country's ISO code, and hands its id to the region picker. */
function CountryField({ apiBaseUrl, editable, readOnly, country, countryKey, onPick, invalid = false }) {
  const ui = useUI();
  return (
    <ReviewField
      className="min-w-[120px] flex-[1_1_120px]"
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

/** Street plus, under it, Number and Building name: the structured address of the Contacts location editor. */
function StructuredStreet({ field, parts }) {
  const ui = useUI();
  return (
    <>
      <div className="grid grid-cols-[minmax(96px,160px)_minmax(0,1fr)] gap-3">
        {field('taxId', ui('invoiceInboxReviewFieldTaxId'), { testSuffix: 'taxid' })}
        {field('address', ui('streetNameLabel'), {
          required: true,
          invalid: parts.street,
          error: parts.street ? ui('invoiceInboxReviewAddressStreetRequired') : null,
          maxLength: STREET_NAME_MAX_LENGTH,
        })}
      </div>
      <div className="grid grid-cols-[minmax(96px,160px)_minmax(0,1fr)] gap-3" data-testid="invoice-inbox-review-vendor-new-building-row">
        {field('buildingNumber', ui('buildingNumberLabel'), {
          testSuffix: 'buildingnumber',
          maxLength: BUILDING_NUMBER_MAX_LENGTH,
          placeholder: ui('buildingNumberEmptyPlaceholder'),
        })}
        {field('buildingName', ui('buildingNameLabel'), {
          testSuffix: 'buildingname',
          maxLength: BUILDING_NAME_MAX_LENGTH,
        })}
      </div>
    </>
  );
}

/** The flat layout (flag off): tax id and the single address line. */
function FlatStreet({ field }) {
  const ui = useUI();
  return (
    <div className="grid grid-cols-[minmax(96px,160px)_minmax(0,1fr)] gap-3">
      {field('taxId', ui('invoiceInboxReviewFieldTaxId'), { testSuffix: 'taxid' })}
      {field('address', ui('invoiceInboxReviewFieldAddress'), { maxLength: STREET_NAME_MAX_LENGTH })}
    </div>
  );
}

/**
 * ETP-6361 — the address block of the new-vendor form, mirroring the Contacts location editor
 * (`LocationEditorModal`). With `capabilities.structuredAddressForSepa` the first line is "Calle" (required, with the
 * city and the country) and a row under it takes Número and Nombre del edificio (optional, the editor's caps); without
 * the flag the flat "Dirección" layout stays. Región (optional) is shown in both. Changing the country clears the region.
 *
 * `field(key, label, extra)` builds one autosaving text field of the form (the parent owns the editor); `onEditLocation(fields)`
 * saves the country and the region as ONE `newVendor` patch.
 *
 * @param {{field: Function, extracted: object, missing: Set<string>, editable: boolean, readOnly: boolean,
 *   apiBaseUrl: string, onEditLocation: (fields: {countryName?: string, region?: string}) => void}} props
 */
export default function NewVendorAddress({ field, extracted, missing, detail = null, editable, readOnly, apiBaseUrl, onEditLocation }) {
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
  const countryId = pickedNow?.id ?? found.id;
  // The selector's label (its language), else the browser's name of the country in the UI language, else the text.
  const country = pickedNow?.label || found.label || countryDisplay(countryText, locale);
  const regionId = String(extracted.region ?? '');
  const parts = vendorAddressMissingParts(extracted, missing, structured, detail);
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
  return (
    <>
      {structured
        ? <StructuredStreet field={field} parts={parts} data-testid="StructuredStreet__3b4318" />
        : <FlatStreet field={field} data-testid="FlatStreet__3b4318" />}
      {/* Postal code | city | country wrap onto a second row when the pane is too narrow for the three. */}
      <div className="flex flex-wrap gap-3">
        {field('postalCode', ui('invoiceInboxReviewFieldPostalCode'), {
          testSuffix: 'postalcode',
          className: 'min-w-[96px] flex-[1_1_96px]',
          maxLength: POSTAL_CODE_MAX_LENGTH,
          // DEFENSIVE: the backend never requires the postal code today, so `parts.postal` stays false (its message key is kept for it).
          invalid: parts.postal,
          error: parts.postal ? ui('invoiceInboxReviewAddressPostalRequired') : null,
        })}
        {field('city', ui('invoiceInboxReviewFieldCity'), {
          className: 'min-w-[120px] flex-[2_1_120px]',
          maxLength: CITY_MAX_LENGTH,
          required: structured,
          invalid: structured && parts.city,
          error: structured && parts.city ? ui('invoiceInboxReviewAddressCityRequired') : null,
        })}
        <CountryField
          apiBaseUrl={apiBaseUrl}
          editable={editable}
          readOnly={readOnly}
          country={country}
          countryKey={countryId ?? `name:${countryText}`}
          invalid={parts.country}
          onPick={pickCountry}
          data-testid="CountryField__3b4318" />
      </div>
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
        data-testid="RegionField__3b4318" />
    </>
  );
}
