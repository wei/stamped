// Static portal: hash routes, JSON in web/data. Nothing is sent anywhere.
// Two independent apps, one per side (?role=applicant|city), shown side by side by index.html.
// They share one live case through localStorage and redraw when the other side changes it.
const $app = document.getElementById('app');
// Mask emails and phone numbers in every rendered string (same pattern as gate S1).
const mask = s => String(s ?? '')
  .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email hidden]')
  .replace(/(?<!\d)(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\d)/g, '[phone hidden]');
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    k.startsWith('on') ? e.addEventListener(k.slice(2), v) : e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : mask(c));
  return e;
};
const city = new URLSearchParams(location.search).get('city') || 'seattle';
const cityName = city.replace(/(^|-)(\w)/g, (_, d, c) => (d && ' ') + c.toUpperCase());
const cache = {};
const load = n => cache[n] ??= fetch(`data/${city}/${n}.json`)
  .then(r => { if (!r.ok) throw new Error(`data/${city}/${n}.json`); return r.json(); })
  .catch(e => { delete cache[n]; throw e; });
const PERMIT = '3043024-LU';
const ROLE = new URLSearchParams(location.search).get('role') === 'city' ? 'city' : 'applicant';
const OTHER = ROLE === 'city' ? 'applicant' : 'city';
document.body.classList.add(ROLE);
// A case item names its lint rule by id (x.rule); the rule itself, with its check and the past
// comments it was learned from, is in data/<city>/lint.json (made by labels lint-export on master).
const loadCase = () => cache.__case ??= Promise.all([load(`case-${PERMIT}`), load('lint').catch(() => ({ rules: [] }))])
  .then(([d, l]) => {
    const by = Object.fromEntries(l.rules.map(r => [r.id, r]));
    for (const x of d.drafts) { const r = by[x.rule]; if (!r) continue; x.lint = r; if (r.check) x.check = r.check; else delete x.check; }
    return d;
  });
const cap = s => s[0].toUpperCase() + s.slice(1);
const caseMeta = d => [d.address.replace(`, ${cityName}`, ''), d.zone && `Zone ${d.zone}`, d.scope].filter(Boolean).join(' · ');
const clause = x => x.code == null ? null : h('p', { class: 'clause' }, h('b', {}, x.code), ' — ', x.code_text);
const refs = x => [x.topic, `Sheet ${x.sheet}`, ...(x.refs || [])].join(' · ');
const when = t => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const kb = n => n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;

// ---------- case state (browser only) ----------
// stage: draft -> submitted -> letter -> replied -> approved (replied goes back to letter for another cycle)
const KEY = `stamped:v2:${city}:${PERMIT}`;
const fresh = () => ({ stage: 'draft', cycle: 0, fixed: {}, pick: {}, text: {}, custom: [], sent: [], replies: {}, attach: {}, checked: false,
  decide: {}, notes: {}, letters: [], rounds: [], files: [], versions: [], conditions: '', autoApprove: true, events: [] });
const parse = v => { try { return { ...fresh(), ...JSON.parse(v) }; } catch { return fresh(); } };
let S = parse(localStorage.getItem(KEY));
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };
// The other pane changed the case: update the bar and notify. Never open the case for the user;
// only a screen the new state made stale goes back to the list, and not while someone is typing.
addEventListener('storage', e => {
  if (e.key !== KEY) return;
  const was = S.stage;
  S = e.newValue ? parse(e.newValue) : fresh(); if (D) seedPlanSet(D);
  renderNext(true);
  if (S.stage !== was) notify(arrival());
  if (editing()) return;
  if (stale(current())) return nav(ROLES[ROLE].home);
  route();
});
// What just arrived on this side, as [text, screen, button label]; null when nothing needs telling.
const arrival = () => {
  const appr = S.events.findLast(e => e.title === 'Approved'), auto = appr?.note?.startsWith('Automatically');
  const ok = ROLE === 'city' ? (auto ? 'Approved automatically. Every reply was complete.' : 'Approved.') : 'Your permit is approved.';
  return (ROLE === 'applicant' ? {
    letter: [`The city sent letter ${S.cycle} with ${pl(S.sent.length, 'correction')}.`, 'letter', 'Open the letter'],
    approved: [ok, 'decision', 'See the decision'],
  } : {
    submitted: [`${PERMIT} was just submitted.`, 'review', 'Review it'],
    replied: [`The applicant replied to letter ${S.cycle}.`, 'replies', 'Check the replies'],
    approved: [ok, 'approved', 'See the decision'],
  })[S.stage] || null;
};
const toast = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite', hidden: true });
document.body.append(toast);
function notify(n) {
  if (!n) { toast.hidden = true; return; }
  const [text, screen, label] = n, close = () => { toast.hidden = true; };
  toast.replaceChildren(h('p', {}, text), h('div', { class: 'actions' },
    h('a', { class: 'btn primary', href: `#${screen}`, onclick: close }, label), h('button', { class: 'link', type: 'button', onclick: close }, 'Dismiss')));
  toast.hidden = false;
}
const current = () => location.hash.slice(1).split('?')[0];
// The stage each case screen needs.
const NEEDS = { precheck: 'draft', letter: 'letter', decision: 'approved', review: 'submitted', replies: 'replied', approved: 'approved' };
const stale = want => NEEDS[want] && NEEDS[want] !== S.stage;
const editing = () => { const a = document.activeElement; return ui.dirty || (a && (a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || (a.tagName === 'INPUT' && !['checkbox', 'file', 'button'].includes(a.type)))); };
const log = (who, title, note) => S.events.push({ at: Date.now(), who, title, note });
const nav = hash => { if (location.hash === `#${hash}`) route(); else location.hash = hash; };
let flash = null; // one-line confirmation shown once on the list page an action lands on
const go = (stage, hash, tell = true) => { S.stage = stage; ui.dirty = false; save(); nav(hash); notify(tell ? arrival() : null); };
// A page with nothing to do at this stage goes back to the list instead of showing a dead end.
const home = () => { location.replace(`#${ROLES[ROLE].home}`); return []; };
const flashLine = () => { const f = flash; flash = null; return f ? h('p', { class: 'sent', role: 'status' }, f) : null; };
let ui = { sel: null, sheet: null, edit: {}, preview: false, adding: false, placing: false, draft: {} };
const reset = () => { S = fresh(); ui = { sel: null, sheet: null, edit: {}, preview: false, adding: false, placing: false, draft: {} }; seedPlanSet(D); save(); nav(ROLES[ROLE].home); };
document.getElementById('reset').addEventListener('click', () => { if (confirm('Start over? This clears the case on both sides.')) reset(); });
const items = d => [...d.drafts, ...S.custom];
const item = (d, id) => items(d).find(x => x.id === id);
const turn = () => ({ draft: 'applicant', submitted: 'city', letter: 'applicant', replied: 'city' })[S.stage] || null;

// ---------- plan set check: read the uploaded PDF's text in the browser, look for what each correction asks for ----------
async function pdfText(file) {
  const pdfjs = await import('./vendor/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise, pages = [];
  for (let i = 1; i <= doc.numPages; i++) pages.push((await (await doc.getPage(i)).getTextContent()).items.map(x => x.str).join(' ').replace(/\s+/g, ' '));
  return pages;
}
// pass: found on a sheet; fix: not found; eye: needs the drawing read by a person (no text rule, or no text in the file)
function runChecks(d, pages) {
  const textless = pages.every(t => t.trim().length < 40), out = {};
  for (const x of items(d)) {
    if (!x.check || textless) { out[x.id] = { status: 'eye' }; continue; }
    const re = new RegExp(x.check.find, 'i'); let hit = null;
    pages.some((t, i) => { const m = t.match(re); if (m) hit = { page: i + 1, quote: t.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40).trim() }; return m; });
    out[x.id] = hit ? { status: 'pass', ...hit } : { status: 'fix' };
  }
  return { textless, out };
}
const latest = () => S.versions[S.versions.length - 1];
const planCheck = id => latest()?.results[id];
// A correction is addressed when its reply is marked answered or the newest plan set shows the fix.
const addressed = (d, id) => { const l = S.live?.[id], v = latest();
  return (l?.reply === (S.replies[id] ?? '').trim() && l.v === v?.n && l.status === 'answered' && l.verified === true)
    || (v?.cycle === S.cycle && !v.filed && v.results[id]?.status === 'pass'); };
let busy = false;
const uploadPlanSet = d => h('input', { type: 'file', accept: 'application/pdf', class: 'visually-hidden', id: 'ps', onchange: async e => {
  const f = e.target.files[0]; if (!f) return;
  busy = true; route();
  try {
    const pages = await pdfText(f), { textless, out } = runChecks(d, pages);
    S.versions.push({ n: S.versions.length + 1, name: f.name, size: f.size, at: Date.now(), pages: pages.length, textless, results: out, cycle: S.cycle, hashes: pages.map(hashText) });
    if (S.stage !== 'draft') log('applicant', `Plan set v${S.versions.length}`, f.name.length > 28 ? `${f.name.slice(0, 26)}…` : f.name);
    save();
  } catch (err) { flash = `Could not read ${f.name}: ${err.message}`; }
  busy = false; route();
} });
// Where the check comes from: the lint rule and the past city comments it was written from (labels/lint).
const ruleLine = x => !x.lint ? null : h('details', { class: 'rule' },
  h('summary', {}, `Rule ${x.lint.id} · learned from ${x.lint.sources.length} past comment${x.lint.sources.length === 1 ? '' : 's'}`),
  ...x.lint.sources.map(s => h('blockquote', {}, h('p', {}, `"${s.quote.length > 220 ? s.quote.slice(0, 218) + '…' : s.quote}"`),
    h('p', { class: 'refs' }, `${s.permit} · cycle ${s.cycle} · ${s.discipline} · page ${s.sheet_page ?? '–'} · `, h('a', { href: s.url, target: '_blank', rel: 'noopener' }, 'letter')))),
  x.lint.code ? h('p', { class: 'refs' }, x.lint.code_url ? h('a', { href: x.lint.code_url, target: '_blank', rel: 'noopener' }, x.lint.code) : x.lint.code) : null);
