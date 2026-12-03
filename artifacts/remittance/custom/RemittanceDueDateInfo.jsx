import { InfoTooltipButton } from '@/components/currency-summary/InfoTooltipButton.jsx';
import { useUI } from '@/i18n';

/**
 * ETP-6247 — the info icon beside the «Fecha esperada» label (`dueDate`) of the remittance header form.
 * One text for both directions (`remittanceDueDateInfo`): what the date limits, what it records on
 * settlement, and what the SEPA file carries instead.
 *
 * A thin wrapper over the shared InfoTooltipButton (the same icon as «Esquema de adeudo» and
 * «Identificador del acreedor»), with `openOnClick` so a tap works on touch. Declared as `customRenderer`
 * on the field with the static `labelAdornment = true`: EntityForm renders it as a SIBLING of the label
 * (the input and its accessible name are untouched) and keeps the standard date input. It shows on a
 * read-only (confirmed) remittance too.
 *
 * @param {object} props - the `labelAdornment` contract props; only `data-testid` (the button's id,
 *   `field-label-adornment-<key>`) is used.
 */
export default function RemittanceDueDateInfo({ 'data-testid': testId }) {
  const ui = useUI();
  return (
    <InfoTooltipButton
      label={ui('remittanceDueDateInfoLabel')}
      content={ui('remittanceDueDateInfo')}
      testId={testId}
      contentTestId="remittance-due-date-info-tooltip"
      openOnClick
      contentClassName="max-w-[min(320px,calc(100vw-32px))] whitespace-normal text-xs leading-5" />
  );
}

RemittanceDueDateInfo.labelAdornment = true;
