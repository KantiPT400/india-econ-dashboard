import { periodLabel } from './lookup.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, text) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
};
export const h = (tag, props = {}, ...kids) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.filter((k) => k !== null && k !== undefined));
  return el;
};

export function format(v, unit = '') {
  if (v === null || v === undefined) return 'No data';
  if (unit.startsWith('₹')) return `₹${v.toLocaleString('en-IN')}`;
  const n = v.toLocaleString('en-IN', { maximumFractionDigits: 1, minimumFractionDigits: unit.startsWith('%') ? 1 : 0 }).replace('-', '−');
  if (unit.startsWith('US$')) return `$${n} bn`;
  return unit.startsWith('%') ? `${n}%` : n;
}

const tip = () => document.getElementById('tip');
export function showTip(x, y, title, rows) {
  const el = tip();
  el.replaceChildren(h('div', { className: 't', textContent: title }), ...rows.map((r) => {
    const key = h('i'); key.style.background = r.color;
    return h('div', {}, key, h('b', { textContent: r.value }), h('span', { textContent: r.name }));
  }));
  el.hidden = false;
  const box = el.getBoundingClientRect();
  el.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - box.width - 8))}px`;
  el.style.top = `${y - box.height - 12 < 8 ? y + 16 : y - box.height - 12}px`;
}
export const hideTip = () => { tip().hidden = true; };

function ticks(min, max, count = 4) {
  const raw = (max - min || 1) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const out = [];
  for (let v = Math.floor(min / step) * step; v < max + step * 0.999; v += step) out.push(Number(v.toFixed(6)));
  return out;
}

const startYear = (t) => Number(t.slice(0, 4));

// Every period between first and last, so missing months show as gaps.
function timeline(series, freq) {
  const all = [...new Set(series.flatMap((s) => s.points.map((p) => p.t)))].sort();
  if (freq !== 'month' || !all.length) return all;
  const out = [];
  let [y, m] = all[0].split('-').map(Number);
  for (;;) {
    const t = `${y}-${String(m).padStart(2, '0')}`;
    out.push(t);
    if (t >= all.at(-1)) return out;
    if (++m > 12) { m = 1; y++; }
  }
}

export function cut(points, years) {
  const last = points.filter((p) => !p.projection).at(-1).t;
  return points.filter((p) => comparable(p.t) > comparable(last) - years);
}
// "2024-25" (fiscal year) and "2024" compare by start year; months and quarters by position in the year.
function comparable(t) {
  const y = startYear(t);
  const q = /Q(\d)/.exec(t);
  if (q) return y + (q[1] - 1) / 4;
  const m = /^\d{4}-(\d{2})$/.exec(t);
  return m && periodLabel(t) !== t ? y + (m[1] - 1) / 12 : y;
}

function xLabels(domain, freq, width) {
  const starts = domain.map((t, i) => ({ t, i })).filter(({ t }) =>
    freq === 'month' ? t.endsWith('-01') : freq === 'quarter' ? t.endsWith('Q1') : true);
  const list = starts.length >= 2 ? starts : domain.map((t, i) => ({ t, i }));
  const room = freq === 'quarter' || /^\d{4}-\d\d$/.test(list[0]?.t ?? '') ? 64 : 48;
  const every = Math.max(1, Math.ceil((list.length * room) / width));
  return list.filter((_, k) => k % every === 0).map(({ t, i }) => ({
    i, text: starts.length < 2 ? periodLabel(t) : freq === 'month' ? t.slice(0, 4) : t.split(' ')[0],
  }));
}

// type: "line" or "column" (column takes one series)
export function drawChart(box, { series, freq, unit, type = 'line' }) {
  const width = box.clientWidth, height = 230;
  if (!width) return;
  const pad = { l: 40, r: type === 'line' ? 50 : 8, t: 14, b: 24 };
  const iw = width - pad.l - pad.r, ih = height - pad.t - pad.b;
  const domain = timeline(series, freq);
  const maps = series.map((s) => new Map(s.points.map((p) => [p.t, p])));
  const values = series.flatMap((s) => s.points.map((p) => p.v));
  let lo = Math.min(...values), hi = Math.max(...values);
  if (type === 'column') { lo = Math.min(0, lo); hi = Math.max(0, hi); }
  const ys = ticks(lo, hi);
  const y0 = ys[0], y1 = ys.at(-1);
  const slot = iw / domain.length;
  const X = (i) => pad.l + (type === 'column' ? slot * (i + 0.5) : domain.length > 1 ? (iw * i) / (domain.length - 1) : iw / 2);
  const Y = (v) => pad.t + ih * (1 - (v - y0) / (y1 - y0));

  const root = svg('svg', { viewBox: `0 0 ${width} ${height}`, height, tabindex: 0, role: 'img',
    'aria-label': `${series.map((s) => s.name).join(' and ')}, ${periodLabel(domain[0])} to ${periodLabel(domain.at(-1))}. Use arrow keys to read values.` });
  for (const v of ys) {
    root.append(svg('line', { x1: pad.l, x2: width - pad.r, y1: Y(v), y2: Y(v), stroke: v === 0 ? 'var(--axis)' : 'var(--grid)' }));
    root.append(svg('text', { x: pad.l - 8, y: Y(v) + 4, 'text-anchor': 'end' }, v.toLocaleString('en-IN').replace('-', '−')));
  }
  for (const { i, text } of xLabels(domain, freq, iw)) {
    root.append(svg('text', { x: X(i), y: height - 6, 'text-anchor': 'middle' }, text));
  }
  const cross = svg('line', { y1: pad.t, y2: pad.t + ih, stroke: 'var(--axis)', visibility: 'hidden' });
  root.append(cross);

  const bars = [];
  if (type === 'column') {
    const w = Math.max(1, Math.min(24, slot - 2)), r = Math.min(4, w / 2);
    domain.forEach((t, i) => {
      const p = maps[0].get(t);
      if (!p) return;
      const x = X(i) - w / 2, a = Y(0), b = Y(p.v), k = Math.min(r, Math.abs(a - b)), s = p.v >= 0 ? 1 : -1;
      const bar = svg('path', { fill: series[0].color, opacity: p.projection ? 0.4 : 1,
        d: `M${x},${a}V${b + s * k}Q${x},${b} ${x + k},${b}H${x + w - k}Q${x + w},${b} ${x + w},${b + s * k}V${a}Z` });
      bars[i] = bar;
      root.append(bar);
    });
  } else {
    const ends = [];
    series.forEach((s, k) => {
      const path = (keep) => {
        let d = '', pen = false;
        domain.forEach((t, i) => {
          const p = maps[k].get(t);
          if (!p || !keep(p, maps[k].get(domain[i + 1]))) { pen = false; return; }
          d += `${pen ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.v).toFixed(1)}`;
          pen = true;
        });
        return d;
      };
      const line = { fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
      root.append(svg('path', { ...line, d: path((p) => !p.projection) }));
      const future = path((p, next) => p.projection || next?.projection);
      if (future) root.append(svg('path', { ...line, 'stroke-dasharray': '2 5', d: future }));
      const last = s.points.filter((p) => !p.projection).at(-1);
      ends.push({ x: X(domain.indexOf(last.t)), y: Y(last.v), v: last.v, color: s.color });
    });
    for (const e of ends) {
      root.append(svg('circle', { cx: e.x, cy: e.y, r: 4, fill: e.color, stroke: 'var(--surface)', 'stroke-width': 2 }));
      // Skip end labels that would overlap; the legend, tooltip and table still carry them.
      const clear = ends.every((o) => o === e || Math.abs(o.y - e.y) >= 15);
      if (clear) root.append(svg('text', { class: 'end', x: e.x + 8, y: e.y + (e.x < width - pad.r - 4 ? -8 : 4) }, format(e.v, unit)));
    }
  }

  let at = -1;
  const select = (i) => {
    bars[at]?.setAttribute('opacity', maps[0].get(domain[at])?.projection ? 0.4 : 1);
    at = i;
    if (i < 0) { cross.setAttribute('visibility', 'hidden'); hideTip(); return; }
    if (type === 'column') bars[i]?.setAttribute('opacity', 0.7);
    else { cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i)); cross.setAttribute('visibility', 'visible'); }
    const t = domain[i], rect = root.getBoundingClientRect();
    const projected = maps.some((m) => m.get(t)?.projection);
    const top = Math.min(...maps.map((m) => (m.get(t) ? Y(m.get(t).v) : pad.t + ih)));
    showTip(rect.left + X(i), rect.top + top, periodLabel(t) + (projected ? ' (projection)' : ''),
      series.map((s, k) => ({ name: s.name, color: s.color, value: format(maps[k].get(t)?.v, unit) })));
  };
  root.addEventListener('pointermove', (e) => {
    const x = e.clientX - root.getBoundingClientRect().left - pad.l;
    const i = type === 'column' ? Math.floor(x / slot) : Math.round((x / iw) * (domain.length - 1));
    select(Math.max(0, Math.min(domain.length - 1, i)));
  });
  root.addEventListener('pointerleave', () => select(-1));
  root.addEventListener('blur', () => select(-1));
  root.addEventListener('keydown', (e) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!move) return;
    e.preventDefault();
    select(at < 0 ? domain.length - 1 : Math.max(0, Math.min(domain.length - 1, at + move)));
  });
  box.replaceChildren(root);
}

export function drawBars(box, { rows, unit }) {
  const max = Math.max(0, ...rows.map((r) => r.v)), min = Math.min(0, ...rows.map((r) => r.v));
  const room = unit.startsWith('₹') ? 0.64 : 0.74; // leave space for the value beside the longest bar
  const zero = ((0 - min) / (max - min)) * room * 100 + (min < 0 ? 16 : 0);
  const scale = (v) => (Math.abs(v) / (max - min)) * (min < 0 ? room - 0.16 : room) * 100;
  box.replaceChildren(...rows.map((r) => {
    const w = scale(r.v), fill = h('div', { className: 'fill' }), val = h('div', { className: 'val', textContent: format(r.v, unit) });
    fill.style.cssText = r.v >= 0 ? `left:${zero}%;width:${w}%;border-radius:0 4px 4px 0` : `right:${100 - zero}%;width:${w}%;border-radius:4px 0 0 4px`;
    val.style.cssText = r.v >= 0 ? `left:calc(${zero + w}% + 6px)` : `right:calc(${100 - zero + w}% + 6px)`;
    const row = h('div', { className: 'row', tabIndex: 0 }, h('div', { textContent: r.name }), h('div', { className: 'track' }, fill, val));
    const show = (x, y) => showTip(x, y, r.name, [{ color: 'var(--s1)', value: format(r.v, unit), name: r.detail }]);
    row.addEventListener('pointermove', (e) => show(e.clientX, e.clientY));
    row.addEventListener('focus', () => { const b = row.getBoundingClientRect(); show(b.left + b.width / 2, b.top); });
    row.addEventListener('pointerleave', hideTip);
    row.addEventListener('blur', hideTip);
    return row;
  }));
}
