// Pure helpers that turn raw API rows into tidy {t, v, base} points.
// `t` sorts lexically: months "2026-11", fiscal quarters "2026-27 Q2", years "2024-25" or "2025".
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

export function num(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim().replace(/,/g, '');
  if (!/^-?\d*\.?\d+$/.test(text)) return null; // the API uses "-" and "." for missing
  return Number(text);
}

export function monthKey(row) {
  const m = MONTHS.indexOf(row.month) + 1;
  if (!m) throw new Error(`Unknown month: ${row.month}`);
  return `${row.year}-${String(m).padStart(2, '0')}`;
}

export const round = (v, dp = 2) => Math.round(v * 10 ** dp) / 10 ** dp;

export function toPoints(rows, key, value, base) {
  const seen = new Map();
  for (const row of rows) {
    const v = num(typeof value === 'function' ? value(row) : row[value]);
    if (v === null) continue;
    const t = key(row);
    if (seen.has(t) && seen.get(t).v !== v) {
      throw new Error(`Conflicting values for ${t}: ${seen.get(t).v} and ${v}. A filter is missing.`);
    }
    seen.set(t, base ? { t, v, base } : { t, v });
  }
  return [...seen.values()].sort((a, b) => a.t.localeCompare(b.t));
}

// Prefer the newer base-year series wherever it exists; use the older one before that.
export function splice(older, newer) {
  if (!newer.length) return older;
  return [...older.filter((p) => p.t < newer[0].t), ...newer];
}

// Year-on-year % change from an index. Never compares across base years.
export function yearOnYear(points) {
  const byT = new Map(points.map((p) => [p.t, p]));
  return points.flatMap((p) => {
    const [y, m] = p.t.split('-');
    const prev = byT.get(`${y - 1}-${m}`);
    return prev && prev.base === p.base ? [{ ...p, v: round((p.v / prev.v - 1) * 100) }] : [];
  });
}

const STATE_ALIASES = {
  'Andaman & N. Island': 'Andaman & Nicobar Islands',
  'Andaman and Nicobar Islands': 'Andaman & Nicobar Islands',
  'Andaman And Nicobar Islands': 'Andaman & Nicobar Islands',
  'Jammu And Kashmir': 'Jammu & Kashmir',
  'Jammu and Kashmir': 'Jammu & Kashmir',
  'NCT of Delhi': 'Delhi', 'NCT Of Delhi': 'Delhi', 'Delhi (NCT)': 'Delhi',
  'Dadra And Nagar Haveli And Daman And Diu': 'Dadra & Nagar Haveli & Daman & Diu',
  'The Dadra And Nagar Haveli And Daman And Diu': 'Dadra & Nagar Haveli & Daman & Diu',
};
export const stateName = (s) => STATE_ALIASES[s.trim()] ?? s.trim();
