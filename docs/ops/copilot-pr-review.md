# PR diff rules (formerly Copilot PR Review)

> **Status:** APPLIED in repository automation
> **Last updated:** 2026-12-02 (ETP-6572: moved into PR Guards and renamed)

## What it is

A deterministic review of the PR diff, run as the `PR diff rules` job (id `diff-rules`) of
`.github/workflows/pr-guards.yml` on every PR into `develop`. It uses no Copilot and no AI: it runs
`npx sf-pr-review`, the `pr-review` module of `@etendo-ai/schema-forge-cli` (schema_forge_core), on the
diff between the PR base and head.

It used to be its own workflow, `pr-architecture-alert.yml`, shown as "Copilot PR Review" with the
job context `architecture-check`. It was renamed because the name suggested an AI review.

## What it looks for

| Code | Severity | Finding |
| --- | --- | --- |
| `DUPLICATED_BLOCK` | blocker | the same normalized run of added lines in several places |
| `MISSING_TESTS` | blocker | new source files with no new test file |
| `LARGE_FILE` | blocker | a changed file over the repository threshold |
| `ENV_FILE_COMMITTED`, `POTENTIAL_SECRET` | blocker | a committed `.env` file or an obvious credential marker |
| `WRONG_DIRECTORY` | blocker | test files or artifact JSON outside their directory |
| `COMMONJS_USAGE` | blocker | `require` / `module.exports` in this ESM repository |
| `NEW_DEPENDENCY` | warning | a new dependency in `package.json` |

## What it does with them

- **Warnings** update one summary comment on the PR; the job passes.
- **Blockers** update the summary comment, post a `REQUEST_CHANGES` review for the head commit and
  fail the job.
- When a later push clears every blocker, the job dismisses its earlier change requests and deletes
  the summary comment.
- The comment and the reviews carry the `<!-- copilot-pr-review -->` marker, kept across the rename
  so the ones on PRs opened before it are still found.

It is not a required check, and `develop` requires no approvals, so neither the failed job nor the
change request blocks the merge by themselves.

## Relation to other checks

- Sonar's quality gate in the Mini Pipeline (required) also covers duplication and coverage of new
  code, with more precision than `DUPLICATED_BLOCK` and `MISSING_TESTS`.
- GitHub secret scanning and push protection are off in this repository, so the credential rules here
  are the only secret check on PRs.
- `.github/copilot-review-instructions.md` only applies if native Copilot review is enabled in a
  ruleset. It is not today: since the move to etendo-ai the only ruleset on `develop` blocks deletion
  and force-push.

## Changing the rules

The logic and its tests live in schema_forge_core (`cli/src/pr-review.js`, `cli/test/pr-review.test.js`).
The report title ("PR diff rules", ETP-6729) comes from that CLI and reaches this repo with the package bump.
