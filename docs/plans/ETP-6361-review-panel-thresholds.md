# Plan: Invoice Inbox Review Panel — Vendor and Product Match Thresholds (ETP-6361)

**Status:** current behavior verified live on 2026-12-13; target behavior decided by the owner on 2026-12-13 after comments from reviewer Valeria. **Implementation not started.**
**Branch:** `feature/ETP-6361` (both repos)

## 1. Purpose and sources

This page records how the Invoice Inbox review side panel decides vendor and product matches today, the target behavior the owner decided, and what is still open. It supersedes the decision criteria in the ETP-6051 Jira comment (see section 4).

| Source | Used for |
|--------|----------|
| Jira ETP-6051 comment | Original decision criteria (vendor tiers, product 90 % rule) |
| Jira ETP-6361 | Inbox review improvements (this work) |
| Live QA matrix, 2026-12-13 | Verification of the current behavior (section 2) |
| `modules/com.etendoerp.go/src/com/etendoerp/go/schemaforge/ocr/InboxVendorMatcher.java` | Vendor matching order, strong/weak tiers, `probable` flag |
| `modules/com.etendoerp.go/src/com/etendoerp/go/schemaforge/ocr/InboxLineMatcher.java` | Line-level product matching |
| `modules/com.etendoerp.go/src/com/etendoerp/go/schemaforge/ocr/OcrProductMatch.java` | Exact / similarity classification (`AUTO_MATCH_MIN_SIMILARITY = 90`) |
| `modules/com.etendoerp.go/src/com/etendoerp/go/schemaforge/PurchaseInvoiceOcrLookups.java` | Product candidates via simsearch: 3 candidates, floor 50 % (`PRODUCT_CANDIDATES`, `PRODUCT_MIN_SIMILARITY`) |
| `modules/com.etendoerp.copilot.toolpack/src/com/etendoerp/copilot/toolpack/webhooks/SimSearch.java` | `similarity_percent` and `text_similarity_percent` |
| `tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewVendor.jsx` | Vendor candidate list, "Más probable" tag, Ninguno ordering |
| `tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewLines.jsx` | Product chips, candidate similarity, open/closed lines |
| `tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxReviewModel.js` | View model for vendor and lines |
| `tools/app-shell/src/windows/custom/shared/LocationEditorModal.jsx` | Reference layout for the structured address |

Note: `PurchaseInvoiceOcrLookups.java` lives in `schemaforge/`, not in `schemaforge/ocr/`.

## 2. CURRENT behavior

### 2.1 Vendor (no percentages are used)

Order of evaluation:

| Step | Condition | Result |
|------|-----------|--------|
| 1 | Tax id (cleaned, min 5 chars, tried with and without country prefix) matches one partner | Linked "by tax id" |
| 2 | Tax id matches several partners | Ambiguous list: "Ninguno" first, nothing preselected, confirm disabled |
| 3 | Single exact normalized name, no tax-id conflict | Linked "by name" |
| 4 | Partial name matches, **strong tier** (no tax-id conflict) | List; best one tagged "Más probable" only if strictly better than the 2nd; "Ninguno" last when a probable exists, first otherwise |
| 5 | Partial name matches, **weak tier** (both tax ids present and different) | Listed after the strong tier, never probable |
| 6 | Weak-only matches | Becomes "Proveedor nuevo"; the weak candidate is NOT offered |
| 7 | No match | Search only + "Indica el proveedor" |

Other facts:

- Candidate list is capped at 10. The list chip uses `invoiceInboxVendorMatchesCapped`: "{count}+ Coincidencias" (es_ES, es_AR) / "{count}+ matches" (en_US), verified in the locale files.
- New-vendor form (flat address, structured flag off in the test env): name, tax id, address, postal code, city, country, email, phone.
- **Finding:** step 6 may duplicate a partner when the OCR mistypes the tax id (the real partner is dropped as "weak").

### 2.2 Product

| Condition | Result |
|-----------|--------|
| Exact normalized name, unique | Linked, "Coincidencia exacta" |
| Single top candidate with similarity >= 90 | Linked, "Por similitud" |
| Otherwise, candidates exist (up to 3, floor 50 %) | Best one preselected, "Elegido por OCR · N %" |
| Tie at the top | First one preselected (order is non-deterministic) |
| Nothing >= 50 % | "Producto nuevo" |

All lines start collapsed.

