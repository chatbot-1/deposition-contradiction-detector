const test = require('node:test');
const assert = require('node:assert');
const { analyze } = require('../src/analyze');
const { evaluate } = require('../src/classify');
const { parseBlocks } = require('../src/text');
const { parseTimes, hedgesIn } = require('../src/signals');
const { merge } = require('../src/llm');
const { T1: SAMPLE1, T2: SAMPLE2 } = require('../src/sample');

const all = (r) => [...r.findings.direct, ...r.findings.inferential];
const find = (r, rule) => all(r).find((f) => f.rule === rule);
const scores = (f) => f.confidence.parts.map((p) => p.points);

test('sample: direct contradictions are classified direct', async () => {
  const r = await analyze(SAMPLE1, SAMPLE2, 'demo');
  assert.deepStrictEqual(r.findings.direct.map((f) => f.rule).sort(), ['R1', 'R2']);
});

test('sample: inferential contradictions are classified inferential', async () => {
  const r = await analyze(SAMPLE1, SAMPLE2, 'demo');
  assert.deepStrictEqual(r.findings.inferential.map((f) => f.rule).sort(), ['R3', 'R4', 'T1']);
});

test('sample: pizza vs groceries is filtered because the witness reconciled it', async () => {
  const r = await analyze(SAMPLE1, SAMPLE2, 'demo');
  const rec = r.filtered.find((f) => f.kind === 'reconciled');
  assert.ok(rec && /pizza/.test(rec.quote1));
});

test('sample: an invented quote is thrown out, not shown as a finding', async () => {
  const r = await analyze(SAMPLE1, SAMPLE2, 'demo');
  assert.ok(r.filtered.some((f) => f.kind === 'invalid_quote'));
  assert.strictEqual(all(r).length, 5);
});

test('confidence: every number is reproducible by hand (golden values)', async () => {
  const r = await analyze(SAMPLE1, SAMPLE2, 'demo');
  // [quote accuracy, conflict strength, witness certainty, model agreement]
  assert.deepStrictEqual(scores(find(r, 'R1')), [25, 40, 5, 15]);    // 3 hedges in the later quote
  assert.deepStrictEqual(scores(find(r, 'R2')), [25, 36, 15, 15]);   // strength 0.9, 1 hedge
  assert.deepStrictEqual(scores(find(r, 'T1')), [25, 32, 5, 15]);    // 90 min vs 30 allowed, x0.8, 3 hedges
  assert.deepStrictEqual(scores(find(r, 'R3')), [25, 22.4, 10, 15]); // 0.7 x 0.8, 2 hedges
  assert.deepStrictEqual(scores(find(r, 'R4')), [25, 17.6, 10, 10]); // 0.55 x 0.8, 2 hedges, found in 2 of 3 passes
});

test('confidence totals and bands', async () => {
  const r = await analyze(SAMPLE1, SAMPLE2, 'demo');
  assert.deepStrictEqual(
    ['R2', 'R1', 'T1', 'R3', 'R4'].map((id) => [find(r, id).confidence.total, find(r, id).confidence.band]),
    [[91, 'high'], [85, 'high'], [77, 'medium'], [72, 'medium'], [63, 'medium']]
  );
});

// ---- Time rules on tiny custom transcripts ----
const mk = (a1, a2) => ({
  t1: `Q: When did you leave?\nA: ${a1}\n`,
  t2: `Q: When did you leave the house?\nA: ${a2}\n`,
});
const run = (a1, a2, q1, q2) => {
  const { t1, t2 } = mk(a1, a2);
  return evaluate({ quote1: q1, quote2: q2, found: 3, total: 3 }, { t1, t2, blocks1: parseBlocks(t1), blocks2: parseBlocks(t2), idx: 0 });
};

test('"around 8" vs "8:05" is imprecision, not a contradiction', () => {
  const r = run('I left around 8.', 'I left at 8:05.', 'I left around 8', 'I left at 8:05');
  assert.strictEqual(r.bucket, 'filtered');
  assert.strictEqual(r.kind, 'imprecision');
});

test('plainly stated times far apart are a direct contradiction', () => {
  const r = run('I left at 8:00.', 'I left at 10:00.', 'I left at 8:00', 'I left at 10:00');
  assert.strictEqual(r.bucket, 'direct');
});

