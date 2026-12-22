// Finds the official value behind a reference. Shared by the page and the insight checker.
//   { series: "gdp_growth", t: "2026-27 Q2" }
//   { series: "sector:Manufacturing", t: "2026-27 Q2" }
//   { series: "state:Bihar:income", t: "2025-26" }
export function lookup(data, { series, t }) {
  if (series.startsWith('state:')) {
    const [, name, field] = series.split(':');
    const cell = data.states.find((s) => s.name === name)?.[field];
    return cell && cell.t === t ? cell.v : null;
  }
  return resolve(data, series)?.points.find((p) => p.t === t)?.v ?? null;
}

// The full record behind a series or sector id, or null.
export function resolve(data, id) {
  if (id.startsWith('sector:')) {
    const sector = data.sectors.find((s) => s.name === id.slice(7));
    return sector ? { title: sector.name, unit: '%', freq: 'quarter', source: data.series.gdp_growth.source, points: sector.points } : null;
  }
  return Object.hasOwn(data.series, id) ? data.series[id] : null;
}

export const unitOf = (data, id) => (/^states?:/.test(id) ? STATE_FIELDS[id.split(':').at(-1)]?.unit : resolve(data, id)?.unit) ?? '';

export const STATE_FIELDS = {
  inflation: { label: 'Consumer inflation', unit: '%' },
  income: { label: 'Income per person', unit: '₹ a year' },
  growth: { label: 'Economic growth', unit: '%' },
  unemployment: { label: 'Unemployment', unit: '%' },
  women_lfpr: { label: 'Women in the labour force', unit: '%' },
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function periodLabel(t) {
  const month = /^(\d{4})-(\d{2})$/.exec(t);
  // "2024-25" is a fiscal year, "2024-11" a month: a fiscal year always ends one year later.
  // Only 2001-2011 is ambiguous ("2010-11"); monthly series here start in 2012, so those are fiscal.
  if (month && Number(month[2]) !== (Number(month[1]) + 1) % 100) return `${MONTHS[month[2] - 1]} ${month[1]}`;
  const quarter = /^(\S+) (Q\d)$/.exec(t);
  return quarter ? `${quarter[2]} ${quarter[1]}` : t;
}
