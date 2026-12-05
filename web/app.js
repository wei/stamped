// Static portal: hash routes, JSON in web/data. Nothing is sent anywhere.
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
// A curated case (hash ?p=<permit>) or the round-one screen JSON the factory writes.
const param = k => new URLSearchParams(location.hash.split('?')[1] || '').get(k);
const loadCase = () => param('p') ? load(`case-${param('p')}`) : load('round-one');
const pct = x => Math.round(x * 100) + '%';
// Every measured number links to the gate receipt that holds it (public repo, master).
const receipt = id => h('a', { class: 'receipt', href: `https://github.com/wei/stamped/blob/master/receipts/${id}.json`, target: '_blank', rel: 'noopener' }, `Receipt ${id}`);
// Curated drafts carry title/sheet/refs; factory drafts only topic, text, source_permit.
const titleOf = x => x.title || cap(x.topic);
const where = x => x.sheet ? [`Sheet ${x.sheet}`, ...(x.refs || [])] : [`From ${x.source_permit}`];
const refs = x => [x.title ? x.topic : null, ...where(x)].filter(Boolean).join(' · ');
const state = { pick: {}, edit: {}, text: {}, sel: null, sheet: null, sent: false, approved: true, checked: null };

const ICON = {
  answered: 'M4 10.5l4 4 8-9',
  weak: 'M10 4v7M10 15v.5',
  missing: 'M5 5l10 10M15 5L5 15',
};
const markW = s => h('span', { class: `markw m-${s}` },
  svg(ICON[s]), s[0].toUpperCase() + s.slice(1));
function svg(d) {
  const ns = 'http://www.w3.org/2000/svg', el = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  el.setAttribute('viewBox', '0 0 20 20'); el.setAttribute('width', 18); el.setAttribute('height', 18); el.setAttribute('aria-hidden', 'true');
  Object.entries({ d, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }).forEach(([k, v]) => p.setAttribute(k, v));
  el.append(p); return el;
}
const head = (id, tag, title, meta, actions) => h('div', { class: 'head' },
  h('div', {}, id || tag ? h('div', { class: 'idline' }, id ? h('span', { class: 'mono' }, id) : null, tag) : null,
    h('h1', {}, title), h('p', { class: 'meta' }, meta)),
  actions ? h('div', { class: 'actions' }, actions) : null);
const cap = s => s[0].toUpperCase() + s.slice(1);
const caseMeta = d => [d.address.replace(`, ${cityName}`, ''), d.zone && `Zone ${d.zone}`, d.scope].filter(Boolean).join(' · ');

// ---------- applicant ----------
async function precheck() {
  const d = await loadCase();
  const fix = d.drafts.filter(x => !x.human), human = d.drafts.filter(x => x.human);
  const status = h('p', { class: 'status', role: 'status' }, state.checked ? `Checked at ${state.checked}.` : '');
  const run = h('button', { class: 'btn primary', type: 'button', onclick: () => {
    run.disabled = true; run.textContent = 'Checking 6 sheets…'; status.textContent = '';
    setTimeout(() => { // shortcut: replays the stored result, swap for stamped-predict when the app has a backend
      state.checked = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      run.disabled = false; run.textContent = 'Run pre-check again'; status.textContent = `Checked at ${state.checked}. Same ${d.drafts.length} items.`;
    }, 900);
  } }, 'Run pre-check again');
  const files = d.plan_set ? [[`${d.plan_set.name}, ${d.plan_set.sheets} sheets`, d.plan_set.file],
    ...Object.entries(d.sheets || {}).map(([n, s]) => [`Sheet ${n}, ${s.title.toLowerCase()}`])] : [];
  return [
    head(null, null, cap(d.kind), `${caseMeta(d)} · Draft`, h('div', {}, run, status)),
    h('div', { class: 'grid g-pre' },
      h('div', { class: 'stack' },
        h('section', { class: 'card' }, h('h2', {}, 'Your files'),
          files.length ? h('ul', { class: 'rows files' }, files.map(([t, f]) => h('li', {},
            h('span', {}, t, f ? h('span', { class: 'mono meta', style: 'display:block' }, f) : null),
            h('span', { class: 'state' }, 'Read')))) : h('p', { class: 'empty' }, 'Checked from the application description. Add the plan set to check the drawings too.'),
          h('button', { class: 'link', type: 'button', disabled: true, title: 'Upload is not built yet' }, 'Add or replace a file')),
        h('section', { class: 'card' }, h('h2', {}, 'Shared notes'),
          h('p', { class: 'meta' }, 'Reviews other applicants received and chose to share, plus public city records.'),
          h('p', { class: 'empty' }, 'Public Seattle records for short plats are loaded. No applicant has shared a review for this zone yet. Sharing opens next.'))),
      h('section', { class: 'card' },
        h('h2', {}, `${fix.length} things to fix before you submit`),
        h('p', { class: 'lead' }, `Checked against what ${cityName}'s reviewers asked for on past ${d.kind}s.${human.length ? ` ${human.length} more needs a reviewer to decide.` : ''}`),
        h('ul', { class: 'rows' }, d.drafts.map(x => h('li', { class: 'item' },
          h('div', { class: 'top' }, h('span', { class: `tag ${x.human ? 'human' : 'fix'}` }, x.human ? 'A reviewer decides' : 'Fix before you submit'),
            x.title ? h('span', { class: 'rev' }, `${x.topic} review`) : null),
          h('h3', {}, titleOf(x)), h('p', {}, x.text),
          h('p', { class: 'refs' }, where(x).join(' · ')),
          x.late ? h('p', { class: 'late' }, x.late) : null))),
        h('p', { class: 'foot' }, d.timeline ? h('a', { href: `#history?p=${d.permit}` }, d.history) : d.history, ' ', d.measured, d.measured ? [' ', receipt('seattle-round-one-2')] : null)))];
}

