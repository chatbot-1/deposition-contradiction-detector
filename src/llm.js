// The model's only job: propose candidate pairs with exact quotes. It does NOT classify or score.

const Anthropic = require('@anthropic-ai/sdk');
const { words, jaccard } = require('./text');
const { DEMO_RUNS } = require('./sample');

const MODEL = process.env.MODEL || 'claude-sonnet-5-5';

const SYSTEM = `You assist lawyers comparing two deposition transcripts of the same witness.
Find places where the witness's later statements MIGHT conflict with their earlier ones. Include borderline cases; a separate system decides what is a real contradiction.
For each candidate return:
- "topic": a few words
- "quote1": an EXACT, word-for-word excerpt from transcript 1
- "quote2": an EXACT, word-for-word excerpt from transcript 2
Rules: copy quotes exactly as written, one to two sentences each, answers only (not the lawyer's question). Do not classify, rate, score or explain.`;

// Structured output: the API guarantees the reply matches this shape. There is deliberately no
// confidence or type field, so the model has nowhere to put one.
const SCHEMA = {
  type: 'object',
  properties: {
    candidates: {
      type: 'array',
      items: {
        type: 'object',
        properties: { topic: { type: 'string' }, quote1: { type: 'string' }, quote2: { type: 'string' } },
        required: ['topic', 'quote1', 'quote2'],
        additionalProperties: false,
      },
    },
  },
  required: ['candidates'],
  additionalProperties: false,
};

// Accepts {"candidates": [...]} or a bare [...] (possibly wrapped in prose or code fences).
// Anything except topic/quote1/quote2 is dropped, so a model-supplied "confidence" can never leak through.
function parseCandidates(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    const start = text.indexOf('['), end = text.lastIndexOf(']');
    if (start < 0 || end < start) throw new Error('The model did not return a JSON list.');
    data = JSON.parse(text.slice(start, end + 1));
  }
  const arr = Array.isArray(data) ? data : data?.candidates;
  if (!Array.isArray(arr)) throw new Error('The model returned an unexpected format.');
  return arr
    .filter((x) => x && typeof x.quote1 === 'string' && typeof x.quote2 === 'string')
    .map((x) => ({ topic: typeof x.topic === 'string' ? x.topic : '', quote1: x.quote1, quote2: x.quote2 }));
}

let client;
const getClient = () => (client ??= new Anthropic({ timeout: 120_000, maxRetries: 2 })); // reads ANTHROPIC_API_KEY

async function askClaude(t1, t2) {
  let res;
  try {
    res = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 8000,
      system: SYSTEM,
      // Low effort: finding candidates is extraction, the judging happens in our code. Keeps cost down.
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      // If a safety classifier wrongly declines (deposition text can describe crimes), the API
      // retries on a fallback model inside the same call instead of failing.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [{ role: 'user', content: `<transcript_1>\n${t1}\n</transcript_1>\n\n<transcript_2>\n${t2}\n</transcript_2>` }],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new Error('Anthropic rejected the API key. Check ANTHROPIC_API_KEY in .env.');
    if (err instanceof Anthropic.RateLimitError) throw new Error('Anthropic rate limit reached. Wait a minute and try again.');
    if (err instanceof Anthropic.APIError && err.status) throw new Error(`Anthropic API error (${err.status}): ${err.error?.error?.message || err.message}`);
    throw new Error('Could not reach the Anthropic API. Check your internet connection.');
  }
  console.log(`  [claude] ${res.model}: ${res.usage.input_tokens} input + ${res.usage.output_tokens} output tokens`);
  if (res.stop_reason === 'refusal') throw new Error('The model declined to analyze these transcripts.');
  if (res.stop_reason === 'max_tokens') throw new Error('The model ran out of room before finishing. Try shorter transcripts.');
  return parseCandidates(res.content.filter((b) => b.type === 'text').map((b) => b.text).join(''));
}

// Merge candidates from several passes. Same pair = both quotes mostly overlap. `found` counts passes.
function merge(runs) {
  const groups = [];
  runs.forEach((cands, runIdx) => {
    for (const c of cands) {
      const t1 = words(c.quote1), t2 = words(c.quote2);
      let g = groups.find((x) => jaccard(x.t1, t1) >= 0.5 && jaccard(x.t2, t2) >= 0.5);
      if (!g) groups.push((g = { ...c, t1, t2, passes: new Set() }));
      g.passes.add(runIdx);
    }
  });
  return groups.map(({ topic, quote1, quote2, passes }) => ({ topic, quote1, quote2, found: passes.size, total: runs.length }));
}

// Three independent passes at the default sampling temperature, so they can disagree.
// How many passes found a pair feeds the "model agreement" part of the score.
async function liveCandidates(t1, t2, passes = 3) {
  const settled = await Promise.allSettled(Array.from({ length: passes }, () => askClaude(t1, t2)));
  const ok = settled.filter((s) => s.status === 'fulfilled').map((s) => s.value);
  if (!ok.length) throw new Error(settled[0].reason.message);
  return merge(ok);
}

const demoCandidates = () => merge(DEMO_RUNS);

module.exports = { liveCandidates, demoCandidates, merge, parseCandidates, MODEL };