const CHK = { pass: ['answered', 'Found'], fix: ['missing', 'Missing'], eye: ['changed', 'Check the drawings'] };
const checkLine = (x, r) => {
  if (!r) return null;
  const [icon, label] = CHK[r.status];
  return h('p', { class: `chk c-${r.status}` }, svg(ICON[icon]), h('b', {}, label),
    r.status === 'pass' ? h('span', {}, ` on sheet ${r.page}: "${r.quote}"`) : r.status === 'fix' && x.check ? h('span', {}, `. We could not find ${x.check.what}.`) : null);
};
// The case starts with the plan set already on file (v1, the real submitted set, its check precomputed from that PDF).
const seedPlanSet = d => {
  if (S.versions.length) return;
  const p = d.plan_set, results = Object.fromEntries(items(d).map(x => [x.id, p.results[x.id] || { status: 'eye' }]));
  S.versions.push({ n: 1, name: p.upload, size: p.size, at: Date.parse(`${p.filed}T12:00:00`), pages: p.sheets, textless: false, results, cycle: 0, filed: true });
};
const planCard = (d, title, hint) => {
  seedPlanSet(d);
  const v = latest(), input = uploadPlanSet(d);
  return h('section', { class: 'card planset' },
    h('h2', {}, title),
    h('p', { class: 'meta' }, hint),
    h('ul', { class: 'rows files versions' }, [...S.versions].reverse().map(x => h('li', {},
      h('span', {}, h('b', {}, `v${x.n} · ${x.name}`), h('span', { class: 'mono meta', style: 'display:block' }, `${x.pages} sheets · ${kb(x.size)} · ${when(x.at)}`)),
      x === v ? h('span', { class: 'tag ok' }, 'Current') : h('span', { class: 'dim' }, 'Earlier')))),
    v?.textless ? h('p', { class: 'note' }, 'This file is a scan with no text, so check every item on the drawings.') : null,
    busy ? h('p', { class: 'meta', role: 'status' }, 'Reading the plan set…') : null,
    input, h('div', { class: 'actions' }, h('label', { class: `btn${v ? '' : ' primary'}`, for: 'ps' }, v ? 'Upload a new version' : 'Upload plan set (PDF)'),
      v ? h('button', { class: 'link', type: 'button', onclick: () => { v.at = Date.now(); save(); route(); } }, 'Check again') : null),
  );
};

const ICON = {
  answered: 'M4 10.5l4 4 8-9',
  weak: 'M10 4v7M10 15v.5',
  missing: 'M5 5l10 10M15 5L5 15',
  changed: 'M4 14l9-9 3 3-9 9H4z',
  file: 'M6 3h6l4 4v10H6zM12 3v4h4',
};
const LABEL = { answered: 'Complete', weak: 'Too vague', missing: 'No answer', changed: 'Not checked yet' };
function svg(d) {
  const ns = 'http://www.w3.org/2000/svg', el = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  el.setAttribute('viewBox', '0 0 20 20'); el.setAttribute('width', 18); el.setAttribute('height', 18); el.setAttribute('aria-hidden', 'true');
  Object.entries({ d, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }).forEach(([k, v]) => p.setAttribute(k, v));
  el.append(p); return el;
}
const markW = s => h('span', { class: `markw m-${s}` }, svg(ICON[s]), LABEL[s]);
const head = (tag, title, meta, actions) => h('div', { class: 'head' },
  h('div', {}, h('div', { class: 'idline' }, h('span', { class: 'mono' }, PERMIT), tag),
    h('h1', {}, title), h('p', { class: 'meta' }, meta)),
  actions ? h('div', { class: 'actions' }, actions) : null);
// A reply keeps its stored mark only while its text is the one that was marked; empty is missing.
const markOf = (d, id) => {
  const r = (S.replies[id] ?? '').trim(), m = S.cycle === 1 ? d.replies.items[id] : null, live = S.live?.[id];
  if (!r) return 'missing';
  if (live && live.reply === r && live.v === latest()?.n) return live.status;
  return m && m.reply === r ? m.status : 'changed';
};
const chips = names => names?.length ? h('ul', { class: 'chips' }, names.map(n => h('li', {}, svg(ICON.file), n))) : null;

