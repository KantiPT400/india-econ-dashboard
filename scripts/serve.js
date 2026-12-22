// Serves public/ and answers POST /api/ask. The Claude key stays on this side.
import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { answerQuestion, readRequest } from './ask.js';
import { explain } from './claude.js';

const root = fileURLToPath(new URL('../public', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const MAX_BODY = 32_000;
const MAX_ACTIVE = 2;

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};
const fail = (res, status, code, message) => json(res, status, { error: { code, message } });

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return null; }
}

export function createApp({ makeClient = () => new Anthropic(), log = console.log } = {}) {
  let active = 0;

  async function ask(req, res) {
    if (req.method !== 'POST') return fail(res, 405, 'method', 'Use POST.');
    // Other websites must not be able to spend this key: only this page may ask.
    const { origin, host } = req.headers;
    const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host ?? '');
    if (!local || origin !== `http://${host}` || !/^application\/json\b/.test(req.headers['content-type'] ?? '')) {
      return fail(res, 403, 'forbidden', 'Questions can only come from the dashboard itself.');
    }
    const input = readRequest(await readBody(req));
    if (!input) return fail(res, 400, 'bad_request', 'Ask a question of up to 400 characters.');
    if (active >= MAX_ACTIVE) return fail(res, 429, 'busy', 'Other questions are still being answered. Try again in a moment.');

    active++;
    const stop = new AbortController();
    res.on('close', () => { if (!res.writableEnded) stop.abort(); }); // the visitor pressed Stop
    try {
      const data = JSON.parse(await readFile(join(root, 'data/economy.json'), 'utf8'));
      const reply = await answerQuestion({ client: makeClient(), data, ...input, signal: stop.signal,
        onAttempt: (n, problems, u) => log(`ask: attempt ${n}, ${problems.length} problem(s), tokens: ${u.input_tokens} new, ${u.cache_read_input_tokens ?? 0} cached, ${u.output_tokens} out`) });
      json(res, 200, reply);
    } catch (err) {
      if (stop.signal.aborted) return;
      const [code, message] = explain(err);
      log(`ask failed (${code}): ${err.message}`);
      fail(res, code === 'busy' ? 429 : code === 'unverified' || code === 'declined' ? 422 : 502, code, message);
    } finally {
      active--;
    }
  }

  return createServer(async (req, res) => {
    let path;
    try { path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { return fail(res, 400, 'bad_request', 'Bad address.'); }
    if (path === '/api/ask') return ask(req, res).catch(() => { if (!res.headersSent) fail(res, 400, 'bad_request', 'Could not read the request.'); });
    try {
      const file = normalize(join(root, path === '/' ? 'index.html' : path));
      if (!file.startsWith(root + sep)) throw new Error('outside public');
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': `${types[extname(file)] ?? 'application/octet-stream'}; charset=utf-8`, 'cache-control': 'no-cache' });
      res.end(body);
    } catch {
      res.writeHead(404).end('Not found');
    }
  });
}

if (process.argv[1] && await realpath(process.argv[1]) === await realpath(fileURLToPath(import.meta.url))) {
  const port = Number(process.env.PORT ?? 4173);
  createApp().listen(port, '127.0.0.1', () => console.log(`Dashboard: http://localhost:${port}`));
}
