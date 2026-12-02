import { useMemo, useState } from 'react';
import { useUI } from '@/i18n';
import { CreatableSearchSelect } from '@/components/contract-ui/CreatableSearchSelect.jsx';
import { InlineCreateModal } from '@/components/contract-ui/InlineCreateModal.jsx';
import { deriveSelectorUrl } from '@/components/copilot/ocr/ocrQuery.js';
import { DateField } from '@/components/ui/date-field';
import { formatCalendarDate } from '@/lib/dateOnly.js';
import { resolveInlineCreateVariant } from '@/lib/inlineCreateVariants.js';
import { validatePaymentTermDays } from '@/lib/paymentTermDays.js';
import { DATE_FIELD_ICON, ReviewField } from './InvoiceInboxReviewParts.jsx';
import { buildOp } from './invoiceInboxReviewModel.js';
import { useReviewEditor } from './useInvoiceInboxReviewEditor.js';

const TERM_ID = 'invoice-inbox-review-payment-terms';
const DUE_DATE_ID = 'invoice-inbox-review-due-date';
const TERM_FIELD = { key: TERM_ID, id: TERM_ID, required: true, clearable: false };
const CREATE = resolveInlineCreateVariant('payment-term');
// The inbox confirms ONE due date: the selector must not offer terms with installments.
const TERM_SELECTOR_CONTEXT = Object.freeze({ excludeInstallments: 'Y' });

function DeferredTermDialog({ query, onClose, onChoose }) {
  const ui = useUI();
  return (
    <InlineCreateModal
      open={query !== null}
      title={ui('paymentTermCreateTitle')}
      namePlaceholder={ui('paymentTermDaysPlaceholder')}
      initialName={query ?? ''}
      onCancel={onClose}
      onSubmit={(value) => {
        onChoose(validatePaymentTermDays(value).days);
        onClose();
      }}
      validate={(value) => {
        const error = CREATE.validate(value);
        return error ? ui(error.key, error.params) : null;
      }}
      inputLabel={ui(CREATE.inputLabelKey)}
      inputSuffix={ui(CREATE.inputSuffixKey)}
      inputMode={CREATE.inputMode}
      inputPattern={CREATE.inputPattern}
      maxLength={CREATE.inputMaxLength}
      rejectedMessage={ui(CREATE.inputRejectedKey)}
      data-testid="InlineCreateModal__158bc6" />
  );
}

function PaymentTermField({ header, missing, editable, locked, organizationId }) {
  const ui = useUI();
  const editor = useReviewEditor();
  const [createQuery, setCreateQuery] = useState(null);
  // The terms offered are those of the DOCUMENT's organization, not the session's.
  const selectorContext = useMemo(
    () => (organizationId ? { ...TERM_SELECTOR_CONTEXT, organization: organizationId } : TERM_SELECTOR_CONTEXT),
    [organizationId],
  );
  const term = header?.paymentTerms;
  const proposal = header?.proposedPaymentTerms;
  const label = ui('invoiceInboxReviewPaymentTerms');
  const select = (id, name) => {
    if (id && id !== term?.id) {
      editor.commit('header:payment', buildOp.setHeader({ paymentTermId: id }), { name });
    }
  };
  return (
    <div className="min-w-0">
      <ReviewField
        label={label}
        testId={TERM_ID}
        value={term?.name ?? proposal?.name}
        disabled={locked}
        required
        invalid={missing}
        error={missing ? ui('invoiceInboxReviewPaymentTermsRequired') : null}
        control={editable ? (
          <div aria-invalid={missing || undefined}>
            <CreatableSearchSelect
              field={TERM_FIELD}
              value={term?.id ?? ''}
              displayValue={term?.name}
              resolvedLabel={label}
              placeholderOverride={proposal?.name}
              selectorUrl={deriveSelectorUrl(editor.apiBaseUrl, 'purchase-invoice', 'header', 'C_PaymentTerm_ID')}
              selectorContext={selectorContext}
              createLabel={ui('paymentTermCreate')}
              onCreateRequest={setCreateQuery}
              sortOptions={CREATE.sortOptions}
              serverSearch
              onChange={select}
              data-testid="CreatableSearchSelect__158bc6" />
          </div>
        ) : null}
        data-testid="ReviewField__158bc6" />
      {proposal && (
        <p className="mt-1.5 text-xs text-muted-foreground" data-testid="invoice-inbox-review-payment-proposal">
          {proposal.reactivate === true
            ? ui('invoiceInboxReviewReactivatedPaymentTerm', { name: proposal.name })
            : ui('invoiceInboxReviewProposedPaymentTerm')}
        </p>
      )}
      {header?.paymentNotice === 'supplierTermInstallments' && (
        <p className="mt-1.5 text-xs text-muted-foreground" data-testid="invoice-inbox-review-payment-notice">
          {ui('invoiceInboxReviewPaymentSupplierInstallments')}
        </p>
      )}
      {editable && (
        <DeferredTermDialog
          query={createQuery}
          onClose={() => setCreateQuery(null)}
          onChoose={(days) => editor.commit('header:payment', buildOp.setHeader({ newPaymentTermDays: days }))}
          data-testid="DeferredTermDialog__158bc6" />
      )}
    </div>
  );
}

