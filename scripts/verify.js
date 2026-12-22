// Checks AI-written text against the official data. Returns a list of problems.
//  1. Each evidence item must match the data exactly.
//  2. Each derived figure must equal the calculation it claims.
//  3. Each range claim (highest, lowest, average) is recomputed over its whole range.
//  4. Each number in the text must be one of those figures (or a year they cover).
import { STATE_FIELDS, lookup, resolve } from '../public/lookup.js';

export const SECTION_IDS = ['overview', 'growth', 'prices', 'trade', 'finances', 'jobs', 'states'];

const decimals = (s) => s.split('.')[1]?.length ?? 0;
const matches = (token, value) => Math.abs(Math.abs(value) - Number(token)) <= 0.5 * 10 ** -decimals(token) + 1e-9;
const agrees = (claimed, actual) => matches(String(Math.abs(claimed)), actual)
  && (Math.sign(claimed) === Math.sign(actual) || claimed === 0);

const OPS = {
  a_minus_b: (a, b) => a - b,
  a_over_b: (a, b) => a / b,
  percent_change: (a, b) => (a / b - 1) * 100, // from b to a
};

// Points a range claim covers: a series between two periods, or all states for one field.
function rangePoints(data, r) {
  if (r.series.startsWith('states:')) {
    const field = r.series.slice(7);
    if (!Object.hasOwn(STATE_FIELDS, field)) return [];
    return data.states.filter((s) => s[field]).map((s) => ({ at: s.name, v: s[field].v, t: s[field].t }));
  }
  const points = resolve(data, r.series)?.points ?? [];
  // Both ends must exist, so a claim cannot quietly cover less than it says.
  if (![r.from, r.to].every((t) => points.some((p) => p.t === t))) return [];
  return points.filter((p) => p.t >= r.from && p.t <= r.to && !p.projection).map((p) => ({ at: p.t, v: p.v, t: p.t }));
}

const yearsOf = (t) => {
  const y = Number(t.slice(0, 4));
  return Number.isInteger(y) && y > 0 ? [y, ...(/^\d{4}-\d\d/.test(t) ? [y + 1] : [])] : [];
};

export function verifyClaims(data, { text, evidence, derived, ranges = [] }, askedText = '') {
  const problems = [];
  const allowed = [];
  const years = new Set((askedText.match(/\b(19|20)\d{2}\b/g) ?? []).map(Number));
  const cover = (...ts) => ts.flatMap(yearsOf).forEach((y) => years.add(y));

  for (const e of evidence) {
    const actual = lookup(data, e);
    if (actual === null) problems.push(`no data for ${e.series} at ${e.t}`);
    else if (actual !== e.value) problems.push(`${e.series} at ${e.t} is ${actual}, not ${e.value}`);
    allowed.push(e.value);
    cover(e.t);
  }
  for (const d of derived) {
    const a = lookup(data, d.a), b = lookup(data, d.b);
    if (a === null || b === null) { problems.push(`"${d.label}" uses data that does not exist`); continue; }
    const actual = OPS[d.op](a, b);
    if (!Number.isFinite(actual) || !agrees(d.value, actual)) problems.push(`"${d.label}" should be ${actual.toFixed(2)}, not ${d.value}`);
    allowed.push(d.value);
    cover(d.a.t, d.b.t);
  }
  for (const r of ranges) {
    const points = rangePoints(data, r);
    if (!points.length) { problems.push(`"${r.label}": no data for ${r.series} from ${r.from} to ${r.to}`); continue; }
    if (r.op === 'average') {
      const mean = points.reduce((n, p) => n + p.v, 0) / points.length;
      if (!agrees(r.value, mean)) problems.push(`"${r.label}" should be ${mean.toFixed(2)}, not ${r.value}`);
    } else {
      const best = Math[r.op === 'highest' ? 'max' : 'min'](...points.map((p) => p.v));
      const where = points.filter((p) => p.v === best).map((p) => p.at);
      if (r.value !== best || !where.includes(r.at)) problems.push(`"${r.label}": the ${r.op} is ${best} at ${where.join(', ')}, not ${r.value} at ${r.at || '(blank)'}`);
    }
    allowed.push(r.value);
    cover(...points.map((p) => p.t));
  }

  const plain = text
    .replace(/\bQ[1-4]\b/g, ' ')
    .replace(/\bage[ds]? \d+( (to|and) (\d+|over|above))?/gi, ' ')
    .replace(/\b15( to |-|–)29\b|\b15( and (over|above|older)|\+)/gi, ' ')
    .replace(/\b(last|past|previous|top|bottom) \d+\b(?![.%])/gi, ' ')
    .replace(/(\d),(?=\d)/g, '$1');
  for (const [token] of plain.matchAll(/\b\d{4}-\d{2}\b|\d+(\.\d+)?/g)) {
    const isYear = /^(19|20)\d{2}(-\d{2})?$/.test(token);
    if (isYear && years.has(Number(token.slice(0, 4)))) continue;
    if (!token.includes('-') && allowed.some((v) => matches(token, v))) continue;
    problems.push(`"${token}" in the text is not backed by any evidence`);
  }
  return problems;
}

export function verify(data, sections) {
  const ids = sections.map((s) => s.id);
  return [
    ...SECTION_IDS.filter((id) => ids.filter((x) => x === id).length !== 1).map((id) => `Section "${id}" must appear exactly once`),
    ...sections.flatMap((s) => verifyClaims(data, { ...s, text: [s.headline, s.body, s.caution].join(' ') }).map((p) => `${s.id}: ${p}`)),
  ];
}
