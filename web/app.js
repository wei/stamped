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
const loadCase = () => load(`case-${PERMIT}`);
const cap = s => s[0].toUpperCase() + s.slice(1);
const caseMeta = d => [d.address.replace(`, ${cityName}`, ''), d.zone && `Zone ${d.zone}`, d.scope].filter(Boolean).join(' · ');
const refs = x => [x.topic, `Sheet ${x.sheet}`, ...(x.refs || [])].join(' · ');
const when = t => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const kb = n => n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;

// ---------- case state (browser only) ----------
// stage: draft -> submitted -> letter -> replied -> approved (replied goes back to letter for another cycle)
const KEY = `stamped:v2:${city}:${PERMIT}`;
const fresh = () => ({ stage: 'draft', cycle: 0, fixed: {}, pick: {}, text: {}, custom: [], sent: [], replies: {}, attach: {}, checked: false,
  decide: {}, notes: {}, letters: [], rounds: [], files: [], conditions: '', messages: [], seen: { applicant: 0, city: 0 }, events: [] });
const parse = v => { try { return { ...fresh(), ...JSON.parse(v) }; } catch { return fresh(); } };
let S = parse(localStorage.getItem(KEY));
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };
addEventListener('storage', e => { if (e.key === KEY) { S = e.newValue ? parse(e.newValue) : fresh(); route(); } });
const log = (who, title, note) => S.events.push({ at: Date.now(), who, title, note });
const nav = hash => { if (location.hash === `#${hash}`) route(); else location.hash = hash; };
let flash = null; // one-line confirmation shown once on the list page an action lands on
const go = (stage, hash, msg) => { S.stage = stage; save(); flash = msg; nav(hash); };
// A page with nothing to do at this stage goes back to the list instead of showing a dead end.
const home = () => { location.replace(`#${ROLES[ROLE].home}`); return []; };
const flashLine = () => { const f = flash; flash = null; return f ? h('p', { class: 'sent', role: 'status' }, f) : null; };
let ui = { sel: null, sheet: null, edit: {}, preview: false, adding: false, placing: false, draft: {} };
const reset = () => { S = fresh(); ui = { sel: null, sheet: null, edit: {}, preview: false, adding: false, placing: false, draft: {} }; save(); nav(ROLES[ROLE].home); };
document.getElementById('reset').addEventListener('click', () => { if (confirm('Start the case over? Both sides are cleared.')) reset(); });
const items = d => [...d.drafts, ...S.custom];
const item = (d, id) => items(d).find(x => x.id === id);
const turn = () => ({ draft: 'applicant', submitted: 'city', letter: 'applicant', replied: 'city' })[S.stage] || null;
const unread = () => S.messages.slice(S.seen[ROLE] || 0).filter(m => m.who !== ROLE).length;

const ICON = {
  answered: 'M4 10.5l4 4 8-9',
  weak: 'M10 4v7M10 15v.5',
  missing: 'M5 5l10 10M15 5L5 15',
  changed: 'M4 14l9-9 3 3-9 9H4z',
  file: 'M6 3h6l4 4v10H6zM12 3v4h4',
};
const LABEL = { answered: 'Answered', weak: 'Weak', missing: 'Missing', changed: 'Not marked, read it' };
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
  const r = (S.replies[id] ?? '').trim(), m = S.cycle === 1 ? d.replies.items[id] : null;
  if (!r) return 'missing';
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
    h('p', { class: 'caption' }, o.placing ? 'Click the sheet where the correction applies.' : 'From the submitted plan set, title block cropped, contact details hidden. Click the sheet to open it full size.'));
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

