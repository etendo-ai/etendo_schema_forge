// @covers tools/app-shell/src/windows/WindowLoader.jsx
import { render, screen } from '@testing-library/react';

const mockParams = { windowName: 'assets' };
vi.mock('react-router-dom', () => ({ useParams: () => mockParams }));
vi.mock('@/auth/AuthContext.jsx', () => ({ useAuth: () => ({ token: 'session-token' }) }));
vi.mock('@/i18n', () => ({
  LocaleProvider: ({ children }) => <>{children}</>,
  useLocale: () => ({ fields: {} }),
  useLocaleSwitch: () => ({ locale: 'en_US', setLocale: vi.fn() }),
}));

import WindowLoader from '../WindowLoader.jsx';

/** A stand-in generated page that shows the props the loader hands it. */
function ProbePage({ customFieldsSurface, windowName, apiBaseUrl }) {
  return (
    <div data-testid="probe-page" data-window={windowName} data-api={apiBaseUrl}>
      {String(customFieldsSurface)}
    </div>
  );
}

const windowMapFor = name => ({ [name]: { loader: async () => ({ default: ProbePage }) } });

describe('WindowLoader — customFieldsSurface', () => {
  it('forwards true when the contract opts the window into custom fields', async () => {
    // artifacts/assets/contract.json declares `window.customFields: true`.
    mockParams.windowName = 'assets';
    render(<WindowLoader windowMap={windowMapFor('assets')} apiBaseUrl="/sws/neo" />);

    const page = await screen.findByTestId('probe-page');
    expect(page).toHaveTextContent('true');
    expect(page).toHaveAttribute('data-api', '/sws/neo/assets');
  });

  it('forwards false when the contract does not declare custom fields', async () => {
    // artifacts/tax/contract.json has no `window.customFields`.
    mockParams.windowName = 'tax';
    render(<WindowLoader windowMap={windowMapFor('tax')} apiBaseUrl="/sws/neo" />);

    expect(await screen.findByTestId('probe-page')).toHaveTextContent('false');
  });

  it('forwards false when the window has no contract to read', async () => {
    mockParams.windowName = 'no-such-window-artifact';
    render(<WindowLoader windowMap={windowMapFor('no-such-window-artifact')} apiBaseUrl="/sws/neo" />);

    expect(await screen.findByTestId('probe-page')).toHaveTextContent('false');
  });
});
