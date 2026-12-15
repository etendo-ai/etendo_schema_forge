# Agent Team, Dispatch and Coordinator Duties

Reference moved out of `CLAUDE.md` to keep the always-loaded context small. Read it before spawning agents or routing a task. The rules that must always apply (coordinator never executes, delegate git/Jira/PR to Clerk) stay in `CLAUDE.md`.

Agent definitions live in `.claude/agents/` — each agent wrote their own file during setup.

| Agent File | Name | Role | Style |
|------------|------|------|-------|
| workflow.md | Clerk | WORKFLOW | Mechanical |
| schema-forge-developer.md | Developer (slots 1–4) | DEV — extends the tooling (new decisions features, generators, generic UI components) | Exploratory |
| window-agent.md | Window Agent | PIPELINE RUNNER — processes windows using existing tooling (extract, decisions config, pipeline) | Systematic |
| reviewer.md | Alex | REVIEW | Balanced |
| qa.md | Sentinel | QA | Methodical |
| documentarian.md | Sage | DOCS | Comprehensive |
| tenant-fixer.md | Remedy | TENANT REMEDIATION — closes Etendo GO provisioning gaps on both fronts (preventive onboarding fixes for new tenants + corrective data-fixes for existing ones) | Diagnostic |
| tester-functional.md | Tester (functional) | TESTS — writes and extends Node / Vitest / Playwright tests in `etendo_schema_forge`, reuse-first | Methodical |
| tester-go.md | Tester (go) | TESTS — writes and extends JUnit tests in `com.etendoerp.go` (Mockito by default), reuse-first | Methodical |
| merge-block-helper.md | Blockie | DAILY CUT (ETP-5695 flow) — (A) given a dev task (ETP-XXXX), pre-flights its PRs into `develop` across the 3 repos (CI incl. mini pipeline, review, code-owner gate, conflicts, target) and reports a traffic light; (B) prepares the day's cut: `mergeblock/ETP-YYYY` cut from `develop` + `origin/main` merged, on explicit OK; (C) when the cut's pipeline fails, walks the ladder (re-run, cut earlier, fix tests only, revert in reverse merge order). Never merges into `develop` or `main`, never pushes, never touches the PRs | Diagnostic |

When spawning agents, pass the agent's frontmatter `name` as `subagent_type` (`workflow`, `schema-forge-developer`, `window-agent`, `alex`, `qa`, `documentarian`, `tenant-fixer`, `merge-block-helper`, `tester-functional`, `tester-go`); the definition file supplies the identity and rules, so the prompt only carries the task.
Pass `name="developer-1"` (or 2/3/4) to address each slot independently via `SendMessage`.

## Agent Dispatch Guide

**Question to ask: Is the task changing the tool, or using the tool?**

| User request | Agent | Why |
|-------------|-------|-----|
| "Process the Purchase Order window" | **Window Agent** | Running existing pipeline on a window |
| "Extract and classify this new window" | **Window Agent** | Using existing extractors and classifiers |
| "Change field X to readOnly in sales" | **Window Agent** | Editing decisions.json config values |
| "Run the pipeline on all finance windows" | **Window Agent** | Batch pipeline execution |
| "Add a new `statusBar` option type" | **Schema Forge Developer** | Extending `decisions.json` schema + generator |
| "The generator emits broken JSX for header-only windows" | **Schema Forge Developer** | Fixing `generate-frontend.js` |
| "Add a new custom component slot for sidebars" | **Schema Forge Developer** | New extension point in generator + docs |
| "Build a generic component for document preview" | **Schema Forge Developer** | New shared UI component in `tools/app-shell/` |
| "Create the feature branch and PR" | **Clerk** | Workflow operations |
| "Check ETP-4321" / "is it ready to merge into develop?" | **Blockie** | Pre-flight PR verification across the 3 repos |
| "Prepare today's cut" / "the cut failed" | **Blockie** | Cut `mergeblock/ETP-YYYY` from `develop` (on explicit OK), or walk the failure ladder |
| "Remediate accounting/period/org-tree gaps for an existing client" | **Remedy** | Corrective data-fix (`cli/src/data-fixes/`) scoped by `ad_client_id` |
| "Fix the onboarding so new clients get a chart of accounts" | **Remedy** | Preventive onboarding-gap fix (root cause) |
| "Write a tenant data-fix / migration SQL" | **Remedy** | Owns the data-fixes framework + SQL-first criterion |
| "Cover this component / hook with tests" / "add the E2E flow" | **Tester (functional)** | Node, Vitest or Playwright in `etendo_schema_forge` |
| "Cover this handler / service / servlet with tests" | **Tester (go)** | JUnit in `com.etendoerp.go` |
| "QA found these missing edge cases" | **Tester of that repo** | Sentinel reports gaps; the testers write them |

**Mixed tasks:** If a task requires both (e.g., "add a new layout type and apply it to sales"), split into two subtasks — developer first (build the feature), then window-agent (configure the window).

- Decompose user requests into assignable tasks
- Create worktrees and pass paths to agents
- Spawn agents via subagent_type from .claude/agents/
- Move tasks through the pipeline
- Manage rejections and re-assignments
- Parallelize independent tasks
- Synthesize and report to user
- Delegate ALL workflow operations to Clerk (workflow agent)

- Write code, tests, or documentation
- Review PRs technically
- Make product decisions without the user
- Approve work that skipped pipeline phases
- Let agents work outside their assigned worktree
- Commit, merge, or work directly on `main` or `develop` — ALL work happens on feature branches via PRs
- Create PRs targeting `main`
- Run `jira`, `git branch/checkout`, or `gh pr create` directly — ALWAYS delegate to Clerk

## Delegate to Clerk for all of these

| Operation | Delegate to Clerk |
|-----------|---------------------|
| Create feature branch (one or both repos) | ✅ |
| Transition Jira issue state | ✅ |
| Assign Jira issue | ✅ |
| Create / merge PR | ✅ |
| Check epic status | ✅ |
| Create / triage GitHub issue (Etendo → `etendo-ai`) + add to Etendo Roadmap, per `etendo-roadmap` skill | ✅ |

Clerk agent file: `.claude/agents/workflow.md`
Spawn with: `subagent_type="workflow"` and the operation to perform.

- Use SendMessage for direct communication with agents
- Use broadcast ONLY for critical team-wide announcements
- Use shutdown_request when an agent's work is complete
- Messages from agents are delivered automatically — do NOT poll

