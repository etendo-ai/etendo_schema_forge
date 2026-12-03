import { createContext, useContext } from 'react';

/**
 * ETP-6516 — opt-in for `RecordLink`: a host that wants a record link to open a PREVIEW (a side
 * drawer over the current window) instead of navigating away provides `{ open }` here.
 *
 * `open(to)` receives the route the link would navigate to and returns `true` when it handled the
 * click (it opened a preview) or `false` to decline, in which case the link navigates as usual. A
 * host therefore previews only the routes it knows how to preview and leaves every other link
 * alone.
 *
 * The default is `null`: with no provider above it `RecordLink` behaves exactly as before. React
 * context crosses portals, so links rendered inside a modal mounted under the provider are covered
 * too.
 */
export const RecordPreviewContext = createContext(null);

export function useRecordPreview() {
  return useContext(RecordPreviewContext);
}
