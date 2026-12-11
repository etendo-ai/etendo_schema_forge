---
name: etendo-roadmap
description: >
  File, triage and audit public GitHub issues on the Etendo AI Roadmap (etendo-ai org project
  #1): pick the target repo (Etendo product issues go to etendo-ai/etendo-ai, Classic ones
  to their own repo), search for duplicates, create the issue, add it to the project and set
  Teams / Status, cross-link Jira, turn a Datadog finding (or the Jira task it backs)
  into a Roadmap issue, mark the Datadog case it came from, or produce the read-only Roadmap hygiene report. Use before running `gh
  issue create` for an idea, bug or feature, and whenever a Roadmap item needs a field read or
  written. Triggers on: "roadmap", "Etendo Roadmap", "crear issue", "issue de GitHub", "GitHub
  issue", "etendo-ai", "Teams field", "triage", "higiene del roadmap", "roadmap hygiene",
  "datadog", "lo vi en datadog", "alerta", "monitor", "error en producción", "datadog case",
  "work item", "errores conocidos", "PLATFORM-".
---

# Etendo Roadmap

The single source for maintaining the Etendo Roadmap: where an issue is filed, how it reaches the
project, and every project/field/option ID. Other skills and agents point here rather than copying
any of it.

## 1. Decide whether it gets a GitHub issue

A GitHub issue is for **public** things only: an idea, bug or feature a user or customer could see
on the public roadmap. Internal work (refactors, tooling, agent config, CI, internal tech debt)
lives in Jira alone. Unsure whether something is public → ask the coordinator or the user.

**GitHub ↔ Jira is asymmetric:**

- **GitHub → Jira, required on acceptance.** Once an issue is accepted as a feature or bug, it gets
  one or more Jira tasks implementing it, created inside the current epic. Cross-link both ways
  (recipe below). The implementing PR references the issue by its full
  form when the issue lives in another repo (`Fixes etendo-ai/etendo-ai#N`), or `Fixes #N`
  when it is in the same repo as the PR. Our PRs target `develop`, not the default branch, so a
  cross-repo `Fixes etendo-ai/etendo-ai#N` does **not** auto-close the issue: once the fix is
  merged, the issue is closed (or its Status set to `Done`) by hand, and only with the user's
  authorization.
- **An idea may stay on GitHub** with no Jira task until it is accepted.
- **Jira → GitHub is optional.** A Jira task needs no GitHub issue.

### Cross-link recipe

**GitHub side** — comment the key AND the full Jira URL; a bare key is not clickable on a public
repo:

```bash
gh issue comment <issue-url> --body "Tracked in ETP-1234 (https://etendoproject.atlassian.net/browse/ETP-1234)"
```

**Jira side** — append the issue URL to the task description through Jira REST v2: GET → append →
PUT → read back. Use REST, not `jira issue edit`: its markdown conversion mangles the existing
`{{…}}` and `h1.` wiki markup. Auth is the `login` from `~/.config/.jira/.config.yml` plus
`$JIRA_API_TOKEN`:

```bash
KEY=ETP-1234; ISSUE_URL=https://github.com/etendo-ai/etendo-ai/issues/N
AUTH="$(awk '/^login:/{print $2}' ~/.config/.jira/.config.yml):$JIRA_API_TOKEN"
API=https://etendoproject.atlassian.net/rest/api/2/issue/$KEY
D=$(mktemp -d)
curl -s -u "$AUTH" "$API?fields=description" | jq -j '.fields.description // ""' > "$D/old"
{ cat "$D/old"; printf '\n\nGitHub issue: %s' "$ISSUE_URL"; } > "$D/new"
jq -n --rawfile d "$D/new" '{fields:{description:$d}}' \
  | curl -s -u "$AUTH" -X PUT -H 'Content-Type: application/json' --data @- "$API"
curl -s -u "$AUTH" "$API?fields=description" | jq -j '.fields.description // ""' > "$D/after"
head -c "$(wc -c < "$D/old")" "$D/after" 2>/dev/null | cmp -s - "$D/old" && grep -qF "$ISSUE_URL" "$D/after" && echo LINK-OK
```

