# Task Execution, Branching, Commits and Issue Resolution

Reference moved out of `CLAUDE.md`. Read it before commits, PRs, module-repo changes, reject cycles or resolving GitHub issues.

## Orientation Before Action
Before starting ANY task, agents MUST investigate their environment:
1. **Where is the functional guide?** — If the task touches a window, start by locating its guide through `docs/generated-custom-windows/INDEX.md` and open `docs/generated-custom-windows/<window>.md`.
2. **Where am I?** — Check the current branch, working directory, and repo state (`git branch --show-current`, `pwd`)
3. **What exists?** — Read relevant existing files before modifying or creating anything. Never assume file contents or structure.
4. **What's the DB state?** — If the task involves DB access, verify connectivity works (DB credentials auto-resolve from `gradle.properties` — see `cli/src/db.js`)
5. **What's already done?** — Check `artifacts/` for existing work on the window/process. Check `docs/feedback.md` for known issues.
6. **What are the IDs?** — Never hardcode or guess window/process/menu IDs. Always query the DB or use `npx sf-menu-cache search "<name>"`.

This prevents wasted cycles from wrong assumptions (wrong IDs, stale data, broken connections).

## Task Execution
Every task passes through the active phases IN ORDER. No exceptions.


## Branching & Merging
Delegate all branch operations to Clerk. See `docs/branch-workflow.md` for full rules.


## Reject Cycle
1. Coordinator receives rejection report
2. Coordinator sends developer the report with clear instructions
3. Developer fixes in the SAME worktree and re-delivers
4. Returns to the phase that rejected (no skipping phases)
5. Max 3 cycles per phase, then escalate to user

## Documentation Freshness
Code change + doc update = one atomic unit. REVIEW must reject PRs that change behavior without updating docs. Full checklist and trigger list: `docs/self-documentation-policy.md`.
Window-specific changes MUST update the matching `docs/generated-custom-windows/<window>.md` guide in the same change.

## Module Repos and Branch Policy
The README tables "Base repos" and "Module repos" are the team's record of which repos are base (`main`/`develop`) and which are **fixed on epic**. When you add a module, or a module stops being fixed on epic (its epic work merged to `develop`/`main`), or becomes fixed on epic, update in the same change: the README tables, `scripts/modules-policy.json` (used by `make check-modules`) and the clone commands in the README. Feature/hotfix branches must be cut from the base of their group (fixed on epic: the epic; others: features from `develop`, hotfixes from `main`). Run `make check-modules` to verify.

## Commit Conventions
All commits MUST follow Etendo Git Police conventions as defined by the `/etendo-workflow-manager` skill.
**This skill MUST be installed.** If it is not available, ask the user to install it before proceeding with any commits.

- **Feature:** `Feature ETP-1234: Description` (max 80 chars first line)
- **Hotfix:** `Issue #N: Description` + second `-m "ETP-1234"`
- **Epic:** `Epic ETP-1234: Description`
- **No `Co-Authored-By`** — Git Police rejects it.
- Always validate first line length (`<= 80 chars`) before committing.
- **PR titles: Git Police CLOSES the PR** (it does not merely warn) when the title contains
  `"`, `'`, `` ` ``, `$`, `\`, `•`, `°`, `©`, `®`, `¿`, `¡` or a tab/newline. An English
  possessive is the usual casualty — `Expose the record's updated` was closed on sight
  (ETP-4912). Validate the title before `gh pr create`; full rule, the one-line check and the
  recovery procedure live in `.claude/agents/workflow.md` under `<pr_conventions>`.
- Branch naming: `feature/ETP-1234`, `hotfix/#N-ETP-1234`, `epic/ETP-1234`

## Resolving GitHub Issues
Create a Jira task inside the current epic, then delegate branch + PR creation to Clerk. PR must reference the GitHub issue (e.g., `Fixes etendo-ai/etendo-ai#141`; plain `#141` only for a same-repo issue).
Only public ideas/bugs/features get a GitHub issue (internal work stays Jira-only). Etendo-product issues (schema_forge, schema_forge_core, com.etendoerp.go) are filed in `etendo-ai/etendo-ai`, Classic ones in their own repo; every one lands on the Etendo Roadmap with Product set. An accepted issue gets one or more cross-linked Jira tasks; a Jira task needs no issue. Procedure and IDs: the `etendo-roadmap` skill.


