// Static portal: JSON in web/data. Nothing is sent anywhere.
// One live case on one screen: the applicant on the left, the city on the right, its state in this browser.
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
const PERMIT = '3043024-LU';
const cap = s => s[0].toUpperCase() + s.slice(1);
const refs = x => [x.topic, `Sheet ${x.sheet}`, ...(x.refs || [])].join(' · ');
const when = t => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

// ---------- case state (browser only) ----------
// stage: draft -> submitted -> letter -> replied -> approved (replied can go back to letter for another cycle)
const KEY = `stamped:${city}:${PERMIT}`;
const fresh = () => ({ stage: 'draft', cycle: 0, fixed: {}, pick: {}, text: {}, sent: [], replies: {}, checked: false, events: [] });
let S;
try { S = JSON.parse(localStorage.getItem(KEY)) || fresh(); } catch { S = fresh(); }
let ui = { sel: null, sheet: null, edit: {} };
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };
const log = (who, title, note) => S.events.push({ at: Date.now(), who, title, note });
let D;
const go = stage => { S.stage = stage; save(); draw(true); };

const ICON = {
  answered: 'M4 10.5l4 4 8-9',
  weak: 'M10 4v7M10 15v.5',
  missing: 'M5 5l10 10M15 5L5 15',
  changed: 'M4 14l9-9 3 3-9 9H4z',
};
const LABEL = { answered: 'Answered', weak: 'Weak', missing: 'Missing', changed: 'Changed, read it' };
function svg(d) {
  const ns = 'http://www.w3.org/2000/svg', el = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  el.setAttribute('viewBox', '0 0 20 20'); el.setAttribute('width', 18); el.setAttribute('height', 18); el.setAttribute('aria-hidden', 'true');
  Object.entries({ d, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }).forEach(([k, v]) => p.setAttribute(k, v));
  el.append(p); return el;
}
const markW = s => h('span', { class: `markw m-${s}` }, svg(ICON[s]), LABEL[s]);
const head = (title, meta, actions) => h('div', { class: 'head' },
  h('div', {}, h('h3', { class: 'title' }, title), meta ? h('p', { class: 'meta' }, meta) : null),
  actions ? h('div', { class: 'actions' }, actions) : null);
// A reply keeps its stored mark only while its text is the one that was marked; empty is missing.
const markOf = id => {
  const r = (S.replies[id] ?? '').trim(), m = S.cycle === 1 ? D.replies.items[id] : null;
  if (!r) return 'missing';
  return m && m.reply === r ? m.status : 'changed';
};
const wait = text => [h('p', { class: 'wait' }, text)];
const byId = id => D.drafts.find(x => x.id === id);

// ---------- applicant (left) ----------
function precheck() {
  const n = Object.values(S.fixed).filter(Boolean).length;
  return [
    head('Pre-check', `${D.drafts.length} things ${cityName} reviewers usually ask on a ${D.kind}. Fix them on the plan set and tick each one.`,
      h('button', { class: 'btn primary', type: 'button', onclick: () => {
        log('applicant', 'Applied', n ? `${n} fixed before submitting` : `${D.plan_set.sheets} sheets`); go('submitted');
      } }, 'Submit application')),
    h('ul', { class: 'rows' }, D.drafts.map(x => {
      const cb = h('input', { type: 'checkbox', id: `f${x.id}`, onchange: e => { S.fixed[x.id] = e.target.checked; save(); draw(); } });
      cb.checked = !!S.fixed[x.id];
      return h('li', { class: `draft${S.fixed[x.id] ? ' done' : ''}` }, cb, h('div', {},
        h('h4', {}, h('label', { for: `f${x.id}` }, x.title)), h('p', {}, x.text), h('p', { class: 'refs' }, refs(x))));
    }))];
}

function letter() {
  const check = h('button', { class: 'btn', type: 'button', onclick: () => {
    check.disabled = true; check.textContent = 'Checking…';
    setTimeout(() => { S.checked = true; save(); draw(); }, 700); // shortcut: stored marks for the real replies; a backend would call stamped/marker.py
  } }, S.checked ? 'Check again' : 'Check my replies');
  const send = h('button', { class: 'btn primary', type: 'button', onclick: () => {
    log('applicant', `Reply ${S.cycle}`, `${S.sent.length} answers`); S.checked = false; go('replied');
  } }, 'Send replies');
  return [
    head(`Letter ${S.cycle} from the city`, 'Answer each correction. Check your replies before you send them.', [check, send]),
    h('ul', { class: 'rows' }, S.sent.map(id => {
      const x = byId(id), m = S.checked ? markOf(id) : null;
      return h('li', { class: 'answer' },
        h('div', { class: 'q' }, h('span', { class: 'lbl' }, `${id} · ${x.topic}`), h('span', {}, S.text[id] ?? x.text), m ? markW(m) : null),
        h('textarea', { rows: 2, 'aria-label': `Reply to correction ${id}`, oninput: e => { S.replies[id] = e.target.value; save(); } }, S.replies[id] ?? ''),
        m === 'weak' || m === 'missing' ? h('p', { class: 'late' }, 'Say what changed and where: the sheet, the label, the dimension. A bare "Added" often comes back.') : null);
    }))];
}

