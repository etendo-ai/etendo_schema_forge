// @covers tools/app-shell/src/components/upgrade/TrialExpiredScreen.jsx
// @covers tools/app-shell/src/components/upgrade/PlanCatalog.jsx
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const navigateMock = vi.fn();
vi.mock('react-router-dom', () => ({ useNavigate: () => navigateMock }));
vi.mock('@/i18n', () => ({ useUI: () => key => key, getStoredLocale: () => 'es_ES' }));
vi.mock('@/auth/api.js', () => ({ detectBaseUrl: () => 'http://tomcat.example/etendo' }));
vi.mock('@/lib/observability.js', () => ({ track: vi.fn() }));

const fetchPlansMock = vi.fn();
vi.mock('@/lib/upgrade/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchPlans: (...args) => fetchPlansMock(...args),
}));

import { TrialExpiredScreen } from '../TrialExpiredScreen.jsx';
import { UPGRADE_ERROR_CODES } from '@/lib/upgrade/api.js';
import { PRICING_LINKS, SALES_CONTACT_URL } from '@/lib/upgrade/pricing.js';
import { track } from '@/lib/observability.js';

/**
 * GT-69 — an expired demo trial shows the plans themselves; choosing one opens the checkout on the
 * step after the Plan step. The catalog is the one /upgrade reads (GET /sws/go/plans).
 */

const CORE = {
  planKey: 'core', name: 'Core', displayPrice: '25.0000', currency: 'EUR', billingInterval: 'month',
  freeTrialDays: 30, quotas: [],
};
const PRO = { ...CORE, planKey: 'pro', name: 'Pro', displayPrice: '45.0000', includesApi: true, highlight: 'popular' };
const PRO_ANNUAL = { ...PRO, planKey: 'pro-annual', displayPrice: '450.0000', billingInterval: 'year', freeTrialDays: 0 };

function trackedEvents(name) {
  return track.mock.calls.filter(([eventName]) => eventName === name).map(([, properties]) => properties);
}

async function renderScreen(accountActions = <button type="button" data-testid="account-actions">logout</button>) {
  render(<TrialExpiredScreen accountActions={accountActions} />);
  await waitFor(() => expect(screen.queryByTestId('upgrade-plans-loading')).not.toBeInTheDocument());
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchPlansMock.mockResolvedValue([CORE, PRO, PRO_ANNUAL]);
});

