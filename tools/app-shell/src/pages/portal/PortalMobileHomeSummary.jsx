import { CalendarBlankIcon, CoinsIcon, MagnifyingGlassIcon } from '@phosphor-icons/react';

import { useUI } from '@/i18n';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { buildBalanceDisplay } from '@/components/currency-summary';
import { formatCalendarDate } from '@/lib/dateOnly.js';
import { PortalLogoTile } from './PortalShell.jsx';
import {
  PortalConvertedAmount, portalShowsConverted, usePortalLocale,
} from './PortalBits.jsx';

/** «Tienes N facturas pendientes de pago.», or that nothing is pending. */
function pendingSentence(ui, pendingCount) {
  if (pendingCount <= 0) return ui('portalNothingPending');
  const key = pendingCount === 1 ? 'portalPendingInvoicesSentence_one' : 'portalPendingInvoicesSentence_plural';
  return ui(key, { count: pendingCount });
}

/** "Total pendiente": one figure per currency, or the single converted "≈" one (CP-47). */
function pendingTotals(balances, showConverted, converted) {
  if (showConverted) {
    return [{
      key: 'converted',
      amount: <PortalConvertedAmount converted={converted} testId="portal-pending-hero-converted" data-testid="PortalConvertedAmount__97c2ae" />,
    }];
  }
  return balances.map((balance) => ({ key: balance.currency || 'none', amount: formatCurrency(balance.currency, balance.outstanding) }));
}

/**
 * The overdue badges: one per currency with its "Desde el …"; under the converted total, ONE badge
 * with the converted overdue figure and no date (it would mix currencies), or none when the backend
 * could not convert it. Only an overdue amount above zero is shown.
 */
function overdueEntries(balances, showConverted, convertedOverdue) {
  if (showConverted) {
    // The same "≈" text as the converted total (`buildBalanceDisplay`, behind `AmountText`).
    return convertedOverdue && convertedOverdue.amount > 0
      ? [{
        key: 'converted',
        amount: buildBalanceDisplay(convertedOverdue.currency, convertedOverdue.amount, {
          approximate: convertedOverdue.approximate === true,
        }).text,
        since: null,
      }]
      : [];
  }
  return balances
    .filter((balance) => balance.overdue > 0)
    .map((balance) => ({
      key: balance.currency || 'none',
      amount: formatCurrency(balance.currency, balance.overdue),
      since: balance.overdueSince,
    }));
}