Then add a Jira **remote link** to the issue as well, so it shows under the task's links and not only
in its text. Check first, so a re-run does not duplicate it:

```bash
curl -s -u "$AUTH" "$API/remotelink" | jq -e --arg u "$ISSUE_URL" 'any(.[]; .object.url == $u)' >/dev/null \
  || jq -n --arg u "$ISSUE_URL" --arg t "GitHub ${ISSUE_URL#https://github.com/}" \
       '{object:{url:$u,title:$t}}' \
     | curl -s -u "$AUTH" -X POST -H 'Content-Type: application/json' --data @- "$API/remotelink"
```

Done when the comment exists, the remote link is listed and the read-back prints `LINK-OK`: the old description is an exact
prefix of the new one, so the append replaced nothing. A missing `LINK-OK` means "inspect the
description by hand", not "the append failed": Jira may normalize CRLF or trailing whitespace on
save. Never re-append blindly, since that duplicates the line.

### Pre-tickets from the ticket router bot

The **ticket router bot** turns an agent's `etendo_feedback` report (an `ETGO_MCP_USAGE` row) into a
GitHub issue in `etendo-ai` of type `Pre-ticket`, plus a Jira task of type `Tarea`, and assigns a
cell. Recognize the issue by the line `MCP usage: <row id>`. Its body is obfuscated: every value the
agent wrote reads `[omitido: contenía datos]`. Diagnosing it is `mcp-ticket-resolver`'s job (and the
`mcp-audit` skill's); this section covers what happens to the two tickets afterwards, once the user
has seen the diagnosis.

- **The Jira task already exists.** Its key is in the row's `triage_task` column. Never create a
  second one.
- **At least one finding is a real bug** →
  - GitHub issue type `Pre-ticket` → `Bug 🐛`, through GraphQL (`gh issue edit` cannot set it):
    ```bash
    gh api graphql -f query='mutation($i:ID!,$t:ID!){updateIssueIssueType(input:{issueId:$i,issueTypeId:$t}){issue{issueType{name}}}}' \
      -f i="$(gh issue view <issue-url> --json id -q .id)" -f t=IT_kwDOBlBfO84BBJNZ
    ```
    (`etendo-ai` issue types on 2026-10-30: `Bug 🐛` `IT_kwDOBlBfO84BBJNZ`, `Feature 🔌`
    `IT_kwDOBlBfO84BBJNb`, `Idea 💡` `IT_kwDOBlBfO84B3plA`, `Pre-ticket` `IT_kwDOBlBfO842374s`;
    re-read with `gh api graphql -f query='{repository(owner:"etendo-ai",name:"etendo-ai"){issueTypes(first:20){nodes{id name}}}}'`.)
  - Add the `bug` label (§2).
  - Jira type `Tarea` → `Error` (Bug), through REST v2: the edit screen does not offer `Error`, the
    REST update is accepted. `jq -n '{fields:{issuetype:{name:"Error"}}}' | curl -s -u "$AUTH" -X PUT -H 'Content-Type: application/json' --data @- "$API"`, then read `fields.issuetype.name` back.
  - Add the issue to the Roadmap with Teams and Status (§4); Teams follows the `Celula*`
    label the bot set.
- **Only improvements** → issue type `Feature 🔌` and label `Mejora`; Jira type `Historia`. Not Bug.
- **Nothing real** (every finding ruled out or already fixed) → close the issue with a comment that
  says why, and only with the user's authorization.
- **Two versions of the same diagnosis.** The Jira comment is private and complete: client name,
  session keys, row ids, document numbers. The GitHub comment is public: none of those, nor user ids.
  Both carry the same table, one row per finding: finding | status | action, where status is one of
  confirmed, reproduced, already fixed in develop, improvement, ruled out.
- **Cross-link both ways** with the recipe above; the GitHub comment ends with `Jira: <browse URL>`.
- **Leave the bot's choices alone:** assignee, `Celula*` label, the `triage_*` columns of the row
  and its reviewed flag.

### Pre-tickets for a flag missing in Datadog