function applicant() {
  switch (S.stage) {
    case 'draft': return precheck();
    case 'letter': return letter();
    case 'submitted': return wait(`Submitted. A ${cityName} land use planner is reviewing the plan set.`);
    case 'replied': return wait('Replies sent. The planner is reading them.');
    default: return [h('p', { class: 'wait ok' }, svg(ICON.answered), ` Approved. Your ${D.kind} can go to recording.`)];
  }
}

// ---------- city (right) ----------
function review() {
  D.drafts.forEach(x => { S.pick[x.id] ??= !x.human && !S.fixed[x.id]; S.text[x.id] ??= x.text; });
  ui.sheet ??= D.drafts[0].sheet;
  const kept = D.drafts.filter(x => S.pick[x.id]).length;
  const s = D.sheets[ui.sheet], here = D.drafts.filter(x => x.sheet === ui.sheet && x.pin);
  const select = id => { ui.sel = id; ui.sheet = byId(id).sheet; draw(); document.querySelector(`#city [data-id="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); };
  return [
    head('Draft corrections', `Drafted from what ${cityName} reviewers asked on past ${D.kind}s. Untick or edit, then send.`,
      h('button', { class: 'btn primary', type: 'button', disabled: !kept, onclick: () => {
        S.cycle = 1; S.sent = D.drafts.filter(x => S.pick[x.id]).map(x => x.id);
        S.sent.forEach(id => { S.replies[id] = D.replies.items[id]?.reply ?? ''; }); // the applicant's real replies, as a draft they can change
        log('city', 'Letter 1', `${S.sent.length} corrections`); go('letter');
      } }, `Send ${kept} correction${kept === 1 ? '' : 's'}`)),
    h('div', { class: 'viewer' },
      h('div', { class: 'tabs', role: 'group', 'aria-label': 'Sheets' }, Object.keys(D.sheets).map(n =>
        h('button', { type: 'button', 'aria-pressed': String(n === ui.sheet), onclick: () => { ui.sheet = n; draw(); } }, `Sheet ${n}`)),
        h('span', { class: 'meta' }, s.title)),
      h('div', { class: 'plan' }, h('img', { src: s.image, alt: `Sheet ${ui.sheet}, ${s.title}, from the submitted plan set`, width: 2709, height: 1376 }),
        here.map(x => h('button', { type: 'button', class: `pin${x.human ? ' human' : ''}${S.pick[x.id] ? '' : ' off'}`,
          style: `left:${x.pin[0]}%;top:${x.pin[1]}%`, 'aria-current': ui.sel === x.id ? 'true' : null,
          'aria-label': `Correction ${x.id}: ${x.title}`, onclick: () => select(x.id) }, x.id)))),
    h('ul', { class: 'rows' }, D.drafts.map(x => {
      const on = S.pick[x.id], editing = ui.edit[x.id];
      const cb = h('input', { type: 'checkbox', id: `c${x.id}`, onchange: e => { S.pick[x.id] = e.target.checked; save(); draw(); } });
      cb.checked = on;
      const tag = S.fixed[x.id] ? h('span', { class: 'tag ok' }, 'Applicant fixed this before submitting') : x.human ? h('span', { class: 'tag human' }, 'Needs a human look') : null;
      return h('li', { class: `draft${on ? '' : ' off'}`, 'data-id': x.id, 'aria-current': ui.sel === x.id ? 'true' : null }, cb,
        h('div', {},
          tag ? h('div', { class: 'top' }, tag) : null,
          h('h4', {}, h('label', { for: `c${x.id}` }, `${x.id}. ${x.title}`)),
          editing ? h('textarea', { rows: 3, 'aria-label': `Text of correction ${x.id}`, oninput: e => { S.text[x.id] = e.target.value; save(); } }, S.text[x.id]) : h('p', {}, S.text[x.id]),
          h('div', { class: 'ops' }, h('span', { class: 'refs' }, refs(x)),
            h('button', { class: 'link', type: 'button', onclick: () => select(x.id) }, 'Show on sheet'),
            h('button', { class: 'link', type: 'button', onclick: () => { ui.edit[x.id] = !editing; draw(); } }, editing ? 'Done' : 'Edit'))));
    }))];
}

function replies() {
  const open = S.sent.filter(id => markOf(id) !== 'answered');
  return [
    head(`Reply ${S.cycle} to check`, 'Each reply is marked. You decide.', [
      open.length ? h('button', { class: 'btn', type: 'button', onclick: () => {
        S.cycle += 1; S.sent = open; S.sent.forEach(id => { S.replies[id] = ''; });
        log('city', `Letter ${S.cycle}`, `${open.length} asked again`); go('letter');
      } }, `Ask again on ${open.length}`) : null,
      h('button', { class: 'btn primary', type: 'button', onclick: () => { log('city', 'Approved', `After ${S.cycle} letter${S.cycle === 1 ? '' : 's'}`); go('approved'); } }, 'Approve')]),
    h('ul', { class: 'rows' }, S.sent.map(id => h('li', { class: 'answer' },
      h('div', { class: 'q' }, h('span', { class: 'lbl' }, `${id} · ${byId(id).topic}`), h('span', {}, S.text[id] ?? byId(id).text), markW(markOf(id))),
      h('p', { class: 'said' }, S.replies[id] || h('span', { class: 'dim' }, 'No reply')))))];
}

function cityPane() {
  switch (S.stage) {
    case 'draft': return wait('Nothing to review yet. The applicant has not submitted.');
    case 'submitted': return review();
    case 'letter': return wait(`Letter ${S.cycle} sent. Waiting for the applicant to reply.`);
    case 'replied': return replies();
    default: {
      const at = S.events.findLast(e => e.title === 'Approved').at;
      return [h('div', { class: 'approved' },
        h('div', { class: 'stampmark press', 'aria-hidden': 'true' }, h('b', {}, 'Approved'),
          h('span', {}, `${PERMIT} · ${new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase()}`)),
        h('p', {}, `Approved after ${S.cycle} letter${S.cycle === 1 ? '' : 's'}. The applicant sees it now.`))];
    }
  }
}

// ---------- step strip: walkthrough and timeline in one ----------
const STEPS = [
  ['draft', 'applicant', 'Pre-check', 'Tick what you fixed, then submit.', e => e.title === 'Applied'],
  ['submitted', 'city', 'Corrections', 'Check the pins, untick or edit, then send.', e => e.title.startsWith('Letter')],
  ['letter', 'applicant', 'Reply', 'Check your replies, then send.', e => e.title.startsWith('Reply')],
  ['replied', 'city', 'Reply check', 'Ask again on weak ones, or approve.', e => e.title === 'Approved' || /^Letter [2-9]/.test(e.title)],
  ['approved', 'city', 'Approved', 'Done. Start over to run it again.', e => e.title === 'Approved'],
];
function strip() {
  const now = STEPS.findIndex(s => s[0] === S.stage);
  return STEPS.map(([, who, title, hint, match], i) => {
    const e = S.events.findLast(match), state = i < now || S.stage === 'approved' ? 'done' : i === now ? 'now' : 'later';
    return h('li', { class: `${state} s-${who}`, 'aria-current': state === 'now' ? 'step' : null },
      h('span', { class: 'who' }, `${i + 1} · ${who === 'city' ? 'City' : 'Applicant'}`),
      h('b', {}, title),
      h('span', { class: 'note' }, state === 'now' ? hint : e ? `${when(e.at)} · ${e.note}` : ''));
  });
}

// ---------- shell ----------
function draw(moved) {
  const turn = S.stage === 'approved' ? null : STEPS.find(s => s[0] === S.stage)[1];
  document.getElementById('strip').replaceChildren(...strip());
  for (const [id, who, persona, body] of [['applicant', 'Applicant', "The owner's surveyor", applicant], ['city', 'City', `Land use planner, ${cityName}`, cityPane]]) {
    const pane = document.getElementById(id), top = pane.scrollTop;
    pane.classList.toggle('active', turn === id);
    pane.replaceChildren(
      h('div', { class: 'phead' }, h('h2', { id: `ph-${id[0]}` }, who), h('span', { class: 'meta' }, persona), turn === id ? h('span', { class: 'turn' }, 'Your turn') : null),
      h('div', { class: 'pbody' }, body()));
    pane.scrollTop = moved ? 0 : top;
  }
}
document.getElementById('reset').addEventListener('click', () => {
  if (!confirm('Start the case over? Everything on it is cleared.')) return;
  S = fresh(); ui = { sel: null, sheet: null, edit: {} }; save(); draw(true);
});
fetch(`data/${city}/case-${PERMIT}.json`).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(d => {
  D = d;
  document.getElementById('case').replaceChildren(h('span', { class: 'mono' }, PERMIT), ` ${cap(d.kind)} · ${d.address.replace(`, ${cityName}`, '')} · ${d.scope}`);
  draw();
}).catch(e => { document.querySelector('.panes').replaceChildren(h('p', { class: 'err' }, `Could not load the case (${e.message}).`)); });
