// @covers tools/app-shell/src/windows/custom/financial-account/NewAccountWizardContext.jsx
import { useState } from 'react';
import { act, renderHook } from '@testing-library/react';

import { NewAccountWizardContext, useNewAccountWizard } from '../NewAccountWizardContext.jsx';

describe('NewAccountWizardContext', () => {
  it('is inert without a provider: closed, and the setter is a harmless no-op', () => {
    const { result } = renderHook(() => useNewAccountWizard());

    expect(result.current.open).toBe(false);
    expect(() => result.current.setOpen(true)).not.toThrow();
    expect(result.current.open).toBe(false);
  });

  it('returns the provided state and setter', () => {
    const setOpen = vi.fn();
    const wrapper = ({ children }) => (
      <NewAccountWizardContext.Provider value={{ open: true, setOpen }}>{children}</NewAccountWizardContext.Provider>
    );
    const { result } = renderHook(() => useNewAccountWizard(), { wrapper });

    expect(result.current.open).toBe(true);
    result.current.setOpen(false);
    expect(setOpen).toHaveBeenCalledWith(false);
  });

  it('reflects updates when the provider owner holds the state', () => {
    function Owner({ children }) {
      const [open, setOpen] = useState(false);
      return <NewAccountWizardContext.Provider value={{ open, setOpen }}>{children}</NewAccountWizardContext.Provider>;
    }
    const { result } = renderHook(() => useNewAccountWizard(), { wrapper: Owner });

    expect(result.current.open).toBe(false);
    act(() => result.current.setOpen(true));
    expect(result.current.open).toBe(true);
    act(() => result.current.setOpen(false));
    expect(result.current.open).toBe(false);
  });
});
