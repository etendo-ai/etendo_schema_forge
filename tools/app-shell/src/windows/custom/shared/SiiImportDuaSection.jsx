import { WarningIcon } from '@phosphor-icons/react';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { DateField } from '@/components/ui/date-field';
import RequiredMark from '@/components/ui/required-mark.jsx';
import { Checkbox } from '@/components/ui/checkbox';
import { InfoBanner } from '@/components/InfoBanner.jsx';
import { parseCalendarDate } from '@/lib/dateOnly.js';
import { useCapabilitiesSafe } from '@/hooks/useCapabilitiesSafe.js';
import { SII_IMPORT_DUA_CAPABILITY, isCapabilityVisible } from '@/lib/capabilityVisibility.js';

/**
 * ETP-6284 — the import-with-DUA block of the purchase invoice, shown in the Lines tab while the
 * header check "Importación con DUA" (`etgoImportDua`, `ImportDuaLinesSection`) is on, behind the
 * `siiImportDua` capability (backend flag `sii-import-dua`, see `useSiiImportDuaEnabled`). The
 * body of the grey "Importación con DUA" container (no card, no title of its own): the DUA data
 * first, then `children` — the import tax lines (`SiiImportTaxesSection`). It does NOT depend on SII: an organization that imports but does not
 * file SII from Etendo uses it too. SII reads the same columns (C_Invoice.EM_Aeatsii_Dua /
 * _Fecha_Dua / _Multi_Dua) when it sends.
 *
 *   - Multiple DUA (`aeatsiiMultiDua`): the "Múltiples DUA" checkbox (`SiiMultiDuaCheckbox`),
 *     rendered by the caller in the container's header row, next to its collapse chevron.
 *   - DUA (`aeatsiiDua`) and DUA date (`aeatsiiFechaDua`): shown while Multiple DUA is off. With
 *     Multiple DUA on they move to each import tax line (SiiImportTaxesSection).
 *
 * Read-only: `readOnly` from the caller (completed, sent to SII, or a read-only role).
 *
 * Required (`duaRequired`): only when the organization files SII for the invoice (the caller
 * resolves it like the SIF tab: `getInvoiceFiscalTargets(...).showSii` plus the SII adoption date
 * vs the accounting date). Then DUA and DUA date are required unless Multiple DUA is checked
 * (com.etendoerp.go `PurchaseInvoiceImportDua` refuses the save otherwise, on every channel), so
 * both carry the red `*` (and the error outline while empty). For any other organization they stay
 * optional: no `*`, no outline.
 *
 * LC (customs complementary liquidation, SII invoice type): the field holds the liquidation number,
 * not a DUA — no 18-character counter when `siiTypeKey` is LC. The LC prefix warning belongs to the
 * SII panel of the SIF tab (`SiiLcPrefixHint`), next to the invoice type it is about.
 *
 * DUA format: a DUA has 18 characters. The counter and the warning are a hint only — the SII
 * module checks the DUA format for IGIC organizations only, so for IVA it must never block a save.
 *
 * DUA date vs the accounting date the user sees (`dateReference`, see `duaDateReference`): a
 * non-blocking warning when the DUA date is later than it; no warning while that date is empty.
 * For an organization in SII the reference is Fecha registro contable (`aeatsiiFechaRegCont`, SIF
 * tab): Classic checks it only at send time (`SIIUtils.invoicePreviousValidations`), and the
 * automatic background send skips the invoice without a message, so the user is told here. Any
 * other organization has no SIF tab, so the field helper and the warning name — and compare
 * against — the header's Fecha contable (`accountingDate`). With Multiple DUA the same warning is
 * shown by the import-taxes section over its rows' dates (`isDuaDateAfterAccountingDate`).
 *
 * Writes go through `onChange` into DetailView's shared editing state, like every other header
 * field; the header save persists them.
 */
export const DUA_LENGTH = 18;
const ERROR_OUTLINE = 'border-destructive focus-visible:ring-destructive focus-within:ring-destructive';

function isChecked(value) {
  return value === true || value === 'Y';
}

// Prefixes of a customs complementary-liquidation number (Tipo factura LC). AEAT SII for IVA
// rejects others with error 1271: LC, A01 and A02, plus the QZC, QRC, QCL and Q7C liquidations
// the AEAT accepts too (QA CP-30: QZC766148759194413 came back Correcto). Classic's IGIC
// validation (SII2025ReceivedInvoicesValidations.evaluateDocNoForF5OrLCInvoices) requires CLC or
// 599.
export const LC_PREFIXES = Object.freeze({
  IVA: ['LC', 'A01', 'A02', 'QZC', 'QRC', 'QCL', 'Q7C'],
  IGIC: ['CLC', '599'],
});