// ---------- shared pieces ----------
// Plan sheet with correction pins. o.placing turns a click on the sheet into a new pin.
function sheetView(d, list, o = {}) {
  const sheets = d.sheets; ui.sheet ??= list.find(x => sheets[x.sheet])?.sheet || Object.keys(sheets)[0];
  const s = sheets[ui.sheet], here = list.filter(x => x.sheet === ui.sheet && x.pin);
  const img = h('img', { src: s.image, alt: `Sheet ${ui.sheet}, ${s.title}, from the submitted plan set`, width: s.w, height: s.h });
  const plan = h('div', { class: `plan${o.placing ? ' placing' : ''}`, onclick: o.placing ? e => {
    const r = img.getBoundingClientRect();
    o.onPlace(ui.sheet, +((e.clientX - r.left) / r.width * 100).toFixed(1), +((e.clientY - r.top) / r.height * 100).toFixed(1));
  } : null },
    o.placing ? img : h('a', { href: s.image, target: '_blank', rel: 'noopener', title: 'Open full size' }, img),
    here.map(x => h('button', { type: 'button', class: `pin${x.human ? ' human' : ''}${x.own ? ' own' : ''}${o.off?.(x) ? ' off' : ''}`,
      style: `left:${x.pin[0]}%;top:${x.pin[1]}%`, 'aria-current': ui.sel === x.id ? 'true' : null,
      'aria-label': `Correction ${x.id}: ${x.title}`, onclick: e => { e.stopPropagation(); ui.sel = x.id; route(); scrollToItem(x.id); } }, x.id)),
    o.newPin && o.newPin.sheet === ui.sheet ? h('span', { class: 'pin new', style: `left:${o.newPin.x}%;top:${o.newPin.y}%` }, '+') : null);
  return h('section', { class: 'card viewer', 'aria-label': 'Plan sheet' },
    h('div', { class: 'vt' }, h('h2', {}, s.title), h('span', { class: 'mono meta' }, `Sheet ${ui.sheet} of ${d.plan_set.sheets}`)),
    h('div', { class: 'tabs', role: 'group', 'aria-label': 'Sheets' }, Object.keys(sheets).map(n => {
      const c = list.filter(x => x.sheet === n && !o.off?.(x)).length;
      return h('button', { type: 'button', 'aria-pressed': String(n === ui.sheet), onclick: () => { ui.sheet = n; route(); } }, `Sheet ${n}`, c ? h('span', { class: 'count' }, c) : null);
    })),
    plan,
    h('p', { class: 'caption' }, o.placing ? 'Click the sheet where the correction applies.' : 'Submitted plan set, contact details hidden. Click the sheet to open it full size.'));
}
const scrollToItem = id => requestAnimationFrame(() => document.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
const showOn = (d, id) => h('button', { class: 'link', type: 'button', onclick: () => { ui.sel = id; ui.sheet = item(d, id).sheet; route(); } }, 'Show on sheet');

// A correction letter as the applicant receives it.
const letterDoc = (d, L) => h('article', { class: 'letter' },
  h('header', {}, h('b', {}, `Correction letter ${L.n}`), h('span', { class: 'mono' }, `${PERMIT} · ${when(L.at)}`)),
  h('p', {}, `${cap(d.kind)} at ${d.address.replace(`, ${cityName}`, '')}. Answer each correction below and upload revised sheets where the drawing changes.`),
  h('ol', {}, L.items.map(x => h('li', {}, h('b', {}, `${x.id}. ${x.title}`), h('p', {}, x.text), h('p', { class: 'refs' }, `${x.topic} · Sheet ${x.sheet}`),
    x.note ? h('p', { class: 'note' }, `Reviewer: ${x.note}`) : null))),
  h('p', { class: 'meta' }, `Land use planner, City of ${cityName}`));
const letterItems = (d, ids) => ids.map(id => { const x = item(d, id); return { id, title: x.title, text: S.text[id] ?? x.text, topic: x.topic, sheet: x.sheet, note: S.notes[id] || '' }; });

// ---------- actions: one place for each hand-off, used by the next-step bar and the screens ----------
let D = null; // the case file, loaded once at start
const applyChecks = () => D.drafts.forEach(x => { const r = latest()?.results[x.id]; if (r && r.status !== 'eye') S.fixed[x.id] = r.status === 'pass'; });
const defaultPicks = () => items(D).forEach(x => { S.pick[x.id] ??= !x.human && !S.fixed[x.id]; S.text[x.id] ??= x.text; });
const act = {
  submit() {
    seedPlanSet(D); applyChecks(); defaultPicks();
    const v = latest(), all = items(D), fixed = D.drafts.filter(x => S.fixed[x.id]).length;
    S.facts = { ...S.facts, submit: { sheets: v.pages, drafted: all.length, human: all.filter(x => x.human).length, fixed } };
    log('applicant', 'Applied', `Plan set v${v.n}${fixed ? `, ${fixed} fixed before submitting` : ''}`); go('submitted', 'permits');
  },
  sendLetter() {
    defaultPicks();
    S.cycle = 1; S.sent = items(D).filter(x => S.pick[x.id]).map(x => x.id);
    S.sent.forEach(id => { S.replies[id] = D.replies.items[id]?.reply ?? ''; }); // demo replies the applicant can change
    S.letters.push({ n: 1, at: Date.now(), items: letterItems(D, S.sent) });
    log('city', 'Letter 1', `${S.sent.length} corrections`); ui.preview = false; go('letter', 'queue');
  },
  sendReplies() {
    S.rounds.push({ n: S.cycle, at: Date.now(), items: S.sent.map(id => ({ id, reply: S.replies[id] || '', files: S.attach[id] || [], mark: markOf(D, id), plan: planCheck(id) || null, version: latest()?.n, ...panelNote(id) })) });
    S.decide = Object.fromEntries(S.sent.map(id => { const m = markOf(D, id); return [id, addressed(D, id) ? 'accept' : m === 'changed' ? null : 'again']; }));
    log('applicant', `Reply ${S.cycle}`, `${S.sent.length} answers`); S.checked = false;
    if (S.autoApprove && S.sent.every(id => addressed(D, id))) { // the city's switch: no extra round when every correction is addressed
      log('city', 'Approved', 'Automatically, every reply complete'); go('approved', 'permits');
    } else go('replied', 'permits');
  },
  approve() { log('city', 'Approved', S.conditions.trim() ? 'With conditions' : `After ${S.cycle} letter${S.cycle === 1 ? '' : 's'}`); go('approved', 'queue'); },
  sendAgain() {
    const again = S.sent.filter(id => S.decide[id] === 'again');
    S.cycle += 1; S.sent = again; S.letters.push({ n: S.cycle, at: Date.now(), items: letterItems(D, again) });
    again.forEach(id => { S.replies[id] = ''; S.attach[id] = []; });
    log('city', `Letter ${S.cycle}`, `${again.length} asked again`); go('letter', 'queue');
  },
  undo() { log('city', 'Approval undone', 'Back to the replies'); go('replied', 'replies', false); },
};

// ---------- next step: what this side does now, from the shared case state only ----------
const pl = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
function nextStep(role, cs) {
  const v = cs.versions[cs.versions.length - 1], R = cs.rounds[cs.rounds.length - 1], f = cs.facts || {};
  const appr = cs.events.findLast(e => e.title === 'Approved'), auto = cs.stage === 'approved' && appr?.note?.startsWith('Automatically');
  const at = t => cs.events.findLast(e => e.title.startsWith(t))?.at;
  if (role === 'applicant') switch (cs.stage) {
    case 'draft': {
      const r = v ? Object.values(v.results) : [], fix = r.filter(x => x.status === 'fix').length, eye = r.filter(x => x.status === 'eye').length;
      return { text: fix ? `Your plan set is missing ${pl(fix, 'item')}.` : 'We found nothing missing in your plan set.',
        done: v ? [`We checked all ${v.pages} sheets. Look at the drawings for the other ${eye}, since we can only check text.`] : [],
        action: { label: 'Submit application', run: 'submit' } };
    }
    case 'submitted': return { text: 'The city is reviewing your plan set.', done: at('Applied') ? [`You submitted it on ${when(at('Applied'))}.`] : [] };
    case 'letter': {
      const L = cs.letters[cs.letters.length - 1], sheets = new Set(L?.items.map(x => x.sheet)).size;
      return { text: `The city sent ${pl(cs.sent.length, 'correction')}. Reply to each one.`,
        done: [`Each one is pinned to its sheet (${pl(sheets, 'sheet')} in all).`, ...(f.check?.cycle === cs.cycle ? [`${f.check.answered} of your ${f.check.n} replies look complete.`] : [])],
        action: { label: 'Send replies', run: 'sendReplies' } };
    }
    case 'replied': return { text: 'The city is checking your replies.', done: at('Reply') ? [`You sent them on ${when(at('Reply'))}.`] : [] };
    default: return { text: 'Your permit is approved.', done: [`It took ${pl(cs.cycle, 'letter')}.`], action: { label: 'See the decision', href: 'decision' } };
  }
  switch (cs.stage) {
    case 'draft': return { text: 'Nothing to review yet.', done: ['The applicant has not submitted.'] };
    case 'submitted': {
      const s = f.submit || {}, kept = Object.values(cs.pick).filter(Boolean).length;
      return { text: `New submission. We drafted ${pl(s.drafted, 'correction')} from its ${s.sheets} sheets.`,
        done: [[s.human ? `${s.human} ${s.human === 1 ? 'needs' : 'need'} your call.` : '', s.fixed ? `The applicant already fixed ${s.fixed}.` : '', 'Untick any you do not want.'].filter(Boolean).join(' ')],
        action: { label: `Send ${pl(kept, 'correction')}`, run: 'sendLetter', disabled: !kept } };
    }
    case 'letter': return { text: "Waiting for the applicant's replies.", done: [`You sent ${pl(cs.sent.length, 'correction')} on ${when(at('Letter'))}.`] };
    case 'replied': {
      const ids = R.items.map(x => x.id), again = ids.filter(id => cs.decide[id] === 'again').length, open = ids.filter(id => !cs.decide[id]).length;
      const ans = R.items.filter(x => x.mark === 'answered').length;
      const done = [`${ans} of ${ids.length} replies look complete.`];
      if (open) return { text: `${pl(open, 'reply needs', 'replies need')} your decision.`, done, action: { label: 'Open the replies', href: 'replies' } };
      if (again) return { text: `${pl(again, 'correction still needs', 'corrections still need')} work.`, done, action: { label: `Send letter ${cs.cycle + 1}`, run: 'sendAgain' } };
      return { text: 'You accepted every reply.', done, action: { label: 'Approve', run: 'approve' } };
    }
    default: return { text: auto ? 'Approved automatically. Every reply was complete.' : 'Approved.',
      done: [`It took ${pl(cs.cycle, 'letter')}.`], action: { label: 'Undo approval', run: 'undo' } };
  }
}
function renderNext(pulse) {
  const bar = document.getElementById('next'), n = nextStep(ROLE, S), a = n.action;
  const btn = !a || (a.href && a.href === current()) ? null : a.href
    ? h('a', { class: 'btn primary', href: `#${a.href}` }, a.label)
    : h('button', { class: 'btn primary', type: 'button', disabled: a.disabled || null, onclick: () => act[a.run]() }, a.label);
  bar.className = `nextbar${a ? '' : ' idle'}`;
  bar.replaceChildren(...[h('div', { class: 'nt' }, h('b', {}, n.text), n.done.length ? h('p', { class: 'nd' }, n.done.join(' ')) : null), btn].filter(Boolean));
  if (pulse) { void bar.offsetWidth; bar.classList.add('pulse'); }
}

// ---------- applicant ----------
async function precheck() {
  const d = await loadCase();
  if (S.stage !== 'draft') return home();
  seedPlanSet(d);
  const v = latest();
  applyChecks();
  const todo = d.drafts.filter(x => v.results[x.id]?.status === 'fix').length, eye = d.drafts.filter(x => v.results[x.id]?.status === 'eye').length;
  const submit = h('button', { class: 'btn primary', type: 'button', onclick: act.submit }, 'Submit application');
  return [
    head(h('span', { class: 'tag cycle' }, 'Draft, not submitted'), cap(d.kind), caseMeta(d), submit), flashLine(),
    h('div', { class: 'grid g-pre' },
      planCard(d, 'Plan set', 'Fix an item, then upload a new version and we check it again.'),
      h('section', { class: 'card' },
        h('h2', {}, `${todo ? `${todo} missing` : 'Nothing missing'}, ${eye} to check on the drawings`),
        h('p', { class: 'lead' }, v ? 'We can only check text. Tick the others once you have checked them on the drawings.' : 'Upload your plan set to check it.'),
        h('ul', { class: 'rows' }, d.drafts.map(x => {
          const r = v?.results[x.id], manual = !r || r.status === 'eye';
          const cb = h('input', { type: 'checkbox', id: `f${x.id}`, disabled: !manual, onchange: e => { S.fixed[x.id] = e.target.checked; save(); route(); } });
          cb.checked = !!S.fixed[x.id];
          return h('li', { class: `draft${S.fixed[x.id] ? ' done' : ''}` }, cb, h('div', {},
            h('h3', {}, h('label', { for: `f${x.id}` }, x.title)), h('p', {}, x.text), h('p', { class: 'refs' }, refs(x)), checkLine(x, r), ruleLine(x)));
        }))))];
}

const statusRow = () => ({
  draft: ['Draft, not submitted', 'cycle', 'You'], submitted: ['In review', null, 'City'], letter: [`Letter ${S.cycle} to answer`, 'human', 'You'],
  replied: [`Reply ${S.cycle} in review`, null, 'City'], approved: [S.conditions ? 'Approved with conditions' : 'Approved', 'ok', 'Nobody'] })[S.stage];
const daysIn = () => { const a = S.events.find(e => e.title === 'Applied'); if (!a) return '—'; const n = Math.floor((Date.now() - a.at) / 864e5); return n ? `${n} day${n === 1 ? '' : 's'}` : 'Today'; };

async function permits() {
  const d = await loadCase();
  const st = statusRow(), next = { draft: ['#precheck', 'Open pre-check'], letter: ['#letter', 'Answer the letter'], approved: ['#decision', 'See the decision'] }[S.stage] || ['#docs', 'Open'];
  return [h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'My permits'), h('p', { class: 'meta' }, `${cityName} land use.`))), flashLine(),
    h('section', { class: 'card' }, h('div', { class: 'scroll' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, ['Permit', 'Project', 'Status', 'Waiting on', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, h('tr', {}, h('td', { class: 'mono' }, PERMIT), h('td', {}, `${cap(d.kind)}, ${d.address.replace(`, ${cityName}`, '')}`),
        h('td', {}, st[1] ? h('span', { class: `tag ${st[1]}` }, st[0]) : h('span', { class: 'dim' }, st[0])),
        h('td', { class: st[2] === 'You' ? 'you' : 'dim' }, st[2]),
        h('td', { class: 'r' }, h('a', { href: next[0] }, next[1])))))))];
}

