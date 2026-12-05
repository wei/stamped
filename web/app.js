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
document.body.classList.add(ROLE);
const loadCase = () => load(`case-${PERMIT}`);
const cap = s => s[0].toUpperCase() + s.slice(1);
const caseMeta = d => [d.address.replace(`, ${cityName}`, ''), d.zone && `Zone ${d.zone}`, d.scope].filter(Boolean).join(' · ');
const refs = x => [x.topic, `Sheet ${x.sheet}`, ...(x.refs || [])].join(' · ');
const when = t => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// ---------- case state (browser only) ----------
// stage: draft -> submitted -> letter -> replied -> approved (replied can go back to letter for another cycle)
const KEY = `stamped:${city}:${PERMIT}`;
const fresh = () => ({ stage: 'draft', cycle: 0, fixed: {}, pick: {}, text: {}, sent: [], replies: {}, checked: false, events: [] });
let S;
try { S = JSON.parse(localStorage.getItem(KEY)) || fresh(); } catch { S = fresh(); }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };
addEventListener('storage', e => { if (e.key !== KEY) return; try { S = JSON.parse(e.newValue) || fresh(); } catch { S = fresh(); } route(); });
const log = (who, title, note) => S.events.push({ at: Date.now(), who, title, note });
const nav = hash => { if (location.hash === `#${hash}`) route(); else location.hash = hash; };
const go = (stage, hash) => { S.stage = stage; save(); nav(hash); };
document.getElementById('reset').addEventListener('click', () => { if (confirm('Start the case over? Both sides are cleared.')) reset(); });
const reset = () => { S = fresh(); ui = { sel: null, sheet: null, edit: {} }; save(); nav(ROLES[ROLE].home); };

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
const waiting = (title, text, link) => [head(null, title, text),
  h('section', { class: 'card wait' }, h('p', { class: 'actions' }, link ? h('a', { class: 'btn', href: link[0] }, link[1]) : null, h('a', { class: 'btn', href: '#timeline' }, 'See the timeline')))];

// ---------- applicant ----------
async function precheck() {
  const d = await loadCase();
  if (S.stage !== 'draft') return applicantStatus(d);
  const n = Object.values(S.fixed).filter(Boolean).length;
  const submit = h('button', { class: 'btn primary', type: 'button', onclick: () => {
    log('applicant', 'Applied', n ? `Fixed ${n} before submitting` : `Plan set, ${d.plan_set.sheets} sheets`); go('submitted', 'precheck');
  } }, 'Submit application');
  return [
    head(h('span', { class: 'tag cycle' }, 'Draft, not submitted'), cap(d.kind), caseMeta(d), submit),
    h('div', { class: 'grid g-pre' },
      h('section', { class: 'card' }, h('h2', {}, 'Your files'),
        h('ul', { class: 'rows files' }, [[`${d.plan_set.name}, ${d.plan_set.sheets} sheets`, d.plan_set.file], ...Object.entries(d.sheets).map(([k, s]) => [`Sheet ${k}, ${s.title.toLowerCase()}`])]
          .map(([t, f]) => h('li', {}, h('span', {}, t, f ? h('span', { class: 'mono meta', style: 'display:block' }, f) : null), h('span', { class: 'state' }, 'Read'))))),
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

async function permits() {
  const d = await loadCase();
  const st = { draft: ['Draft, not submitted', 'cycle', '#precheck', 'Open pre-check'], submitted: ['With the city', null, '#timeline', 'Timeline'],
    letter: [`Letter ${S.cycle} to answer`, 'human', '#letter', 'Answer the letter'], replied: ['Replies sent', null, '#timeline', 'Timeline'], approved: ['Approved', 'ok', '#timeline', 'Timeline'] }[S.stage];
  return [h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'My permits'), h('p', { class: 'meta' }, `${cityName} land use.`))),
    h('section', { class: 'card' }, h('div', { class: 'scroll' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, ['Permit', 'Project', 'Status', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, h('tr', {}, h('td', { class: 'mono' }, PERMIT), h('td', {}, `${cap(d.kind)}, ${d.address.replace(`, ${cityName}`, '')}`),
        h('td', {}, st[1] ? h('span', { class: `tag ${st[1]}` }, st[0]) : h('span', { class: 'dim' }, st[0])),
        h('td', { class: 'r' }, h('a', { href: st[2] }, st[3])))))))];
}

