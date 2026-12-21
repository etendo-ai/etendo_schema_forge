import { useEffect, useMemo, useRef, useState } from 'react';
import { MagnifyingGlassIcon } from '@phosphor-icons/react';
import { useUI } from '@/i18n';
import { InlineSearchCombo } from '@/components/contract-ui/InlineSearchCombo.jsx';
import { CreatableSearchSelect } from '@/components/contract-ui/CreatableSearchSelect.jsx';
import ProductSearchDrawer from '@/components/contract-ui/ProductSearchDrawer.jsx';
import { buildLineSelectorContext } from '@/lib/selectorContext.js';
import { deriveSelectorUrl } from '@/components/copilot/ocr/ocrQuery.js';
import { joinMeta } from './invoiceInboxReviewModel.js';

/**
 * The selectors the panel searches (plan 9.1): the purchase-invoice vendor and line product
 * selectors (what the single-invoice OCR flow uses, `ocrDocTypes.js`), the product spec's
 * category and unit selectors, and the contacts' country selector. A search is always a selector
 * `q` (never a raw `_neoWhere`, which the production WAF blocks).
 */
const PURCHASE_INVOICE = 'purchase-invoice';
export const PICKER_SELECTORS = Object.freeze({
  vendor: { spec: PURCHASE_INVOICE, entity: 'header', column: 'C_BPartner_ID', params: { isSOTrx: 'N', isVendor: 'Y' } },
  product: { spec: PURCHASE_INVOICE, entity: 'lines', column: 'M_Product_ID', params: {} },
  category: { spec: 'product', entity: 'product', column: 'M_Product_Category_ID', params: {} },
  uom: { spec: 'product', entity: 'product', column: 'C_UOM_ID', params: {} },
  country: { spec: 'contacts', entity: 'locationAddress', column: 'C_Country_ID', params: {} },
  // The regions of a country: the contacts address selector the Contacts location editor reads (it takes `C_Country_ID`).
  region: { spec: 'contacts', entity: 'locationAddress', column: 'C_Region_ID', params: {} },
  // The SAME selector the purchase-invoice lines use for their tax (the `tax` field, inputMode selector).
  tax: { spec: PURCHASE_INVOICE, entity: 'lines', column: 'C_Tax_ID', params: {} },
});

const NO_OPTIONS = Object.freeze([]);

/**
 * ETP-6050 S2 — a search-and-pick over a NEO selector, built on the shared `InlineSearchCombo`, so
 * it opens on the committed value: marked with a check and `aria-selected`, centred, arrows
 * starting from it (`selectorSelection.js`, `useLocateCommittedValue`). `value` is the committed
 * id and `label` its name; leaving either out would make the picker open at the top without
 * telling anyone. The combo never clears the value on typing (`clearOnType={false}`): a typed
 * search is not a choice, and nothing is written until the user picks a row.
 *
 * @param {{kind: keyof typeof PICKER_SELECTORS, apiBaseUrl: string, value?: string|null,
 *   label?: string, placeholder?: string, searchPlaceholder?: string, fieldKey: string, params?: object,
 *   onPick: (pick: {id: string, name: string, option: object}) => void}} props
 *   `searchPlaceholder` (ETP-6361) is what the box shows while it is open ("Search category…"): the field
 *   becomes the search, as in the design. Left out, the open box shows the committed label.
 *   `emptyLabel` (ETP-6361): the row shown when the list is empty with nothing typed ("No regions for this country").
 *   While the list is open Escape closes only the list, never the drawer around it.
 *   `onClear` (ETP-6361, optional fields such as the region): when given the picker shows the clear X and calls it
 *   when the user clears the value; without it the field is required and cannot be cleared.
 */
