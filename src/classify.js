// The judge. Takes candidate pairs found by the model and decides, with plain rules:
//   1. is the evidence real?   2. is it a false positive?   3. direct or inferential?   4. how confident are we?
// Nothing in here reads a confidence, type or severity from the model.

const { tokens, parseBlocks, blockAt, locate } = require('./text');
const { hedgesIn, tagsOf, isSleepTopic, parseTimes, fmtTime } = require('./signals');

// ---- Tunable numbers (every one is explained in the README) -------------------------------------
const TOLERANCE_APPROX = 30; // minutes of slack when either statement is hedged ("around", "maybe")
const TOLERANCE_EXACT = 10;  // minutes of slack when both statements are stated flatly
const INFERENTIAL_FACTOR = 0.8; // inferential conflicts need an extra step of reasoning
const MAX = { quote: 25, conflict: 40, certainty: 20, agreement: 15 };
const HEDGE_PENALTY = 5; // points lost per hedging marker
const BANDS = [[80, 'high'], [60, 'medium'], [0, 'low']];

// ---- Stance rules: two claims that can't both be true --------------------------------------------
// strength (0-1) = how hard the conflict is. Direct = flat opposites. Inferential = needs one more step.
const RULES = [
  { id: 'R1', a: 'home_all', b: 'went_out', type: 'direct', strength: 1.0, label: 'Home all evening vs. went out',
    why: 'The witness first said they were home the entire time, then described leaving. Both cannot be true.' },
  { id: 'R2', a: 'never_knew', b: 'knew', type: 'direct', strength: 0.9, label: 'Never heard of vs. knew of',
    why: 'The witness first said they had never heard of this person, then said they knew of them through mutual friends.' },
  { id: 'R3', a: 'alone', b: 'seen_by', type: 'inferential', strength: 0.7, label: 'Alone vs. seen by someone',
    why: 'The witness said they were alone, then said a neighbour may have seen them and they waved. Each statement is plausible alone; together, being seen and waving is hard to square with being alone. This takes one step of inference.' },
  { id: 'R4', a: 'never_been', b: 'been_near', type: 'inferential', strength: 0.55, label: 'Never been vs. drove through',
    why: 'The witness denied ever having been to the place, then said they had driven through the area. It only conflicts if "the area" includes the place, and the witness has narrowed their claim, so this is weaker.' },
];

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const round1 = (x) => Math.round(x * 10) / 10;
const bandOf = (score) => BANDS.find(([min]) => score >= min)[1];

function features(text, block) {
  const sleep = isSleepTopic(block.q + ' ' + text);
  return { text, hedges: hedgesIn(text), tags: tagsOf(text), tokens: tokens(text), qTokens: tokens(block.q), sleep, times: parseTimes(text, sleep) };
}

// Did the witness themselves reconcile the two statements? ("I might have done both")
function reconciliation(f1, blocks2) {
  for (const b of blocks2) {
    if (!/\b(both|as well|and also)\b/i.test(b.a)) continue;
    const bt = new Set(tokens(b.q + ' ' + b.a));
    if (f1.tokens.some((t) => bt.has(t))) return b;
  }
  return null;
}

function stanceRule(f1, f2) {
  return RULES.find((r) => (f1.tags.includes(r.a) && f2.tags.includes(r.b)) || (f1.tags.includes(r.b) && f2.tags.includes(r.a)));
}

function timeConflict(f1, f2) {
  if (!f1.times.length || !f2.times.length) return null;
  // Same topic if both are about sleep, the answers share a content word, or the questions that
  // prompted them do ("What time did you leave the restaurant?" / "When did you leave the restaurant?").
  const shares = (a, b) => a.some((t) => b.includes(t));
  const sameTopic = (f1.sleep && f2.sleep) || shares(f1.tokens, f2.tokens) || shares(f1.qTokens, f2.qTokens);
  if (!sameTopic) return null;
  const [lo1, hi1] = [Math.min(...f1.times), Math.max(...f1.times)];
  const [lo2, hi2] = [Math.min(...f2.times), Math.max(...f2.times)];
  const gap = Math.max(0, lo2 - hi1, lo1 - hi2);
  const hedged = f1.hedges.length + f2.hedges.length > 0;
  const tol = hedged ? TOLERANCE_APPROX : TOLERANCE_EXACT;
  return { gap, tol, hedged, ratio: gap / tol, range1: [lo1, hi1], range2: [lo2, hi2] };
}

const fmtRange = ([lo, hi]) => (lo === hi ? fmtTime(lo) : `${fmtTime(lo)}–${fmtTime(hi)}`);

function buildConfidence({ sim, strength, type, hedges, found, total, conflictNote }) {
  const hedgeNote = hedges.length
    ? `${hedges.length} hedging marker${hedges.length > 1 ? 's' : ''} (${hedges.join(', ')}) at ${HEDGE_PENALTY} points each.`
    : 'No hedging words, so the witness spoke firmly.';
  const parts = [
    { key: 'quote', label: 'Quote accuracy', max: MAX.quote, points: MAX.quote * sim,
      note: sim === 1 ? 'Both quotes found word for word in the transcripts.' : `Closest transcript match was ${Math.round(sim * 100)}% similar.` },
    { key: 'conflict', label: 'Conflict strength', max: MAX.conflict,
      points: MAX.conflict * strength * (type === 'inferential' ? INFERENTIAL_FACTOR : 1),
      note: conflictNote + (type === 'inferential' ? ` Multiplied by ${INFERENTIAL_FACTOR} because it needs an inference.` : '') },
    { key: 'certainty', label: 'Witness certainty', max: MAX.certainty, points: Math.max(0, MAX.certainty - HEDGE_PENALTY * hedges.length), note: hedgeNote },
    { key: 'agreement', label: 'Model agreement', max: MAX.agreement, points: MAX.agreement * (found / total),
      note: `Found in ${found} of ${total} independent model passes.` },
  ].map((p) => ({ ...p, points: round1(p.points) }));
  const total_ = Math.round(parts.reduce((s, p) => s + p.points, 0));
  return { total: total_, band: bandOf(total_), parts };
}