// ---------- applicant ----------
async function precheck() {
  const d = await loadCase();
  if (S.stage !== 'draft') return home();
  const n = Object.values(S.fixed).filter(Boolean).length;
  const submit = h('button', { class: 'btn primary', type: 'button', onclick: () => {
    log('applicant', 'Applied', n ? `Fixed ${n} before submitting` : `Plan set, ${d.plan_set.sheets} sheets`); go('submitted', 'permits', 'Submitted. The city has your plan set.');
  } }, 'Submit application');
  const pick = h('input', { type: 'file', multiple: true, class: 'visually-hidden', id: 'up', onchange: e => {
    for (const f of e.target.files) S.files.push({ name: f.name, size: f.size, at: Date.now() }); save(); route();
  } });
  return [
    head(h('span', { class: 'tag cycle' }, 'Draft, not submitted'), cap(d.kind), caseMeta(d), submit),
    h('div', { class: 'grid g-pre' },
      h('section', { class: 'card' }, h('h2', {}, 'Your files'),
        h('ul', { class: 'rows files' },
          h('li', {}, h('span', {}, `${d.plan_set.name}, ${d.plan_set.sheets} sheets`, h('span', { class: 'mono meta', style: 'display:block' }, d.plan_set.file)), h('span', { class: 'state' }, 'Read')),
          S.files.map((f, i) => h('li', {}, h('span', {}, f.name, h('span', { class: 'mono meta', style: 'display:block' }, kb(f.size))),
            h('button', { class: 'link', type: 'button', onclick: () => { S.files.splice(i, 1); save(); route(); } }, 'Remove')))),
        pick, h('label', { class: 'btn', for: 'up' }, 'Add files'),
        h('p', { class: 'meta small' }, 'Files stay in this browser. Nothing is uploaded.')),
      h('section', { class: 'card' },
        h('h2', {}, `${d.drafts.length} things ${cityName} reviewers usually ask on a ${d.kind}`),
        h('p', { class: 'lead' }, 'Fix them on the plan set and tick each one. The reviewer sees what you ticked.'),
        h('ul', { class: 'rows' }, d.drafts.map(x => {
          const cb = h('input', { type: 'checkbox', id: `f${x.id}`, onchange: e => { S.fixed[x.id] = e.target.checked; save(); route(); } });
          cb.checked = !!S.fixed[x.id];
          return h('li', { class: `draft${S.fixed[x.id] ? ' done' : ''}` }, cb, h('div', {},
            h('h3', {}, h('label', { for: `f${x.id}` }, x.title)), h('p', {}, x.text), h('p', { class: 'refs' }, refs(x))));
        }))))];
}

const statusRow = () => ({
  draft: ['Draft, not submitted', 'cycle', 'You'], submitted: ['In review', null, 'City'], letter: [`Letter ${S.cycle} to answer`, 'human', 'You'],
  replied: [`Reply ${S.cycle} in review`, null, 'City'], approved: [S.conditions ? 'Approved with conditions' : 'Approved', 'ok', 'Nobody'] })[S.stage];
const daysIn = () => { const a = S.events.find(e => e.title === 'Applied'); if (!a) return '—'; const n = Math.floor((Date.now() - a.at) / 864e5); return n ? `${n} day${n === 1 ? '' : 's'}` : 'Today'; };

async function permits() {
  const d = await loadCase();
  const st = statusRow(), next = { draft: ['#precheck', 'Open pre-check'], letter: ['#letter', 'Answer the letter'], approved: ['#decision', 'See the decision'] }[S.stage] || ['#docs', 'Documents'];
  return [h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'My permits'), h('p', { class: 'meta' }, `${cityName} land use.`))), flashLine(),
    h('section', { class: 'card' }, h('div', { class: 'scroll' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, ['Permit', 'Project', 'Status', 'Waiting on', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, h('tr', {}, h('td', { class: 'mono' }, PERMIT), h('td', {}, `${cap(d.kind)}, ${d.address.replace(`, ${cityName}`, '')}`),
        h('td', {}, st[1] ? h('span', { class: `tag ${st[1]}` }, st[0]) : h('span', { class: 'dim' }, st[0])),
        h('td', { class: st[2] === 'You' ? 'you' : 'dim' }, st[2]),
        h('td', { class: 'r' }, h('a', { href: next[0] }, next[1])))))))];
}

