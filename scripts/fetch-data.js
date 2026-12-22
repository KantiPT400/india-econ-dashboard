// Downloads every series, checks it, and writes public/data/economy.json.
// If any series fails or looks wrong, nothing is written, so the last good file survives.
import { mkdir, writeFile, rename } from 'node:fs/promises';
import { monthKey, num, round, splice, stateName, toPoints, yearOnYear } from './transform.js';

const MOSPI = 'https://api.mospi.gov.in/api/';
const IMF = 'https://www.imf.org/external/datamapper/api/v1/';
const MAX_PARALLEL = 6;
const PAGE = 200; // API maximum

let active = 0;
const waiting = [];
async function getJson(url, tries = 3) {
  if (active >= MAX_PARALLEL) await new Promise((r) => waiting.push(r)); // slot is handed over
  else active++;
  try {
    for (let i = 1; ; i++) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (err) {
        if (i === tries) throw new Error(`${url}: ${err.message}`);
        await new Promise((r) => setTimeout(r, 500 * i));
      }
    }
  } finally {
    const next = waiting.shift();
    if (next) next(); else active--;
  }
}

async function mospi(path, params, size = PAGE) {
  const url = (page) => `${MOSPI}${path}?${new URLSearchParams({ ...params, limit: size, page, Format: 'JSON' })}`;
  const first = await getJson(url(1));
  if (!first.data?.length) throw new Error(`No rows from ${path} ${JSON.stringify(params)}`);
  const pages = first.meta_data?.totalPages ?? 1;
  const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, i) => getJson(url(i + 2))));
  const rows = [first, ...rest].flatMap((r) => r.data ?? []);
  const expected = first.meta_data?.totalRecords;
  if (expected && rows.length !== expected) throw new Error(`${path}: got ${rows.length} of ${expected} rows`);
  return rows;
}

const nas = (base_year, frequency_code, indicator_code, extra) =>
  mospi('nas/getNASData', { base_year, series: 'Current', frequency_code, indicator_code, ...extra });
const cpi12 = (group) => mospi('cpi/getCPIIndex',
  { base_year: 2012, series: 'Current', state_code: 99, sector_code: 3, ...group });
const rbi = (sub_indicator_code) => mospi('rbi/getRbiRecords', { sub_indicator_code });
const wpi = (base_year) => mospi('wpi/getWpiRecords', { base_year, major_group_code: 1000000000 });
const iip = (base_year) => mospi('iip/getIipData', { base_year, frequency: 'Monthly', type: 'General' });
const PERSON = { gender_code: 3, sector_code: 3, age_code: 1 };
const plfs = (params) => mospi('plfs/getData', { ...PERSON, ...params });
const allReligions = (r) => (r.religion ?? 'all') === 'all' && (r.socialGroup ?? 'all') === 'all'
  && (r.General_Education ?? 'all') === 'all';

const quarter = (r) => `${r.year} ${r.quarter}`;
const year = (r) => String(r.year).replace('PLFS ', '');
const FEMALE = { gender_code: 2 };
const STATE_YEAR = 'PLFS 2025';
const calendar = { frequency_code: 1, year_type_code: 2, year: STATE_YEAR, weekly_status_code: 1 };
const farmYear = { frequency_code: 1, indicator_code: 1, year_type_code: 1, state_code: 99, weekly_status_code: 1 };

const jobs = {
  gdpNew: nas('2022-23', 2, 22), gdpOld: nas('2011-12', 2, 22),
  gva: nas('2022-23', 2, 21),
  gdpLevel: nas('2022-23', 2, 5), exp: nas('2022-23', 2, 14), imp: nas('2022-23', 2, 15),
  cpiNew: mospi('cpi/getCPIData', { base_year: 2024, series: 'Current', state_code: 1, sector_code: 3, division_code: '0,1' }, 100),
  cpiOld: cpi12({ group_code: 0 }), foodOld: cpi12({ group_code: 1, subgroup_code: 1.99 }),
  wpiNew: wpi('2022-23'), wpiOld: wpi('2011-12'),
  iipNew: iip('2022-23'), iipOld: iip('2011-12'),
  trade: rbi(16), bop: rbi(22),
  debt: getJson(`${IMF}GGXWDG_NGDP`), balance: getJson(`${IMF}GGXCNL_NGDP`),
  ur: plfs({ frequency_code: 3, indicator_code: 3 }),
  urYouth: plfs({ frequency_code: 3, indicator_code: 3, age_code: 2 }),
  lfprF: plfs({ ...farmYear, ...FEMALE }), lfprM: plfs({ ...farmYear, gender_code: 1 }),
  stUr: plfs({ ...calendar, indicator_code: 3 }), stLfprF: plfs({ ...calendar, indicator_code: 1, ...FEMALE }),
  stIncome: nas('2011-12', 1, 25), stGrowth: nas('2011-12', 1, 26),
};
const started = Date.now();
const names = Object.keys(jobs);
const settled = await Promise.allSettled(Object.values(jobs));
const failed = settled.flatMap((s, i) => (s.status === 'rejected' ? [`${names[i]}: ${s.reason.message}`] : []));
if (failed.length) {
  console.error(`Nothing written. ${failed.length} source(s) failed:\n  ${failed.join('\n  ')}`);
  process.exit(1);
}
const raw = Object.fromEntries(settled.map((s, i) => [names[i], s.value]));

