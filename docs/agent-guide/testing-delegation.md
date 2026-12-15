# Testing: Delegation, Reuse-First and Dispatch Format

Reference moved out of `CLAUDE.md`. Read it before writing, or asking a tester to write, any test.

## Testing

Contract tests (Node.js), Unit tests (JUnit in Etendo Go), Integration tests (OBBaseTest), E2E (Playwright).
Run `make test` for CLI tests. See `docs/e2e-testing-guide.md` for E2E setup, conventions, and `data-testid` patterns.
Every process must declare >=3 edge cases. Every kept rule must have a behavioral test.

**Delegation rule:** Tests are written by the tester of the repo that owns the code:
- **`tester-functional`** — Node test runner, source-reading, Vitest and Playwright in `etendo_schema_forge`.
- **`tester-go`** — JUnit (Mockito, `OBBaseTest`/`WeldBaseTest`) in `com.etendoerp.go`.

The one exception: a developer (or `mcp-ticket-resolver`) writes the failing repro test for its own bug fix, inside its red-green loop. Every other test — feature coverage, edge cases, E2E flows — goes to a tester. Sentinel (QA) writes no tests; it routes the gaps it finds to the right tester.

**Reuse-first protocol:** every test author, the repro exception included, follows `docs/testing/test-reuse-policy.md` — `make find-tests FILE=<path|JavaClass>` first, extend before creating, `@covers` on every new or modified test file, no ticket-named files, the `Extended · Rewritten · New` report line. Alex rejects an unjustified new test file.

**Dispatch format for test work:** a request to a tester states
- **Unit** — the source file(s) or Java class(es) under test;
- **Behavior** — what must be guarded;
- **Kind** — repro, extension, or new coverage;
- **Ticket** — context only, never the unit of work or the file name.

Never dispatch "write tests for ETP-XXXX". The tester runs `make find-tests` itself.

Before writing or asking `tester-functional` to write a Playwright spec, the agent (and the coordinator) MUST read `docs/e2e-testing-guide.md` first; the canonical mocked-spec reference is `e2e/tests/flows/platform/row-quick-actions.mocked.spec.js`.


