import http from 'node:http';

/** Model double: answers each request with the next scripted step (a text or one tool call) and keeps what it was sent. */
export async function scriptedModel(script, verdict = false) {
  const requests = [];
  const checks = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      // The suggestion check (suggestionIntent.js) is the one call that is not streamed: answered apart, not scripted.
      if (body.stream !== true) {
        checks.push(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ id: 'c0', object: 'chat.completion', created: 0, model: body.model,
          choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({ asked: verdict }) }, finish_reason: 'stop' }] }));
      }
      requests.push(body);
      const step = script[requests.length - 1] || { text: 'ok' };
      const chunk = data => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 0, model: body.model, ...data })}\n\n`;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (step.toolCall) {
        res.write(chunk({ choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function', function: { name: step.toolCall.name, arguments: JSON.stringify(step.toolCall.args) } }] } }] }));
        res.write(chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }));
      } else {
        res.write(chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: step.text } }] }));
        res.write(chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }));
      }
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, requests, checks, baseURL: `http://127.0.0.1:${server.address().port}/v1` };
}
