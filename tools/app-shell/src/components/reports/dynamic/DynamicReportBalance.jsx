import { CheckCircleIcon } from '@phosphor-icons/react';
import { useUI } from '@/i18n';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { ReportError } from './reportChrome.jsx';

/**
 * ETP-6084 D8 — the Trial Balance's check, from the answer's `balance` ({ balanced, debitCreditDiff, closingDiff }):
 * total debit = total credit and the closing balances add up to zero. With a dimension filter or an account range
 * (`partial`) a mismatch is expected, so it is a warning banner, not an error.
 *
 * ETP-6083: a balance sheet's check ({ balanced, activo, pnPasivo, diff }, core `balanceCheck`): assets = equity and
 * liabilities. With a filter the result is partial; with a product filter (`productFiltered`) the opening balances
 * carry no product, so the prior years of a closed year are missing too. A filtered sheet is always the partial note, even
 * when it happens to balance (QA CP-8): a "balanced" line would read as proof of a balance that is only partial.
 * ETP-6722: an unbalanced sheet also lists `balance.unmapped`, the accounts with a balance outside the report.
 */
export default function DynamicReportBalance({ balance, partial = false, productFiltered = false }) {
  const ui = useUI();
  const sheet = 'activo' in balance;
  if (balance.balanced && !(sheet && partial)) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-status-success-foreground mb-3" data-testid="DynamicReportBalance__ok">
        <CheckCircleIcon className="w-4 h-4" data-testid="CheckCircle__balance" />{ui(sheet ? 'dynamicReportSheetBalanced' : 'dynamicReportBalanced')}
      </p>
    );
  }
  const text = sheet ? sheetText(balance, partial, productFiltered, ui) : trialText(balance, partial, ui);
  // A real mismatch is an error banner; a partial result (filters) is a warning banner.
  if (!partial) return (
    <ReportError
      className="mb-3"
      testId="DynamicReportBalance__error"
      data-testid="ReportError__7b8cfa">{text}</ReportError>
  );
  return (
    <ReportError
      tone="warning"
      className="mb-3"
      testId="DynamicReportBalance__partial"
      data-testid="ReportError__7b8cfa">{text}</ReportError>
  );
}

function trialText(balance, partial, ui) {
  return `${ui(partial ? 'dynamicReportBalancePartial' : 'dynamicReportUnbalanced')} ${ui('dynamicReportBalanceDiff', { debitCredit: formatCurrency(null, balance.debitCreditDiff), closing: formatCurrency(null, balance.closingDiff) })}`;
}

function sheetText(balance, partial, productFiltered, ui) {
  const lead = ui(partial ? 'dynamicReportSheetPartial' : 'dynamicReportSheetUnbalanced');
  const diff = ui('dynamicReportSheetDiff', { assets: formatCurrency(null, balance.activo), equity: formatCurrency(null, balance.pnPasivo), diff: formatCurrency(null, balance.diff) });
  const note = partial && productFiltered ? ` ${ui('dynamicReportSheetProductNote')}` : '';
  // ETP-6722 (CP-07): core names the accounts the sheet cannot place; their balance is what it is missing.
  const accounts = (balance.unmapped || []).map((a) => `${a.value} ${a.name} (${formatCurrency(null, a.amount)})`).join('; ');
  const unmapped = accounts ? ` ${ui('dynamicReportSheetUnmapped', { accounts })}` : '';
  return `${lead} ${diff}${note}${unmapped}`;
}
