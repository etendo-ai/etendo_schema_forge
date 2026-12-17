# Pipeline Validation and Agent Guardrails (Hooks)

Reference moved out of `CLAUDE.md`. The rule that matters every turn — never `--no-verify`, fix what the hook reports — stays in `CLAUDE.md`.

## Pipeline Validation

`sf-validate-pipeline` (the `@etendo-ai/schema-forge-cli` bin, published from `schema_forge_core` — see `docs/repo-topology.md`) enforces consistency across the artifact pipeline (decisions → contract → generated → registry). Runs without DB access. Defined rules: F1–F10, full table in `docs/pipeline-validator-reference.md`. The validator's source no longer lives in this repo post-split; this repo only consumes the published bin (or the `LOCAL_CORE` dispatcher, per the two dev profiles).

**Three integration points:**
- **Manual:** `make validate-pipeline` (whole repo, published bin) or `npx sf-validate-pipeline --scope=<window>` (single window). Core developers running from local source (`LOCAL_CORE=1`, see `docs/repo-topology.md`) use `./cli/sf-local sf-validate-pipeline --scope=<window>` instead.
- **Pre-commit:** `make install` activates `.githooks/pre-commit` — runs only on staged artifact/generator/registry files
- **CI:** The `validate` job of `.github/workflows/pr-guards.yml` runs `npx sf-validate-pipeline` in shadow mode (annotates, doesn't block) until P3 backfill lands

**Bypass:** none for agents. `git commit --no-verify` (and its short form `-n`) is
**forbidden** — it does not skip the validation, it relocates it to a more expensive
place: `.githooks/pre-commit` leaves an execution proof that `.githooks/commit-msg`
stamps into the message, and an unstamped commit is rejected later by the push gate
and by the CI hooks check (`.githooks/lib/hooks-proof.sh`). If a commit hook fails,
fixing what it reports IS the task; if the hook itself is broken, say so and stop.
`git push --no-verify` is blocked outright for agents — see **Agent Guardrails**
below. A human can always run either bypass in their own terminal.

## NEO validation drift (contract vs exported MCP_CONFIG)

NEO enforces a field's declarative `validation` (ETP-4558) only from the exported
`ETGO_SF_FIELD.MCP_CONFIG` in com.etendoerp.go, not from `contract.json`. A contract constraint
that was never pushed and exported is silently unenforced (ETP-6817: discount 150 accepted on order
lines). `make check-neo-validation-drift` (`scripts/check-neo-validation-drift.js`, no DB) compares,
per window, each contract field's `validation` with the `validation` section exported for the same
column (spec by name, entity by tab, field by column via the AD cache; columns with no
`ETGO_SF_FIELD` row are skipped, as `sf-push-neo` skips them). If two SF rows share a column, every
one is compared. A validated contract field with no resolved row in an entity that has rows whose
`AD_COLUMN_ID` the AD cache does not know is reported as `AD cache missing column` (unverifiable,
not OK): refresh `cli/cache/ad-snapshot`.

- Windows in `ENFORCED_SPECS` (`sales-order`, `sales-quotation`, `purchase-order`) fail it (exit 1);
  every other window is a `WARN` line with a count (`VERBOSE=1` lists the fields). ETP-6839 grows
  the list to all windows. An enforced window also fails when its `contract.json` is missing or has
  no `backendContract.entities`, or when its spec has no exported `ETGO_SF_SPEC` row.
- Exit 2 when the `ETGO_SF_*.xml` files are not found, or when `--xml-dir` is given without a value
  (usage line).
- Runs in the **Offline Regen Check** workflow of both repos (shared section, mirrored with
  `make sync-regen-check-workflow`). Locally it finds `../modules/com.etendoerp.go` or takes
  `XML_DIR=<sourcedata>`.
- Fix a failure with `npx sf-push-neo <spec>` + `./gradlew export.database`, then commit the
  `ETGO_SF_FIELD.xml` diff in com.etendoerp.go.

## Agent Guardrails (committed Claude hooks)

`.claude/settings.json` is versioned and ships repo-wide Claude Code hooks. Every
teammate who opens this repo in Claude Code gets them automatically; the scripts
live in `.claude/hooks/`.

| Hook | Event | Effect |
|---|---|---|
| `block-push-no-verify.sh` | `PreToolUse` / `Bash` | **Denies** any `git push --no-verify` issued through the Bash tool |
| `block-coverage-threshold-overrides.sh` | `PreToolUse` / `Bash` | **Denies** commands that override `COVERAGE_MINIMUM` / `COVERAGE_TOLERANCE` inline — threshold changes belong in reviewed config |
| `check-detailview-growth.mjs` | `PreToolUse` / file edits | **Blocks** an edit that makes `DetailView.jsx` longer than its merge-base (override the base with `DETAILVIEW_BASE_REF`) |

Why: `--no-verify` skips `.githooks/pre-push`, the only local gate that catches
failing tests and Sonar regressions before CI (coverage drops are caught by the
PR's `Unit tests + Sonar + coverage` check, `docs/coverage-gate.md`). Bypassing it converts a seconds-long local failure into a
full CI cycle. When the gate blocks a push, **fixing what it reports is the task** — do
not route around it. If the gate itself is broken, say so and stop.

The hook denies a segment only when it is a real invocation: it blanks quoted
spans, drops `VAR=value` prefixes, then requires the segment to *start* with
`git` and to carry `push` as a bare word plus `--no-verify`. So `cd x && git push
--no-verify` and `HUSKY=0 git push --no-verify` are caught, while a commit message
or grep pattern that merely mentions the flag is not.

Not blocked by this hook: `git commit --no-verify` and `git push -n` (that's
`--dry-run`, not a bypass). Note the asymmetry — `git commit --no-verify` is
forbidden by policy (see **Bypass** above and `.claude/agents/workflow.md`) even
though no hook denies it, so an agent must not reach for it on the grounds that it
went through. The hook only constrains the Bash tool — a human can always run the
bypass in their own terminal.

Adding a hook: drop an executable script in `.claude/hooks/`, register it in
`.claude/settings.json`, and pipe-test it with a synthetic payload
(`echo '{"tool_name":"Bash","tool_input":{"command":"..."}}' | .claude/hooks/<script>`)
before committing. Note `.gitignore` ignores `.claude/*` — both paths are
explicitly un-ignored via negation rules, so a new subdirectory needs its own.

**Adding a new rule (F11+):** implemented in the `schema_forge_core` repo (`cli/src/validate-pipeline.js`, fixtures under `cli/test/fixtures/pipeline-validator/`, tests in `cli/test/validate-pipeline.test.js`) — publish + bump the package per `docs/repo-topology.md`. AND update the rules table in this repo's `docs/pipeline-validator-reference.md`. The reference doc is canonical — if a rule is not documented there, it doesn't exist.

**Pipeline phases that touch the validator:**
- DEV: any change to `decisions.json` or `generated/` must keep `sf-validate-pipeline` clean for that artifact
- REVIEW: Alex must run `npx sf-validate-pipeline --scope=<windows-touched-by-PR>` and confirm 0 violations


