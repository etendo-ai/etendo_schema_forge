# Local AI BFF

The BFF keeps the OpenCode Go credential server-side and forwards only the
current browser session credential to Etendo Go's MCP endpoint. The existing
Copilot popup always calls this BFF; there is no feature flag or override.

## The forwarded credential: two schemes, three headers

Etendo Go issues one of two session schemes (ETP-4575/4576) and the SPA resolves
which one is active from whether the backend handed it a CSRF token:

| Scheme | What the browser sends | What the BFF forwards |
|---|---|---|
| `bearer` | `Authorization: Bearer <jwt>` | `Authorization` |
| `cookie` | `__Host-go_session` cookie + `X-Go-CSRF` | `Cookie` (the session cookie only), `X-Go-CSRF`, `Origin`, `Referer` |

Under `cookie` the client holds **no token at all** — `authHeaders()` deliberately
sends nothing and lets the `__Host-` cookie travel on its own. A BFF that gates on
`Authorization: Bearer` therefore rejects every in-app conversation with a 401 that
reads like an expired login, while every other request in the app keeps working.
That is what `sessionCredentials()` exists to prevent; it accepts either scheme and
returns `null` only when neither is present.

`Origin` is the one that is easy to drop and expensive to debug. The chat POST is an
unsafe method, so `GoSessionSecurity.isUnsafeRequestAuthorized()` requires a valid
`X-Go-CSRF` **and** an allowlisted origin, and the origin check fails closed. Losing
the header turns the 401 into a `403 CSRF validation failed`, which reads like an
unrelated second bug. It is forwarded verbatim rather than reconstructed, because the
backend compares it exactly (`CorsUtils.isAllowedOrigin`).

Only the session cookie is forwarded, never the whole jar: `ETENDO_MCP_URL` is
configuration, so passing the browser's full `Cookie` header would hand every unrelated
cookie it happens to hold to whatever that variable points at.

A missing CSRF proof is **not** rejected here: this process proxies a credential, it is
not a second authority on it, so the caller gets Etendo Go's own 403 rather than a
lookalike invented one hop earlier.

**Deployment note.** `isAllowedOrigin` accepts the request's own origin plus a
localhost allowlist, so local dev (`http://localhost:3100`) works out of the box. When
the BFF reaches Etendo over an internal URL, the browser's origin is not the backend's
own, so that origin must be listed in `ETGO_ALLOWED_ORIGINS` (or the
`etgo.allowed.origins` system property) on the Etendo side.

Copy `.env.example` to `.env` and set:

```env
OPENCODE_API_KEY=secret
OPENCODE_MODEL=opencode-go/<model-id>
OPENCODE_BASE_URL=https://opencode.ai/zen/go/v1
ETENDO_MCP_URL=http://localhost:8080/etendo/sws/mcp
BFF_PORT=3400
BFF_MAX_BODY_BYTES=1000000
```

`make dev` installs the BFF dependencies on first use and starts it together
with the app-shell. Never put `OPENCODE_API_KEY` in Vite variables or browser
code. In production, expose the same `/api/ai/chat` contract through the
server-side Cloud Function/BFF and keep the browser session token as the only
credential forwarded to the Etendo MCP endpoint.

The BFF also advertises the browser-side
`inspect_page_dom` and `interact_with_page` tools. The browser returns visible
interactive elements as temporary IDs, and subsequent interactions must use an
ID from the latest inspection. The interaction surface is limited to click,
fill, type, and key press operations; it does not expose arbitrary selectors,
JavaScript execution, password values, or a second authorization mechanism.
`highlight_element` is the tutorial half of that surface: it draws a ring
around one element and shows the model's explanation next to it, and nothing
else — it never clicks, focuses, types, or changes a value, and it refuses
password fields. `inspect_page_dom` reports a stable `fieldKey` for every form
field (read-only fields included) whose key is unique among the visible fields,
which the model should prefer over the positional `dom-N` id because it
survives a re-render. A key that repeats (one per grid row, or a header field
sharing its key with a line column) is withheld, so the model addresses that
field by its `dom-N` id instead; resolving a `fieldKey` always picks its first
visible match, never a hidden twin. One element is
highlighted at a time: a second call replaces the first, which is how a
sequence of atomic calls reads as a guided tour.

The BFF disables MCP protocol discovery when connecting to Etendo Go. Etendo's
MCP endpoint uses the legacy `initialize` handshake and does not implement the
optional `server/discover` probe introduced by newer MCP clients.

Each browser conversation sends a stable `x-opencode-session` value to the BFF,
which forwards it to OpenCode Go for request routing and prompt caching, and to
Etendo Go's MCP endpoint as `X-Etendo-Conversation` (see below). The BFF
generates a fallback session ID for older clients that omit the header.

## MCP client identity and conversation (ETP-6557)

The copilot names itself to Etendo Go's MCP endpoint, so its calls can be told
apart from external agents (Claude, ChatGPT…) that use the same `/sws/mcp`:

| What | Value | Where Etendo Go keeps it |
|---|---|---|
| `initialize` → `clientInfo` | `{name: "etendo-copilot", version: <package.json version>}` (`MCP_CLIENT_NAME`, `BFF_VERSION` in `src/server.js`) | `ETGO_MCP_USAGE.CLIENT_NAME` |
| `X-Etendo-Conversation` header on **every** MCP request of a chat turn (initialize, `tools/list`, each `tools/call`) | the `x-opencode-session` value the browser sent, which is the conversation's `ETCOP_CONVERSATION.EXTERNAL_ID` | `ETGO_MCP_USAGE.CONVERSATION_KEY` |

The header is omitted when the browser sent no usable `x-opencode-session`: the
fallback id the BFF generates then names no stored conversation. Etendo Go accepts
only `[A-Za-z0-9_-]{1,60}` and stores anything else as null; the browser's ids
(a UUID, or `etendo-<time>-<n>` without `crypto`) fit.