// ---------- review panel: the Mastra workflow in panel/ (pnpm dev, port 4112) checks every reply ----------
// Each correction goes to its discipline's reviewer, all at once; then the marks are merged, every quote is checked
// against the reply, and the run says whether the city can approve automatically.
const PANEL = `${location.protocol}//${location.hostname}:4112/api/workflows/review-panel`;
const papi = (path, body) => fetch(`${PANEL}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  .then(r => { if (!r.ok) throw new Error(`panel ${r.status}`); return r.json(); });
const REVIEWERS = ['Zoning', 'Drainage', 'Structural', 'Energy', 'Tree', 'Addressing', 'Geotech', 'Other']; // panel/ and fixcheck.yaml
const CODE_CHECKS = [['required-text-on-plan', 'Required text on plan'], ['cited-sheet-changed', 'Cited sheet changed']];
const hashText = t => { let x = 5381; for (let i = 0; i < t.length; i++) x = ((x * 33) ^ t.charCodeAt(i)) >>> 0; return x.toString(36); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
// The reviewer, note and quote check behind a reply's mark, while the reply is the one that was checked.
const panelNote = id => { const l = S.live?.[id]; return l && l.reply === (S.replies[id] ?? '').trim() && l.v === latest()?.n && l.reviewer ? { by: l.reviewer, note: l.note || '', verified: l.verified } : {}; };
const byLine = r => r?.by ? h('p', { class: 'refs' }, [`Checked by the ${r.by} reviewer`, r.note, r.mark !== 'missing' && r.verified === false ? 'its quote is not in the reply' : ''].filter(Boolean).join(' · ')) : null;

// Demo: the case's real replies, then the same with one made vague or left empty. Live calls OpenAI; Recorded replays saved marks.
function fillReplies(d, kind) {
  const vague = S.sent.find(id => item(d, id).topic === 'Drainage') ?? S.sent[0], blank = S.sent[S.sent.length - 1];
  S.sent.forEach(id => { S.replies[id] = d.replies.items[id]?.reply ?? ''; });
  if (kind === 'vague') S.replies[vague] = 'See revised plans.';
  if (kind === 'blank') S.replies[blank] = '';
  S.replySet = kind; S.panelRun = null; // the last run judged the old replies
  S.checked = false; save(); route();
}
// Kept quiet on purpose: the demo starts on Recorded with every reply complete.
const demoBar = d => {
  const opt = (on, label, title, run) => h('button', { class: 'link', type: 'button', 'aria-pressed': String(on), title, onclick: run }, label);
  const mode = S.panelMode || 'recorded', set = S.replySet || 'complete';
  return h('div', { class: 'demobar', role: 'group', 'aria-label': 'Demo options' },
    h('span', {}, 'Demo:'),
    ...['recorded', 'live'].map(m => opt(mode === m, m === 'live' ? 'Live' : 'Recorded',
      m === 'live' ? 'Each reviewer calls the OpenAI API' : 'Replays saved marks for the three reply sets', () => { S.panelMode = m; save(); route(); })),
    h('span', { 'aria-hidden': 'true' }, '·'),
    ...[['complete', 'All complete'], ['vague', 'One vague'], ['blank', 'One unanswered']].map(([k, t]) => opt(set === k, t, null, () => fillReplies(d, k))));
};

function panelGraph() {
  const P = S.panelRun, st = id => P?.steps?.[id];
  const node = (id, label, kind) => {
    const s = st(id), c = !s ? 'wait' : s.status === 'running' ? 'run' : s.status === 'success' ? (s.skipped ? 'skip' : 'done') : s.status === 'failed' ? 'fail' : 'wait';
    return h('li', { class: `pn ${kind} ${c}`, title: s?.skipped ? 'No corrections for this check' : null }, h('span', {}, label), s?.n ? h('small', {}, String(s.n)) : null);
  };
  const row = (...kids) => h('li', {}, h('ul', { class: 'prow' }, ...kids));
  const r = P?.result, secs = P?.ended ? ` in ${((P.ended - P.at) / 1000).toFixed(1)} s` : '';
  const line = !P ? 'Press Check my replies. Each reply goes to the reviewer for its discipline, and they all check at once.'
    : P.error ? `The check stopped: ${P.error}`
    : !r ? 'Checking…'
    : r.autoApprove ? `Every reply is complete and its quote was found${secs}. The city approves when you send.`
    : `${r.open.length} of ${r.open.length + r.addressed.length} need more before the city can approve automatically${secs}.`;
  return h('section', { class: 'card panelg', id: 'panelgraph' },
    h('div', { class: 'phead' }, h('h2', {}, 'How your replies are checked'), P ? h('span', { class: `tag ${P.mode === 'live' ? 'fix' : 'human'}` }, P.mode === 'live' ? 'Live, OpenAI' : 'Recorded') : null),
    h('p', { class: 'meta' }, line),
    h('ol', { class: 'pflow' },
      row(node('sort-by-discipline', 'Sort by discipline', 'code')),
      row(...REVIEWERS.map(n => node(`review-${n.toLowerCase()}`, n, 'ai')), ...CODE_CHECKS.map(([id, l]) => node(id, l, 'code'))),
      row(node('merge-marks', 'Merge marks', 'code')),
      row(node('verify-quotes', 'Check every quote', 'code')),
      row(node('decide', r ? (r.autoApprove ? 'Approve automatically' : 'City reviewer reads the rest') : 'Approve or send to reviewer', 'code'))));
}
const redrawGraph = () => document.getElementById('panelgraph')?.replaceWith(panelGraph());

async function runPanel(d) {
  const v = latest(), mine = v?.cycle === S.cycle && !v.filed; // a plan set uploaded for this letter
  const items = S.sent.map(id => { const x = item(d, id); return { id, discipline: x.topic, text: S.text[id] ?? x.text, reply: (S.replies[id] ?? '').trim() }; });
  const plan = { results: mine ? v.results : {}, prev: mine ? S.versions.findLast(x => x.cycle < S.cycle && x.hashes)?.hashes || [] : [], cur: mine ? v.hashes || [] : [] };
  const mode = S.panelMode || 'recorded';
  const { runId } = await papi('/create-run', {});
  await papi(`/start?runId=${encodeURIComponent(runId)}`, { inputData: { city, mode, items, plan } });
  S.panelRun = { runId, mode, at: Date.now(), steps: {} }; redrawGraph();
  document.getElementById('panelgraph')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  for (;;) {
    await sleep(400);
    const run = await papi(`/runs/${encodeURIComponent(runId)}?fields=steps,result,error`), P = S.panelRun;
    const groups = run.steps?.['sort-by-discipline']?.output?.groups || {};
    P.steps = Object.fromEntries(Object.entries(run.steps || {}).map(([id, s]) => [id, { status: s.status, skipped: !!s.output?.skipped,
      n: id.startsWith('review-') ? (groups[REVIEWERS.find(n => `review-${n.toLowerCase()}` === id)] || []).length : 0 }]));
    if (['success', 'failed', 'canceled'].includes(run.status)) {
      P.ended = Date.now();
      if (run.status !== 'success') { P.error = run.error?.message || run.status; save(); throw new Error(P.error); }
      P.result = run.result; S.live ??= {};
      items.forEach(i => { const m = run.result.replies[i.id]; if (m) S.live[i.id] = { reply: i.reply, v: latest()?.n, status: m.status, verified: m.verified, reviewer: m.reviewer, note: m.note || '' }; });
      save(); return;
    }
    redrawGraph();
  }
}

async function letter() {
  const d = await loadCase();
  if (S.stage !== 'letter') return home();
  const sent = S.sent.map(id => item(d, id));
  ui.sheet = ui.sheet && sent.some(x => x.sheet === ui.sheet) ? ui.sheet : sent[0].sheet;
  const check = h('button', { class: 'btn', type: 'button', onclick: async () => {
    check.disabled = true; check.textContent = 'Checking…';
    try { await runPanel(d); } catch (e) { if (S.panelRun && !S.panelRun.ended) S.panelRun.error = e.message; flash = e.message.startsWith('stamped panel') ? e.message.replace('stamped panel: ', '') : 'The review panel is not running (panel/, pnpm dev on port 4112), so your replies were not checked.'; }
    S.checked = true; S.facts = { ...S.facts, check: { cycle: S.cycle, n: S.sent.length, answered: S.sent.filter(id => markOf(d, id) === 'answered').length } };
    save(); route();
  } }, S.checked ? 'Check again' : 'Check my replies');
  const send = h('button', { class: 'btn primary', type: 'button', onclick: act.sendReplies }, 'Send replies');
  return [
    head(h('span', { class: 'tag cycle' }, `Letter ${S.cycle}`), 'Answer the city', `Reply to each correction and upload your revised plan set. ${S.autoApprove ? 'If every reply is complete, the city approves it right away.' : 'Check your replies before you send them.'}`, [check, send]), flashLine(),
    planCard(d, 'Plan set', 'Upload your revised plan set and we check it against each correction.'),
    demoBar(d), panelGraph(),
    h('div', { class: 'grid g-review', style: 'margin-top:28px' }, sheetView(d, sent),
      h('section', { class: 'card' }, S.cycle === 1 ? h('p', { class: 'note demo' }, "Demo replies. The applicant's real cycle 1 replies are in the case file.") : null,
        h('ul', { class: 'rows' }, sent.map(x => {
        const id = x.id, m = S.checked ? markOf(d, id) : null;
        const file = h('input', { type: 'file', multiple: true, class: 'visually-hidden', id: `a${id}`, onchange: e => {
          S.attach[id] = [...(S.attach[id] || []), ...[...e.target.files].map(f => f.name)]; save(); route(); } });
        return h('li', { class: 'answer', 'data-id': id, 'aria-current': ui.sel === id ? 'true' : null },
          h('div', { class: 'q' }, h('span', { class: 'lbl' }, `${id} · ${x.topic} · Sheet ${x.sheet}`), h('span', {}, S.text[id] ?? x.text), m ? markW(m) : null),
          m ? byLine({ ...panelNote(id), mark: m }) : null,
          S.notes[id] ? h('p', { class: 'note' }, `Reviewer: ${S.notes[id]}`) : null,
          latest()?.cycle === S.cycle ? checkLine(x, planCheck(id)) : null,
          h('textarea', { rows: 2, 'aria-label': `Reply to correction ${id}`, oninput: e => { S.replies[id] = e.target.value; save(); } }, S.replies[id] ?? ''),
          chips(S.attach[id]),
          m === 'weak' || m === 'missing' ? h('p', { class: 'late' }, 'Say what you changed and on which sheet. A reply that just says "Added" often comes back.') : null,
          h('div', { class: 'ops' }, showOn(d, id), file, h('label', { class: 'link', for: `a${id}` }, 'Attach revised sheet'),
            S.attach[id]?.length ? h('button', { class: 'link', type: 'button', onclick: () => { S.attach[id] = []; save(); route(); } }, 'Clear files') : null));
      }))))];
}

async function decision() {
  const d = await loadCase();
  if (S.stage !== 'approved') return home();
  return approvedCard(d, [h('a', { class: 'btn', href: '#docs' }, 'Documents'), h('a', { href: '#timeline' }, 'Timeline'), h('a', { href: '#permits' }, 'Back to my permits')]);
}

// ---------- city ----------
async function queue() {
  const [q, d] = await Promise.all([load('queue'), loadCase()]);
  const st = statusRow(), href = { submitted: '#review', replied: '#replies', approved: '#approved' }[S.stage] || '#docs';
  const live = { permit: PERMIT, kind: cap(d.kind), address: d.address.replace(`, ${cityName}`, ''), status: S.stage === 'submitted' ? 'New submission' : S.stage === 'replied' ? `Reply ${S.cycle} to check` : st[0],
    tone: turn() === 'city' ? 'human' : st[1], wait: st[2] === 'City' ? 'You' : st[2] === 'You' ? 'Applicant' : st[2], days: daysIn(), href: S.stage === 'draft' ? null : href };
  const rows = [live, ...q.filter(p => p.permit !== PERMIT && !p.permit.endsWith('-CN')).map(p => ({ ...p, href: `#permit?p=${p.permit}`, tone: null, status: 'Not opened', wait: 'You', days: '—' }))];
  return [h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Review queue'), h('p', { class: 'meta' }, `Land use, City of ${cityName}.`))), flashLine(),
    h('section', { class: 'card' }, h('div', { class: 'scroll' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, ['Permit', 'Project', 'Status', 'Waiting on', 'In review', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, rows.map(p => h('tr', {},
        h('td', { class: 'mono' }, p.permit), h('td', {}, `${p.kind}, ${p.address}`),
        h('td', {}, p.tone ? h('span', { class: `tag ${p.tone}` }, p.status) : h('span', { class: 'dim' }, p.status)),
        h('td', { class: p.wait === 'You' ? 'you' : 'dim' }, p.wait), h('td', { class: 'dim' }, p.days),
        h('td', { class: 'r' }, p.href ? h('a', { href: p.href }, 'Open') : null)))))))];
}

