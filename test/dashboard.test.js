import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { cut } from '../public/charts.js';
import { lookup, periodLabel } from '../public/lookup.js';
import { num, splice, toPoints, yearOnYear } from '../scripts/transform.js';
import { verify } from '../scripts/verify.js';

const read = async (f) => JSON.parse(await readFile(new URL(`../public/data/${f}.json`, import.meta.url), 'utf8'));
const data = await read('economy');
const insights = await read('insights');
const edit = (id, change) => { const s = structuredClone(insights.sections); change(s.find((x) => x.id === id)); return verify(data, s); };

test('missing values become null, not zero', () => {
  for (const v of ['-', '.', '', null, undefined, 'NA']) assert.equal(num(v), null);
  assert.equal(num('-5.2'), -5.2);
  assert.equal(num('1,234.5'), 1234.5);
});

test('conflicting rows for one period are an error', () => {
  assert.throws(() => toPoints([{ t: 'a', v: '1' }, { t: 'a', v: '2' }], (r) => r.t, 'v'), /Conflicting/);
});

test('splice prefers the newer series', () => {
  assert.deepEqual(splice([{ t: '1', v: 1 }, { t: '2', v: 2 }], [{ t: '2', v: 9 }]).map((p) => p.v), [1, 9]);
});

test('year-on-year change never crosses base years', () => {
  const p = (t, v, base) => ({ t, v, base });
  assert.deepEqual(yearOnYear([p('2024-01', 100, 'x'), p('2025-01', 110, 'x')]).map((q) => q.v), [10]);
  assert.equal(yearOnYear([p('2024-01', 100, 'x'), p('2025-01', 110, 'y')]).length, 0);
});

test('periods read correctly', () => {
  assert.equal(periodLabel('2026-11'), 'Nov 2026');
  assert.equal(periodLabel('2024-25'), '2024-25');
  assert.equal(periodLabel('2012-12'), 'Dec 2012');
  assert.equal(periodLabel('2026-27 Q2'), 'Q2 2026-27');
});

test('the 5-year view keeps exactly 5 years', () => {
  const count = (id) => cut(data.series[id].points, 5).filter((p) => !p.projection).length;
  assert.equal(count('gdp_growth'), 20);
  assert.equal(count('cpi_inflation'), 60);
  assert.equal(count('goods_exports'), 5);
  assert.equal(count('govt_debt'), 5);
});

test('published commentary passes the checker', () => assert.deepEqual(verify(data, insights.sections), []));

test('checker catches a wrong evidence value', () => {
  assert.match(edit('overview', (s) => { s.evidence[0].value = 8.9; })[0], /is 7.9, not 8.9/);
});
test('checker catches an uncited number in the text', () => {
  assert.match(edit('prices', (s) => { s.body += ' It may hit 9.5%.'; }).join(), /"9.5"/);
});
test('checker catches an uncited year', () => {
  assert.match(edit('jobs', (s) => { s.body += ' It was lower in 2009.'; }).join(), /"2009"/);
});
test('checker catches a wrong calculation', () => {
  assert.match(edit('states', (s) => { s.derived[0].value = 6.9; }).join(), /should be 5.68/);
});
test('checker catches a series that does not exist', () => {
  assert.equal(lookup(data, { series: 'made_up', t: '2025' }), null);
  assert.match(edit('trade', (s) => { s.evidence[0].series = 'made_up'; }).join(), /no data/);
});