/**
 * True when a non-empty LC number does not start with an accepted prefix (hint only, never
 * blocks). With an unknown tax type, either set is accepted.
 *
 * @param {string} value the DUA field value
 * @param {'IVA'|'IGIC'|null} taxType the organization's SII tax type
 */
export function isLcNumberPrefixOff(value, taxType) {
  const v = String(value ?? '').trim().toUpperCase();
  if (!v) return false;
  const prefixes = LC_PREFIXES[taxType] ?? [...LC_PREFIXES.IVA, ...LC_PREFIXES.IGIC];
  return !prefixes.some(prefix => v.startsWith(prefix));
}

/** i18n key of the LC prefix hint for the organization's tax type. */
export function lcHintKey(taxType) {
  if (taxType === 'IGIC') return 'sifDataTabs.dua.lcHintIgic';
  if (taxType === 'IVA') return 'sifDataTabs.dua.lcHintIva';
  return 'sifDataTabs.dua.lcHintAny';
}

/**
 * True when both dates are set and the DUA date is a later calendar day than the accounting
 * register date (hint only, never blocks). Compared as calendar dates, never as instants.
 */
export function isDuaDateAfterAccountingDate(duaDate, accountingRegisterDate) {
  const dua = parseCalendarDate(duaDate);
  const reg = parseCalendarDate(accountingRegisterDate);
  return Boolean(dua && reg) && dua.getTime() > reg.getTime();
}

/** True when a non-empty DUA does not have its 18 characters (hint only, never blocks). */
export function isDuaLengthOff(value) {
  const length = String(value ?? '').trim().length;
  return length > 0 && length !== DUA_LENGTH;
}

/**
 * The accounting date the DUA date is checked against, and the i18n keys that name it. `sii`:
 * Fecha registro contable, which only exists in the SIF tab; `accounting`: the header's Fecha
 * contable, the date an organization outside SII sees.
 */
export const DUA_DATE_REFERENCE = Object.freeze({
  sii: Object.freeze({
    field: 'aeatsiiFechaRegCont',
    helperKey: 'sifDataTabs.dua.dateHelper',
    hintKey: 'sifDataTabs.dua.dateAfterAccountingDate',
  }),
  accounting: Object.freeze({
    field: 'accountingDate',
    helperKey: 'sifDataTabs.dua.dateHelperAccountingDate',
    hintKey: 'sifDataTabs.dua.dateAfterAccountingDateNoSii',
  }),
});

/** The DUA date reference for an organization: SII (SIF tab shown) or not. */
export function duaDateReference(orgFilesSii) {
  return orgFilesSii ? DUA_DATE_REFERENCE.sii : DUA_DATE_REFERENCE.accounting;
}

function DuaField({ label, htmlFor, required, aside, helper, children }) {
  return (
    <div className="space-y-1 min-w-0" data-testid={`DuaField__${htmlFor}`}>
      <div className="flex items-baseline justify-between gap-2" data-testid={`DuaField__${htmlFor}_labelRow`}>
        <Label
          htmlFor={htmlFor}
          className="text-sm text-foreground font-medium"
          data-testid={`Label__siiDua_${htmlFor}`}>
          {label}
          {required && <RequiredMark aria-hidden="true" data-testid={`RequiredMark__sif_${htmlFor}`} />}
        </Label>
        {aside}
      </div>
      {children}
      {helper && <p className="text-xs text-muted-foreground" data-testid={`DuaField__${htmlFor}_helper`}>{helper}</p>}
    </div>
  );
}

/**
 * Whether imports with DUA are on for this user: `capabilities.siiImportDua` off
 * `SFWindowAccessMap`, which mirrors the backend-only `sii-import-dua` flag. Fails closed (an
 * unloaded map or no AuthProvider reads off). The one reader of the capability on the SPA side.
 */
export function useSiiImportDuaEnabled() {
  return isCapabilityVisible(useCapabilitiesSafe(), SII_IMPORT_DUA_CAPABILITY);
}

/**
 * ETP-6284 — the LC prefix warning of the SII panel (SIF tab): with SII invoice type LC and a
 * single DUA, warns when the liquidation number does not start with an accepted prefix. Hint only.
 */
