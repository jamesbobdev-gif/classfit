'use strict';
// The "what you have, what you need" screen. Uses state, data, byId, el and $ from app.js.

let core = null;
let majors = []; // every program CSU publishes a degree map for
let picked = null; // the ready-made major in use, or null
let haveHit = 0;
const openReqs = new Set();
const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };

function sortIds(ids) {
  return [...ids].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}
function titleOf(id) {
  return byId.get(id)?.title || core?.titles?.[id] || '';
}
function knownSubjects() {
  const set = new Set(Object.keys(data?.subjects || {}));
  for (const id of Object.keys(core?.titles || {})) set.add(id.split(' ')[0]);
  return set;
}
/** Course codes such as "ECN 201" or "MTH148" found in free text, limited to real CSU subjects. */
function codesIn(text) {
  const subjects = knownSubjects();
  const out = [];
  for (const m of text.matchAll(/\b([A-Z]{2,4})[ \t\u00a0]*-?[ \t\u00a0]*(\d{3}[A-Z]{0,2})\b/g)) {
    if (!subjects.has(m[1])) continue;
    const id = `${m[1]} ${m[2]}`;
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

/** Turns a pasted catalog page into requirement groups: a heading followed by the courses under it. */
function parseRequirements(text) {
  const groups = [];
  let heading = '';
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const ids = codesIn(line);
    if (ids.length && line.length < 200) {
      if (!current || current.from !== heading) {
        current = { title: heading || 'Requirements', need: needFrom(heading), courses: [], from: heading };
        groups.push(current);
      }
      const seen = current.courses.flat();
      const fresh = ids.filter((id) => !seen.includes(id));
      // "MTH 148 or MTH 181" on one line means either course will do
      if (fresh.length > 1 && /\bor\b/i.test(line)) current.courses.push(fresh);
      else current.courses.push(...fresh);
      continue;
    }
    const noise = /^(credit hours?|credits?:|total|print|return to|back to top|or$|and$|\d|\(|note:)/i.test(line);
    if (!noise && line.length <= 90 && !/[.;]$/.test(line)) heading = line;
  }
  return groups
    .filter((g) => g.courses.length)
    .map(({ title, need, courses }) => ({ title, need: need && need < courses.length ? need : null, courses }));
}
function needFrom(heading) {
  const m = /(choose|select|take|complete)\s+(?:any\s+|at least\s+)?(one|two|three|four|five|six|seven|eight|\d+)(?!\s*(credit|hour|semester))/i.exec(heading || '');
  if (!m) return null;
  return NUMBER_WORDS[m[2].toLowerCase()] || Number(m[2]) || null;
}

/* ---------- what is offered this term ---------- */

function offering(id) {
  const c = byId.get(id);
  if (!c) return null;
  const open = c.sections.filter((s) => !isFull(s)).length;
  return { sections: c.sections.length, open };
}
function courseRow(id, got) {
  const row = el('div', got ? 'crs got' : 'crs');
  const nm = el('div', 'nm');
  nm.append(el('b', null, id));
  const t = titleOf(id);
  if (t) nm.append(el('small', null, t));
  row.append(nm);
  if (got) return row;
  const off = offering(id);
  if (!off) {
    row.append(el('span', 'off', `Not offered in ${data.name}`));
  } else if (state.picked.includes(id)) {
    row.append(el('span', 'off', 'In your schedule'));
  } else {
    const b = el('button', 'btn small', off.open ? 'Add to schedule' : 'Add (all full)');
    b.title = `${off.sections} section${off.sections === 1 ? '' : 's'} in ${data.name}, ${off.open} with open seats`;
    b.onclick = () => { state.picked.push(id); update(); };
    row.append(b);
  }
  return row;
}

function reqBox(key, title, done, need, body) {
  const box = el('details', done >= need ? 'req done' : 'req');
  box.open = openReqs.has(key);
  box.ontoggle = () => { if (box.open) openReqs.add(key); else openReqs.delete(key); };
  const sum = el('summary');
  sum.append(el('span', 'rt', title), el('span', 'st', done >= need ? 'Done' : `${done} of ${need}`));
  box.append(sum, body);
  return box;
}
function needPicker(max, value, onChange, allLabel) {
  const sel = el('select');
  const all = el('option', null, allLabel);
  all.value = '';
  sel.append(all);
  for (let n = 1; n < max; n++) {
    const o = el('option', null, String(n));
    o.value = n;
    sel.append(o);
  }
  sel.value = value ?? '';
  sel.onchange = () => onChange(sel.value === '' ? null : Number(sel.value));
  return sel;
}

/* ---------- rendering ---------- */

function renderHave() {
  const ul = $('haveList');
  ul.replaceChildren();
  for (const id of sortIds(state.have)) {
    const li = el('li');
    li.title = titleOf(id);
    const x = el('button', 'x', '\u00d7');
    x.setAttribute('aria-label', `Remove ${id}`);
    x.onclick = () => { state.have = state.have.filter((h) => h !== id); update(); };
    li.append(el('span', null, id), x);
    ul.append(li);
  }
  $('haveCount').textContent = state.have.length
    ? `${state.have.length} course${state.have.length === 1 ? '' : 's'} added`
    : 'No courses added yet.';
}

/** The requirement groups in use: the picked major's file, or the groups the student pasted. */
function majorGroups() {
  return picked ? picked.groups : state.groups;
}
const altsOf = (item) => (Array.isArray(item) ? item : [item]);
/** Does a course fit a pattern such as "ACT 300-499"? */
function fits(id, pattern) {
  const p = /^([A-Z]+) (\d+)-(\d+)$/.exec(pattern);
  const c = /^([A-Z]+) (\d+)/.exec(id);
  return Boolean(p && c && p[1] === c[1] && Number(c[2]) >= Number(p[2]) && Number(c[2]) <= Number(p[3]));
}
/**
 * Works out which finished courses count toward which group. A course counts once: groups that name
 * exact courses go first, then "choose" lists, then open electives.
 */
function assignCourses(groups, have) {
  const used = new Set();
  const out = groups.map(() => []);
  const order = groups.map((g, i) => i).sort((x, y) => rank(groups[x]) - rank(groups[y]) || x - y);
  for (const i of order) {
    const g = groups[i];
    const need = g.need ?? g.courses.length;
    for (const item of g.courses || []) {
      if (out[i].length >= need) break;
      const hit = altsOf(item).find((id) => have.includes(id) && !used.has(id));
      if (hit) { used.add(hit); out[i].push(hit); }
    }
    if (!g.match) continue;
    for (const id of sortIds(have)) {
      if (out[i].length >= need) break;
      if (!used.has(id) && !(g.not || []).includes(id) && g.match.some((p) => fits(id, p))) { used.add(id); out[i].push(id); }
    }
  }
  return out;
}
function rank(g) {
  return g.match ? 2 : g.need && g.need < g.courses.length ? 1 : 0;
}

function renderMajorInfo() {
  const box = $('majorInfo');
  box.replaceChildren();
  box.hidden = !picked;
  if (!picked) return;
  box.append(el('h3', null, picked.name));
  const p = el('p', 'hint');
  const link = (href, text) => { const a = el('a', null, text); a.href = href; a.target = '_blank'; a.rel = 'noopener'; return a; };
  p.append(document.createTextNode('Copied from '), link(picked.source, `CSU's ${picked.year} degree map`), document.createTextNode(` on ${picked.checked}. `));
  if (picked.older) p.append(document.createTextNode('Started before Fall 2026? Compare it with '), link(picked.older, 'the 2025\u20132026 map'), document.createTextNode('. '));
  p.append(el('strong', null, 'Unofficial. Confirm in Stellic and with your advisor.'));
  box.append(p);
  if (picked.notes?.length) {
    const ul = el('ul', 'checks');
    for (const n of picked.notes) ul.append(el('li', null, n));
    box.append(el('p', 'checksHead', 'Check these yourself:'), ul);
  }
}

function renderMajor() {
  const host = $('majorGroups');
  host.replaceChildren();
  renderMajorInfo();
  const groups = majorGroups();
  const has = groups.length > 0;
  $('majorEmpty').hidden = has;
  $('majorClear').hidden = !has;
  let done = 0;
  const still = [];
  // pasted groups are the student's own draft, so there a course may count in more than one group
  const counted = picked ? assignCourses(groups, state.have) : groups.map((g) => g.courses.map((item) => altsOf(item).find((id) => state.have.includes(id))).filter(Boolean));
  const named = new Set(groups.flatMap((g) => (g.courses || []).flatMap(altsOf)));
  const elsewhere = new Set(counted.flat());
  groups.forEach((g, i) => {
    const got = counted[i];
    const items = g.courses || [];
    const need = g.need ?? items.length;
    const marked = Boolean(picked) && state.majorDone.includes(g.title);
    const count = marked ? need : got.length;
    if (count >= need) done++;
    const body = el('div', 'body');
    const ctl = el('div', 'ctl');
    if (picked) {
      ctl.append(document.createTextNode(g.match ? `You need ${need} course${need === 1 ? '' : 's'}` : need < items.length ? `You need ${need} of these ${items.length}` : need === 1 ? 'You need this course' : `You need all ${need}`));
      const mark = el('button', 'btn small', marked ? 'Unmark' : 'I already covered this');
      mark.onclick = () => {
        state.majorDone = marked ? state.majorDone.filter((t) => t !== g.title) : [...state.majorDone, g.title];
        update();
      };
      if (marked || got.length < need) ctl.append(mark);
    } else {
      ctl.append(
        document.createTextNode('You need'),
        needPicker(items.length, g.need, (n) => { g.need = n; update(); }, `all ${items.length}`),
        document.createTextNode(`of these ${items.length} courses`),
      );
      const drop = el('button', 'btn small', 'Remove group');
      drop.onclick = () => { state.groups.splice(i, 1); update(); };
      ctl.append(drop);
    }
    body.append(ctl);
    if (g.note) body.append(el('p', 'hint', g.note));
    const open = count < need;
    for (const item of items) {
      const alts = altsOf(item);
      const hit = alts.find((id) => got.includes(id));
      if (hit) { body.append(courseRow(hit, true)); continue; }
      if (alts.length > 1) {
        const set = el('div', 'either');
        set.append(el('span', 'or', 'Any one of these'));
        for (const id of alts) set.append(courseRow(id, false));
        body.append(set);
      } else {
        body.append(courseRow(alts[0], false));
      }
      if (open) still.push(...alts.filter((id) => !elsewhere.has(id)));
    }
    if (g.match) {
      const listed = items.flatMap(altsOf);
      for (const id of got) if (!listed.includes(id)) body.append(courseRow(id, true));
      if (open) {
        const offered = data.courses.map((c) => c.id).filter((id) => !named.has(id) && !state.have.includes(id) && !(g.not || []).includes(id) && g.match.some((p) => fits(id, p)));
        body.append(el('div', 'ctl', offered.length
          ? `${offered.length} course${offered.length === 1 ? '' : 's'} in ${data.name} fit${offered.length === 1 ? 's' : ''} here:`
          : `No matching course is offered in ${data.name}.`));
        for (const id of sortIds(offered)) body.append(courseRow(id, false));
      }
    }
    host.append(reqBox(`m${i}:${g.title}`, g.title, count, need, body));
  });
  return { total: groups.length, done, still };
}

/* ---------- picking a major from the list ---------- */

function fillMajorPick() {
  const sel = $('majorPick');
  for (const [label, ready] of [['Ready to use', true], ['Official map only', false]]) {
    const og = el('optgroup');
    og.label = label;
    for (const m of majors.filter((x) => Boolean(x.file) === ready)) {
      const o = el('option', null, m.name);
      o.value = m.name;
      og.append(o);
    }
    if (og.children.length) sel.append(og);
  }
  if (!majors.length) $('majorMsg').textContent = 'The majors list could not be loaded. You can paste your requirements below.';
}
async function pickMajor(name) {
  const m = majors.find((x) => x.name === name);
  const msg = $('majorMsg');
  msg.replaceChildren();
  if (!m) return;
  if (!m.file) {
    const a = el('a', null, `Open the official ${m.name} degree map`);
    a.href = m.map;
    a.target = '_blank';
    a.rel = 'noopener';
    msg.append(document.createTextNode('ClassFit has not added this major yet. '), a, document.createTextNode(', copy its text, and paste it below.'));
    $('pasteMajor').open = true;
    return;
  }
  try {
    const res = await fetch(`data/majors/${m.file}`);
    if (!res.ok) throw new Error(res.status);
    picked = { ...(await res.json()), source: m.map, older: m.older };
  } catch (e) {
    msg.textContent = 'That major could not be loaded. Please try again.';
    return;
  }
  if (state.major !== name) state.majorDone = [];
  state.major = name;
}

/** Core categories with the counts and extra courses from the picked major's map. */
function coreCategories() {
  // CSU's maps count writing and speaking courses together, so one box holds both
  const both = picked?.core?.SPAC === 0;
  const speaking = core?.categories.find((c) => c.code === 'SPAC')?.courses || [];
  return (core?.categories || []).filter((cat) => picked?.core?.[cat.code] !== 0).map((cat) => {
    const merged = both && cat.code === 'WAC';
    return {
      code: cat.code,
      name: merged ? 'Writing or Speaking Across the Curriculum' : cat.name,
      courses: [...new Set([...(picked?.coreAlso?.[cat.code] || []), ...cat.courses, ...(merged ? speaking : [])])],
      need: state.coreNeed[cat.code] || picked?.core?.[cat.code] || 1, // the student's own number, then the map's
    };
  });
}

function renderCore() {
  const host = $('coreGroups');
  host.replaceChildren();
  if (!core) { host.append(el('p', 'hint', 'Core Curriculum data could not be loaded.')); return { total: 0, done: 0, still: [] }; }
  let done = 0;
  const still = [];
  const cats = coreCategories();
  for (const cat of cats) {
    const { courses, need } = cat;
    const got = courses.filter((id) => state.have.includes(id));
    const marked = state.coreDone.includes(cat.code);
    const count = marked ? need : got.length;
    if (count >= need) done++;
    const body = el('div', 'body');
    const ctl = el('div', 'ctl');
    const pick = needPicker(7, need, (n) => { state.coreNeed[cat.code] = n || 1; update(); }, '1');
    pick.remove(1);
    ctl.append(document.createTextNode('Courses needed'), pick);
    const mark = el('button', 'btn small', marked ? 'Unmark' : 'I already covered this');
    mark.onclick = () => {
      state.coreDone = marked ? state.coreDone.filter((c) => c !== cat.code) : [...state.coreDone, cat.code];
      update();
    };
    ctl.append(mark);
    body.append(ctl);
    for (const id of got) body.append(courseRow(id, true));
    if (count < need) {
      const offered = courses.filter((id) => byId.has(id) && !state.have.includes(id));
      still.push(...offered);
      body.append(el('div', 'ctl', offered.length
        ? `${offered.length} course${offered.length === 1 ? '' : 's'} in ${data.name} count toward this:`
        : `No course in ${data.name} is tagged for this category.`));
      for (const id of offered) body.append(courseRow(id, false));
    }
    host.append(reqBox(`c:${cat.code}`, cat.name, count, need, body));
  }
  return { total: cats.length, done, still };
}

function renderDegree() {
  const onDegree = state.view === 'degree' && !shared;
  $('degreeView').hidden = !onDegree;
  $('scheduleView').hidden = onDegree;
  $('heroTitle').textContent = shared ? 'A schedule shared with you' : onDegree ? "Know what you need. Plan what’s next." : 'Every schedule that fits your life';
  $('heroGo').textContent = onDegree ? 'Build a schedule' : 'See my degree';
  $('tabDegree').classList.toggle('on', onDegree);
  $('tabSchedule').classList.toggle('on', !onDegree);
  $('tabSchedule').textContent = state.picked.length ? `Build schedule (${state.picked.length})` : 'Build schedule';
  if (!data) return;
  renderHave();
  const major = renderMajor();
  const coreStat = renderCore();

  const top = $('needTop');
  top.replaceChildren();
  const total = major.total + coreStat.total;
  const done = major.done + coreStat.done;
  top.append(el('div', 'big', `What you need: ${total - done} of ${total} requirement${total === 1 ? '' : 's'} still open`));
  const bar = el('div', 'bar');
  const fill = el('i');
  fill.style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
  bar.append(fill);
  top.append(bar);
  const bits = [];
  if (major.total) bits.push(`Major: ${major.done} of ${major.total} groups done`);
  else bits.push('Major: not picked yet');
  bits.push(`Core Curriculum: ${coreStat.done} of ${coreStat.total} categories covered`);
  top.append(el('div', 'hint', bits.join(' \u00b7 ')));
  const majorOffered = [...new Set(major.still)].filter((id) => byId.has(id));
  if (majorOffered.length) {
    top.append(el('div', null, `${majorOffered.length} ${picked ? 'required ' : ''}major course${majorOffered.length === 1 ? ' you still need is' : 's you still need are'} offered in ${data.name}. Open a group below to add them to a schedule.`));
  }
  renderChoose();
  if (state.picked.length && state.plan.ran !== data.code) {
    const go = el('button', 'btn primary', `Build my schedule with ${state.picked.length} course${state.picked.length === 1 ? '' : 's'}`);
    go.onclick = () => setView('schedule');
    top.append(go);
  }
}

/* ---------- adding what you have ---------- */

function haveSearch(q) {
  const raw = q.trim().toLowerCase();
  if (!raw) return [];
  const tight = raw.replace(/\s+/g, '');
  const pool = new Map();
  for (const c of data.courses) pool.set(c.id, c.title);
  for (const [id, t] of Object.entries(core?.titles || {})) if (!pool.has(id)) pool.set(id, t);
  const out = [];
  for (const [id, title] of pool) {
    if (state.have.includes(id)) continue;
    const key = id.toLowerCase().replace(/\s+/g, '');
    const rank = key.startsWith(tight) ? 0 : key.includes(tight) ? 1 : title.toLowerCase().includes(raw) ? 2 : -1;
    if (rank >= 0) out.push({ id, title, rank });
  }
  out.sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id, 'en', { numeric: true }));
  const typed = codesIn(q.toUpperCase());
  // a course that is not offered this term can still be added by typing its full code
  if (typed.length === 1 && !pool.has(typed[0]) && !state.have.includes(typed[0])) out.unshift({ id: typed[0], title: 'Add this course code' });
  return out.slice(0, 12);
}
function renderHaveHits() {
  const box = $('haveHits');
  const q = $('haveQ').value;
  box.replaceChildren();
  box.hidden = !q.trim();
  if (!q.trim()) return;
  const hits = haveSearch(q);
  if (!hits.length) { box.append(el('li', 'none', 'No match. Type the full code, such as HIS 215, to add it anyway.')); return; }
  haveHit = Math.min(haveHit, hits.length - 1);
  hits.forEach((h, i) => {
    const li = el('li', i === haveHit ? 'on' : '');
    const left = el('span');
    left.append(el('b', null, h.id), document.createTextNode(` ${h.title}`));
    li.append(left);
    li.onmousedown = (e) => { e.preventDefault(); addHave([h.id]); };
    box.append(li);
  });
}
function addHave(ids) {
  let added = 0;
  for (const id of ids) if (!state.have.includes(id)) { state.have.push(id); added++; }
  $('haveQ').value = '';
  haveHit = 0;
  renderHaveHits();
  update();
  return added;
}
function setView(view) {
  state.view = view;
  update(true);
  window.scrollTo({ top: 0 });
}