// Other permits in the queue: read-only, the drafts the factory wrote if there are any.
async function permit() {
  const p = new URLSearchParams(location.hash.split('?')[1] || '').get('p');
  const [q, r] = await Promise.all([load('queue'), load('round-one').catch(() => null)]);
  const row = q.find(x => x.permit === p) || { permit: p, kind: 'Permit', address: '' };
  const drafts = r && r.permit === p ? r.drafts : null;
  return [h('div', { class: 'head' }, h('div', {}, h('div', { class: 'idline' }, h('span', { class: 'mono' }, row.permit), h('span', { class: 'tag cycle' }, 'Not opened')),
      h('h1', {}, row.kind), h('p', { class: 'meta' }, row.address))),
    h('section', { class: 'card' }, drafts
      ? [h('h2', {}, 'Draft corrections'), h('p', { class: 'lead' }, `Drafted from what ${cityName} reviewers asked on past ${r.kind}s.`),
        h('ul', { class: 'rows' }, drafts.map(x => h('li', { class: 'item' }, h('h3', {}, cap(x.topic)), h('p', {}, x.text), clause(x), h('p', { class: 'refs' }, `From ${x.source_permit}`))))]
      : h('p', { class: 'empty' }, 'No plan set on file yet. Drafts appear when the applicant submits.')),
    h('p', { class: 'next' }, h('a', { href: '#queue' }, 'Back to the queue'))];
}

async function review() {
  const d = await loadCase();
  if (S.stage !== 'submitted') return home();
  defaultPicks();
  const all = items(d).filter(x => !S.fixed[x.id]), kept = all.filter(x => S.pick[x.id]);
  const send = h('button', { class: 'btn primary', type: 'button', disabled: !kept.length, onclick: act.sendLetter }, `Send ${kept.length} correction${kept.length === 1 ? '' : 's'}`);
  const preview = h('button', { class: 'btn', type: 'button', onclick: () => { ui.preview = !ui.preview; route(); } }, ui.preview ? 'Close preview' : 'Preview letter');
  const topics = [...new Set([...all.map(x => x.topic), 'Zoning', 'Land Use'])];
  const D = ui.draft;
  const form = ui.adding ? h('form', { class: 'addform', onsubmit: e => {
    e.preventDefault();
    if (!D.title?.trim() || !D.text?.trim() || !D.pin) { ui.err = !D.pin ? 'Click the sheet to place the pin.' : 'Add a title and what the applicant needs to do.'; route(); return; }
    const id = String(items(d).length + 1);
    S.custom.push({ id, title: D.title.trim(), text: D.text.trim(), topic: D.topic || topics[0], sheet: D.pin.sheet, pin: [D.pin.x, D.pin.y], own: true });
    S.pick[id] = true; ui.adding = false; ui.placing = false; ui.draft = {}; ui.err = null; ui.sel = id; save(); route(); scrollToItem(id);
  } },
    h('h3', {}, 'Add a correction'),
    h('label', { class: 'field' }, 'Title', h('input', { value: D.title || '', placeholder: 'What is wrong, in one line', oninput: e => D.title = e.target.value })),
    h('label', { class: 'field' }, 'What the applicant must do', h('textarea', { rows: 3, oninput: e => D.text = e.target.value }, D.text || '')),
    h('label', { class: 'field' }, 'Review', h('select', { onchange: e => D.topic = e.target.value }, topics.map(t => h('option', { value: t, selected: (D.topic || topics[0]) === t ? true : null }, t)))),
    h('p', { class: D.pin ? 'meta' : 'late' }, D.pin ? `Pinned on sheet ${D.pin.sheet}. Click the sheet again to move it.` : 'Click the sheet where it applies.'),
    ui.err ? h('p', { class: 'late', role: 'alert' }, ui.err) : null,
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Add correction'),
      h('button', { class: 'link', type: 'button', onclick: () => { ui.adding = false; ui.placing = false; ui.draft = {}; ui.err = null; route(); } }, 'Cancel')))
    : h('button', { class: 'btn', type: 'button', onclick: () => { ui.adding = true; ui.placing = true; route(); } }, 'Add a correction');
  const auto = h('input', { type: 'checkbox', id: 'auto', onchange: e => { S.autoApprove = e.target.checked; save(); } }); auto.checked = S.autoApprove;
  const autoSw = h('label', { class: 'autosw', for: 'auto', title: 'No second review if each reply or the new plan set shows the fix.' }, auto, 'Approve automatically when every correction is fixed');
  return [
    head(h('span', { class: 'tag cycle' }, 'In review'), cap(d.kind), caseMeta(d), [h('div', { class: 'sendgrp' }, h('div', { class: 'actions' }, preview, send), autoSw)]),
    ui.preview ? h('section', { class: 'card preview' }, h('p', { class: 'meta' }, 'What the applicant will receive:'), letterDoc(d, { n: 1, at: Date.now(), items: letterItems(d, kept.map(x => x.id)) })) : null,
    h('div', { class: 'grid g-review' },
      sheetView(d, all, { off: x => !S.pick[x.id], placing: ui.placing, newPin: D.pin, onPlace: (sheet, x, y) => { D.pin = { sheet, x, y }; route(); } }),
      h('section', { class: 'card' }, h('h2', {}, 'Corrections'),
        h('p', { class: 'lead' }, `These come from what ${cityName} reviewers asked on past ${d.kind}s. Untick, edit or add your own before you send.`),
        h('ul', { class: 'rows' }, all.map(x => {
          const on = S.pick[x.id], editing = ui.edit[x.id];
          const cb = h('input', { type: 'checkbox', id: `c${x.id}`, onchange: e => { S.pick[x.id] = e.target.checked; save(); route(); } });
          cb.checked = on;
          const tag = x.own ? h('span', { class: 'tag fix' }, 'Added by you') : x.human ? h('span', { class: 'tag human' }, 'Your call') : null;
          return h('li', { class: `draft${on ? '' : ' off'}`, 'data-id': x.id, 'aria-current': ui.sel === x.id ? 'true' : null }, cb,
            h('div', {},
              tag ? h('div', { class: 'top' }, tag) : null,
              h('h3', {}, h('label', { for: `c${x.id}` }, `${x.id}. ${x.title}`)),
              editing ? h('textarea', { rows: 3, 'aria-label': `Text of correction ${x.id}`, oninput: e => { S.text[x.id] = e.target.value; save(); } }, S.text[x.id]) : h('p', {}, S.text[x.id]),
              h('p', { class: 'refs' }, refs(x)),
              h('div', { class: 'ops' }, showOn(d, x.id),
                h('button', { class: 'link', type: 'button', onclick: () => { ui.edit[x.id] = !editing; route(); } }, editing ? 'Done' : 'Edit'),
                x.own ? h('button', { class: 'link', type: 'button', onclick: () => { S.custom = S.custom.filter(c => c.id !== x.id); delete S.pick[x.id]; save(); route(); } }, 'Delete') : null)));
        })),
        form))];
}

async function replies() {
  const d = await loadCase();
  if (S.stage !== 'replied') return home();
  const again = S.sent.filter(id => S.decide[id] === 'again'), open = S.sent.filter(id => !S.decide[id]);
  const setD = (id, v) => { S.decide[id] = v; save(); route(); renderNext(); };
  const cond = h('textarea', { rows: 2, placeholder: 'Optional. For example: City Light easement shown on the final plat.', oninput: e => { S.conditions = e.target.value; save(); } }, S.conditions);
  const approve = h('button', { class: 'btn primary', type: 'button', disabled: again.length + open.length > 0, onclick: act.approve }, 'Approve');
  const sendAgain = again.length ? h('button', { class: 'btn primary', type: 'button', onclick: act.sendAgain, disabled: open.length > 0 }, `Send letter ${S.cycle + 1} with ${again.length}`) : null;
  const round = S.rounds[S.rounds.length - 1];
  return [
    head(h('span', { class: 'tag human' }, `Reply ${S.cycle}`), 'Replies to check', `Accept each reply or ask again. Marks come from the reply and plan set v${latest()?.n ?? 1}.`, sendAgain),
    h('section', { class: 'card' }, h('ul', { class: 'rows' }, round.items.map(r => {
      const x = item(d, r.id), dec = S.decide[r.id];
      return h('li', { class: 'check' },
        h('div', { class: 'q' }, h('span', { class: 'lbl' }, `${r.id} · ${x.topic} · Sheet ${x.sheet}`), h('span', {}, S.text[r.id] ?? x.text), markW(r.mark)),
        byLine(r),
        h('p', { class: 'said' }, r.reply || h('span', { class: 'dim' }, 'No reply')),
        chips(r.files), r.plan ? checkLine(x, r.plan) : null,
        h('div', { class: 'decide' },
          h('div', { class: 'seg', role: 'group', 'aria-label': `Decision on correction ${r.id}` },
            h('button', { type: 'button', 'aria-pressed': String(dec === 'accept'), onclick: () => setD(r.id, 'accept') }, 'Accept'),
            h('button', { type: 'button', 'aria-pressed': String(dec === 'again'), onclick: () => setD(r.id, 'again') }, 'Ask again')),
          dec === 'again' ? h('input', { class: 'notein', value: S.notes[r.id] || '', placeholder: 'Note for the applicant. It goes in the next letter.', 'aria-label': `Note on correction ${r.id}`,
            oninput: e => { S.notes[r.id] = e.target.value; save(); } }) : null));
    }))),
    h('section', { class: 'card approve' }, h('h2', {}, 'Approval'),
      h('p', { class: 'meta' }, open.length ? `Decide on ${open.length} more repl${open.length === 1 ? 'y' : 'ies'} first.` : again.length ? `You are asking again on ${again.length}. Accept every reply to approve.` : 'You accepted every reply.'),
      h('label', { class: 'field' }, 'Conditions of approval', cond), h('div', { class: 'actions' }, approve))];
}

