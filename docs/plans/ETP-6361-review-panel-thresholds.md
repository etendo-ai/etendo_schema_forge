# Plan: Invoice Inbox Review Panel — Vendor and Product Match Thresholds (ETP-6361)

**Status:** implemented and merged to `develop` (verified against the code on 2026-12-17). The target decided by the owner on 2026-12-13, after comments from reviewer Valeria, is in the code, with the deviations listed in section 4. The baseline behavior observed live on 2026-12-13 (section 2.3) is kept as history.
**Branch:** `feature/ETP-6361` (both repos). Merged PRs: `com.etendoerp.go` #212, #229, #272, #282; `schema_forge` / `etendo_schema_forge` #266, #295, #343, #373.

## 1. Purpose and sources

This page records how the Invoice Inbox review side panel decides vendor and product matches, the decisions behind it, where the code differs from those decisions, and what is still open. It supersedes the decision criteria in the ETP-6051 Jira comment (see section 4).

| Source | Used for |
|--------|----------|
| Jira ETP-6051 comment | Original decision criteria (vendor tiers, product 90 % rule) |
| Jira ETP-6361 | Inbox review improvements (this work) |
| Live QA matrix, 2026-12-13 | Baseline behavior before the change (section 2.3) |
| `modules/com.etendoerp.go/src/com/etendoerp/go/schemaforge/ocr/InboxVendorMatcher.java` | Vendor matching order, strong/weak tiers, `probable` flag |
| `modules/com.etendoerp.go/src/com/etendoerp/go/schemaforge/ocr/InboxLineMatcher.java` | Line-level product matching (vendor history, then `InboxProductRanking`) |
| `modules/com.etendoerp.go/src/com/etendoerp/go/schemaforge/ocr/InboxProductRanking.java` | Invoice Inbox product rule: whole-string similarity, floor 50 %, link from 70 %, 3 candidates, deterministic ties |
| `modules/com.etendoerp.go/src/com/etendoerp/go/schemaforge/ocr/InboxProductDecision.java` and `InboxProductTypo.java` | The shared product decision (history, ranking, typo fallback, ETP-6364): rendered by `InboxLineMatcher` for the inbox and by `OcrLineReview` for the MCP once the vendor is chosen on an entity with OCR memory |
| `modules/com.etendoerp.go/src/com/etendoerp/go/schemaforge/ocr/OcrProductMatch.java` | Catalog policy of the MCP / single-document OCR review when no supplier memory applies (a unique same name, else one candidate scoring 90 or more, else only a suggestion); NOT used for the inbox product decision |
| `modules/com.etendoerp.go/src/com/etendoerp/go/schemaforge/PurchaseInvoiceOcrLookups.java` and `PurchaseInvoiceOcrProductSearch.java` | Product candidates via simsearch: floor 50 % (`PRODUCT_MIN_SIMILARITY`) for the usual 3-candidate search; the inbox and the MCP with memory ask for 10 and re-rank, with search scores over 39 (`TYPO_FEED_MIN_SIMILARITY = 39`, a strict gate, so 40.0 passes; it feeds the typo rule, the listing floor stays 50), candidate similarity read from `text_similarity_percent` |
| `modules/com.etendoerp.copilot.toolpack/src/com/etendoerp/copilot/toolpack/webhooks/SimSearch.java` | `similarity_percent` and `text_similarity_percent` |
| `tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewVendor.jsx` | Vendor candidate list, "Más probable" tag, Ninguno ordering |
| `modules/com.etendoerp.go/src/com/etendoerp/go/schemaforge/ocr/PaymentMethodResolver.java` | Payment method chain and similarity thresholds (section 3.4, ETP-6890) |
| `tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewLines.jsx` | Product chips, candidate similarity, open/closed lines |
| `tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxReviewModel.js` | View model for vendor and lines |
| `tools/app-shell/src/windows/custom/shared/LocationEditorModal.jsx` | Reference layout for the structured address |

