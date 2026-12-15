// Text helpers: parse Q/A blocks, find a quote inside a transcript, compare word sets.

const STOP = new Set(('a an the i me my we us you he she it they them his her their our of to in on at by for with from and or but so if ' +
  'then than that this those these is am are was were be been being do did does have has had not no yes just very really about around maybe ' +
  'might think know also too all some any there here what when where which who how up out over next time even never would could').split(/\s+/));

const norm = (s) => s.replace(/[’‘]/g, "'"); // same length, so offsets stay valid
const words = (t) => norm(t).toLowerCase().match(/[a-z0-9']+/g) || [];
// "Content" words: no stopwords, no contractions, no numbers.
const tokens = (t) =>
  (norm(t).toLowerCase().match(/[a-z']+/g) || []).filter((w) => w.length > 2 && !w.includes("'") && !STOP.has(w));

function dice(a, b) {
  const A = new Set(a), B = new Set(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const x of A) if (B.has(x)) n++;
  return (2 * n) / (A.size + B.size);
}

function jaccard(a, b) {
  const A = new Set(a), B = new Set(b);
  let n = 0;
  for (const x of A) if (B.has(x)) n++;
  const u = A.size + B.size - n;
  return u ? n / u : 0;
}

// Split a transcript into Q/A blocks with character offsets.
function parseBlocks(text) {
  const blocks = [];
  let cur = null, part = null, pos = 0;
  for (const line of text.split('\n')) {
    const m = /^\s*([QA]):\s*(.*?)\s*$/.exec(line);
    if (m && m[1] === 'Q') {
      cur = { q: m[2], a: '', start: pos, end: pos + line.length };
      blocks.push(cur);
      part = 'q';
    } else if (m && cur) {
      part = 'a';
      cur.a += (cur.a ? ' ' : '') + m[2];
      cur.end = pos + line.length;
    } else if (cur && line.trim()) {
      cur[part] += ' ' + line.trim();
      cur.end = pos + line.length;
    }
    pos += line.length + 1;
  }
  return blocks;
}

function blockAt(blocks, index) {
  let found = null;
  for (const b of blocks) if (b.start <= index) found = b;
  return found || { q: '', a: '', start: 0, end: 0 };
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Find where `quote` appears in `transcript`.
 * Returns { start, end, sim } or null when it can't be verified.
 *  - sim 1: every word of the quote appears in order (ignoring punctuation/case).
 *  - sim < 1: closest 1-3 sentence window, accepted only if >= 0.75 similar.
 * Quotes under 3 words ("No.", "Around 11.") could match almost anywhere, so they are accepted only
 * when they are a witness's ENTIRE answer and exactly one answer in the transcript matches.
 */
function locate(transcript, quote) {
  const qw = words(quote || '');
  const t = norm(transcript);
  if (qw.length < 3) return locateShortAnswer(t, qw);
  const m = new RegExp(qw.map(escapeRe).join("[^a-z0-9']+"), 'i').exec(t);
  if (m) {
    let end = m.index + m[0].length;
    while (/[.?!]/.test(t[end] || '')) end++; // keep the sentence's closing punctuation
    return { start: m.index, end, sim: 1 };
  }

  const segs = [];
  const re = /[^.?!\n]+[.?!]*/g;
  let s;
  while ((s = re.exec(t))) {
    const prefix = /^\s*(?:[QA]:\s*)?/.exec(s[0])[0].length;
    if (s[0].slice(prefix).trim()) segs.push({ start: s.index + prefix, end: s.index + s[0].length });
  }
  let best = null;
  for (let i = 0; i < segs.length; i++) {
    for (let n = 1; n <= 3 && i + n <= segs.length; n++) {
      const start = segs[i].start, end = segs[i + n - 1].end;
      const sim = dice(qw, words(t.slice(start, end)));
      if (!best || sim > best.sim) best = { start, end, sim };
    }
  }
  return best && best.sim >= 0.75 ? best : null;
}

// A short quote counts only if it is a whole "A:" line, and only one answer in the transcript matches it.
function locateShortAnswer(t, qw) {
  if (!qw.length) return null;
  const hits = [];
  const re = /^[ \t]*A:[ \t]*(.+?)[ \t]*$/gm;
  let m;
  while ((m = re.exec(t))) {
    if (words(m[1]).join(' ') === qw.join(' ')) {
      const start = m.index + m[0].indexOf(m[1]);
      hits.push({ start, end: start + m[1].length, sim: 1 });
    }
  }
  return hits.length === 1 ? hits[0] : null;
}

module.exports = { tokens, words, dice, jaccard, parseBlocks, blockAt, locate };