// The decision: every correction and how it closed, the stamp on the card's top right edge.
const approvedCard = (d, actions) => {
  const appr = S.events.findLast(e => e.title === 'Approved'), at = appr.at, auto = appr.note?.startsWith('Automatically');
  const key = `stamped:stamp:${ROLE}`, first = sessionStorage.getItem(key) !== String(at); // land once per pane; static after a reload
  if (first) try { sessionStorage.setItem(key, String(at)); } catch {}
  const ids = [...new Set(S.letters.flatMap(L => L.items.map(x => x.id)))];
  const closed = id => {
    const r = [...S.rounds].reverse().find(R => R.items.some(x => x.id === id))?.items.find(x => x.id === id);
    if (!r) return 'Accepted';
    return [r.reply || 'No reply', r.plan?.status === 'pass' ? `shown on plan set v${r.version}` : null].filter(Boolean).join(' · ');
  };
  return [h('section', { class: `card decision${first ? ' landing' : ''}` },
    h('div', { class: 'stampmark', 'aria-hidden': 'true' }, h('b', {}, 'Approved'), h('span', {}, `${PERMIT} · ${new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase()}`)),
    head(h('span', { class: 'tag cond' }, S.conditions.trim() ? 'Approved with conditions' : 'Approved'), cap(d.kind), caseMeta(d)),
    h('div', { class: 'scroll' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, ['Correction', 'Review', 'How it closed'].map(t => h('th', {}, t)))),
      h('tbody', {}, ids.map(id => { const x = item(d, id); return h('tr', {}, h('td', {}, `${id}. ${x.title}`), h('td', { class: 'dim' }, x.topic), h('td', {}, closed(id))); })))),
    S.conditions.trim() ? h('div', { class: 'conds' }, h('h3', {}, 'Conditions'), h('p', {}, S.conditions.trim())) : null,
    h('p', { class: 'when' }, `Approved${auto ? ' automatically' : ''} on ${when(at)}, after ${pl(S.cycle, 'letter')}.`),
    h('div', { class: 'closing' }, actions))];
};
async function approved() {
  const d = await loadCase();
  if (S.stage !== 'approved') return home();
  return approvedCard(d, [h('button', { class: 'btn', type: 'button', onclick: act.undo }, 'Undo approval'), h('a', { href: '#timeline' }, 'See the timeline'), h('a', { href: '#queue' }, 'Back to the queue')]);
}

// ---------- both: documents, timeline ----------
async function docs() {
  const d = await loadCase();
  const sec = (title, kids) => h('section', { class: 'card docsec' }, h('h2', {}, title), kids);
  return [
    head(null, cap(d.kind), caseMeta(d)),
    sec('Plan set', h('ul', { class: 'rows files' },
      S.versions.map(v => h('li', {}, h('span', {}, `v${v.n} · ${v.name}`, h('span', { class: 'mono meta', style: 'display:block' }, `${v.pages} sheets · ${kb(v.size)} · ${when(v.at)}`)), h('span', { class: 'dim' }, v.filed ? 'Filed with the city' : 'Uploaded, saved in this browser'))),
      Object.entries(d.sheets).map(([n, s]) => h('li', {}, h('span', {}, `Sheet ${n}, ${s.title.toLowerCase()}`, h('span', { class: 'mono meta', style: 'display:block' }, 'As filed with the city')), h('a', { href: s.image, target: '_blank', rel: 'noopener' }, 'Open'))),
      S.files.map(f => h('li', {}, h('span', {}, f.name, h('span', { class: 'mono meta', style: 'display:block' }, `Applicant upload · ${kb(f.size)} · ${when(f.at)}`)), h('span', { class: 'dim' }, 'In this browser'))))),
    sec('Letters and replies', S.letters.length ? S.letters.map(L => {
      const R = S.rounds.find(r => r.n === L.n);
      return h('details', { class: 'doc', open: L.n === S.letters.length ? true : null },
        h('summary', {}, `Letter ${L.n} · ${L.items.length} correction${L.items.length === 1 ? '' : 's'} · ${when(L.at)}`, R ? ` · replied ${when(R.at)}` : ' · not answered yet'),
        letterDoc(d, L),
        R ? h('div', { class: 'replyset' }, h('h3', {}, `Reply ${R.n}`), h('ul', { class: 'rows' }, R.items.map(r => h('li', {},
          h('span', { class: 'lbl' }, `To ${r.id}`), h('p', {}, r.reply || '(no reply)'), chips(r.files),
          ROLE === 'city' ? markW(r.mark) : null)))) : null);
    }) : h('p', { class: 'empty' }, 'No letters yet.')),
    S.stage === 'approved' ? sec('Decision', h('p', {}, `Approved${S.conditions.trim() ? ` with conditions: ${S.conditions.trim()}` : ''}.`)) : null];
}

async function timeline() {
  const d = await loadCase();
  const ev = S.events, next = { draft: ['applicant', 'Apply'], submitted: ['city', 'Letter 1'], letter: ['applicant', `Reply ${S.cycle}`], replied: ['city', 'Decision'] }[S.stage];
  const all = [...ev.map(e => ({ ...e })), ...(next ? [{ who: next[0], title: next[1], note: 'Next', next: true }] : [])];
  const x = i => `${all.length === 1 ? 50 : 9 + i * 82 / (all.length - 1)}%`;
  return [
    head(h('span', { class: `tag ${S.stage === 'approved' ? 'ok' : 'cycle'}` }, S.stage === 'approved' ? 'Approved' : 'In progress'), cap(d.kind), caseMeta(d)),
    h('section', { class: 'card tl', 'aria-label': 'Timeline' },
      h('div', { class: 'lanes' }, h('span', {}, 'City'), h('span', {}, 'Applicant')),
      h('div', { class: 'track' }, h('div', { class: 'axis' }),
        all.map((e, i) => h('div', { class: `ev ${e.who}${e.next ? ' is-next' : ''}`, style: `left:${x(i)}` },
          h('i', { 'aria-hidden': 'true' }),
          h('div', { class: 'lab' }, h('b', {}, e.title), h('span', { class: 'mono' }, e.at ? when(e.at) : 'Next'), e.note && !e.next ? h('span', {}, e.note) : null))))),
    ev.length ? null : h('p', { class: 'meta', style: 'margin-top:16px' }, 'Nothing has happened on this permit yet.')];
}

// ---------- city admin: rules, and the Update rules panel that starts a factory run ----------
// The factory (master, `pnpm run dev` in factory/) serves its workflow API on port 4111. A run builds the change,
// the gate scores it on held-out permits, and a pass merges into the app branch this page is served from.
const FACTORY = `${location.protocol}//${location.hostname}:4111/api/workflows`;
const RKEY = `stamped:rules:${city}`;
const RULE_JOB = 'seattle-round-one', RULE_QUARTER = '2025Q2';
// Presets: a plain title the admin reads, and the exact instruction the agents get.
const PRESETS = [
  { title: 'Show the rule behind each suggestion', hint: 'Each suggestion gets the code clause reviewers cite for it.',
    ask: `Show the code clause behind each suggestion. In cities/${city}/build.py add code and code_text to each topic: the clause cited most often in that topic's training comments, with its text taken word for word from ~/.stamped/train/${city}/code.jsonl; code: null when the topic's comments cite no clause in code.jsonl. Carry code and code_text into each draft of web/data/${city}/round-one.json.` },
];
// Every proposal ends with this, so a passing change shows up on screen and leaves the ranking alone unless asked.
const SUFFIX = ` Then rebuild the rules and regenerate web/data/${city}/round-one.json with stamped-screen for the same permit, keeping its measured line. Do not change the topic ranking unless this change asks for it.`;
const STEP = { 'replay-quarter-of-letters': 'Load the quarter', 'gate-scores-live-app': 'Gate scores the live app', 'refresh-second-letter-rates': 'Refresh rates',
  'report-failing-checks': 'Report failing checks', 'open-change-job': 'Open a job',
  'read-job-file': 'Read the job', 'cut-job-branch-from-app': 'Copy the app for the agents', 'agent-writes-spec': 'Planner writes the spec',
  'agent-writes-code': 'Implementer writes the change', 'agent-reviews-diff': 'Reviewer checks the change', 'agent-fixes-review-issues': 'Fixer addresses review',
  'block-forbidden-paths': 'Guard checks the files touched', 'gate-scores-held-out-permits': 'Gate tests on 100 hidden past permits',
  'merge-into-app-or-reject': 'Merge or reject', 'retry-or-person-decides': 'Retry or ask a person' };
