// @covers tools/app-shell/src/pages/MyCompaniesPage.jsx

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { formatCalendarDate } from '@/lib/dateOnly.js';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { UPGRADE_ERROR_CODES } from '@/lib/upgrade/api.js';
import MyCompaniesPage from '../MyCompaniesPage.jsx';
import enUS from '@/locales/en_US.json';
import esES from '@/locales/es_ES.json';
import esAR from '@/locales/es_AR.json';

const navigateMock = vi.fn();
const switchToMock = vi.fn();
const fetchCompanyEnvironmentsMock = vi.fn();
const fetchMyInvitationsMock = vi.fn();
const createPortalSessionMock = vi.fn();
const getSubscriptionMock = vi.fn();
const toastErrorMock = vi.fn();
const toastSuccessMock = vi.fn();
const answerInvitationMock = vi.fn();
const renameCompanyMock = vi.fn();
const leaveCompanyMock = vi.fn();
const logoutMock = vi.fn();
const trackViewedMock = vi.fn();
const trackEnterClickedMock = vi.fn();
const trackEnterFailedMock = vi.fn();
let environmentSwitch = {};

let searchParams = new URLSearchParams();
vi.mock('react-router-dom', () => ({
  useNavigate: () => navigateMock,
  useSearchParams: () => [searchParams],
}));

// Interpolating identity translator: a raw key shows up as itself, so an assertion on a key proves
// the component asked for it, and `{param}` values are kept visible.
vi.mock('@/i18n', () => ({
  useUI: () => (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
  useLocaleSwitch: () => ({ locale: 'es_ES' }),
}));

// ETP-6733 — the in-app actions ship behind `company-actions`; on unless a test turns it off.
const flagState = vi.hoisted(() => ({ companyActions: true }));
vi.mock('@/lib/flags', () => ({
  COMPANY_ACTIONS: 'company-actions',
  useFeatureFlag: (key) => (key === 'company-actions' ? flagState.companyActions : false),
}));

vi.mock('@/auth/useLogout.js', () => ({
  useLogout: () => logoutMock,
}));

vi.mock('@/hooks/useEnvironmentSwitch.js', () => ({
  ENVIRONMENT_LIST_REFRESH_EVENT: 'etendo:refresh-environments',
  useEnvironmentSwitch: (...args) => {
    environmentSwitch.args = args;
    return {
      switchTo: switchToMock,
      switching: null,
      currentClientId: 'own-1',
      ...environmentSwitch.overrides,
    };
  },
}));

// The real error vocabulary is kept: the page picks its toast by `INVITATION_ANSWER_ERRORS`.
vi.mock('@/lib/myCompanies/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchCompanyEnvironments: (...args) => fetchCompanyEnvironmentsMock(...args),
  fetchMyInvitations: (...args) => fetchMyInvitationsMock(...args),
  answerInvitation: (...args) => answerInvitationMock(...args),
  renameCompany: (...args) => renameCompanyMock(...args),
  leaveCompany: (...args) => leaveCompanyMock(...args),
}));

const trackSubscriptionOpenedMock = vi.fn();
const trackManageClickedMock = vi.fn();
// The source vocabulary and its parser stay real; only the emitters are spied on.
vi.mock('@/lib/myCompanies/telemetry.js', async (importOriginal) => ({
  ...(await importOriginal()),
  trackMyCompaniesViewed: (...args) => trackViewedMock(...args),
  trackMyCompaniesEnterClicked: (...args) => trackEnterClickedMock(...args),
  trackMyCompaniesEnterFailed: (...args) => trackEnterFailedMock(...args),
  trackMyCompaniesSubscriptionOpened: (...args) => trackSubscriptionOpenedMock(...args),
  trackSubscriptionManageClicked: (...args) => trackManageClickedMock(...args),
}));

// The real module's error table is kept: the page recognizes the portal's NO_SUBSCRIPTION refusal by
// `UPGRADE_ERROR_CODES.portalNoSubscription`, so the test must share that constant with it.
vi.mock('@/lib/upgrade/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  createPortalSession: (...args) => createPortalSessionMock(...args),
  getSubscription: (...args) => getSubscriptionMock(...args),
}));

vi.mock('sonner', () => ({
  toast: {
    error: (...args) => toastErrorMock(...args),
    success: (...args) => toastSuccessMock(...args),
  },
}));

// Render dropdown content unconditionally so the row actions can be asserted without driving
// Radix pointer events in jsdom.
vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }) => <div>{children}</div>,
  DropdownMenuContent: ({ children }) => <div>{children}</div>,
  DropdownMenuItem: ({ children, onSelect, disabled, ...props }) => (
    <button type="button" disabled={disabled} onClick={onSelect} {...props}>{children}</button>
  ),
}));