function applicantStatus(d) {
  if (S.stage === 'submitted') return waiting('With the city', `Submitted. A ${cityName} land use planner is reviewing your plan set.`);
  if (S.stage === 'replied') return waiting('Replies sent', `The planner is reading your replies to letter ${S.cycle}.`);
  if (S.stage === 'letter') return waiting('A letter from the city', `Letter ${S.cycle} has ${S.sent.length} correction${S.sent.length === 1 ? '' : 's'} to answer.`, ['#letter', 'Answer the letter']);
  return waiting('Approved', `Your ${d.kind} is approved.`, ['#timeline', 'See the timeline']);
}

async function letter() {
  const d = await loadCase();
  if (S.stage !== 'letter') return applicantStatus(d);
  const byId = Object.fromEntries(d.drafts.map(x => [x.id, x]));
  const check = h('button', { class: 'btn', type: 'button', onclick: () => {
    check.disabled = true; check.textContent = 'Checking…';
    setTimeout(() => { S.checked = true; save(); route(); }, 700); // shortcut: stored marks for the real replies; a backend would call stamped/marker.py
  } }, S.checked ? 'Check again' : 'Check my replies');
  const send = h('button', { class: 'btn primary', type: 'button', onclick: () => {
    log('applicant', `Reply ${S.cycle}`, `${S.sent.length} answers`); S.checked = false; go('replied', 'letter');
  } }, 'Send replies');
  return [
    head(h('span', { class: 'tag cycle' }, `Letter ${S.cycle}`), 'Answer the city', 'Reply to each correction. Check your replies before you send them.', [check, send]),
    h('section', { class: 'card' }, h('ul', { class: 'rows' }, S.sent.map(id => {
      const x = byId[id], m = S.checked ? markOf(d, id) : null;
      return h('li', { class: 'reply' },
        h('div', {}, h('span', { class: 'lbl' }, `Correction ${id} · ${x.topic}`), S.text[id] ?? x.text),
        h('div', {}, h('label', { class: 'lbl', for: `r${id}` }, 'Your reply'),
          h('textarea', { id: `r${id}`, rows: 2, oninput: e => { S.replies[id] = e.target.value; save(); } }, S.replies[id] ?? ''),
          m === 'weak' || m === 'missing' ? h('p', { class: 'late' }, 'Say what changed and where: the sheet, the label, the dimension. A bare "Added" often comes back.') : null),
        m ? markW(m) : h('span'));
    })))];
}