export function EntityPicker({ kind, apiBaseUrl, value = null, label = '', placeholder = '', searchPlaceholder = '', emptyLabel = '', fieldKey, onPick, onClear = null, params = null, dropdownMinWidth = 0 }) {
  const ui = useUI();
  const spec = PICKER_SELECTORS[kind];
  const selectorUrl = useMemo(
    () => deriveSelectorUrl(apiBaseUrl, spec.spec, spec.entity, spec.column),
    [apiBaseUrl, spec],
  );
  // Extra selector context (the tax selector reads the document date and the supplier's address); keyed
  // by content so a new object each render does not refetch.
  const paramsKey = JSON.stringify(params ?? {});
  const selectorContext = useMemo(() => ({ ...spec.params, ...JSON.parse(paramsKey) }), [spec, paramsKey]);
  const clearable = typeof onClear === 'function';
  const field = useMemo(() => ({ key: fieldKey, id: fieldKey, required: !clearable }), [fieldKey, clearable]);
  return (
    <InlineSearchCombo
      field={field}
      value={value ?? ''}
      displayLabel={label}
      options={NO_OPTIONS}
      selectorUrl={selectorUrl}
      selectorContext={selectorContext}
      placeholder={placeholder}
      searchPlaceholder={searchPlaceholder}
      noResultsLabel={ui('noResults')}
      emptyLabel={emptyLabel}
      escapeClosesList
      clearOnType={false}
      dropdownMinWidth={dropdownMinWidth}
      onChange={(id, name, option) => {
        if (id) onPick({ id, name, option: option ?? {} });
        else if (clearable) onClear();
      }}
      data-testid={`EntityPicker__${fieldKey}`} />
  );
}

/**
 * ETP-6051 — the product picker of a MANUAL line: the shared `ProductSearchDrawer` over the very selector
 * the purchase-invoice lines use, with that window's context (price list, document date, purchase side,
 * `currency`, `priceCurrency` = the organization's, the rate), so it lists only the products of the price
 * list and shows each one's list price and, underneath, the converted one. It opens on the committed value
 * (`value` / `valueLabel`). Picking sends the same `selectProduct` the OCR lines use; the server prices the
 * line. `pricing` is `manualPricingOf(review, header)`.
 *
 * @param {{apiBaseUrl: string, pricing: object, value?: string|null, label?: string, placeholder?: string,
 *   fieldKey: string, onPick: (pick: {id: string, name: string, option: object}) => void}} props
 */
export function ManualProductPicker({ apiBaseUrl, pricing, value = null, label = '', placeholder = '', fieldKey, onPick }) {
  const [open, setOpen] = useState(false);
  const { priceListId, orgIso, docIso, rate, invoiceDate } = pricing;
  const selectorUrl = useMemo(
    () => deriveSelectorUrl(apiBaseUrl, PURCHASE_INVOICE, 'lines', 'M_Product_ID'),
    [apiBaseUrl],
  );
  const selectorContext = useMemo(() => ({
    ...buildLineSelectorContext({
      windowCategory: 'purchases',
      headerRecord: { invoiceDate, priceList: priceListId, eTGOCurrencyRate: rate },
    }),
    ...(docIso ? { currency: docIso } : {}),
    ...(orgIso ? { priceCurrency: orgIso } : {}),
  }), [invoiceDate, priceListId, rate, docIso, orgIso]);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-9 w-full items-center gap-2 rounded-md border border-input bg-card px-2.5 text-left text-sm transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
        data-testid={`ManualProductPicker__${fieldKey}`}>
        <MagnifyingGlassIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" data-testid={`Search__${fieldKey}`} />
        {label
          ? <span className="min-w-0 flex-1 truncate text-foreground">{label}</span>
          : <span className="min-w-0 flex-1 truncate text-muted-foreground">{placeholder}</span>}
      </button>
      <ProductSearchDrawer
        open={open}
        onClose={() => setOpen(false)}
        onSelect={(item) => {
          setOpen(false);
          const id = item?.id ?? '';
          if (id) onPick({ id, name: item.label || item.name || item._identifier || '', option: item });
        }}
        selectorUrl={selectorUrl}
        selectorContext={selectorContext}
        value={value}
        valueLabel={label}
        title={placeholder}
        data-testid={`ProductSearchDrawer__${fieldKey}`} />
    </>
  );
}

const NO_FORM_DATA = Object.freeze({});

/** A vendor row of the selector: the name, and "tax id · city" underneath. */
function renderVendorOption(option) {
  const meta = joinMeta([option.taxId, option.city]);
  return (
    <span className="block">
      <span className="block font-semibold">{option.name}</span>
      {meta && <span className="block tabular-nums text-xs text-muted-foreground">{meta}</span>}
    </span>
  );
}