Note: `PurchaseInvoiceOcrLookups.java` lives in `schemaforge/`, not in `schemaforge/ocr/`.

## 2. Behavior in the code

### 2.1 Vendor (`InboxVendorMatcher`)

Order of evaluation. The tax id is a binary rule; everything else is scored on WHOLE-name similarity (names normalized without accents, punctuation or legal suffix such as SL / SA, so "contained = 100 %" never applies).

| Step | Condition | Result |
|------|-----------|--------|
| 1 | Tax id (cleaned, min 5 chars, with or without country prefix) matches one partner | Linked, `matchedBy: taxId` ("Vinculado por NIF") |
| 2 | Tax id matches several partners | Ambiguous list: nothing preselected, confirm disabled |
| 3 | Exactly one partner with the same normalized name, no tax-id conflict | Linked, `matchedBy: name` |
| 3b | Same, but both tax ids are present and different | NOT linked: `ambiguous` with that ONE candidate (nothing preselected, confirm blocked) |
| 4 | Otherwise: whole-name similarity, floor 50 %, partners whose tax id is present on both sides and different are never candidates | Best >= 70 % (inclusive): linked, `matchedBy: similarity`, up to 3 candidates, best first and flagged `probable`; ties broken by name, then id |
| 5 | Best below 70 % (or no candidate left) | `new` when the document names a vendor (create-new form; "Buscar existente" stays available), `none` otherwise ("Indica el proveedor") |

SPA presentation (`vendorSimilarityPick`, `VENDOR_EXPANDED_MAX_SIMILARITY = 80` in `invoiceInboxReviewModel.js`; the backend encodes no collapse):

| Best similarity | UI |
|-----------------|----|
| 70 to 80 % (80 included) | Candidate list EXPANDED, best preselected |
| > 80 % | List COLLAPSED, best preselected, with "N otros proveedores probables" under it |

The chosen vendor shows the chip "Elegido por Copilot · N %" (`invoiceInboxReviewVendorLinkedBySimilarityPct`; "Elegido por Copilot" when no similarity is known). After the user picks another candidate the card reads "Elegido por ti". The "create new" option reads "Ninguno - crear nuevo proveedor o elegir existente" (`invoiceInboxReviewVendorCreateNew`). The user's toggle wins over the default expand/collapse.

Other facts:

- The candidate list of the tax-id / exact-name paths is capped at 10. The list chip uses `invoiceInboxVendorMatchesCapped`: "{count}+ Coincidencias" (es_ES, es_AR) / "{count}+ matches" (en_US).
- The old strong/weak tiers, and the "Más probable"-only-if-strictly-better rule, no longer exist in the matcher. The `probable` flag now marks the single best similarity candidate; the SPA keeps the legacy behavior (tag on the first candidate) only for lists stored before the flag existed.
- Duplicate-risk finding (open): a partial name match whose tax id differs is never offered, so an OCR-mistyped tax id can end as a new vendor next to the real partner (open point 3).

### 2.2 Product (`InboxLineMatcher` + `InboxProductRanking`)

The similarity is the whole-string `text_similarity_percent` (never `similarity_percent`, which scores a contained text as 100). The search is asked for 10 candidates, which are re-ranked: similarity descending, then name, then id (deterministic ties); those under 50 % are dropped and 3 are kept. The search itself is asked for scores over 39 (`TYPO_FEED_MIN_SIMILARITY = 39`, its gate is strict, so 40.0 passes) so the typo step of row 5 can see a transposition that scores 40; that lower gate only feeds the typo rule, the ranking keeps its 50 % floor (inclusive) and nothing under 50 % is ever listed as a candidate. Because the search is no longer gated at 50, a candidate at exactly 50.0 now reaches the ranking and shows as `ambiguous` (row 4); the one-argument catalog search without memory keeps its gate of 50.