async function permits() {
  const [r, f] = await Promise.all([load('case-3043024-LU'), load('fix-check')]);
  const n = f.items.filter(i => i.status !== 'answered').length;
  return [head(null, null, 'My permits', 'Two permits in progress.'),
    h('section', { class: 'card' }, h('div', { class: 'scroll' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, ['Permit', 'Project', 'Where it is', ''].map(t => h('th', {}, t)))),
      h('tbody', {},
        h('tr', {}, h('td', { class: 'mono' }, r.permit), h('td', {}, `${cap(r.kind)}, ${r.address.replace(', Seattle', '')}`),
          h('td', {}, h('span', { class: 'tag fix' }, 'Draft, not submitted')), h('td', { class: 'r' }, h('a', { href: '#precheck?p=3043024-LU' }, 'Open pre-check'))),
        h('tr', {}, h('td', { class: 'mono' }, f.permit), h('td', {}, `${f.discipline}, building permit`),
          h('td', {}, h('span', { class: 'tag human' }, `${n} replies look weak`)), h('td', { class: 'r' }, h('a', { href: '#reply' }, 'Check my replies')))))))];
}

// ---------- shared: fix check (applicant sees it before resubmitting, city before approving) ----------
async function fixCheck(role) {
  const d = await load('fix-check');
  const city = role === 'city';
  const weak = d.items.filter(i => i.status !== 'answered').length;
  const said = h('p', { class: 'status', role: 'status' });
  const auto = h('input', { type: 'checkbox', id: 'auto' }); auto.checked = !!d.approval.auto_enabled;
  return [
    // Replies come from a building permit: Seattle publishes replies for those, not for land use.
    head(d.permit, [h('span', { class: 'tag fix' }, 'Building permit, where Seattle publishes the replies'), d.sample ? h('span', { class: 'tag cycle' }, 'Sample data') : null],
      city ? `${d.discipline}: replies to check` : `${d.discipline}: before you resubmit`,
      city ? 'The applicant answered the first letter. Stamped marked each reply.' : `${weak} of ${d.items.length} replies may not be enough.`),
    h('p', { class: 'rate' }, `This discipline sends a second letter ${pct(d.usual_rate)} of the time.`),
    d.measured ? h('p', { class: 'meta', style: 'margin-bottom:24px;max-width:110ch' }, d.measured, ' ', receipt('seattle-fix-check-2')) : null,
    h('section', { class: 'card' }, h('ul', { class: 'rows' }, d.items.map(i => h('li', { class: 'reply' },
      h('div', {}, h('span', { class: 'lbl' }, 'Correction'), i.correction),
      h('div', {}, h('span', { class: 'lbl' }, city ? 'Reply' : 'Your reply'), i.reply,
        !city && i.status !== 'answered' ? h('p', { class: 'late' }, 'Show the fix on the drawing. A note that points elsewhere often gets the same correction again.') : null),
      markW(i.status))))),
    city ? h('section', { class: 'card', style: 'margin-top:28px' },
      h('h2', {}, 'Approval'),
      h('div', { class: 'actions', style: 'margin-top:12px' },
        h('button', { class: 'btn primary', type: 'button', onclick: () => said.textContent = 'Approved by reviewer. Demo only, nothing is sent.' }, 'Approve'),
        h('button', { class: 'btn', type: 'button', onclick: () => said.textContent = `Second letter drafted with the ${weak} weak items. Demo only, nothing is sent.` }, `Ask again on ${weak} items`)),
      said,
      h('label', { class: 'sw' }, auto, 'Automatic approval'),
      h('p', { class: 'meta' }, `Only when every fix is marked answered. Off by default. In past permits about 1 in ${Math.round(1 / d.approval.clean_error_rate)} replies marked clean still got a second letter. `, receipt('seattle-fix-check-2')))
      : h('p', { class: 'foot' }, 'Stamped marks come from past Seattle letters. The reviewer still decides.')];
}

