// Static app: hash routes, JSON in web/data. Nothing is sent anywhere.
const $app = document.getElementById('app');
// Mask emails and phone numbers in every rendered string.
const mask = s => String(s ?? '')
  .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email hidden]')
  .replace(/(?<!\d)(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\d)/g, '[phone hidden]');
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k.startsWith('on') ? e.addEventListener(k.slice(2), v) : e.setAttribute(k, v);
  for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : mask(c));
  return e;
};
const city = new URLSearchParams(location.search).get('city') || 'seattle';
const cityName = city.replace(/(^|-)(\w)/g, (_, d, c) => (d && ' ') + c.toUpperCase());
const load = n => fetch(`data/${city}/${n}.json`).then(r => { if (!r.ok) throw new Error(n); return r.json(); });
const pct = x => Math.round(x * 100) + '%';
const state = { view: 'applicant', draft: {} }; // draft[id] = {status:'pending|accepted|removed', text}

async function roundOne() {
  const d = await load('round-one');
  d.drafts.forEach(x => state.draft[x.id] ??= { status: 'pending', text: x.text, editing: false });
  const sheet = h('div', { class: 'sheet' }, 'Plan sheet not available');
  const img = new Image(); img.alt = 'Plan sheet'; img.onload = () => sheet.replaceChildren(img); if (d.sheet_image) img.src = d.sheet_image;
  const right = h('div');
  const render = () => {
    const city = state.view === 'city';
    const list = d.drafts.map(x => {
      const s = state.draft[x.id];
      const btn = (label, fn, on) => h('button', { class: on ? 'on' : '', onclick: () => { fn(); render(); } }, label);
      return h('div', { class: 'item' + (s.status === 'removed' ? ' removed' : '') },
        h('h3', {}, x.topic),
        s.editing ? h('textarea', { rows: 3, oninput: e => s.text = e.target.value }, s.text) : h('p', {}, s.text),
        h('span', { class: 'src' }, `from ${x.source_permit}`),
        city ? h('div', { class: 'btns' },
          btn('Accept', () => s.status = 'accepted', s.status === 'accepted'),
          btn(s.editing ? 'Done' : 'Edit', () => { s.editing = !s.editing; if (s.editing) s.status = 'accepted'; }, s.editing),
          btn('Remove', () => s.status = 'removed', s.status === 'removed')) : null);
    });
    const kept = d.drafts.filter(x => state.draft[x.id].status === 'accepted');
    right.replaceChildren(
      h('div', { class: 'seg' },
        h('button', { class: city ? '' : 'on', onclick: () => { state.view = 'applicant'; render(); } }, 'Applicant view'),
        h('button', { class: city ? 'on' : '', onclick: () => { state.view = 'city'; render(); } }, 'City view')),
      h('h2', { style: 'font-size:30px;margin:0 0 12px' }, city ? 'Draft corrections' : `Pre-check: corrections this department usually sends for a ${d.kind}`),
      ...list,
      d.real_notes?.length ? h('details', {}, h('summary', {}, "Reviewers' real notes"), h('ul', { class: 'notes' }, d.real_notes.map(n => h('li', {}, n)))) : null,
      city ? h('div', { class: 'letter' }, h('h2', {}, 'Draft letter'),
        kept.length ? h('ol', {}, kept.map(x => h('li', {}, state.draft[x.id].text))) : h('small', {}, 'Accept a correction to add it here.'),
        h('small', {}, 'Draft only. Nothing is sent.')) : null);
  };
  render();
  return [h('h1', {}, `${d.kind[0].toUpperCase()}${d.kind.slice(1)}`), h('p', { class: 'sub' }, `${cityName}, ${d.permit}, ${d.address}.${d.measured ? ` Measured: ${d.measured}.` : ''}${d.sample ? ' (sample data)' : ''}`),
    h('div', { class: 'cols' }, sheet, right)];
}

async function fixCheck() {
  const d = await load('fix-check');
  const auto = h('input', { type: 'checkbox', id: 'auto' });
  auto.checked = !!d.approval.auto_enabled;
  const said = h('p', { class: 'src' });
  return [h('h1', {}, `${d.discipline}, ${d.permit}`), h('p', { class: 'sub' }, cityName),
    h('p', { class: 'rate' }, `This discipline sends a second letter ${pct(d.usual_rate)} of the time.${d.sample ? ' (sample data)' : ''}`),
    ...d.items.map(i => h('div', { class: 'item row' },
      h('div', {}, h('span', { class: 'lbl' }, 'Correction'), i.correction),
      h('div', {}, h('span', { class: 'lbl' }, 'Reply'), i.reply),
      h('span', { class: 'mark ' + i.status }, i.status))),
    h('div', { class: 'approval' },
      h('h2', { style: 'margin:0 0 12px' }, 'Approval'),
      h('button', { class: 'btn', onclick: () => said.textContent = 'Approved by reviewer (demo only, nothing is sent).' }, 'Approve'), said,
      h('label', { class: 'sw' }, auto, 'Automatic approval'),
      h('p', { class: 'sub' }, `When every fix is marked answered. In past permits about 1 in ${Math.round(1 / d.approval.clean_error_rate)} replies marked clean still got a second letter.`))];
}

function flow() {
  const s = [['Pre-check', 'Applicant sees the usual corrections before submitting.', 'round-one'],
    ['Draft corrections', 'Reviewer accepts, edits or removes each draft.', 'round-one'],
    ['Reply', 'Applicant answers each correction.'],
    ['Check each fix', 'Each reply is marked answered, weak or missing.', 'fix-check'],
    ['Approval', 'Reviewer approves. Automatic approval is off by default.', 'fix-check']];
  return [h('h1', {}, 'How Stamped works'), h('p', { class: 'sub' }, `One app, two views. City: ${cityName}.`),
    h('ol', { class: 'steps' }, s.map(([t, x, r]) => h('li', {}, h('b', {}, t), ': ', x, r ? h('a', { href: '#' + r }, 'open') : null)))];
}

const routes = { flow, 'round-one': roundOne, 'fix-check': fixCheck };
async function route() {
  const r = routes[location.hash.slice(1)] ? location.hash.slice(1) : 'flow';
  document.querySelectorAll('header a').forEach(a => a.classList.toggle('on', a.dataset.r === r));
  try { $app.replaceChildren(...await routes[r]()); }
  catch (e) { $app.replaceChildren(h('p', {}, `Could not load ${e.message}`)); }
}
addEventListener('hashchange', route); route();