With both, a turn's `ai.agent.message` row (`session_key` = the conversation)
joins the MCP calls it made (`conversation_key`), and copilot usage is
`client_name = 'etendo-copilot'` (etendo-kpis `docs/agentic-usage-plan.md`).
`test/mcpIdentity.test.js` runs a chat turn against a fake MCP server and checks
both on the wire.

## Rating replies and the copilot funnel (app-shell, ETP-6557)

Every **stored** assistant reply of the agent chat shows thumbs up/down
(`app-shell/src/components/copilot/MessageRating.jsx`, rendered by `ChatView`
under the reply bubble). Stored means saved through
`POST /sws/agent-chat/conversations/{id}/messages` with `external_id` = the
UIMessage id, which the chat already did for every finished turn; a reply
becomes rateable once that save succeeds, and a reply of a reopened conversation
is rateable when the history endpoint returns its `external_id`. A reply saved
without one (older rows) shows no thumbs: the endpoint addresses it by external
id only.

- A thumb is saved as soon as it is clicked:
  `POST /sws/agent-chat/conversations/{conversationId}/messages/{messageId}/rating`
  with `{"rating": "up"|"down", "comment": string|null, "target": "agent-chat"}`
  (`rateAgentMessage` in `agentChatApi.js`). Both ids are external ids.
- After a thumbs down an optional comment box opens (max 1000 characters,
  `RATING_COMMENT_MAX`); sending it saves the thumbs down again with the
  comment, which replaces the previous rating. A comment is never sent with a
  thumbs up; a blank one is sent as null.
- Etendo Go stores the rating (and the comment) in `ETCOP_MESSAGE.METADATA` and
  writes an `ai.agent.feedback` usage event with only up/down — never the comment.

The chat sends the copilot Mixpanel funnel (`components/copilot/copilotTelemetry.js`;
catalog in `docs/ops/app-shell-observability.md`), all with `target` and
`conversationId` and never any message text: `copilot_panel_opened`,
`copilot_session_started`, `copilot_task_resolved` (thumbs up) and
`copilot_correction_needed` (thumbs down). Thumbs appear only under the agent's
stored replies, never under a message from a person of the support team.

## Token usage recording

