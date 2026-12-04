// @covers tools/app-shell/src/pages/portal/PortalMoreSheet.jsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const setLocale = vi.fn();
vi.mock('@/i18n', () => ({
  useUI: () => (key) => key,
  useLocaleSwitch: () => ({ locale: 'es_ES', setLocale }),
  useLocale: () => ({ genericLabels: {}, statuses: {} }),
}));

import PortalMoreSheet from '../PortalMoreSheet.jsx';

function renderSheet(props = {}) {
  const onOpenChange = vi.fn();
  render(
    <PortalMoreSheet
      open
      onOpenChange={onOpenChange}
      kinds={[]}
      identity={{ businessPartnerName: 'Acme SL', email: 'ana@acme.test' }}
      onKind={vi.fn()}
      {...props}
    />,
  );
  return { onOpenChange };
}

describe('PortalMoreSheet', () => {
  beforeEach(() => setLocale.mockClear());

  it('goes back from the language step to "Más" without applying a language', async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.click(screen.getByTestId('portal-more-language'));
    await user.click(screen.getByTestId('portal-language-en'));
    await user.click(screen.getByTestId('portal-language-back'));

    expect(setLocale).not.toHaveBeenCalled();
    expect(screen.getByTestId('portal-more-language')).toBeInTheDocument();
    expect(screen.queryByTestId('portal-language-apply')).not.toBeInTheDocument();
  });

  it('asks to close when the X is clicked', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = renderSheet();
    await user.click(screen.getByTestId('portal-more-close'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('links the footer to etendo.ai in a new tab without leaking the opener', () => {
    renderSheet();
    const link = screen.getByTestId('portal-more-created-with');
    expect(new URL(link.getAttribute('href')).hostname).toBe('etendo.ai');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel').split(' ')).toEqual(expect.arrayContaining(['noopener', 'noreferrer']));
  });

  it.each([
    ['name and email', { businessPartnerName: 'Acme SL', email: 'a@b.test' }, true],
    ['only an email', { email: 'a@b.test' }, true],
    ['neither', { businessPartnerName: '', email: '' }, false],
    ['no identity', null, false],
  ])('shows the account card only when identity has a name or email (%s)', (_label, identity, shown) => {
    renderSheet({ identity });
    expect(Boolean(screen.queryByTestId('portal-more-user'))).toBe(shown);
  });
});
