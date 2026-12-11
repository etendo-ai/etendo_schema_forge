// @covers artifacts/remittance/custom/RemittanceStatusBanner.jsx
//
// One translated sentence per REM status code under the top bar, in the tone the guide fixes
// (docs/generated-custom-windows/remittance.md → «Status banner»). Rendered through the real
// InfoBanner, so the tone is read from the classes it applies.
const mockUi = (key) => key;
vi.mock('@/i18n', () => ({ useUI: () => mockUi }));
const mockApiFetch = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => mockApiFetch }));

import { render, screen } from '@testing-library/react';
import RemittanceStatusBanner, { remittanceStatusBanner } from '@generated/remittance/custom/RemittanceStatusBanner.jsx';
import enUS from '@/locales/en_US.json';
import esES from '@/locales/es_ES.json';
import esAR from '@/locales/es_AR.json';

// The container class InfoBanner gives each tone (components/InfoBanner.jsx → TONES).
const TONE_CLASS = {
  info: 'bg-status-info',
  success: 'bg-status-success',
  warning: 'bg-status-warning',
  danger: 'bg-destructive/10',
};

const CASES = [
  ['PE', 'info', 'remittanceBannerPending'],
  ['PR', 'info', 'remittanceBannerProcessed'],
  ['SB', 'info', 'remittanceBannerSent'],
  ['CT', 'success', 'remittanceBannerCollected'],
  ['PT', 'success', 'remittanceBannerPaid'],
  ['CP', 'warning', 'remittanceBannerPartiallyCollected'],
  ['PP', 'warning', 'remittanceBannerPartiallyPaid'],
  ['AN', 'danger', 'remittanceBannerVoided'],
];

