import InvoiceDeliveryBadge from './InvoiceDeliveryBadge';
import InvoiceFiscalBadges from './InvoiceFiscalBadges';

/** Left-group badges of the sales invoice record toolbar: delivery progress, then fiscal status. */
export default function InvoiceTopbarBadges(props) {
  return (
    <>
      <InvoiceDeliveryBadge {...props} />
      <InvoiceFiscalBadges {...props} />
    </>
  );
}
