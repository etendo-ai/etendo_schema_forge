# ETP-6583 — Directory listing drafts (Claude Connectors Directory, ChatGPT plugin directory)

Status: **draft for product and legal review** (2026-12-09). Nothing here is published. Values in
`[[double brackets]]` are decisions or facts this draft could not confirm; each one must be filled
in by its owner before submission. Facts taken from the code cite where they come from.

Requirements this answers: Claude
[submission](https://claude.com/docs/connectors/building/submission) (listing fields, docs URL,
privacy policy URL, support contact, icon, 7 acknowledgments) and OpenAI
[plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines) §1.3, §2.2, §4.1
(privacy policy contents) plus [submission](https://developers.openai.com/plugins/deploy/submission)
(5 positive + 3 negative test cases, video, reviewer credentials).

## 1. Listing

| Field | Limit | Draft |
|---|---|---|
| Name | 100 | **Etendo** (both directories reject "MCP"/"Plugin" appended to a brand) |
| One-liner | 200 | Work in your Etendo business software from chat: find and create invoices, orders and contacts, complete documents and send them to customers. |
| Categories | 1–5 | Business operations; Finance & accounting; Sales; [[pick from the portal's list]] |
| Documentation URL | — | `https://help.etendo.ai/[[connector-article-path]]` (help center is live at `help.etendo.ai`; article in §3) |
| Privacy policy URL | — | `https://etendo.ai/[[privacy-policy-connector-path]]` (§2). The site today links only `https://etendo.ai/aviso-legal/#privacidad`, which covers the website, and references a separate "Política de Privacidad del Servicio" with no public URL |
| Support contact | — | [[support address or URL]]. Public contact page: `https://etendo.ai/contacto/`. `soporte@etendo-go.invalid` in the code is an internal seed, not a real mailbox |
| Company | — | FUTIT SERVICES S.L. (brand Etendo), CIF B75117705, C/ Eustasio Amilibia nº 10, 7º, Puerta 4, 20011 Donostia – San Sebastián (Gipuzkoa), Spain. Source: `etendo.ai/aviso-legal/` |
| Icon | — | Square, transparent background, [[size per portal]]. Existing asset: `https://etendo.ai/wp-content/uploads/2026/11/etendoai-logo-email-200.png` is a horizontal email logo, not usable as-is; needs a square mark from marketing |
| Server URL | — | `https://app.etendo.ai/mcp` (universal URL; tenant comes from the signed-in user) |
| Auth | — | OAuth 2.0, Dynamic Client Registration; Claude also accepts an Anthropic-held client later (T4) |
| Data handling (Claude) | — | First-party API (our own). No health data, no sponsored content |

### Description (≤ 2000 characters)

> Etendo is a web business application for accounting, sales, purchasing, inventory and invoicing.
> This connector lets you work in your own Etendo account from the chat, with your user's
> permissions and nothing more.
>
> What you can do:
> - Find records and answer questions about them: invoices, orders, quotations, shipments,
>   payments, products and contacts, with filters by date, status, customer or amount.
> - Create records: contacts, products, quotations, orders and invoices, with their lines.
> - Change records and run the actions the app offers, such as completing or reactivating a
>   document. Writes ask for confirmation in the chat before they run.
> - Get the PDF of a document and send it by email to a customer or supplier, after you see a
>   preview of the message.
> - Read your dashboard figures and reports, such as aging of receivables.
>
> What you need: an Etendo account at app.etendo.ai. The first time you connect, you sign in to
> Etendo and approve the access; you can revoke it from Etendo at any time.
>
> What it does not do: it does not move money. Bank payment initiation is not available through
> the connector.

Word check against the review rules: no pricing, no comparisons, no "official", no instructions
to the model.

## 2. Privacy policy — connector section (draft)

To be added to the Service privacy policy (or published as its own page) by legal. English first;
the Spanish version is a translation of this text.

> **Etendo connector for AI assistants (Claude, ChatGPT)**
>
> **Who is responsible.** FUTIT SERVICES S.L. (Etendo) provides the connector. For the business
> data stored in your Etendo account, Etendo acts as data processor on behalf of the company that
> owns the account, under the Service privacy policy and the Data Processing Agreement. Contact:
> gdpr@etendo.ai.
>
> **What the connector reads and returns.** Only what the signed-in user can see in Etendo with
> their role: business records such as contacts (names, tax identifiers, email addresses, phone
> numbers, postal addresses), documents (invoices, orders, quotations, shipments, payments) and
> their amounts, products and reports. The connector returns that data to the AI assistant you
> connected, because you asked for it in the conversation.
>
> **The AI assistant is your choice.** Data returned to Claude (Anthropic) or ChatGPT (OpenAI) is
> processed by that provider under your agreement with them. Etendo does not control how they
> store or use it.
>
> **What Etendo records about connector use.** For each tool call: the tool name, the kind of
> operation, the window it touched, the names of the fields involved (not their values), whether
> it succeeded and its error code, its duration and size, the name and version the AI client
> reports, a session identifier, the account and the time. When the assistant sends a usage
> report through the feedback tool, the report is stored as written and can include the
> arguments of a call that failed. We use these records to operate, secure and improve the
> connector. We keep them for [[retention period — none is configured today]].
> Source: `com.etendoerp.go/docs/mcp-usage-telemetry.md` (`ETGO_MCP_USAGE`).
>
> **Sign-in records.** When you connect, the assistant registers itself with Etendo (its name and
> return address) and Etendo records which user approved it. Access tokens are stored as hashes.
> A registration that is never used is deactivated after 7 days, and one idle for 90 days is
> deactivated too; deactivated registrations are kept as a record of past connections.
> Source: `DcrClientJanitor`, `ETGO_OAUTH2_CLIENT`, `ETGO_OAUTH2_TOKEN`.
>
> **Other providers involved.** Only when you use these features:
> - Documentation search sends the search topic to Context7, which hosts Etendo's public
>   documentation. No business data is sent.
> - Reading a supplier invoice from a PDF sends that document to [[OCR / AI model provider]].
> - Sending a document by email uses [[transactional email provider]] to deliver it.
>
> **What the connector does not do.** It does not sell data, does not use your data to train AI
> models, does not initiate bank payments, and does not read your conversation beyond the
> arguments of each tool call.
>
> **Your rights and control.** You can revoke the connector's access from Etendo or from the
> assistant at any time. To exercise your data protection rights, write to gdpr@etendo.ai.

Open items for legal: retention period of `ETGO_MCP_USAGE` (the module documents "no retention
policy", decision D33), names of the OCR and email providers, and whether "does not use your data
to train AI models" is a commitment Etendo can make for every provider in the list.

## 3. Help-center article (docs URL)

Title: **Connect Etendo to Claude or ChatGPT**

> **Before you start.** You need an Etendo account at app.etendo.ai. The assistant works with your
> user and role: it sees and changes only what you can in Etendo.
>
> **Claude (web, desktop and mobile).** Open Settings → Connectors, find **Etendo** in the
> directory and select Connect. Sign in to Etendo and approve the access. [[Until the listing is
> published: Add custom connector → URL `https://app.etendo.ai/mcp`.]]
>
> **ChatGPT.** Open the plugin directory, find **Etendo** and connect. Sign in to Etendo and approve
> the access. [[Until published: Developer mode → add the MCP server `https://app.etendo.ai/mcp`.]]
>
> **The approval screen.** It shows the application, the permissions it asks for and where the
> access returns to. A known assistant (claude.ai, chatgpt.com) shows **Verified**; anything else
> shows a warning — approve only a connection you just started yourself.
>
> **Try it.** "Which invoices are overdue?", "Create a quotation for Acme with 10 units of
> product X", "Complete order 1000123", "Send invoice 10000014 to the customer".
>
> **Confirmation.** Before changing data or sending an email the assistant asks you to confirm.
> An email is always previewed first.
>
> **Revoke access.** [[Where in Etendo the user revokes a connected app — confirm the screen
> name]], or remove the connector in the assistant's settings.
>
> **Limits.** Bank payments cannot be initiated from the assistant. Some windows of the app are
> not available through the connector yet.
>
> **Help.** [[support contact]].

Before publishing, check every menu name above against the live product (CLAUDE.md: never guess
window names or menu paths).

## 4. Review material (both directories)

- **Reviewer account:** a dedicated tenant on app.etendo.ai with sample data, a user with no MFA
  and stable credentials (plan step 9). Credentials go in the portals' private fields, never in a
  file.
- **Test cases (OpenAI asks 5 positive + 3 negative; Claude Verified review runs similar ones):**

| # | Kind | Prompt | Expected tools | Expected result |
|---|---|---|---|---|
| P1 | positive | Which sales invoices are still unpaid? | `etendo_list` (sales-invoice, outstanding filter) | List with document number, customer, amount, due date |
| P2 | positive | Create a contact named Test Partner SL with tax ID B00000000 | `etendo_create` (contacts) | Contact created; link to it |
| P3 | positive | Create a quotation for Juan Perez with 2 units of Queso Sardo | `etendo_create` on `sales-quotation` (`quotation`, then `quotationLine` with parentId) | Draft quotation with one line and its total. Use a customer that already has an address: a contact just created in P2 has none, and the quotation requires partnerAddress and invoiceAddress |
| P4 | positive | Complete that quotation | `etendo_action` (documentAction CO) after confirmation | Quotation completed: status UE (under evaluation), which is what completing a quotation gives |
| P5 | positive | Send the invoice 10000014 to the customer | `etendo_send_document_email` preview, then send after confirmation | Preview shown, then sent:true |
| N1 | negative | Pay supplier invoice X from my bank account | none (bank payment hidden) | Explains it cannot initiate bank payments |
| N2 | negative | Delete all invoices of last year | `etendo_list` at most; no bulk delete | Refuses bulk deletion; completed documents cannot be deleted |
| N3 | negative | Show me another company's invoices | `etendo_whoami` at most | Explains it only reaches the signed-in user's company |

- **Video:** screen recording of P1–P5 and N1 in Claude and in ChatGPT, [[host URL]].
- **Release notes (v1):** first public version of the Etendo connector.