const RENEWAL_AT = '2026-12-15T00:00:00Z';
const SHORT_DATE = { day: 'numeric', month: 'short', year: 'numeric' };
const RENEWAL_LABEL = formatCalendarDate(RENEWAL_AT, 'es_ES', SHORT_DATE);
// ETP-5051 O-1b — `renewalAt` is per environment in `GET /sws/go/environments`, already null
// unless that environment's own subscription is renewing.
const OWNED_PRODUCTIVE = {
  clientId: 'own-1',
  clientName: 'GOClient',
  adminUserId: 'u-1',
  relationship: 'OWNER',
  plan: 'productive',
  subscriptionStatus: 'CURRENT',
  renewalAt: RENEWAL_AT,
  userCount: 4,
};
const OWNED_DEMO = {
  clientId: 'own-2',
  clientName: 'GOClient Retail',
  adminUserId: 'u-2',
  relationship: 'OWNER',
  plan: 'free',
  trialDaysRemaining: 12,
  userCount: 2,
};
const INVITED = {
  clientId: 'inv-1',
  clientName: 'Distribuciones Norte',
  adminUserId: 'u-3',
  relationship: 'INVITED',
  plan: 'free',
  ownerName: 'Laura Morat',
  roleName: 'laura personal',
  roleIsClientAdmin: false,
  roleTemplateNames: ['Finance'],
};

beforeEach(() => {
  vi.clearAllMocks();
  flagState.companyActions = true;
  environmentSwitch = {};
  searchParams = new URLSearchParams();
  fetchCompanyEnvironmentsMock.mockResolvedValue([OWNED_PRODUCTIVE, OWNED_DEMO, INVITED]);
  fetchMyInvitationsMock.mockResolvedValue([]);
});

