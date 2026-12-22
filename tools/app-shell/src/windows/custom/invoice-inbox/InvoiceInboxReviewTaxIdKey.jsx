import { useUI } from '@/i18n';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select.jsx';
import { ReviewField } from './InvoiceInboxReviewParts.jsx';
import { TAX_ID_KEY_CODES, taxIdKeyHintKey, taxIdKeyLabelKey } from './invoiceInboxTaxIdKey.js';

const TEST_ID = 'invoice-inbox-review-vendor-new-taxidkey';

/**
 * ETP-6843 — "Clave NIF País Residencia" of the new vendor, next to its tax id: a select over the seven keys of the AD
 * list, prefilled from the server's seed. Without the panel's editor (or read only) it shows the chosen label as plain
 * text. Under it, at most one non-blocking hint (see `taxIdKeyHintKey`): key `1` with a tax id that is not Spanish, or a
 * non-NIF key on a Spanish-looking vendor.
 *
 * @param {{value: string, taxId?: string, spanishCountry?: boolean, editable: boolean, readOnly: boolean, onChange: (code: string) => void}} props
 */
export default function TaxIdKeyField({ value, taxId = '', spanishCountry = false, editable, readOnly, onChange }) {
  const ui = useUI();
  const label = ui(taxIdKeyLabelKey(value));
  const hintKey = taxIdKeyHintKey({ key: value, taxId, spanishCountry });
  return (
    <div className="min-w-0" data-testid="invoice-inbox-review-vendor-new-taxidkey-row">
      <ReviewField
        label={ui('invoiceInboxReviewFieldTaxIdKey')}
        value={label}
        readOnly={readOnly}
        testId={TEST_ID}
        control={editable ? (
          <Select value={value} onValueChange={(code) => { if (code !== value) onChange(code); }} data-testid="Select__tax-id-key">
            <SelectTrigger id={TEST_ID} title={label} aria-label={ui('invoiceInboxReviewFieldTaxIdKey')} data-testid={TEST_ID} data-value={value}>
              <SelectValue data-testid="SelectValue__tax-id-key" />
            </SelectTrigger>
            <SelectContent data-testid="SelectContent__tax-id-key">
              {TAX_ID_KEY_CODES.map((code) => (
                <SelectItem key={code} value={code} data-testid={`${TEST_ID}-option-${code}`}>
                  {ui(taxIdKeyLabelKey(code))}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        data-testid="ReviewField__tax-id-key" />
      {hintKey && (
        <p
          className="mt-1.5 text-xs leading-snug text-status-warning-foreground [overflow-wrap:anywhere]"
          role="status"
          data-testid="invoice-inbox-review-vendor-new-taxidkey-hint">
          {ui(hintKey)}
        </p>
      )}
    </div>
  );
}
