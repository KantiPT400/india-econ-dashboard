// A stand-in for the Claude API, so tests exercise the real SDK without a key or cost.
import { createServer } from 'node:http';
import Anthropic from '@anthropic-ai/sdk';

export async function fakeClaude(replies) {
  const requests = [];
  const queue = [...replies];
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const c of req) text += c;
    requests.push({ url: req.url, headers: req.headers, body: JSON.parse(text) });
    let reply = queue.length > 1 ? queue.shift() : queue[0];
    if (typeof reply === 'function') reply = reply(requests.at(-1).body);
    if (reply.hang) return; // never answers
    res.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(reply.status ? { type: 'error', error: { type: reply.type, message: reply.type } } : {
      id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_sequence: null, stop_details: null,
      stop_reason: reply.stop ?? 'end_turn', usage: { input_tokens: 10, output_tokens: 10 },
      content: reply.stop ? [] : [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'text', text: reply.raw ?? JSON.stringify(reply.json) }],
    }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const client = new Anthropic({ apiKey: 'test-only', baseURL: `http://127.0.0.1:${server.address().port}`, maxRetries: 0 });
  return { client, requests, close: () => { server.closeAllConnections(); server.close(); } };
}

export const answer = (over = {}) => ({
  answer: 'Consumer inflation was 6.2% in November 2026.', caution: '', derived: [], ranges: [],
  evidence: [{ label: 'Consumer inflation', series: 'cpi_inflation', t: '2026-11', value: 6.17 }],
  chart: { kind: 'series', ids: ['cpi_inflation'], years: 5 }, ...over,
});