function dueDateError(ui, { unreachable, outOfOrg, params }) {
  if (outOfOrg) return ui('invoiceInboxSaveErrorPaymentTermOutOfOrg', params ?? undefined);
  return ui(unreachable ? 'invoiceInboxReviewDueDateUnreachable' : 'invoiceInboxReviewDueDateTooEarly');
}

// The server refused the date because the supplier's fixed pay days cannot produce it (D7), or a
// simple term of those days exists in an organization the document cannot use (D13). Also when the
// read itself found it: a proposal that another confirmation made impossible (D13).
function dueDateServerErrors(header, editor, locked) {
  const unreachable = !locked && editor?.save?.code === 'due_date_unreachable';
  const storedError = header?.paymentError?.code === 'payment_term_out_of_org' ? header.paymentError : null;
  const outOfOrg = !locked && (editor?.save?.code === 'payment_term_out_of_org' || Boolean(storedError));
  const outOfOrgParams = editor?.save?.code === 'payment_term_out_of_org'
    ? editor.save.params
    : { name: storedError?.termName ?? '', org: storedError?.orgName ?? '' };
  return { unreachable, outOfOrg, outOfOrgParams };
}

// Which printed-data hints explain why the shown due date differs from the document (D22/D23/D25).
function printedDueDateHints(header, dueDate, invoiceDate, printedDueDate) {
  // The date the user typed, else the printed one. Only the term's next-business-day shift is
  // explained; any other cause keeps the printed hint.
  const requestedDueDate = header?.requestedDueDate || printedDueDate;
  const termName = header?.paymentTerms?.name ?? header?.proposedPaymentTerms?.name;
  const shifted = header?.dueDateShifted === true && Boolean(requestedDueDate && termName && requestedDueDate !== dueDate);
  // The supplier's fixed pay days cannot produce the printed date, so the supplier's term applied (D22).
  const printedUnreachable = header?.printedDueUnreachable === true && Boolean(printedDueDate && dueDate);
  // The printed date is before the invoice date: the fields stay empty (D25).
  const printedBeforeInvoice = Boolean(printedDueDate && invoiceDate && printedDueDate < invoiceDate);
  // Printed terms that resolved to neither a date nor a term: show what the document says (D23).
  const printedTermsText = header?.printedPaymentTerms;
  const printedTermsOnly = !printedDueDate && typeof printedTermsText === 'string' && printedTermsText.trim() !== ''
    && !header?.paymentTerms && !header?.proposedPaymentTerms;
  return { requestedDueDate, termName, shifted, printedUnreachable, printedBeforeInvoice, printedTermsText, printedTermsOnly };
}

