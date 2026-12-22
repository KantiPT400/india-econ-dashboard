// Shared by the commentary script and the chat: ask Claude, check the answer, and
// send the errors back until it passes or attempts run out.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';

export const MODEL = 'claude-opus-5-6';

try { process.loadEnvFile(new URL('../.env', import.meta.url)); } catch { /* .env is optional */ }

export class Unverified extends Error {}
export class Declined extends Error {}

export async function askChecked({ client, system, messages, schema, check, effort = 'medium', attempts = 3, options, onAttempt }) {
  const format = betaZodOutputFormat(schema);
  const thread = [...messages];
  let problems = [];
  for (let attempt = 1; attempt <= attempts; attempt++) {
    // create(), not parse(): the stop reason has to be read before the JSON is trusted.
    const res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default', // if a safety classifier wrongly declines, another Claude model answers
      system,
      messages: thread,
      output_config: { effort, format: { type: 'json_schema', schema: format.schema } },
    }, options);
    if (res.stop_reason === 'refusal') throw new Declined('Claude declined this request');
    if (res.stop_reason !== 'end_turn') { // cut short or wrong shape: discard it and resend
      problems = [`no usable answer (${res.stop_reason})`];
      onAttempt?.(attempt, problems, res.usage);
      continue;
    }
    let output;
    try {
      output = format.parse(res.content.filter((b) => b.type === 'text').at(-1).text);
    } catch {
      problems = ['the answer was not in the expected format'];
      onAttempt?.(attempt, problems, res.usage);
      continue;
    }
    problems = check(output);
    onAttempt?.(attempt, problems, res.usage);
    if (!problems.length) return { output, model: res.model, attempts: attempt };
    thread.push({ role: 'assistant', content: res.content },
      { role: 'user', content: `The checker rejected this:\n- ${problems.join('\n- ')}\n\nReturn the complete answer again with these fixed.` });
  }
  throw new Unverified(problems.join('; '));
}

// A short code and a plain message for anything that can go wrong.
export function explain(err) {
  if (err instanceof Unverified) return ['unverified', 'The answer had numbers that did not match the data, so it is not shown. Try asking in a different way.'];
  if (err instanceof Declined) return ['declined', 'Claude declined to answer that question.'];
  if (/resolve authentication/.test(err.message)) return ['no_credentials', 'No Claude credentials found. Run "ant auth login" or set ANTHROPIC_API_KEY.'];
  if (err instanceof Anthropic.AuthenticationError) return ['no_credentials', 'Claude rejected the credentials. Run "ant auth login" or check ANTHROPIC_API_KEY.'];
  if (err instanceof Anthropic.PaymentRequiredError || /credit balance/.test(err.message)) return ['no_credits', 'This Claude account has no API credits left. Add some in the Claude Console.'];
  if (err instanceof Anthropic.RateLimitError) return ['busy', 'Claude is rate limiting requests. Wait a minute and try again.'];
  if (err instanceof Anthropic.APIConnectionError) return ['offline', 'Could not reach Claude. Check the internet connection.'];
  if (err instanceof Anthropic.APIError) return ['api_error', `Claude returned an error (${err.status ?? 'unknown'}). Try again shortly.`];
  return ['error', 'Something went wrong while answering.'];
}
