import { cut, drawBars, drawChart, format, h, hideTip } from './charts.js';
import { STATE_FIELDS, lookup, periodLabel, unitOf } from './lookup.js';
import { askSection } from './ask.js';

const SECTOR_NAMES = {
  'Agriculture, Livestock, Forestry and Fishing': 'Farming, forestry, fishing',
  'Mining and Quarrying': 'Mining',
  'Electricity, Gas, Water Supply & Other Utility Services': 'Utilities',
  'Trade, Hotels, Transport, Communication & Services Related to Broadcasting': 'Trade, hotels, transport, telecom',
  'Financial, Real Estate & Professional Services': 'Finance, property, professional',
  'Public Administration, Defence & Other Services': 'Government and other services',
};
const COLORS = ['var(--s1)', 'var(--s2)', 'var(--s3)'];

const CHARTS = {
  growth: [
    { title: 'Real GDP growth', sub: 'Change from the same quarter a year earlier', ids: ['gdp_growth'], type: 'column' },
    { sectors: true },
    { title: 'Industrial production growth', sub: 'Factories, mines and utilities, change from a year earlier', ids: ['iip_growth'], wide: true },
  ],
  prices: [{ title: 'Inflation: shops, food and wholesale', sub: 'Change from a year earlier', ids: ['cpi_inflation', 'food_inflation', 'wpi_inflation'], wide: true }],
  trade: [
    { title: 'Exports and imports, share of GDP', sub: 'Goods and services, by quarter', ids: ['exports_gdp', 'imports_gdp'] },
    { title: 'Goods trade', sub: 'US$ billion, by fiscal year', ids: ['goods_exports', 'goods_imports'] },
    { title: 'Current account balance', sub: 'Share of GDP. Below zero, India pays out more than it earns abroad', ids: ['current_account'], type: 'column', wide: true },
  ],
  finances: [
    { title: 'Government debt', sub: 'Share of GDP, centre and states. Dotted part is the IMF projection', ids: ['govt_debt'] },
    { title: 'Government budget balance', sub: 'Share of GDP, centre and states. Pale bars are IMF projections', ids: ['govt_balance'], type: 'column' },
  ],
  jobs: [
    { title: 'Unemployment', sub: 'Share of the labour force, by month', ids: ['unemployment', 'youth_unemployment'] },
    { title: 'People in the labour force', sub: 'Share of those aged 15 and over', ids: ['women_lfpr', 'men_lfpr'], whole: true }, // only 7 yearly points
  ],
  states: [{ states: true }],
};

const TILES = [
  { id: 'gdp_growth', back: 4, up: true }, { id: 'cpi_inflation', back: 12, up: false },
  { id: 'iip_growth', back: 12, up: true }, { id: 'unemployment', back: 12, up: false },
  { id: 'govt_debt', back: 1, up: false },
];

const redraws = [];
let data;
let years = 5;

function table(head, rows) {
  return h('div', { className: 'scroll', tabIndex: 0 }, h('table', {},
    h('thead', {}, h('tr', {}, ...head.map((c) => h('th', { scope: 'col', textContent: c })))),
    h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((c) => h('td', { textContent: c })))))));
}

function sourceLine(series, whole) {
  const el = h('details', {}, h('summary', { textContent: 'Table, source and notes' }));
  const body = h('div');
  el.append(body);
  const fill = () => {
    if (!el.open) return;
    const view = series.map((s) => (whole ? s.points : cut(s.points, years)));
    const periods = [...new Set(view.flatMap((p) => p.map((x) => x.t)))].sort().reverse();
    const at = view.map((p) => new Map(p.map((x) => [x.t, x])));
    const byNote = Map.groupBy(series.filter((s) => s.note), (s) => s.note);
    const notes = [...byNote].map(([note, of]) => (byNote.size > 1 ? `${of.map((s) => s.title).join(' and ')}: ${note}` : note));
    const sources = [...new Map(series.map((s) => [s.source.name, s.source])).values()];
    const links = sources.flatMap((x, i) => [i ? '; ' : '', h('a', { href: x.url, textContent: x.name, target: '_blank', rel: 'noopener' })]);
    body.replaceChildren(
      table(['Period', ...series.map((s) => s.title)], periods.map((t) => [
        periodLabel(t) + (at.some((m) => m.get(t)?.projection) ? ' (projection)' : ''),
        ...at.map((m) => format(m.get(t)?.v, series[0].unit))])),
      h('p', {}, 'Source: ', ...links, '.'), ...notes.map((n) => h('p', { textContent: n })));
  };
  el.addEventListener('toggle', fill);
  redraws.push(fill);
  return el;
}