| Order | Condition | Result |
|-------|-----------|--------|
| 1 | The vendor history holds exactly one booked product for the description | Linked, `matchedBy: history`, label "· Según compras anteriores" ("Based on previous purchases"); row 2b reads "· Similar a compras anteriores" ("Similar to previous purchases") |
| 2 | Exactly one candidate with the same normalized name (or, with the vendor memory on, exactly one the search marks equal) | Linked, "Coincidencia exacta" |
| 2b | Only when row 1 found NO history text: the vendor's history holds exactly one product for a NEAR text (period noise "13 días" / "30 días" masked, >= 90 % similar, same codes and numbers; ETP-6364, `InboxHistoryProximity`) | Linked, `matchedBy: history` plus the additive product key `historyMatch: "similar"` (only this kind); several products for near texts make it `ambiguous` listing them |
| 3 | Best candidate >= 70 % (inclusive) AND its name carries the same numbers/codes as the line (number guard, below) | Linked, `matchedBy: suggested`, chip "Elegido por Copilot · N %", line COLLAPSED; the candidates stay to pick another one |
| 3b | Best candidate >= 70 % whose numbers or codes DIFFER from the line's (ETP-6364, QA CP-9/CP-10: "Archivadores A7" vs "A4", "Portaminas 0,5 mm" vs "0,7 mm", "74 x 76" vs "76 x 76") | Treated as row 4: `ambiguous`, candidates listed (the differing one included), nothing chosen, line EXPANDED |
| 4 | Best candidate 50 % to < 70 % (50.0 included) | `ambiguous` ("Elige uno"): candidates listed, nothing chosen, line EXPANDED (SPA `productView` = `pick`) with "Ninguno · crear producto nuevo" |
| 5 | Nothing >= 50 % (and no several-product history), and exactly ONE candidate within 1 edit of the description (typo, ETP-6364) | Linked, `matchedBy: suggested`, chip "Elegido por Copilot" WITHOUT a percentage, line COLLAPSED; the typo candidate is the only one listed |
| 6 | Nothing >= 50 % and no typo | "Producto nuevo" |

**Number guard (`InboxNumberGuard`, ETP-6364).** Applied only to the >= 70 % preselection (row 3); the exact name, the history (identical or proximity) and the typo rule are untouched. After normalizing both texts (case, accents), the candidate is demoted to `ambiguous` when (a) their code tokens (letters and digits mixed: `a4`, `500ml`, `j629`) differ as a multiset, a code on ONE side only included; or (b) BOTH have digit-only tokens (`0,5` is `0` and `5`) and those differ as a multiset; or (c) BOTH have single-letter tokens (sizes `m`, `l`) and those differ. A plain number or letter on one side only ("Cerveza pack 12" vs "Cerveza") does not block: the other name just does not state it. Known false positives, accepted as the conservative direction: "0,5" vs "0,50" and "500ml" vs "500 ml" fall to `ambiguous`. The same helper guards the standalone MCP 90 % auto-match (`OcrProductMatch.classify`): a near name with other numbers stays a `suggested` product the user confirms.

Decision order in the code (`InboxProductDecision`): identical history, exact name, history by proximity (only when the identical history is empty), >= 70 %, 50 to < 70 %, several-product identical history, typo, new. The full table with the MCP states is in `ETP-6364-ocr-memory.md`. The typo rule (`InboxProductTypo`, ETP-6364) runs only at row 5, over the search's unfiltered candidates: optimal-string-alignment distance exactly 1 for every length (a transposition counts 1; two edits such as "Zumo de Pera 0,5L" vs "Zumo de Piña 0,5L" are NOT a typo), on the accent- and case-normalized names, for a description of at least 5 characters (4 when the one edit is a swap of two adjacent letters: "Agau" for "Agua" qualifies, "Agus" or "Agu" does not; a transposition rarely yields another real word, 0.01-0.3 % false suggestions on a dictionary simulation against 0.4-7.9 % for 5-letter any-edit), with the same numbers, the same single-letter tokens and the same count of n-tildes; exactly one candidate may qualify. It never links on its own account: the user sees the preselected product like any other suggestion, and the rule is never run when history (identical or by proximity), an exact name, >= 70 % or 50 to < 70 % decided, nor when the identical history holds several products.