export function SiiLcPrefixHint({ ui, siiTypeKey, dua, multiDua, siiTaxType = null, className }) {
  if (siiTypeKey !== 'LC' || multiDua || !isLcNumberPrefixOff(dua, siiTaxType)) return null;
  return (
    <InfoBanner
      tone="warning"
      icon={WarningIcon}
      dismissible={false}
      className={className}
      data-testid="SiiImportDuaSection__lcHint">
      {ui(lcHintKey(siiTaxType))}
    </InfoBanner>
  );
}

/**
 * The "Múltiples DUA" checkbox (`aeatsiiMultiDua`) of the import-with-DUA header row. Checked, the
 * DUA and its date move from the header to each import tax line. Writes through `onChange` like
 * the DUA fields.
 */
export function SiiMultiDuaCheckbox({ ui, checked, onChange, readOnly }) {
  return (
    <Checkbox
      id="sif-multiDua"
      checked={checked}
      onChange={e => onChange?.('aeatsiiMultiDua', e.target.checked)}
      disabled={readOnly}
      className="text-sm font-medium text-foreground"
      data-testid="Checkbox__siiMultiDua">
      <span data-testid="Label__siiMultiDua">{ui('sifDataTabs.field.multiDua')}</span>
    </Checkbox>
  );
}

export default function SiiImportDuaSection({
  ui, siiTypeKey = null, getVal, getDateVal, onChange, readOnly, duaRequired: siiRequires = false,
  dateReference = DUA_DATE_REFERENCE.sii, children,
}) {
  const enabled = useSiiImportDuaEnabled();
  if (!enabled) return null;

  const multiDua = isChecked(getVal('aeatsiiMultiDua'));
  const duaRequired = siiRequires && !multiDua && !readOnly;
  const dua = String(getVal('aeatsiiDua') ?? '');
  const duaDate = getDateVal('aeatsiiFechaDua');
  const duaMissing = duaRequired && !dua.trim();
  const dateMissing = duaRequired && !duaDate;
  // LC: the field holds the customs complementary-liquidation number, not an 18-char DUA.
  const isLc = siiTypeKey === 'LC';
  const showLengthHint = !isLc && isDuaLengthOff(dua);
  const showDateHint = isDuaDateAfterAccountingDate(duaDate, getDateVal(dateReference.field));

  return (
    <div className="space-y-4" data-testid="SiiImportDuaSection__body">
      {!multiDua && (
        <div className="grid grid-cols-2 gap-3" data-testid="SiiImportDuaSection__fields">
          <DuaField
            label={ui('sifDataTabs.field.dua')}
            htmlFor="sif-dua"
            required={duaRequired}
            aside={isLc ? null : (
              <span
                className={`text-xs tabular-nums ${showLengthHint ? 'text-status-warning-foreground' : 'text-muted-foreground'}`}
                data-testid="SiiImportDuaSection__duaCounter">
                {`${dua.trim().length} / ${DUA_LENGTH}`}
              </span>
            )}
            helper={isLc ? ui('sifDataTabs.dua.lcHelper') : undefined}
            data-testid="DuaField__dua">
            <Input
              id="sif-dua"
              type="text"
              maxLength={255}
              value={dua}
              onChange={e => onChange?.('aeatsiiDua', e.target.value)}
              disabled={readOnly}
              aria-required={duaRequired || undefined}
              aria-invalid={duaMissing || undefined}
              className={`bg-card ${duaMissing ? ERROR_OUTLINE : ''}`}
              data-testid="Input__siiDua" />
          </DuaField>
          <DuaField
            label={ui('sifDataTabs.field.duaDate')}
            htmlFor="sif-duaDate"
            required={duaRequired}
            helper={ui(dateReference.helperKey)}
            data-testid="DuaField__duaDate">
            <DateField
              id="sif-duaDate"
              value={duaDate}
              onChange={iso => onChange?.('aeatsiiFechaDua', iso)}
              disabled={readOnly}
              className={dateMissing ? ERROR_OUTLINE : undefined}
              data-testid="DateField__siiDuaDate" />
          </DuaField>
          {showLengthHint && (
            <InfoBanner
              tone="warning"
              icon={WarningIcon}
              dismissible={false}
              className="col-span-2"
              data-testid="SiiImportDuaSection__duaHint">
              {ui('sifDataTabs.dua.lengthHint')}
            </InfoBanner>
          )}
          {showDateHint && (
            <InfoBanner
              tone="warning"
              icon={WarningIcon}
              dismissible={false}
              className="col-span-2"
              data-testid="SiiImportDuaSection__dateHint">
              {ui(dateReference.hintKey)}
            </InfoBanner>
          )}
        </div>
      )}
      {children}
    </div>
  );
}