Monitor `131590919` ("etendo-go · Feature flags: la app usa un flag que no existe en Datadog") opens
a pre-ticket when the code evaluates a key Datadog does not have. It is not a bug: the code falls
back to its default, so nobody is affected and nobody can test the feature. The fix is to create the
flag (`feature-debt` Step 5b): the flag's owner in `flags-registry.json` takes the issue, runs
`make flags ARGS="create <key> --yes"` after the user's OK, and closes the issue with a comment
(no code change, no Bug type). Precedents: #238, #329.

## 2. Route it to a repo

The target repo is a rule, not a choice:

| The issue is about | File it in | Roadmap |
|---|---|---|
| The Etendo product — the SPA / Etendo GO stack: `etendo_schema_forge`, `etendo_schema_forge_core` (`schema_forge_core`), `com.etendoerp.go` | **`etendo-ai/etendo-ai`** — never the code repo | Etendo AI Roadmap (§4) |
| Classic — `etendo_core` and every other module or bundle | that module's / bundle's own repo, as before (bug format per `/etendo-workflow-manager`: `[ETP-XXXX] <summary>`, label `bug`) | not on the Etendo AI Roadmap |
| Both, or a repo you cannot place | ask before creating; pick neither on your own | — |

Product issues are filed centrally in `etendo-ai` so they all land on the Roadmap; the code repo is
named inside the body (an `Affected components` / `Repo:` line), not by where the issue lives.

`etendo-ai` labels: `bug` for a bug, **`Mejora`** for a feature or improvement, `idea` for an
idea, plus a `Celula*` team label when the user names a team. The repo also carries GitHub's
default `enhancement`; leave it unused, since the team tags improvements as `Mejora` (14 issues
vs 0 on 2026-10-09). Read the current set with `gh label list -R etendo-ai/etendo-ai`.

## 3. Search for duplicates

Before creating, search both the target repo and the whole org — older Etendo issues still live in
the code repos — with 2–3 keyword variants, each run through both commands:

1. the **distinctive identifier**: a method name, error string or log fragment
   (`server/discover`);
2. the **noun phrase** of the title (`stateless mode`);
3. the **protocol or feature term** (`MCP`).

```bash
gh issue list -R etendo-ai/etendo-ai --state all --search "<keywords>" --limit 20
gh search issues --owner etendo-ai "<keywords>" --limit 20      # open and closed
```

Pair a generic term with a distinctive one: on its own, "MCP spec" pulls in every NEO "spec"
issue. The same search answers the reverse question "I see this log line — is it tracked?": run
the log text against `etendo-ai` and Jira (`jira issue list -q 'text ~ "<fragment>"'`).

A match → report it with its URL and stop; add it to the Roadmap (§4) if it is missing there,
instead of filing a twin. Done when every variant has run through both commands and every hit is
either linked or ruled out with a one-line reason (`#41 — NEO spec loader, unrelated`).

## 4. Create → add to project → set fields

**Pre-flight first.** Run `gh auth status` and confirm its token scopes list `project`. Missing →
stop BEFORE `gh issue create` and hand the user the fix in §7. Creating the issue and then failing
on `item-add` leaves a half-done state.

Title, body and labels come from the coordinator or the user; never invent them. Every Etendo idea,
bug or feature issue **must** end up on the Roadmap. Set Teams and Status (`Todo` by default) when
known; set Quarter / Start date / Beta date / Target date / Score only when the user gives them.
The project has no Product field: everything on it is the Etendo product.

```bash
gh issue create -R etendo-ai/etendo-ai --title "<title>" --body-file <file> --label <bug|Mejora|idea>
gh project item-add 1 --owner etendo-ai --url <issue-url> --format json      # → .id = ITEM_ID

# Teams (multi-select: GraphQL only — see the gotcha below). The list REPLACES the current set.
gh api graphql -f query='mutation($item:ID!){updateProjectV2ItemFieldValue(input:{
  projectId:"PVT_kwDOFQIYo84BrdR4", itemId:$item, fieldId:"PVTMSF_lADOFQIYo84BrdR4zhpv-mU",
  value:{multiSelectOptionIds:["<team-option>"]}}){projectV2Item{id}}}' -f item=<ITEM_ID>

gh project item-edit --project-id PVT_kwDOFQIYo84BrdR4 --id <ITEM_ID> \
  --field-id PVTSSF_lADOFQIYo84BrdR4zhpv7wY --single-select-option-id f75ad846        # Status=Todo
gh project item-edit --project-id PVT_kwDOFQIYo84BrdR4 --id <ITEM_ID> \
  --field-id PVTIF_lADOFQIYo84BrdR4zhpv7xQ --iteration-id <quarter-id>              # Quarter
# Dates: --date YYYY-MM-DD; Score: --number N
```

