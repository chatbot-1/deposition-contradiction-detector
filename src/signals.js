// Small, readable detectors: hedging words, "stance" tags and clock times.

const HEDGES = ['i think', 'i guess', 'i believe', "i don't think", "i don't remember", 'i mean', "i didn't say", 'not sure',
  'maybe', 'perhaps', 'probably', 'possibly', 'might', 'around', 'roughly', 'approximately', 'somewhere', 'or something',
  'sort of', 'kind of'];

const lower = (t) => t.toLowerCase().replace(/[’‘]/g, "'");

// Distinct hedging markers in a piece of testimony.
function hedgesIn(text) {
  const t = lower(text);
  return HEDGES.filter((h) => new RegExp('\\b' + h.replace(/'/g, "'") + '\\b').test(t));
}

// Stance tags: what the witness is claiming, in a form the rules can compare.
const TAGS = {
  home_all: /\bhome\b[^.]*\b(all|whole|entire)\b[^.]*\b(evening|night)\b|\b(all|whole|entire) (evening|night)\b[^.]*\bhome\b|stayed (at )?home|never left/,
  went_out: /\b(went|stepped|step|headed|drove|ran|left)\b[^.]*\b(out|store|shop|groceries|grocery)\b|\bgroceries\b|\bgrocery\b/,
  alone: /\balone\b|(spoke|talked) to no ?one|\bnobody\b/,
  seen_by: /\b(saw me|seen me|waved|neighbou?r)\b/,
  never_been: /never\s+(been|visited|set foot)|don't even know where/,
  been_near: /driven (through|past|by)|\bbeen (in|to|near|around)\b|\bvisited\b|passed (through|by)/,
  never_knew: /never (heard of|met|knew)|didn't know/,
  knew: /knew of|know of|mutual friends|knew him|knew her|\bmet (him|her|them)\b/,
};

function tagsOf(text) {
  const t = lower(text);
  return Object.keys(TAGS).filter((k) => TAGS[k].test(t));
}

const SLEEP = /sleep|asleep|\bbed\b/;
const isSleepTopic = (text) => SLEEP.test(lower(text));

/**
 * Pull clock times out of a statement, as minutes after midnight.
 * Bare hours need a cue word ("around 10", "at 7") so we don't treat "3rd" or "10 minutes" as times.
 * Bare 5-11 means evening; in a sleep context 1-4 means after midnight; "midnight" is 24:00 so
 * that 10:30pm -> midnight is a 90 minute gap, not a 10 hour one.
 */
function parseTimes(text, sleepContext) {
  const t = lower(text);
  const out = [];
  const re = /(?:(around|at|by|until|till|before|after|maybe|roughly|about)\s+)?\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?![\d:])(?!\s*(?:minutes?|mins?|hours?|hrs?|years?|days?|weeks?|months?|times?|miles?|people))/g;
  let m;
  while ((m = re.exec(t))) {
    const [, cue, hh, mm, suffix] = m;
    if (!suffix && !mm && !cue) continue;
    let h = parseInt(hh, 10);
    const min = mm ? parseInt(mm, 10) : 0;
    if (h > 24 || min > 59) continue;
    if (suffix) {
      const pm = suffix.startsWith('p');
      if (pm && h < 12) h += 12;
      if (!pm && h === 12) h = 0;
    } else if (h === 12) {
      h = sleepContext ? 24 : 12;
    } else if (h >= 5) {
      h += 12;
    } else if (h >= 1) {
      h += sleepContext ? 24 : 12;
    }
    out.push(h * 60 + min);
  }
  if (/\bmidnight\b/.test(t)) out.push(1440);
  if (/\bnoon\b/.test(t)) out.push(720);
  return sleepContext ? out.map((x) => (x < 360 ? x + 1440 : x)) : out;
}

function fmtTime(min) {
  const m = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60), mm = String(m % 60).padStart(2, '0');
  return `${h % 12 || 12}:${mm} ${h < 12 ? 'am' : 'pm'}`;
}

module.exports = { hedgesIn, tagsOf, isSleepTopic, parseTimes, fmtTime };
