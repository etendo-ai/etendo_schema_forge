# Invoice Inbox email pilot

ETP-6522 uses the existing backend `invoice-inbox` flag for the window and email settings. The backend stack is deployed before testing the UI. The mailbox transport uses the pilot environment's dedicated AWS receipt rule and queue, and each pilot organization has a scoped technical user.

Backend dependencies in order:

1. [Idempotent Invoice Inbox intake](https://github.com/etendo-ai/com.etendoerp.go/pull/204)
2. [Platform mailbox transport](https://github.com/etendo-ai/com.etendoerp.go/pull/206)
3. [Invoice consumer and settings API](https://github.com/etendo-ai/com.etendoerp.go/pull/208)

## Local evidence

The module integration suite ran against the PostgreSQL instance provisioned by `local-env up`. It covered routing, receipt reconciliation, sender and attachment rejection history, transactional duplicate prevention, and a committed email PDF processed under a dedicated organization technical role. The transport fixtures substitute AWS SDK responses and the worker fixture substitutes the OCR provider. The SPA test suite passed 80 tests across email settings, Invoice Inbox and the flag-key registry.

## Live pilot evidence

Status: pending deployment and receipt of test mail in the approved pilot environment.
The SPA workflow targets Experimental for `develop`. Confirm the pilot target before
deployment, along with the dedicated receiving subdomain and its MX record. Follow
GO's `infra/inbound-mail/README.md` for SES, queue, worker and technical-user setup.

Record the environment, deployed frontend and backend SHAs, flag targeting, test time (UTC), result status and non-sensitive event references for each case.

| Case | Expected result |
| --- | --- |
| Flag off and on | With the flag off, the window is hidden and settings GET and PUT return 403. With it on, authorized administrators can manage mail settings. |
| Configure the alias | Check that the saved alias appears, edit it and cancel. The original still works. Save a unique alias, verify the fixed domain and copy the new address. A collision leaves the dialog open. |
| Enabled mailbox | On desktop, verify that Configure and Email history align with the title. Only the address and Copy appear below. Open Configure to check the active organization. On mobile, check that a long address wraps and both actions remain accessible. |
| Delivery readiness | With intake enabled and the technical user missing, verify that the card directs the administrator to support. Assign the active technical user, select Check status and confirm the notice clears without saving the alias again. |
| Settings → Roles | Verify that Email History appears under Settings as an informational row. Only client administrators get a check mark, even when another role has full Inbox access. Window counts stay unchanged. |
| Email history | Open Settings → Email History and confirm that Configure opens the same dialog as the inbox card. Follow the card history action, refresh, check attachment outcomes and rejection reasons, page through 50-row results, switch the session organization and verify the previous history clears. Neither page has an organization selector. |
| Two organizations with distinct aliases | Each PDF appears only in the intended organization's Inbox. The history and settings deny access outside the administrator's organization scope. |
| SMTP BCC | The receipt uses the SMTP recipient even when the visible To header names another mailbox. |
| More than one organization in the SMTP envelope | The receipt remains in Platform diagnostics without an attached organization or an Invoice Inbox document. |
| Authentication and forwarding | Verify DMARC pass, fail and gray with aligned SPF, plus a forwarded message without aligned evidence. Confirm the policy outcome for each. |
| Empty and populated sender lists | Empty accepts an authenticated sender. A populated list admits an exact mailbox match and records an excluded sender. |
| Valid PDF and invalid attachment | Exactly one Invoice Inbox document. The history shows an outcome for each attachment. |
| Base64 PDF across multiple buffers | Send a valid PDF larger than 16 KiB and compare the stored bytes with the original before reviewing OCR results. Repeat with a PDF just over 10 MiB and verify the attachment is rejected. |
| Notification retry after registration and consumer restart | The committed document is reused and the history records the completed delivery. |
| Original stored without notification | The inventory records an unbound diagnostic. Replay the trusted SES notification and verify that it resolves and processes the same object. |
| OCR and review | The email document follows the same extraction and review flow as a manual upload for the same organization. |

Use synthetic invoices and redact sender data, S3 object contents and infrastructure credentials from shared pilot evidence. Review both dead-letter queues before ending the pilot.
