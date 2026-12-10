#!/usr/bin/env bash
# The CI comparison's state (ETP-6649): the OAuth token cache and the seed manifest of every CI
# target, carried between runs in the MCP_KPIS_STATE secret as one base64 tar.gz.
#
#   ci-state.sh pack   > state.b64   # from .auth/ and .seeds/ (run once by hand after login + seed)
#   ci-state.sh unpack < state.b64   # into .auth/ and .seeds/ (the workflow, before the run)
#
# Then `gh secret set MCP_KPIS_STATE --repo etendo-ai/etendo_schema_forge < state.b64`.
# The targets are the ones in config.ci.toml; a missing file fails the pack, so a half state is
# never stored.
set -euo pipefail

TARGETS=(ci-experimental holded)
cd "$(dirname "$0")/.."

case "${1:-}" in
  pack)
    files=()
    for t in "${TARGETS[@]}"; do
      for f in ".auth/$t.json" ".seeds/$t.json"; do
        [[ -f "$f" ]] || { echo "missing $f: log in (make mcp-login) and seed (make mcp-seed) $t first" >&2; exit 1; }
        files+=("$f")
      done
    done
    tar -czf - "${files[@]}" | base64 | tr -d '\n'
    ;;
  unpack)
    mkdir -p .auth .seeds
    base64 --decode | tar -xzf -
    chmod 600 .auth/*.json
    for t in "${TARGETS[@]}"; do
      [[ -f ".auth/$t.json" && -f ".seeds/$t.json" ]] || { echo "state lacks $t" >&2; exit 1; }
    done
    ;;
  *)
    echo "usage: $0 pack|unpack" >&2
    exit 2
    ;;
esac