**Read back** everything that was written:

```bash
gh issue view <issue-url> --json title,labels,projectItems
gh api graphql -f query='query($item:ID!){node(id:$item){... on ProjectV2Item{
  t:fieldValueByName(name:"Teams"){... on ProjectV2ItemFieldMultiSelectValue{options{id name}}}
  s:fieldValueByName(name:"Status"){... on ProjectV2ItemFieldSingleSelectValue{optionId name}}}}}' \
  -f item=<ITEM_ID>
```

`projectItems` shows only the project title and Status, never Teams: it confirms the
add, and the GraphQL read is still what proves the fields.

Done when title, labels, Teams and Status read back as intended, and the report lists the
issue URL, the item ID and every field set. A call that failed is reported as pending, never as
done.

**A scope error mid-way** (the issue exists, a `gh project` call failed): keep going with the steps
that need no project scope — the cross-link comment and the Jira link (§1) — and report each
project step (item-add, Teams, Status) as pending with the §7 fix. Re-run only those steps
once the scope is granted, against the issue that already exists; the issue is created once.

## 5. From a Datadog finding (Etendo GO, optional)

A documented path, not a mandatory one: something surfaces in Datadog (an error, a log pattern, a
monitor alert, a case, an incident, an APM trace, a RUM error) and ends up tracked. A finding is
not always a bug: one that reveals a missing feature (MCP `server/discover` unsupported →
ETP-5640) is labelled `Mejora`; a defect is labelled `bug`. Either way the body carries the `## Datadog evidence` section.

### Tooling: `pup` first, the MCP as fallback

Every Datadog read or write goes through the Datadog **`pup`** CLI when it is installed and
authenticated; the Datadog MCP is the fallback for reads only. Check before the first call:

```bash
command -v pup && pup auth status        # status lists the scopes; writing a case needs cases_write
```

- **pup missing** → tell the user to install it (`brew install datadog-labs/pack/pup`) and run
  `! pup auth login --site datadoghq.eu` (interactive, so the user runs it).
- **The org is EU.** pup defaults to `datadoghq.com`, so prefix every call with
  `DD_SITE=datadoghq.eu`; `--site` is accepted only by `pup auth login`.
- Pass `--no-agent` for stable raw JSON, `--jq '<filter>'` to filter it, and `--yes` on writes.
- **MCP fallback** (pup unavailable): the `mcp__plugin_datadog_mcp__*` tools
  (`search_datadog_logs`, `get_datadog_trace`, `search_datadog_spans`, `search_datadog_monitors`,
  `get_datadog_incident`, `search_datadog_rum_events`, `get_datadog_case`, `search_datadog_cases`)
  and the `datadog:*` skills; follow the MCP's own instructions for loading its skill guides first.
  The MCP and its `execute_code` SDK are **read-only** for cases, so a case is marked with pup
  only: without pup, report the marking (below) as pending.

### Gather the evidence (every entry point)

Read service and env names from the finding itself; never assume them.

Done when you hold: a link to the trace, log query, monitor or case; the service and env; first
and last time seen; and the frequency (count over a stated window). Strip customer data (emails,
tax IDs, tokens) from every pasted log line.

### Entry points

Pick the one that matches what already exists:

- **(a) Datadog → issue → Jira.** Nothing is tracked yet. Run the duplicate search (§3) with the
  error signature, file the issue in `etendo-ai/etendo-ai` with the evidence under
  `## Datadog evidence` and add it to the Roadmap with Status `Todo` and the
  Teams when known (§4). Then create the Jira task inside the current epic and cross-link both ways
  (§1).