/** The header row: the company's round logo, its name and "Portal de cliente", and the search. */
function SummaryHeader({ identity, logoUrl, onSearch }) {
  const ui = useUI();
  return (
    <header className="flex h-10 items-center gap-2" data-testid="portal-mobile-topbar">
      <PortalLogoTile identity={identity} logoUrl={logoUrl} size="lg" round fill decorative data-testid="PortalLogoTile__97c2ae" />
      <span className="flex min-w-0 flex-1 flex-col">
        {identity?.tenantName ? (
          <span className="truncate text-sm font-semibold leading-6 text-[#1B1A1F]" data-testid="portal-mobile-tenant-name">{identity.tenantName}</span>
        ) : null}
        <span className="truncate text-xs leading-4 tracking-[-0.005em] text-[#6B7280]">{ui('portalPageTitle')}</span>
      </span>
      <button
        type="button"
        aria-label={ui('portalSearch')}
        onClick={onSearch}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-[1.11px] border-[#C7CBD3] bg-white text-[#81848F] shadow-[0_1.11px_2.22px_rgba(27,26,31,0.05)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="portal-mobile-search"
      >
        <MagnifyingGlassIcon size={22} aria-hidden="true" data-testid="MagnifyingGlass__97c2ae" />
      </button>
    </header>
  );
}

/** "Total pendiente", its figure(s) beside the Coins circle, then the overdue badge row(s). */
function SummaryTotals({ totals, overdue }) {
  const ui = useUI();
  const bcpLocale = usePortalLocale();
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs leading-4 tracking-[-0.005em] text-[#555B6D]">{ui('portalTotalPending')}</span>
      {totals.map(({ key, amount }) => (
        <div key={key} className="flex items-center gap-2">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#F3F5F9] text-[#81848F]" aria-hidden="true">
            <CoinsIcon size={26.67} data-testid="Coins__97c2ae" />
          </span>
          <span className="min-w-0 truncate text-5xl font-normal leading-[48px] text-[#1B1A1F] tabular-nums" data-testid="portal-pending-hero-total">
            {amount}
          </span>
        </div>
      ))}
      {overdue.map(({ key, amount, since }) => (
        <div key={key} className="flex min-h-7 flex-wrap items-center gap-2" data-testid="portal-pending-hero-overdue-row">
          <span className="rounded-full bg-[#FEF0F4] px-3 py-1 text-sm leading-5 text-[#D50B3E]" data-testid="portal-pending-hero-overdue">
            {ui('portalOverdueAmount', { amount })}
          </span>
          {since ? (
            <span className="inline-flex items-center gap-1 text-xs leading-4 tracking-[-0.005em] text-[#40465C]" data-testid="portal-pending-hero-since">
              <CalendarBlankIcon size={14} className="text-[#81848F]" aria-hidden="true" data-testid="CalendarBlank__97c2ae" />
              {ui('portalSinceDate', { date: formatCalendarDate(since, bcpLocale) })}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/**
 * Mobile only: the summary card at the top of Inicio (designer's light redesign, 2026-12-03; it
 * replaced the dark card of 2026-11-25 with the same data). White, radius 0 0 32px 32px, padding
 * 16px 16px 20px, 20px between its blocks:
 * - the header: the company's round logo, its name and "Portal de cliente", and the search button
 *   (it toggles Inicio's search below the card);
 * - the greeting card: "Hola, <cliente>" and how many invoices are pending payment;
 * - "Total pendiente": one figure (the converted "≈" one when the customer owes in several
 *   currencies, CP-47), then the borderless overdue badge and "Desde el …" (`overdue` /
 *   `overdueSince` of `/home`), see {@link overdueEntries};
 * - "Ver facturas pendientes": opens the invoices list on its "pending" tab.
 */
export default function PortalMobileHomeSummary({
  identity, logoUrl, balances, converted = null, convertedOverdue = null, onSearch, onNavigate,
}) {
  const ui = useUI();
  const pendingCount = balances.reduce((sum, balance) => sum + balance.pendingCount, 0);
  const showConverted = portalShowsConverted(balances, converted);
  const totals = pendingTotals(balances, showConverted, converted);
  const overdue = overdueEntries(balances, showConverted, convertedOverdue);
  const viewPending = () => onNavigate({ view: 'list', kind: 'INVOICE', group: 'pending' });
  const name = identity?.businessPartnerName;
  return (
    <section
      className="-mx-4 flex shrink-0 flex-col gap-5 rounded-b-[32px] bg-white px-4 pb-5 pt-4 text-[#1B1A1F] md:hidden"
      data-testid="portal-pending-hero"
    >
      <SummaryHeader identity={identity} logoUrl={logoUrl} onSearch={onSearch} data-testid="SummaryHeader__97c2ae" />

      <div className="flex flex-col rounded-lg bg-[#F3F5F9] px-3 py-2" data-testid="portal-mobile-greeting">
        {name ? (
          <span className="truncate text-xs leading-4 tracking-[-0.005em] text-[#6B7280]" data-testid="portal-greeting-mobile">{ui('portalGreeting', { name })}</span>
        ) : null}
        <span className="text-base font-medium leading-6 tracking-[-0.005em] text-[#1B1A1F]">
          {pendingSentence(ui, pendingCount)}
        </span>
      </div>

      {totals.length > 0 ? <SummaryTotals totals={totals} overdue={overdue} data-testid="SummaryTotals__97c2ae" /> : null}

      {pendingCount > 0 ? (
        <button
          type="button"
          onClick={viewPending}
          className="flex h-10 w-full items-center justify-center rounded-full bg-[#325CFF] px-5 py-2 text-sm font-medium leading-6 text-white hover:bg-[#2849CC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          data-testid="portal-view-pending-invoices"
        >
          {ui('portalViewPendingInvoices')}
        </button>
      ) : null}
    </section>
  );
}
