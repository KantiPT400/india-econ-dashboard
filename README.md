# India's economy in official numbers

A dashboard of official Indian economic data, with AI commentary that is rejected unless every number in it matches the source.

It covers growth, prices, trade, public finances, jobs, and all 36 states and union territories.

It also has a chat: ask a question in plain English and get a checked answer, with a chart where one helps.

## Run it

Needs Node 20 or later.

```
npm install
npm start          # http://localhost:4173
```

| Command | What it does |
| --- | --- |
| `npm run data` | Downloads the latest figures (a few seconds, no key needed) |
| `npm run insights` | Has Claude rewrite the commentary for the new data |
| `npm run check` | Checks the commentary against the data |
| `npm test` | Runs the tests |

The chat and `npm run insights` call the paid Claude API (model `claude-opus-5-6`, which needs 30-day data retention) and need credentials:

```
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

The key can also go in a file named `.env` in this folder, as `ANTHROPIC_API_KEY=...`. Git ignores that file. Restart the server after adding it. Everything else works without a key.

The first commentary was written by Claude in a Claude Code session, not by this script. It passed the same checker.

## How the AI part stays honest

Language models can state wrong numbers confidently. Here the model must return its sources along with its text:

1. **Evidence.** Each figure comes with a series, a period and an exact value.
2. **Calculations.** Each difference or ratio names its two inputs, and is recalculated.
3. **Ranges** (chat only). A claim that something is the highest, lowest or average is recomputed over the whole period, or over all states.
4. **Text scan.** Any number or year in the text that is not in the evidence is a failure.

If a check fails, the model gets the list of errors and tries again, up to three times. If it still fails, the old commentary stays, and the chat says it could not give a checked answer. See `scripts/verify.js`.

**What this does not catch:** wrong reasoning, a wrong direction ("rose" for "fell"), numbers spelled as words, or a correct number attached to the wrong claim. A list such as "the top 5 states" has its values checked, but not whether a state was left out. Read the commentary before publishing it.

## Data

| Source | Used for |
| --- | --- |
| [MoSPI eSankhyiki API](https://api.mospi.gov.in) | GDP, consumer and wholesale prices, industrial output, jobs, states |
| RBI Handbook of Statistics, via the same API | Goods trade, current account |
| [IMF World Economic Outlook](https://www.imf.org/external/datamapper/profile/IND) | Government debt and budget balance, with projections |

Things to know when reading the charts:

- **Base years change.** GDP, prices and industrial output moved to new base years. The charts use the new series where it exists and the old one before that, so small jumps at the join can come from the method. Growth rates are never calculated across two base years.
- **Some lockdown months are blank in the source:** consumer prices for April and May 2020, and industrial growth for April 2021. The charts show gaps.
- **State income and growth are missing** for Assam, Haryana, Nagaland, Ladakh, Lakshadweep, and Dadra & Nagar Haveli and Daman & Diu. The source has no figures for them.
- **Goods trade and the current account stop at 2024-25** in this source.
- **GST collections are not included.** The APIs used here do not provide them.

## Structure

```
scripts/fetch-data.js         download, check, write public/data/economy.json
scripts/transform.js          parsing, base-year joins, year-on-year change
scripts/claude.js             asks Claude, checks, retries with the errors
scripts/generate-insights.js  writes the commentary
scripts/ask.js                the chat's rules, prompt and answer format
scripts/serve.js              local server, keeps the key out of the browser
scripts/verify.js             the fact checker
public/                       the site: plain HTML, CSS and SVG, no framework
test/                         tests; the chat runs against a stand-in for Claude
```

`npm run data` writes nothing if any source fails or a value looks implausible, so a bad download cannot replace good data. `public/` can be hosted on any static host, but the chat needs the server. The server only accepts questions from its own page on this computer. Before putting the chat online, add sign-in or per-visitor limits, because every question costs money.