async function letter() {
  const d = await loadCase();
  if (S.stage !== 'letter') return home();
  const sent = S.sent.map(id => item(d, id));
  ui.sheet = ui.sheet && sent.some(x => x.sheet === ui.sheet) ? ui.sheet : sent[0].sheet;
  const check = h('button', { class: 'btn', type: 'button', onclick: () => {
    check.disabled = true; check.textContent = 'Checking…';
    setTimeout(() => { S.checked = true; save(); route(); }, 700); // shortcut: stored marks for the real replies; a backend would call stamped/marker.py
  } }, S.checked ? 'Check again' : 'Check my replies');
  const send = h('button', { class: 'btn primary', type: 'button', onclick: () => {
    S.rounds.push({ n: S.cycle, at: Date.now(), items: S.sent.map(id => ({ id, reply: S.replies[id] || '', files: S.attach[id] || [], mark: markOf(d, id) })) });
    S.decide = Object.fromEntries(S.sent.map(id => { const m = markOf(d, id); return [id, m === 'answered' ? 'accept' : m === 'changed' ? null : 'again']; }));
    log('applicant', `Reply ${S.cycle}`, `${S.sent.length} answers`); S.checked = false; go('replied', 'permits', `Replies to letter ${S.cycle} sent.`);
  } }, 'Send replies');
  return [
    head(h('span', { class: 'tag cycle' }, `Letter ${S.cycle}`), 'Answer the city', 'Reply to each correction and attach revised sheets. Check your replies before you send them.', [check, send]),
    h('div', { class: 'grid g-review' }, sheetView(d, sent),
      h('section', { class: 'card' }, h('ul', { class: 'rows' }, sent.map(x => {
        const id = x.id, m = S.checked ? markOf(d, id) : null;
        const file = h('input', { type: 'file', multiple: true, class: 'visually-hidden', id: `a${id}`, onchange: e => {
          S.attach[id] = [...(S.attach[id] || []), ...[...e.target.files].map(f => f.name)]; save(); route(); } });
        return h('li', { class: 'answer', 'data-id': id, 'aria-current': ui.sel === id ? 'true' : null },
          h('div', { class: 'q' }, h('span', { class: 'lbl' }, `${id} · ${x.topic} · Sheet ${x.sheet}`), h('span', {}, S.text[id] ?? x.text), m ? markW(m) : null),
          S.notes[id] ? h('p', { class: 'note' }, `Reviewer: ${S.notes[id]}`) : null,
          h('textarea', { rows: 2, 'aria-label': `Reply to correction ${id}`, oninput: e => { S.replies[id] = e.target.value; save(); } }, S.replies[id] ?? ''),
          chips(S.attach[id]),
          m === 'weak' || m === 'missing' ? h('p', { class: 'late' }, 'Say what changed and where: the sheet, the label, the dimension. A bare "Added" often comes back.') : null,
          h('div', { class: 'ops' }, showOn(d, id), file, h('label', { class: 'link', for: `a${id}` }, 'Attach revised sheet'),
            S.attach[id]?.length ? h('button', { class: 'link', type: 'button', onclick: () => { S.attach[id] = []; save(); route(); } }, 'Clear files') : null));
      }))))];
}

async function decision() {
  const d = await loadCase();
  if (S.stage !== 'approved') return home();
  return approvedCard(d, [h('a', { class: 'btn', href: '#docs' }, 'Documents'), h('a', { href: '#permits' }, 'Back to my permits')]);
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
        h('ul', { class: 'rows' }, drafts.map(x => h('li', { class: 'item' }, h('h3', {}, cap(x.topic)), h('p', {}, x.text), h('p', { class: 'refs' }, `From ${x.source_permit}`))))]
      : h('p', { class: 'empty' }, 'No plan set on file yet. Drafts appear when the applicant submits.')),
    h('p', { class: 'next' }, h('a', { href: '#queue' }, 'Back to the queue'))];
}