**Known flaw.** `similarity_percent = GREATEST(similarity, word_similarity)` (`SimSearch.java`). A short description contained in a longer product name scores 100 %, e.g. "Mesa de Oficina" vs "Mesa de Oficina Grande Roble" auto-links. SimSearch also returns `text_similarity_percent` (whole-string similarity only); the inbox does not use it.

### 2.3 Live results, 2026-12-13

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
| c | 73 % | Blue chip "Elegido por OCR · 73 %", preselected; list: 1 candidate + "Ninguno · crear producto nuevo" + "Cambiar por otro producto" | Yes |
| d | 54 % | Same as c | Yes (floor 50) |
| e | Tie of 4 products at 100 % | "Elegido por OCR · 100 %" on the first; 3 listed (A, D, B; C dropped; order not deterministic); only the first "Más probable" | Yes (ties, 3 candidates) |
| e2 | Tie of 2 | Same as e | Yes |
| f | Nothing >= 50 % | "Producto nuevo" + "Genérico · Unidad · se creará al confirmar"; form Nombre*, Categoría*, Unidad*, Impuesto; link "Vincular a un producto existente" | Yes |

Product similarity is `pg_trgm`, not embeddings.

## 3. DECIDED target behavior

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

The collapse is decided by the SPA only; the backend encodes no collapse, it just returns the candidates with the best one flagged.

The "create new" option is always present, with the text "Ninguno - crear nuevo proveedor o elegir existente".

### 3.2 Product

Similarity is whole-string (`text_similarity_percent` semantics). Contained text never gives 100 %; an exact name stays 100 %.

| Condition | Result |
|-----------|--------|
| Exact normalized name | Linked, "Coincidencia exacta" (kept) |
| >= 90 % single-candidate auto-link | **REMOVED** |
| >= 70 % | Best pre-selected ("Elegido por OCR · N %"), line COLLAPSED |
| < 70 % with candidates | Line EXPANDED, no pre-selection, "Ninguno · crear producto nuevo" plus candidates |
| < 50 %, no candidates | "Producto nuevo" (kept) |

Up to 3 candidates.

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

## 4. Impact / implementation notes (not started)

**Backend**

- `InboxVendorMatcher`: replace strong/weak tiers with whole-name similarity bands; cap at 70 % when both tax ids are present and differ; strip legal suffixes before scoring.
- `PurchaseInvoiceOcrLookups.similarProducts`: read `text_similarity_percent` instead of `similarity_percent` as the candidate similarity.
- `OcrProductMatch`: drop the 90 % auto-link (`AUTO_MATCH_MIN_SIMILARITY`); keep exact match.
- `InvoiceInboxApply`: accept `buildingNumber`, `buildingName` and `region` patch keys. Verified today: the vendor patch whitelist (`VENDOR_FIELDS`) is exactly `name`, `taxId`, `address`, `postalCode`, `city`, `countryName`, `email`, `phone`.
- `InvoiceInboxConfirmSeeds`: use those keys instead of splitting the address line (today the region is never seeded).

**SPA**

- `InvoiceInboxReviewVendor.jsx`: expand/collapse and pre-selection by band; new "Ninguno" text.
- `InvoiceInboxReviewLines.jsx` / `invoiceInboxReviewModel.js`: open/closed rule (product: s >= 70 % collapsed, < 70 % expanded; vendor list: 70 <= s <= 80 expanded, s > 80 collapsed, decided in the SPA only).
- New-vendor form: structured address fields behind `structuredAddressForSepa`.
- Locale keys in `en_US`, `es_ES`, `es_AR`.

**Docs and tests to update:** `docs/generated-custom-windows/invoice-inbox.md` (window guide, same change per the freshness policy) and the matcher tests (Java and Vitest).

**What this supersedes in the ETP-6051 comment criteria**

| Statement in ETP-6051 | Change |
|-----------------------|--------|
| Vendor strong/weak tiers with a single "most probable" | Replaced by similarity bands (70 / 80 %) with pre-selection |
| Product auto-link at >= 90 % | Removed; >= 70 % pre-selects and collapses |
| Product candidate similarity (GREATEST semantics) | Whole-string similarity |

## 5. Open points

| # | Question | Note |
|---|----------|------|
| 1 | Ties must be deterministic | Proposed order: similarity desc, then name |
| 2 | ETP-6364 proposes another product rule (85 % + 10-point gap) | Separate ticket, not merged here |
| 3 | Weak-only partial with a different tax id | Stays "new vendor / search existing" (the duplicate-risk finding in 2.1 remains) |
| 4 | Delivery vehicle | PRs #212 / #266 or a follow-up: undecided |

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
