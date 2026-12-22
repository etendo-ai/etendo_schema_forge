# ETP-6890 - Payment METHOD: backend API contract (inbox review + MCP)

Owner: developer-1 (backend, `com.etendoerp.go`). Consumer: developer-2 (frontend).

## Deviations from the agreed shape

1. The manual edit is NOT a new op: it is `setHeader` with a new optional key `paymentMethodId`
   (same style as `paymentTermId`; agreed with developer-2). `null` clears the method.
2. `paymentMethodSource` is `null` when `paymentMethod` is `null` (nothing was chosen), otherwise one
   of `printed | similar | history | vendor | default | manual` (`similar` is described below).
3. Printed-but-unresolved never falls back (no memory/vendor/default): the method stays empty so the
   user decides. `paymentMethodRaw` carries the printed text in that case.

## Review payload (`GET .../review` and the answer of `apply`): `document.header`

| key | type | meaning |
|-----|------|---------|
| `paymentMethod` | `{id, name}` or `null` | the method the invoice will get. Same shape as `paymentTerms` selected term (`id`, `name`). |
| `paymentMethodSource` | `"printed" \| "similar" \| "history" \| "vendor" \| "default" \| "manual" \| null` | where it came from. `printed` = read from the document, `history` = last 3 confirmed purchase invoices of the vendor share it, `vendor` = vendor card (`C_BPartner.PO_Paymentmethod_ID`), `default` = system default of the purchase invoice header, `manual` = the user chose (or cleared) it. |
| `paymentMethodRaw` | string or `null` | the method text read from the document (for "El documento indica: X"). Only set when the document printed a method (also when it could not be matched or was ambiguous). |
| `paymentMethodCandidates` | `[{id, name}]` | non-empty only when the printed text matched SEVERAL methods: nothing is preselected, `paymentMethod` is `null`, confirmation is blocked until one is chosen. Empty array otherwise. |

Cases:
- printed + one match: `paymentMethod` set, source `printed`, candidates `[]`, raw = printed text.
- printed + several matches: `paymentMethod: null`, source `null`, `candidates: [...]`, raw = printed text.
- printed + no match (e.g. Bizum, or direct debit in a tenant without a direct-debit method):
  `paymentMethod: null`, source `null`, candidates `[]`, raw = printed text.
- not printed: chain memory -> vendor card -> system default (a NEW contact has no memory / card);
  raw `null`; if the chain finds nothing the method is `null`.

| `paymentMethodCleared` | `true` (key absent otherwise) | **new (fix round).** The person cleared the method on purpose (`setHeader paymentMethodId: null`). While present the method stays empty and mandatory: reprocess and vendor changes do not refill it. It disappears when a method is chosen. The UI can ignore it (the state it adds is "empty and mandatory", already shown). `paymentMethodSource` stays `null` in this state. |

Recognition rules (fix round): the printed text is matched against the active purchase methods
(`Payout_Allow = 'Y'`). Several distinct methods named in one text ("Efectivo o transferencia",
"Transferencia / Domiciliacion", "Recibo de la transferencia", "Efectivo, tarjeta o transferencia"),
or one family with several methods, give `paymentMethodCandidates` with nothing selected; a method
whose name equals the whole text wins alone. Two active methods with the same name are both
candidates. A word under negation ("No se admite efectivo", "sin tarjeta", "not cash") is not a hit:
with nothing else left the method is empty and mandatory with `paymentMethodRaw` as the hint. "Tarjeta
de debito" / "Debit card" is a card, never a direct debit. Pure payment-state words ("Pagado",
"Cobrado", "Factura pagada", "Paid", a date) print no method: no hint, the chain applies.
`paymentMethodCandidates` ORDER (the panel shows the first few; the backend never caps the list):
methods the text NAMES come first (most specific name first), then the ones added only by a family
synonym; inside each group the order is stable (organization first, then name). Same order in the MCP
`payment_method` decision. E.g. "Efectivo, tarjeta o transferencia" -> Efectivo, Tarjeta, Transferencia
bancaria, Transferencia BBVA, Transferencia Santander; "Transferencia BBVA o efectivo" -> Transferencia
BBVA, Efectivo (a method named in full covers its family word, so the other transfers are not added).
Line breaks, `.` and `;` separate clauses, so a negation only drops its own line ("Pago en efectivo" /
"No se aceptan tarjetas" -> Efectivo). Words of a method NAME that are generic (de, la, a, por, con,
contra, pago, forma, metodo, banco, cuenta, bank, payment, ...) or shorter than 3 letters are not
evidence: a method named only with such words ("Pago", "Banco", "De") matches only when the whole
text equals its name; "Pago contra reembolso" matches when "reembolso" appears. "Tarjeta/card" next
to fidelidad, loyalty, regalo, gift, puntos, points, club, socio, descuento is not a card hit (an
exactly named method of the tenant still matches). In the terms-text fallback a negated instrument
word ("30 dias, no se admite efectivo") gives empty + mandatory with that clause as
`paymentMethodRaw`, never the chain default.
`paymentMethodRaw` is capped at 200 characters (ellipsis) and has no control characters. When the
method text is empty, instrument words found inside `payment_terms_raw` ("Pagare a 60 dias",
"Bizum a 30 dias", "Cheque a 30 dias") are used as the printed method (`paymentMethodRaw = "Pagare"`).
The system default is the first valid method of the purchase invoice header combo (active, payout-allowed,
of the client and organization tree; unusable options such as `payout-N` are filtered BEFORE taking the first).

