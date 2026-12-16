#!/bin/sh
# Builds the local code index the support agent reads (flag `support-code-index`, env AI_BFF_CODE_INDEX_DIR).
#
#   build-code-index.sh OUT_DIR
#
# Each source is taken from, in this order of preference:
#   <NAME>_DIR  a local checkout (a git work tree: only tracked files are used), or
#   <NAME>_URL  a git URL (https), shallow and sparse: optional <NAME>_REF (branch, tag or commit; default HEAD)
# with NAME = CORE (etendo_core), GO (com.etendoerp.go) and SCHEMA_FORGE (schema_forge). A source with neither is
# left out; with none at all the output has an empty index (no manifest) and the BFF falls back to GitHub search.
#
# Local dev, from the clones next to each other:
#   CORE_DIR=~/entornos/etendo-go/etendo_core GO_DIR=~/entornos/etendo-go/etendo_core/modules/com.etendoerp.go \
#   SCHEMA_FORGE_DIR=~/entornos/etendo-go/wt-valeria-code-index tools/ai-bff/scripts/build-code-index.sh /tmp/code-index
# then start the BFF with AI_BFF_CODE_INDEX_DIR=/tmp/code-index.
set -eu
set -f # the sparse patterns contain * and must not be globbed

OUT="${1:?usage: build-code-index.sh OUT_DIR}"
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# fetch NAME REPO_NAME -> prints the directory to index (empty when the source is not configured)
fetch() {
  name="$1"; repo="$2"
  eval "dir=\${${name}_DIR:-}"; eval "url=\${${name}_URL:-}"; eval "ref=\${${name}_REF:-HEAD}"
  if [ -n "$dir" ]; then echo "$dir"; return; fi
  [ -n "$url" ] || return 0
  dest="$WORK/$repo"
  mkdir -p "$dest"
  # Shallow (one commit), blob-less and sparse: only the trees the rules can use are downloaded.
  git -C "$dest" init -q
  git -C "$dest" remote add origin "$url"
  git -C "$dest" sparse-checkout init --no-cone
  git -C "$dest" sparse-checkout set --no-cone $(node "$HERE/sparse-patterns.mjs" "$repo")
  git -C "$dest" fetch -q --depth 1 --filter=blob:none origin "$ref"
  git -C "$dest" checkout -q FETCH_HEAD
  echo "$dest"
}

CORE="$(fetch CORE etendo_core)"
GO="$(fetch GO com.etendoerp.go)"
SF="$(fetch SCHEMA_FORGE schema_forge)"

set --
[ -z "$CORE" ] || set -- "$@" --core "$CORE"
[ -z "$GO" ] || set -- "$@" --go "$GO"
[ -z "$SF" ] || set -- "$@" --schema-forge "$SF"

if [ "$#" -eq 0 ]; then
  echo "build-code-index: no source configured (CORE_/GO_/SCHEMA_FORGE_ DIR or URL): empty index" >&2
  rm -rf "$OUT"; mkdir -p "$OUT"
  exit 0
fi
exec node "$HERE/build-code-index.mjs" --out "$OUT" "$@"
