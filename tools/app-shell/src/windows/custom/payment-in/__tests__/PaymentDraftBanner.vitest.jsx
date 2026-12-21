// @covers artifacts/payment-in/custom/PaymentDraftBanner.jsx
vi.mock('@/i18n', () => ({ useUI: () => (key) => key }));

import { render, screen } from '@testing-library/react';
import PaymentDraftBanner from '@generated/payment-in/custom/PaymentDraftBanner.jsx';

describe('PaymentDraftBanner', () => {
  it('shows the draft banner for a draft collection', () => {
    render(<PaymentDraftBanner data={{ status: 'RPAP', processed: false }} />);
    expect(screen.getByText('draftBannerTitle')).toBeInTheDocument();
    expect(screen.getByText('draftBannerBodyIn')).toBeInTheDocument();
  });

  // ETP-6247 CP-54: RPAE is confirmed (awaiting execution), so the sidebar says «Cobro confirmado · a ejecutar»
  // and the banner must not call the same receipt a draft.
  it.each(['RPAE', 'RPR', 'REM_SENT', 'RPVOID', 'ETGOERR'])('shows no banner for status %s', (status) => {
    const { container } = render(<PaymentDraftBanner data={{ status, processed: true }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing without a status', () => {
    const { container } = render(<PaymentDraftBanner data={{}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
