#!/usr/bin/env bash
# brujula: cross my open GitHub issues with my open Jira tasks (ETP).
# A pair is "sibling" when either side links the other: the Jira text (description,
# comments) holds the issue URL, or the issue text (body, comments) holds the ETP key.
# Output: TSV sections PAIRS, JIRA_ONLY, GITHUB_ONLY, MISMATCH (one side done, the other open),
# BOT (my items the etendo bot stopped on), with the bot status from its board as a column.
# Needs: gh (authenticated), jira CLI (authenticated), jq.
set -euo pipefail

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
LINK_RE='github\.com/(etendosoftware|etendo-ai)/[A-Za-z0-9_.-]+/issues/[0-9]+'

# 1. My open GitHub issues, with every ETP key found in body + comments.
gh search issues --assignee @me --state open --limit 300 --json repository,number,title,url \
  | jq -r '.[] | [.repository.nameWithOwner, (.number|tostring), .title] | @tsv' > "$TMP/gh.tsv"
: > "$TMP/gh-keys.tsv"
while IFS=$'\t' read -r repo num title; do
  keys="$(gh issue view "$num" -R "$repo" --json body,comments \
    -q '[.body, (.comments[].body)] | join(" ") | [scan("ETP-[0-9]+")] | unique | join(",")' 2>/dev/null || true)"
  printf '%s#%s\t%s\t%s\n' "$repo" "$num" "$keys" "$title" >> "$TMP/gh-keys.tsv"
done < "$TMP/gh.tsv"

# 2. My open Jira tasks, with every GitHub issue URL in their raw JSON (description, comments, fields).
jira issue list -q 'assignee = currentUser() AND statusCategory != Done' \
  --plain --no-headers --columns key,status,summary > "$TMP/jira.tsv"
: > "$TMP/jira-links.tsv"
while IFS=$'\t' read -r key rest; do
  links="$(jira issue view "$key" --raw 2>/dev/null | grep -oE "$LINK_RE" \
    | sed -E 's|github\.com/||; s|/issues/|#|' | sort -u | paste -sd, - || true)"
  status="$(printf '%s' "$rest" | awk -F'\t+' '{print $1}')"
  summary="$(printf '%s' "$rest" | awk -F'\t+' '{print $NF}')"
  printf '%s\t%s\t%s\t%s\n' "$key" "$status" "$links" "$summary" >> "$TMP/jira-links.tsv"
done < "$TMP/jira.tsv"

# 3. The etendo bot board (org project 3): one item per task the bot classifies and pre-works,
# with its run status (not the ticket's). Its issues mirror Jira tasks (body "Jira: <url>",
# written by etendo-board-sync), so they are bot state, never Roadmap siblings.
gh project item-list 3 --owner etendo-ai --limit 500 --format json > "$TMP/board.json" 2>/dev/null \
  || echo '{"items":[]}' > "$TMP/board.json"
gh api user -q .login > "$TMP/me" 2>/dev/null || : > "$TMP/me"

# 4. Join. The etendosoftware/etendo-ai repo moved to etendo-ai/etendo-ai: same issue numbers.
python3 - "$TMP" <<'PY'
import sys, subprocess, json
tmp = sys.argv[1]
norm = lambda r: r.replace("etendosoftware/etendo-ai#", "etendo-ai/etendo-ai#")
gh = {}
for line in open(f"{tmp}/gh-keys.tsv"):
    ref, keys, title = line.rstrip("\n").split("\t", 2)
    gh[norm(ref)] = {"keys": set(filter(None, keys.split(","))), "title": title}
jira = {}
for line in open(f"{tmp}/jira-links.tsv"):
    key, status, links, summary = line.rstrip("\n").split("\t", 3)
    jira[key] = {"status": status, "links": {norm(l) for l in links.split(",") if l}, "summary": summary}

# Bot board, keyed by Jira key (the "Tarea" field, else the ETP key of the title) and by issue.
import re
me = open(f"{tmp}/me").read().strip()
bot_by_key, bot_by_ref, mirrors, mine_on_board = {}, {}, set(), []
for it in json.load(open(f"{tmp}/board.json"))["items"]:
    c = it.get("content") or {}
    ref = norm(f"{c.get('repository')}#{c.get('number')}") if c.get("number") else None
    m = re.search(r"ETP-[0-9]+", it.get("title") or "")
    key = it.get("tarea") or (m.group(0) if m else None)
    b = {"status": it.get("status") or "-", "motivo": it.get("motivo") or "",
         "espera": it.get("espera a") or "", "ref": ref, "key": key, "title": it.get("title") or ""}
    if key: bot_by_key[key] = b
    if ref: bot_by_ref[ref] = b
    if ref and "etendo-board-sync" in (c.get("body") or ""): mirrors.add(ref)
    if key in jira or ref in gh or me in (it.get("assignees") or []): mine_on_board.append(b)