## Similarity auto-pick and suggestions (design "A": one selector, no radio list)

New header fields (always present on new documents; absent on documents stored before, treat as
`null` / `[]`):

| key | type | meaning |
|-----|------|---------|
| `paymentMethodSource` | adds the value `"similar"` | the method was chosen by whole-text similarity to one method name (a typo absorbed): a GUESS read from the document. |
| `paymentMethodSimilarity` | integer 0-100 or `null` | the similarity percent of the chosen method; only set when the source is `similar`. |
| `paymentMethodSuggestions` | `[{id, name, similarity}]` | for the selector, best first (similarity desc, ties in rule order). Present (non-empty) when a method was printed but the rules did not settle on exactly one: the method is empty/unresolved OR was chosen by similarity. It is the union of the rule candidates (named first, then family) and every method with similarity >= 40 (rule-only candidates may show a low similarity). Empty otherwise (printed + one rule hit, chain sources, after a manual choice). A manual CLEAR keeps the suggestions. |
| `paymentMethodCandidates` | `[{id, name}]` | unchanged and kept for old clients: the rule candidates (same ids as the rule part of the suggestions); empty when the method was chosen by similarity. |

Rule: the rules stay primary (exact name, named-by-text, family, negation, state words, chain). Only
when they give NOT exactly one method (0 or several) and there is printed method text, the whole-string
similarity (pg_trgm trigram definition, the importer's measure; text after negation/IBAN removal,
lower case, no accents) against every selectable method of the client's pool is computed. If the best
is >= 80 and leads the second by >= 15 points the best is chosen: `paymentMethod` = it,
`paymentMethodSource = "similar"`, `paymentMethodSimilarity` = percent, `paymentMethod` leaves
`validation.missing`. Constants `SIMILARITY_MIN_PERCENT = 80`, `SIMILARITY_MARGIN_POINTS = 15`,
`SUGGESTION_MIN_PERCENT = 40` in `PaymentMethodResolver`. Two methods with the same name give a 0 margin
(nothing chosen). Measured here: "Transferencia Santanderr" 88 (chosen), "Transferencia Santandr" 81
(chosen), "Transferencia bancria" 79 (not chosen), "Efectivoo" 73 (not chosen, suggestion), "Recibbo"
67 (suggestion). "No se admite efectivo" scores 0 (the negated clause is dropped): empty, no suggestion.