// State inflation needs the latest CPI month, which we only know now.
const latestCpi = toPoints(raw.cpiNew.filter((r) => r.division === 'CPI (General)'), monthKey, 'inflation').at(-1).t;
const [cy, cm] = latestCpi.split('-').map(Number);
const stCpi = await mospi('cpi/getCPIData',
  { base_year: 2024, series: 'Current', year: cy, month_code: cm, sector_code: 3, division_code: 0 }, 100);

const NAS_URL = 'https://esankhyiki.mospi.gov.in/macroindicators?product=nas';
const src = {
  nas: { name: 'MoSPI National Accounts', url: NAS_URL },
  cpi: { name: 'MoSPI Consumer Price Index', url: 'https://esankhyiki.mospi.gov.in/macroindicators?product=cpi' },
  wpi: { name: 'DPIIT Wholesale Price Index, via MoSPI', url: 'https://esankhyiki.mospi.gov.in/macroindicators?product=wpi' },
  iip: { name: 'MoSPI Index of Industrial Production', url: 'https://esankhyiki.mospi.gov.in/macroindicators?product=iip' },
  rbi: { name: 'RBI Handbook of Statistics, via MoSPI', url: 'https://esankhyiki.mospi.gov.in/macroindicators?product=rbi' },
  plfs: { name: 'MoSPI Periodic Labour Force Survey', url: 'https://esankhyiki.mospi.gov.in/macroindicators?product=plfs' },
  imf: { name: 'IMF World Economic Outlook', url: 'https://www.imf.org/external/datamapper/profile/IND' },
};

const headline = (r) => r.division === 'CPI (General)';
const food = (r) => r.division === 'Food and beverages' && !r.group;
const share = (rows) => {
  const gdp = new Map(raw.gdpLevel.map((r) => [quarter(r), num(r.current_price)]));
  return toPoints(rows, quarter, (r) => round((num(r.current_price) / gdp.get(quarter(r))) * 100));
};
const usdBn = (trade) => toPoints(raw.trade.filter((r) => r.category === 'Total' && r.trade === trade),
  year, (r) => (num(r.value) === null ? null : round(num(r.value) / 1000, 1)));
const bopRow = (cat) => toPoints(raw.bop.filter((r) => r.trade_category === cat), year, 'value');
const THIS_YEAR = new Date().getFullYear();
const imf = (json) => {
  const [ind] = Object.values(json.values);
  return Object.entries(ind.IND).map(([t, v]) => ({ t, v, ...(Number(t) >= THIS_YEAR ? { projection: true } : {}) }));
};
const spliceNote = (when, extra = '') => `Uses the older base-year series before ${when} and the newer one after, so small jumps there can come from the method.${extra}`;