async function review() {
  const d = await loadCase();
  if (S.stage !== 'submitted') return home();
  items(d).forEach(x => { S.pick[x.id] ??= !x.human && !S.fixed[x.id]; S.text[x.id] ??= x.text; });
  const all = items(d), kept = all.filter(x => S.pick[x.id]);
  const send = h('button', { class: 'btn primary', type: 'button', disabled: !kept.length, onclick: () => {
    S.cycle = 1; S.sent = kept.map(x => x.id);
    S.sent.forEach(id => { S.replies[id] = d.replies.items[id]?.reply ?? ''; }); // the applicant's real replies, as a draft they can change
    S.letters.push({ n: 1, at: Date.now(), items: letterItems(d, S.sent) });
    log('city', 'Letter 1', `${S.sent.length} corrections`); ui.preview = false; go('letter', 'queue', `Letter 1 sent with ${S.sent.length} corrections.`);
  } }, `Send ${kept.length} correction${kept.length === 1 ? '' : 's'}`);
  const preview = h('button', { class: 'btn', type: 'button', onclick: () => { ui.preview = !ui.preview; route(); } }, ui.preview ? 'Close preview' : 'Preview letter');
  const topics = [...new Set([...all.map(x => x.topic), 'Zoning', 'Land Use'])];
  const D = ui.draft;
  const form = ui.adding ? h('form', { class: 'addform', onsubmit: e => {
    e.preventDefault();
    if (!D.title?.trim() || !D.text?.trim() || !D.pin) { ui.err = !D.pin ? 'Click the sheet to place the pin.' : 'Give it a title and the text the applicant reads.'; route(); return; }
    const id = String(all.length + 1);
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
  return [
    head(h('span', { class: 'tag cycle' }, 'In review'), cap(d.kind), caseMeta(d), [preview, send]),
    ui.preview ? h('section', { class: 'card preview' }, h('p', { class: 'meta' }, 'What the applicant will receive:'), letterDoc(d, { n: 1, at: Date.now(), items: letterItems(d, kept.map(x => x.id)) })) : null,
    h('div', { class: 'grid g-review' },
      sheetView(d, all, { off: x => !S.pick[x.id], placing: ui.placing, newPin: D.pin, onPlace: (sheet, x, y) => { D.pin = { sheet, x, y }; route(); } }),
      h('section', { class: 'card' }, h('h2', {}, 'Corrections'),
        h('p', { class: 'lead' }, `Drafted from what ${cityName} reviewers asked on past ${d.kind}s. Untick, edit or add your own before you send.`),
        h('ul', { class: 'rows' }, all.map(x => {
          const on = S.pick[x.id], editing = ui.edit[x.id];
          const cb = h('input', { type: 'checkbox', id: `c${x.id}`, onchange: e => { S.pick[x.id] = e.target.checked; save(); route(); } });
          cb.checked = on;
          const tag = x.own ? h('span', { class: 'tag fix' }, 'Added by you') : S.fixed[x.id] ? h('span', { class: 'tag ok' }, 'Applicant fixed this before submitting') : x.human ? h('span', { class: 'tag human' }, 'Needs a human look') : null;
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
  const setD = (id, v) => { S.decide[id] = v; save(); route(); };
  const cond = h('textarea', { rows: 2, placeholder: 'Optional. For example: City Light easement shown on the final plat.', oninput: e => { S.conditions = e.target.value; save(); } }, S.conditions);
  const approve = h('button', { class: 'btn primary', type: 'button', disabled: again.length + open.length > 0, onclick: () => {
    log('city', 'Approved', S.conditions.trim() ? 'With conditions' : `After ${S.cycle} letter${S.cycle === 1 ? '' : 's'}`); go('approved', 'approved');
  } }, 'Approve');
  const sendAgain = again.length ? h('button', { class: 'btn primary', type: 'button', onclick: () => {
    S.cycle += 1; S.sent = again; S.letters.push({ n: S.cycle, at: Date.now(), items: letterItems(d, again) });
    again.forEach(id => { S.replies[id] = ''; S.attach[id] = []; });
    log('city', `Letter ${S.cycle}`, `${again.length} asked again`); go('letter', 'queue', `Letter ${S.cycle} sent with ${again.length} correction${again.length === 1 ? '' : 's'}.`);
  }, disabled: open.length > 0 }, `Send letter ${S.cycle + 1} with ${again.length}`) : null;
  const round = S.rounds[S.rounds.length - 1];
  return [
    head(h('span', { class: 'tag human' }, `Reply ${S.cycle}`), 'Replies to check', 'Each reply is marked. Accept it or ask again; you decide.', sendAgain),
    h('section', { class: 'card' }, h('ul', { class: 'rows' }, round.items.map(r => {
      const x = item(d, r.id), dec = S.decide[r.id];
      return h('li', { class: 'check' },
        h('div', { class: 'q' }, h('span', { class: 'lbl' }, `${r.id} · ${x.topic} · Sheet ${x.sheet}`), h('span', {}, S.text[r.id] ?? x.text), markW(r.mark)),
        h('p', { class: 'said' }, r.reply || h('span', { class: 'dim' }, 'No reply')),
        chips(r.files),
        h('div', { class: 'decide' },
          h('div', { class: 'seg', role: 'group', 'aria-label': `Decision on correction ${r.id}` },
            h('button', { type: 'button', 'aria-pressed': String(dec === 'accept'), onclick: () => setD(r.id, 'accept') }, 'Accept'),
            h('button', { type: 'button', 'aria-pressed': String(dec === 'again'), onclick: () => setD(r.id, 'again') }, 'Ask again')),
          dec === 'again' ? h('input', { class: 'notein', value: S.notes[r.id] || '', placeholder: 'Note to the applicant (goes in the next letter)', 'aria-label': `Note on correction ${r.id}`,
            oninput: e => { S.notes[r.id] = e.target.value; save(); } }) : null));
    }))),
    h('section', { class: 'card approve' }, h('h2', {}, 'Approval'),
      h('p', { class: 'meta' }, open.length ? `Decide on ${open.length} more repl${open.length === 1 ? 'y' : 'ies'} first.` : again.length ? `${again.length} correction${again.length === 1 ? ' is' : 's are'} set to ask again. Accept every reply to approve.` : 'Every reply is accepted.'),
      h('label', { class: 'field' }, 'Conditions of approval', cond), h('div', { class: 'actions' }, approve))];
}

const approvedCard = (d, actions) => {
  const at = S.events.findLast(e => e.title === 'Approved').at;
  return [h('section', { class: 'card decision' },
    h('div', { class: 'stampmark press', 'aria-hidden': 'true' }, h('b', {}, 'Approved'), h('span', {}, `${PERMIT} · ${new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase()}`)),
    head(h('span', { class: 'tag ok' }, S.conditions.trim() ? 'Approved with conditions' : 'Approved'), cap(d.kind), caseMeta(d)),
    h('p', {}, `Approved ${when(at)} after ${S.cycle} letter${S.cycle === 1 ? '' : 's'}.`),
    S.conditions.trim() ? h('div', { class: 'conds' }, h('h3', {}, 'Conditions'), h('p', {}, S.conditions.trim())) : null,
    h('div', { class: 'closing' }, actions))];
};
async function approved() {
  const d = await loadCase();
  if (S.stage !== 'approved') return home();
  return approvedCard(d, [h('a', { class: 'btn', href: '#timeline' }, 'See the timeline'), h('a', { href: '#queue' }, 'Back to the queue')]);
}

// ---------- both: documents, messages, timeline ----------
async function docs() {
  const d = await loadCase();
  const sec = (title, kids) => h('section', { class: 'card docsec' }, h('h2', {}, title), kids);
  return [
    head(null, 'Documents', `Everything filed on ${PERMIT}, both sides.`),
    sec('Plan set', h('ul', { class: 'rows files' },
      Object.entries(d.sheets).map(([n, s]) => h('li', {}, h('span', {}, `Sheet ${n}, ${s.title.toLowerCase()}`), h('a', { href: s.image, target: '_blank', rel: 'noopener' }, 'Open'))),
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

async function messages() {
  if ((S.seen[ROLE] || 0) !== S.messages.length) { S.seen[ROLE] = S.messages.length; save(); }
  const box = h('textarea', { rows: 3, 'aria-label': 'Message', placeholder: ROLE === 'city' ? 'Write to the applicant' : 'Write to the planner' });
  return [
    head(null, 'Messages', ROLE === 'city' ? `With the applicant on ${PERMIT}.` : `With the ${cityName} planner on ${PERMIT}.`),
    h('section', { class: 'card' },
      S.messages.length ? h('ol', { class: 'thread' }, S.messages.map(m => h('li', { class: m.who === ROLE ? 'me' : 'them' },
        h('span', { class: 'lbl' }, `${m.who === 'city' ? 'Planner' : 'Applicant'} · ${when(m.at)}`), h('p', {}, m.text)))) : h('p', { class: 'empty' }, 'No messages yet.'),
      h('form', { class: 'compose', onsubmit: e => {
        e.preventDefault(); const t = box.value.trim(); if (!t) return;
        S.messages.push({ who: ROLE, at: Date.now(), text: t }); S.seen[ROLE] = S.messages.length; save(); route();
      } }, box, h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Send'))))];
}

async function timeline() {
  const d = await loadCase();
  const ev = S.events, next = { draft: ['applicant', 'Apply'], submitted: ['city', 'Letter 1'], letter: ['applicant', `Reply ${S.cycle}`], replied: ['city', 'Decision'] }[S.stage];
  const all = [...ev.map(e => ({ ...e })), ...(next ? [{ who: next[0], title: next[1], note: 'Next', next: true }] : [])];
  const x = i => `${all.length === 1 ? 50 : 9 + i * 82 / (all.length - 1)}%`;
  return [
    head(h('span', { class: `tag ${S.stage === 'approved' ? 'ok' : 'cycle'}` }, S.stage === 'approved' ? 'Approved' : 'In progress'), 'Timeline', `${cap(d.kind)} at ${caseMeta(d)}.`),
    h('section', { class: 'card tl', 'aria-label': 'Timeline' },
      h('div', { class: 'lanes' }, h('span', {}, 'City'), h('span', {}, 'Applicant')),
      h('div', { class: 'track' }, h('div', { class: 'axis' }),
        all.map((e, i) => h('div', { class: `ev ${e.who}${e.next ? ' next' : ''}`, style: `left:${x(i)}` },
          h('i', { 'aria-hidden': 'true' }),
          h('div', { class: 'lab' }, h('b', {}, e.title), h('span', { class: 'mono' }, e.at ? when(e.at) : 'Next'), e.note && !e.next ? h('span', {}, e.note) : null))))),
    ev.length ? null : h('p', { class: 'meta', style: 'margin-top:16px' }, 'Nothing has happened on this permit yet.')];
}

// ---------- shell ----------
const ROLES = {
  applicant: { home: 'permits', persona: "The owner's surveyor", nav: [['permits', 'My permits'], ['messages', 'Messages'], ['docs', 'Documents'], ['timeline', 'Timeline']] },
  city: { home: 'queue', persona: `Land use planner, ${cityName}`, nav: [['queue', 'Review queue'], ['messages', 'Messages'], ['docs', 'Documents'], ['timeline', 'Timeline']] },
};
const routes = {
  permits: ['applicant', permits], precheck: ['applicant', precheck], letter: ['applicant', letter], decision: ['applicant', decision],
  queue: ['city', queue], permit: ['city', permit], review: ['city', review], replies: ['city', replies], approved: ['city', approved],
  docs: [null, docs], messages: [null, messages], timeline: [null, timeline],
};
let last;
async function route() {
  const want = location.hash.slice(1).split('?')[0];
  if (!routes[want] || (routes[want][0] && routes[want][0] !== ROLE)) { location.replace(`#${ROLES[ROLE].home}`); return; }
  if (last !== want) { ui.sel = null; ui.sheet = null; ui.preview = false; ui.adding = false; ui.placing = false; ui.draft = {}; ui.err = null; }
  const render = routes[want][1], r = ROLES[ROLE];
  document.getElementById('persona').textContent = r.persona;
  const navKey = { review: 'queue', replies: 'queue', approved: 'queue', permit: 'queue', precheck: 'permits', letter: 'permits', decision: 'permits' }[want] || want;
  const badge = { [r.home]: turn() === ROLE ? 1 : 0, messages: want === 'messages' ? 0 : unread() };
  document.getElementById('nav').replaceChildren(...r.nav.map(([k, t]) => h('a', { href: `#${k}`, 'aria-current': k === navKey ? 'page' : null }, t,
    badge[k] ? h('span', { class: 'badge', 'aria-label': k === 'messages' ? `${badge[k]} unread` : 'Needs you' }, badge[k]) : null)));
  try { $app.replaceChildren(...(await render()).filter(Boolean)); }
  catch (e) { $app.replaceChildren(h('p', { class: 'err' }, `Could not load ${e.message}.`)); }
  if (last !== want) { scrollTo(0, 0); if (last) $app.focus({ preventScroll: true }); }
  last = want;
}
addEventListener('hashchange', route); route();
