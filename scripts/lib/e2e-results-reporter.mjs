// node:test reporter for the public API e2e suite (scripts/public-api-e2e-ci.mjs): one JSON line
// per test that ran (suites left out), with the file it lives in. node's JUnit reporter does not
// say which file a test came from, and the retry needs it: a file is the unit that is run again.
//
// Loaded through NODE_OPTIONS (--test-reporter=<this file> --test-reporter-destination=<jsonl>).
// Each line: { file, path, name, status: pass|fail|skip|todo, durationMs, message?, details? }.
// `path` lists the enclosing describe() names. A failure outside any test (an import that throws,
// a failing top-level hook) is reported by node as a test named after the file: it is a line too.

const MAX_MESSAGE = 2_000;
const MAX_DETAILS = 8_000;

function describeError(error) {
  const cause = error?.cause ?? error;
  const message = String(cause?.message ?? cause ?? 'failed').slice(0, MAX_MESSAGE);
  const details = String(cause?.stack ?? message).slice(0, MAX_DETAILS);
  return { message, details };
}

export default async function* e2eResultsReporter(source) {
  // Enclosing names by nesting level, per file: events of different files can interleave.
  const stacks = new Map();
  for await (const event of source) {
    const { type, data } = event;
    if (type !== 'test:start' && type !== 'test:pass' && type !== 'test:fail') continue;
    const file = data.file ?? '';
    const stack = stacks.get(file) ?? [];
    stacks.set(file, stack);
    if (type === 'test:start') {
      stack.length = data.nesting;
      stack[data.nesting] = data.name;
      continue;
    }
    if (data.details?.type === 'suite') continue;
    let status = type === 'test:pass' ? 'pass' : 'fail';
    if (data.skip) status = 'skip';
    else if (data.todo) status = 'todo';
    const line = {
      file,
      path: stack.slice(0, data.nesting),
      name: data.name,
      status,
      durationMs: Math.round(data.details?.duration_ms ?? 0),
    };
    if (status === 'fail') Object.assign(line, describeError(data.details?.error));
    yield `${JSON.stringify(line)}\n`;
  }
}