function evaluate(c, ctx) {
  const base = { id: ctx.idx, topic: c.topic || '', runs: { found: c.found, total: c.total } };
  const l1 = locate(ctx.t1, c.quote1);
  const l2 = locate(ctx.t2, c.quote2);

  if (!l1 || !l2) {
    const which = !l1 && !l2 ? 'Neither quote was' : !l1 ? 'The earlier quote was' : 'The later quote was';
    return { ...base, bucket: 'filtered', kind: 'invalid_quote', title: 'Quote not found in transcript',
      quote1: c.quote1, quote2: c.quote2, spans: null, quotesFromModel: true,
      reason: `${which} not found in the transcript, or was too short to pin to one place, so this was discarded. The model may have invented or altered the wording.` };
  }

  const text1 = ctx.t1.slice(l1.start, l1.end), text2 = ctx.t2.slice(l2.start, l2.end);
  const out = { ...base, quote1: text1, quote2: text2, spans: { t1: [l1.start, l1.end], t2: [l2.start, l2.end] } };
  const f1 = features(text1, blockAt(ctx.blocks1, l1.start));
  const f2 = features(text2, blockAt(ctx.blocks2, l2.start));
  const sim = Math.min(l1.sim, l2.sim);
  const hedges = [...f1.hedges, ...f2.hedges];
  const common = { sim, hedges, found: c.found, total: c.total };

  // Rule 1: stance conflicts (table above). Checked first because these claims exclude each other
  // logically: a later "I might have done both" can't make "home all evening" and "went out" both true.
  const rule = stanceRule(f1, f2);
  if (rule) {
    const conflictNote = `${rule.label}: strength ${rule.strength.toFixed(2)} out of 1.00.`;
    return { ...out, bucket: rule.type, rule: rule.id, title: rule.label, reasoning: rule.why,
      confidence: buildConfidence({ ...common, strength: rule.strength, type: rule.type, conflictNote }) };
  }

  // Rule 2: the witness reconciled it themselves ("I might have done both") -> not a contradiction.
  const rec = reconciliation(f1, ctx.blocks2);
  if (rec) {
    return { ...out, bucket: 'filtered', kind: 'reconciled', title: 'Witness reconciled it',
      reason: `When challenged, the witness addressed this directly: "${rec.a}" Both can be true, so it isn't reported as a contradiction.` };
  }

  // Rule 3: clock times about the same thing.
  const tc = timeConflict(f1, f2);
  if (tc) {
    if (tc.gap <= tc.tol) {
      return { ...out, bucket: 'filtered', kind: 'imprecision', title: 'Normal imprecision',
        reason: `The times are ${tc.gap} min apart. When wording is approximate, up to ${tc.tol} min is treated as ordinary human imprecision.` };
    }
    const type = tc.hedged ? 'inferential' : 'direct';
    const strength = clamp(0.4 + 0.3 * (tc.ratio - 1), 0.4, 1);
    const conflictNote = `${tc.gap} min apart against ${tc.tol} min allowed (${tc.ratio.toFixed(1)}×) gives strength ${strength.toFixed(2)}.`;
    return { ...out, bucket: type, rule: 'T1', title: "Times don't match",
      reasoning: `The statements put this at ${fmtRange(tc.range1)} and ${fmtRange(tc.range2)}, which is ${tc.gap} min apart. ` +
        (tc.hedged
          ? `That is more than the ${tc.tol} min that approximate wording allows. Because the wording is hedged, the conflict is by implication rather than a flat statement.`
          : `Both were stated plainly and differ by more than the ${tc.tol} min allowed.`),
      confidence: buildConfidence({ ...common, strength, type, conflictNote }) };
  }

  // Nothing recognised: don't show it as a finding, but never hide it silently.
  return { ...out, bucket: 'filtered', kind: 'no_rule', title: 'No conflict recognised',
    reason: 'None of the rules found these statements to be about the same fact in a way that excludes each other. Review manually if you think it matters.' };
}

function evaluateAll(candidates, t1, t2) {
  const ctx = { t1, t2, blocks1: parseBlocks(t1), blocks2: parseBlocks(t2) };
  const items = candidates.map((c, idx) => evaluate(c, { ...ctx, idx }));
  const byScore = (a, b) => b.confidence.total - a.confidence.total;
  const rank = { reconciled: 0, imprecision: 1, no_rule: 2, invalid_quote: 3 };
  return {
    direct: items.filter((i) => i.bucket === 'direct').sort(byScore),
    inferential: items.filter((i) => i.bucket === 'inferential').sort(byScore),
    filtered: items.filter((i) => i.bucket === 'filtered').sort((a, b) => rank[a.kind] - rank[b.kind]),
  };
}

module.exports = { evaluate, evaluateAll, RULES, TOLERANCE_APPROX, TOLERANCE_EXACT };
