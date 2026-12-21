# Secret scanning and push protection

> **Status:** enabled on 2026-12-15 (ETP-6729) in etendo-ai/etendo_schema_forge, etendo-ai/com.etendoerp.go,
> etendo-ai/etendo_core and etendo-ai/schema_forge_core

The four repositories are public, so GitHub's secret scanning is free for them. It is pattern based: it
matches the token formats that providers register with GitHub (AWS keys, GitHub tokens, Stripe keys…).
No AI is involved.

| Setting | State | What it does |
|---------|-------|--------------|
| Secret scanning | on | Scans the whole history and every new push; a match opens a private alert under Security → Secret scanning |
| Push protection | on | Rejects a push whose new commits carry a token in a known format, also when the git hooks are skipped |
| Non-provider patterns | off | Generic patterns (private keys, connection strings…); off until the first alerts are reviewed |
| Validity checks | off | Asking the provider whether a found token is still live |

The PR diff rules of PR Guards ([copilot-pr-review.md](copilot-pr-review.md)) still flag `.env` files and
credential markers in a PR diff; push protection works earlier, on the push itself.

## When a push is rejected

The rejection names the file, the line and the secret type, and gives a URL to unblock that secret.

1. **It is a real secret.** Do not unblock it. Remove it from the commits that are not pushed yet
   (`git commit --amend`, or an interactive rebase for an older local commit), move the value to the
   environment or the secret store, and **rotate it**: once a secret has been in a commit it counts as
   leaked, even if the push never landed.
2. **It is a false positive or a test value.** Open the URL from the rejection, pick the reason
   ("It's used in tests" or "It's a false positive") and push again. GitHub records who unblocked it
   and why, and the alert stays visible under Security.

Unblocking is per secret, not per push: the same value can be pushed again afterwards.

## When an alert opens

An alert for something that is already on GitHub means the secret is public. Rotate it first, then
close the alert as revoked. Removing the commit does not help: public history is already copied.
Close an alert as a false positive or as used in tests only after checking the value.

## Changing the settings

Repository Settings → Code security, or the API (`PATCH /repos/{owner}/{repo}` with
`security_and_analysis`). Keep the four repositories with the same settings, and update this page when they
change.
