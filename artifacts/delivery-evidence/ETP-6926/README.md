# ETP-6926 — Invoice Inbox email actions

## Overview

**Copy** now reports the clipboard result in one dismissible notification. **Configure** and **Email history** match **Refresh** at rest and on hover. Only administrators with Inbox access see the mail card. Local Chromium checks with simulated sign-in and API responses passed on 2026-12-22.

## Contents

[User flow](#user-flow) · [Acceptance matrix](#acceptance-matrix) · [Visual evidence](#visual-evidence) · [Automated validation](#automated-validation) · [Scope and limitations](#scope-and-limitations) · [Handoff signals](#handoff-signals)

## User flow

Open **Purchases → Invoice Inbox**. Administrators can configure the active organization's address or inspect receipt history. Other Inbox users can refresh the list. If a user loses mail access while settings are loading, the card disappears and the pending request is cancelled.

Select **Copy** beside the saved address. The Inbox waits for the clipboard write to finish. A successful write shows a confirmation for 6 seconds. A failed write shows an error for 10 seconds. Both have a close button. Only the most recent attempt can show a result, and only while the card still displays the same address.

```mermaid
flowchart TD
  A[Invoice Inbox] --> B{Administrator?}
  B -->|Yes| C[Show email card]
  C --> D[Configure mailbox]
  C --> E[View email history]
  C --> H[Copy saved address]
  H --> I{Clipboard result}
  I -->|Success| J[Show confirmation]
  I -->|Failure| K[Show error]
  I -->|Outdated| L[Ignore result]
  B -->|No| F[Keep Refresh available and deny history]
  C -->|Access revoked| G[Remove card and cancel pending read]
```

## Acceptance matrix

| Scenario | Expected result | Status | Evidence |
|---|---|---|---|
| Administrator | Both mail actions open and match Refresh from white `#FFFFFF` to gray `#F1F5F9` on hover | ✅ | [Button states](#administrator), [requests](#handoff-signals) |
| Copy succeeds | Write the exact address and show one confirmation after `writeText` resolves | ✅ | [Copy results](#copy-results), [component tests](../../../tools/app-shell/src/windows/custom/invoice-inbox/__tests__/InvoiceInboxEmailSettings.vitest.jsx) |
| Copy fails | Replace any previous confirmation with one error and keep the card free of copy messages | ✅ | [Copy results](#copy-results), [browser test](../../../e2e/tests/flows/purchases/invoice-inbox-email.mocked.spec.js) |
| Delayed result | Ignore earlier attempts and responses after an address change or removal of the card | ✅ | [Copy handler](../../../tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxEmailSettings.jsx), [component tests](../../../tools/app-shell/src/windows/custom/invoice-inbox/__tests__/InvoiceInboxEmailSettings.vitest.jsx) |
| Inbox user without admin access | Refresh works, the mail card stays hidden and direct history access is denied | ✅ | [Inbox view](#regular-user), [requests](#handoff-signals) |
| Permission revoked during loading | The pending settings request is cancelled | ✅ | [Component test](../../../tools/app-shell/src/windows/custom/invoice-inbox/__tests__/InvoiceInboxPage.vitest.jsx) |

## Visual evidence

### Administrator

<details>
<summary>Compare the three buttons in the local Chromium session</summary>

ETP-6926 — The administrator opens the Inbox. Both email buttons have the same white background as Refresh.

<p align="center"><img src="./ETP-6926-admin-rest.png" alt="Administrator view with all three buttons at rest" width="50%"></p>

ETP-6926 — Hovering over Configure turns its background gray while Email history stays white.

<p align="center"><img src="./ETP-6926-admin-configure-hover.png" alt="Configure highlighted on hover" width="50%"></p>

ETP-6926 — Moving the pointer to Email history gives it the same gray background and returns Configure to white.

<p align="center"><img src="./ETP-6926-admin-history-hover.png" alt="Email history highlighted on hover" width="50%"></p>

</details>

### Copy results

<details>
<summary>Compare a successful write with a rejected write in local Chromium</summary>

ETP-6926 — The simulated clipboard accepts the displayed address. A single green “Dirección copiada.” toast appears below the Inbox.

<p align="center"><img src="./ETP-6926-copy-success.png" alt="Successful copy with one green confirmation and an unchanged email card" width="50%"></p>

ETP-6926 — The simulated clipboard rejects the next write. One red “No se pudo copiar la dirección.” toast replaces the confirmation. The card still shows the address and Copy.

<p align="center"><img src="./ETP-6926-copy-error.png" alt="Failed copy with one red error and no success message" width="50%"></p>

</details>

### Regular user

<details>
<summary>Check the Inbox without administrator access</summary>

ETP-6926 — With a regular Inbox role in local Chromium, Refresh remains available and the email card is absent.

<p align="center"><img src="./ETP-6926-regular-user.png" alt="Inbox without the email card and with Refresh visible" width="50%"></p>

</details>

## Automated validation

Run each command from the repository root. **1,735 of 1,735 Vitest tests** passed across 41 files with up to three workers.

```sh
cd tools/app-shell && ../../node_modules/.bin/vitest run src/windows/custom/invoice-inbox/__tests__ --maxWorkers=3
```

**682 of 682 Node tests** passed across 11 files with a concurrency limit of two.

```sh
cd tools/app-shell && node --test --test-concurrency=2 src/windows/custom/invoice-inbox/__tests__/*.test.js
```

Playwright passed **16 of 16 Inbox tests** across five mocked specs and **5 of 5 Roles tests** with one worker and no retries.

```sh
cd e2e && CI=1 E2E_USE_MOCK=1 E2E_RETRIES=0 BASE_URL=http://127.0.0.1:3129 ../node_modules/.bin/playwright test --project=mocked --workers=1 --reporter=line --output=test-results/qa-mail-6926 tests/flows/purchases/*invoice-inbox*.mocked.spec.js
```

```sh
cd e2e && CI=1 E2E_USE_MOCK=1 E2E_RETRIES=0 BASE_URL=http://127.0.0.1:3129 ../node_modules/.bin/playwright test --project=mocked --workers=1 --reporter=line --output=test-results/qa-roles-6926 tests/flows/system/roles-overview.mocked.spec.js
```

## Scope and limitations

Separate local Chromium sessions produced the screenshots with simulated authentication and API responses. Copy checks used an in-memory clipboard, so operating system permissions were outside the test. The button checks used a local substitute for the external font stylesheet. The app forces light mode. Applying `.dark` manually also produced matching colors (`#1B2132` to `#252C37`) as a supplementary check.

The broad suite reported mock and jsdom navigation warnings. A repeat run also reported a React `act` warning. All 36 focused email and permissions matrix tests passed without those warnings.

These local checks cover the [Inbox UI](../../../docs/generated-custom-windows/invoice-inbox.md#organization-email-etp-6522). [Etendo Go PR #367](https://github.com/etendo-ai/com.etendoerp.go/pull/367) covers technical user provisioning separately. No production tests were run.

## Handoff signals

- **Administrator** opened Configure and Email history. Both `GET /sws/neo/invoice-mail-settings` requests returned HTTP 200.
- **Copy** made no API requests. Closing the toast left Copy available and cleared the notification.
- **Regular user** selected Refresh. `GET /sws/neo/invoice-inbox/header` returned HTTP 200. There were no settings requests, and opening `/invoice-mail-history` directly showed access denied.
- **Permission change** with simulated focus and access changes closed Configure and cancelled the pending settings request without reloading the page. Refresh remained available.
- The final capture run recorded no browser console errors or failed HTTP requests.