/**
 * ETP-6361 — the vendor selector of the design (`BfSupplier` while `changing`): ONE search box
 * ("Search vendor…") that opens by itself, with "+ Create vendor" pinned on top of the list (a line
 * under it) and the Etendo vendors below as "name / tax id · city". Built on the shared
 * `CreatableSearchSelect`, the standard header selector, over the same purchase-invoice vendor
 * selector `EntityPicker` uses. It never holds a value: picking a row calls `onPick` and the panel
 * switches to the linked vendor; "+ Create vendor" calls `onCreate` (the panel shows the new-vendor
 * form; nothing is created in Etendo until the confirm).
 *
 * @param {{apiBaseUrl: string, fieldKey: string, onPick: (pick: {id: string, name: string, option: object}) => void,
 *   onCreate: () => void, autoFocus?: boolean}} props `autoFocus` (default true) opens the list on mount; a
 *   selector that is simply part of the form (a document with no vendor) passes false so it does not steal the focus.
 */
export function VendorSelect({ apiBaseUrl, fieldKey, onPick, onCreate, autoFocus = true }) {
  const ui = useUI();
  const spec = PICKER_SELECTORS.vendor;
  const selectorUrl = useMemo(
    () => deriveSelectorUrl(apiBaseUrl, spec.spec, spec.entity, spec.column),
    [apiBaseUrl, spec],
  );
  const field = useMemo(() => ({ key: fieldKey, id: fieldKey }), [fieldKey]);
  const rootRef = useRef(null);
  // The box opens focused: focusing the combobox opens the list (the design opens the menu at once).
  useEffect(() => {
    if (autoFocus) rootRef.current?.querySelector('input[role="combobox"]')?.focus();
  }, [autoFocus]);
  return (
    <div ref={rootRef} data-testid={`VendorSelect__${fieldKey}`}>
      <CreatableSearchSelect
        field={field}
        value=""
        displayValue=""
        formData={NO_FORM_DATA}
        resolvedLabel=""
        placeholderOverride={ui('invoiceInboxReviewVendorSearchPlaceholder')}
        selectorUrl={selectorUrl}
        selectorContext={spec.params}
        serverSearch
        preferDown
        createLabel={ui('invoiceInboxReviewVendorCreateEntry')}
        onCreateRequest={() => onCreate()}
        renderOption={renderVendorOption}
        onChange={(id, name, option) => { if (id) onPick({ id, name, option: option ?? {} }); }}
        data-testid="CreatableSearchSelect__vendor" />
    </div>
  );
}

/**
 * ETP-6361 — the "Proveedor" filter of the list's view bar: the same shared `CreatableSearchSelect` over
 * the purchase-invoice vendor selector (`isVendor=Y`, so the rows are "name / tax id · city"), with an
 * explicit "all vendors" entry on top that clears it and no create action. With a vendor picked it shows
 * its chip (with the shared clear X). `onChange(id, name)`: both empty when cleared.
 *
 * @param {{apiBaseUrl: string, value: string, label: string, onChange: (id: string, name: string) => void}} props
 */
export function VendorFilterSelect({ apiBaseUrl, value, label, onChange }) {
  const ui = useUI();
  const spec = PICKER_SELECTORS.vendor;
  const selectorUrl = useMemo(
    () => deriveSelectorUrl(apiBaseUrl, spec.spec, spec.entity, spec.column),
    [apiBaseUrl, spec],
  );
  const field = useMemo(() => ({ key: 'inbox-filter-vendor', id: 'inbox-filter-vendor' }), []);
  return (
    <div data-testid="invoice-inbox-filter-vendor">
      <CreatableSearchSelect
        field={field}
        value={value}
        displayValue={label}
        formData={NO_FORM_DATA}
        resolvedLabel={ui('invoiceInboxFilterVendor')}
        placeholderOverride={ui('invoiceInboxFilterVendor')}
        emptyOptionLabel={ui('invoiceInboxFilterVendorAll')}
        selectorUrl={selectorUrl}
        selectorContext={spec.params}
        serverSearch
        renderOption={renderVendorOption}
        onChange={(id, name) => onChange(id || '', id ? name || '' : '')}
        data-testid="CreatableSearchSelect__vendor-filter" />
    </div>
  );
}