def bot(key=None, ref=None):
    b = bot_by_key.get(key) or bot_by_ref.get(ref)
    return b["status"] if b else "-"
for ref in mirrors:
    gh.pop(ref, None)

pairs, paired_gh, paired_jira = [], set(), set()
for key, j in jira.items():
    for ref in j["links"]:
        back = ref in gh and key in gh[ref]["keys"]
        pairs.append((key, ref, "both" if back else "jira->gh"))
        paired_jira.add(key); paired_gh.add(ref)
for ref, g in gh.items():
    for key in g["keys"] & jira.keys():
        if ref not in jira[key]["links"]:
            pairs.append((key, ref, "gh->jira")); paired_jira.add(key); paired_gh.add(ref)

def state(ref):  # siblings outside my open lists: ask for their real state
    repo, num = ref.split("#")
    out = subprocess.run(["gh", "issue", "view", num, "-R", repo, "--json", "state", "-q", ".state"],
                         capture_output=True, text=True)
    return out.stdout.strip() or "?"

# Archived repos are read-only: their issues cannot be closed or commented, so they are
# flagged, never proposed for action. The repo flag is cached per repo.
_archived = {}
def archived(ref):
    repo = ref.split("#")[0]
    if repo not in _archived:
        out = subprocess.run(["gh", "api", f"repos/{repo}", "-q", ".archived"], capture_output=True, text=True)
        _archived[repo] = out.stdout.strip() == "true"
    return _archived[repo]

print("## PAIRS\tjira\tjira_status\tgithub\tlinked\tgithub_state\tbot")
mismatch = []
for key, ref, how in sorted(pairs):
    st = "OPEN" if ref in gh else state(ref)
    print(f"\t{key}\t{jira[key]['status']}\t{ref}\t{how}\t{st}\t{bot(key, ref)}")
    if st == "CLOSED":
        mismatch.append(f"\t{key} open in Jira ({jira[key]['status']}) but {ref} is CLOSED")
print("## JIRA_ONLY\tjira\tstatus\tbot\tsummary")
for key in sorted(jira.keys() - paired_jira):
    print(f"\t{key}\t{jira[key]['status']}\t{bot(key)}\t{jira[key]['summary']}")
print("## GITHUB_ONLY\tgithub\tmentions_etp_not_mine\tbot\ttitle")
for ref in sorted(gh.keys() - paired_gh):
    print(f"\t{ref}{' (ARCHIVED)' if archived(ref) else ''}\t{','.join(sorted(gh[ref]['keys'])) or '-'}\t{bot(ref=ref)}\t{gh[ref]['title']}")
# An open issue whose every linked Jira task (mine or not) is Done looks in progress but is not.
def jira_done(key):
    out = subprocess.run(["jira", "issue", "view", key, "--raw"], capture_output=True, text=True)
    try:
        return json.loads(out.stdout)["fields"]["status"]["statusCategory"]["key"] == "done"
    except Exception:
        return False
for ref, g in gh.items():
    if archived(ref):
        continue
    others = g["keys"] - jira.keys()
    if g["keys"] and not (g["keys"] & jira.keys()) and all(jira_done(k) for k in others):
        mismatch.append(f"\t{ref} OPEN but all its Jira tasks are done: {','.join(sorted(others))}")
print("## MISMATCH")
for m in mismatch:
    print(m)
# Where the bot stopped on something of mine: it needs a person, failed, or waits for a task.
print("## BOT\tstatus\ttask\tgithub\twaits_for\treason")
for b in sorted(mine_on_board, key=lambda b: (b["status"], b["key"] or "")):
    if b["status"] in ("Requiere humano", "Falló", "Esperando otra tarea"):
        reason = " ".join(b["motivo"].split())[:200] or b["title"]
        print(f"\t{b['status']}\t{b['key'] or '-'}\t{b['ref'] or '-'}\t{b['espera'] or '-'}\t{reason}")
PY