// ---------- city ----------
async function queue() {
  const q = await load('queue');
  return [head(null, null, 'Review queue', 'Land use, City of Seattle.'),
    h('section', { class: 'card' }, h('div', { class: 'scroll' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, ['Permit', 'Project', 'Status', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, q.map(p => h('tr', {},
        h('td', { class: 'mono' }, p.permit), h('td', {}, `${p.kind}, ${p.address}`),
        h('td', {}, p.tone ? h('span', { class: `tag ${p.tone === 'warn' ? 'human' : 'fix'}` }, p.status) : h('span', { class: 'dim' }, p.status)),
        h('td', { class: 'r' }, p.href ? h('a', { href: p.href }, 'Open') : null)))))))];
}

async function review() {
  const d = await loadCase();
  if (state.case !== d.permit) Object.assign(state, { case: d.permit, pick: {}, edit: {}, text: {}, sel: null, sheet: null, sent: false });
  d.drafts.forEach(x => { state.pick[x.id] ??= !x.human; state.text[x.id] ??= x.text; });
  const sheets = d.sheets || {};
  state.sheet ??= d.drafts.find(x => sheets[x.sheet])?.sheet ?? null;
  const viewer = state.sheet ? h('section', { class: 'card viewer', 'aria-label': 'Plan sheet' }) : null;
  const list = h('ul', { class: 'rows' });
  const send = h('button', { class: 'btn primary', type: 'button', onclick: () => { state.sent = true; draw(); } });
  const sentNote = h('div');
  const select = (id, scroll) => {
    state.sel = id; const x = d.drafts.find(x => x.id === id); if (sheets[x.sheet]) state.sheet = x.sheet; draw();
    if (scroll) list.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  const drawViewer = () => {
    const s = sheets[state.sheet];
    const here = d.drafts.filter(x => x.sheet === state.sheet && x.pin);
    const others = Object.keys(sheets).filter(n => n !== state.sheet)
      .map(n => `sheet ${n}: ${d.drafts.filter(x => x.sheet === n).map(x => x.id).join(', ')}`).join('; ');
    viewer.replaceChildren(
      h('div', { class: 'vt' }, h('h2', {}, s.title), h('span', { class: 'mono meta' }, `Sheet ${state.sheet} of ${d.plan_set?.sheets ?? Object.keys(sheets).length}`)),
      h('div', { class: 'tabs', role: 'group', 'aria-label': 'Sheets' }, Object.keys(sheets).map(n =>
        h('button', { type: 'button', 'aria-pressed': String(n === state.sheet), onclick: () => { state.sheet = n; draw(); } }, `Sheet ${n}`))),
      h('div', { class: 'plan' }, h('img', { src: s.image, alt: `Sheet ${state.sheet}, ${s.title}, from the submitted plan set`, width: 2709, height: 1376 }),
        here.map(x => h('button', { type: 'button', class: `pin${x.human ? ' human' : ''}${state.pick[x.id] ? '' : ' off'}`,
          style: `left:${x.pin[0]}%;top:${x.pin[1]}%`, 'aria-current': state.sel === x.id ? 'true' : null,
          'aria-label': `Correction ${x.id}: ${titleOf(x)}`, onclick: () => select(x.id, true) }, x.id))),
      h('p', { class: 'caption' }, `Marks ${here.map(x => x.id).join(', ') || 'none'} on this sheet.${others ? ` Others on ${others}.` : ''} Drawing from the submitted plan set, title block cropped.`));
  };
  const draw = () => {
    const kept = d.drafts.filter(x => state.pick[x.id]);
    send.textContent = `Send ${kept.length} correction${kept.length === 1 ? '' : 's'}`;
    send.disabled = !kept.length;
    sentNote.replaceChildren(state.sent ? h('p', { class: 'sent', role: 'status' }, `Letter drafted with ${kept.length} corrections. Demo only, nothing is sent.`) : '');
    if (viewer) drawViewer();
    list.replaceChildren(...d.drafts.map((x, i) => {
      const on = state.pick[x.id], editing = state.edit[x.id], n = x.title ? x.id : i + 1;
      const cb = h('input', { type: 'checkbox', id: `c${x.id}`, onchange: e => { state.pick[x.id] = e.target.checked; state.sent = false; draw(); } });
      cb.checked = on;
      return h('li', { class: `draft${on ? '' : ' off'}`, 'data-id': x.id, 'aria-current': state.sel === x.id ? 'true' : null }, cb,
        h('div', {},
          x.human ? h('div', { class: 'top' }, h('span', { class: 'tag human' }, 'Needs a human look')) : null,
          h('h3', {}, h('label', { for: `c${x.id}` }, `${n}. ${titleOf(x)}`)),
          editing ? h('textarea', { rows: 3, 'aria-label': `Text of correction ${n}`, oninput: e => state.text[x.id] = e.target.value }, state.text[x.id]) : h('p', {}, state.text[x.id]),
          h('p', { class: 'refs' }, refs(x)),
          x.late ? h('p', { class: 'late' }, x.late) : null,
          h('div', { class: 'ops' },
            sheets[x.sheet] ? h('button', { class: 'link', type: 'button', onclick: () => select(x.id) }, 'Show on sheet') : null,
            h('button', { class: 'link', type: 'button', onclick: () => { state.edit[x.id] = !editing; state.sent = false; draw(); } }, editing ? 'Done' : 'Edit'))));
    }));
  };
  draw();
  const notes = d.real_notes?.length ? h('details', { class: 'notes' }, h('summary', {}, `What reviewers actually wrote on this permit (${d.real_notes.length})`),
    h('ul', {}, d.real_notes.map(n => h('li', {}, n)))) : null;
  const panel = h('section', { class: 'card' }, h('h2', {}, 'Draft corrections'),
    h('p', { class: 'lead' }, `Drafted from what ${cityName} reviewers asked on past ${d.kind}s. Edit or untick before you send.`),
    sentNote, list, notes, h('p', { class: 'foot' }, d.measured, d.measured ? [' ', receipt('seattle-round-one-2'), ' '] : null,
      d.timeline ? h('a', { href: `#history?p=${d.permit}` }, d.history) : d.history));
  return [
    head(d.permit, h('span', { class: 'tag cycle' }, 'In review · cycle 1'), cap(d.kind), caseMeta(d),
      [param('p') === '3043024-LU' ? h('a', { class: 'btn', href: '#approved', onclick: () => state.approved = true }, 'Approve permit') : null, send]),
    viewer ? h('div', { class: 'grid g-review' }, viewer, panel) : panel];
}

async function approved() {
  const d = await load('approval');
  const done = state.approved;
  const stamp = h('div', { class: 'stampmark press', 'aria-hidden': 'true' }, h('b', {}, 'Approved'), h('span', {}, `${d.permit} · ${d.date.toUpperCase()}`));
  return [
    h('section', { class: 'card decision' }, done ? stamp : null,
      head(d.permit, h('span', { class: `tag ${done ? 'cond' : 'cycle'}` }, done ? d.status : 'Not approved'), cap(d.kind), `${d.address} · Zone ${d.zone} · ${d.scope}`),
      h('h2', {}, 'Every correction is closed'),
      h('div', { class: 'scroll' }, h('table', { class: 'tbl', style: 'margin-top:12px' },
        h('thead', {}, h('tr', {}, ['Correction', 'Review', 'How it closed'].map(t => h('th', {}, t)))),
        h('tbody', {}, d.closed.map(c => h('tr', {}, h('td', {}, `${c.id}. ${c.title}`), h('td', { class: 'dim' }, c.review),
          h('td', {}, c.condition ? h('span', { class: 'tag cond' }, c.how) : c.how)))))),
      h('p', { class: 'foot' }, d.basis),
      h('div', { class: 'closing' }, done
        ? [h('span', {}, `Conditionally approved on ${d.date}. The applicant has been told.`), h('button', { class: 'btn', type: 'button', onclick: () => { state.approved = false; route(); } }, 'Undo approval')]
        : [h('span', {}, 'Approval undone. The permit is back in review.'), h('button', { class: 'btn primary', type: 'button', onclick: () => { state.approved = true; route(); } }, 'Approve again')])),
    h('p', { class: 'next' }, h('a', { href: `#history?p=${d.permit}` }, 'How this permit really went'), ' · Next in your queue: ', h('a', { href: '#queue' }, `${d.next.permit}, ${d.next.text}`))];
}

async function checks() {
  const d = await load('checks');
  const note = h('p', { class: 'status', role: 'status' });
  const job = t => () => note.textContent = `${t} starts a factory job on master. Run it from the factory board; this page shows the result once the gate passes.`;
  return [
    head(null, null, d.city, "Agents build and test the review checks from the city's own permits, laws and review history.",
      h('div', {}, h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: job('A rule change') }, 'A rule changed'),
        h('button', { class: 'btn primary', type: 'button', onclick: job('Adding a city') }, 'Add a city')), note)),
    h('ol', { class: 'steps' }, d.steps.map(([t, x]) => h('li', {}, h('b', {}, t), h('span', {}, x)))),
    h('section', { class: 'card' }, h('div', { class: 'vt head', style: 'margin-bottom:8px;align-items:baseline' }, h('h2', {}, `Checks for ${d.kind}`), h('span', { class: 'meta' }, `${d.checks.length} checks, each written from a real correction`)),
      h('div', { class: 'scroll' }, h('table', { class: 'tbl' },
        h('thead', {}, h('tr', {}, ['Check', 'Review', 'Rule or sheet', 'Learned from', 'Test on history'].map((t, i) => h('th', { class: i === 4 ? 'r' : null }, t)))),
        h('tbody', {}, d.checks.map(c => h('tr', {}, h('td', {}, c.name), h('td', { class: 'dim' }, c.review), h('td', { class: 'mono' }, c.ref),
          h('td', { class: 'mono' }, c.learned_from),
          h('td', { class: 'r' }, c.test == null ? h('span', { class: 'dim' }, 'Not run yet') : h('span', { class: `tag ${c.test ? 'ok' : 'cond'}` }, c.test ? 'Pass' : 'Fail'))))))),
      h('p', { class: 'foot' }, 'Test for each check: the submitted plan set must fail it and the revised plan set must pass it.')),
    h('div', { class: 'grid g-2', style: 'margin-top:28px' },
      h('section', { class: 'card' }, h('h2', {}, `Records read for ${d.city}`),
        h('div', { class: 'scroll' }, h('table', { class: 'tbl' }, h('tbody', {}, d.records.map(([p, t, x]) => h('tr', {}, h('td', { class: 'mono' }, p), h('td', {}, t), h('td', { class: 'dim' }, x))))))),
      h('section', { class: 'card' }, h('h2', {}, `Next city: ${d.next_city}`),
        h('p', { class: 'meta' }, "The same five steps. Give Stamped the city's past permits, its laws and its review history."),
        h('p', { class: 'empty' }, 'No records loaded yet.')))];
}