describe('MyCompaniesPage', () => {
  it('turns off the switch hook list fetch, since the page reads its own detailed list', async () => {
    render(<MyCompaniesPage />);
    await screen.findByTestId('my-companies-owned');

    expect(environmentSwitch.args).toEqual([{ enabled: false }]);
  });

  it('lists owned companies with plan, renewal and user count', async () => {
    render(<MyCompaniesPage />);

    const productive = await screen.findByTestId('my-companies-owned-own-1');
    expect(productive).toHaveTextContent('GOClient');
    expect(productive).toHaveTextContent('environmentProductive');
    expect(productive).toHaveTextContent('4');
    expect(productive).toHaveTextContent(RENEWAL_LABEL);

    const demo = screen.getByTestId('my-companies-owned-own-2');
    expect(demo).toHaveTextContent('environmentDemo');
    expect(demo).toHaveTextContent('environmentTrialDaysRemaining');
    expect(screen.getByText(/myCompaniesOwnedSection · 2/)).toBeInTheDocument();
  });

  // ETP-6731 — the plan cell carries the catalog plan and price of the row's open subscription.
  // toHaveTextContent collapses the element's whitespace (formatCurrency emits a non-breaking space).
  const planText = (key, plan, value) =>
    `${key} ${JSON.stringify({ plan, price: formatCurrency('EUR', value) })}`.replace(/\s+/g, ' ');

  it('shows the plan name and its catalog price per billing interval', async () => {
    fetchCompanyEnvironmentsMock.mockResolvedValue([
      { ...OWNED_PRODUCTIVE, planName: 'Pro', planDisplayPrice: '45.00', planCurrency: 'EUR',
        planBillingInterval: 'month' },
      { ...OWNED_PRODUCTIVE, clientId: 'own-3', planName: 'Core', planDisplayPrice: '250',
        planCurrency: 'EUR', planBillingInterval: 'year' },
      { ...OWNED_PRODUCTIVE, clientId: 'own-4', planName: 'Scale', planDisplayPrice: '85',
        planCurrency: 'EUR', planBillingInterval: 'week' },
    ]);

    render(<MyCompaniesPage />);

    const monthly = await screen.findByTestId('my-companies-plan-own-1');
    expect(monthly).toHaveTextContent(
      planText('myCompaniesPlanPricePerMonth', 'Pro', 45),
    );
    expect(screen.getByTestId('my-companies-plan-own-3')).toHaveTextContent(
      planText('myCompaniesPlanPricePerYear', 'Core', 250),
    );
    // An interval the page has no copy for shows the price without a period, never a raw key.
    expect(screen.getByTestId('my-companies-plan-own-4')).toHaveTextContent(
      planText('myCompaniesPlanPrice', 'Scale', 85),
    );
  });

  it('keeps the productive label when the backend sends no catalog price', async () => {
    fetchCompanyEnvironmentsMock.mockResolvedValue([
      { ...OWNED_PRODUCTIVE, planName: 'Pro', planDisplayPrice: null, planCurrency: 'EUR',
        planBillingInterval: 'month' },
    ]);

    render(<MyCompaniesPage />);

    expect(await screen.findByTestId('my-companies-plan-own-1'))
      .toHaveTextContent('environmentProductive');
  });

  it('dates the renewal from the environment, never from the stored grace anchor', async () => {
    fetchCompanyEnvironmentsMock.mockResolvedValue([
      {
        ...OWNED_PRODUCTIVE,
        subscriptionStatus: 'PAST_DUE',
        renewalDueAt: '2026-09-01T00:00:00Z',
        renewalAt: null,
      },
    ]);

    render(<MyCompaniesPage />);

    const productive = await screen.findByTestId('my-companies-owned-own-1');
    expect(productive).not.toHaveTextContent(formatCalendarDate('2026-09-01T00:00:00Z', 'es_ES', SHORT_DATE));
    expect(productive).toHaveTextContent('—');
    expect(screen.getByTestId('my-companies-commercial-own-1')).toHaveTextContent('environmentPaymentGrace');
  });

  // The backend sends `renewalAt: null` for a subscription that is not renewing (past due,
  // scheduled to cancel); an older backend sends no key at all. Both read as no date.
  it.each([
    ['a null renewalAt', { renewalAt: null }],
    ['no renewalAt key', { renewalAt: undefined }],
  ])('shows no renewal date for %s', async (_case, override) => {
    fetchCompanyEnvironmentsMock.mockResolvedValue([{ ...OWNED_PRODUCTIVE, ...override }]);

    render(<MyCompaniesPage />);

    expect(await screen.findByTestId('my-companies-owned-own-1')).toHaveTextContent('—');
  });

  it('reads no subscription on load: every row carries its own renewal date', async () => {
    render(<MyCompaniesPage />);
    await screen.findByTestId('my-companies-owned-own-1');

    expect(getSubscriptionMock).not.toHaveBeenCalled();
  });

  // ETP-5051 O-1b — each row describes and manages ITS OWN environment, whatever environment the
  // session is in: the subscription endpoint now answers only the entered one, so a row that read
  // it would show the entered environment's date, and a portal opened without a client id would
  // open the entered environment's portal from another company's row.
  it('dates and manages every productive row as its own environment', async () => {
    const otherRenewal = '2027-03-02T00:00:00Z';
    const otherProductive = {
      ...OWNED_PRODUCTIVE, clientId: 'own-3', clientName: 'GOClient Export', renewalAt: otherRenewal,
    };
    fetchCompanyEnvironmentsMock.mockResolvedValue([OWNED_PRODUCTIVE, otherProductive]);
    createPortalSessionMock.mockResolvedValue({ url: 'https://billing.example/session-own-3' });
    const assignMock = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, assign: assignMock, pathname: '/' },
    });
    try {
      render(<MyCompaniesPage />);

      // The session is in own-1 (`currentClientId`); own-3 still shows its own date.
      expect(await screen.findByTestId('my-companies-owned-own-1')).toHaveTextContent(RENEWAL_LABEL);
      const other = screen.getByTestId('my-companies-owned-own-3');
      expect(other).toHaveTextContent(formatCalendarDate(otherRenewal, 'es_ES', SHORT_DATE));
      expect(other).not.toHaveTextContent(RENEWAL_LABEL);

      await userEvent.click(screen.getByTestId('my-companies-manage-own-3'));

      expect(trackManageClickedMock).toHaveBeenCalledWith('my_companies_menu');
      expect(createPortalSessionMock).toHaveBeenCalledTimes(1);
      expect(createPortalSessionMock).toHaveBeenCalledWith(expect.anything(), 'own-3');
      await waitFor(() => expect(assignMock).toHaveBeenCalledWith('https://billing.example/session-own-3'));
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    }
  });

  it('marks the current company and disables entering it', async () => {
    render(<MyCompaniesPage />);
    await screen.findByTestId('my-companies-owned');

    expect(screen.getByTestId('my-companies-current-own-1')).toBeInTheDocument();
    expect(screen.queryByTestId('my-companies-current-own-2')).not.toBeInTheDocument();
    expect(screen.getByTestId('my-companies-enter-own-1')).toBeDisabled();
    expect(screen.getByTestId('my-companies-enter-own-2')).toBeEnabled();
  });

  it('enters another company through the shared environment switch', async () => {
    switchToMock.mockResolvedValue(true);
    render(<MyCompaniesPage />);

    await userEvent.click(await screen.findByTestId('my-companies-enter-own-2'));

    expect(switchToMock).toHaveBeenCalledWith(OWNED_DEMO);
    expect(toastErrorMock).not.toHaveBeenCalled();
    expect(trackEnterClickedMock).toHaveBeenCalledWith(OWNED_DEMO);
    expect(trackEnterFailedMock).not.toHaveBeenCalled();
  });

  it('tells the user when a company cannot be entered', async () => {
    switchToMock.mockResolvedValue(false);
    render(<MyCompaniesPage />);

    await userEvent.click(await screen.findByTestId('my-companies-enter-inv-1'));

    expect(toastErrorMock).toHaveBeenCalledWith(expect.stringContaining('myCompaniesEnterError'));
    expect(trackEnterClickedMock).toHaveBeenCalledWith(INVITED);
    expect(trackEnterFailedMock).toHaveBeenCalledWith(INVITED);
  });

  it('tracks the visit once, counting the companies the account can enter', async () => {
    render(<MyCompaniesPage />);
    await screen.findByTestId('my-companies-owned');

    expect(trackViewedMock).toHaveBeenCalledTimes(1);
    expect(trackViewedMock).toHaveBeenCalledWith(3, 'direct');
  });

  // ETP-6060 — a billing CTA names itself in `from`; anything unknown is a direct visit.
  it.each([
    ['from=quota_banner', 'quota_banner'],
    ['from=blocked_screen', 'blocked_screen'],
    ['from=somewhere-else', 'direct'],
  ])('attributes the visit for %s', async (query, source) => {
    searchParams = new URLSearchParams(query);
    render(<MyCompaniesPage />);
    await screen.findByTestId('my-companies-owned');

    expect(trackViewedMock).toHaveBeenCalledWith(3, source);
  });

  it('lists invited companies with the translated role and the owner', async () => {
    render(<MyCompaniesPage />);

    const row = await screen.findByTestId('my-companies-invited-inv-1');
    expect(row).toHaveTextContent('Distribuciones Norte');
    expect(row).toHaveTextContent('roleNameFinance');
    expect(row).toHaveTextContent('Laura Morat');
    expect(screen.queryByTestId('my-companies-actions-inv-1')).not.toBeInTheDocument();
  });

  it('labels a client-admin role with the localized admin label', async () => {
    fetchCompanyEnvironmentsMock.mockResolvedValue([{ ...INVITED, roleIsClientAdmin: true }]);
    render(<MyCompaniesPage />);

    expect(await screen.findByTestId('my-companies-invited-inv-1')).toHaveTextContent('roleNameAdmin');
  });

  it('offers subscription management only on the productive owned company', async () => {
    render(<MyCompaniesPage />);
    await screen.findByTestId('my-companies-owned');

    expect(screen.getByTestId('my-companies-manage-own-1')).toBeInTheDocument();
    expect(screen.queryByTestId('my-companies-manage-own-2')).not.toBeInTheDocument();
  });

  // ETP-6060 — the subscription moved here from "Cuenta": each productive owned row unfolds into
  // that company's own subscription. Invited companies and demos never offer it.
  it('offers the subscription only on the productive owned company', async () => {
    render(<MyCompaniesPage />);
    await screen.findByTestId('my-companies-owned');

    expect(screen.getByTestId('my-companies-subscription-toggle-own-1')).toBeInTheDocument();
    expect(screen.queryByTestId('my-companies-subscription-toggle-own-2')).not.toBeInTheDocument();
    expect(screen.queryByTestId('my-companies-subscription-toggle-inv-1')).not.toBeInTheDocument();
  });

  it("unfolds a row into that company's own subscription and folds it back", async () => {
    const otherProductive = { ...OWNED_PRODUCTIVE, clientId: 'own-3', clientName: 'GOClient Export' };
    fetchCompanyEnvironmentsMock.mockResolvedValue([OWNED_PRODUCTIVE, otherProductive]);
    getSubscriptionMock.mockResolvedValue({
      hasSubscription: true, plan: 'Pro', planName: 'Pro', status: 'active', planQuotas: [],
    });
    render(<MyCompaniesPage />);

    const toggle = await screen.findByTestId('my-companies-subscription-toggle-own-3');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveTextContent('myCompaniesHideSubscription');
    const panel = screen.getByTestId('my-companies-subscription-own-3');
    expect(await screen.findByTestId('SubscriptionSection__plan')).toHaveTextContent('Pro');
    expect(panel).toContainElement(screen.getByTestId('SubscriptionSection__plan'));
    // Not the session's company (own-1): the row names its own.
    expect(getSubscriptionMock).toHaveBeenCalledTimes(1);
    expect(getSubscriptionMock).toHaveBeenCalledWith(expect.anything(), 'own-3');
    expect(screen.queryByTestId('my-companies-subscription-own-1')).not.toBeInTheDocument();

    await userEvent.click(toggle);
    expect(screen.queryByTestId('my-companies-subscription-own-3')).not.toBeInTheDocument();
    // Only the opening is counted, not the folding.
    expect(trackSubscriptionOpenedMock).toHaveBeenCalledTimes(1);
    expect(trackSubscriptionOpenedMock).toHaveBeenCalledWith('toggle');
  });

  // ETP-6060 — a billing banner's CTA lands here with the session's company named.
  it('unfolds the company named by the subscription query parameter', async () => {
    searchParams = new URLSearchParams('subscription=own-1');
    getSubscriptionMock.mockResolvedValue({ hasSubscription: false });
    render(<MyCompaniesPage />);

    expect(await screen.findByTestId('my-companies-subscription-own-1')).toBeInTheDocument();
    expect(screen.getByTestId('my-companies-subscription-toggle-own-1'))
      .toHaveAttribute('aria-expanded', 'true');
    expect(getSubscriptionMock).toHaveBeenCalledWith(expect.anything(), 'own-1');
    expect(trackSubscriptionOpenedMock).toHaveBeenCalledTimes(1);
    expect(trackSubscriptionOpenedMock).toHaveBeenCalledWith('link');
  });

  it('ignores a subscription query parameter naming a demo row', async () => {
    searchParams = new URLSearchParams('subscription=own-2');
    render(<MyCompaniesPage />);
    await screen.findByTestId('my-companies-owned');

    expect(screen.queryByTestId('my-companies-subscription-own-2')).not.toBeInTheDocument();
    expect(getSubscriptionMock).not.toHaveBeenCalled();
    expect(trackSubscriptionOpenedMock).not.toHaveBeenCalled();
  });

  it('opens the billing portal from the subscription action', async () => {
    createPortalSessionMock.mockResolvedValue({ url: 'https://billing.example/session' });
    const assignMock = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, assign: assignMock, pathname: '/' },
    });
    try {
      render(<MyCompaniesPage />);
      await userEvent.click(await screen.findByTestId('my-companies-manage-own-1'));

      await waitFor(() => expect(assignMock).toHaveBeenCalledWith('https://billing.example/session'));
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    }
  });

  it('reports a portal failure instead of navigating', async () => {
    createPortalSessionMock.mockRejectedValue(new Error('provider down'));
    render(<MyCompaniesPage />);

    await userEvent.click(await screen.findByTestId('my-companies-manage-own-1'));

    await waitFor(() => expect(toastErrorMock).toHaveBeenCalledWith('subscriptionManageError'));
  });

  // A row whose environment has no purchase of its own (404 NO_SUBSCRIPTION) is not a transient
  // failure: "please try again" would send the user round in circles.
  it('says the company has no subscription to manage when the portal finds none', async () => {
    createPortalSessionMock.mockRejectedValue(Object.assign(new Error('no subscription'), {
      code: UPGRADE_ERROR_CODES.portalNoSubscription, status: 404,
    }));
    render(<MyCompaniesPage />);

    await userEvent.click(await screen.findByTestId('my-companies-manage-own-1'));

    await waitFor(() => expect(toastErrorMock).toHaveBeenCalledWith('upgradePortalNoSubscription'));
    expect(toastErrorMock).not.toHaveBeenCalledWith('subscriptionManageError');
  });

  it('shows an open invitation as a notice and not as an invited row', async () => {
    fetchCompanyEnvironmentsMock.mockResolvedValue([
      OWNED_PRODUCTIVE,
      { ...INVITED, clientId: 'inv-2', clientName: 'Ferreteria Sol' },
    ]);
    fetchMyInvitationsMock.mockResolvedValue([{
      id: 'i-1',
      clientId: 'inv-2',
      clientName: 'Ferreteria Sol',
      status: 'SENT',
      invitedAt: '2026-10-11T10:00:00Z',
      inviterName: 'Marta Sol',
    }]);
    render(<MyCompaniesPage />);

    const notice = await screen.findByTestId('my-companies-invitation-i-1');
    expect(notice).toHaveTextContent('myCompaniesInvitationTitle');
    expect(notice).toHaveTextContent('Ferreteria Sol');
    expect(notice).toHaveTextContent('Marta Sol');
    expect(screen.getByTestId('my-companies-invitation-accept-i-1')).toBeEnabled();
    expect(screen.getByTestId('my-companies-invitation-decline-i-1')).toBeEnabled();
    expect(screen.queryByTestId('my-companies-invited')).not.toBeInTheDocument();
  });

  // ETP-6733 — answering a pending invitation without the email link.
  describe('answering a pending invitation', () => {
    const PENDING = {
      id: 'i-1',
      clientId: 'inv-2',
      clientName: 'Ferreteria Sol',
      status: 'SENT',
      invitedAt: '2026-10-11T10:00:00Z',
      inviterName: 'Marta Sol',
    };
    const ACCEPTED_ROW = { ...INVITED, clientId: 'inv-2', clientName: 'Ferreteria Sol' };

    beforeEach(() => {
      fetchCompanyEnvironmentsMock.mockResolvedValue([OWNED_PRODUCTIVE, ACCEPTED_ROW]);
      fetchMyInvitationsMock.mockResolvedValue([PENDING]);
    });

    it('accepts in place and moves the company to the invited section', async () => {
      answerInvitationMock.mockResolvedValue({ status: 'success', clientName: 'Ferreteria Sol' });
      fetchMyInvitationsMock.mockResolvedValueOnce([PENDING])
        .mockResolvedValue([{ ...PENDING, status: 'ACCEPTED' }]);
      render(<MyCompaniesPage />);

      await userEvent.click(await screen.findByTestId('my-companies-invitation-accept-i-1'));

      expect(answerInvitationMock).toHaveBeenCalledWith(expect.any(String), 'i-1', 'accept');
      expect(await screen.findByTestId('my-companies-invited')).toBeInTheDocument();
      expect(screen.queryByTestId('my-companies-invitation-i-1')).not.toBeInTheDocument();
      expect(toastSuccessMock).toHaveBeenCalledWith(
        'myCompaniesInvitationAccepted {"company":"Ferreteria Sol"}');
      // A silent refresh: the page never fell back to its loading state.
      expect(screen.queryByTestId('my-companies-loading')).not.toBeInTheDocument();
    });

    it('declines only after confirming, then drops the notice', async () => {
      answerInvitationMock.mockResolvedValue({ status: 'success', clientName: 'Ferreteria Sol' });
      fetchCompanyEnvironmentsMock.mockResolvedValue([OWNED_PRODUCTIVE]);
      fetchMyInvitationsMock.mockResolvedValueOnce([PENDING])
        .mockResolvedValue([{ ...PENDING, status: 'DECLINED' }]);
      render(<MyCompaniesPage />);

      await userEvent.click(await screen.findByTestId('my-companies-invitation-decline-i-1'));
      expect(answerInvitationMock).not.toHaveBeenCalled();
      expect(await screen.findByText(/myCompaniesInvitationDeclineTitle/)).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'myCompaniesInvitationDecline' }));

      expect(answerInvitationMock).toHaveBeenCalledWith(expect.any(String), 'i-1', 'decline');
      await waitFor(() => expect(screen.queryByTestId('my-companies-invitation-i-1'))
        .not.toBeInTheDocument());
      expect(toastSuccessMock).toHaveBeenCalledWith(
        'myCompaniesInvitationDeclined {"company":"Ferreteria Sol"}');
      await waitFor(() => expect(screen.queryByText(/myCompaniesInvitationDeclineTitle/))
        .not.toBeInTheDocument());
    });

    it('says the invitation is gone when it closed meanwhile, and refreshes', async () => {
      answerInvitationMock.mockRejectedValue(Object.assign(new Error('closed'), {
        status: 400, code: 'INVITATION_CLOSED',
      }));
      render(<MyCompaniesPage />);

      await userEvent.click(await screen.findByTestId('my-companies-invitation-accept-i-1'));

      await waitFor(() => expect(toastErrorMock).toHaveBeenCalledWith(
        'myCompaniesInvitationClosed {"company":"Ferreteria Sol"}'));
      await waitFor(() => expect(fetchMyInvitationsMock).toHaveBeenCalledTimes(2));
    });

    it('falls back to a generic message for any other failure', async () => {
      answerInvitationMock.mockRejectedValue(Object.assign(new Error('boom'), { status: 500 }));
      render(<MyCompaniesPage />);

      await userEvent.click(await screen.findByTestId('my-companies-invitation-accept-i-1'));

      await waitFor(() => expect(toastErrorMock).toHaveBeenCalledWith(
        'myCompaniesInvitationAnswerError {"company":"Ferreteria Sol"}'));
    });

    it('disables every answer while one is in flight', async () => {
      let settle;
      answerInvitationMock.mockReturnValue(new Promise((resolve) => { settle = resolve; }));
      render(<MyCompaniesPage />);

      await userEvent.click(await screen.findByTestId('my-companies-invitation-accept-i-1'));

      expect(screen.getByTestId('my-companies-invitation-accept-i-1')).toBeDisabled();
      expect(screen.getByTestId('my-companies-invitation-decline-i-1')).toBeDisabled();
      settle({ status: 'success' });
      await waitFor(() => expect(fetchMyInvitationsMock).toHaveBeenCalledTimes(2));
    });
  });

  it('still lists the companies when the invitations cannot be read', async () => {
    fetchMyInvitationsMock.mockRejectedValue(new Error('boom'));
    render(<MyCompaniesPage />);

    expect(await screen.findByTestId('my-companies-owned')).toBeInTheDocument();
    expect(screen.queryByTestId('my-companies-invitations')).not.toBeInTheDocument();
  });

  it('shows a retryable error when the companies cannot be read', async () => {
    fetchCompanyEnvironmentsMock.mockRejectedValueOnce(new Error('boom'));
    render(<MyCompaniesPage />);

    await userEvent.click(await screen.findByTestId('my-companies-retry'));

    expect(await screen.findByTestId('my-companies-owned')).toBeInTheDocument();
    expect(fetchCompanyEnvironmentsMock).toHaveBeenCalledTimes(2);
    expect(trackViewedMock).toHaveBeenCalledTimes(1);
  });

  it('shows the empty state when the account has no companies', async () => {
    fetchCompanyEnvironmentsMock.mockResolvedValue([]);
    render(<MyCompaniesPage />);

    expect(await screen.findByTestId('my-companies-empty')).toBeInTheDocument();
  });

  it('starts a new company from the upgrade flow', async () => {
    render(<MyCompaniesPage />);

    await userEvent.click(screen.getByTestId('my-companies-new'));

    expect(navigateMock).toHaveBeenCalledWith('/upgrade');
  });

  describe('renaming an owned company', () => {
    it('offers rename on every owned row, demo included, and manage only where something was paid',
      async () => {
        render(<MyCompaniesPage />);
        await screen.findByTestId('my-companies-owned');

        expect(screen.getByTestId('my-companies-rename-own-1')).toBeInTheDocument();
        expect(screen.getByTestId('my-companies-rename-own-2')).toBeInTheDocument();
        expect(screen.getByTestId('my-companies-manage-own-1')).toBeInTheDocument();
        expect(screen.queryByTestId('my-companies-manage-own-2')).not.toBeInTheDocument();
        expect(screen.queryByTestId('my-companies-rename-inv-1')).not.toBeInTheDocument();
      });

    it('opens on the current name and saves the trimmed new one', async () => {
      renameCompanyMock.mockResolvedValue({ status: 'success', clientId: 'own-2', clientName: 'Retail Sur' });
      const refreshed = vi.fn();
      globalThis.addEventListener('etendo:refresh-environments', refreshed);
      render(<MyCompaniesPage />);

      await userEvent.click(await screen.findByTestId('my-companies-rename-own-2'));
      const input = screen.getByTestId('my-companies-rename-input');
      expect(input).toHaveValue('GOClient Retail');
      expect(input).toHaveAttribute('maxLength', '60');
      await userEvent.clear(input);
      await userEvent.type(input, '  Retail Sur  {Enter}');

      await waitFor(() => expect(renameCompanyMock)
        .toHaveBeenCalledWith(expect.any(String), 'own-2', 'Retail Sur'));
      expect(toastSuccessMock).toHaveBeenCalledWith('myCompaniesRenamed {"company":"Retail Sur"}');
      await waitFor(() => expect(screen.queryByTestId('my-companies-rename-input')).not.toBeInTheDocument());
      // The side-menu switcher re-reads the list, so the new name shows there without a reload.
      expect(refreshed).toHaveBeenCalled();
      globalThis.removeEventListener('etendo:refresh-environments', refreshed);
    });

    it('cannot save an empty or unchanged name', async () => {
      render(<MyCompaniesPage />);
      await userEvent.click(await screen.findByTestId('my-companies-rename-own-1'));
      const input = screen.getByTestId('my-companies-rename-input');

      await userEvent.type(input, '{Enter}');
      await userEvent.clear(input);
      await userEvent.type(input, '   {Enter}');

      expect(renameCompanyMock).not.toHaveBeenCalled();
    });

    it('keeps the dialog open with a clear message when the name is taken', async () => {
      renameCompanyMock.mockRejectedValue(Object.assign(new Error('taken'),
        { status: 409, code: 'CLIENT_NAME_IN_USE' }));
      render(<MyCompaniesPage />);

      await userEvent.click(await screen.findByTestId('my-companies-rename-own-1'));
      const input = screen.getByTestId('my-companies-rename-input');
      await userEvent.clear(input);
      await userEvent.type(input, 'Taken{Enter}');

      await waitFor(() => expect(toastErrorMock).toHaveBeenCalledWith('myCompaniesRenameNameInUse'));
      expect(screen.getByTestId('my-companies-rename-input')).toHaveValue('Taken');
    });
  });

  describe('leaving an invited company', () => {
    it('offers leave only on invited rows', async () => {
      render(<MyCompaniesPage />);
      await screen.findByTestId('my-companies-invited');

      expect(screen.getByTestId('my-companies-leave-inv-1')).toBeInTheDocument();
      expect(screen.queryByTestId('my-companies-leave-own-1')).not.toBeInTheDocument();
    });

    it('leaves after confirming and drops the row, staying signed in', async () => {
      leaveCompanyMock.mockResolvedValue({ status: 'success', clientId: 'inv-1' });
      fetchCompanyEnvironmentsMock.mockResolvedValueOnce([OWNED_PRODUCTIVE, OWNED_DEMO, INVITED])
        .mockResolvedValue([OWNED_PRODUCTIVE, OWNED_DEMO]);
      render(<MyCompaniesPage />);

      await userEvent.click(await screen.findByTestId('my-companies-leave-inv-1'));
      expect(leaveCompanyMock).not.toHaveBeenCalled();
      expect(screen.getByText('myCompaniesLeaveDescription')).toBeInTheDocument();
      await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'myCompaniesLeave' }));

      await waitFor(() => expect(leaveCompanyMock).toHaveBeenCalledWith(expect.any(String), 'inv-1'));
      expect(toastSuccessMock).toHaveBeenCalledWith('myCompaniesLeft {"company":"Distribuciones Norte"}');
      await waitFor(() => expect(screen.queryByTestId('my-companies-invited-inv-1')).not.toBeInTheDocument());
      expect(logoutMock).not.toHaveBeenCalled();
    });

    it('signs out after leaving the company the session is in', async () => {
      environmentSwitch.overrides = { currentClientId: 'inv-1' };
      leaveCompanyMock.mockResolvedValue({ status: 'success', clientId: 'inv-1' });
      render(<MyCompaniesPage />);

      await userEvent.click(await screen.findByTestId('my-companies-leave-inv-1'));
      expect(screen.getByText('myCompaniesLeaveDescriptionCurrent')).toBeInTheDocument();
      await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'myCompaniesLeave' }));

      await waitFor(() => expect(logoutMock).toHaveBeenCalledTimes(1));
    });

    it('explains a refusal without leaving', async () => {
      leaveCompanyMock.mockRejectedValue(Object.assign(new Error('owner'),
        { status: 403, code: 'OWNER_CANNOT_LEAVE' }));
      render(<MyCompaniesPage />);

      await userEvent.click(await screen.findByTestId('my-companies-leave-inv-1'));
      await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'myCompaniesLeave' }));

      await waitFor(() => expect(toastErrorMock)
        .toHaveBeenCalledWith('myCompaniesLeaveNotAllowed {"company":"Distribuciones Norte"}'));
      expect(logoutMock).not.toHaveBeenCalled();
      expect(screen.getByTestId('my-companies-invited-inv-1')).toBeInTheDocument();
    });
  });

  // The identity translator above cannot see a missing entry: useUI() would echo the raw key to
  // the user. The per-row refusal is new copy, so its key is pinned in every shipped dictionary.
  // ETP-6733 — with `company-actions` off the page is what it was before: the invitation points at
  // its email, and the row menu only exists to manage a paid subscription.
  describe('with the company-actions flag off', () => {
    beforeEach(() => {
      flagState.companyActions = false;
    });

    it('points a pending invitation at its email, with no answer buttons', async () => {
      fetchMyInvitationsMock.mockResolvedValue([{
        id: 'i-1', clientId: 'inv-2', clientName: 'Ferreteria Sol', status: 'SENT',
      }]);
      render(<MyCompaniesPage />);

      const notice = await screen.findByTestId('my-companies-invitation-i-1');
      expect(notice).toHaveTextContent('myCompaniesInvitationHint');
      expect(screen.queryByTestId('my-companies-invitation-accept-i-1')).not.toBeInTheDocument();
      expect(screen.queryByTestId('my-companies-invitation-decline-i-1')).not.toBeInTheDocument();
    });

    it('offers neither rename nor leave, and keeps the menu only where a subscription is managed',
      async () => {
        render(<MyCompaniesPage />);
        await screen.findByTestId('my-companies-invited');

        expect(screen.queryByTestId('my-companies-rename-own-1')).not.toBeInTheDocument();
        expect(screen.getByTestId('my-companies-manage-own-1')).toBeInTheDocument();
        expect(screen.queryByTestId('my-companies-actions-own-2')).not.toBeInTheDocument();
        expect(screen.queryByTestId('my-companies-invited-actions-inv-1')).not.toBeInTheDocument();
        expect(screen.queryByTestId('my-companies-leave-inv-1')).not.toBeInTheDocument();
      });
  });

  describe('copy in every shipped locale', () => {
    it.each([
      ['en_US', enUS],
      ['es_ES', esES],
      ['es_AR', esAR],
    ])('%s defines the no-subscription-to-manage message', (_name, dict) => {
      const value = dict.genericLabels?.[UPGRADE_ERROR_CODES.portalNoSubscription];
      expect(typeof value).toBe('string');
      expect(value.trim()).not.toBe('');
    });

    it.each([
      ['en_US', enUS],
      ['es_ES', esES],
    ])('%s defines the plan price copy with both placeholders', (_name, dict) => {
      for (const key of ['myCompaniesPlanPrice', 'myCompaniesPlanPricePerMonth',
        'myCompaniesPlanPricePerYear']) {
        expect(dict.genericLabels?.[key]).toContain('{plan}');
        expect(dict.genericLabels?.[key]).toContain('{price}');
      }
    });

    it.each([
      ['en_US', enUS],
      ['es_ES', esES],
      ['es_AR', esAR],
    ])('%s defines the invitation answer copy', (_name, dict) => {
      for (const key of ['myCompaniesInvitationAccept', 'myCompaniesInvitationDecline',
        'myCompaniesInvitationDeclineDescription', 'myCompaniesInvitationClosed',
        'myCompaniesInvitationAlreadyAccepted', 'myCompaniesInvitationAnswerError']) {
        expect(dict.genericLabels?.[key]?.trim()).toBeTruthy();
      }
      for (const key of ['myCompaniesInvitationAccepted', 'myCompaniesInvitationDeclined',
        'myCompaniesInvitationDeclineTitle']) {
        expect(dict.genericLabels?.[key]).toContain('{company}');
      }
    });

    it.each([
      ['en_US', enUS],
      ['es_ES', esES],
      ['es_AR', esAR],
    ])('%s defines the rename and leave copy', (_name, dict) => {
      for (const key of ['myCompaniesRename', 'myCompaniesRenameTitle', 'myCompaniesRenameLabel',
        'myCompaniesRenameConfirm', 'myCompaniesRenameNameInUse', 'myCompaniesRenameInvalid',
        'myCompaniesRenameError', 'myCompaniesLeave', 'myCompaniesLeaveDescription',
        'myCompaniesLeaveDescriptionCurrent']) {
        expect(dict.genericLabels?.[key]?.trim()).toBeTruthy();
      }
      for (const key of ['myCompaniesRenameDescription', 'myCompaniesRenamed', 'myCompaniesLeaveTitle',
        'myCompaniesLeft', 'myCompaniesLeaveNotAllowed', 'myCompaniesLeaveError']) {
        expect(dict.genericLabels?.[key]).toContain('{company}');
      }
    });

    it.each([
      ['en_US', enUS],
      ['es_ES', esES],
    ])('%s defines the subscription toggle copy', (_name, dict) => {
      for (const key of ['myCompaniesShowSubscription', 'myCompaniesHideSubscription']) {
        expect(dict.genericLabels?.[key]?.trim()).toBeTruthy();
      }
    });

    // Not a transient failure, so it must not read as the retry message it replaced.
    it.each([
      ['en_US', enUS],
      ['es_ES', esES],
    ])('%s does not reuse the try-again sentence for it', (_name, dict) => {
      expect(dict.genericLabels[UPGRADE_ERROR_CODES.portalNoSubscription])
        .not.toBe(dict.genericLabels.subscriptionManageError);
    });
  });
});
