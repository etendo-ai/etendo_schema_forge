import { useLayoutEffect, useRef } from 'react';

// ETP-4557 — the message a grid editor points at with `aria-describedby`. Visually hidden: the
// grid already shows the error as a red border plus a toast, and a visible line would shift rows.
export function FieldErrorText({ id, message }) {
  return <span id={id} className="sr-only" data-testid={id}>{message}</span>;
}

/** The ARIA attributes of a flagged grid control; nothing when the control has no error. */
export function fieldErrorAria(errorId) {
  return errorId ? { 'aria-invalid': true, 'aria-describedby': errorId } : {};
}

/**
 * Core's `DateField` takes no ARIA props, so the error attributes are set on its text input.
 * `display: contents` keeps the wrapper out of the cell layout.
 */
export function DateFieldErrorAria({ errorId, children }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const input = ref.current?.querySelector('input');
    if (!input) return;
    const aria = fieldErrorAria(errorId);
    for (const name of ['aria-invalid', 'aria-describedby']) {
      if (name in aria) input.setAttribute(name, String(aria[name]));
      else input.removeAttribute(name);
    }
  });
  return <div ref={ref} className="contents">{children}</div>;
}