const series = {
  gdp_growth: { title: 'Real GDP growth', unit: '%', freq: 'quarter', source: src.nas,
    note: spliceNote('2023-24', ' Growth is against the same quarter a year earlier.'),
    points: splice(toPoints(raw.gdpOld, quarter, 'constant_price', '2011-12'), toPoints(raw.gdpNew, quarter, 'constant_price', '2022-23')) },
  cpi_inflation: { title: 'Consumer inflation', unit: '%', freq: 'month', source: src.cpi, note: spliceNote('January 2026', ' No figures for April and May 2020, during the lockdown.'),
    points: splice(toPoints(raw.cpiOld, monthKey, 'inflation', '2012'), toPoints(raw.cpiNew.filter(headline), monthKey, 'inflation', '2024')) },
  food_inflation: { title: 'Food and beverages inflation', unit: '%', freq: 'month', source: src.cpi, note: spliceNote('January 2026', ' No figures for April and May 2020, during the lockdown.'),
    points: splice(toPoints(raw.foodOld, monthKey, 'inflation', '2012'), toPoints(raw.cpiNew.filter(food), monthKey, 'inflation', '2024')) },
  wpi_inflation: { title: 'Wholesale inflation', unit: '%', freq: 'month', source: src.wpi, note: 'Calculated here from the published index, always within one base year.',
    points: splice(yearOnYear(toPoints(raw.wpiOld, monthKey, 'index_value', '2011-12')), yearOnYear(toPoints(raw.wpiNew, monthKey, 'index_value', '2022-23'))) },
  iip_growth: { title: 'Industrial production growth', unit: '%', freq: 'month', source: src.iip, note: spliceNote('April 2023', ' The source gives no April 2021 growth rate, because it would compare with the 2020 lockdown.'),
    points: splice(toPoints(raw.iipOld, monthKey, 'growth_rate', '2011-12'), toPoints(raw.iipNew, monthKey, 'growth_rate', '2022-23')) },
  exports_gdp: { title: 'Exports', unit: '% of GDP', freq: 'quarter', source: src.nas, note: 'Goods and services, at current prices.', points: share(raw.exp) },
  imports_gdp: { title: 'Imports', unit: '% of GDP', freq: 'quarter', source: src.nas, note: 'Goods and services, at current prices.', points: share(raw.imp) },
  goods_exports: { title: 'Goods exports', unit: 'US$ bn', freq: 'year', source: src.rbi, points: usdBn('Exports') },
  goods_imports: { title: 'Goods imports', unit: 'US$ bn', freq: 'year', source: src.rbi, points: usdBn('Imports') },
  current_account: { title: 'Current account balance', unit: '% of GDP', freq: 'year', source: src.rbi, note: 'Negative means a deficit.', points: bopRow('CAD/ GDP') },
  govt_debt: { title: 'Government debt', unit: '% of GDP', freq: 'year', source: src.imf, note: 'Centre and states combined. 2025 means fiscal year 2025-26.', points: imf(raw.debt) },
  govt_balance: { title: 'Government budget balance', unit: '% of GDP', freq: 'year', source: src.imf, note: 'Centre and states combined. Negative means a deficit. 2025 means fiscal year 2025-26.', points: imf(raw.balance) },
  unemployment: { title: 'Unemployment, age 15+', unit: '%', freq: 'month', source: src.plfs, note: 'Status in the week before the survey. Not seasonally adjusted.', points: toPoints(raw.ur, monthKey, 'value') },
  youth_unemployment: { title: 'Unemployment, age 15-29', unit: '%', freq: 'month', source: src.plfs, note: 'Status in the week before the survey. Not seasonally adjusted.', points: toPoints(raw.urYouth, monthKey, 'value') },
  women_lfpr: { title: 'Women in the labour force', unit: '%', freq: 'year', source: src.plfs, note: 'Age 15+, usual status, July to June survey years.', points: toPoints(raw.lfprF.filter(allReligions), year, 'value') },
  men_lfpr: { title: 'Men in the labour force', unit: '%', freq: 'year', source: src.plfs, note: 'Age 15+, usual status, July to June survey years.', points: toPoints(raw.lfprM.filter(allReligions), year, 'value') },
};

const gvaPoints = (industry) => toPoints(raw.gva.filter((r) => r.industry === industry), quarter, 'constant_price');
const sectors = [...new Set(raw.gva.map((r) => r.industry))].filter((i) => i !== 'Total Gross Value Added')
  .map((name) => { const p = gvaPoints(name); return { name, points: p }; });

const states = {};
const put = (rows, field, value, when) => {
  for (const r of rows) {
    const v = num(r[value]);
    const name = stateName(r.state);
    if (v === null || name === 'All India') continue;
    const s = (states[name] ??= { name });
    if (!s[field] || when(r) > s[field].t) s[field] = { t: when(r), v };
  }
};
put(stCpi, 'inflation', 'inflation', () => latestCpi);
put(raw.stUr.filter(allReligions), 'unemployment', 'value', year);
put(raw.stLfprF.filter(allReligions), 'women_lfpr', 'value', year);
put(raw.stIncome, 'income', 'current_price', year);
put(raw.stGrowth, 'growth', 'constant_price', year);

// Sanity checks: plausible ranges and enough history.
const problems = [];
for (const [id, s] of Object.entries(series)) {
  if (s.points.length < 5) problems.push(`${id}: only ${s.points.length} points`);
  const limit = s.unit === 'US$ bn' ? 5000 : 200;
  for (const p of s.points) if (!Number.isFinite(p.v) || Math.abs(p.v) > limit) problems.push(`${id} ${p.t}: ${p.v}`);
}
if (Object.keys(states).length > 37) problems.push(`Too many states, names not matched: ${Object.keys(states).sort().join(', ')}`);
if (sectors.length !== 8) problems.push(`Expected 8 sectors, got ${sectors.length}`);
if (problems.length) { console.error(`Nothing written. Checks failed:\n  ${problems.join('\n  ')}`); process.exit(1); }

const out = { fetchedAt: new Date().toISOString().slice(0, 10), series, sectors,
  states: Object.values(states).sort((a, b) => a.name.localeCompare(b.name)) };
await mkdir('public/data', { recursive: true });
await writeFile('public/data/economy.json.tmp', JSON.stringify(out, null, 1));
await rename('public/data/economy.json.tmp', 'public/data/economy.json');
console.log(`Wrote public/data/economy.json in ${((Date.now() - started) / 1000).toFixed(1)}s`);
for (const [id, s] of Object.entries(series)) {
  const a = s.points[0], z = s.points.filter((p) => !p.projection).at(-1);
  console.log(`  ${id.padEnd(20)} ${String(s.points.length).padStart(4)} points  ${a.t} to ${z.t}  latest ${z.v} ${s.unit}`);
}
console.log(`  ${out.states.length} states and union territories`);