There is no link by similarity alone: the old 90 % auto-link ("Por similitud") is not produced for new data (the SPA still renders the `similarity` label for documents stored earlier). Several booked products in the vendor history with no candidate give an `ambiguous` line that lists the history products. Collapse and expand are decided by the SPA from the state (`linked` collapsed, `ambiguous` expanded); the backend sends no flag.

### 2.3 Baseline: live results before the change, 2026-12-13

This is the behavior BEFORE ETP-6361, kept as the reference the change was measured against. Steps 4, 5, 5b, 6 (vendor tiers) and product cases b, b2, c, d, e, e2 no longer hold: see 2.1 and 2.2. The product chip was then "Elegido por OCR" and is now "Elegido por Copilot".

Real PDFs sent through `POST /sws/neo/invoice-inbox/upload`, environment ETP-6361. The structured-address flag was OFF (flat address).

**Vendor**

| Case | How produced | Observed | Matches rule |
|------|--------------|----------|--------------|
| 1 | Tax id matches 1 partner | Card "Vinculado por NIF" + "Cambiar"; name ignored; Confirm enabled | Yes (2.1 step 1) |
| 2 | Tax id matches 2 partners | "Etendo AI propone 2 proveedores"; Ninguno first, then the 2 (alphabetical); nothing preselected; no "Más probable"; Confirm disabled | Yes (step 2) |
| 3 | Exact normalized name, no tax-id conflict | "Vinculado por nombre" | Yes (step 3) |
| 3b | Exact name, both tax ids present and different | NOT linked: 1 candidate, Ninguno first, not "Más probable", nothing selected, Confirm disabled | Yes (weak tier, never probable) |
| 4 | Partial name, partner without tax id | Candidate first with "Más probable" (radio NOT selected); Ninguno after; Confirm disabled until a pick | Yes (step 4) |
| 5 | Partial name, both tax ids different (weak-only) | "Proveedor nuevo" form prefilled; weak partner not offered (only via "Buscar existente"); list chip "Proveedor nuevo" | Yes (step 6); duplicate-risk finding confirmed |
| 5b | Mixed strong + weak (3 partners) | 3 proposed: Lda ("Más probable"), SL, Logistica SL; Ninguno LAST | Yes (strong before weak) |
| 6 | Tie of 2 strong, no tax ids | Ninguno first, A, B; no "Más probable"; nothing selected; text "sin NIF legible" | Yes (probable only if strictly better) |
| 7a | 5 candidates | All 5 + Ninguno; nothing collapsed; chip "5 Coincidencias" | Yes |
| 7b | 12 candidates | Exactly 10 shown, 2 unreachable from the list; chip "10+ Coincidencias" | Yes (cap 10) |
| 8 | No match, vendor named | New-vendor form (Nombre*, NIF, Dirección, Código postal, Ciudad, País default España, Correo, Teléfono, "Buscar existente"); chip "Proveedor nuevo"; Confirm disabled | Yes (flat form) |
| 9 | No vendor info | Empty "Buscar proveedor..." + "Indica el proveedor"; chip "Sin datos"; no create option | Yes (step 7) |

**Product** (one PDF, 8 lines, vendor linked by tax id, all lines start collapsed)

