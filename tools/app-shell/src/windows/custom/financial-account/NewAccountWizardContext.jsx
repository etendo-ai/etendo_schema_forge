import { createContext, useContext } from 'react';

/**
 * Open state of the "Nueva cuenta" wizard, shared between the window wrapper and the list slot.
 *
 * The button is ListView's own New button (`onNew`, set by the wrapper in `index.jsx`), but the
 * wizard itself stays mounted by `AccountsHeaderTable`, next to the reload and bank-connection
 * wiring it needs. This context is the bridge: the wrapper owns the state and provides it, the
 * slot reads it through {@link useNewAccountWizard}.
 *
 * Without a provider (a test mounting the slot alone) the hook is inert: closed, and a no-op setter.
 */
export const NewAccountWizardContext = createContext({ open: false, setOpen: () => {} });

/** @returns {{ open: boolean, setOpen: (open: boolean) => void }} */
export function useNewAccountWizard() {
  return useContext(NewAccountWizardContext);
}