function DueDateField({ header, editable, locked, locale }) {
  const ui = useUI();
  const editor = useReviewEditor();
  const [tooEarly, setTooEarly] = useState(false);
  const dueDate = header?.dueDate;
  const printedDueDate = header?.printedDueDate;
  const invoiceDate = header?.invoiceDate;
  const { unreachable, outOfOrg, outOfOrgParams } = dueDateServerErrors(header, editor, locked);
  const { requestedDueDate, termName, shifted, printedUnreachable, printedBeforeInvoice, printedTermsText, printedTermsOnly } = printedDueDateHints(header, dueDate, invoiceDate, printedDueDate);
  const invalid = !locked && (tooEarly || unreachable || outOfOrg || Boolean(dueDate && invoiceDate && dueDate < invoiceDate));
  return (
    <div className="min-w-0">
      <ReviewField
        label={ui('invoiceInboxReviewDueDate')}
        testId={DUE_DATE_ID}
        value={formatCalendarDate(dueDate, locale)}
        disabled={locked}
        invalid={invalid}
        icon={DATE_FIELD_ICON}
        error={invalid ? dueDateError(ui, { unreachable, outOfOrg, params: outOfOrgParams }) : null}
        control={editable ? (
          <div aria-invalid={invalid || undefined}>
            <DateField
              id={DUE_DATE_ID}
              value={dueDate ?? ''}
              minDate={invoiceDate ?? undefined}
              onMinDateRejected={() => setTooEarly(true)}
              className={invalid ? 'border-destructive bg-[var(--status-destructive-bg)]' : undefined}
              onChange={(iso) => {
                setTooEarly(false);
                if ((iso || null) !== (dueDate || null)) {
                  editor.commit('header:payment', buildOp.setHeader({ dueDate: iso || null }));
                }
              }}
              data-testid={DUE_DATE_ID} />
          </div>
        ) : null}
        data-testid="ReviewField__158bc6" />
      {shifted && (
        <p className="mt-1.5 text-xs text-muted-foreground" data-testid="invoice-inbox-review-due-date-shifted">
          {ui('invoiceInboxReviewDueDateShifted', { date: formatCalendarDate(requestedDueDate, locale), term: termName })}
        </p>
      )}
      {printedUnreachable && (
        <p className="mt-1.5 text-xs text-muted-foreground" data-testid="invoice-inbox-review-printed-due-date-unreachable">
          {ui('invoiceInboxReviewPrintedDueDateUnreachable', { printed: formatCalendarDate(printedDueDate, locale), due: formatCalendarDate(dueDate, locale) })}
        </p>
      )}
      {!printedUnreachable && printedDueDate && printedDueDate !== dueDate && !(shifted && printedDueDate === requestedDueDate) && (
        <p className="mt-1.5 text-xs text-muted-foreground" data-testid="invoice-inbox-review-printed-due-date">
          {printedBeforeInvoice
            ? ui('invoiceInboxReviewPrintedDueDateBeforeInvoice', { date: formatCalendarDate(printedDueDate, locale) })
            : ui('invoiceInboxReviewPrintedDueDate', { date: formatCalendarDate(printedDueDate, locale) })}
        </p>
      )}
      {printedTermsOnly && (
        <p className="mt-1.5 text-xs text-muted-foreground" data-testid="invoice-inbox-review-printed-payment-terms">
          {ui('invoiceInboxReviewPrintedPaymentTerms', { text: printedTermsText })}
        </p>
      )}
    </div>
  );
}

export default function InvoiceInboxReviewPayment({ header, missing, editable, locked, locale, organizationId }) {
  const ui = useUI();
  return (
    <>
      <PaymentTermField
        header={header}
        missing={!locked && missing.has('paymentTerms')}
        editable={editable}
        locked={locked}
        organizationId={organizationId}
        data-testid="PaymentTermField__158bc6" />
      <DueDateField
        key={JSON.stringify([header?.invoiceDate, header?.dueDate])}
        header={header}
        editable={editable}
        locked={locked}
        locale={locale}
        data-testid="DueDateField__158bc6" />
      {header?.mixedPaymentSchedule && (
        <p className="col-span-2 rounded-md bg-[var(--status-warning-bg)] p-2 text-xs text-status-warning-foreground" role="status" data-testid="invoice-inbox-review-mixed-schedule">
          {ui(header.printedDueDate ? 'invoiceInboxReviewMixedSchedule' : 'invoiceInboxReviewMixedScheduleUnresolved', {
            date: formatCalendarDate(header.printedDueDate, locale),
          })}
        </p>
      )}
    </>
  );
}