async function startDegree() {
  try {
    core = await (await fetch('data/core.json')).json();
  } catch (e) {
    core = null;
  }
  try {
    details = (await (await fetch('data/details.json')).json()).courses;
  } catch (e) {
    details = {};
  }
  try {
    majors = await (await fetch('data/majors/index.json')).json();
  } catch (e) {
    majors = [];
  }
  fillMajorPick();
  if (state.major) await pickMajor(state.major);
  $('majorPick').onchange = async () => {
    await pickMajor($('majorPick').value);
    update();
  };
  $('tabDegree').onclick = () => {
    if (shared) {
      // leave the shared schedule and reload, so this person's own saved courses come back untouched
      shared = null;
      state.view = 'degree';
      save();
      location.replace(location.pathname);
      return;
    }
    setView('degree');
  };
  $('tabSchedule').onclick = () => setView('schedule');
  $('heroGo').onclick = () => $(state.view === 'degree' && !shared ? 'tabSchedule' : 'tabDegree').click();
  $('haveQ').oninput = () => { haveHit = 0; renderHaveHits(); };
  $('haveQ').onfocus = renderHaveHits;
  $('haveQ').onblur = () => { $('haveHits').hidden = true; };
  $('haveQ').onkeydown = (e) => {
    const hits = haveSearch($('haveQ').value);
    if (e.key === 'ArrowDown') { haveHit = Math.min(haveHit + 1, hits.length - 1); renderHaveHits(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { haveHit = Math.max(haveHit - 1, 0); renderHaveHits(); e.preventDefault(); }
    else if (e.key === 'Enter' && hits[haveHit]) { addHave([hits[haveHit].id]); e.preventDefault(); }
  };
  $('haveParse').onclick = () => {
    const ids = codesIn($('haveText').value.toUpperCase());
    const added = addHave(ids);
    $('haveText').value = '';
    $('haveCount').textContent = ids.length
      ? `Found ${ids.length} course code${ids.length === 1 ? '' : 's'} and added ${added} new. Remove any you have not finished.`
      : 'No course codes found in that text.';
  };
  $('majorParse').onclick = () => {
    const groups = parseRequirements($('majorText').value);
    if (!groups.length) {
      $('majorText').placeholder = 'No course codes found. Copy the whole program page from the catalog and paste it here.';
      $('majorText').value = '';
      return;
    }
    state.groups = groups;
    $('majorText').value = '';
    update();
  };
  $('majorClear').onclick = () => {
    state.groups = [];
    state.major = '';
    state.majorDone = [];
    picked = null;
    $('majorPick').value = '';
    $('majorMsg').replaceChildren();
    update();
  };
  renderDegree();
}

startDegree();
