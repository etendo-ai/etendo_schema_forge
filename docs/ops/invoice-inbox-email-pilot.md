# Invoice Inbox email pilot

ETP-6522 stages the UI behind the default-off `invoice-inbox-email` flag. The backend stack is deployed before testing the UI. The mailbox transport uses the pilot environment's dedicated AWS receipt rule and queue, and each pilot organization has a scoped technical user.

Backend dependencies in order:

1. [Idempotent Invoice Inbox intake](https://github.com/etendo-ai/com.etendoerp.go/pull/204)
2. [Platform mailbox transport](https://github.com/etendo-ai/com.etendoerp.go/pull/206)
3. [Invoice consumer and settings API](https://github.com/etendo-ai/com.etendoerp.go/pull/208)

## Local evidence

The module integration suite ran against the PostgreSQL instance provisioned by `local-env up`. It covered routing, receipt reconciliation, sender and attachment rejection history, transactional duplicate prevention, and a committed email PDF processed under a dedicated organization technical role. The transport fixtures substitute AWS SDK responses and the worker fixture substitutes the OCR provider. The SPA test suite passed 80 tests across email settings, Invoice Inbox and the flag-key registry.

## Staging evidence

Status: pending live staging deployment and receipt of test mail.

Record the environment, deployed frontend and backend SHAs, flag targeting, test time (UTC), result status and non-sensitive event references for each case.

| Case | Expected result |
| --- | --- |
| Flag off and on | Settings hidden with the flag off and visible to authorized administrators with the flag on. |
| Two organizations with distinct aliases | Each PDF appears only in the intended organization's Inbox. The history and settings deny access outside the administrator's organization scope. |
| SMTP BCC | The receipt uses the SMTP recipient even when the visible To header names another mailbox. |
| More than one organization in the SMTP envelope | The receipt remains in Platform diagnostics without an attached organization or an Invoice Inbox document. |
| Authentication and forwarding | Verify DMARC pass, fail and gray with aligned SPF, plus a forwarded message without aligned evidence. Confirm the policy outcome for each. |
| Empty and populated sender lists | Empty accepts an authenticated sender. A populated list admits an exact mailbox match and records an excluded sender. |
| Valid PDF and invalid attachment | Exactly one Invoice Inbox document. The history shows an outcome for each attachment. |
| Notification retry after registration and consumer restart | The committed document is reused and the history records the completed delivery. |
| Original stored without notification | The inventory records an unbound diagnostic. Replay the trusted SES notification and verify that it resolves and processes the same object. |
| OCR and review | The email document follows the same extraction and review flow as a manual upload for the same organization. |

Use synthetic invoices and redact sender data, S3 object contents and infrastructure credentials from shared pilot evidence. Review both dead-letter queues before ending the pilot.
