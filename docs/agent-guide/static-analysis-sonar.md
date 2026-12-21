# Static Analysis (SonarQube)

Reference moved out of `CLAUDE.md`. See also `docs/sonarqube-access.md` (API access) and `docs/sonar-file-coverage-investigation.md` (per-file coverage design).

## Static Analysis (SonarQube)

Both Sonar scripts live in `schema_forge_core` (`../schema_forge_core/cli/`), not in this repo; run them from there. `cli/sonar-check.sh` analyzes specific Java files with SonarQube and gets results inline.
Requires `SONAR_TOKEN` and `SONAR_HOST_URL` exported in `~/.zshrc` or `~/.bashrc`, and `sonar-scanner` CLI installed.

```bash
# Analyze specific files
./cli/sonar-check.sh path/to/SomeHandler.java path/to/OtherHandler.java

# Analyze with glob
./cli/sonar-check.sh path/to/Widget*.java

# Quiet mode (suppress scanner output, show only results)
./cli/sonar-check.sh -q path/to/*.java

# Custom project key
./cli/sonar-check.sh --project-key my-project path/to/*.java
```

The script scans, waits for the report to process, and prints issues sorted by severity. Exit code 0 = clean, 1 = issues found.
**Delegate to Alex (Reviewer) or Sentinel (QA)** for running static analysis as part of the pipeline.

### Per-file line coverage (core: `make sonar-file-coverage` / `cli/sonar-coverage.sh`)

`cli/sonar-coverage.sh` reads EXISTING SonarQube analysis (it does NOT run a scan) and reports, for given files, which lines remain uncovered — collapsed into ranges. It works for files in every repo of its roster (schema_forge, schema_forge_core and com.etendoerp.go, found as siblings): each file's repo and project key are auto-detected from its on-disk location (override with `--project schema-forge|schema-forge-core|etendo-go`; add other checkouts with `SONAR_PROJECT_ROOTS=name=/path[,name=/path]`). Use `NEW_ONLY=1` to show only new-code uncovered lines — the "coverage dropped in this PR" review case. Other flags: `BRANCH=`, `PR=`, plus `--partial` (also list partial branches) and `-q`. Exit 0 = fully covered, 1 = uncovered lines found, 2 = error.

```bash
make sonar-file-coverage FILES="cli/src/push-to-neo.js"
make sonar-file-coverage FILES="cli/src/push-to-neo.js" NEW_ONLY=1 PR=123
./cli/sonar-coverage.sh --project etendo-go src/com/etendoerp/go/schemaforge/NeoServlet.java
```

Requires a User Token (`squ_…`) with Browse permission in `SONAR_TOKEN`. Full design/reference: `docs/sonar-file-coverage-investigation.md`.