| Case | Input | Observed | Matches rule |
|------|-------|----------|--------------|
| a | Exact name | "Coincidencia exacta", linked, 1 candidate | Yes |
| b | "Aceite de Oliva Virgen Extra 1L" vs "...1 L" (93.75 %) | "Por similitud", linked | Yes (>= 90) |
| b2 | "Mesa de Oficina" vs "Mesa de Oficina Grande Roble" (100 %) | "Por similitud", auto-linked | Yes, and exposes the containment flaw |
| c | 73 % | Blue chip "Elegido por OCR · 73 %" (now "Elegido por Copilot"), preselected; list: 1 candidate + "Ninguno · crear producto nuevo" + "Cambiar por otro producto" | Yes |
| d | 54 % | Same as c | Yes (floor 50) |
| e | Tie of 4 products at 100 % | "Elegido por OCR · 100 %" (now "Elegido por Copilot") on the first; 3 listed (A, D, B; C dropped; order not deterministic); only the first "Más probable" | Yes (ties, 3 candidates) |
| e2 | Tie of 2 | Same as e | Yes |
| f | Nothing >= 50 % | "Producto nuevo" + "Genérico · Unidad · se creará al confirmar"; form Nombre*, Categoría*, Unidad*, Impuesto; link "Vincular a un producto existente" | Yes |

Product and vendor similarity is `pg_trgm`, not embeddings.

## 3. Decisions (all implemented unless section 4 says otherwise)

### 3.1 Vendor

The tax id stays a binary pre-rule (no bands).