const rload = () => { try { return JSON.parse(localStorage.getItem(RKEY)) || {}; } catch { return {}; } };
let R = rload();
const rsave = () => { try { localStorage.setItem(RKEY, JSON.stringify(R)); } catch {} };
const api = (path, body) => fetch(`${FACTORY}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  .then(r => { if (!r.ok) throw new Error(`factory ${r.status}`); return r.json(); });
const freshRules = () => fetch(`data/${city}/round-one.json`, { cache: 'no-store' }).then(r => r.json());

// Every step output in a run, nested workflows included, in the order the run reports them.
const WRAPPERS = new Set(['agents-build-change', 'build-and-gate-try', 'fix-then-review-again', 'no-change-needed']); // nested workflows: their steps are listed
const stepList = steps => Object.entries(steps || {}).map(([id, s]) => ({ id: id.split('.').pop(), status: s.status, output: s.output, at: s.startedAt || 0 }))
  .filter(s => !WRAPPERS.has(s.id));
// The factory's loops (factory/src/mastra/steps.ts): a try is plan to gate, a job gets MAX_TRIES of them before a
// person decides; inside a try the reviewer's issues are fixed up to FIX_ROUNDS times.
const MAX_TRIES = 3, FIX_ROUNDS = 2;
function loops(steps) {
  const all = Object.entries(steps || {}).map(([id, s]) => [id.split('.').pop(), s]);
  const outs = all.map(([, s]) => s.output).filter(o => o && typeof o === 'object');
  const fix = all.find(([id]) => id === 'fix-then-review-again')?.[1];
  const guard = all.find(([id]) => id === 'block-forbidden-paths')?.[1];
  return { try: Math.max(0, ...outs.map(o => o.try || 0)),
    fixRound: fix?.status === 'running' ? fix.metadata?.iterationCount || 0 : 0, // the wrapper keeps an earlier try's count until it runs again
    guardFail: guard?.status === 'success' && !!guard.output?.issues?.[0]?.startsWith('guard:') };
}
// The run's gate results: the live app's ("before") and the last try's ("after").
function gateOf(run) {
  const list = stepList(run.steps);
  const before = list.find(s => s.id === 'gate-scores-live-app')?.output?.checks || [];
  const tries = [run.result, ...Object.values(run.result || {}), ...list.map(s => s.output).reverse()].filter(o => o && Array.isArray(o.checks) && 'passed' in o);
  const last = tries[0];
  return { before, after: last?.checks || [], passed: last?.passed === true, receipt: last?.receipt || '' };
}

let poll = null;
async function watchRun() {
  if (!R.runId || R.outcome) return;
  try {
    const run = await api(`/improve/runs/${R.runId}?fields=steps,result,error`);
    R.steps = stepList(run.steps).map(s => [s.id, s.status, s.at]);
    Object.assign(R, loops(run.steps));
    if (['success', 'failed', 'suspended', 'canceled'].includes(run.status)) {
      const g = gateOf(run);
      // a canceled run never reached a verdict: it stopped, it was not rejected
      R.outcome = run.status === 'failed' || run.status === 'canceled' ? 'error' : g.passed ? 'passed' : run.status === 'suspended' ? 'needs-decision' : 'rejected';
      R.gate = g; R.error = run.error?.message || ''; R.ended = Date.now();
      delete cache['round-one'];
    }
    rsave();
  } catch (e) { R.offline = true; }
  if (location.hash.startsWith('#rules')) route();
  if (!R.outcome) poll = setTimeout(watchRun, 3000);
}

async function startRun(text, ask) {
  const counts = await api('/run-counts');
  if (Object.values(counts).some(c => c.running || c.suspended)) throw new Error('The factory is busy with another run. Try again when it finishes.');
  const before = (await freshRules()).drafts;
  const { runId } = await api('/improve/create-run', {});
  // /start answers once the run is going (start-async would wait for the whole run)
  await api(`/improve/start?runId=${encodeURIComponent(runId)}`, { inputData: { job: RULE_JOB, quarter: RULE_QUARTER, proposal: ask + SUFFIX } });
  R = { runId, text, ask, before, at: Date.now(), steps: [] }; rsave();
}

const draftKey = x => JSON.stringify([x.topic, x.text, x.code ?? null, x.code_text ?? null]);
// The run as the steps of the flow chart; every factory step belongs to one.
const STAGES = [
  ['check', "Check today's app", ['replay-quarter-of-letters', 'gate-scores-live-app', 'refresh-second-letter-rates', 'report-failing-checks']],
  ['plan', 'Agent plans the change', ['open-change-job', 'read-job-file', 'cut-job-branch-from-app', 'agent-writes-spec']],
  ['build', 'Agents build the change', ['agent-writes-code']],
  ['review', 'Agent reviews and fixes', ['agent-reviews-diff', 'agent-fixes-review-issues']],
  ['guard', 'Block edits to the test', ['block-forbidden-paths']],
  ['gate', 'Test on 100 hidden past permits', ['gate-scores-held-out-permits']],
  ['live', 'Change goes live', ['merge-into-app-or-reject', 'retry-or-person-decides']],
];
const stageOf = id => STAGES.findIndex(([, , ids]) => ids.includes(id));
function stageStates() {
  // Where the run is: the step that started last. A retry reuses step names, so the later steps of an earlier
  // try still read "success"; only the start times say they are behind the current one.
  const cur = (R.steps || []).filter(([id]) => stageOf(id) >= 0).reduce((a, b) => (!a || (b[2] || 0) >= (a[2] || 0) ? b : a), null);
  const at = cur ? stageOf(cur[0]) : -1;
  const lost = R.outcome === 'rejected' || R.outcome === 'needs-decision'; // the test or the guard said no: nothing went live
  const stop = R.outcome === 'passed' ? STAGES.length : lost ? stageOf(R.guardFail ? 'block-forbidden-paths' : 'gate-scores-held-out-permits') : at;
  return STAGES.map(([key, label], i) => {
    const state = i < stop ? 'done' : i > stop || at < 0 ? 'wait' : R.outcome ? 'failed' : 'now';
    const detail = state !== 'now' ? null : key === 'review' && R.fixRound ? `Fix round ${R.fixRound} of ${FIX_ROUNDS}` : STEP[cur[0]] || cur[0];
    return { key, label, state, detail };
  });
}
const mins = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const r1 = cs => { const m = (cs.find(c => c.id === 'R1')?.summary || '').match(/([+-][\d.]+)%/); return m ? `${m[1]} pts` : null; };
const checkRows = cs => h('ul', { class: 'checks' }, cs.map(c => h('li', {}, h('span', { class: `tag ${c.pass ? 'ok' : 'cond'}` }, `${c.id} ${c.pass ? 'pass' : 'fail'}`), ' ', c.summary || '')));

// The whole flow as a chart. Static drawing; the run's stage states light up the boxes (data-k = stage key).
const FLOW = (() => {
  const box = (k, y, t, cls = '') => `<g data-k="${k}" class="${cls}"><rect x="60" y="${y}" width="200" height="44" rx="${cls ? 22 : 3}"/><text x="160" y="${y + 27}">${t}</text></g>`;
  const two = (k, y, a, b, cls = '') => `<g data-k="${k}" class="${cls}"><rect x="50" y="${y}" width="220" height="58" rx="${cls ? 29 : 3}"/><text x="160" y="${y + 25}">${a}</text><text x="160" y="${y + 44}">${b}</text></g>`;
  const down = (y1, y2, x = 160) => `<path class="ln" d="M${x} ${y1}V${y2 - 2}" marker-end="url(#ah)"/>`;
  return `<svg viewBox="0 0 400 760" role="img" aria-label="Check today's app, open a job, an agent plans the change, agents build it, an agent reviews and fixes it in up to ${FIX_ROUNDS} rounds, edits to the test are blocked, then the gate tests it on 100 hidden past permits. A pass goes live. A fail retries from the plan, and after ${MAX_TRIES} tries a person decides.">
    <defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z"/></marker></defs>
    ${box('check', 8, "Check today's app")}${down(52, 82)}
    ${box('job', 82, 'Open a job')}${down(126, 156)}
    ${box('plan', 156, 'Agent plans the change', 'agent')}${down(200, 230)}
    ${box('build', 230, 'Agents build the change', 'agent')}${down(274, 304)}
    ${two('review', 304, 'Agent reviews and fixes', `(up to ${FIX_ROUNDS} fix rounds)`, 'agent')}${down(362, 392)}
    ${box('guard', 392, 'Block edits to the test')}${down(436, 466)}
    <g data-k="gate"><path d="M160 466L290 546L160 626L30 546z"/><text x="160" y="541">Gate: test on 100</text><text x="160" y="560">hidden past permits</text></g>
    <path class="ln" d="M95 586V696" marker-end="url(#ah)"/><text class="lb" x="87" y="660" style="text-anchor:end">pass</text>
    <path class="ln" d="M225 586V696" marker-end="url(#ah)"/><text class="lb" x="233" y="660" style="text-anchor:start">fail</text>
    <g data-k="live" class="end"><rect x="10" y="698" width="150" height="50" rx="3"/><text x="85" y="728">Change goes live</text></g>
    <g data-k="retry" class="warn"><path d="M176 723L190 698H376L390 723L376 748H190z"/><text x="283" y="719">Retry; a person decides</text><text x="283" y="738">after ${MAX_TRIES} tries</text></g>
    <path class="ln" d="M360 698V178H262" marker-end="url(#ah)"/><text class="lb" x="352" y="440" style="text-anchor:end">retry</text>
  </svg>`;
})();
function flowChart(states) {
  const d = h('div', { class: 'flow' });
  d.innerHTML = FLOW;
  for (const s of states) d.querySelector(`[data-k="${s.key}"]`)?.classList.add(s.state);
  // "Open a job" is the first moment of the plan step: done as soon as planning is under way
  if (['now', 'done', 'failed'].includes(states.find(s => s.key === 'plan')?.state)) d.querySelector('[data-k="job"]').classList.add('done');
  return d;
}

async function rules() {
  let r, online = true;
  try { r = await freshRules(); } catch { r = { drafts: [] }; }
  // don't hold the page on a slow or missing factory
  try { await Promise.race([api('/run-counts'), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 1500))]); } catch { online = false; }
  const busy = R.runId && !R.outcome;
  if (busy && !poll) watchRun();
  const prev = R.outcome === 'passed' && R.before ? new Set(R.before.map(draftKey)) : null;
  const changed = x => !!prev && !prev.has(draftKey(x));
  const nChanged = (r.drafts || []).filter(changed).length;
  const preset = PRESETS.find(p => p.title === ui.rulePreset);

  // 1. What to change
  const box = h('textarea', { rows: 2, id: 'change', placeholder: 'Or describe one, for example: "Reviewers now ask for an arborist report on every lot with a tree over 24 inches."', disabled: busy }, preset ? '' : ui.ruleText || '');
  box.addEventListener('input', e => { ui.ruleText = e.target.value; if (ui.rulePreset) { ui.rulePreset = null; route(); } });
  const ask = preset ? preset.ask : (ui.ruleText || '').trim();
  const start = h('button', { class: 'btn primary', type: 'button', disabled: busy || !online || !ask, onclick: async () => {
    ui.ruleErr = null;
    try { await startRun(preset ? preset.title : ask, ask); poll = null; watchRun(); ui.rulePreset = null; ui.ruleText = ''; } catch (e) { ui.ruleErr = e.message; }
    route();
  } }, busy ? 'The factory is working…' : 'Update rules');
  const form = h('section', { class: 'card rulesform' },
    h('h2', {}, 'Update rules'),
    h('p', { class: 'lead' }, 'Pick a change or describe one. Agents build it, then a test runs it on 100 hidden past permits. It goes live only if it passes.'),
    h('details', { class: 'how', open: !!ui.howOpen, ontoggle: e => { ui.howOpen = e.target.open; } }, h('summary', {}, 'How an update works'), flowChart(R.runId ? stageStates() : [])),
    online ? null : h('p', { class: 'err' }, 'The factory is offline. Start it with pnpm run dev in factory/.'),
    h('div', { class: 'presets' }, PRESETS.map(p => h('button', { type: 'button', class: `preset${preset === p ? ' on' : ''}`, 'aria-pressed': String(preset === p), disabled: busy,
      onclick: () => { ui.rulePreset = preset === p ? null : p.title; route(); } }, h('b', {}, p.title), h('span', {}, p.hint)))),
    box, ui.ruleErr ? h('p', { class: 'err' }, ui.ruleErr) : null, start);

  // 2. Progress and result
  let run = null;
  if (R.runId) {
    const st = stageStates(), icon = { done: '✓', now: '…', failed: '✕', wait: '' };
    const end = R.ended || Date.now();
    const banner = {
      passed: ['ok', 'Live now', `It passed the test and the suggestions below are updated${nChanged ? ` (${nChanged} changed, highlighted)` : ''}.`],
      rejected: ['bad', 'Not shipped', R.guardFail ? 'It changed files it may not touch, so it was not tested and nothing changed.' : 'It failed the test on 100 hidden past permits, so nothing changed.'],
      'needs-decision': ['warn', 'Needs a person', 'It did not pass on any try. Someone needs to decide whether to retry or drop it.'],
      error: ['bad', 'Stopped', 'The run stopped before the test could decide. Nothing changed.'],
    }[R.outcome];
    const b4 = r1(R.gate?.before || []), af = r1(R.gate?.after || []);
    run = h('section', { class: `card runcard${R.outcome ? ` ${banner[0]}` : ''}`, 'aria-live': 'polite' },
      h('div', { class: 'top' }, h('h2', {}, R.outcome ? banner[1] : 'Working on it'), h('span', { class: 'meta' }, R.try > 1 && !R.outcome ? `Try ${R.try} of ${MAX_TRIES} · ` : null, `${R.outcome ? 'took' : 'running'} ${mins(end - R.at)}`, R.try > 1 && R.outcome ? ` · ${R.try} tries` : null,
        // a finished run stays on the page until dismissed; this only forgets it in this browser
        R.outcome ? [' · ', h('button', { class: 'link', type: 'button', onclick: () => { R = {}; localStorage.removeItem(RKEY); ui.onlyChanged = false; route(); } }, 'Dismiss')] : null)),
      h('p', { class: 'asked' }, '“', R.text, '”'),
      h('ol', { class: 'stages' }, st.map(s => h('li', { class: s.state }, h('i', { 'aria-hidden': 'true' }, icon[s.state]), h('span', {}, s.label, s.detail ? h('small', {}, s.detail) : null)))),
      banner ? h('p', { class: 'say' }, banner[2]) : null,
      b4 ? h('p', { class: 'score' }, 'Reviewer topics found, compared with one list for every permit: ', h('b', {}, `today ${b4}`), af ? [' → ', h('b', {}, `with the change ${af}`), af === b4 ? ' (unchanged)' : ''] : null) : null,
      R.outcome === 'passed' && nChanged ? h('p', {}, h('a', { href: '#rules', onclick: e => { e.preventDefault(); ui.onlyChanged = true; route().then(() => document.getElementById('suggestions')?.scrollIntoView({ behavior: 'smooth' })); } }, `See the ${nChanged} changed suggestions`)) : null,
      R.error ? h('p', { class: 'err' }, R.error) : null,
      // the page is rebuilt on every poll: remember whether Details is open
      h('details', { class: 'more', open: !!ui.runDetails, ontoggle: e => { ui.runDetails = e.target.open; } }, h('summary', {}, 'Details'),
        R.gate?.before?.length ? [h('h3', {}, "Test results, today's app"), checkRows(R.gate.before)] : null,
        R.gate?.after?.length ? [h('h3', {}, 'Test results, with the change'), checkRows(R.gate.after)] : null,
        h('h3', {}, 'What the agents were told'), h('p', { class: 'refs' }, R.ask || R.text),
        h('p', { class: 'refs' }, `Run ${R.runId}${R.gate?.receipt ? ` · receipt ${R.gate.receipt}` : ''}`)));
  }

  // 3. The suggestions, with changes marked
  const only = ui.onlyChanged && nChanged;
  const shown = (r.drafts || []).filter(x => !only || changed(x));
  const list = h('section', { class: 'card', id: 'suggestions' },
    h('div', { class: 'top' }, h('h2', {}, 'What reviewers see now'),
      nChanged ? h('label', { class: 'toggle' }, h('input', { type: 'checkbox', checked: !!ui.onlyChanged, onchange: e => { ui.onlyChanged = e.target.checked; route(); } }), ` Only the ${nChanged} changed`) : null),
    h('p', { class: 'lead' }, `Suggestions for a new ${r.kind || 'permit'} (sample ${r.permit}), built from these rules. Each is a real comment from a past ${cityName} review. Changes from an update show up here.`),
    h('ul', { class: 'rows' }, shown.map(x => h('li', { class: `item${changed(x) ? ' upd' : ''}` },
      h('div', { class: 'top' }, h('h3', {}, cap(x.topic)), changed(x) ? h('span', { class: 'tag ok' }, 'Changed') : null),
      h('p', {}, x.text),
      clause(x),
      h('p', { class: 'refs' }, `From ${x.source_permit}`)))));

  return [h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Rules'), h('p', { class: 'meta' }, `What Stamped suggests to ${cityName} reviewers, and how to change it.`))),
    h('div', { class: 'stack' }, run, form, list)];
}

// ---------- shell ----------
const ROLES = {
  applicant: { home: 'permits', persona: 'Applicant', nav: [['permits', 'My permits']] },
  city: { home: 'queue', persona: `City of ${cityName} reviewer`, nav: [['queue', 'Review queue'], ['rules', 'Rules']] },
};
const routes = {
  permits: ['applicant', permits], precheck: ['applicant', precheck], letter: ['applicant', letter], decision: ['applicant', decision],
  queue: ['city', queue], permit: ['city', permit], review: ['city', review], replies: ['city', replies], approved: ['city', approved], rules: ['city', rules],
  docs: [null, docs], timeline: [null, timeline],
};
// Pages inside the permit share one tab bar: the step that is open now, then Documents and Timeline.
const CASE = new Set(['precheck', 'letter', 'decision', 'review', 'replies', 'approved', 'docs', 'timeline']);
const stepTab = () => (ROLE === 'applicant'
  ? { draft: ['precheck', 'Pre-check'], letter: ['letter', `Letter ${S.cycle}`], approved: ['decision', 'Decision'] }
  : { submitted: ['review', 'Review'], replied: ['replies', `Reply ${S.cycle}`], approved: ['approved', 'Decision'] })[S.stage];
const caseTabs = want => h('nav', { class: 'casetabs', 'aria-label': `Permit ${PERMIT}` },
  [stepTab(), ['docs', 'Documents'], ['timeline', 'Timeline']].filter(Boolean).map(([k, t]) => h('a', { href: `#${k}`, 'aria-current': k === want ? 'page' : null }, t)));
let last;
async function route() {
  const want = location.hash.slice(1).split('?')[0];
  if (!routes[want] || (routes[want][0] && routes[want][0] !== ROLE)) { location.replace(`#${ROLES[ROLE].home}`); return; }
  if (last !== want) { ui.dirty = false; ui.sel = null; ui.sheet = null; ui.preview = false; ui.adding = false; ui.placing = false; ui.draft = {}; ui.err = null; }
  const render = routes[want][1], r = ROLES[ROLE];
  // changing the rules is the city admin's job, not a reviewer's: the role label says so on that page
  document.getElementById('persona').textContent = want === 'rules' ? `City of ${cityName} admin` : r.persona;
  const navKey = want === 'permit' || CASE.has(want) ? r.home : want;
  const badge = { [r.home]: turn() === ROLE ? 1 : 0 };
  document.getElementById('nav').replaceChildren(...r.nav.map(([k, t]) => h('a', { href: `#${k}`, 'aria-current': k === navKey ? 'page' : null }, t,
    badge[k] ? h('span', { class: 'badge', 'aria-label': 'Needs you' }, badge[k]) : null)));
  renderNext();
  try {
    const nodes = (await render()).filter(Boolean);
    if (CASE.has(want) && nodes.length) nodes.splice(nodes[0].classList.contains('head') ? 1 : 0, 0, caseTabs(want));
    $app.replaceChildren(...nodes);
  }
  catch (e) { $app.replaceChildren(h('p', { class: 'err' }, `Could not load ${e.message}.`)); }
  if (last !== want) { scrollTo(0, 0); if (last) $app.focus({ preventScroll: true }); }
  last = want;
}
$app.addEventListener('input', e => { if (e.target.matches('textarea, input:not([type=checkbox]):not([type=file])')) ui.dirty = true; });
addEventListener('hashchange', route);
loadCase().then(d => { D = d; seedPlanSet(D); route(); }).catch(e => $app.replaceChildren(h('p', { class: 'err' }, `Could not load ${e.message}.`)));
