// ETP-6655 — the phone card list replaces the table only for a plain data table.
export function shouldRenderMobileCards({ mobileLayout, hideHeader, hideDataRows, linesLayout }) {
  return Boolean(mobileLayout) && !hideHeader && !hideDataRows && linesLayout !== 'inlineEditable';
}
