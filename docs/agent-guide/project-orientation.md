# Project Orientation and Domain Concepts

Reference moved out of `CLAUDE.md`. Read it when you need the system architecture, data flow, runtime module, spec naming, or the local environment / build / deploy details.

## Project Overview

**Schema Forge** is the design and tooling layer for building a simplified Etendo interface. It contains documentation, CLI tools, decision UIs, and per-window artifacts. Schema Forge analyzes Etendo metadata, helps humans make design decisions, and configures the runtime module via webhooks (no backend code generation — NEO Headless serves APIs dynamically from configuration).

**com.etendoerp.go** (Etendo Go) is the runtime implementation — a metadata-driven REST API layer (`NEO Headless`) that runs inside Etendo. It exposes AD Windows and Processes as JSON APIs based on configuration stored in 3 database tables (`ETGO_SF_SPEC`, `ETGO_SF_ENTITY`, `ETGO_SF_FIELD`).

```
Schema Forge (this repo)  ──writes via webhooks──▶  com.etendoerp.go (/modules/)
   (design + tooling)                                 (runtime API engine)
```

**etendo-go-architecture** is a separate optional repo (architecture decisions + sf-radar). Do NOT attempt to access it automatically — suggest cloning if needed.

**Key principle:** Schema Forge decides WHAT to expose. Etendo Go decides HOW to serve it at runtime.

**Repo topology & dev profiles:** This functional repo consumes the tooling (generators, pipeline, app-shell-core, CLI) as **published** packages from `schema_forge_core`. The default (servers, CI, functional-only devs) is always the published packages. Developers who also work on the core can run **everything from the local core source** — React via `make dev-local-core`, CLI via `make <target> LOCAL_CORE=1` — strictly opt-in and gated by `LOCAL_CORE` so it never breaks environments without the core cloned. Full reference (two dev profiles, GitHub Packages auth, prerequisites): **`docs/repo-topology.md`**.

See `docs/architecture-overview.md` for the full system architecture (two-loop system, stack, components, DB tables, URL patterns, data flow diagrams).

## Data Flow (summary)

```
Menu Cache → extract-from-db.js → artifacts/{name}/ (schema-raw + rules-raw)
→ decisions.json (AI/human) → resolve-curated.js (in memory, NO files)
→ push-to-neo.js → ETGO_SF_* tables → NEO Headless → React SPA
```

Full diagram: see `docs/architecture-overview.md`.

## Runtime Module

com.etendoerp.go at `{etendo_root}/modules/com.etendoerp.go/` (sibling of schema_forge). See `docs/architecture-overview.md` for components, DB tables, URL patterns. Full API reference: `{etendo_root}/modules/com.etendoerp.go/docs/neo-headless.md`. Both repos share branches — see `docs/branch-workflow.md` for the parallel workflow.

## Menu Discovery

Use `npx sf-menu-cache search "<name>"` to find windows/processes/reports. Never guess IDs — always query.

## Core Domain Concepts

- **Schema curado**: JSON with fields classified by visibility (editable/readOnly/system/discarded) and derivation rules
- **Rules curadas**: Business rule catalog with human decisions (Keep/Replace/Simplify/Omit)
- **Visibility model**: editable (user input), readOnly (display), system (auto-derived, hidden), discarded (ignored)
- **System field derivations**: fromConfig, fromParent, fromField, lookup, computed, sequence
- **OBDal transactions**: single DB transaction, all-or-nothing rollback. No Sagas.

### Spec Naming Convention

All spec names are **kebab-case** via `toSpecName()` in `push-to-neo.js` in `schema_forge_core` (published as `sf-push-neo`; single source of truth).
Artifact directory name = spec name. **NEVER** guess — use `toSpecName()` or read from artifact dir.
When referring to a window in code or config, use kebab-case (`purchase-order`), not PascalCase or display name.

**A window's vector-search target is its spec name.** `decisions.json → window.vectorSearch.target` must equal the spec (and so the artifact directory), and must equal `ETARC_VECTOR_SEARCH_TARGET.SEARCH_KEY` in `com.etendoerp.go`. A vector match carries no pointer to where its record lives, so the target key is the only clue the caller has — when it is the spec name, a match is read with `etendo_get(spec:<target>, id:<match.id>)` and nothing has to be guessed. The key is declared in those two places independently and validated in neither, so changing one side alone makes the SPA search a key the server does not know; the SPA shows that as *no results*, never as an error. Change both, and re-run `make regen ONLY=<window> PUSH_TO_NEO=1` plus `export.database`.


## Documentation

All docs in `docs/` — see `docs/index.md` for index. Key: PRD.md, TDD.md, architecture-overview.md.
Plans lifecycle: active in `docs/plans/`, completed → `docs/plans/completed/YYYY-MM-DD/`, discarded → `docs/plans/discarded/`.
Etendo AD findings go in `docs/etendo-ad/`, NOT in per-window artifacts.

## Etendo Local Environment

**Do NOT hardcode DB credentials here.** Read them from the Etendo project's `gradle.properties`:
- Path: `{etendo_root}/gradle.properties`
- Keys: `bbdd.host`, `bbdd.port`, `bbdd.user`, `bbdd.password`, `bbdd.sid`
- Etendo root: parent directory of this repo (e.g., `../` relative to schema_forge)

## Frontend Build & Deploy

`make deploy` is deprecated. The UI is now compiled during commits and deployed in a separate container, so the target only prints a warning unless you pass `LEGACY_DEPLOY=1`.
`make dev` is still used for hot reload at localhost:3100.
Full pipeline sequence: Extract → Classify → Contract → Push to NEO → export.database → Generate Frontend → deploy via the dedicated UI container
Legacy override: `make deploy LEGACY_DEPLOY=1 MODULE_WEB={path}`. No Tomcat restart needed in legacy mode.

## NEO Headless

After running `sf-push-neo` (or `make regen PUSH_TO_NEO=1`), always remind to run `./gradlew export.database` in Etendo root. Without this, NEO config only lives in DB and won't survive rebuild.
The export carries each field's `MCP_CONFIG` (including the `validation` NEO enforces on writes), so commit the `ETGO_SF_FIELD.xml` diff in com.etendoerp.go; `make check-neo-validation-drift` verifies the exported validation matches `contract.json` (see `pipeline-validation-and-guardrails.md`).


## Etendo AD Database Conventions

- **All `_ID` columns are `VARCHAR` (strings)**. Legacy IDs look numeric (`'19'`, `'130'`), newer ones are UUIDs (`'95E2A8B50A254B2AAE6774B8C2F28120'`).
- Default approach: always treat `_ID` columns as strings first. Quote values in SQL: `IN ('18', '19', '30')` not `IN (18, 19, 30)`.
- This applies to `AD_Reference_ID`, `AD_Reference_Value_ID`, `AD_Table_ID`, `AD_Column_ID`, and all other `_ID` columns.


## Knowledge Persistence

Project knowledge → this CLAUDE.md or `docs/`. Bugs/issues → `feedback.md`. Per-window → `artifacts/`.
Auto-memory (NOT committed) only for: GitHub usernames, local paths, personal prefs.


