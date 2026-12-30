#!/usr/bin/env bash
# The CI comparison's state (ETP-6649), kept outside the code so renewing it never needs a PR:
#   - the OAuth token cache of each CI target, in its own secret MCP_KPIS_AUTH_<TARGET>
#     (ci-prod -> MCP_KPIS_AUTH_CI_PROD), written back by the workflow when a refresh rotates it;
#   - the prepared-environment snapshot of each target, an asset of the `mcp-kpis-snapshots` release:
#     readable with `gh release download`, so it is never lost with a checkout.
#
# By hand, from mcp-tests/ (gh logged in with write access to the repo):
#   ci-state.sh push-login <target>      # after `make mcp-login`: stores .auth/<target>.json
#   ci-state.sh push-snapshot <target>   # after `make mcp-seed SNAPSHOT=1`: stores .seeds/<target>.snapshot.json
#   ci-state.sh pull-snapshots           # the stored snapshots into .seeds/
# In the workflow:
#   ci-state.sh restore                  # logins from the MCP_KPIS_AUTH_* env vars, snapshots from the release
#   ci-state.sh save-logins              # writes back only the logins a refresh rotated
#   ci-state.sh migrate-legacy           # once: the snapshots of the old MCP_KPIS_STATE tarball to the release
set -euo pipefail

TARGETS=(ci-prod holded)
RELEASE=mcp-kpis-snapshots
REPO=${GITHUB_REPOSITORY:-etendo-ai/etendo_schema_forge}
cd "$(dirname "$0")/.."

die() { echo "$*" >&2; exit 1; }
secret_name() { echo "MCP_KPIS_AUTH_$(printf '%s' "$1" | tr 'a-z-' 'A-Z_')"; }
check_target() {
  local t
  for t in "${TARGETS[@]}"; do [[ "$t" == "${1:-}" ]] && return 0; done
  die "unknown target '${1:-}': one of ${TARGETS[*]}"
}
ensure_release() {
  gh release view "$RELEASE" --repo "$REPO" >/dev/null 2>&1 \
    || gh release create "$RELEASE" --repo "$REPO" --latest=false \
         --title "Snapshots of the weekly MCP comparison's targets" \
         --notes "Prepared-environment snapshots read by mcp-kpis.yml (mcp-tests/scripts/ci-state.sh). Not a product release."
}

case "${1:-}" in
  push-login)
    check_target "${2:-}"
    [[ -f ".auth/$2.json" ]] || die "missing .auth/$2.json: make mcp-login TARGET=$2 MCP_CONFIG=config.ci.toml first"
    gh secret set "$(secret_name "$2")" --repo "$REPO" < ".auth/$2.json"
    ;;
  push-snapshot)
    check_target "${2:-}"
    [[ -f ".seeds/$2.snapshot.json" ]] || die "missing .seeds/$2.snapshot.json: make mcp-seed TARGET=$2 MCP_CONFIG=config.ci.toml SNAPSHOT=1 first"
    ensure_release
    gh release upload "$RELEASE" ".seeds/$2.snapshot.json" --clobber --repo "$REPO"
    ;;
  pull-snapshots)
    mkdir -p .seeds
    gh release download "$RELEASE" --repo "$REPO" --pattern '*.snapshot.json' --dir .seeds --clobber
    ;;
  restore)
    mkdir -p .auth .seeds
    for t in "${TARGETS[@]}"; do
      name=$(secret_name "$t")
      [[ -n "${!name:-}" ]] || die "secret $name is empty: log in to $t and run scripts/ci-state.sh push-login $t"
      printf '%s' "${!name}" > ".auth/$t.json"
      chmod 600 ".auth/$t.json"
      cp ".auth/$t.json" ".auth/.$t.restored"
    done
    gh release download "$RELEASE" --repo "$REPO" --pattern '*.snapshot.json' --dir .seeds --clobber \
      || die "could not download the snapshots of release $RELEASE: scripts/ci-state.sh push-snapshot <target>"
    for t in "${TARGETS[@]}"; do
      [[ -f ".seeds/$t.snapshot.json" ]] || die "release $RELEASE lacks $t.snapshot.json: scripts/ci-state.sh push-snapshot $t"
    done
    ;;
  save-logins)
    for t in "${TARGETS[@]}"; do
      if [[ ! -f ".auth/.$t.restored" || ! -f ".auth/$t.json" ]]; then
        echo "$t: login not restored, nothing to write back"
      elif cmp -s ".auth/$t.json" ".auth/.$t.restored"; then
        echo "$t: login unchanged"
      else
        gh secret set "$(secret_name "$t")" --repo "$REPO" < ".auth/$t.json"
        echo "$t: refreshed login written back"
      fi
    done
    ;;
  migrate-legacy)
    [[ -n "${MCP_KPIS_STATE:-}" ]] || die "MCP_KPIS_STATE is empty: nothing to migrate"
    tmp=$(mktemp -d)
    printf '%s' "$MCP_KPIS_STATE" | base64 --decode | tar -xzf - -C "$tmp"
    ensure_release
    for t in "${TARGETS[@]}"; do
      [[ -f "$tmp/.seeds/$t.snapshot.json" ]] || die "MCP_KPIS_STATE lacks $t's snapshot"
      gh release upload "$RELEASE" "$tmp/.seeds/$t.snapshot.json" --clobber --repo "$REPO"
    done
    rm -rf "$tmp"
    ;;
  *)
    echo "usage: $0 push-login|push-snapshot <target> | pull-snapshots | restore | save-logins | migrate-legacy" >&2
    exit 2
    ;;
esac
