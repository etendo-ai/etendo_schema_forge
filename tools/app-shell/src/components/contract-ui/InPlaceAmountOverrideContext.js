import { createContext } from 'react';

/**
 * ETP-6516 — an opt-in hook for the always-visible amount input of an `editInPlace` line column
 * (InlineLinesPanel → ResettableAmountInput). A window route that wants a row's ↺ to do something
 * else than «put back the committed amount» provides a function `(row, { currency }) => override | null`;
 * `override` is `{ onReset, label, tone }` (see ResettableAmountInput's `onResetOverride`,
 * `resetLabel`, `tone`). `null` (the default, and any row the function returns nothing for) keeps the
 * normal reset. The context is window-agnostic: it names no window, row field or action.
 */
export const InPlaceAmountOverrideContext = createContext(null);