describe('TrialExpiredScreen', () => {
  it('shows the plans of the catalog, Enterprise apart, instead of an upgrade button', async () => {
    await renderScreen();

    expect(screen.getByTestId('blocked-access-title')).toHaveTextContent('trialExpiredPlansTitle');
    // The catalog still offers the free first month, so the subtitle promises it.
    expect(screen.getByTestId('blocked-access-message')).toHaveTextContent('trialExpiredPlansSubtitle');
    // GT-69 design — only an indicator of "1 · Plan  2 · Pago", on its first step.
    expect(screen.getByTestId('trial-expired-steps')).toHaveTextContent('1 · upgradeCheckoutStepPlan');
    expect(screen.getByTestId('trial-expired-steps')).toHaveTextContent('2 · upgradeCheckoutStepPayment');
    expect(screen.getByTestId('upgrade-plan-card-core')).toBeInTheDocument();
    expect(screen.getByTestId('upgrade-plan-card-pro')).toBeInTheDocument();
    expect(within(screen.getByTestId('upgrade-plan-card-pro')).getByTestId('upgrade-plan-highlight'))
      .toHaveTextContent('upgradePlanHighlightPopular');
    // What every plan shares is said once under the plans, not on each card.
    expect(within(screen.getByTestId('upgrade-plan-card-core')).queryByTestId('upgrade-plan-feature-verifactu'))
      .not.toBeInTheDocument();
    expect(screen.getByTestId('upgrade-plan-perks')).toHaveTextContent('upgradePlanFeatureVerifactu');
    // A monthly card with a free trial says when the first charge comes.
    expect(within(screen.getByTestId('upgrade-plan-card-core')).getByTestId('upgrade-plan-charge-note'))
      .toHaveTextContent('upgradePlanFirstChargeNote');
    expect(screen.getByTestId('upgrade-plan-enterprise')).toBeInTheDocument();
    expect(screen.queryByTestId('blocked-access-cta')).not.toBeInTheDocument();
    // Read with the account's session, same-origin under Vite.
    expect(fetchPlansMock).toHaveBeenCalledTimes(1);
  });

  it('places the account actions in the header, next to the storefront links', async () => {
    await renderScreen();

    const header = screen.getByTestId('trial-expired-header');
    expect(within(header).getByTestId('account-actions')).toBeInTheDocument();
    const links = within(header).getAllByRole('link');
    expect(links.map(link => link.getAttribute('href')))
      .toEqual([...PRICING_LINKS.map(link => link.href), SALES_CONTACT_URL]);
    for (const link of links) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link.getAttribute('rel')).toContain('noreferrer');
    }
  });

  it('opens the checkout with the chosen plan and reports the choice', async () => {
    const user = userEvent.setup();
    await renderScreen();

    await user.click(within(screen.getByTestId('upgrade-plan-card-pro')).getByTestId('upgrade-plan-select'));

    expect(navigateMock).toHaveBeenCalledWith('/upgrade?plan=pro');
    expect(trackedEvents('upgrade_plan_selected')).toEqual([
      { source: 'trial_expired', plan: 'pro', billingInterval: 'month' },
    ]);
  });

  it('reports the plans viewed once they are on screen', async () => {
    await renderScreen();

    await waitFor(() => expect(trackedEvents('upgrade_plans_viewed')).toEqual([{ source: 'trial_expired' }]));
  });

  it('reports a sales contact from the header with this screen as its source', async () => {
    const user = userEvent.setup();
    await renderScreen();

    await user.click(screen.getByTestId('upgrade-header-link-sales'));

    expect(trackedEvents('upgrade_sales_contact_clicked')).toEqual([{ source: 'trial_expired', trigger: 'header' }]);
  });

  it('falls back to the upgrade button when the catalog cannot be read, and retries it', async () => {
    const user = userEvent.setup();
    fetchPlansMock.mockRejectedValueOnce(new Error('boom'));
    await renderScreen();

    expect(screen.getByTestId('upgrade-plans-unavailable')).toBeInTheDocument();
    expect(trackedEvents('upgrade_plans_viewed')).toEqual([]);
    await user.click(screen.getByTestId('blocked-access-cta'));
    expect(navigateMock).toHaveBeenCalledWith('/upgrade');

    await user.click(screen.getByTestId('upgrade-plans-retry'));
    expect(await screen.findByTestId('upgrade-plan-card-core')).toBeInTheDocument();
    expect(screen.queryByTestId('blocked-access-cta')).not.toBeInTheDocument();
  });

  it('says the session expired, not that there are no plans, on a 401', async () => {
    fetchPlansMock.mockRejectedValueOnce(Object.assign(new Error('401'), { code: UPGRADE_ERROR_CODES.sessionExpired }));
    await renderScreen();

    expect(screen.getByTestId('upgrade-plans-session-expired')).toBeInTheDocument();
    expect(screen.getByTestId('blocked-access-cta')).toBeInTheDocument();
  });

  it('does not promise a free first month when the catalog no longer offers it', async () => {
    fetchPlansMock.mockResolvedValueOnce([{ ...CORE, freeTrialDays: 0 }, PRO_ANNUAL]);
    await renderScreen();

    expect(screen.getByTestId('blocked-access-message')).toHaveTextContent('trialExpiredChoosePlanMessage');
    expect(within(screen.getByTestId('upgrade-plan-card-core')).queryByTestId('upgrade-plan-charge-note'))
      .not.toBeInTheDocument();
  });

  it('keeps the upgrade button when the catalog sells nothing', async () => {
    fetchPlansMock.mockResolvedValueOnce([]);
    await renderScreen();

    expect(screen.getByTestId('upgrade-plans-unavailable')).toBeInTheDocument();
    expect(screen.getByTestId('blocked-access-cta')).toBeInTheDocument();
  });
});