function seriesCard(def) {
  const series = def.ids.map((id) => data.series[id]);
  const plot = h('div', { className: 'plot' });
  const legend = series.length > 1 ? h('div', { className: 'legend' }, ...series.map((s, i) => {
    const key = h('i'); key.style.background = COLORS[i];
    return h('span', {}, key, s.title);
  })) : null;
  redraws.push(() => drawChart(plot, { type: def.type, freq: series[0].freq, unit: series[0].unit,
    series: series.map((s, i) => ({ name: s.title, color: COLORS[i], points: def.whole ? s.points : cut(s.points, years) })) }));
  return h('div', { className: `card${def.wide ? ' wide' : ''}` },
    h('h3', { textContent: def.title }), h('p', { className: 'sub', textContent: def.sub }), legend, plot, sourceLine(series, def.whole));
}

function sectorCard() {
  const latest = data.sectors[0].points.at(-1).t;
  const rows = data.sectors.map((s) => ({ name: SECTOR_NAMES[s.name] ?? s.name, v: s.points.at(-1).v,
    detail: `against ${format(s.points.at(-5).v, '%')} a year earlier` })).sort((a, b) => b.v - a.v);
  const box = h('div', { className: 'rows' });
  drawBars(box, { rows, unit: '%' });
  const { source } = data.series.gdp_growth;
  return h('div', { className: 'card' }, h('h3', { textContent: 'Growth by sector' }),
    h('p', { className: 'sub', textContent: `Real output, ${periodLabel(latest)}, change from a year earlier` }), box,
    h('details', {}, h('summary', { textContent: 'Table, source and notes' }),
      table(['Sector', periodLabel(latest), 'Year earlier'], data.sectors.map((s) => [s.name, format(s.points.at(-1).v, '%'), format(s.points.at(-5).v, '%')])),
      h('p', {}, 'Source: ', h('a', { href: source.url, textContent: source.name, target: '_blank', rel: 'noopener' }), '. Always shows the latest quarter.')));
}

function stateCard() {
  const box = h('div', { className: 'rows states' }), sub = h('p', { className: 'sub' }), from = h('p', { className: 'sub' });
  const origin = { inflation: 'cpi_inflation', income: 'gdp_growth', growth: 'gdp_growth', unemployment: 'unemployment', women_lfpr: 'women_lfpr' };
  const pick = h('select', { id: 'metric' }, ...Object.entries(STATE_FIELDS).map(([k, f]) => h('option', { value: k, textContent: f.label })));
  const draw = () => {
    const field = pick.value, { unit } = STATE_FIELDS[field];
    const have = data.states.filter((s) => s[field]).sort((a, b) => b[field].v - a[field].v);
    const missing = data.states.filter((s) => !s[field]).map((s) => s.name);
    const periods = [...new Set(have.map((s) => s[field].t))].sort();
    box.style.gridTemplateRows = `repeat(${Math.ceil(have.length / 2)}, auto)`;
    drawBars(box, { unit, rows: have.map((s) => ({ name: s.name, v: s[field].v, detail: periodLabel(s[field].t) })) });
    const extra = { income: ' Net state domestic product per person, at current prices.', growth: ' Real gross state domestic product.',
      unemployment: ' Age 15 and over, usual status.', women_lfpr: ' Age 15 and over, usual status.', inflation: ' Change from a year earlier.' }[field];
    sub.textContent = `${periods.map(periodLabel).join(' or ')}, latest available for each.${extra}${missing.length ? ` Not in the source: ${missing.join(', ')}.` : ''}`;
  };
  const link = () => {
    const { source } = data.series[origin[pick.value]];
    from.replaceChildren('Source: ', h('a', { href: source.url, textContent: source.name, target: '_blank', rel: 'noopener' }));
  };
  pick.addEventListener('change', () => { draw(); link(); });
  link();
  draw();
  return h('div', { className: 'card wide' }, h('h3', {}, h('label', { htmlFor: 'metric', textContent: 'Compare states and union territories' })), sub, pick, box, from);
}