// ---------- city ----------
async function queue() {
  const [q, d] = await Promise.all([load('queue'), loadCase()]);
  const live = { draft: ['Not submitted yet', null], submitted: ['New submission', 'warn', '#review'], letter: [`Letter ${S.cycle} sent`, null, '#review'],
    replied: ['Replies to check', 'warn', '#replies'], approved: ['Approved', 'ok', '#approved'] }[S.stage];
  const rows = [{ permit: PERMIT, kind: d.kind === 'short plat' ? 'Short plat' : cap(d.kind), address: d.address.replace(`, ${cityName}`, ''), status: live[0], tone: live[1], href: live[2] },
    ...q.filter(p => p.permit !== PERMIT && !p.permit.endsWith('-CN')).map(p => ({ ...p, href: `#permit?p=${p.permit}`, tone: null, status: 'Not opened' }))];
  return [h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Review queue'), h('p', { class: 'meta' }, `Land use, City of ${cityName}.`))),
    h('section', { class: 'card' }, h('div', { class: 'scroll' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, ['Permit', 'Project', 'Status', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, rows.map(p => h('tr', {},
        h('td', { class: 'mono' }, p.permit), h('td', {}, `${p.kind}, ${p.address}`),
        h('td', {}, p.tone ? h('span', { class: `tag ${p.tone === 'warn' ? 'human' : p.tone}` }, p.status) : h('span', { class: 'dim' }, p.status)),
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

let ui = { sel: null, sheet: null, edit: {} };
async function review() {
  const d = await loadCase();
  if (S.stage === 'draft') return waiting('Nothing to review yet', 'The applicant has not submitted this permit.');
  if (S.stage !== 'submitted') return waiting(`Letter ${S.cycle} sent`, S.stage === 'letter' ? 'Waiting for the applicant to reply.' : 'The applicant replied.', S.stage === 'replied' ? ['#replies', 'Check the replies'] : ['#timeline', 'See the timeline']);
  d.drafts.forEach(x => { S.pick[x.id] ??= !x.human && !S.fixed[x.id]; S.text[x.id] ??= x.text; });
  const sheets = d.sheets;
  ui.sheet ??= d.drafts[0].sheet;
  const viewer = h('section', { class: 'card viewer', 'aria-label': 'Plan sheet' });
  const list = h('ul', { class: 'rows' });
  const send = h('button', { class: 'btn primary', type: 'button', onclick: () => {
    S.cycle = 1; S.sent = d.drafts.filter(x => S.pick[x.id]).map(x => x.id);
    S.sent.forEach(id => { S.replies[id] = d.replies.items[id]?.reply ?? ''; }); // the applicant's real replies, as a draft they can change
    log('city', 'Letter 1', `${S.sent.length} corrections`); go('letter', 'review');
  } });
  const select = (id, scroll) => {
    ui.sel = id; ui.sheet = d.drafts.find(x => x.id === id).sheet; draw();
    if (scroll) list.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  const drawViewer = () => {
    const s = sheets[ui.sheet], here = d.drafts.filter(x => x.sheet === ui.sheet && x.pin);
    viewer.replaceChildren(
      h('div', { class: 'vt' }, h('h2', {}, s.title), h('span', { class: 'mono meta' }, `Sheet ${ui.sheet} of ${d.plan_set.sheets}`)),
      h('div', { class: 'tabs', role: 'group', 'aria-label': 'Sheets' }, Object.keys(sheets).map(n =>
        h('button', { type: 'button', 'aria-pressed': String(n === ui.sheet), onclick: () => { ui.sheet = n; draw(); } }, `Sheet ${n}`))),
      h('div', { class: 'plan' }, h('img', { src: s.image, alt: `Sheet ${ui.sheet}, ${s.title}, from the submitted plan set`, width: 2709, height: 1376 }),
        here.map(x => h('button', { type: 'button', class: `pin${x.human ? ' human' : ''}${S.pick[x.id] ? '' : ' off'}`,
          style: `left:${x.pin[0]}%;top:${x.pin[1]}%`, 'aria-current': ui.sel === x.id ? 'true' : null,
          'aria-label': `Correction ${x.id}: ${x.title}`, onclick: () => select(x.id, true) }, x.id))),
      h('p', { class: 'caption' }, 'Drawing from the submitted plan set, title block cropped.'));
  };
  const draw = () => {
    const kept = d.drafts.filter(x => S.pick[x.id]).length;
    send.textContent = `Send ${kept} correction${kept === 1 ? '' : 's'}`; send.disabled = !kept;
    drawViewer();
    list.replaceChildren(...d.drafts.map(x => {
      const on = S.pick[x.id], editing = ui.edit[x.id];
      const cb = h('input', { type: 'checkbox', id: `c${x.id}`, onchange: e => { S.pick[x.id] = e.target.checked; save(); draw(); } });
      cb.checked = on;
      const tag = S.fixed[x.id] ? h('span', { class: 'tag ok' }, 'Applicant fixed this before submitting') : x.human ? h('span', { class: 'tag human' }, 'Needs a human look') : null;
      return h('li', { class: `draft${on ? '' : ' off'}`, 'data-id': x.id, 'aria-current': ui.sel === x.id ? 'true' : null }, cb,
        h('div', {},
          tag ? h('div', { class: 'top' }, tag) : null,
          h('h3', {}, h('label', { for: `c${x.id}` }, `${x.id}. ${x.title}`)),
          editing ? h('textarea', { rows: 3, 'aria-label': `Text of correction ${x.id}`, oninput: e => { S.text[x.id] = e.target.value; save(); } }, S.text[x.id]) : h('p', {}, S.text[x.id]),
          h('p', { class: 'refs' }, refs(x)),
          h('div', { class: 'ops' },
            h('button', { class: 'link', type: 'button', onclick: () => select(x.id) }, 'Show on sheet'),
            h('button', { class: 'link', type: 'button', onclick: () => { ui.edit[x.id] = !editing; draw(); } }, editing ? 'Done' : 'Edit'))));
    }));
  };
  draw();
  return [
    head(h('span', { class: 'tag cycle' }, 'In review'), cap(d.kind), caseMeta(d), send),
    h('div', { class: 'grid g-review' }, viewer,
      h('section', { class: 'card' }, h('h2', {}, 'Draft corrections'),
        h('p', { class: 'lead' }, `Drafted from what ${cityName} reviewers asked on past ${d.kind}s. Untick or edit before you send.`), list))];
}

async function replies() {
  const d = await loadCase();
  if (S.stage !== 'replied') return waiting('No replies to check', S.stage === 'letter' ? 'Waiting for the applicant to reply.' : 'Nothing is waiting on you for this permit.', ['#queue', 'Back to the queue']);
  const byId = Object.fromEntries(d.drafts.map(x => [x.id, x]));
  const open = S.sent.filter(id => markOf(d, id) !== 'answered');
  const approve = h('button', { class: 'btn primary', type: 'button', onclick: () => { log('city', 'Approved', `After ${S.cycle} letter${S.cycle === 1 ? '' : 's'}`); go('approved', 'approved'); } }, 'Approve');
  const again = open.length ? h('button', { class: 'btn', type: 'button', onclick: () => {
    S.cycle += 1; S.sent = open; S.sent.forEach(id => { S.replies[id] = ''; });
    log('city', `Letter ${S.cycle}`, `${open.length} corrections asked again`); go('letter', 'replies');
  } }, `Ask again on ${open.length}`) : null;
  return [
    head(h('span', { class: 'tag human' }, `Reply ${S.cycle}`), 'Replies to check', `The applicant answered letter ${S.cycle}. Each reply is marked; you decide.`, [again, approve]),
    h('section', { class: 'card' }, h('ul', { class: 'rows' }, S.sent.map(id => h('li', { class: 'reply' },
      h('div', {}, h('span', { class: 'lbl' }, `Correction ${id} · ${byId[id].topic}`), S.text[id] ?? byId[id].text),
      h('div', {}, h('span', { class: 'lbl' }, 'Reply'), S.replies[id] || h('span', { class: 'dim' }, 'No reply')),
      markW(markOf(d, id))))))];
}

async function approved() {
  const d = await loadCase();
  if (S.stage !== 'approved') return waiting('Not approved yet', 'This permit is still in review.', ['#queue', 'Back to the queue']);
  const at = S.events.findLast(e => e.title === 'Approved').at;
  return [h('section', { class: 'card decision' },
    h('div', { class: 'stampmark press', 'aria-hidden': 'true' }, h('b', {}, 'Approved'), h('span', {}, `${PERMIT} · ${new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase()}`)),
    head(h('span', { class: 'tag ok' }, 'Approved'), cap(d.kind), caseMeta(d)),
    h('p', {}, `Approved ${when(at)}. The applicant can see it now.`),
    h('div', { class: 'closing' }, h('a', { class: 'btn', href: '#timeline' }, 'See the timeline'), h('a', { href: '#queue' }, 'Back to the queue')))];
}

// ---------- timeline: every step of this case, both sides ----------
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
  applicant: { home: 'permits', persona: "The owner's surveyor", nav: [['permits', 'My permits'], ['precheck', 'Pre-check'], ['letter', 'Letter'], ['timeline', 'Timeline']] },
  city: { home: 'queue', persona: `Land use planner · City of ${cityName}`, nav: [['queue', 'Review queue'], ['timeline', 'Timeline']] },
};
const routes = {
  permits: ['applicant', permits], precheck: ['applicant', precheck], letter: ['applicant', letter], permit: ['city', permit],
  queue: ['city', queue], review: ['city', review], replies: ['city', replies], approved: ['city', approved],
  timeline: [null, timeline],
};
let last;
async function route() {
  const want = location.hash.slice(1).split('?')[0];
  if (!routes[want] || (routes[want][0] && routes[want][0] !== ROLE)) { location.replace(`#${ROLES[ROLE].home}`); return; }
  const render = routes[want][1], r = ROLES[ROLE];
  document.getElementById('persona').textContent = r.persona;
  const navKey = { review: 'queue', replies: 'queue', approved: 'queue', permit: 'queue' }[want] || want;
  document.getElementById('nav').replaceChildren(...r.nav.map(([k, t]) => h('a', { href: `#${k}`, 'aria-current': k === navKey ? 'page' : null }, t)));
  try { $app.replaceChildren(...(await render()).filter(Boolean)); }
  catch (e) { $app.replaceChildren(h('p', { class: 'err' }, `Could not load ${e.message}.`)); }
  if (last !== want) { scrollTo(0, 0); if (last) $app.focus({ preventScroll: true }); }
  last = want;
}
addEventListener('hashchange', route); route();