describe('RemittanceStatusBanner', () => {
  it.each(CASES)('status %s renders the %s banner with %s', (status, tone, key) => {
    render(<RemittanceStatusBanner data={{ id: 'rem-1', remittanceStatus: status }} />);
    const banner = screen.getByTestId('remittance-status-banner');
    expect(banner).toHaveAttribute('data-status', status);
    expect(banner).toHaveTextContent(key);
    expect(banner.className).toContain(TONE_CLASS[tone]);
    for (const [other, cls] of Object.entries(TONE_CLASS)) {
      if (other !== tone) expect(banner.className).not.toContain(cls);
    }
  });

  it('is not dismissible: it explains the state, it is not a one-off advice', () => {
    render(<RemittanceStatusBanner data={{ id: 'rem-1', remittanceStatus: 'PE' }} />);
    expect(screen.getByTestId('remittance-status-banner')).toBeInTheDocument();
    expect(screen.queryByTestId('info-banner-dismiss')).toBeNull();
  });

  it('renders nothing for a new record (no id), whatever its status', () => {
    const { container } = render(<RemittanceStatusBanner data={{ remittanceStatus: 'PE' }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing without data', () => {
    const { container } = render(<RemittanceStatusBanner data={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for an unknown or missing status code', () => {
    const { container, rerender } = render(<RemittanceStatusBanner data={{ id: 'rem-1', remittanceStatus: 'XX' }} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<RemittanceStatusBanner data={{ id: 'rem-1' }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('exposes the per-status table: tone and key for known codes, null otherwise', () => {
    for (const [status, tone, key] of CASES) {
      expect(remittanceStatusBanner(status)).toMatchObject({ tone, key });
    }
    expect(remittanceStatusBanner('XX')).toBeNull();
    expect(remittanceStatusBanner(undefined)).toBeNull();
  });
});

// ETP-6247 — an automated remittance (EM_Etar_Automaticprocess, `eTARAutomaticprocess`) reaches
// Cobrada/Pagada on «Confirmar», which also generates the SEPA file: its banner says so.
describe('RemittanceStatusBanner — automated remittance (SEPA file)', () => {
  it.each([
    ['CT', 'Y', 'remittanceBannerCollectedFile'],
    ['PT', 'Y', 'remittanceBannerPaidFile'],
    ['CT', true, 'remittanceBannerCollectedFile'],
    ['PT', true, 'remittanceBannerPaidFile'],
  ])('%s with eTARAutomaticprocess %j shows %s, in the success tone', (status, automated, key) => {
    render(<RemittanceStatusBanner data={{ id: 'rem-1', remittanceStatus: status, eTARAutomaticprocess: automated }} />);
    const banner = screen.getByTestId('remittance-status-banner');
    expect(screen.getByTestId('remittance-banner-body')).toHaveTextContent(new RegExp(`^${key}$`));
    // The file variant reuses the base status's title.
    expect(screen.getByTestId('remittance-banner-title')).toHaveTextContent(`${status === 'CT' ? 'remittanceBannerCollected' : 'remittanceBannerPaid'}Title`);
    expect(banner.className).toContain(TONE_CLASS.success);
  });

  it.each([
    ['CT', 'N', 'remittanceBannerCollected'],
    ['PT', 'N', 'remittanceBannerPaid'],
    ['CT', false, 'remittanceBannerCollected'],
    ['CT', undefined, 'remittanceBannerCollected'],
    ['PT', undefined, 'remittanceBannerPaid'],
  ])('%s with eTARAutomaticprocess %j keeps the base title and description %s', (status, automated, key) => {
    render(<RemittanceStatusBanner data={{ id: 'rem-1', remittanceStatus: status, eTARAutomaticprocess: automated }} />);
    expect(screen.getByTestId('remittance-banner-title')).toHaveTextContent(`${key}Title`);
    expect(screen.getByTestId('remittance-banner-body')).toHaveTextContent(new RegExp(`^${key}$`));
  });

  it('other statuses ignore the flag', () => {
    for (const [status, , key] of CASES.filter(([code]) => !['CT', 'PT'].includes(code))) {
      expect(remittanceStatusBanner(status, 'Y')).toMatchObject({ key });
    }
  });

  it.each([['en_US', enUS], ['es_ES', esES], ['es_AR', esAR]])('the file banner keys exist in %s', (_loc, json) => {
    for (const key of ['remittanceBannerCollectedFile', 'remittanceBannerPaidFile']) {
      expect(json.genericLabels[key], key).toEqual(expect.stringMatching(/\S/));
    }
  });

  // ETP-6247: the banner names the button the user really sees («Descargar fichero SEPA»), not «Fichero SEPA».
  it.each([['en_US', enUS], ['es_ES', esES], ['es_AR', esAR]])('the file banners name the real download button in %s', (_loc, json) => {
    const button = json.genericLabels.remittanceFileDownloadSepa;
    for (const key of ['remittanceBannerCollectedFile', 'remittanceBannerPaidFile']) {
      expect(json.genericLabels[key], key).toContain(button);
    }
  });
});

// ETP-6247 CP-14 — the PR and SB sentences name the settlement still to come («sin cobrar», «Pásala a
// Cobrada»): a payment remittance reads their payment variant. The direction comes from the type selector.
describe('RemittanceStatusBanner — payment remittance', () => {
  const answer = (direction, typeId) => mockApiFetch.mockResolvedValue({
    ok: true, json: async () => ({ items: [{ id: typeId, direction }] }),
  });
  const record = (status, type) => ({ id: 'rem-1', remittanceStatus: status, financialAccount: 'acc-1', remittanceType: type });

  it.each([['PR', 'remittanceBannerProcessedPayment', 'type-pay-pr'], ['SB', 'remittanceBannerSentPayment', 'type-pay-sb']])('%s on a payment reads %s', async (status, key, type) => {
    answer('payment', type);
    render(<RemittanceStatusBanner data={record(status, type)} />);
    expect(await screen.findByText(key)).toBeInTheDocument();
  });

  it('a collection keeps the collection sentence', async () => {
    answer('collection', 'type-col');
    render(<RemittanceStatusBanner data={record('SB', 'type-col')} />);
    await screen.findByTestId('remittance-status-banner');
    expect(screen.getByTestId('remittance-status-banner')).toHaveTextContent('remittanceBannerSent');
    expect(screen.queryByText('remittanceBannerSentPayment')).toBeNull();
  });

  it('the pure table words PR and SB by direction and leaves the other statuses alone', () => {
    expect(remittanceStatusBanner('PR', false, 'payment').key).toBe('remittanceBannerProcessedPayment');
    expect(remittanceStatusBanner('SB', false, 'payment').key).toBe('remittanceBannerSentPayment');
    expect(remittanceStatusBanner('SB', false, 'collection').key).toBe('remittanceBannerSent');
    expect(remittanceStatusBanner('PT', false, 'payment').key).toBe('remittanceBannerPaid');
  });

  it.each([['en_US', enUS], ['es_ES', esES], ['es_AR', esAR]])('the payment sentences exist in %s', (_loc, json) => {
    for (const key of ['remittanceBannerProcessedPayment', 'remittanceBannerSentPayment']) {
      expect(json.genericLabels[key]).toMatch(/\S/);
    }
  });
});

// ETP-6516 — each status shows a bold title key plus its description key, through RemittanceBannerText.
describe('RemittanceStatusBanner — title and description', () => {
  it.each(CASES)('status %s picks %sTitle + the description key', (status, _tone, key) => {
    render(<RemittanceStatusBanner data={{ id: 'rem-1', remittanceStatus: status }} />);
    expect(screen.getByTestId('remittance-banner-title')).toHaveTextContent(new RegExp(`^${key}Title$`));
    expect(screen.getByTestId('remittance-banner-body')).toHaveTextContent(new RegExp(`^${key}$`));
  });

  it('the pure table pairs every key with its <key>Title', () => {
    for (const [status, , key] of CASES) {
      expect(remittanceStatusBanner(status)).toMatchObject({ key, titleKey: `${key}Title` });
    }
  });

  it('the Payment variants (PR, SB) reuse their base title and only change the description', () => {
    expect(remittanceStatusBanner('PR', false, 'payment')).toMatchObject({ key: 'remittanceBannerProcessedPayment', titleKey: 'remittanceBannerProcessedTitle' });
    expect(remittanceStatusBanner('SB', false, 'payment')).toMatchObject({ key: 'remittanceBannerSentPayment', titleKey: 'remittanceBannerSentTitle' });
  });

  it('the *File variants (CT, PT automated) reuse their base title and only change the description', () => {
    expect(remittanceStatusBanner('CT', 'Y')).toMatchObject({ key: 'remittanceBannerCollectedFile', titleKey: 'remittanceBannerCollectedTitle' });
    expect(remittanceStatusBanner('PT', true)).toMatchObject({ key: 'remittanceBannerPaidFile', titleKey: 'remittanceBannerPaidTitle' });
  });

  it('PE renders inline: a <strong> title and a plain description span on the same line', () => {
    render(<RemittanceStatusBanner data={{ id: 'rem-1', remittanceStatus: 'PE' }} />);
    const title = screen.getByTestId('remittance-banner-title');
    expect(title.tagName).toBe('STRONG');
    expect(title.className).not.toContain('block');
    expect(screen.getByTestId('remittance-banner-body').className).not.toContain('block');
  });

  it('other statuses stack the title over the description as block spans', () => {
    render(<RemittanceStatusBanner data={{ id: 'rem-1', remittanceStatus: 'PR' }} />);
    expect(screen.getByTestId('remittance-banner-title').className).toContain('block');
    expect(screen.getByTestId('remittance-banner-body').className).toContain('block');
  });

  it.each(CASES)('status %s puts no block element inside InfoBanner\'s paragraph', (status) => {
    render(<RemittanceStatusBanner data={{ id: 'rem-1', remittanceStatus: status }} />);
    const paragraph = screen.getByTestId('remittance-status-banner').querySelector('p');
    expect(paragraph).not.toBeNull();
    expect(paragraph).toContainElement(screen.getByTestId('remittance-banner-title'));
    expect(paragraph.querySelector('div, p, ul, ol, table, h1, h2, h3, h4, section')).toBeNull();
  });

  // ETP-6247 QA: the blue banner of a PENDING (PE) remittance read «pendiente de envío», which is the
  // PR status («Pendiente de envío»); a PE remittance is not confirmed yet.
  it.each([
    ['en_US', enUS, 'Remittance pending confirmation'],
    ['es_ES', esES, 'Remesa pendiente de confirmar'],
    ['es_AR', esAR, 'Remesa pendiente de confirmar'],
  ])('the PE banner title reads "%s" without naming the sending step', (_loc, dictionary, expected) => {
    expect(dictionary.genericLabels.remittanceBannerPendingTitle).toBe(expected);
    expect(dictionary.genericLabels.remittanceBannerPendingTitle).not.toMatch(/env[ií]o|to send/i);
  });
});
