---
name: brujula
description: >
  Personal work compass: cross the GitHub issues assigned to me with my open Jira (ETP) tasks,
  pair each issue with its sibling task (each one links the other), and list what has no
  sibling, plus status drift (a Jira task still open whose issue is closed, or an issue still
  open whose Jira tasks are all done). Read-only report; changes nothing. Use when the user asks
  what they have assigned, wants their tasks and issues reconciled, or before closing Jira
  tasks. Triggers on: "brujula", "brújula", "mis tickets", "mis tareas", "qué tengo asignado",
  "cruzar github y jira", "issues sin linkear", "tareas sin issue".
---

<!-- GENERATED MIRROR - DO NOT EDIT. Source: .claude/skills/brujula/SKILL.md - Regenerate: make sync-agents -->

# brujula

Reconciles the two places work is tracked: GitHub issues (public Roadmap, `etendo-ai/etendo-ai`
and the product repos) and Jira tasks (`ETP`). By convention an accepted issue gets one or more
Jira tasks and they link each other (see the `etendo-roadmap` skill); a Jira task needs no
issue, so internal work legitimately has no sibling.

## Run

```bash
.claude/skills/brujula/brujula.sh > /tmp/brujula.tsv   # ~1-2 min: one API call per item
```

Needs `gh` and `jira` authenticated (as the user) and `jq`. It reads only.

## What it pairs

- **Jira → GitHub:** an issue URL (`github.com/<org>/<repo>/issues/<n>`) anywhere in the task's
  raw JSON: description, comments, fields.
- **GitHub → Jira:** an `ETP-<n>` key in the issue body or its comments.
- `etendosoftware/etendo-ai#N` and `etendo-ai/etendo-ai#N` are the same issue (the repo moved).
- `linked` column: `both` (each side links the other), `jira->gh` or `gh->jira` (one-way: offer
  to add the missing back link).

## Sections of the output

| Section | Meaning | Usual action |
|---|---|---|
| `PAIRS` | my Jira task + its issue | one-way link: add the back link |
| `JIRA_ONLY` | my open task, no issue | normal for internal work; flag only public bugs/features |
| `GITHUB_ONLY` | my open issue, no task of mine | `mentions_etp_not_mine` shows keys of other people's tasks; `-` means no Jira at all (old issue, LOCK issue, Classic repo) |
| `MISMATCH` | status drift | Jira open + issue closed: close or justify the task. Issue open + all its tasks done: close the issue with a "Se cierra porque…" comment |

## Report to the user

In Spanish, as tables: pairs (with link direction), then Jira-only, then GitHub-only, then
mismatches with a proposed action each. Never close, transition or comment from this skill:
propose, and on OK delegate Jira transitions and issue creation to Clerk (`workflow`). Every
closing comment starts with "Se cierra porque".

## Limits

- Only items **assigned to me**; a sibling assigned to someone else is shown by key only.
- A link written as plain text without a URL (`etendo-ai#51` in a Jira description) is not
  seen from the Jira side; the GitHub side usually catches it.
- Jira "web links" (remote links) are not in `--raw` for every Jira config; if a pair is
  missing, check the task's Links panel.
- Issues in an **archived** repo (most of `etendosoftware/*` after the move to `etendo-ai`)
  are marked `(ARCHIVED)` and never reported as mismatches: GitHub refuses to close or
  comment them (2026-12-03). Only the repo owner can unarchive; otherwise leave them.
