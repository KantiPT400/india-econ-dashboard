import { readFile } from 'node:fs/promises';
import { verify } from './verify.js';

const read = async (f) => JSON.parse(await readFile(`public/data/${f}.json`, 'utf8'));
const [data, insights] = await Promise.all([read('economy'), read('insights')]);
const problems = verify(data, insights.sections);
if (problems.length) { console.error(`${problems.length} problem(s):\n  ${problems.join('\n  ')}`); process.exit(1); }
const count = insights.sections.reduce((n, s) => n + s.evidence.length + s.derived.length, 0);
console.log(`All ${count} cited figures match the data, and no uncited numbers were found.`);
