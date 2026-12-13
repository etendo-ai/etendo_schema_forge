import { useState } from 'react';
import { useUI } from '@/i18n';
import { Input } from '@/components/ui/input';
import { useCapabilitiesSafe } from '@/hooks/useCapabilitiesSafe.js';
import {
  BUILDING_NAME_MAX_LENGTH,
  BUILDING_NUMBER_MAX_LENGTH,
  STREET_NAME_MAX_LENGTH,
} from '@etendo-ai/app-shell-core/lib/locationAddress.js';
import { extractedCountry } from './invoiceInboxReviewModel.js';
import { ReviewField } from './InvoiceInboxReviewParts.jsx';
import { EntityPicker } from './InvoiceInboxReviewPickers.jsx';
import { useCountryIdByName } from './useCountryIdByName.js';

/** Whether the structured address (street, number, building name) is on: the `structured-address-for-sepa` capability. */
export function useStructuredAddress() {
  return useCapabilitiesSafe()?.structuredAddressForSepa === true;
}

/** A required address field the confirm reported as missing (`vendorAddress` blocker) and that is still empty. */
function emptyRequired(missing, value) {
  return missing.has('vendorAddress') && !String(value ?? '').trim();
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

/** The country picker of the new vendor: it saves the country NAME, and hands its id to the region picker. */
function CountryField({ apiBaseUrl, editable, readOnly, country, countryKey, onPick }) {
  const ui = useUI();
  return (
    <ReviewField
      className="min-w-[120px] flex-[1_1_120px]"
      label={ui('invoiceInboxReviewFieldCountry')}
      value={country}
      readOnly={readOnly}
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
function StructuredStreet({ field, extracted, missing }) {
  const ui = useUI();
  return (
    <>
      <div className="grid grid-cols-[minmax(96px,160px)_minmax(0,1fr)] gap-3">
        {field('taxId', ui('invoiceInboxReviewFieldTaxId'), { testSuffix: 'taxid' })}
        {field('address', ui('streetNameLabel'), {
          required: true,
          invalid: emptyRequired(missing, extracted.address),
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
      {field('address', ui('invoiceInboxReviewFieldAddress'))}
    </div>
  );
}

/**
 * ETP-6361 — the address block of the new-vendor form, mirroring the Contacts location editor
 * (`LocationEditorModal`). With `capabilities.structuredAddressForSepa` the first line is "Calle" (required, with the
 * city and the country) and a row under it takes Número and Nombre del edificio (optional, the editor's caps); without
 * the flag the flat "Dirección" layout stays. Región (optional) is shown in both. Changing the country clears the region.
 *
 * `field(key, label, extra)` builds one autosaving text field of the form (the parent owns the editor); `onEdit(key, value)`
 * saves one key of the new vendor.
 *
 * @param {{field: Function, extracted: object, missing: Set<string>, editable: boolean, readOnly: boolean,
 *   apiBaseUrl: string, onEdit: (key: string, value: string) => void}} props
 */
export default function NewVendorAddress({ field, extracted, missing, editable, readOnly, apiBaseUrl, onEdit }) {
  const ui = useUI();
  const structured = useStructuredAddress();
  const [pickedCountryId, setPickedCountryId] = useState(null);
  const [regionLabel, setRegionLabel] = useState('');
  const typedCountry = String(extracted.countryName ?? '').trim();
  const country = extractedCountry(extracted) || ui('invoiceInboxReviewCountryDefault');
  const lookedUpId = useCountryIdByName({ apiBaseUrl, name: country, enabled: editable && pickedCountryId == null });
  const countryId = pickedCountryId ?? lookedUpId;
  const regionId = String(extracted.region ?? '');
  const pickCountry = ({ id, name }) => {
    setPickedCountryId(id);
    setRegionLabel('');
    // A region belongs to its country: the old one is cleared (only written when there was one).
    if (regionId) onEdit('region', '');
    onEdit('countryName', name);
  };
  return (
    <>
      {structured
        ? <StructuredStreet field={field} extracted={extracted} missing={missing} data-testid="StructuredStreet__3b4318" />
        : <FlatStreet field={field} data-testid="FlatStreet__3b4318" />}
      {/* Postal code | city | country wrap onto a second row when the pane is too narrow for the three. */}
      <div className="flex flex-wrap gap-3">
        {field('postalCode', ui('invoiceInboxReviewFieldPostalCode'), { testSuffix: 'postalcode', className: 'min-w-[96px] flex-[1_1_96px]' })}
        {field('city', ui('invoiceInboxReviewFieldCity'), {
          className: 'min-w-[120px] flex-[2_1_120px]',
          required: structured,
          invalid: structured && emptyRequired(missing, extracted.city),
        })}
        <CountryField
          apiBaseUrl={apiBaseUrl}
          editable={editable}
          readOnly={readOnly}
          country={country}
          countryKey={pickedCountryId ?? `name:${typedCountry || 'default'}`}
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
        onPick={({ id, name }) => {
          setRegionLabel(name);
          onEdit('region', id);
        }}
        onClear={() => {
          setRegionLabel('');
          onEdit('region', '');
        }}
        data-testid="RegionField__3b4318" />
    </>
  );
}
