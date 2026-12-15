/**
 * PrefixedInput — shared chip+input wrapper (ETP-4749).
 *
 * Used by both EntityForm.jsx's renderInputField (generic windows declaring
 * `inputPrefix` in decisions.json) and OrganizationPage.jsx's hand-built "Sitio web"
 * field — a single source for the chip markup instead of two hand-copied
 * implementations.
 */
import { render, screen } from '@testing-library/react';
import PrefixedInput from '../PrefixedInput.jsx';

describe('PrefixedInput', () => {
  it('renders the prefix chip and the children when prefix is set', () => {
    render(
      <PrefixedInput prefix="https://" testId="wrapper">
        <input data-testid="inner-input" defaultValue="example.com" />
      </PrefixedInput>,
    );

    expect(screen.getByTestId('wrapper')).toBeInTheDocument();
    expect(screen.getByTestId('wrapper')).toHaveTextContent('https://');
    expect(screen.getByTestId('inner-input')).toHaveValue('example.com');
  });

  it('renders children unwrapped (no wrapper div) when prefix is falsy', () => {
    render(
      <PrefixedInput prefix="" testId="wrapper">
        <input data-testid="inner-input" defaultValue="Acme" />
      </PrefixedInput>,
    );

    expect(screen.queryByTestId('wrapper')).not.toBeInTheDocument();
    expect(screen.getByTestId('inner-input')).toHaveValue('Acme');
  });

  it('renders children unwrapped when prefix is null', () => {
    render(
      <PrefixedInput prefix={null} testId="wrapper">
        <input data-testid="inner-input" defaultValue="a" />
      </PrefixedInput>,
    );
    expect(screen.queryByTestId('wrapper')).not.toBeInTheDocument();
    expect(screen.getByTestId('inner-input')).toHaveValue('a');
  });

  it('renders children unwrapped when prefix is omitted (undefined)', () => {
    render(
      <PrefixedInput testId="wrapper">
        <input data-testid="inner-input" defaultValue="b" />
      </PrefixedInput>,
    );
    expect(screen.queryByTestId('wrapper')).not.toBeInTheDocument();
    expect(screen.getByTestId('inner-input')).toHaveValue('b');
  });

  it.each([
    ['prefix only keeps the muted addon and adds no suffix', {}, 'bg-muted', false],
    ['suffix + neutral addon: both addons, prefix on the field background', { suffix: 'ARS', addonVariant: 'neutral' }, 'px-4', true],
  ])('%s', (_label, extra, prefixClass, hasSuffix) => {
    render(
      <PrefixedInput prefix="1 EUR =" testId="wrapper" suffixTestId="suffix" {...extra}>
        <input data-testid="inner-input" defaultValue="1" />
      </PrefixedInput>,
    );
    expect(screen.getByText('1 EUR =').classList.contains(prefixClass)).toBe(true);
    expect(screen.queryByTestId('suffix') != null).toBe(hasSuffix);
    if (hasSuffix) {
      expect(screen.getByTestId('suffix')).toHaveTextContent('ARS');
      expect(screen.getByTestId('inner-input').nextElementSibling).toBe(screen.getByTestId('suffix'));
    }
  });

  it('does not require a testId — wrapper renders fine without one', () => {
    render(
      <PrefixedInput prefix="+34 ">
        <input data-testid="inner-input" defaultValue="600123456" />
      </PrefixedInput>,
    );
    expect(screen.getByText('+34')).toBeInTheDocument();
    expect(screen.getByTestId('inner-input')).toHaveValue('600123456');
  });
});
