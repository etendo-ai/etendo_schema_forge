# Flags panel CLI and bot monitor CLI

Terminal access to two internal tools, through one login:

| Command | Script | What it is |
|---------|--------|------------|
| `make flags ARGS="..."` | `cli/src/flags-panel.js` | The feature-flag rollout panel: read flags, edit stage and rings, push to Datadog, verify, and email testers |
| `make bots ARGS="..."` | `cli/src/bot-monitor.js` | The bot monitor ("serruchin"): pre-tickets, task queue and development runs. Read-only |

`make flags ARGS=help` and `make bots ARGS=help` print the command lists. Background on the flags
themselves is in [feature-flags.md](feature-flags.md). The panel side of the login (gateway, token
files, roles) is in the `etendo-feature-flags` README, section "Access and CLI login".

## Prerequisites

- An Etendo Google account the panel accepts (the web panel is behind Google SSO).
- Node.js (the scripts are plain ES modules, no install step).
- Optional: `gh` logged in. It supplies the GitHub login for `--mine` and the Datadog client token
  for `check` (see [Environment variables](#environment-variables)).

## Quick start

```bash
make flags ARGS=login                  # approve in the browser, once
make flags ARGS=whoami                 # who the panel sees, role, session expiry
make flags ARGS="list --mine"          # flags I own or am a tester of
make flags ARGS="show <key>"           # detail of one flag
make bots  ARGS="dev --mine"           # my tasks that a bot has worked on
```

## Authentication

### Login flow

`login` is an authorization code with PKCE (S256) served by the panel itself at `/cli/authorize`.
No browser automation and no Tinyauth cookie are involved.

1. The CLI starts a listener on `127.0.0.1` (random port) and opens the approval URL with
   `open` (macOS), `xdg-open` (Linux) or `start` (Windows). The URL is also printed.
2. The browser is already signed in with Google. Press **Approve**.
3. The code reaches the CLI in one of two ways, whichever arrives first:
   - the browser is redirected to the loopback callback (same machine), or
   - you press **Copy code for the terminal** on the approval page and paste it at the `code>`
     prompt. Pasting the whole callback URL also works.
4. The CLI exchanges the code for tokens and writes the session file.

The login waits 5 minutes. `Ctrl-C` cancels it (exit 1).

**Headless or remote machine** (SSH, container, no browser): run `make flags ARGS=login`
(or set `ETENDO_FLAGS_NO_BROWSER=1` to skip the browser launch and only print the URL), open the
printed URL in a browser on any machine, approve, copy the code with the button
and paste it into the terminal. The paste prompt needs an interactive terminal (stdin is a TTY).

### Session lifetime

| Item | Behaviour |
|------|-----------|
| Access token | Valid 8 hours |
| Renewal | Automatic, with a 30-day sliding refresh token that rotates on every use. Happens when the access token has less than 5 minutes left, and once more after a 401. A lock file (`session.json.lock`) keeps two CLI processes from rotating the same token |
| Re-login needed | After 30 days without use, after `logout`, or when the panel revokes the session. Reusing an already rotated refresh token revokes the whole session |
| Panel restarts | The session survives them |
| Bound to a panel URL | A session stored for another `ETENDO_FLAGS_URL` is refused until you log in again |

### Session file

`~/.config/etendo-flags/session.json` (override the directory with `ETENDO_FLAGS_CONFIG_DIR`).
The directory is mode 0700 and the file 0600, because it holds live credentials. A file in the old
cookie format is treated as "no session": just log in again.

Use different `ETENDO_FLAGS_CONFIG_DIR` values to keep several sessions side by side, for example a
second account or a panel at another `ETENDO_FLAGS_URL`:

```bash
ETENDO_FLAGS_CONFIG_DIR=~/.config/etendo-flags-other ETENDO_FLAGS_URL=https://other.example make flags ARGS=login
```

### whoami and logout

| Command | What it does |
|---------|--------------|
| `whoami` | Prints JSON from the panel's `/api/whoami` plus `owner` (GitHub login used by `--mine`), `panel` (URL) and `sessionExpires` |
| `logout` | Revokes the session in the panel and deletes the local file. If the panel is unreachable the local file is still removed and the session expires by itself |

### Roles

| Role | Can do |
|------|--------|
| `write` | Everything |
| `read-only` | Every reading command. Anything that changes data fails with `Read-only account (<email>): <METHOD> <path> changes data, which this account cannot do.` |

Read-only accounts are set in the panel's `FF_READ_ONLY_USERS` and apply at once, to the web and the
CLI. The panel exempts the preview renderers (`comms ... preview`) and the account's own login/logout.

## `make flags` command reference

Options after the command, for example `ARGS="list --mine --stage beta"`. Flags `--mine`, `--json`,
`--yes` and `--force` take no value; every other `--option` needs one. `ls` is an alias of `list`.
Stages are `off`, `alpha`, `beta`, `ga`.

### Session

| Command | Description |
|---------|-------------|
| `login` | Sign in (see above) |
| `logout` | Revoke and forget the session |
| `whoami` | Signed-in user, role, session expiry, GitHub owner |

### Reading

| Command | Description |
|---------|-------------|
| `list [filters] [--json]` | List flags |
| `show <key> [--json]` | Owner, team, stage, rings, sync state, recent history |
| `plan <key>` | What `apply` would change in Datadog (gain / lose lists, removed rules) |
| `raw <METHOD> <path> [json]` | Call any panel endpoint and print the JSON, e.g. `raw GET /api/kpis` |

`list` filters:

| Option | Meaning |
|--------|---------|
| `--mine` | Flags I own (GitHub login) **or** whose alpha/beta audience includes me |
| `--owner <github>` | Owner (GitHub login) |
| `--member <email>` | Email in the alpha/beta audience (groups are resolved) |
| `--team <team>` | Team |
| `--stage <off\|alpha\|beta\|ga\|unmanaged>` | Stage. Anything else is a usage error |
| `--search <text>` | Substring of key or description |

```bash
make flags ARGS="list --mine"
make flags ARGS="list --stage beta --team platform --json"
make flags ARGS="show grid-column-views"
```

### Editing the desired state

These only change the panel's desired state. **Nothing reaches Datadog until `apply --yes`.**

| Command | Description |
|---------|-------------|
| `stage <key> <off\|alpha\|beta\|ga>` | Set the rollout stage |
| `ring <key> <alpha\|beta> add\|rm <email\|@group>...` | Add or remove emails and `@groups` in a ring |
| `env <key> <environment>` | Target environment (`Production`, `Experimental`) |
| `owner <key> <github>` | Set the owner (GitHub login) |
| `team <key> <team>` | Set the team |
| `type <key> <type>` | Set the flag type |

```bash
make flags ARGS="ring grid-column-views alpha add someone@etendo.ai @qa-team"
make flags ARGS="stage grid-column-views beta"
make flags ARGS="env grid-column-views Experimental"
```

### Creating a flag in Datadog

A flag registered in `flags-registry.json` does not exist in Datadog until someone creates it. Until
then every evaluation falls back to the code default and the backend's
`etendo-go · Feature flags: la app usa un flag que no existe en Datadog` monitor opens a pre-ticket
(etendo-ai#310, #329).

| Command | Description |
|---------|-------------|
| `create <key> [--team <team>] [--env Production,Experimental]` | **Dry run**: says what it would create |
| `create <key> --yes` | Create the flag in its safe state: boolean, the code default for everyone, no rules, enabled in the given environments (default `Production,Experimental`). Nobody sees a change until a ring is applied |

It is a write to Datadog: run it only with the human's OK. It refuses a flag that already exists
(also archived ones: unarchive those in Datadog) and a non-boolean flag (create those by hand).

### Apply and check

| Command | Description |
|---------|-------------|
| `apply <key>` | **Dry run**: prints the plan and stops |
| `apply <key> --yes` | Push the desired state to Datadog, then verify it with `check` |
| `apply <key> --yes --force` | Required when the plan removes someone's access (or everyone's) or deletes a targeting rule the panel does not manage. Without it `apply` exits 1 |
| `check <key> [--email a,b] [--env production]` | Ask Datadog's flag CDN what each ring member really gets |

Behaviour worth knowing:

- `apply --yes` on a flag that requires approval prints "Submitted: pending approval in Datadog" and
  skips the verification.
- After an apply, verification polls up to 6 times, 10 seconds apart, because the CDN can lag the API.
  A persistent mismatch exits 2.
- `check` queries every member of the alpha and beta rings, plus you (or only `--email a,b`). `--env`
  overrides the Datadog environment; the default is the flag's rollout environment, else `production`.
- Result rows: `ok`; `MISMATCH` (the panel puts someone in the current stage and Datadog does not
  serve them the flag); `extra rule` (they get it through a rule the panel does not manage);
  `not applied` (the flag is still pending in the panel, so a gap is expected).
- `check` exits 2 when there is any `MISMATCH`.
- `check` answers for the email you give it, not for a user of a tenant. `custom-fields` is evaluated for
  the tenant owner's account email ([feature-flags.md](feature-flags.md)), so check the **owner's** email:
  an `ok` for anyone else says nothing about the tenants they only belong to.
- Flags the panel marks backend only (Datadog channel `SERVER`) are never served by the CDN, so
  `check` reports that and skips them instead of raising a false mismatch.
- `check` needs the SPA's public Datadog client token. It is read from the GitHub Actions variables
  of `etendo-ai/etendo_schema_forge` through `gh`, or taken from environment variables (see below).

```bash
make flags ARGS="plan grid-column-views"
make flags ARGS="apply grid-column-views"             # dry run
make flags ARGS="apply grid-column-views --yes"
make flags ARGS="check grid-column-views --email a@etendo.ai,b@etendo.ai"
```

### Tester communication

Same endpoints as the panel's Communication tab. A flag has versioned messages on one of two
channels: `email` (sent to the testers of its current stage) or `release-notes` (published to
Novedades at GA). The panel sends one email per tester from its Gmail and remembers who was notified.

| Command | Description |
|---------|-------------|
| `comms <key> [--json]` | Versions, sends, and testers not notified yet |
| `comms <key> save --subject <s> --body-file <file.md> [--channel email\|release-notes]` | Save a new version (Markdown body), based on the latest one |
| `comms <key> draft [--instructions <text>] [--channel email\|release-notes]` | Ask the panel's AI for a new version and print it. Review it before notifying |
| `comms <key> preview [--version N]` | Render a version to an HTML file under the OS temp dir (`flags-<key>-v<N>.html`) and print its path |
| `notify <key> [--version N] [--emails a,b]` | **Dry run**: lists the recipients |
| `notify <key> ... --yes [--force]` | Send. A `release-notes` version is published instead of emailed |
| `notify <key> --test [email]` | Send a test of the version to yourself (or to `email`) right away. Testers are not counted as notified |

Rules:

- `notify` only emails Alpha or Beta testers. At GA, publish a `release-notes` version.
- `notify` refuses while the flag is pending in the panel, because testers could not open the feature
  yet. Run `apply <key> --yes` first, or pass `--force`.
- `--emails` must be testers of the current stage that are still waiting for the message.
- A failed delivery makes the command exit 1 and lists each failed address with its error.

```bash
make flags ARGS="comms grid-column-views"
make flags ARGS="comms grid-column-views save --subject 'Prueba ...' --body-file /tmp/mail.md"
make flags ARGS="comms grid-column-views preview"
make flags ARGS="notify grid-column-views --test"
make flags ARGS="notify grid-column-views"            # dry run
make flags ARGS="notify grid-column-views --yes"
```

The rollout process and the email templates live in the `feature-flag-rollout` skill.

### Functional prompts

Functional prompts provide reusable instructions for AI actions. The Flags web editor and CLI
share the same prompt configuration. The email draft action is `communications-email`. Flags
adds the audience, feature context, and per-draft instructions when it generates a draft.

```sh
make flags ARGS="prompts list"
make flags ARGS="prompts show communications-email" > email-prompt.txt
make flags ARGS="prompts set communications-email --file email-prompt.txt"
make flags ARGS="prompts reset communications-email --yes"
```

Use `--json` with `list` or `show` for structured output. Saving or resetting a prompt requires
the write role. A change applies to subsequent drafts across flags.

### Documentation

Same endpoints as the panel's Documentation tab. A help.etendo.ai page documents a flag when its
frontmatter lists it in `features`. A flag without one counts as documentation debt, and its
emails cannot link a guide. Linking a page or proposing a new one opens a PR in `etendo-docs`;
nothing is published until that PR is reviewed and merged.

| Command | Description |
|---------|-------------|
| `docs <key> [--json]` | Pages that document the flag, suggested pages, documentation PRs |
| `docs <key> search <text>` | etendo-docs pages not linked yet whose title or path holds every word (accents ignored) |
| `docs <key> link <path>` | **Dry run**: what the PR would change. With `--yes`, opens a PR adding `features: [<key>]` to that page. Refuses a page already linked or unknown |
| `docs <key> draft --area <area> [--instructions <text>] [--out <file.md>]` | Ask the panel's AI for a new page; writes the Markdown to a file (default under the OS temp dir) and prints the suggested path. Publishes nothing. Without `--area` it lists the areas |
| `docs <key> preview --file <file.md>` | Render a page to an HTML file under the OS temp dir (`flags-<key>-doc.html`) |
| `docs <key> propose --path <path.md> --file <file.md>` | **Dry run**. With `--yes`, opens a PR with that new page. Refuses a path that already exists (link it instead) |

```bash
make flags ARGS="docs grid-column-views"
make flags ARGS="docs grid-column-views search columnas"
make flags ARGS="docs grid-column-views link docs/es/…/page.md"          # dry run
make flags ARGS="docs grid-column-views draft --area es/primeros-pasos --out /tmp/page.md"
make flags ARGS="docs grid-column-views preview --file /tmp/page.md"
make flags ARGS="docs grid-column-views propose --path docs/es/…/page.md --file /tmp/page.md --yes"
```

When the panel's AI fails (`claude -p` on its server), the `feature-flag-rollout` skill explains how
to write the page with the same guidelines.

### Technical debt

The panel's Debt view (`GET /api/debt`): what each flag costs to keep, scored from how much code it
touches, its tests and coverage, its lifecycle (TTL, age), deferred decisions and documentation.

| Command | Description |
|---------|-------------|
| `debt [--team <team>] [--owner <github>] [--mine] [--json]` | Totals (flags, % healthy, points, hours to retire, interest, grades A-E), then one row per flag, worst first: grade, points, hours, weeks of interest, state (`healthy`, `stuck`, `permanent`), TTL, owner and signals (`ttl-overdue`, `no-docs`, `no-evaluations`, `over-lifetime`, ...) |
| `debt <key> [--json]` | One flag: points per part (touch, tests, coverage, lifecycle, deferred, docs), hours and range, interest, each signal with its measure, docs, and what its registry entry is missing |

```bash
make flags ARGS="debt"
make flags ARGS="debt --team plataforma"
make flags ARGS="debt --mine"
make flags ARGS="debt bp-portal-link"
```

`make flag-debt` scores the flags from the code (`flags-registry.json`) without the panel; `debt` shows
the panel's score, which also counts Datadog evaluations, docs and time in a stage.

## `make bots` command reference

Read-only view of the bot monitor. It reuses the flags panel session: the monitor accepts the panel's
CLI token and validates it against the panel's `/api/whoami` (cached 60 seconds). The pipeline steps
referred to are those of the monitor: 1-2 pre-tickets, 3 task queue, 4 development.

| Command | Description |
|---------|-------------|
| `dev [filters] [--json]` | Step 4 "Desarrollo": one row per task with its latest bot run and Jira status. By default only tasks whose bot finished (run succeeded, or a person took it over) and that are not closed |
| `run <ISSUE>` | Every bot run of a task, its PRs, why it stopped, and the steps of the latest run. `ISSUE` looks like `ETP-6395` |
| `log <dagRunId> [--step <name>]` | Output of one step of a run |
| `tasks [--mine] [--jira <s>] [--json]` | Step 3: Jira tasks waiting for a bot, with the bot's decision |
| `pretickets [--json]` | Steps 1-2: pre-tickets (GitHub issues opened by the router) |
| `raw <path>` | GET any monitor endpoint, e.g. `raw /api/stats` (path must start with `/`) |

`dev` filters:

| Option | Meaning |
|--------|---------|
| `--mine` | Tasks assigned to me in Jira (matched on the display name the panel knows for you) |
| `--assignee <text>` | Jira assignee contains `<text>` |
| `--jira <status,...>` | Jira status list, e.g. `TBD` (pre-worked, not started), `QA`, `"In Progress"` |
| `--run <state>` | `done` (default), `failed`, `needs-human`, `running`, `queued`, `any` |
| `--all` | Include closed tasks (PRs merged, or Jira done / won't fix) |

```bash
make bots ARGS="dev --mine"
make bots ARGS="dev --jira QA --run any --json"
make bots ARGS="run ETP-6395"
make bots ARGS="log ETP-6395-auto-20261125-234723 --step dev_phase"
make bots ARGS="tasks --mine"
```

`log` without `--step` shows the rounds (plan, dev and review loop) or `dev_phase` on older DAGs.
`dev --mine` fails with "The panel sent no display name for this account" when the gateway does not
forward `Remote-Name`; use `--assignee <name>` then.

## Environment variables

| Variable | Used by | Default | Purpose |
|----------|---------|---------|---------|
| `ETENDO_FLAGS_URL` | flags, bots | `https://flags.jc.proxy.vpn.etendo.cloud` | Panel URL. The stored session must match it |
| `ETENDO_FLAGS_OWNER` | flags | `gh api user` login | GitHub login for `--mine`. If unknown, `--mine` matches audience only and prints a warning |
| `ETENDO_FLAGS_NO_BROWSER` | flags `login` | unset | Any non-empty value: do not launch a browser, only print the URL |
| `ETENDO_FLAGS_CONFIG_DIR` | flags, bots | `~/.config/etendo-flags` | Directory of `session.json` |
| `ETENDO_MONITOR_URL` | bots | `https://monitor.jc.proxy.vpn.etendo.cloud` | Bot monitor URL |
| `ETENDO_FLAGS_DD_CLIENT_TOKEN` | flags `check`, `apply` | read from GitHub variable `VITE_DATADOG_CLIENT_TOKEN_<ENV>` via `gh` | Datadog public client token |
| `ETENDO_FLAGS_DD_APPLICATION_ID` | flags `check`, `apply` | GitHub variable `VITE_DATADOG_APPLICATION_ID_<ENV>` | Datadog application id |
| `ETENDO_FLAGS_DD_SITE` | flags `check`, `apply` | GitHub variable `VITE_DATADOG_SITE`, else `datadoghq.eu` | Datadog site |

## Exit codes

| Code | Meaning |
|------|---------|
| 0 | Success (including a dry run) |
| 1 | Any error: usage, no session, unreachable, HTTP error, read-only, refused `apply`/`notify`, login timeout or cancel |
| 2 | `check`, or the verification inside `apply --yes`, found a `MISMATCH` |

## Troubleshooting

| Symptom | Cause | Fix |
|---------|-------|-----|
| `No session. Run: make flags ARGS=login` | Never logged in, `logout` ran, the file is in the old cookie format, or `ETENDO_FLAGS_CONFIG_DIR` points elsewhere | Run `login` |
| `Cannot reach <url> (...). Check the URL (ETENDO_FLAGS_URL for the panel, ETENDO_MONITOR_URL for the monitor) and that the service is up.` | Wrong URL, or the service is down | Check the URL and the environment variable, then retry |
| `The panel rejected the session (...): it was revoked or expired` or `... (401)` | Session revoked, 30 days unused, or a rotated refresh token was reused (e.g. the file was copied to two machines) | Run `login`. Do not share one session file between machines |
| `The stored session is for <url>, but ETENDO_FLAGS_URL is <url2>` | Session belongs to another panel URL | Log in against the current URL, or use a separate `ETENDO_FLAGS_CONFIG_DIR` |
| `Read-only account (...)` | Your email is in the panel's `FF_READ_ONLY_USERS` | Use a reading command, or ask an admin to change the list |
| `403` when pressing Approve in the browser | A gateway rejected the form post because the browser sent `Origin: null`. Fixed in the panel with `Referrer-Policy: same-origin` | Reload the approval page and retry. If it reappears, report it |
| `Timed out after 5 minutes waiting for the approval.` | Nobody pressed Approve in time | Run `login` again |
| `Login cancelled.` | `Ctrl-C` | Run `login` again |
| `Login refused in the browser (...)` | The approval page returned an error to the callback | Run `login` again |
| `That is not a valid code. Paste the code shown by the panel.` | The paste was a callback URL with the wrong `state`, or empty | Paste the code from the approval page, or the full callback URL of this login attempt |
| `The panel refused the code (...). Run login again.` | The code expired (5 min), was already used, or the PKCE check failed | Run `login` again. A code used twice revokes its session |
| `... redirected to the web login instead of accepting the CLI token` | The gateway does not let Bearer calls through | Gateway (Caddyfile) change needed; see the README section "Access and CLI login" |
| `make bots`: `... → 401` or session rejected | The monitor refused the token (it validates it against the panel) | Run `make flags ARGS=login` |
| `make bots`: `... → 503` | The monitor's validation service (the panel's `/api/whoami`) is unavailable | Check the panel is up and reachable, then retry |
| `make bots`: `... redirected to its login: that app does not accept the panel's CLI tokens` | The monitor is not configured to accept CLI tokens | Monitor/gateway configuration |
| `make bots`: `<path>: the monitor could not answer` | The monitor answered HTTP 200 with `ok: false` because one of its sources (Jira, Dagu, GitHub) failed | Retry later; use `--json` or `raw` to see the monitor's error |
| `No Datadog client token for <env>` (`check`, `apply`) | `gh` is missing or not logged in, so the GitHub variable could not be read | `gh auth login`, or set `ETENDO_FLAGS_DD_CLIENT_TOKEN` |
| `Someone loses access or a rule is removed. Re-run with --yes --force to confirm.` | `apply` guard | Read the printed plan, then add `--force` if intended |
| `<key> is pending in the panel: testers may not have access yet.` | `notify` guard | `apply <key> --yes` first, or `--force` |
| `Unknown flag "<key>". Try: list --search <key>` | Typo in the flag key, or the key is registered but not in Datadog and the panel's own `flags-registry.json` copy (its schema_forge checkout) is behind `origin/main` | Search with `list --search`. If the key is on `origin/main`, ask the panel owner to update that checkout, or create the flag by hand in Datadog |
| `"<key>" is not in the panel. …` (`create`) | Same as above: the panel's registry copy lacks the key | Same as above |
