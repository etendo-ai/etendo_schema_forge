import { useEffect, useRef, useState } from 'react';
import { XIcon } from '@phosphor-icons/react';
import { useUI } from '@/i18n';
import { Button } from '@/components/ui/button';
import { formatMoney } from './invoiceInboxMoney.js';
import { confirmFailedDetail, errorCodeLabelKey, vendorAddressFieldsTail } from './invoiceInboxMessages.js';
import {
  currencyScale, isSettledStatus, reviewBanners, reviewTotalMismatch,
} from './invoiceInboxReviewModel.js';
import { ambiguousCurrencyNotices, unavailableCurrencyCode } from './invoiceInboxCurrency.js';
import { ReviewBanner } from './InvoiceInboxReviewParts.jsx';
import InvoiceInboxInvoiceLink from './InvoiceInboxInvoiceLink.jsx';
import { ContactLink, ConversionRatesText } from './InvoiceInboxWindowLink.jsx';
import { useReviewEditor } from './useInvoiceInboxReviewEditor.js';

const BLOCKER_LABEL_KEYS = Object.freeze({
  exchangeRate: ['invoiceInboxBlockerExchangeRateTitle', 'invoiceInboxBlockerExchangeRateBody'],
  vendorAddress: ['invoiceInboxBlockerVendorAddressTitle', 'invoiceInboxBlockerVendorAddressBody'],
  // ETP-6843 (CP-30b): a local blocker, an address text longer than its column.
  addressTooLong: ['invoiceInboxBlockerAddressTooLongTitle', 'invoiceInboxBlockerAddressTooLongBody'],
});

/** The same blocker for a vendor to CREATE: its address is incomplete (the linked vendor's, in `BLOCKER_LABEL_KEYS`, has none). */
const NEW_VENDOR_ADDRESS_LABEL_KEYS = Object.freeze(['invoiceInboxBlockerVendorAddressIncompleteTitle', 'invoiceInboxBlockerVendorAddressIncompleteBody']);

/**
 * ETP-6843 (CP-01) — a vendor ALREADY in Etendo without a usable address. What the banner says depends on the server's
 * live verdict (`vendor.addressMissingKind` / `addressCreatable`):
 * - the document printed an address that can be created on the vendor (`addressCreatable`) and it is incomplete: the form
 *   in the vendor card shows it, so this is an "incomplete address" banner (no link, the person fills it in);
 * - the vendor has addresses but none is a billing one (`notBillTo`): fixed in Contacts;
 * - no address at all and nothing usable in the document (also an older answer without the verdict): added in Contacts.
 * The two Contacts cases get the link and "Volver a comprobar".
 */
const LINKED_VENDOR_INCOMPLETE_LABEL_KEYS = Object.freeze(['invoiceInboxBlockerVendorAddressIncompleteLinkedTitle', 'invoiceInboxBlockerVendorAddressIncompleteBody']);
const LINKED_VENDOR_NOT_BILL_TO_LABEL_KEYS = Object.freeze(['invoiceInboxBlockerVendorAddressNotBillToTitle', 'invoiceInboxBlockerVendorAddressNotBillToBody']);
const LINKED_VENDOR_NO_ADDRESS_LABEL_KEYS = Object.freeze(['invoiceInboxBlockerVendorAddressTitle', 'invoiceInboxBlockerVendorAddressNoDocumentBody']);

/** The title and body keys of a blocker banner. */
function blockerLabelKeys(blocker, review) {
  if (blocker === 'vendorAddress') {
    const vendor = review.document?.header?.vendor;
    if (vendor?.state === 'new') return NEW_VENDOR_ADDRESS_LABEL_KEYS;
    if (vendor?.state === 'linked') {
      if (vendor.addressCreatable === true) return LINKED_VENDOR_INCOMPLETE_LABEL_KEYS;
      return vendor.addressMissingKind === 'notBillTo' ? LINKED_VENDOR_NOT_BILL_TO_LABEL_KEYS : LINKED_VENDOR_NO_ADDRESS_LABEL_KEYS;
    }
  }
  return BLOCKER_LABEL_KEYS[blocker];
}