Every agent chat model turn is recorded as one
`ai.agent.message` event in `ETGO_USAGE_EVENT` (`src/usage.js`). The BFF posts it
to `POST /sws/neo/usage` with the **caller's own credential**, exactly the headers
it forwards to the MCP endpoint (`credentialHeaders`): the Bearer token, or under
the cookie scheme the session cookie, `X-Go-CSRF`, `Origin` and `Referer`. The row
therefore lands under the right user, role and tenant whichever scheme the SPA
uses; the body cannot name them. Until this was shared, a cookie session (the
SPA's default since ETP-4576) recorded nothing at all. The URL is derived from
`ETENDO_MCP_URL` (`…/sws/mcp` → `…/sws/neo/usage`); set `ETENDO_USAGE_URL` to
override it.

| Field | Value |
|---|---|
| `source` / `action` | `ai-bff` / `reply` |
| `target` | `agent-chat` |
| `outcome` | `ok` from `onFinish`; `error` from `onError` or `onAbort` (timeout), with the usage summed over the steps that did finish |
| `sessionKey` | the `x-opencode-session` value (or the BFF fallback ID) |
| `durationMs` | from the moment the BFF read the request |
| `costUsd` | what the provider charged for the turn, in USD; only when the provider reports a cost. Stored in its own column `COST_USD`, not in `properties` |
| `properties` | `model`, `inputTokens`, `outputTokens`, `cachedInputTokens` (only when the provider reports cache reads), `steps`, `toolCalls`, `finishReason` |

The token keys are shared with the support chat's `ai.support.message`, so both
aggregate with the same `(properties::jsonb ->> 'inputTokens')::numeric`.

`costUsd` is what the provider charged for the turn, in USD, summed over its steps.
LiteLLM (`llm.etendo.software`) returns it as `usage.cost` in the last chunk of
each streamed response; the SDK keeps it per step in `step.usage.raw`, never in
the aggregated total. A streamed response only carries usage when the request
asks for it, so `opencodeProviderOptions` sets `includeUsage: true`
(`stream_options.include_usage`) — without it every turn recorded 0 tokens.
A provider that reports no cost leaves `costUsd` out rather than recording a
free turn. NEO keeps it in `ETGO_USAGE_EVENT.COST_USD` (a column, so billing
can sum it: the `aiSpend` billing resource); a negative value is dropped there.

Recording never touches the chat: the POST is fire-and-forget (never awaited
before the stream ends), bounded by a 3 s timeout, counted at most once per
turn, and any failure is a single `[ai-bff:usage] not recorded: …` line on
stdout. A missing row is therefore silent in the UI — check the BFF log first.

## Usage limits (pentest M7, ETP-6785)

`POST /api/ai/chat` limits what one account and one tenant can spend. Tenants in a trial (the core says so in
`GET /sws/support/capabilities`: `trial`, plus the `account` and `tenant` ids the counters are keyed on) get the
stricter values. If that call fails or the core does not send `trial: false`, the request gets the **trial** profile
(fail closed; the counters then key on the session). Ship the core change first or with this one, or every paying
user gets the trial limits.

| What | Standard | Trial | Env (trial: `AI_BFF_TRIAL_<NAME>`) |
|---|---|---|---|
| Chat requests in flight, per account / per tenant | 2 / 6 | 1 / 2 | `AI_BFF_MAX_CONCURRENT_ACCOUNT` / `_TENANT` |
| Requests per 10 minutes, per account / per tenant | 120 / 400 | 40 / 80 | `AI_BFF_MAX_REQUESTS_ACCOUNT` / `_TENANT` |
| Tokens per 24 hours, per account / per tenant | 5M / 15M | 1M / 2M | `AI_BFF_MAX_TOKENS_ACCOUNT` / `_TENANT` |
| Characters of the last user message | 20,000 | 8,000 | `AI_BFF_MAX_PROMPT_CHARS` |
| Characters of the whole conversation (text parts) | 300,000 | 150,000 | `AI_BFF_MAX_CONVERSATION_CHARS` |
| Server-executed tool calls per request | 25 | 15 | `AI_BFF_MAX_TOOL_CALLS` |

An invalid or non-positive value falls back to the default; a trial value is never looser than the standard one.
`AI_BFF_LIMITS_MAX_KEYS` (default 10,000) bounds the counters kept in memory.

Refusals: **429** with `code` `ai_busy` (a slot is taken), `ai_rate_limited` or `ai_quota_exhausted`, and
`Retry-After`; **413** with `ai_prompt_too_large` (text over the limits, before any model or MCP call) or
`ai_request_too_large` (body over `BFF_MAX_BODY_BYTES`; it is answered before any account is admitted, so it carries
no rate headers, and at most 4 MB more of the body is read before the connection is cut). Every answer of an admitted request, the 200 stream
included, carries `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` (the account's request window)
and `X-AI-Token-Quota-Limit`, `X-AI-Token-Quota-Remaining` (its daily token budget). The slot is freed when the
response finishes or closes. Tokens are charged after each turn from the same totals recorded in `ETGO_USAGE_EVENT`.
Calls past the tool cap are not executed (the model gets an error result) and the next step, like the last
of the 20 steps of a turn, may only write the answer, so the turn never ends empty.
The model configuration check (`OPENCODE_API_KEY`, 503) runs after these limits.

The counters live in this process, like the history cache: with several replicas the effective limits are up to N
times these values and they reset on deploy. follow-up: Share AI chat usage limits across BFF replicas.
Cost alerts per tenant are not part of the BFF. follow-up: Per-tenant AI cost alerts.
The Copilot topic guardrail is still soft. follow-up: Harden the Copilot topic guardrail against general-purpose use.

## Navigation tools and the window allow-list

`navigate_to` and `open_form` accept either an internal path (`/sales-order`,
`/sales-order/new`) or the window name as the user says it, in any UI language
("Sales Order", "Pedido de Venta", "Albaranes de Venta"). The browser resolves
names in `app-shell/src/components/copilot/windowRoutes.js` against an index
built from the **access-filtered menu groups the sidebar renders** — the output
of `filterMenuGroupsByAccess()` that `AppLayout` already passes to
`CopilotProvider`. Consequences worth keeping:

- A window the current role cannot reach is not in the index, so the agent
  cannot route to it. Navigation is not a new authorization path; it can only
  reach what the sidebar offers.
- While `useRoleMenu()` is in flight the index is empty and the agent reports
  navigation as unavailable, matching the sidebar's fail-closed behaviour.
- Adding a window to `menu.json` makes it navigable with no change here. Never
  reintroduce a hardcoded alias table: the one this replaced (ETP-5064) knew
  only Goods Receipt and Goods Shipment, so "llevame a sales order" failed on a
  perfectly navigable route.
- Short menu labels are not unique — "Order" belongs to both Sales Order and
  Purchase Order, "Factura" to both invoices, "Albarán" to both goods documents
  (11 clashes in today's menu). Such a reference resolves to *nothing*: the
  agent is told the candidates and must pick or ask, because silently routing
  to the wrong document is worse than an error.

Three failures that must stay distinct, because the model reacts to the message:

| Failure | Error | Model's move |
|---|---|---|
| External or malformed path (`https://…`, `//host`) | `Only internal application paths are allowed` | Give up; this is the security boundary. |
| Name the index cannot resolve | `UnknownWindowError`, listing every reachable slug | Retry `navigate_to` with one of the listed paths. |
| Name shared by several windows | `AmbiguousWindowError`, listing the candidates | Pick one candidate path, or ask the user which they mean. |

Reusing the first message for the second is what made the agent tell the user
navigation was unavailable and to open the menu by hand. `open_form` therefore
also **requires** `path` — it used to be optional with a Spanish-regex guess
over the conversation, and a miss surfaced as the security error.

## Tool schemas: `inputSchema`, never `parameters`

`tool({ ... })` takes the argument schema in **`inputSchema`**. `parameters` was
its name up to ai@4 and is silently ignored by ai@7: the tool is still
advertised to the model, just with no schema, so the model calls it with **no
arguments at all**. The visible symptom is not "invalid arguments" but a browser
tool failing on `args.path === undefined` while the model reports it "could not
provide a path" — the exact ETP-5064 dead end. `test/server.test.js` fails if any
browser tool loses its schema or goes back to `parameters`.

## While a person follows the case

After an escalation, or once someone from support has replied, the core reports the chat's case as `assigneeKind:
"human"`. With native support each new user message is routed (`src/humanTurns.js`). The core says so with
`supportHumanTurns` in `GET {support}/capabilities`; absent, false or unreadable (no native support, or a core of
another version), every message of that chat goes to the case and the AI is silent.

| Case | What happens |
|---|---|
| Classified `person` (timeout, error, unusable answer or unreadable case; real doubt about the topic; anything on the case's own matter, any message with a part that answers or reports to the person, and a yes/no/choice when the person spoke last) | sent to the case; silent stream with a transient `data-sent-to-team` part |
| Only files | same, without asking the model |
| Classified `assistant`: explicit mention of the assistant; another topic than the case's and than the exchange with the person, even vague or incomplete ("I have a problem with a supplier", "another question"); a short follow-up of what the assistant just answered that is not about the case; or a yes/no/choice when the assistant spoke last and ended with a question or offer | normal turn, nothing sent to the case; a per-turn note (after the cached prefix) tells the model to answer only that message |
| Browser-tool continuation (last message not the user's) | never classified, sent or silenced |
| The send fails | fixed localized "could not deliver" message; no model answer |
| Case closed or back with the AI | normal turn |

The classifier is one call to the base model (`OPENCODE_MODEL`; no tools, no reasoning, temperature 0, 6 s), with the
case subject and the recent exchange as JSON data. Before deciding, the model states whether the message has a part
for the person and whether it is on the case's matter; either one sends it to the person whatever the decision says. The person's replies are not in the chat: they are read from the
case (`GET {support}/conversations/{id}/messages`, which also marks it read) and merged by time with the chat's turns;
turns the assistant answers in such a chat carry `metadata.at` for that. One log line per decision (`human turn`:
`decision`, `source` = `model` / `files` / `fallback`, `outcome`), never the message.

A client retry (same UIMessage id) is not sent twice and keeps its decision. That memory is per process: a retry
served by another task, or after a restart, can reach the ticket again. If the case list itself cannot be read, the
turn goes on as a normal one, except in a chat this process already saw with a person.

On a turn the assistant answers, **delivered messages are left out** of what the model, the suggestion check and the
pre-lookup read. Delivered means both: no assistant message answered it in the chat, and the case stores it from the
user with no AI reply after it. Both survive a reload, and a message whose answer failed or was stopped is not in the
case, so it stays. If the case cannot be read, every unanswered earlier message is left out. In those turns
`add_to_ticket` and `escalate_to_person` run only when the current message asks for it (or replies to the assistant's
question about the case, or states a suggestion); otherwise they answer `not_requested`. So a failure mentioned in
passing is offered to the user, not filed on the assistant's own initiative.

The app shell shows "Sent to the team" under those messages: live from the transient part, and after a reload from
the user messages the case stored (`markSentToTeam`, matched by content and time).

Accuracy check against the real model (not part of `npm test`, it costs model calls), over the labelled
conversations in `test/fixtures/humanTurns.labelled.json`:

```sh
OPENCODE_API_KEY=... OPENCODE_BASE_URL=... OPENCODE_MODEL=... node scripts/eval-human-turns.mjs
```

## System prompt

The BFF sends the model a server-side system prompt (`src/systemPrompt.js`,
`buildSystemPrompt()`) for an agentic chat with MCP and browser tools. It is never
sent to or exposed by the UI, and a `system` field in the request body is ignored.

The default rules address an end user with little technical knowledge (plain
language, no tool names), ground answers in the MCP tools, and point only to the
functional docs (https://etendosoftware.github.io/etendo-docs/) plus Etendo
support when the agent cannot answer. In that case the agent also calls
the MCP `etendo_feedback` tool once, silently, so the team can review the gap.

For local experiments set `AI_BFF_SYSTEM_PROMPT_FILE=/path/to/prompt.md`: if the
file is readable and non-empty, its content replaces the default.
It is read on every request, so edits apply without a restart; an unreadable or
empty file falls back to the default.

## Spreadsheet attachments (CSV, TSV, TXT, XLSX)

The agent chat accepts tabular files (paperclip in the copilot panel), e.g. a contact list to import.

- **Client** (`useAiCopilotChat`): queues files locally (`uploadFile` / `removeFile`) and sends them as AI SDK `file` parts with the next message. Limits: 512 KB per file and in total, plus a whole-request budget (`AGENT_REQUEST_MAX_CHARS`, 900 KB of serialized `chat.messages` + base64 files, under the BFF's 1 MB `BFF_MAX_BODY_BYTES`): a send over it is refused with `copilotRequestTooLarge` and the files stay queued; other formats are rejected with a translated error (`copilotFile*` keys). A file error is not retryable (`errorRetryable: false`): the panel shows only Dismiss, because Retry regenerates the last turn and the agent would run its tools again.
- **BFF** (`src/attachments.js`): `tabularAttachmentsToText` replaces each file part with a text part holding the table as CSV, so the model never receives a binary part. It never trusts the client: it re-checks `maxBytes` (512 KB), caps the *uncompressed* size of an XLSX at 8 MB (decompression-bomb guard: `fflate` inflates the entries in 1 KB input steps and counts the bytes really produced, stopping at the cap, so a zip whose headers lie about its sizes is caught too; only then does `read-excel-file` parse it), reads at most 3 sheets, 500 rows per sheet and 100,000 characters per file (shared across its sheets), and appends a note when it truncates so the agent tells the user. The content is marked as DATA, not instructions.
- **History**: the file part is resent with every request of the turn (client-tool round-trips included), so each one carries the converted CSV; when the whole send ends, the client rewrites it to the note `[Archivo adjunto "<name>"]` (the data URL is not resent on later turns). The history cache fingerprints that notes form (`attachmentNotes`), and the cached/uncached paths both go through `buildModelMessages`. Saved conversation text leaves the notes out. The rewrite also happens when the send fails, so a retry or regenerate of that turn sends only the note: the agent will ask for the file again and the user must re-attach it.
- **Dependencies**: `read-excel-file` (XLSX parsing) and `fflate` (size check).
- **Native support files** (backend flag `copilot-native-support`, ETP-6521): for those accounts the paperclip takes the types support can use (images, PDF, Word, Excel, CSV, text, Markdown; up to 10 MB each) with `attachFiles` instead. `src/supportAttachments.js` keeps the bytes for the support person (they go to the ticket on escalation) and `src/attachmentContent.js` shows the model images, PDF and text; a table (CSV, TSV, TXT, XLSX) of the same turn is still read by `src/attachments.js`, so contact import works the same. Every other account is unchanged.

## Conversation history cache

The browser already sends every UIMessage (tool calls and results included)
while its tab stays open. A conversation resumed from the history panel, or a
reloaded tab, only has the user/assistant text stored in the database, so the
agent would forget the tool work it did earlier. To close that gap the BFF keeps
the full model history (`src/historyCache.js`) in memory, keyed by the
`x-opencode-session` id (the frontend uses the conversation UUID).

- **What is stored:** the full `ModelMessage[]` at the end of the last completed
  turn (tool calls and results included). Aborted or failed turns are not stored.
- **Life:** sliding TTL of 1 hour (`AI_BFF_HISTORY_TTL_MS`, default `3600000`;
  `0` disables the cache). After it expires the conversation continues from what
  the browser sends (the DB text history).
- **Bounds:** LRU cap of `AI_BFF_HISTORY_MAX_ENTRIES` (default 200) and a
  per-entry guard of `AI_BFF_HISTORY_MAX_ENTRY_CHARS` (default 2000000); an
  oversized history is simply not stored.
- **Tool output growth:** results of previous turns larger than
  `AI_BFF_HISTORY_TOOL_RESULT_BUDGET` chars (default 4000) are replaced by
  a marker that says the result was really read and trimmed, keeps its first 600
  chars and tells the model to call the tool again if it needs it. The
  call/result pair is always kept, and the latest turn is never elided.
- **Native support:** the fingerprint of the assistant turn also accepts the
  cleaned text the user saw (answerSanitizer), and the extracted text of attached
  files is remembered per chat (24000 chars) and re-sent only when the cache
  misses. `AI_BFF_REASONING_EFFORT` (none|minimal|low|medium|high, unset by
  default) sets the reasoning effort of chat turns; each step logs `step-timing`
  (ms since the previous step, tokens, reasoning tokens, tool result chars).
  Not every value is accepted by every model through LiteLLM: `minimal` (and
  others) may return a 400, so try it on one replica first.
- **Consistency rule:** the cache is used only when the incoming messages are
  exactly the cached turns (same roles and whitespace-normalized text; ids are
  not compared because the client generates its own) followed by one or more new
  user messages. Edit, regenerate, retry or any count mismatch ignores the cache
  and the request uses `body.messages` as before, replacing the entry afterwards.
- A request without an `x-opencode-session` header is not cached.
- **Trace:** one `[ai-bff:history]` line per chat request (`hit`, `miss` or
  `ignored` + reason), never the content.
- **Limits:** per process. It is lost on restart and is not shared between
  replicas, so behind a load balancer use session affinity or accept the
  fallback to the DB history on a cache miss.

## Chat failures: what is logged and what the user sees

Every failed request is classified once (`src/chatErrors.js`) and handled in exactly one
place per failure path, so one failure is one log line:

| Path | Where | Log `stage` | User gets |
|---|---|---|---|
| MCP `initialize` / `tools/list` fails, provider cannot be built | outer `catch` of `handleChat` | `mcp-init`, `mcp-tools`, `provider` | HTTP 502 `{ error, code }` |
| Provider error, auth, rate limit, malformed response while streaming | `streamText.onError` | `stream` | stream `error` chunk whose text is `{ error, code }` |
| Model timeout (`OPENCODE_TIMEOUT_MS`) | `timeoutAsError` (the SDK ends the stream with `abort`; it becomes an `error` chunk) | `stream` | same `error` chunk, code `timeout` |
| Bad request body (invalid JSON) | `createServer` catch | `request` | HTTP 400 `{ error, code: 'bad_request' }` |
| Request body over the size cap | `createServer` catch | `request` | HTTP 413 `{ error, code: 'ai_request_too_large' }` |

Codes: `mcp_unavailable`, `provider_auth` (401/403), `provider_rate_limited` (429),
`provider_unavailable` (5xx), `timeout`, `malformed_response`, `bad_request`, `unknown`.
Pre-stream upstream failures stay HTTP 502 (never 401, so they are not read as the user's own
session failing).

The log line is one JSON object (see *Logs* below): `msg` is `model stream error` (stage `stream`),
`bad request` (stage `request`, `warn`) or `chat request failed` (the other stages), with `request_id`,
`stage`, `code`, `session` and `error` `{name, statusCode?, url?, stack?}`. `url` is host and path only
(no query string), both found down the chain (`lastError` of a retried call, else `cause`), and `stack` holds only the `at ...` frames (of the error, or of the first error down the chain that has any), without the `Name: message` header.
**Never logged or returned:** `error.message`, response bodies, request values (the conversation) and
headers. The browser only receives the fixed `code` and a fixed English text.

The app-shell maps `code` to a localized `copilotError*` string (`chatErrorMessage` in
`useAiCopilotChat.js`). Anything that is not this JSON (an HTML 502 from the load balancer, a
network `TypeError`, the SDK's bare "An error occurred.") shows `copilotErrorGeneric`. The chat
banner offers Retry and Dismiss.

## Logs (request and error lines)

The BFF writes **one JSON object per line** (no ANSI, no multi-line output) so CloudWatch keeps each
event whole. Info and below go to stdout; `error` goes to stderr. Fields common to every line:
`time`, `level`, `service:"ai-bff"`, `msg`.

| `msg` | Level | Extra fields |
|---|---|---|
| `request` | `info`, or `error` when `status >= 500` | `method`, `route` (`/api/ai/chat` or `unmatched`, never the raw URL or query), `status`, `duration_ms`, `request_id`; `aborted:true` if the client left; `stream_error:true` if the model stream failed after the headers were sent (the status is then 200) |
| `chat request failed` | `error` | `request_id`, `stage`, `code`, `session`, `error` `{name,statusCode?,url?,stack?}` (see *Chat failures*) |
| `model stream error` | `error` | same as above |
| `ai limit` | `warn` | one per refusal by the usage limits: `request_id`, `kind` (the refusal `code`), `scope` (`account`, `tenant` or `prompt`), `profile` (`trial`/`standard`), `account_hash` (12 hex of a hash, never the id). Never ids in clear or content |
| `bad request` | `warn` | same as above, without `session` |
| `trace` | `info` | `stage`, `payload` (see *Tracing a conversation*) |
| `turn` | `info` | only with the backend flag `support-turn-logging`: `chat_id`, `model` (the one really used), `duration_ms`, `finish_reason` (`stop`, `error`, `aborted`...), `steps`, `tool_calls` (`name`, `durationMs`, `ok`; for `check_roadmap` / `search_code` also `status` and `matches`; browser tools have `durationMs: null`), `request_id`. Never the message text, tool arguments, emails or tokens |
| `listening` | `info` | `port` |

- `GET /health` writes no line (it is the target group's health check).
- Every response carries `X-Request-Id`: a valid incoming `x-request-id` or ALB `x-amzn-trace-id`
  (`^[\w.:=;-]{1,128}$`) is reused, otherwise a UUID is generated. The error lines and the request
  line of the same call share it.
- Never logged: bodies, `Authorization`, `Cookie`, API keys, the model provider's `responseBody` or, on the three
  chat failure lines, `error.message`. After the SDK's retries, `statusCode` and `url` come from the error chain.
- `LOG_LEVEL` (`debug`, `info` default, `warn`, `error`) sets the minimum level.
- `SUPPORT_STRONG_MODEL` (model id, intended value `anthropic/claude-sonnet-5-5`; no default in code) is used for the
  native-support agent instead of `OPENCODE_MODEL` only when the backend flag `support-strong-model` is on for the
  account. Flag on without the variable: a `warn` line and the default model.
- `ETGO_SUPPORT_BFF_SECRET` (the same value as `ETGO_SUPPORT_BFF_SECRET` in the Etendo core; no default) is sent in the
  header `X-Support-Bff-Secret` to the two core endpoints only this BFF may call, `/sws/support/roadmap`
  (`check_roadmap`) and `/sws/support/code-search` (`search_code`). The user's own credential is also the browser's, so
  on its own it would let any customer read them. Not set here: one `warn` line, and both tools answer `unavailable`
  without calling the core. Set only in the core: both endpoints answer 403 to the BFF.
- With `support-roadmap-tool` / `support-code-search` on, the tool input and output chunks of `check_roadmap` and
  `search_code` never reach the browser: the UI stream carries only `{status, matches}` for them (the model keeps the
  full result), so neither code excerpts nor roadmap descriptions end up in the client's message history.
- This replaces the old text lines, such as `[ai-bff] model stream error:`. Any CloudWatch filter or
  Datadog rule that matched that text must match `"msg":"model stream error"` instead.

## Tracing a conversation

Both halves of the loop are traced, and both are needed: MCP tools (`etendo_list`,
`etendo_get`, ...) execute **inside this process** and never reach the browser,
while browser tools (`navigate_to`, `open_form`, ...) execute in the page and
never reach this process.

| Where | Output | Shows |
|---|---|---|
| BFF stdout | JSON lines `msg:"trace"` with `stage` `tools` / `step` | which tools were offered, and every tool call + result the model made |
| Browser console (DEV only) | `[copilot:tool] call/result/error/turn` | the args the browser received, what it answered, and the assistant turn's parts |

Each trace is one single-line JSON object whose `payload` is a string, so CloudWatch keeps it as one event.
Silence them with `AI_BFF_TRACE=off` (server) or
`window.__ETENDO_COPILOT_TRACE__ = false` (browser). Server payloads are
truncated to `AI_BFF_TRACE_MAX` characters (default 1500) because a single
`etendo_list` result is far larger than a readable log line.

Note this process has **no hot reload** (`npm run start`, not `--watch`), so a
change here needs a restart of `make dev` before the model sees it.

## Deployment

The BFF is released by Jenkins, not from this repository. The logic lives in
`etendo-go-staging/bff-release.sh` of `com.etendoerp.jenkins.pipelines`, and
both deploy pipelines call it after the backend is live and after the
report-server, **before** the front, from the same `etendo_schema_forge`
commit the front ships (so a new SPA never talks to an old BFF):

| Pipeline | Forge branch | Environments (in order) | Cluster / task family | ECR repository |
|---|---|---|---|---|
| `JenkinsfileExperimental` | `develop` | experimental, then demo1 | `etendo-<env>` / `ai-bff-<env>` | `etendo/ai-bff-experimental` |
| `JenkinsfileProduction` | `main` | production | `etendo-production` / `ai-bff-production` | `etendo/ai-bff-production` |

demo1 is deployed only when experimental succeeded, with the same image.
Production has its own switch, `AI_BFF_RELEASE_MODE` in
`releaseFrontAndReportServer()`: while it is `dry-run` the step resolves (and,
if needed, tests and builds) the image and logs what it would deploy, but
pushes and deploys nothing. A failed BFF release ends the build `UNSTABLE`; the
backend is never rolled back for it and the front is still published.

**Tag = content.** The image tag is `bff-<first 12 chars of the git tree hash
of tools/ai-bff>` at that commit. The same content has the same tag on any
branch, and any file under `tools/ai-bff/` (this README included) changes it.
For that tag the release does exactly one of:

| Tag found in | Action |
|---|---|
| the target repository | reuse it — no build, no tests |
| only the other repository | copy it with `docker buildx imagetools create --prefer-index=false` (same manifest, same digest) |
| neither | test, build, gate, push (below) |

A `develop` → `main` promotion with no BFF change in between is therefore a
copy: production runs the byte-identical image experimental ran.

**Build gates.** A build first runs, in a `node:22` container, `npm test` here
and the Copilot regression suite (`useAiCopilotChat.vitest.jsx` and
`ChatView.vitest.jsx` in `tools/app-shell`, after a root `npm install`). Then
it builds `linux/amd64` with provenance/SBOM off (a single manifest, not an
index), starts the container and requires `GET /health` → 200 before pushing.
Tests only run when an image is built; a reused or copied image was tested
when it was first built.

**Pinned by digest, with rollback.** The new task definition is a copy of the
revision the service runs now, with only the `ai-bff` container's image
replaced by `<repository>@sha256:…`. It is tagged `ai-bff.tree`,
`ai-bff.commit` and `ai-bff.build` (registered untagged, with a warning, if the
role lacks `ecs:TagResource`). After `update-service` the release waits for
`services-stable` and then checks the service is on a revision running the new
digest, with one deployment, rollout `COMPLETED` and all tasks running — the
circuit breaker on demo1 and production can roll back on its own and still
report stable. Otherwise it puts the previous revision back and fails. Keep
the running revision `ACTIVE` (do not deregister it by hand): rollback needs
it. A service that already runs the digest is a no-op. Each release is also
recorded, best-effort, in the SSM parameter `/etendo/<env>/ai-bff-release`.

**What is running.** From a checkout of `com.etendoerp.jenkins.pipelines`,
with AWS credentials for account `278186107973` (read-only is enough):

```bash
S=etendo-go-staging/bff-release.sh
bash $S current production                       # digest the service runs
bash $S verify  production sha256:<digest>       # settled on it, all tasks up
FORGE_DIR=<forge clone> bash $S plan production <forge_sha>   # tag + reuse|copy|build
```

**Emergency deploy by hand.** Normally, merge the fix and let the pipeline
release it. If the BFF must change before the next pipeline run (or the
pipeline itself is broken), run the same script on a Linux host with Docker
(the build server is the natural one) and credentials that can push to ECR and
update the service:

```bash
export GH_TOKEN=<token with repo + read:packages>   # the build installs @etendo-ai packages
bash $S build  production <forge_sha>              # prints DIGEST=sha256:…
bash $S deploy production sha256:<digest>          # verifies, rolls back on failure
```

To go back to an earlier image, `deploy` its digest (see
`aws ecr describe-images --repository-name etendo/ai-bff-<experimental|production>`).
`deploy` never builds, so rolling back is a single, fast step. Deploying by hand
leaves the pipeline in charge: its next run redeploys whatever the forge
commit contains.

## Local code index (flag `support-code-index`)

GitHub code search does not index `etendo_core` nor `com.etendoerp.go`, so the support agent's `search_code`
could not see the backend business rules (numbering, taxes, payments, periods). With a **local code index** the
BFF searches the code itself and the agent also gets `read_code`.

- **On** = `AI_BFF_CODE_INDEX_DIR` points at a directory built by `scripts/build-code-index.sh` (it holds the
  manifest `.code-index-manifest.txt`, written last), ripgrep is runnable (`rg` in the PATH, or `AI_BFF_RG_BIN`) and
  the account has `support-code-search` (read from the core as before). There is no new core flag: a core
  capability would need a change in com.etendoerp.go, and the index lives with the BFF image.
- **Off** (variable unset, a directory without the manifest, no ripgrep) = nothing changes: `search_code` is the
  GitHub search through the core and there is no `read_code`.
- `search_code` (same `terms` / `area` / `query` input): fixed-string ripgrep over each term, ranked like the core
  ranker (source and model XML over docs over tests, weighted distinct-term coverage in path and text, area hint, term
  density), best five with repo, path, line range and a numbered excerpt of the densest cluster of terms (±6 lines).
- `read_code` (`path` as a result gave it, `from`, `to`; at most 200 lines): the path must be in the manifest (no `..`,
  no absolute path, no link out of the index).
- Excerpts are masked (private keys, tokens, `password=` values, long opaque strings, e-mails, links, ticket keys) and
  secret-looking files are never indexed. Results are for the model only: the stream redaction
  (`INTERNAL_RESULT_TOOLS`) sends the browser just `{status, matches}`.

What is indexed (`scripts/code-index-rules.mjs`, pinned by `test/codeIndex.test.js`): `etendo_core` (`src`, `src-core`,
`src-util` sources, `src-db` model XML and the allowed dictionary tables such as messages, processes, lists and selectors,
the same for `modules_core/*`), `com.etendoerp.go` (`src`, `src-test` demoted by the ranker, `src-db`) and `schema_forge`
(`tools/app-shell/src`, `gateway/src`, `cli/src` with the data fixes, `artifacts` decisions and screens). Never binaries,
build output, `web`, `referencedata`, jars, files over 400 KB (3 MB for the allowed dictionary tables), secret-looking
paths, nor the BFF's own prompts. About 130 MB with the three repositories.

In Jenkins, `bff-release.sh` (com.etendoerp.jenkins.pipelines) passes the `CODE_INDEX_*` build args with the
`etendo_core` and `com.etendoerp.go` commits of the branch being released (develop on experimental, main on
production). The image tag is the `tools/ai-bff` tree hash and an existing tag is reused, so the index is
refreshed only when something under `tools/ai-bff` changes.

Build it locally from the clones next to each other, then start the BFF with the variable:

```sh
CORE_DIR=~/entornos/etendo-go/etendo_core \
GO_DIR=~/entornos/etendo-go/etendo_core/modules/com.etendoerp.go \
SCHEMA_FORGE_DIR=~/entornos/etendo-go/etendo_schema_forge \
  scripts/build-code-index.sh /tmp/code-index
AI_BFF_CODE_INDEX_DIR=/tmp/code-index npm start
```

Each source is `<NAME>_DIR` (a local checkout) or `<NAME>_URL` (+ `<NAME>_REF`, branch, tag or commit; shallow, blob-less
and sparse clone), with NAME = `CORE`, `GO` or `SCHEMA_FORGE`. `node scripts/code-index-bench.mjs /tmp/code-index
<code-search-benchmark.json>` prints hit@5 on the core repository's benchmark.

**Image.** The Dockerfile has a `code-index` stage fed by build args, all optional: `CODE_INDEX_CORE_URL` /
`CODE_INDEX_CORE_REF`, `CODE_INDEX_GO_URL` / `CODE_INDEX_GO_REF`, `CODE_INDEX_SCHEMA_FORGE_URL` /
`CODE_INDEX_SCHEMA_FORGE_REF`. Pass the **commit that is being deployed** as the ref so the agent reads the code that runs:

```sh
docker build tools/ai-bff \
  --build-arg CODE_INDEX_CORE_URL=https://github.com/etendo-ai/etendo_core.git --build-arg CODE_INDEX_CORE_REF=<sha> \
  --build-arg CODE_INDEX_GO_URL=https://github.com/etendo-ai/com.etendoerp.go.git --build-arg CODE_INDEX_GO_REF=<sha>
```

Without the args the stage produces an empty `/app/code-index` and the BFF keeps using GitHub. Public repositories over
https only: the URLs are visible in the image history, so never put a token in them (index a private repository, such as
`schema_forge`, from a local checkout instead). The image installs ripgrep from Alpine (`apk add ripgrep`, ~2 MB, musl,
signed) instead of the `@vscode/ripgrep` npm package, whose postinstall downloads a binary from GitHub.

## Roadmap pre-lookup, consult_code and prompt cache (Epic ETP-3504)

Server-side roadmap lookup (`src/preLookup.js`, under `support-roadmap-tool`): for a capability question one small call to
the base model writes a generic topic, the server runs `check_roadmap` and puts the result in the conversation as a tool
result before the model's first step. Results are input, never streamed to the browser. A forced `tool_choice` is ignored
by claude-sonnet-5-5 through the LiteLLM proxy (with reasoning effort none, low or default and with `thinking` disabled: it
is not a thinking conflict), so the forced nudges (`codeNudge.js`, `roadmapNudge.js`) stay only as the fallback for a lookup
that did not run. `AI_BFF_PRELOOKUP=off` is the kill switch.

The CODE is not looked up up front. Flag `support-code-strong-model` (`AI_BFF_CODE_STRONG_MODEL=on`, with
`support-code-search` and `SUPPORT_STRONG_MODEL`): the turn runs on the base model with the manual, the app data tools,
`my_features` and the roadmap. When they do not settle a behaviour or rule question ("what happens if…", "can I change X once
it is completed?") the model may call `consult_code({question, context})`, at most once per answer. It is the only code tool
the base model sees: its implementation (`src/consultCode.js`) is a bounded sub-call (4 steps, the last one cannot be a tool
call) on `SUPPORT_STRONG_MODEL` with `search_code` and `read_code`, which returns a short plain-language finding and a
confidence (`confirmed` / `not_confirmed`), with paths, code spans and secrets scrubbed. The base model answers from it.
Without `SUPPORT_STRONG_MODEL` the sub-call runs on the base model (a warning is logged). A question that looks like a code one
gets a one-line hint after the cache prefix. The sub-call's tokens and cost are counted in the usage event (`inputTokens`,
`costUsd`, plus `consultCodeRuns`, `consultCodeModel`, `consultCodeSteps`, `consultCode*Tokens`, `consultCodeCostUsd`) and in
the turn log (`consult_code`). The output is redacted from the browser like the other internal tools. Without the flag the
base model keeps `search_code` and `read_code` as before.

Flag `support-prompt-cache` (`AI_BFF_PROMPT_CACHE=on`): the system prompt is sent as two system messages, the stable one
(the same for every turn and user with the same flags and locale) marked `cache_control: ephemeral`, then the per-turn
context (app context, diagnostics, the consult hint). Anthropic caches tools, then system, then messages, so the tool
definitions are in the prefix. A second breakpoint goes on the last message (`cache_control_injection_points`, LiteLLM) so
each step re-reads the earlier steps from the cache; the sub-call uses it too. The provider is `@ai-sdk/openai-compatible`
against LiteLLM: a message's `providerOptions.openaiCompatible.cache_control` goes through as is, the call-level key goes
under `opencodeGo` (the provider's own name; under `openaiCompatible` the SDK drops keys it does not know). The usage event
(`cachedInputTokens`, `cacheWriteInputTokens`) and the turn log (`cached_input_tokens`, `cache_write_tokens`) record it.

## Following up on the user's tickets (flag `support-ticket-followup`)

With native support, `support-roadmap-tool` and this flag, the agent can read the user's own support tickets and add to
one that is open (`src/ticketTools.js`). Which tickets are the user's is decided by the core alone; a ticket that is not
theirs reads as not found. Both calls carry the user's credential and `ETGO_SUPPORT_BFF_SECRET`.

| Tool | Core call | What the model gets |
|---|---|---|
| `my_tickets({key?})` | `GET {support}/tickets[?key=EGS-1][&chatId=]` | the user's recent tickets, or one with the team's last public replies |
| `add_to_ticket({key, text, findings?})` | `POST {support}/tickets/{key}/comments` | `ok`, or `ticket_closed` / `ticket_not_found` / `ticket_unavailable` |

`add_to_ticket` sends the app context and the chat's attached files as an escalation does, once.

`escalate_to_person` changes for kinds `suggestion` and `bug` only: before filing it reads the user's tickets and, when
one is open, files nothing and answers `{ok:false, reason:"existing_ticket", tickets, hint}`. The model then calls
`add_to_ticket`, or repeats with `newTopic: true` for another topic. A lookup that fails never blocks the report.
`previousTicket` names a closed ticket the new one follows up; the core links both, and the request-wording and roadmap
checks of suggestions do not apply to it.

The prompt gets `TICKET_FOLLOWUP_RULES`, which allow naming the user's own `EGS-` numbers. With the flag off the tools,
their schemas and the prompt are unchanged.
