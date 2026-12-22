import { useAuthOptional } from '@etendo-ai/app-shell-core/auth';
import { useWindowAccess } from '@/auth/AuthContext.jsx';
import { ListProgressBar } from '@/components/contract-ui/ListProgressBar.jsx';
import { AccessDeniedMessage } from '@/components/access/ProcessAccessGuard.jsx';
import { useCapabilitiesSafe } from '@/hooks/useCapabilitiesSafe.js';
import { INVOICE_INBOX_CAPABILITY, isCapabilityVisible } from '@/lib/capabilityVisibility.js';
import { useNavigate } from 'react-router-dom';
import { InvoiceMailHistoryPage } from './InvoiceInboxEmailSettings.jsx';
import InvoiceInboxPage from './InvoiceInboxPage.jsx';

/**
 * "Invoice Inbox" AD window — the page's access anchor. Same id as the sidebar entry
 * (`menu.json` → `windowId`), the upload endpoint (`InvoiceInboxUploadEndpoint.WINDOW_ID`)
 * and the template-role grant (`TemplateRoleWindowAccess.INVOICE_INBOX_WINDOW_ID`) in
 * com.etendoerp.go. The window has an active `AD_Menu` node (Procurement Management >
 * Transactions, shipped in com.etendoerp.go's AD_MENU.xml/AD_TREENODE.xml), which is why the menu
 * item uses `windowId` (role-menu membership) and not `accessWindowId` (ETP-6051). Do not
 * deactivate that node: with `windowId` the sidebar entry would vanish for every role.
 */
export const INVOICE_INBOX_WINDOW_ID = '81AC659E93504927B459E0CAE80CE923';

/**
 * ETP-6049 — route entry. The sidebar only hides the entry; a URL typed by hand lands here, so
 * the page checks both axes itself: the per-account rollout (`capabilities.invoiceInbox`,
 * evaluated by the backend in `SFWindowAccessMap`) and the role's window access. Either one
 * missing shows the same access-denied screen, which does not reveal whether the feature exists.
 * Both hooks run before any return, so hook order is stable.
 *
 * While the access maps are still loading (a reload or a deep link) both read as `{}`, which would
 * flash the access-denied screen; until `accessLoaded` is true a progress bar shows instead. Once
 * loaded it still fails closed. Without an `AuthProvider` (unit tests) or with an older core that
 * does not publish `accessLoaded`, the maps are taken as loaded (same rule as `useRoleMenu`).
 */
export default function InvoiceInboxRoute(props) {
  const navigate = useNavigate();
  const capabilities = useCapabilitiesSafe();
  const tier = useWindowAccess(INVOICE_INBOX_WINDOW_ID);
  const auth = useAuthOptional();
  const accessLoaded = auth?.accessLoaded;
  if (accessLoaded === false) {
    return (
      <ListProgressBar
        testId="invoice-inbox-access-loading"
        data-testid="ListProgressBar__9a1bef" />
    );
  }
  if (!isCapabilityVisible(capabilities, INVOICE_INBOX_CAPABILITY) || tier === 'none') {
    return <AccessDeniedMessage data-testid="AccessDeniedMessage__9a1bef" />;
  }
  const activeOrg = auth?.selectedOrg?.id;
  const canManageMail = isCapabilityVisible(capabilities, 'isAdminOrClientAdmin');
  if (props.windowName === 'invoice-mail-history') {
    if (!canManageMail) return <AccessDeniedMessage data-testid="mail-history-denied" />;
    return (
      <InvoiceMailHistoryPage
        key={activeOrg}
        apiBaseUrl={props.apiBaseUrl}
        data-testid="InvoiceMailHistoryPage__9a1bef" />
    );
  }
  return (
    <InvoiceInboxPage
      {...props}
      activeOrg={activeOrg}
      canManageMail={canManageMail}
      onHistory={() => navigate('/invoice-mail-history')}
      data-testid="InvoiceInboxPage__9a1bef" />
  );
}
