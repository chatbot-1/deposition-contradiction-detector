const { evaluateAll } = require('./classify');
const { liveCandidates, demoCandidates } = require('./llm');
const sample = require('./sample');

const getMode = () => (process.env.ANTHROPIC_API_KEY && process.env.DEMO !== '1' ? 'live' : 'demo');
const squash = (s) => s.replace(/\s+/g, ' ').trim();

class UserError extends Error {
  constructor(msg, status = 400) { super(msg); this.status = status; }
}

async function analyze(t1, t2, mode = getMode()) {
  if (typeof t1 !== 'string' || typeof t2 !== 'string' || !t1.trim() || !t2.trim()) {
    throw new UserError('Paste both transcripts before analyzing.');
  }
  if (t1.length > 60000 || t2.length > 60000) throw new UserError('Each transcript must be under 60,000 characters.');

  let candidates;
  if (mode === 'demo') {
    if (squash(t1) !== squash(sample.T1) || squash(t2) !== squash(sample.T2)) {
      throw new UserError('Demo mode only analyzes the built-in sample. Add ANTHROPIC_API_KEY to .env and restart to analyze your own transcripts.');
    }
    candidates = demoCandidates();
  } else {
    candidates = await liveCandidates(t1, t2);
  }
  const r = evaluateAll(candidates, t1, t2);
  return {
    mode,
    passes: candidates[0]?.total ?? 0,
    candidates: candidates.length,
    findings: { direct: r.direct, inferential: r.inferential },
    filtered: r.filtered,
  };
}

module.exports = { analyze, getMode, UserError };
