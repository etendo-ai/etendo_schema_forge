// @covers tools/app-shell/src/components/ui/circle-flag.jsx
// Uses the real `circle-flags-svg` glob (alias in vitest.config.js), so the flags resolve to the
// package's actual SVG files: 'ar' / 'es' exist, 'zz' does not.

import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import AR_URL from 'circle-flags-svg/ar.svg?url';
import ES_URL from 'circle-flags-svg/es.svg?url';
import { CircleFlag, useFlagUrl } from '../circle-flag.jsx';

describe('CircleFlag', () => {
  it('renders a decorative img for a known code once its URL loads', async () => {
    render(<CircleFlag code="ar" className="h-8 w-8" data-testid="flag-ar" />);

    const img = await screen.findByTestId('flag-ar');
    expect(img.tagName).toBe('IMG');
    expect(img).toHaveAttribute('data-flag', 'ar');
    expect(img).toHaveAttribute('alt', '');
    expect(img).toHaveAttribute('aria-hidden', 'true');
    expect(img).toHaveClass('h-8', 'w-8');
    expect(img).toHaveAttribute('src', AR_URL);
  });

  it.each([
    ['an unknown code', 'zz'],
    ['an empty code', ''],
    ['no code', undefined],
  ])('renders nothing for %s', async (_label, code) => {
    const { container } = render(<CircleFlag code={code} data-testid="flag" />);
    // Give any pending loader a chance to resolve before asserting absence.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(container).toBeEmptyDOMElement();
  });

  it('hides the image when it fails to load', async () => {
    render(<CircleFlag code="es" data-testid="flag-es" />);
    const img = await screen.findByTestId('flag-es');

    fireEvent.error(img);

    expect(screen.queryByTestId('flag-es')).not.toBeInTheDocument();
  });
});

describe('useFlagUrl', () => {
  it.each([[''], [null], [undefined]])('returns null for the falsy code %p', async (code) => {
    const { result } = renderHook(() => useFlagUrl(code));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(result.current).toBeNull();
  });

  it('switches to the new flag without exposing the previous code URL', async () => {
    const { result, rerender } = renderHook(({ code }) => useFlagUrl(code), {
      initialProps: { code: 'ar' },
    });
    await waitFor(() => expect(result.current).toBe(AR_URL));

    rerender({ code: 'es' });
    // Right after the code changes the stale 'ar' URL must not leak through.
    expect(result.current).toBeNull();

    await waitFor(() => expect(result.current).toBe(ES_URL));
    expect(ES_URL).not.toBe(AR_URL);
  });
});
