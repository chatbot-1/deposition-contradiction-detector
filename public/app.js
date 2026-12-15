const $ = (s) => document.querySelector(s);
const state = { result: null, tab: 'direct', selected: null, t1: '', t2: '' };
const BAND = { high: 'High confidence', medium: 'Medium confidence', low: 'Low confidence' };
const TABS = [['direct', 'Direct'], ['inferential', 'Inferential'], ['filtered', 'Filtered out']];

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  kids.flat().forEach((c) => c && n.append(c));
  return n;
}

async function init() {
  const [status, sample] = await Promise.all([fetch('/api/status').then((r) => r.json()), fetch('/api/sample').then((r) => r.json())]);
  const mode = $('#mode');
  mode.hidden = false;
  mode.className = 'mode ' + status.mode;
  mode.textContent = status.mode === 'demo' ? 'Demo mode · sample only' : 'Live mode · Claude';
  mode.title = status.mode === 'demo' ? 'No API key set: replays saved model output for the built-in sample.' : 'Candidates come from Claude; classification and scores come from our rules.';
  $('#t1').value = sample.transcript1;
  $('#t2').value = sample.transcript2;
  $('#load').onclick = () => { $('#t1').value = sample.transcript1; $('#t2').value = sample.transcript2; };
  $('#clear').onclick = () => { $('#t1').value = ''; $('#t2').value = ''; $('#t1').focus(); };
  $('#go').onclick = analyze;
  $('#edit').onclick = () => { $('#results-view').hidden = true; $('#input-view').hidden = false; };
}

async function analyze() {
  const btn = $('#go'), err = $('#error');
  err.hidden = true;
  btn.disabled = true;
  btn.textContent = 'Analyzing…';
  try {
    state.t1 = $('#t1').value;
    state.t2 = $('#t2').value;
    const res = await fetch('/api/analyze', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ transcript1: state.t1, transcript2: state.t2 }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    state.result = data;
    state.tab = data.findings.direct.length ? 'direct' : data.findings.inferential.length ? 'inferential' : 'filtered';
    $('#input-view').hidden = true;
    $('#results-view').hidden = false;
    render();
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Find contradictions';
  }
}

const itemsFor = (tab) => (tab === 'filtered' ? state.result.filtered : state.result.findings[tab]);
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

function render() {
  const r = state.result, d = r.findings.direct.length, i = r.findings.inferential.length, f = r.filtered.length;
  $('#summary').textContent = `${plural(d, 'direct contradiction')} and ${plural(i, 'inferential contradiction')} found. ${plural(f, 'candidate')} filtered out. ` +
    `${plural(r.passes, 'model pass', 'model passes')} compared.`;
  $('#stat-direct').textContent = String(d);
  $('#stat-inferential').textContent = String(i);
  $('#stat-filtered').textContent = String(f);
  $('#stat-passes').textContent = String(r.passes);
  const tabs = $('#tabs');
  tabs.replaceChildren(...TABS.map(([key, label]) => el('button', { class: 'tab', role: 'tab', type: 'button', 'aria-selected': String(state.tab === key),
    onclick: () => { state.tab = key; state.selected = null; render(); } }, label, el('span', { class: 'n', text: String(itemsFor(key).length) }))));
  const list = $('#list');
  const items = itemsFor(state.tab);
  if (!items.length) {
    const msg = { direct: 'No direct contradictions were found.', inferential: 'No inferential contradictions were found.', filtered: 'Nothing was filtered out.' }[state.tab];
    list.replaceChildren(el('div', { class: 'empty', text: msg }));
    drawDocs(null);
    return;
  }
  if (state.selected === null || !items.some((x) => x.id === state.selected)) state.selected = items[0].id;
  list.replaceChildren(...items.map(card));
  drawDocs(items.find((x) => x.id === state.selected));
}

function card(f) {
  const cur = f.id === state.selected;
  const label = f.bucket === 'filtered' ? 'Filtered out' : f.bucket === 'direct' ? 'Direct' : 'Inferential';
  const head = el('div', { class: 'f-head' },
    el('div', {}, el('span', { class: 'tag', text: label }), el('h3', { text: f.title })),
    f.confidence && el('div', { class: 'score' }, el('strong', { text: String(f.confidence.total) }), el('span', { text: BAND[f.confidence.band] })));
  const quotes = [
    el('blockquote', { class: 'quote' }, el('b', { text: f.quotesFromModel ? 'Earlier (as returned by the model)' : 'Earlier deposition' }), f.quote1),
    el('blockquote', { class: 'quote' }, el('b', { text: f.quotesFromModel ? 'Later (as returned by the model)' : 'Later deposition' }), f.quote2),
  ];
  const art = el('article', { class: `finding ${f.bucket}`, 'data-id': String(f.id), tabindex: '0', 'aria-current': String(cur),
    onclick: (e) => { if (!e.target.closest('details')) select(f.id); },
    onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === art) { e.preventDefault(); select(f.id); } } },
    head,
    f.confidence && el('div', { class: 'track', 'aria-hidden': 'true' }, el('i', { style: `width:${f.confidence.total}%` })),
    ...quotes,
    f.reasoning && el('p', { class: 'why', text: f.reasoning }),
    f.reason && el('p', { class: 'reason', text: f.reason }),
    f.confidence && breakdown(f.confidence));
  return art;
}

function breakdown(c) {
  const sum = c.parts.map((p) => p.points).join(' + ');
  const exact = Math.round(c.parts.reduce((t, p) => t + p.points, 0) * 10) / 10;
  return el('details', {}, el('summary', { text: `How the ${c.total} was calculated` }),
    ...c.parts.map((p) => el('div', { class: 'part' },
      el('span', { class: 'nm', text: p.label }), el('span', { class: 'pt', text: `${p.points} / ${p.max}` }),
      el('div', { class: 'mini', 'aria-hidden': 'true' }, el('i', { style: `width:${(p.points / p.max) * 100}%` })),
      el('span', { class: 'note', text: p.note }))),
    el('p', { class: 'total-line', text: `${sum} = ${exact}, rounded to ${c.total}. 80 or more is high, 60 to 79 is medium, below 60 is low. The model supplies no score.` }));
}

// Move the highlight without re-rendering the list, so open score breakdowns stay open.
function select(id) {
  state.selected = id;
  document.querySelectorAll('.finding').forEach((a) => a.setAttribute('aria-current', String(a.dataset.id === String(id))));
  drawDocs(itemsFor(state.tab).find((x) => x.id === id));
}

function drawDocs(f) {
  const marks = (f && f.spans) || null;
  $('#evidence-key').className = 'evidence-key ' + (f ? f.bucket : '');
  paint($('#d1'), state.t1, marks && marks.t1, f);
  paint($('#d2'), state.t2, marks && marks.t2, f);
}

function paint(pre, text, span, f) {
  if (!span) { pre.textContent = text; return; }
  const m = el('mark', { class: f.bucket, text: text.slice(span[0], span[1]) });
  pre.replaceChildren(text.slice(0, span[0]), m, text.slice(span[1]));
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  requestAnimationFrame(() => pre.scrollTo({ top: m.offsetTop - pre.clientHeight / 3, behavior: reduce ? 'auto' : 'smooth' }));
}

init().catch(() => { $('#error').textContent = 'Could not reach the server. Is it running?'; $('#error').hidden = false; });
