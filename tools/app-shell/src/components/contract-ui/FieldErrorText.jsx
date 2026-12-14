// ETP-4557 — the message a grid editor points at with `aria-describedby`. Visually hidden: the
// grid already shows the error as a red border plus a toast, and a visible line would shift rows.
export function FieldErrorText({ id, message }) {
  return <span id={id} className="sr-only" data-testid={id}>{message}</span>;
}