| Condition | Result |
|-----------|--------|
| Unique tax id | "Vinculado por NIF" |
| Tax id in several partners | List as today, no preselection |
| Exact normalized name, no tax-id conflict | "Vinculado por nombre" (kept) |
| Tax id present on both sides and different, EXACT normalized name | Stays as TODAY (owner decision 2026-12-13, after Alex's review): `ambiguous` with ONE candidate (Ninguno first, nothing preselected, confirm blocked) |
| Tax id present on both sides and different, PARTIAL / similar name | Excluded from the candidates (similarity capped below 70 %); ends as new vendor / none (weak-only), search existing as today |
| Everything else | Bands below, on whole-name similarity |

Similarity is computed on whole, normalized names without legal suffixes (SL, SA, ...). "Contained = 100 %" never applies.

| Whole-name similarity | UI |
|-----------------------|----|
| < 70 % | Existing flow: create new vendor or choose existing |
| 70 <= s <= 80 % (80 itself is expanded) | List EXPANDED, up to 3 candidates, best PRE-SELECTED (on a tie, still pre-select one) |
| s > 80 % | Same, but list COLLAPSED (best pre-selected, the other probables collapsed) |

The collapse is decided by the SPA only; the backend encodes no collapse, it just returns the candidates with the best one flagged. Implemented as written; the one difference is that on a tie at the top the backend preselects the first by name then id (no separate "tie" handling). Below 70 % the candidates are not returned at all (no list to expand).

The "create new" option is always present, with the text "Ninguno - crear nuevo proveedor o elegir existente".

### 3.2 Product

Similarity is whole-string (`text_similarity_percent` semantics). Contained text never gives 100 %; an exact name stays 100 %.

| Condition | Result |
|-----------|--------|
| Exact normalized name | Linked, "Coincidencia exacta" (kept) |
| >= 90 % single-candidate auto-link | **REMOVED** |
| >= 70 % with the same numbers/codes | Best pre-selected ("Elegido por Copilot · N %"), line COLLAPSED |
| >= 70 % with different numbers/codes (ETP-6364 number guard) | Line EXPANDED, no pre-selection, candidates listed |
| < 70 % with candidates | Line EXPANDED, no pre-selection, "Ninguno · crear producto nuevo" plus candidates |
| < 50 % and exactly one product within 1 edit (typo, ETP-6364) | Pre-selected, collapsed, "Elegido por Copilot" without a percentage |
| < 50 %, no candidates and no typo | "Producto nuevo" (kept) |

Up to 3 candidates. Implemented as `InboxProductRanking` (section 2.2); the 70 % boundary is inclusive.

### 3.3 New-vendor address (flag `structured-address-for-sepa`, capability `structuredAddressForSepa`)

Mirrors the Contacts location editor (`LocationEditorModal.jsx`).

| Flag | Layout |
|------|--------|
| ON | New row under the street line with Número and Nombre del edificio (Región is its own field, shown in both layouts, see below). First line labelled "Calle", required (with city and country). Número and Nombre del edificio optional; the server fills "s/n" for Número when blank and a street is present |
| OFF | Flat layout stays ("Dirección") |
| Both | Región is a picker enabled only after a country is chosen, optional, shown WITH and WITHOUT the flag (like the editor) |

Decided after live QA (flag ON, NEW vendor): street + city + country are required together once ANY address field is filled; the SPA marks
the empty ones invalid, blocks "Confirmar factura" client-side and localizes the confirm refusal. The country is stored as its ISO code
(`countryName: "ES"`), see known limitations L5 and L6. Flag OFF is unchanged (postal code and city alone are allowed).

### 3.4 Payment method (ETP-6890, `PaymentMethodResolver`)

The header's payment METHOD (transfer, direct debit, card, cash...) is proposed from the document and the vendor,
with the same vocabulary of thresholds as the vendor and product fields. Full contract:
`docs/plans/ETP-6890-api-contract.md`.

Chain, first hit wins (the printed method is never replaced by a later step):

| Step | Source (`paymentMethodSource`) | Rule |
|------|--------------------------------|------|
| 1. Document, by rules | `printed` | Exact method name; a method NAMED by the text; family synonyms (transfer, direct debit, card, cash); negation clauses dropped; payment-state words ignored; IBAN removed; non-payment cards (loyalty, gift) excluded. Exactly one hit is chosen, several are candidates with nothing selected |
| 2. Document, by text similarity | `similar` | Only when the rules give 0 or several hits and the text is not empty. Whole-string trigram similarity (same definition as `pg_trgm` `similarity()`) against the client's selectable methods |
| 3. Vendor memory | `history` | The last 3 confirmed purchase invoices of the vendor all carry the SAME method. Only when the document printed no method |
| 4. Vendor card | `vendor` | `C_BPartner.PO_Paymentmethod_ID` of an existing vendor |
| 5. System default | `default` | First valid method of the purchase invoice header combo (active, can pay out, of the client and organization tree); an unusable option such as `payout-N` is skipped BEFORE taking the first |
| 6. Nothing | none | Empty and mandatory: red error, `paymentMethod` in `validation.missing`, confirmation blocked |

A method the document prints but the tenant does not have (Bizum, cheque, promissory note) is never replaced by
steps 3-5: it stays empty and the printed text is echoed (`paymentMethodRaw`, capped at 200 characters).

Similarity thresholds (the 80 % and the 15-point margin were decided for this field, stricter than the vendor link at 70 % because a method is not confirmed by a tax id; the measure is the same `pg_trgm` `similarity()` definition the importer's SimSearch uses, see the comment on `SIMILARITY_MIN_PERCENT`):

| Whole-string similarity | Result |
|-------------------------|--------|
| Best >= 80 % and >= 15 points ahead of the second | Auto-pick, source `similar`, chip "Elegido por Copilot · N %" |
| Best >= 80 % but second within 15 points (or two methods with the same name) | No pick, suggestions only |
| < 80 % | No pick |
| Method >= 40 % (or proposed by a rule) | Listed in `paymentMethodSuggestions`, best first, at most 10; percentages below 40 % are hidden |

Measured examples: "Transferencia Santanderr" 88 (picked), "Transferencia Santandr" 81 (picked), "Transferencia bancria" 79
(not picked), "Efectivoo" 73 (suggestion). The pick is skipped when the text NAMES two or more methods.

Vendor card: a NEW vendor created at confirmation gets the method on its card when the source is `printed`,
`similar` or `manual`; `default`, `history` and `vendor` are never saved. The card of an EXISTING vendor is never
touched. Replacing or clearing ANY shown method (whatever its source) marks the document adjusted; filling an empty method does not.

Constants: `SIMILARITY_MIN_PERCENT = 80`, `SIMILARITY_MARGIN_POINTS = 15`, `SUGGESTION_MIN_PERCENT = 40`,
`MAX_LISTED = 10` in `PaymentMethodResolver`.

## 4. Implementation status

**Backend (`com.etendoerp.go`) - done**

- `InboxVendorMatcher`: whole-name similarity bands, tax-id conflicts excluded, legal suffixes stripped (`VendorNameNormalizer`).
- Product candidates carry `text_similarity_percent` (`PurchaseInvoiceOcrProductSearch`); the inbox ranks them in the new `InboxProductRanking` (50 % floor, 70 % link, 3 kept, deterministic ties).
- `OcrProductMatch` keeps its catalog policy (a unique same name, else one candidate with search score >= 90 whose numbers and codes match the line's (number guard, ETP-6364), else only a suggestion) and is used by `OcrLineReview` / `OcrReviewAssembler`, which `McpOcrTools` calls, when no supplier memory applies. The inbox no longer goes through it for products. Its dormant three-argument variant (history, 85 % + 10-point gap, edit distance 1 or 2) was removed in ETP-6364; the edit-distance rule lives on, with a budget of exactly 1, in `InboxProductTypo`.
- `InvoiceInboxApply`: `VENDOR_FIELDS` now also accepts `address2`, `buildingNumber`, `buildingName` and `region` (the plan said it was exactly `name`, `taxId`, `address`, `postalCode`, `city`, `countryName`, `email`, `phone`). `InvoiceInboxConfirmSeeds` seeds from those keys.

**SPA - done**

- `InvoiceInboxReviewVendor.jsx` / `invoiceInboxReviewModel.js`: band-based expand / collapse and preselection (`vendorSimilarityPick`), new "Ninguno" text.
- `InvoiceInboxReviewLines.jsx`: lines start collapsed when `linked`, expanded when `ambiguous`.
- `InvoiceInboxReviewVendorAddress.jsx`: structured address fields behind `structuredAddressForSepa`.
- Locale keys in `en_US`, `es_ES`, `es_AR`. The chip label is "Elegido por Copilot" / "Chosen by Copilot" (the keys `invoiceInboxReviewProductMatchSuggested*` and `invoiceInboxReviewVendorLinkedBySimilarity*`); "Elegido por OCR" no longer exists. es_AR uses "Elegido por vos" for the manual choice.

**Docs and tests:** `docs/generated-custom-windows/invoice-inbox.md` carries the new behavior; matcher tests live next to the code (JUnit in `com.etendoerp.go`, Vitest in the app shell).

**What this supersedes in the ETP-6051 comment criteria**

| Statement in ETP-6051 | Change |
|-----------------------|--------|
| Vendor strong/weak tiers with a single "most probable" | Replaced by similarity bands (70 / 80 %) with pre-selection |
| Product auto-link at >= 90 % | Removed from the inbox; >= 70 % pre-selects and collapses |
| Product candidate similarity (GREATEST semantics) | Whole-string similarity |

## 5. Open points

| # | Question | Note |
|---|----------|------|
| 1 | Ties must be deterministic | Resolved: similarity descending, then name (case-insensitive), then id, in both `InboxVendorMatcher` and `InboxProductRanking` |
| 2 | ETP-6364 proposed another product rule (85 % + 10-point gap, edit distance) | Resolved by ETP-6364: the inbox and the MCP (once the vendor is chosen, on an entity with OCR memory) share `InboxProductDecision` (history, `InboxProductRanking`, then the typo fallback of `InboxProductTypo`: exactly one product within 1 edit when nothing reaches 50 %). The 85 % + gap rule and the 2-edit budget were dropped. `OcrProductMatch` remains only the catalog policy of the MCP / single-document path without memory |
| 3 | Weak-only partial with a different tax id | Unchanged: never offered, ends as "new vendor / search existing" (the duplicate-risk finding in 2.1 remains) |
| 4 | Delivery vehicle | Resolved: merged through the PRs listed in the status header |

### Known limitations / follow-up

| # | Limitation | Note |
|---|------------|------|
| L1 | The vendor similarity SQL runs `similarity()` over every active vendor of the client, per document | No index. Fine for thousands of vendors, slow for 100k+. Option: functional GIN `gin_trgm_ops` index plus the `%` operator |
| L2 | Java and SQL normalizers may diverge on C/POSIX collations | For non-ASCII letters outside the fold map |
| L3 | Ties at the top between vendors with identical normalized names pre-select one at 100 %, shown collapsed | Consider expanding the list in that case |
| L4 | New error codes `unknown_region` and `region_country_mismatch` | Localized in the SPA by `error.code` |
| L5 | The country selector (`contacts/locationAddress` `C_Country_ID`, a TableDir reference) answers `{id, label}` only: the label is translated to the session language and has no ISO code | Resolved in the SPA, no backend change: the printed or picked country goes through its ISO code with `Intl.DisplayNames` (`invoiceInboxCountry.js`) and the review stores the ISO code as `countryName`, which `InvoiceInboxConfirmSeeds.countryId` resolves exactly in any locale. The exact-label limitation (printed "Spain" vs "España" in es_ES) is gone. A country the browser cannot name keeps its label. If a selector extra field `isoCode` were added later, `matchCountryOption` already uses it |
| L5b | ISO-style labels of the DB ("Korea, Republic of", "Viet Nam") are not names `Intl.DisplayNames` produces, so those countries do not resolve through the browser | They stay label-based: the selector label is matched exactly and the label is stored as `countryName` (the server matches DB names too). Only a country the browser can name is normalized to its ISO code. `UK`/`EL` aliases are honoured |
| L5c | About 25 of 239 Etendo es_ES labels ('Estados Unidos de América', 'Holanda', CZ, RU, CN, KR, CI, HK...) have no `Intl.DisplayNames` match, so no ISO code can be derived (live QA NEW-1: the stored label did not resolve in another locale and hid the saved region) | The review stores `id:<c_country_id>` of the picked option (`countryValueToStore(label, id)`: ISO, else the `id:` marker for any option id, else label). Core ids are legacy numeric ('100' US, '105' NL, '106' ES; only a few are 32-hex), so the marker is explicit: a bare number/hex stays unresolved on purpose and OCR text is not expected to produce it. The SPA resolves the label from the id in any locale (`useCountryByName`: whole selector list once per `apiBaseUrl|locale`, cached, failures not kept). Depends on the backend resolving the `id:` form (`InvoiceInboxConfirmSeeds.countryId`, `PurchaseInvoiceOcrVendorSimilarity.countryIdByPrinted`, `InvoiceInboxApplyVendorAddress`). Documents holding a label keep resolving by it. This also supersedes the label-based note of L5b for countries picked from now on: ISO-style DB labels ('Korea, Republic of', 'Viet Nam') are stored by id too |
| L6 | Address parts (structured flag ON): street + city (+ country) are required once any address field is filled | Checked in the SPA from local state and from the server's `validation.missingDetail.vendorAddress`; the confirm refusal `vendor_address_incomplete` and the stored `confirm_failed` detail of the same name are localized with the field labels |
| L7 | The accent-folded product search (ETP-6364, opt-in, OCR product search only) bypasses the `upper(col)` trigram indexes | A large product table needs an expression index on `upper(translate(col, ...))`: follow-up ticket |
| L8 | A bare product code printed alone (for example `SK-001`) is not searched | Open point tracked in `ETP-6364-ocr-memory.md` (not verified in code by the docs pass) |