- **(b) Jira first.** The Jira task already exists. Find its Datadog evidence — the task
  description or its analysis doc usually names the log line — gather it as above, then file the
  issue (§3, §4) and cross-link it to that task (§1). The existing task is the Jira side; create no
  second one.
- **(c) Datadog → Jira only.** Ask the user whether to publish a public issue; the user decides,
  every time. On a no, create only the Jira task inside the current epic, with the
  `## Datadog evidence` section in its description.
- **(d) From a Datadog case.** A case (work item) already exists, typically auto-created by the
  "errores conocidos" monitor (below). Read it:

  ```bash
  DD_SITE=datadoghq.eu pup --no-agent cases get PLATFORM-1      # the key or the UUID
  ```

  Take the evidence from its description and its logs link, completed as in "Gather the
  evidence". Then decide as in (a)–(c): search Jira and GitHub for the error key (§3); link the
  existing Jira task or create one inside the current epic; and **ask the user, every time,
  whether to publish a GitHub issue**.

Done when every artifact the entry point calls for exists, the cross-links read back (§1), and the
case is marked (next section) or reported as pending.

Roles: Clerk creates the issue and the Jira task and marks the case; the coordinator or the user
supplies the Datadog evidence (or asks for it to be gathered as above).

### Marking the case in Datadog