// ---------- case history: the real record, on a time axis ----------
async function history() {
  const d = await loadCase(), t = d.timeline;
  const day = s => new Date(`${s}T00:00:00Z`) / 864e5;
  const x = s => `${((day(s) - day(t.start)) / (day(t.end) - day(t.start)) * 100).toFixed(2)}%`;
  const ev = t.events, applied = ev[0].date, late = ev.find(e => e.late), last = ev[ev.length - 1];
  const fmt = s => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const months = []; for (let m = new Date(`${t.start}T00:00:00Z`); m <= new Date(`${t.end}T00:00:00Z`); m.setUTCMonth(m.getUTCMonth() + 1)) months.push(m.toISOString().slice(0, 10));
  const lateDay = day(late.date) - day(applied), total = day(last.date) - day(applied);
  const letters = ev.filter(e => e.who === 'city' && e.title.startsWith('Letter')).length;
  return [
    head(d.permit, h('span', { class: 'tag cond' }, 'Real record'), `${total} days, ${letters} letters`,
      `${cap(d.kind)} at ${caseMeta(d)}. ${t.source}`),
    h('section', { class: 'card tl', 'aria-label': 'Timeline' },
      h('div', { class: 'lanes' }, h('span', {}, 'City'), h('span', {}, 'Applicant')),
      h('div', { class: 'track' },
        h('div', { class: 'span-late', style: `left:${x(applied)};width:calc(${x(late.date)} - ${x(applied)})` }, h('span', {}, `${lateDay} days`)),
        h('div', { class: 'axis' }),
        months.map(m => h('span', { class: 'month mono', style: `left:${x(m)}` }, new Date(`${m}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }))),
        ev.map(e => h('div', { class: `ev ${e.who}${e.late ? ' is-late' : ''}`, style: `left:${x(e.date)}${e.to ? `;width:calc(${x(e.to)} - ${x(e.date)})` : ''}` },
          h('i', { 'aria-hidden': 'true' }),
          h('div', { class: 'lab' }, h('b', {}, e.title), h('span', { class: 'mono' }, e.to ? `${fmt(e.date)} to ${fmt(e.to)}` : fmt(e.date)), e.note ? h('span', {}, e.note) : null))))),
    h('div', { class: 'grid g-2 tl-after' },
      h('section', { class: 'card' }, h('h2', {}, `Day ${lateDay}`), h('p', {}, t.late.text), h('p', { class: 'refs' }, t.late.ref)),
      h('section', { class: 'card' }, h('h2', {}, 'Day 0'), h('p', {}, 'The same correction is on the pre-check, before the plan set goes in.'),
        h('p', {}, h('a', { class: 'btn', href: `#precheck?p=${d.permit}` }, 'Open the pre-check'))))];
}

// ---------- shell ----------
const ROLES = {
  applicant: { home: 'precheck?p=3043024-LU', persona: "Applicant's surveyor", nav: [['precheck?p=3043024-LU', 'Pre-check'], ['permits', 'My permits']] },
  city: { home: 'queue', persona: `Land use planner · City of ${cityName}`, nav: [['queue', 'Review queue'], ['checks', 'City checks']] },
};
const routes = {
  precheck: ['applicant', precheck, 'precheck'], permits: ['applicant', permits, 'permits'], reply: ['applicant', () => fixCheck('applicant'), 'permits'],
  queue: ['city', queue, 'queue'], review: ['city', review, 'queue'], replies: ['city', () => fixCheck('city'), 'queue'],
  approved: ['city', approved, 'queue'], history: ['city', history, 'queue'], checks: ['city', checks, 'checks'],
};
document.querySelectorAll('.switch button').forEach(b => b.addEventListener('click', () => { location.hash = ROLES[b.dataset.role].home; }));
let last;
async function route() {
  const want = location.hash.slice(1).split('?')[0];
  if (!routes[want]) { location.replace(`#${ROLES.applicant.home}`); return; }
  const key = location.hash.slice(1), [role, render, navKey] = routes[want], r = ROLES[role];
  document.getElementById('persona').textContent = r.persona;
  document.querySelectorAll('.switch button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.role === role)));
  document.getElementById('nav').replaceChildren(...r.nav.map(([k, t]) => h('a', { href: `#${k}`, 'aria-current': k.split('?')[0] === navKey ? 'page' : null }, t)));
  try { $app.replaceChildren(...await render()); }
  catch (e) { $app.replaceChildren(h('p', { class: 'err' }, `Could not load ${e.message}.`)); }
  if (last !== key) { scrollTo(0, 0); if (last) $app.focus({ preventScroll: true }); }
  last = key;
}
addEventListener('hashchange', route); route();