/**
 * The actions row of a blocker fixed OUTSIDE the panel: `children` (the link to where it is fixed) and "Volver a
 * comprobar", which re-reads the document through the editor (the server re-checks the live data). After a check that
 * did not clear the banner it says so (`stillKey`). Without the editor (a read-only form) only the children show.
 * New actions (a later "use the address of the document") go in as more children.
 */
function BlockerActions({ stillKey, recheckTestId, children }) {
  const ui = useUI();
  const editor = useReviewEditor();
  const [checking, setChecking] = useState(false);
  const [checkedAgain, setCheckedAgain] = useState(false);
  const recheck = async () => {
    setChecking(true);
    setCheckedAgain(false);
    try {
      setCheckedAgain(Boolean(await editor.recheck()));
    } finally {
      setChecking(false);
    }
  };
  return (
    <>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5">
        {children}
        {editor?.recheck && (
          <Button type="button" variant="outline" size="sm" disabled={checking} onClick={recheck} data-testid={recheckTestId}>
            {ui('invoiceInboxBlockerRecheck')}
          </Button>
        )}
      </div>
      {checkedAgain && !checking && (
        <p className="mt-1.5" role="status" data-testid={`${recheckTestId}-still`}>{ui(stillKey)}</p>
      )}
    </>
  );
}

/** The body of a blocker banner: plain text, or text with the links its fix needs and "Volver a comprobar". */
function BlockerBody({ blocker, bodyKey, review }) {
  const ui = useUI();
  if (blocker === 'exchangeRate') {
    return (
      <>
        <p><ConversionRatesText textKey={bodyKey} data-testid="ConversionRatesText__blocker" /></p>
        <BlockerActions
          stillKey="invoiceInboxBlockerExchangeRateStillMissing"
          recheckTestId="invoice-inbox-blocker-exchange-rate-recheck"
          data-testid="BlockerActions__exchange-rate" />
      </>
    );
  }
  const vendor = review.document?.header?.vendor;
  // A creatable address is completed in the vendor card's form: nothing to link to, nothing to re-check.
  if (blocker === 'vendorAddress' && vendor?.state === 'linked' && vendor.addressCreatable !== true) {
    return (
      <>
        <p>{ui(bodyKey)}</p>
        <BlockerActions
          stillKey="invoiceInboxBlockerVendorAddressStillMissing"
          recheckTestId="invoice-inbox-blocker-vendor-address-recheck"
          data-testid="BlockerActions__vendor-address">
          <ContactLink vendorId={vendor.id ?? null} data-testid="ContactLink__blocker" />
        </BlockerActions>
      </>
    );
  }
  return ui(bodyKey);
}

/**
 * ETP-6050 F5 / F7 — the banners at the TOP of the form: confirmed (green; the title shows the invoice's document number),
 * unreadable (only while the document is untouched), another error code (foreign receiver,
 * service failure… reusing `errorCodeLabelKey`) and possible duplicate (invoice and/or other
 * inbox documents; never blocks, never on a confirmed / discarded document). Which ones show is
 * decided by `reviewBanners` (pure). The total mismatch is `InvoiceInboxReviewMismatchBanner`,
 * at the bottom.
 *
 * @param {{review: object}} props
 */
