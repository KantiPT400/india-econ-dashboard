import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { test } from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import { describe as describeData, readRequest, safeChart } from '../scripts/ask.js';
import { createApp } from '../scripts/serve.js';
import { verifyClaims } from '../scripts/verify.js';
import { answer, fakeClaude } from '../test-support/fake-claude.js';

const data = JSON.parse(await readFile(new URL('./fixture.json', import.meta.url), 'utf8'));
const check = (text, over = {}, asked = '') => verifyClaims(data, { text, evidence: [], derived: [], ranges: [], ...over }, asked);

// Runs the app with stand-in replies and posts to it. Uses node:http so Origin and Host can be set.
async function withApp(replies, run, makeClient) {
  const fake = await fakeClaude(replies);
  const app = createApp({ makeClient: makeClient ?? (() => fake.client), log: () => {} });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const { port } = app.address();
  const post = (body, headers = {}, onReq) => new Promise((resolve, reject) => {
    const req = http.request({ port, host: '127.0.0.1', path: '/api/ask', method: 'POST',
      headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}`, ...headers } }, async (res) => {
      let text = '';
      for await (const c of res) text += c;
      resolve({ status: res.statusCode, body: JSON.parse(text) });
    });
    req.on('error', reject);
    req.end(typeof body === 'string' ? body : JSON.stringify(body));
    onReq?.(req);
  });
  try { await run(post, fake); } finally { fake.close(); app.closeAllConnections(); app.close(); }
}
const Q = { question: 'What is inflation now?' };

test('a correct answer is returned after one call', () => withApp([{ json: answer() }], async (post, fake) => {
  const { status, body } = await post(Q);
  assert.equal(status, 200);
  assert.match(body.answer, /6.2%/);
  assert.deepEqual(body.chart, { kind: 'series', ids: ['cpi_inflation'], years: 5 });
  const sent = fake.requests[0].body;
  assert.equal(sent.model, 'claude-opus-5-6');
  assert.equal(sent.output_config.format.type, 'json_schema');
  assert.equal(sent.system[1].cache_control.type, 'ephemeral');
  assert.match(fake.requests[0].headers['anthropic-beta'], /server-side-fallback/);
}));

test('a wrong number is sent back, and only the corrected answer is shown', () =>
  withApp([{ json: answer({ answer: 'Inflation was 9.9% in November 2026.' }) }, { json: answer() }], async (post, fake) => {
    const { body } = await post(Q);
    assert.match(body.answer, /6.2%/);
    assert.equal(body.attempts, 2);
    const thread = fake.requests[1].body.messages;
    assert.deepEqual(thread.map((m) => m.role), ['user', 'assistant', 'user']);
    assert.deepEqual(Object.keys(thread[1].content[1]).sort(), ['text', 'type']); // replayed unchanged
    assert.match(thread[2].content, /"9.9" in the text/);
  }));

test('an answer that never passes is withheld', () => withApp([{ json: answer({ answer: 'It is 9.9%.' }) }], async (post, fake) => {
  const { status, body } = await post(Q);
  assert.equal(status, 422);
  assert.equal(body.error.code, 'unverified');
  assert.doesNotMatch(JSON.stringify(body), /9\.9/);
  assert.equal(fake.requests.length, 3);
}));

test('cut-off and badly formed replies are discarded and retried', () =>
  withApp([{ stop: 'schema_enforcement_failed' }, { raw: '{"answer": "hal' }, { json: answer() }], async (post, fake) => {
    assert.equal((await post(Q)).status, 200);
    assert.deepEqual(fake.requests.map((r) => r.body.messages.length), [1, 1, 1]);
  }));

test('failures give a clear code', async () => {
  for (const [reply, code] of [[{ stop: 'refusal' }, 'declined'], [{ status: 401, type: 'authentication_error' }, 'no_credentials'], [{ status: 429, type: 'rate_limit_error' }, 'busy']]) {
    await withApp([reply], async (post) => assert.equal((await post(Q)).body.error.code, code));
  }
  await withApp([{}], async (post) => assert.equal((await post(Q)).body.error.code, 'no_credentials'),
    () => new Anthropic({ apiKey: null, authToken: null, credentials: null, baseURL: 'http://127.0.0.1:9' }));
});

test('other websites cannot use the key', () => withApp([{ json: answer() }], async (post, fake) => {
  assert.equal((await post(Q, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post(Q, { origin: 'http://evil.example', host: 'evil.example' })).status, 403);
  assert.equal((await post(Q, { 'content-type': 'text/plain' })).status, 403);
  assert.equal((await post('{bad')).status, 400);
  assert.equal((await post({ question: 'x'.repeat(401) })).status, 400);
  assert.equal(fake.requests.length, 0);
}));

test('Stop cancels the request and frees the slot', () => withApp([{ hang: true }, { hang: true }, { json: answer() }], async (post, fake) => {
  const reqs = [];
  const pending = [post(Q, {}, (r) => reqs.push(r)), post(Q, {}, (r) => reqs.push(r))].map((p) => p.catch(() => 'stopped'));
  while (fake.requests.length < 2) await new Promise((r) => setTimeout(r, 10));
  assert.equal((await post(Q)).status, 429); // two at a time
  reqs.forEach((r) => r.destroy());
  await Promise.all(pending);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await post(Q)).status, 200);
}));

test('follow-ups carry earlier turns, limited to four', () => {
  const turn = { question: 'a?', answer: 'b' };
  assert.equal(readRequest({ question: ' hi ', history: Array(9).fill(turn) }).history.length, 4);
  assert.equal(readRequest({ question: 'hi', history: [{ question: 5 }] }), null);
  assert.equal(readRequest({ question: '  ' }), null);
});

test('highest, lowest and average are recomputed', () => {
  const r = (over) => ({ ranges: [{ label: 'x', op: 'highest', series: 'gdp_growth', from: '2024-25 Q1', to: '2026-27 Q2', at: '2025-26 Q4', value: 8.6, ...over }] });
  assert.deepEqual(check('Growth peaked at 8.6% in 2025-26.', r()), []);
  assert.match(check('', r({ at: '2026-27 Q2', value: 7.9 }))[0], /highest is 8.6 at 2025-26 Q4/);
  assert.match(check('', r({ from: '1999-00 Q1' }))[0], /no data/);
  assert.deepEqual(check('Average 7.6%.', r({ op: 'average', at: '', value: 7.6 })), []);
  const s = (at, value) => ({ ranges: [{ label: 'x', op: 'lowest', series: 'states:unemployment', from: '', to: '', at, value }] });
  assert.deepEqual(check('Gujarat has the lowest, 0.9%.', s('Gujarat', 0.9)), []);
  assert.equal(check('', s('Bihar', 0.9)).length, 1);
});

test('percentage change is recomputed, including its direction', () => {
  const d = (value) => ({ derived: [{ label: 'x', op: 'percent_change', a: { series: 'goods_imports', t: '2024-25' }, b: { series: 'goods_imports', t: '2023-24' }, value }] });
  assert.deepEqual(check('Imports rose 6.2%.', d(6.2)), []);
  assert.equal(check('', d(-6.2)).length, 1);
});

test('ordinary wording is not mistaken for a claim', () => {
  assert.deepEqual(check('Over the past 5 years, people aged 15 to 29 and those 15+ differ. The data does not reach 1950.', {}, 'What about 1950?'), []);
  assert.equal(check('The data does not reach 1950.').length, 1);
  assert.equal(check('It rose past 5.5%.').length, 1);
  assert.equal(check('Prices rose 50%.').length, 1);
});

test('misleading or unknown charts are dropped', () => {
  const c = (kind, ...ids) => safeChart(data, { kind, ids, years: 5 });
  assert.ok(c('series', 'sector:Manufacturing', 'gdp_growth'));
  assert.equal(c('series', 'cpi_inflation', 'gdp_growth'), null); // months with quarters
  assert.equal(c('series', 'goods_exports', 'govt_debt'), null); // dollars with % of GDP
  assert.equal(c('series', '__proto__'), null);
  assert.ok(c('states', 'income'));
  assert.equal(c('states', 'constructor'), null);
});

test('the prompt holds every series, sector and state', () => {
  const text = describeData(data);
  for (const id of [...Object.keys(data.series), ...data.sectors.map((s) => s.name), ...data.states.map((s) => s.name)]) assert.ok(text.includes(id), id);
  assert.match(text, /2031: 75.1\*/);
});