Datadog **Cases** are the in-Datadog marker and work queue. Monitor `125091579` ("errores
conocidos") auto-creates them in project **PLATFORM**, one per value of the log attribute
`@etendo.error_known` (e.g. `PLATFORM-1`, service `etendo-core`, key
`mcp-metodo-no-encontrado`), with a weekly reminder. Mark a case **as soon as** a Jira task is
created or linked for it:

1. Pick the mechanism. The native Jira link works only when the Datadog Jira integration has an
   account:

   ```bash
   DD_SITE=datadoghq.eu pup --no-agent integrations jira accounts list    # [] → comment instead
   ```

   - **Non-empty** → native link:

     ```bash
     echo '{"data":{"attributes":{"jira_issue_url":"https://etendoproject.atlassian.net/browse/ETP-XXXX"},"type":"issues"}}' > body.json
     DD_SITE=datadoghq.eu pup --no-agent --yes cases jira link <CASE_KEY> --file body.json
     ```

   - **Empty** (the state on 2026-10-09; the link then fails with 400) → comment:

     ```bash
     DD_SITE=datadoghq.eu pup --no-agent --yes cases comments create <CASE_KEY> \
       --body "Tracked in ETP-XXXX (https://etendoproject.atlassian.net/browse/ETP-XXXX)"
     ```

   When a GitHub issue exists too, put its URL in the same comment.
2. Read back: `DD_SITE=datadoghq.eu pup --no-agent cases get <CASE_KEY>` — `comment_count` went up
   (or the Jira link shows).

Entry points (a)–(c) mark a case too: when one exists for the same `@etendo.error_known` key
(`search_datadog_cases`, or the case list in project PLATFORM), mark it the same way.

**Error Tracking** stays SPA-only: it takes only `error`-status events, so WARN lines never become
Issues, and backend `etendo-core` logs do not reach it at all today (only `etendo-go-web`, the SPA,
does), likely because Java stack traces are ingested as separate lines. For an SPA error,
optionally triage its Error Tracking Issue; nothing is written there.

## 6. Project and field IDs

Etendo AI Roadmap = `etendo-ai` org project **#1**,
https://github.com/orgs/etendo-ai/projects/1, node ID `PVT_kwDOFQIYo84BrdR4`. It replaced the
`etendosoftware` org project #12 when the repos moved to the `etendo-ai` org; do not add items there.

| Field | Type | Field ID | Options (option ID) |
|---|---|---|---|
| Status | SINGLE_SELECT | `PVTSSF_lADOFQIYo84BrdR4zhpv7wY` | Todo `f75ad846`, In progress `47fc9ee4`, Beta `b073267b`, Done `98236657`, Dropped / Archived `e9b20cd1` |
| Teams | MULTI_SELECT | `PVTMSF_lADOFQIYo84BrdR4zhpv-mU` | Funcional `4ecf4a30`, Plataforma `41047d5b`, Compras `04e43126`, Ventas `2ac309c7`, Almacenes `ce7602c8`, Finanzas `8ac27573`, Contabilidad `9e46413d`, Localización Española `409c109c` |
| Quarter | ITERATION | `PVTIF_lADOFQIYo84BrdR4zhpv7xQ` | Q4 2026 `82e2a43e`, Q1 2027 `18fcf7e4` |
| Start date | DATE | `PVTF_lADOFQIYo84BrdR4zhpv7xU` | `YYYY-MM-DD` |
| Beta date | DATE | `PVTF_lADOFQIYo84BrdR4zhpwMSM` | `YYYY-MM-DD` |
| Target date | DATE | `PVTF_lADOFQIYo84BrdR4zhpv7xY` | `YYYY-MM-DD` |
| Score | NUMBER | `PVTF_lADOFQIYo84BrdR4zhpv7xc` | number |

IDs verified 2026-12-02. Quarters roll: a past quarter leaves the active list. For the current set,
or after any "unknown ID" error, re-read rather than guess:

```bash
gh project field-list 1 --owner etendo-ai --format json
gh api graphql -f query='{node(id:"PVT_kwDOFQIYo84BrdR4"){... on ProjectV2{fields(first:40){nodes{
  ... on ProjectV2SingleSelectField{id name options{id name}}
  ... on ProjectV2MultiSelectField{id name multiSelectOptions{id name}}
  ... on ProjectV2IterationField{id name configuration{iterations{id title}}}}}}}}'
```

### Teams gotcha

`gh project field-list` omits Teams, `gh project item-list` omits it from its JSON entirely, and
`gh project item-edit` has no flag for multi-select values. Teams is read and written through
GraphQL only. The write takes `multiSelectOptionIds: [String!]` — the **full** set, it replaces, so
writing one team on an item tagged with two drops the other. Read an item's value back with the
combined query in §4.

## 7. Auth

`gh` needs scope `read:project` to read the project and `project` to write it; §4's pre-flight
checks it before anything is created. On a `missing required scopes` error, stop and tell the user to run
`! gh auth refresh -h github.com -s project` — it is interactive, so the user runs it. The same
missing scope also breaks `gh pr edit`; the REST API (`gh api -X PATCH repos/<o>/<r>/pulls/<N>`)
needs no project scope.

## 8. Roadmap hygiene (read-only report)

When asked to review the Roadmap, pull every item plus Teams (which item-list omits):

```bash
gh project item-list 1 --owner etendo-ai --limit 500 --format json
gh api graphql --paginate -f query='query($endCursor:String){node(id:"PVT_kwDOFQIYo84BrdR4"){
  ... on ProjectV2{items(first:100, after:$endCursor){pageInfo{hasNextPage endCursor} nodes{id
  fieldValueByName(name:"Teams"){... on ProjectV2ItemFieldMultiSelectValue{options{name}}}}}}}}'
```

Report, per item (title, repo, URL), every item that has:

- a Target date in the past while Status is `Todo` or `In progress`;
- no Teams;
- no Status;
- a closed issue while Status is neither `Done` nor `Dropped / Archived`;
- an issue whose repo is not `etendo-ai/etendo-ai` (informational — moving it is a user decision).

Done when every item has been checked against every criterion and the report gives a count per
criterion.

The report changes nothing. Existing items and issues are closed, moved, re-statused, transferred
or edited **only** with the user's explicit authorization for that specific change.

## 9. Open questions / revisit later

Recorded so they are not re-investigated from scratch; none is current practice.

- **A Jira account in the Datadog Jira integration** would make `pup cases jira link` work, so a
  case carries a native Jira link instead of a comment (§5, "Marking the case").
- **Why the Datadog MCP has no write tools for cases**, even after re-auth and with the Standard
  role — an org-level MCP write setting is suspected. pup covers writes meanwhile.
- **Multiline log aggregation** for the Java source would let backend `etendo-core` errors reach
  Error Tracking.
