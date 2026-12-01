#!/usr/bin/env bash
# ETP-6490 — idea #20 benchmark: old report viewer vs interactive view, timed and click-counted.
#
#   scripts/bench/report-adjust.sh --company large=e2e/.auth-credentials-bench-large.json \
#     [--company small=e2e/.auth-credentials-bench-small.json] [--reps 10] [--out <file.ndjson>]
#
# Needs the local backend up (Tomcat on ETENDO_URL from tools/app-shell/.env.local) and a seeded tenant per
# company (scripts/bench/seed-accounting.mjs). Starts its own Vite dev server on :5173 (an origin the backend
# already allows) with its own dependency cache, so a running `make dev` on :3100 is left alone: first with
# both dynamic-report flags off (old viewer), then on (new view). Every run is appended to the NDJSON, which
# etendo-kpis loads with `npm run report-benchmark:load -- <file>`. Not CI: a manual, ~1-2 h measurement.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PORT=5173
REPS=10
OUT="$ROOT/e2e/.bench/report-adjust-$(date +%Y-%m-%d).ndjson"
COMPANIES=()
while [ $# -gt 0 ]; do
  case "$1" in
    --company) COMPANIES+=("$2"); shift 2 ;;
    --reps) REPS="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done
[[ "$REPS" =~ ^[1-9][0-9]*$ ]] || { echo "--reps must be a positive integer" >&2; exit 2; }
[ ${#COMPANIES[@]} -gt 0 ] || { echo "usage: $0 --company <name>=<credentials.json> [...] [--reps N] [--out file]" >&2; exit 2; }
if lsof -tiTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then echo "port $PORT is busy; stop that server first" >&2; exit 1; fi
mkdir -p "$(dirname "$OUT")"
OUT="$(cd "$(dirname "$OUT")" && pwd)/$(basename "$OUT")" # absolute: playwright runs from e2e/

# fact_acct rows of the tenant a credentials file logs into (recorded with every run).
PROPS="${ETENDO_GRADLE_PROPERTIES:-$ROOT/../gradle.properties}"
prop() { grep -E "^$1=" "$PROPS" | head -1 | cut -d= -f2-; }
fact_rows() {
  local email
  email=$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).email)" "$1")
  local host; host="$(prop bbdd.host || true)"
  # The email goes in as a psql variable (:'email' quotes it), never spliced into the SQL text.
  PGPASSWORD="$(prop bbdd.password)" psql -X -q -At -h "${host:-localhost}" -p "$(prop bbdd.port)" \
    -U "$(prop bbdd.user)" -d "$(prop bbdd.sid)" -v email="$email" <<'SQL'
select count(*) from fact_acct where ad_client_id in (select ad_client_id from ad_user where lower(email) = lower(:'email'));
SQL
}

VITE_PID=""
stop_vite() { if [ -n "$VITE_PID" ]; then kill "$VITE_PID" 2>/dev/null || true; wait "$VITE_PID" 2>/dev/null || true; fi; VITE_PID=""; }
trap stop_vite EXIT INT TERM
start_vite() {
  # The flags are fixed when Vite starts (VITE_FEATURE_FLAGS); set both explicitly so no remote provider decides.
  (cd "$ROOT/tools/app-shell" && SPA_PORT=$PORT VITE_DATADOG_ENABLED=false \
    VITE_FEATURE_FLAGS="{\"dynamic-reports\":$1,\"dynamic-balance-reports\":$1}" \
    exec npx vite --config ../../scripts/bench/vite.bench.config.mjs) > "$OUT.vite.log" 2>&1 &
  VITE_PID=$!
  for _ in $(seq 1 60); do curl -sf -o /dev/null "http://localhost:$PORT/" && return 0; sleep 1; done
  echo "vite did not start, see $OUT.vite.log" >&2; exit 1
}

COMMIT="$(git -C "$ROOT" rev-parse --short HEAD)"
for viewer in old new; do
  if [ "$viewer" = old ]; then start_vite false; else start_vite true; fi
  for entry in "${COMPANIES[@]}"; do
    company="${entry%%=*}"; credentials="$(cd "$ROOT" && realpath "${entry#*=}")"
    rows="$(fact_rows "$credentials")"
    echo ">> $viewer · $company ($rows fact_acct rows) · $REPS reps"
    (cd "$ROOT/e2e" && E2E_USE_MOCK=0 BASE_URL="http://localhost:$PORT" BENCH_VIEWER=$viewer BENCH_COMPANY="$company" \
      BENCH_CREDENTIALS="$credentials" BENCH_FACT_ROWS="$rows" BENCH_OUT="$OUT" BENCH_REPS="$REPS" BENCH_COMMIT="$COMMIT" \
      npx playwright test tests/benchmarks/report-adjust.bench.spec.js --project=benchmark --reporter=line)
  done
  stop_vite
  # A surviving server would answer the next phase with the wrong flags.
  for _ in $(seq 1 10); do lsof -tiTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1 || break; sleep 1; done
  if lsof -tiTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then echo "port $PORT still busy after stopping vite" >&2; exit 1; fi
done
echo ">> $(wc -l < "$OUT" | tr -d ' ') runs in $OUT"