test('hedged times far apart are inferential', () => {
  const r = run('I left around 8.', 'I left maybe 10:00.', 'I left around 8', 'I left maybe 10:00');
  assert.strictEqual(r.bucket, 'inferential');
});

test('unrelated statements are not reported as findings', () => {
  const r = run('I left the house.', 'I like the colour blue.', 'I left the house', 'I like the colour blue');
  assert.strictEqual(r.bucket, 'filtered');
  assert.strictEqual(r.kind, 'no_rule');
});

// ---- Building blocks ----
test('times: dates and durations are not clock times; midnight is 24:00', () => {
  assert.deepStrictEqual(parseTimes('on November 3rd for 10 minutes', false), []);
  assert.deepStrictEqual(parseTimes('Around 10, maybe 10:30', true), [1320, 1350]);
  assert.deepStrictEqual(parseTimes('Midnight maybe', true), [1440]);
});

test('hedges are counted once per distinct marker', () => {
  assert.deepStrictEqual(hedgesIn("I think I went out, maybe around 7:30"), ['i think', 'maybe', 'around']);
});

test('merge counts how many passes found the same pair', () => {
  const c = { topic: 'x', quote1: 'No, never. I do not know.', quote2: 'I have driven through there.' };
  const m = merge([[c], [c], []]);
  assert.strictEqual(m.length, 1);
  assert.deepStrictEqual([m[0].found, m[0].total], [2, 3]);
});

test('demo mode refuses custom transcripts with a helpful message', async () => {
  await assert.rejects(() => analyze('Q: a\nA: b', 'Q: c\nA: d', 'demo'), /Demo mode only analyzes/);
});

test('model output parsing: tolerates code fences and drops malformed items', () => {
  const { parseCandidates } = require('../src/llm');
  const out = parseCandidates('Here you go:\n```json\n[{"topic":"t","quote1":"a b c","quote2":"d e f","confidence":99},{"quote1":"only one"}]\n```');
  assert.deepStrictEqual(out, [{ topic: 't', quote1: 'a b c', quote2: 'd e f' }]); // model's "confidence" is discarded
  assert.throws(() => parseCandidates('no json here'), /JSON/);
});

test('a longer quote that mentions pizza does not hide "home all evening" vs "went out" (seen in live mode)', () => {
  const { T1, T2 } = require('../src/sample');
  const c = { quote1: 'I was at home all evening. I ordered pizza around 7pm and watched TV.',
    quote2: 'I think I went out briefly to get some groceries, maybe around 7:30, but came right back.', found: 3, total: 3 };
  const r = evaluate(c, { t1: T1, t2: T2, blocks1: parseBlocks(T1), blocks2: parseBlocks(T2), idx: 0 });
  assert.strictEqual(r.rule, 'R1');
  assert.strictEqual(r.bucket, 'direct');
});

test('"Around 8, I\'d say" vs "At 8:05": answers share no words, but the questions do, so it is imprecision (seen in live mode)', () => {
  const t1 = "Q: What time did you leave the restaurant?\nA: Around 8, I'd say.\n";
  const t2 = 'Q: When did you leave the restaurant?\nA: At 8:05.\n';
  const r = evaluate({ quote1: "Around 8, I'd say", quote2: 'At 8:05', found: 3, total: 3 },
    { t1, t2, blocks1: parseBlocks(t1), blocks2: parseBlocks(t2), idx: 0 });
  assert.strictEqual(r.kind, 'imprecision');
});

test('a short quote that is a whole answer ("Around 11.") is verified, so the pair is imprecision', () => {
  const t1 = 'Q: What time did you go to bed?\nA: Around 11.\n';
  const t2 = 'Q: When did you go to bed?\nA: About 11:15, I think.\n';
  const r = evaluate({ quote1: 'Around 11.', quote2: 'About 11:15, I think.', found: 3, total: 3 },
    { t1, t2, blocks1: parseBlocks(t1), blocks2: parseBlocks(t2), idx: 0 });
  assert.strictEqual(r.kind, 'imprecision');
});

test('a short quote that matches more than one answer ("No.") is still rejected', () => {
  const { locate } = require('../src/text');
  assert.strictEqual(locate('Q: Were you there?\nA: No.\nQ: Did you see him?\nA: No.\n', 'No.'), null);
  assert.strictEqual(locate('Q: Were you there?\nA: No, never.\n', 'No.'), null); // part of an answer, not all of it
});