Refinements (QA round 3):
- The similarity pick is skipped when the text NAMES two or more methods ("Transferencia Santander
  BBVA" -> candidates + suggestions only). It still works for family-only and 0-hit texts.
- The text compared drops the words the rules already know as noise: generic and payment-state words,
  label words ("Forma/Metodo/Medio/Condiciones de pago"), numbers and trailing term phrases ("Pago a 30
  dias"), so "Metodo de pago: Transferencia Santanderr" scores as "Transferencia Santanderr" (88). The
  thresholds (80 / 15 / 40) are unchanged; method names are reduced the same way (only names that
  contain such words are affected).
- `paymentMethodSuggestions` and `paymentMethodCandidates` hold at most 10 entries (best first; the
  rest are dropped).
- Stored values are held to their shape when a document is read: `paymentMethodSimilarity` is an
  integer 0..100 or `null`; suggestions/candidates are lists of at most 10 objects with string `id`
  and `name` (suggestions also an integer `similarity`); anything else is dropped. Never an error.
- IBANs are removed precisely (country code + 2 check digits + the grouped or ungrouped BBAN of the
  country's length, 24 for ES, at most 34 otherwise), so a method word right after or before an IBAN
  survives ("ES91 2100 0418 4502 0005 1332 Tarjeta" -> Tarjeta); an IBAN-only text prints no method.
- OCR: `payment_method_raw` is the whole payment sentence verbatim, keeping negations/restrictions
  ("No se admite efectivo", "Pago solo por transferencia"); null only when the document says nothing
  about how to pay.

Semantics of `similar`: it counts like a printed method. Replacing or clearing it marks the document
`adjusted`; choosing the shown value turns it into `manual` without marking. It IS saved on the card of
a NEW vendor created at confirm (like `printed` and `manual`: it is read from the document, similarity
only absorbs typos); an existing vendor's card is never touched; `default`/`history`/`vendor` are never
saved. It is recomputed on reprocess from the new reading (a manual choice or clear still wins), kept on
a vendor change like `printed`, and respects `paymentMethodCleared`.

MCP: the `payment_method` decision has the same `source: "similar"`, `similarity`, and `suggestions`
(shared code); the batch template carries the chosen id; `blocking: false` when chosen.

## Validation

`document.validation.missing` contains `"paymentMethod"` (after `paymentTerms`) whenever
`header.paymentMethod` is null OR the stored method is no longer usable (deactivated, no longer
payout-allowed, other client) at review time. In the second case `header.paymentMethod` still shows
the stale value together with the missing code: the UI should show the field as required/invalid and
let the user pick another. It is a live code like `paymentTerms`: the document cannot be marked
reviewed / confirmed (`422 not_valid`, `missing: ["paymentMethod"]`), and bulk confirm skips it like
any other missing field (`confirmationBlocked`).

## Edit (`POST .../apply`)

```json
{ "updated": "<token>", "operations": [ { "op": "setHeader", "paymentMethodId": "<FIN_PaymentMethod_ID>" } ] }
{ "updated": "<token>", "operations": [ { "op": "setHeader", "paymentMethodId": null } ] }
```

- Combinable with the other `setHeader` keys in the same op.
- Result: `paymentMethod` = chosen, `paymentMethodSource = "manual"`, `paymentMethodCandidates = []`,
  `paymentMethodCleared` removed. `null` gives `paymentMethod: null`, source `null`,
  `paymentMethodCleared: true`.
- Adjusted flag: filling the method from empty or from a candidate list does NOT mark the document
  (owner decision 2026-11-17: a mandatory value the reading could not define does not count);
  replacing a shown method with a different one, or clearing a shown one, DOES mark. Picking the shown
  value is a no-op unless its source was not `manual` yet (then it is persisted as `manual`, no mark).
- Refusals: `422 invalid_value` (`field: "paymentMethodId"`) when the id is not an active payment
  method of the client usable for purchases (`Payout_Allow = 'Y'`, organization tree of the document).
- Vendor change (`selectVendor`/`newVendor`): a method the user chose (`manual`) or the document
  printed (`printed`, or printed-unresolved) is kept; `history`/`vendor`/`default` are recomputed for
  the new vendor.
- Reprocess keeps a `manual` method and a manual clear (`paymentMethodCleared`). `paymentMethodRaw`
  always comes from the NEW reading (it is not carried over).

## Confirmation (backend only)

- The invoice gets `paymentMethod` (header body + set again before completion).
- NEW vendor created at confirm: `C_BPartner.PO_Paymentmethod_ID` is set when the source is
  `printed`, `similar` or `manual`. Existing vendor: never touched.
- Empty or unusable method at confirm: refused like any missing field (the verdict blocks first).
  If it still gets to the creation (race: deactivated between the check and the work) the failure
  is `error_detail` code **`payment_method_unusable`** (new; English text "The payment method is not
  available any more ... Choose another payment method."; the SPA should translate by this code, the
  generic `completion_error` is no longer used for it). Message key
  `ETGO_InvoiceInboxConfirmPaymentMethodUnusable` (es in `neo_hints_es`, AD_MESSAGE row added).

## MCP (`etendo_extract_invoice_document`)

Same resolution (shared `PaymentMethodResolver`), exposed as one entry in `pendingDecisions`:

```json
{ "id": "payment_method", "type": "payment_method", "blocking": true|false,
  "field": "paymentMethod", "source": "printed|similar|history|vendor|default|null",
  "method": {"id": "...", "name": "..."} | null,
  "candidates": [{"id","name"}], "suggestions": [{"id","name","similarity"}], "similarity": 0-100|null, "valueUntrusted": true, "printed": "<raw>", "explanation": "..." }
```

and `batchTemplate.operations[0].body.paymentMethod = "<id>"` when resolved (placeholder
`{decision payment_method}` otherwise). Blocking when no method is resolved (empty or ambiguous).

Parity with the inbox: the resolution (rules, similarity, memory, card, default), the source values, the
thresholds and the `suggestions` list are the same code (`PaymentMethodResolver`), so the same document proposes the
same method on both channels. Only the lifecycle differs and nothing in it is a behavior divergence: the MCP never
marks a document adjusted and never writes the vendor card (the card is saved only when the inbox confirm creates a
NEW vendor). `payment_method_raw` comes from the OCR extraction schema (`ocr-config.json`, `purchase-invoice`), see
`modules/com.etendoerp.go/docs/neo-headless.md`.
