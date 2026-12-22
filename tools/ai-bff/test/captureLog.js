/** Collect the JSON log lines written during a test (parsed), letting any other output through. */
export function captureLog(t) {
  const lines = [];
  for (const stream of [process.stdout, process.stderr]) {
    const original = stream.write;
    t.mock.method(stream, 'write', (chunk, ...rest) => {
      if (!String(chunk).startsWith('{"time"')) return original.call(stream, chunk, ...rest);
      lines.push(JSON.parse(String(chunk)));
      return true;
    });
  }
  return lines;
}

export const FAILURE_MESSAGES = ['chat request failed', 'model stream error', 'bad request'];
export const failures = lines => lines.filter(line => FAILURE_MESSAGES.includes(line.msg));