export default function InvoiceInboxReviewBanners({ review }) {
  const ui = useUI();
  const banners = reviewBanners(review);
  const header = review.document?.header;
  const unavailableCode = unavailableCurrencyCode(review.document);
  if (!banners.length) return null;
  return (
    <div className="flex flex-col gap-2.5" data-testid="invoice-inbox-review-banners">
      {banners.map((banner) => {
        switch (banner.kind) {
          case 'confirmed': {
            // The document NUMBER, not the DAL identifier ("no - date - amount"); the identifier only
            // when an older answer carries no `documentNo`.
            const doc = review.invoice?.documentNo ?? review.invoice?.identifier ?? '';
            return (
              <ReviewBanner
                key="confirmed"
                tone="success"
                testId="invoice-inbox-review-banner-confirmed"
                title={ui('invoiceInboxReviewConfirmedTitle', { doc })}
                data-testid="ReviewBanner__838958">
                {ui('invoiceInboxReviewConfirmedBody')}
                {review.invoice?.id && (
                  <InvoiceInboxInvoiceLink
                    invoiceId={review.invoice.id}
                    className="ml-1 font-medium underline"
                    testId="invoice-inbox-review-invoice-link"
                    data-testid="InvoiceInboxInvoiceLink__838958">
                    {ui('invoiceInboxReviewOpenInvoice', { doc })}
                  </InvoiceInboxInvoiceLink>
                )}
              </ReviewBanner>
            );
          }
          case 'unreadable':
            return (
              <ReviewBanner
                key="unreadable"
                tone="destructive"
                testId="invoice-inbox-review-banner-unreadable"
                title={ui('invoiceInboxReviewUnreadableTitle')}
                data-testid="ReviewBanner__838958">
                {ui('invoiceInboxReviewUnreadableBody')}
              </ReviewBanner>
            );
          case 'error':
            return (
              <ReviewBanner
                key="error"
                tone="destructive"
                testId={`invoice-inbox-review-banner-error-${banner.code}`}
                title={ui(errorCodeLabelKey(banner.code))}
                data-testid="ReviewBanner__838958" />
            );
          case 'confirmFailed':
            return (
              <ReviewBanner
                key="confirmFailed"
                tone="destructive"
                testId="invoice-inbox-review-banner-confirm-failed"
                title={ui(errorCodeLabelKey('CONFIRM_FAILED'))}
                data-testid="ReviewBanner__838958">
                {confirmFailedDetail(ui, banner.info, banner.detail) || ui('invoiceInboxConfirmFailedNoDetail')}
              </ReviewBanner>
            );
          case 'blocker': {
            const unavailable = banner.blocker === 'exchangeRate' && unavailableCode;
            const [titleKey, bodyKey] = blockerLabelKeys(banner.blocker, review);
            return (
              <ReviewBanner
                key={`blocker-${banner.blocker}`}
                tone="destructive"
                testId={`invoice-inbox-review-banner-blocker-${banner.blocker}`}
                title={unavailable ? ui('invoiceInboxBlockerCurrencyUnavailable', { code: unavailableCode }) : ui(titleKey)}
                data-testid="ReviewBanner__838958">
                {unavailable
                  ? ui('invoiceInboxBlockerCurrencyUnavailableBody')
                  : <BlockerBody blocker={banner.blocker} bodyKey={bodyKey} review={review} data-testid="BlockerBody__form" />}
              </ReviewBanner>
            );
          }
          case 'duplicate':
            return (
              <ReviewBanner
                key="duplicate"
                tone="warning"
                testId="invoice-inbox-review-banner-duplicate"
                title={ui('invoiceInboxReviewDuplicateTitle')}
                data-testid="ReviewBanner__838958">
                {ui('invoiceInboxReviewDuplicateBody', {
                  doc: banner.invoice.documentNo ?? '',
                  no: header?.documentNo ?? '',
                })}
              </ReviewBanner>
            );
          case 'duplicateInbox':
            return (
              <ReviewBanner
                key="duplicateInbox"
                tone="warning"
                testId="invoice-inbox-review-banner-duplicate-inbox"
                title={ui('invoiceInboxReviewDuplicateInboxTitle')}
                data-testid="ReviewBanner__838958">
                {ui('invoiceInboxReviewDuplicateInboxBody', {
                  files: banner.files.map((file) => file.fileName).filter(Boolean).join(', '),
                })}
              </ReviewBanner>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}

/**
 * The "total does not match" banner (decision 4: non-blocking, only when `totalSource` is
 * `printed` and the lines add up to something else). It goes at the BOTTOM of the form, after the
 * totals card, and never on a confirmed / discarded document.
 *
 * @param {{review: object, currency: string}} props
 */
export function InvoiceInboxReviewMismatchBanner({ review, currency }) {
  const ui = useUI();
  if (isSettledStatus(review.status)) return null;
  const scale = currencyScale(review.currency);
  const mismatch = reviewTotalMismatch(review);
  if (!mismatch) return null;
  return (
    <ReviewBanner
      tone="warning"
      testId="invoice-inbox-review-banner-mismatch"
      title={ui('invoiceInboxReviewMismatchTitle')}
      data-testid="ReviewBanner__838958">
      {ui('invoiceInboxReviewMismatchBody', {
        lines: formatMoney(currency, mismatch.lines, scale),
        doc: formatMoney(currency, mismatch.document, scale),
      })}
    </ReviewBanner>
  );
}

/**
 * ETP-6051 — the document printed only an ambiguous currency symbol ("$"), so the default currency
 * was used: one warning per symbol asking the user to check it. Not dismissible: it is a property
 * of the document, not of the editing session.
 *
 * @param {{document: object, currency: string}} props `currency` is the ISO code that was used.
 */
export function InvoiceInboxReviewCurrencyNotices({ document, currency }) {
  const ui = useUI();
  const notices = ambiguousCurrencyNotices(document);
  if (!notices.length) return null;
  return (
    <div className="flex flex-col gap-2.5" data-testid="invoice-inbox-review-currency-notices">
      {notices.map(({ symbol }) => (
        <ReviewBanner
          key={`currency-symbol-${symbol}`}
          tone="warning"
          testId="invoice-inbox-review-currency-symbol-ambiguous"
          title={ui('invoiceInboxCurrencyAmbiguousTitle')}
          data-testid="ReviewBanner__currency-ambiguous">
          {ui('invoiceInboxCurrencyAmbiguousBody', { symbol, iso: currency ?? '' })}
        </ReviewBanner>
      ))}
    </div>
  );
}

/**
 * ETP-6050 S2-D4 — the notice shown after the document was reloaded because it changed under the
 * editor (`stale_document`, `processing`, `not_editable`, `not_reviewable`): the unsaved local
 * edits were dropped. Dismissible; the text is the translated message of the refusal's code.
 *
 * @param {{noticeKey: string, onDismiss: () => void}} props
 */
export function InvoiceInboxReviewNotice({ noticeKey, onDismiss }) {
  const ui = useUI();
  return (
    <div className="relative" data-testid="invoice-inbox-review-notice-wrap">
      <ReviewBanner
        tone="warning"
        testId="invoice-inbox-review-notice"
        title={ui('invoiceInboxSaveReloadedTitle')}
        data-testid="ReviewBanner__notice">
        {ui(noticeKey)}
      </ReviewBanner>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={ui('close')}
        title={ui('close')}
        className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full text-current opacity-70 hover:opacity-100"
        data-testid="invoice-inbox-review-notice-dismiss">
        <XIcon className="h-3.5 w-3.5" aria-hidden="true" data-testid="X__review-notice" />
      </button>
    </div>
  );
}

/**
 * ETP-6051 — a confirm refusal that retrying cannot fix (a duplicate invoice, a price list with tax
 * included, a missing exchange rate or vendor address, the plan quota…): a full-width banner at the
 * top of the form with its complete, wrapping text and no retry. Dismissible; it also goes away on
 * the next edit or confirm.
 *
 * @param {{refusalKey: string, fields?: string[]|null, require?: string|null, onDismiss: () => void}} props
 *   `fields` / `require` (ETP-6361): the vendor address fields a `vendor_address_incomplete` refusal names, shown as labels.
 */
export function InvoiceInboxReviewRefusal({ refusalKey, fields = null, require = null, onDismiss }) {
  const ui = useUI();
  const ref = useRef(null);
  // The form pane scrolls: bring the cause into view even when the user was down in the lines.
  useEffect(() => { ref.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  return (
    <div ref={ref} className="relative" data-testid="invoice-inbox-review-refusal-wrap">
      <ReviewBanner
        tone="destructive"
        testId="invoice-inbox-review-refusal"
        title={ui('invoiceInboxConfirmRefusedTitle')}
        data-testid="ReviewBanner__refusal">
        <span className="pr-6">
          {/* ETP-6843: an exchange-rate refusal names where to add it (a `{path}` link); other texts have no placeholder. */}
          <ConversionRatesText
            textKey={refusalKey}
            params={{ fields: fields ? vendorAddressFieldsTail(ui, { fields, require }) : '' }}
            testId="invoice-inbox-refusal-conversion-rates-link"
            data-testid="ConversionRatesText__refusal" />
        </span>
      </ReviewBanner>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={ui('close')}
        title={ui('close')}
        className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full text-current opacity-70 hover:opacity-100"
        data-testid="invoice-inbox-review-refusal-dismiss">
        <XIcon className="h-3.5 w-3.5" aria-hidden="true" data-testid="X__review-refusal" />
      </button>
    </div>
  );
}