function insightBlock(item) {
  const facts = item.evidence.map((e) => h('li', {}, h('span', { textContent: `${e.label}, ${periodLabel(e.t)}` }),
    h('b', { textContent: format(lookup(data, e), unitOf(data, e.series)) })));
  const sums = item.derived.map((d) => h('li', {}, h('span', { textContent: `${d.label} (calculated)` }), h('b', { textContent: String(d.value).replace('-', '−') })));
  return h('div', { className: 'insight' }, h('h2', { textContent: item.headline }), h('p', { textContent: item.body }),
    h('p', { className: 'caution', textContent: item.caution }),
    h('details', {}, h('summary', { textContent: 'Figures behind this' }), h('ul', {}, ...facts, ...sums)));
}

function tile({ id, back, up }) {
  const s = data.series[id], pts = s.points.filter((p) => !p.projection), now = pts.at(-1), then = pts.at(-1 - back);
  const diff = Math.round((now.v - then.v) * 10) / 10;
  const word = diff === 0 ? 'Unchanged' : `${diff > 0 ? '▲ Up' : '▼ Down'} ${Math.abs(diff).toFixed(1)} points`;
  const tone = diff === 0 ? '' : (diff > 0) === up ? 'good' : 'bad';
  return h('div', { className: 'tile' }, h('div', { className: 'k', textContent: s.title }), h('div', { className: 'n', textContent: format(now.v, s.unit) }),
    h('div', { className: 'd' }, h('span', { className: tone, textContent: word }), ` on a year earlier. ${periodLabel(now.t)}${s.unit.includes('GDP') ? ', share of GDP' : ''}`));
}

async function load(name) {
  const res = await fetch(`data/${name}.json`);
  if (!res.ok) throw new Error(`${name}.json: HTTP ${res.status}`);
  return res.json();
}

try {
  let insights;
  [data, insights] = await Promise.all([load('economy'), load('insights')]);
  const by = Object.fromEntries(insights.sections.map((s) => [s.id, s]));
  document.getElementById('lede').textContent = by.overview.headline;
  const top = h('div', { className: 'insight' }, h('p', { textContent: by.overview.body }), h('p', { className: 'caution', textContent: by.overview.caution }));
  const main = document.getElementById('main');
  const ask = askSection(data);
  main.replaceChildren(h('div', { className: 'tiles' }, ...TILES.map(tile)), top, ask.el,
    ...Object.entries(CHARTS).map(([id, defs]) => h('section', { id }, insightBlock(by[id]),
      h('div', { className: 'grid' }, ...defs.map((d) => (d.sectors ? sectorCard() : d.states ? stateCard() : seriesCard(d)))))));
  const stale = insights.dataFetchedAt !== data.fetchedAt ? ` The data has been refreshed since, on ${data.fetchedAt}, so the text may lag the charts.` : '';
  document.getElementById('foot').append(
    h('p', { textContent: `Data downloaded ${data.fetchedAt} from MoSPI, RBI and IMF public sources. Fiscal years run April to March, so Q2 2026-27 is July to September 2026.` }),
    h('p', { textContent: `Commentary written by ${insights.author} on ${insights.writtenAt}. Every figure in it is checked against the data; the interpretation is the model's own and is not financial advice.${stale}` }));
  const draw = () => { hideTip(); redraws.forEach((f) => f()); ask.draw(); };
  draw();
  document.getElementById('range').addEventListener('change', (e) => { years = Number(e.target.value); draw(); });
  let wait;
  new ResizeObserver(() => { clearTimeout(wait); wait = setTimeout(draw, 80); }).observe(main);
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
} catch (err) {
  document.getElementById('status')?.replaceChildren(`Could not load the data (${err.message}). Run "npm run data", then "npm start".`);
  throw err;
}
