# Decisions and the Window Change Integrity Protocol (MANDATORY)

Reference moved out of `CLAUDE.md`. Every change to a window must complete all five steps below. `CLAUDE.md` keeps the checklist; this file holds the commands.

## Decisions

`decisions.json` is the primary config per window. Before modifying, read `docs/decisions-reference.md`.
Auto-migration: tools auto-upgrade old formats. Batch: `node cli/src/migrations/migrate-all.js`.
A "worked" window has `artifacts/{name}/decisions.json`. Legacy `schema-curated.json` must be migrated first.
`resolve-curated.js` merges raw + decisions → curated **in memory** (no intermediate files).
See `docs/decisions-versioning.md` for migration guide.

**Iterating on decisions or regenerating UI:** use `make regen ONLY=<window>` (add `PUSH_TO_NEO=1` to push to NEO). It is the canonical wrapper around extract → resolve → generate (→ push). Reach for `resolve-curated.js`, `pipeline.js`, or `push-to-neo.js` directly only when debugging a single phase or using flags `make regen` does not expose. See the Window Change Integrity Protocol below for the full command reference.

## Window Change Integrity Protocol (MANDATORY)

**EVERY change to a window** (decisions.json, generator, contract, or generated files) MUST complete ALL steps below before considering the task done. No exceptions.

### Step 1 — Edit only `decisions.json`
Never edit `contract.json` or generated files directly. `decisions.json` is the single source of truth.
If a change cannot be expressed in `decisions.json`, fix the generator (`generate-frontend.js`, `generate-contract.js`, `resolve-curated.js`) instead.

### Step 2 — Regenerate via `make regen` (CANONICAL)
```bash
make regen ONLY=<name>                      # iterate on decisions / regenerate UI
make regen ONLY=<name> PUSH_TO_NEO=1        # same + push config to NEO Headless
make regen ONLY=<name> SKIP_EXTRACT=1       # reuse existing schema-raw.json (skip DB hit)
make regen ONLY=tax,product                 # multiple windows in one run
make regen-help                             # full option list
```
This runs: `decisions.json + schema-raw.json → contract.json → generated/web/<name>/` (and optionally `push-to-neo` at the end). **`make regen` is the default command for every iterative loop on decisions or UI regeneration** — agents must reach for it first.

**Lower-level commands (use only when `make regen` does not fit):**
```bash
npx sf-resolve-curated --window <name> --write             # single phase, no extract, no push
npx sf-pipeline --menu-name "..." --skip-to resolve-curated --skip-interactive
npx sf-push-neo <spec> [--dry-run]                         # push only (after a regen without it)
npx sf-extract-db --menu-name "..."                        # re-extract raw schema only
```
Reach for these when debugging a single phase, dry-running, or using flags `make regen` does not expose (e.g. `--dry-run`, custom `--skip-to`). After any direct `sf-push-neo`, remind the user to run `./gradlew export.database` in Etendo root — `make regen PUSH_TO_NEO=1` follows the same rule. The export must carry the pushed `ETGO_SF_FIELD.MCP_CONFIG` (the `validation` NEO enforces lives there): commit the `ETGO_SF_FIELD.xml` diff in com.etendoerp.go and run `make check-neo-validation-drift` to confirm it matches `contract.json` (`pipeline-validation-and-guardrails.md`).

### Step 3 — Verify contract integrity (MANDATORY after every --write)
Run this and confirm **no field shows `false` for readOnly when it should be locked**:
```bash
python3 -c "
import json
with open('artifacts/<name>/contract.json') as f: d = json.load(f)
h = d['frontendContract']['entities']['header']
print('draftMode:', bool(h.get('draftMode',{}).get('enabled')))
print('category:', d.get('apiPrediction',{}).get('window',{}).get('category'))
for fld in h['fields']:
    if fld.get('form',True) and fld.get('visibility') not in ('discarded','system','readOnly'):
        rl = fld.get('readOnlyLogic')
        print(fld['name'], '— readOnly:', bool(rl), '| callout:', bool(fld.get('callout')), '| validationRule:', bool(fld.get('validationRule')))
"
```
All editable header fields of a document that has a completion flow MUST have `readOnly: True`.

### Step 4 — Verify generated import paths
```bash
head -15 artifacts/<name>/generated/web/<name>/HeaderPage.jsx
```
All custom component imports must use `'../../../custom/<Component>'` (relative path, 3 levels up).
Never `'@/windows/custom/<name>/<Component>'` — those resolve to app-shell, not the artifact custom dir.

### Step 5 — Verify addLineFields (if lines entity exists)
```bash
grep -A 25 "sf-generated-start addLineFields" artifacts/<name>/generated/web/<name>/HeaderPage.jsx
```
Check: `product` has `required: true, lookup: true` | quantity has `defaultValue: 1` | `hidden` array has `grossUnitPrice` and `priceList: fromParent`.

### What causes regressions
- `decisions.json` field has `"readOnlyLogic": null` → silences the raw AD value → field becomes editable on completed docs
- Running `--write` on a window whose contract had manual fixes → those fixes are lost (always fix in decisions, never in contract)
- Changing generator files → ALL windows that use that feature must be re-verified
- Changing `generate-contract.js` or `resolve-curated.js` → run `--write` for every active window


