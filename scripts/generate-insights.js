// Asks Claude to write the commentary, then rejects it unless every number checks out.
// Credentials: `ant auth login`, or set ANTHROPIC_API_KEY.
import { readFile, rename, writeFile } from 'node:fs/promises';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { askChecked, explain } from './claude.js';
import { SECTION_IDS, verify } from './verify.js';

const Ref = z.object({ series: z.string(), t: z.string() });
const Insights = z.object({
  sections: z.array(z.object({
    id: z.enum(SECTION_IDS),
    headline: z.string(),
    body: z.string(),
    caution: z.string(),
    evidence: z.array(z.object({ label: z.string(), series: z.string(), t: z.string(), value: z.number() })),
    derived: z.array(z.object({ label: z.string(), op: z.enum(['a_minus_b', 'a_over_b', 'percent_change']), a: Ref, b: Ref, value: z.number() })),
  })),
});

const SYSTEM = `You write the commentary on a public dashboard of Indian economic data. Readers are curious non-economists.

Write one section for each id: ${SECTION_IDS.join(', ')}. "overview" ties the others together.
- headline: one sentence stating the main finding, at most 14 words.
- body: 2 to 4 short sentences on what changed and why it matters. Explain any technical term.
- caution: 1 or 2 sentences on what the figures do not show, such as a low base a year earlier, a method change, or missing data. If you suggest a cause, say it is a possibility.

Every number in the text is machine-checked:
- Use digits, and list each data point you use in "evidence" with its exact value, period and series id from the data.
- Put any difference or ratio you calculate in "derived". "percent_change" is from b to a. Do not state other calculated numbers.
- Series ids are the keys under "series", or "sector:<name>", or "state:<name>:<field>".
- Use only the data provided. Give no forecasts of your own and no investment advice.`;

const data = JSON.parse(await readFile('public/data/economy.json', 'utf8'));
const keep = { month: 36, quarter: 16, year: 15 };
const compact = {
  fetchedAt: data.fetchedAt,
  series: Object.fromEntries(Object.entries(data.series).map(([id, s]) => [id, {
    title: s.title, unit: s.unit, note: s.note,
    points: s.points.slice(-keep[s.freq]).map((p) => [p.t, p.v, ...(p.projection ? ['projection'] : [])]),
  }])),
  sectors: Object.fromEntries(data.sectors.map((s) => [s.name, s.points.slice(-8).map((p) => [p.t, p.v])])),
  states: data.states,
};

try {
  const { output, model } = await askChecked({
    client: new Anthropic(),
    system: SYSTEM,
    messages: [{ role: 'user', content: `<data>\n${JSON.stringify(compact)}\n</data>\n\nWrite the commentary.` }],
    schema: Insights,
    check: ({ sections }) => verify(data, sections),
    onAttempt: (n, problems, usage) => console.log(`Attempt ${n}: ${problems.length} problem(s), ${usage.input_tokens} tokens in, ${usage.output_tokens} out`),
  });
  const out = { author: `Claude (${model})`, writtenAt: new Date().toISOString().slice(0, 10), dataFetchedAt: data.fetchedAt, sections: output.sections };
  await writeFile('public/data/insights.json.tmp', JSON.stringify(out, null, 1));
  await rename('public/data/insights.json.tmp', 'public/data/insights.json');
  console.log('Wrote public/data/insights.json');
} catch (err) {
  console.error(`${explain(err)[1]}\nThe existing commentary was left unchanged. Details: ${err.message}`);
  process.exitCode = 1;
}
