import { cut, drawBars, drawChart, format, h } from './charts.js';
import { STATE_FIELDS, lookup, periodLabel, resolve, unitOf } from './lookup.js';

const EXAMPLES = [
  'When was inflation last this high?',
  'Which state has the lowest unemployment?',
  'How has the trade gap changed since 2020-21?',
  'Is manufacturing growing faster than farming?',
];
const COLORS = ['var(--s1)', 'var(--s2)', 'var(--s3)'];

const HELP = {
  no_credentials: 'The chat needs access to Claude. In the project folder, create a file named .env containing ANTHROPIC_API_KEY=your-key, then restart the server. The rest of the dashboard works without it.',
  no_server: 'The chat is not available here. It needs the project server: run "npm start" and open http://localhost:4173.',
};

const signed = (v) => String(v).replace('-', '−');

export function figureRows(data, a) {
  return [
    ...a.evidence.map((e) => [`${e.label}, ${periodLabel(e.t)}`, format(lookup(data, e), unitOf(data, e.series))]),
    ...a.ranges.map((r) => {
      const span = r.series.startsWith('states:') ? 'all states with data' : `${periodLabel(r.from)} to ${periodLabel(r.to)}`;
      const at = r.op === 'average' ? '' : `: ${r.series.startsWith('states:') ? r.at : periodLabel(r.at)}`;
      return [`${r.label} (${r.op}, ${span}${at})`, format(r.value, unitOf(data, r.series))];
    }),
    ...a.derived.map((d) => [`${d.label} (calculated)`, signed(d.value) + (d.op === 'percent_change' ? '%' : '')]),
  ];
}

function answerChart(data, chart, lowestFirst) {
  if (!chart) return null;
  if (chart.kind === 'states') {
    const field = chart.ids[0], { label, unit } = STATE_FIELDS[field];
    const rows = data.states.filter((s) => s[field]).sort((a, b) => (b[field].v - a[field].v) * (lowestFirst ? -1 : 1))
      .map((s) => ({ name: s.name, v: s[field].v, detail: periodLabel(s[field].t) }));
    const box = h('div', { className: 'rows' });
    drawBars(box, { rows, unit });
    return { el: h('div', { className: 'card' }, h('h3', { textContent: `${label} by state` }), h('div', { className: 'scroll tall', tabIndex: 0 }, box)) };
  }
  const found = chart.ids.map((id) => resolve(data, id));
  const plot = h('div', { className: 'plot' });
  const legend = found.length > 1 ? h('div', { className: 'legend' }, ...found.map((s, i) => {
    const key = h('i'); key.style.background = COLORS[i];
    return h('span', {}, key, s.title);
  })) : null;
  const draw = () => drawChart(plot, { freq: found[0].freq, unit: found[0].unit,
    series: found.map((s, i) => ({ name: s.title, color: COLORS[i], points: cut(s.points, chart.years) })) });
  return { draw, el: h('div', { className: 'card' }, h('h3', { textContent: found.length > 1 ? 'Compared' : found[0].title }),
    h('p', { className: 'sub', textContent: found[0].unit === '%' ? 'Per cent' : found[0].unit }), legend, plot) };
}

// Returns { el, draw }: the section, and a function that redraws its charts after a resize.
export function askSection(data) {
  const history = [];
  const charts = [];
  let running = null;

  const log = h('div', { className: 'turns' });
  const live = h('p', { className: 'sub live' });
  live.setAttribute('role', 'status');
  const input = h('input', { id: 'q', type: 'text', maxLength: 400, autocomplete: 'off', required: true });
  const button = h('button', { type: 'submit', textContent: 'Ask' });
  const form = h('form', {}, h('label', { htmlFor: 'q', textContent: 'Ask about the data' }), h('div', { className: 'askrow' }, input, button));
  const examples = h('div', { className: 'examples' }, ...EXAMPLES.map((q) => {
    const b = h('button', { type: 'button', textContent: q });
    b.addEventListener('click', () => { if (!running) { input.value = q; form.requestSubmit(); } });
    return b;
  }));

  const busy = (on) => {
    button.textContent = on ? 'Stop' : 'Ask';
    button.type = on ? 'button' : 'submit'; // so Enter cannot stop a running question
    input.readOnly = on;
    examples.hidden = on || history.length > 0;
    live.textContent = on ? 'Reading the data and checking every number…' : '';
  };

  async function send(question) {
    const turn = h('div', { className: 'turn' }, h('p', { className: 'question', textContent: question }));
    log.append(turn);
    running = new AbortController();
    busy(true);
    try {
      let res;
      try {
        res = await fetch('/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ question, history }), signal: running.signal });
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        throw new Error(HELP.no_server);
      }
      const body = await res.json().catch(() => null);
      if (!body) throw new Error(HELP.no_server);
      if (!res.ok) throw new Error(HELP[body.error?.code] ?? body.error?.message ?? 'Something went wrong.');

      const facts = figureRows(data, body);
      const chart = answerChart(data, body.chart, body.ranges.some((r) => r.op === 'lowest'));
      turn.append(h('p', { className: 'answer', textContent: body.answer }));
      if (body.caution.trim()) turn.append(h('p', { className: 'caution', textContent: body.caution }));
      if (facts.length) {
        turn.append(h('details', {}, h('summary', { textContent: `${facts.length} ${facts.length === 1 ? 'figure' : 'figures'} checked against the data` }),
          h('ul', {}, ...facts.map(([k, v]) => h('li', {}, h('span', { textContent: k }), h('b', { textContent: v }))))));
      }
      if (chart) {
        turn.append(chart.el);
        if (chart.draw) { charts.push(chart.draw); chart.draw(); }
      }
      history.push({ question, answer: body.answer.slice(0, 3000) });
      if (history.length > 4) history.shift();
      input.value = '';
    } catch (err) {
      turn.append(h('p', { className: 'caution', textContent: err.name === 'AbortError' ? 'Stopped.' : err.message }));
    } finally {
      running = null;
      busy(false);
    }
  }

  button.addEventListener('click', (e) => {
    if (running) { e.preventDefault(); running.abort(); }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (running) return;
    const question = input.value.trim();
    if (question) send(question);
  });

  const el = h('section', { id: 'ask' }, h('div', { className: 'insight chat' },
    h('h2', { textContent: 'Ask a question' }),
    h('p', { className: 'caution', textContent: 'Claude answers from the data on this page. An answer appears only if its numbers match. The reasoning can still be wrong.' }),
    log, live, form, examples));
  return { el, draw: () => charts.forEach((f) => f()) };
}
