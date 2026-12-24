'use strict';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const PALETTE = ['#006a4d', '#c2410c', '#3b4cca', '#a21caf', '#a16207', '#0369a1', '#be123c', '#4d7c0f'];
const STORE = 'classfit:v1';
const MAX_RESULTS = 3000;
const MAX_STEPS = 600000;
const HOUR_PX = 46;

const $ = (id) => document.getElementById(id);
const el = (tag, cls, txt) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (txt !== undefined) n.textContent = txt;
  return n;
};

let data = null; // the loaded term
let byId = new Map();
let byNr = new Map();
let usualDates = '';
let results = [];
let truncated = false;
let index = 0;
let shared = null; // class numbers from a share link, or null
let hitIndex = 0;
const choice = new Map(); // option key -> chosen class number among same-time sections

const state = {
  term: null,
  picked: [],
  excluded: {},
  prefs: { earliest: null, latest: null, daysOff: [], mode: 'any', full: false, sort: 'days' },
  blocks: [],
  view: 'degree',
  have: [], // completed course ids
  program: '',
  groups: [], // major requirement groups the student pasted
  major: '', // name of a major picked from the list
  majorDone: [], // group titles the student marked as covered
  coreNeed: {},
  coreDone: [],
  plan: { goal: 15, why: {}, skip: [], ran: '', blocked: {} }, // what "Choose my classes" picked, and why
};

/* ---------- formatting ---------- */

function clock(min, withSuffix = true) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')}${withSuffix ? (h < 12 ? ' AM' : ' PM') : ''}`;
}
function span(a, b) {
  const same = a < 720 === b < 720;
  return `${clock(a, !same)}\u2013${clock(b)}`;
}
function duration(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}
function instructor(name) {
  return name ? name.replace(/,\s*/, ', ') : 'Instructor not listed';
}
function when(sec) {
  const t = timed(sec);
  if (!t.length) return isOnline(sec) ? 'Online, no set time' : 'Time not announced';
  return t.map((m) => `${m.days.map((d) => DAYS[d]).join(', ')} ${span(m.start, m.end)}`).join(' and ');
}
function where(sec) {
  const rooms = [...new Set(sec.meets.map((m) => m.room).filter(Boolean))];
  return rooms.map(roomName).filter(Boolean).join(', ');
}
function seatsText(sec) {
  if (sec.cap == null) return sec.open ? 'Open' : 'Full';
  const left = Math.max(0, sec.cap - sec.enrl);
  if (!sec.open || left === 0) return `Full (${sec.enrl}/${sec.cap})`;
  return `${left} of ${sec.cap} seats left`;
}
function seatsClass(sec) {
  if (!sec.open) return 'full';
  if (sec.cap == null) return 'fine';
  const left = sec.cap - sec.enrl;
  return left <= 0 ? 'full' : left <= 5 ? 'low' : 'fine';
}

/* ---------- section facts ---------- */

function timed(sec) {
  return sec.meets.filter((m) => m.start != null && m.end != null && m.days.length);
}
function isOnline(sec) {
  return sec.meets.every((m) => m.room === 'WEB');
}
function roomName(room) {
  if (room === 'WEB') return 'Online';
  if (room === 'WEB_BLEND') return 'Blended (online and in person)';
  if (/^OFF_CAM/.test(room || '')) return 'Off campus';
  const b = buildingOf(room);
  if (b) return `${b.name} ${b.number}`.trim();
  return room === 'TBA' ? '' : room || '';
}
const COMP = { LEC: 'lecture', LAB: 'lab', REC: 'recitation', SEM: 'seminar', FLD: 'field work', CLN: 'clinical', PRA: 'practicum', STU: 'studio', DIS: 'discussion' };
/** A course with a lecture plus a lab or recitation needs one section of each kind. */
function partsOf(course) {
  const kinds = [...new Set(course.sections.map((x) => x.comp))];
  return kinds.length > 1 ? kinds : [null];
}
function dateRange(sec) {
  if (sec._range) return sec._range;
  const m = /(\d\d)\/(\d\d)\/(\d\d)\s*-\s*(\d\d)\/(\d\d)\/(\d\d)/.exec(sec.dates || '');
  sec._range = m ? [Number(m[3] + m[1] + m[2]), Number(m[6] + m[4] + m[5])] : [0, 999999];
  return sec._range;
}
function isFull(sec) {
  return !sec.open || (sec.cap != null && sec.enrl >= sec.cap);
}
function overlaps(a, b) {
  return a.start < b.end && b.start < a.end && a.days.some((d) => b.days.includes(d));
}

/** Why a section is ruled out under the current rules, or null when it is allowed. */
function ruledOut(course, sec) {
  const p = state.prefs;
  if ((state.excluded[course.id] || []).includes(sec.nr)) return 'unchecked';
  if (needsOk(course, sec) && !(state.picked.includes(course.id) && !state.plan.why[course.id])) return 'needs permission';
  if (!p.full && isFull(sec)) return 'full';
  if (p.mode === 'online' && !isOnline(sec)) return 'in person';
  if (p.mode === 'inperson' && isOnline(sec)) return 'online';
  for (const m of timed(sec)) {
    if (p.earliest != null && m.start < p.earliest) return `before ${clock(p.earliest)}`;
    if (p.latest != null && m.end > p.latest) return `after ${clock(p.latest)}`;
    if (m.days.some((d) => p.daysOff.includes(d))) return 'on a day off';
    if (state.blocks.some((b) => overlaps(m, b))) return 'during a busy time';
  }
  return null;
}

/** Sections of a course that meet at the same time are one option; the roomiest is listed first. */
function optionsFor(course, comp) {
  const groups = new Map();
  const label = comp ? `${course.id} ${COMP[comp] || comp}` : course.id;
  for (const sec of course.sections) {
    if (comp && sec.comp !== comp) continue;
    if (ruledOut(course, sec)) continue;
    const meets = timed(sec);
    const key =
      label + '|' + dateRange(sec).join('-') + '|' + (isOnline(sec) ? 'w' : 'c') + '|' +
      meets.map((m) => `${m.days.join('')}@${m.start}-${m.end}`).sort().join(';');
    if (!groups.has(key)) groups.set(key, { key, course, label, meets, range: dateRange(sec), online: isOnline(sec), sections: [] });
    groups.get(key).sections.push(sec);
  }
  const left = (s) => (isFull(s) ? -1 : s.cap == null ? 0 : s.cap - s.enrl);
  for (const g of groups.values()) g.sections.sort((a, b) => left(b) - left(a));
  return [...groups.values()];
}
function clash(a, b) {
  if (a.range[0] > b.range[1] || b.range[0] > a.range[1]) return false;
  return a.meets.some((x) => b.meets.some((y) => overlaps(x, y)));
}
function chosen(opt) {
  const nr = choice.get(opt.key);
  return opt.sections.find((s) => s.nr === nr) || opt.sections[0];
}

/* ---------- building schedules ---------- */

function score(sched) {
  const perDay = DAYS.map(() => []);
  const campus = new Set();
  for (const opt of sched) {
    for (const m of opt.meets) {
      for (const d of m.days) {
        perDay[d].push(m);
        if (!opt.online) campus.add(d);
      }
    }
  }
  let gaps = 0;
  let first = null;
  let last = null;
  let classDays = 0;
  for (const list of perDay) {
    if (!list.length) continue;
    classDays++;
    list.sort((a, b) => a.start - b.start);
    for (let i = 1; i < list.length; i++) gaps += Math.max(0, list[i].start - list[i - 1].end);
    first = first == null ? list[0].start : Math.min(first, list[0].start);
    const end = Math.max(...list.map((m) => m.end));
    last = last == null ? end : Math.max(last, end);
  }
  return { campusDays: campus.size, classDays, gaps, first, last };
}

const ORDER = {
  days: (a, b) => a.campusDays - b.campusDays || a.classDays - b.classDays || a.gaps - b.gaps,
  gaps: (a, b) => a.gaps - b.gaps || a.campusDays - b.campusDays,
  late: (a, b) => (b.first ?? 9999) - (a.first ?? 9999) || a.gaps - b.gaps,
  early: (a, b) => (a.last ?? 0) - (b.last ?? 0) || a.gaps - b.gaps,
};

function build() {
  results = [];
  truncated = false;
  const courses = state.picked.map((id) => byId.get(id)).filter(Boolean);
  if (!courses.length) return { courses, lists: [] };
  const lists = courses.flatMap((c) =>
    partsOf(c).map((comp) => {
      const options = optionsFor(c, comp);
      return { course: c, label: comp ? `${c.id} ${COMP[comp] || comp}` : c.id, options };
    }),
  );
  if (lists.some((l) => !l.options.length)) return { courses, lists };

  const order = [...lists].sort((a, b) => a.options.length - b.options.length);
  const current = [];
  let steps = 0;
  (function place(i) {
    if (truncated) return;
    if (i === order.length) {
      results.push({ options: [...current] });
      if (results.length >= MAX_RESULTS) truncated = true;
      return;
    }
    for (const opt of order[i].options) {
      if (++steps > MAX_STEPS) { truncated = true; return; }
      if (current.some((c) => clash(c, opt))) continue;
      current.push(opt);
      place(i + 1);
      current.pop();
      if (truncated) return;
    }
  })(0);

  for (const r of results) {
    r.options.sort((a, b) => state.picked.indexOf(a.course.id) - state.picked.indexOf(b.course.id) || a.label.localeCompare(b.label));
    r.score = score(r.options);
  }
  results.sort((a, b) => ORDER[state.prefs.sort](a.score, b.score));
  return { courses, lists };
}

function sharedSchedule() {
  const options = [];
  for (const nr of shared) {
    const hit = byNr.get(nr);
    if (!hit) continue;
    options.push({
      key: 'shared|' + nr, course: hit.course, meets: timed(hit.sec),
      label: partsOf(hit.course).length > 1 ? `${hit.course.id} ${COMP[hit.sec.comp] || hit.sec.comp}` : hit.course.id,
      range: dateRange(hit.sec), online: isOnline(hit.sec), sections: [hit.sec],
    });
  }
  return options.length ? [{ options, score: score(options) }] : [];
}

/* ---------- rendering ---------- */

function colorOf(courseId, list) {
  const i = list.indexOf(courseId);
  return PALETTE[(i < 0 ? 0 : i) % PALETTE.length];
}

function renderPicked(lists) {
  const ul = $('picked');
  ul.replaceChildren();
  $('pickedEmpty').hidden = state.picked.length > 0;
  for (const id of state.picked) {
    const course = byId.get(id);
    if (!course) continue;
    const li = el('li');
    li.style.setProperty('--c', colorOf(id, state.picked));
    const head = el('div', 'head');
    const name = el('div', 'name');
    name.append(el('b', null, course.id), el('span', null, course.title));
    const x = el('button', 'x', '\u00d7');
    x.setAttribute('aria-label', `Remove ${course.id}`);
    x.onclick = () => { state.picked = state.picked.filter((p) => p !== id); delete state.excluded[id]; update(); };
    head.append(name, x);

    const reasons = {};
    let fit = 0;
    for (const sec of course.sections) {
      const why = ruledOut(course, sec);
      if (why) reasons[why] = (reasons[why] || 0) + 1;
      else fit++;
    }
    const total = course.sections.length;
    const meta = el('div', 'meta');
    if (fit) {
      meta.textContent = `${fit} of ${total} section${total === 1 ? '' : 's'} fit your rules`;
    } else {
      meta.classList.add('bad');
      meta.textContent = `No section fits: ${Object.entries(reasons).map(([k, n]) => `${n} ${k}`).join(', ')}`;
    }

    const parts = partsOf(course);
    if (parts.length > 1) {
      meta.textContent += `. Needs one ${parts.map((k) => COMP[k] || k).join(' and one ')}; CSU may require specific pairings, so confirm in CampusNet.`;
    }

    const det = el('details');
    det.append(el('summary', null, 'Choose sections'));
    const secs = el('ul', 'secs');
    for (const sec of course.sections) {
      const why = ruledOut(course, sec);
      const row = el('li');
      const label = el('label', why && why !== 'unchecked' ? 'off' : '');
      const box = el('input');
      box.type = 'checkbox';
      box.checked = !(state.excluded[id] || []).includes(sec.nr);
      box.onchange = () => {
        const set = new Set(state.excluded[id] || []);
        if (box.checked) set.delete(sec.nr); else set.add(sec.nr);
        state.excluded[id] = [...set];
        update(true);
      };
      const note = why && why !== 'unchecked' ? ` (ruled out: ${why})` : '';
      const kind = partsOf(course).length > 1 ? ` ${COMP[sec.comp] || sec.comp}` : '';
      label.append(box, el('span', null, `Sect ${sec.sect}${kind}: ${when(sec)} \u00b7 ${instructor(sec.instr)} \u00b7 ${seatsText(sec)}${note}`));
      row.append(label);
      secs.append(row);
    }
    det.append(secs);
    if (ul.dataset.open && ul.dataset.open.split('|').includes(id)) det.open = true;
    det.ontoggle = () => {
      const open = new Set((ul.dataset.open || '').split('|').filter(Boolean));
      if (det.open) open.add(id); else open.delete(id);
      ul.dataset.open = [...open].join('|');
    };
    li.append(head, meta, det);
    ul.append(li);
  }
}

function renderProblem(lists) {
  const box = $('problem');
  box.replaceChildren();
  const blocked = lists.filter((l) => !l.options.length);
  if (blocked.length) {
    box.append(el('strong', null, 'Some courses have no section that fits your rules.'));
    const ul = el('ul');
    for (const l of blocked) ul.append(el('li', null, `${l.label}: loosen a rule, or include full sections, to see options.`));
    box.append(ul);
    return;
  }
  box.append(el('strong', null, 'These courses cannot fit together under your rules.'));
  const ul = el('ul');
  for (let i = 0; i < lists.length; i++) {
    for (let j = i + 1; j < lists.length; j++) {
      const always = lists[i].options.every((a) => lists[j].options.every((b) => clash(a, b)));
      if (always) ul.append(el('li', null, `${lists[i].label} and ${lists[j].label} overlap in every allowed section.`));
    }
  }
  if (!ul.children.length) ul.append(el('li', null, 'Every combination has a time conflict. Try including full sections, removing a day off, or dropping one course.'));
  box.append(ul);
}

function renderGrid(sched, colorList) {
  const grid = $('grid');
  grid.replaceChildren();
  const blocks = shared ? [] : state.blocks;
  const all = sched.options.flatMap((o) => o.meets).concat(blocks);
  const showDays = [0, 1, 2, 3, 4];
  if (all.some((m) => m.days.includes(5))) showDays.push(5);
  if (all.some((m) => m.days.includes(6))) showDays.push(6);
  const lo = Math.min(8 * 60, ...all.map((m) => Math.floor(m.start / 60) * 60));
  const hi = Math.max(17 * 60, ...all.map((m) => Math.ceil(m.end / 60) * 60));
  const hours = (hi - lo) / 60;
  grid.style.setProperty('--cols', showDays.length);
  grid.style.setProperty('--h', `${hours * HOUR_PX}px`);
  grid.style.setProperty('--hour', `${HOUR_PX}px`);

  grid.append(el('div', 'corner'));
  for (const d of showDays) grid.append(el('div', 'dayname', DAYS[d]));
  const gutter = el('div', 'gutter');
  for (let h = 0; h < hours; h++) {
    const s = el('span', null, clock(lo + h * 60).replace(':00', ''));
    s.style.top = `${h * HOUR_PX}px`;
    gutter.append(s);
  }
  grid.append(gutter);

  const place = (col, m, node) => {
    node.style.top = `${((m.start - lo) / 60) * HOUR_PX}px`;
    node.style.height = `${Math.max(18, ((m.end - m.start) / 60) * HOUR_PX - 2)}px`;
    col.append(node);
  };
  for (const d of showDays) {
    const col = el('div', 'col');
    for (const b of blocks) {
      if (b.days.includes(d)) place(col, b, el('div', 'blk busyblk', 'Busy'));
    }
    for (const opt of sched.options) {
      const sec = chosen(opt);
      for (const m of opt.meets) {
        if (!m.days.includes(d)) continue;
        const blk = el('div', 'blk');
        blk.style.setProperty('--c', colorOf(opt.course.id, colorList));
        blk.append(el('b', null, opt.label), document.createTextNode(`${span(m.start, m.end)} ${buildingOf(m.room) ? m.room : roomName(m.room)}`));
        blk.title = `${opt.course.id} ${opt.course.title}, section ${sec.sect}`;
        place(col, m, blk);
      }
    }
    grid.append(col);
  }
}

function renderSchedule() {
  const sched = results[index];
  const colorList = shared ? sched.options.map((o) => o.course.id) : state.picked;
  const s = sched.score;
  $('pos').textContent = shared ? 'Shared schedule' : `Schedule ${index + 1} of ${results.length}${truncated ? '+' : ''}`;
  $('total').textContent = shared ? '' : truncated ? 'Showing the best matches; add rules to narrow them down' : '';
  $('prev').disabled = index === 0;
  $('next').disabled = index >= results.length - 1;
  $('prev').hidden = $('next').hidden = Boolean(shared);

  const bits = [];
  if (s.classDays) {
    bits.push(`${s.campusDays} day${s.campusDays === 1 ? '' : 's'} on campus`);
    bits.push(s.gaps ? `${duration(s.gaps)} of gaps between classes` : 'no gaps between classes');
    bits.push(`first class ${clock(s.first)}`, `last ends ${clock(s.last)}`);
  } else {
    bits.push('No set meeting times');
  }
  $('summary').textContent = bits.join(' \u00b7 ');

  renderGrid(sched, colorList);

  const loose = sched.options.filter((o) => !o.meets.length);
  $('untimed').textContent = loose.length
    ? `Not on the grid (no set meeting time): ${loose.map((o) => o.label).join(', ')}`
    : '';

  const list = $('list');
  list.replaceChildren();
  for (const opt of sched.options) {
    const sec = chosen(opt);
    const row = el('div', 'row');
    row.style.setProperty('--c', colorOf(opt.course.id, colorList));
    const l1 = el('div', 'l1');
    const title = el('span');
    title.append(el('b', null, opt.label), document.createTextNode(` ${opt.course.title}`));
    l1.append(title, el('span', `seats ${seatsClass(sec)}`, seatsText(sec)));
    const l2 = el('div', 'l2');
    const nr = el('span', 'nr', `Class number ${sec.nr}`);
    const rest = [`section ${sec.sect}`, when(sec), where(sec), instructor(sec.instr)];
    if (sec.dates && sec.dates !== usualDates) rest.push(`runs ${sec.dates}`);
    l2.append(nr, document.createTextNode(' \u00b7 ' + rest.filter(Boolean).join(' \u00b7 ')));
    const b = sec.meets.map((m) => buildingOf(m.room)).find(Boolean);
    if (b) {
      const map = el('a', 'map', 'Map');
      map.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${b.address}, Cleveland, OH`)}`;
      map.target = '_blank';
      map.rel = 'noopener';
      map.setAttribute('aria-label', `Map to ${b.name}`);
      l2.append(document.createTextNode(' \u00b7 '), map);
    }
    row.append(l1, l2);
    if (opt.sections.length > 1) {
      const pick = el('select');
      pick.setAttribute('aria-label', `Other ${opt.course.id} sections at the same time`);
      for (const alt of opt.sections) {
        const o = el('option', null, `Section ${alt.sect} \u00b7 ${instructor(alt.instr)} \u00b7 ${seatsText(alt)}`);
        o.value = alt.nr;
        o.selected = alt.nr === sec.nr;
        pick.append(o);
      }
      pick.onchange = () => { choice.set(opt.key, pick.value); renderSchedule(); };
      row.append(pick);
    }
    list.append(row);
  }
}

function update(keepIndex) {
  let lists = [];
  if (shared) {
    results = sharedSchedule();
    truncated = false;
  } else {
    lists = build().lists;
    save();
  }
  if (!keepIndex || index >= results.length) index = 0;
  $('sharedBanner').hidden = !shared;
  $('scheduleView').classList.toggle('shared', Boolean(shared));
  const jump = $('jump');
  jump.hidden = Boolean(shared) || !state.picked.length || state.view !== 'schedule';
  jump.textContent = results.length
    ? `See ${results.length}${truncated ? '+' : ''} schedule${results.length === 1 ? '' : 's'} \u2193`
    : 'No schedules fit yet \u2193';
  jump.classList.toggle('bad', !results.length);
  renderPicked(lists);
  const none = shared ? !results.length : !state.picked.length;
  $('empty').hidden = !none;
  $('problem').hidden = none || results.length > 0;
  $('found').hidden = !results.length;
  if (!none && !results.length) {
    if (shared) $('problem').textContent = 'This shared schedule could not be found in the current course data.';
    else renderProblem(lists);
  }
  if (results.length) renderSchedule();
  $('daysWarn').replaceChildren(...[daysOffWarning()].filter(Boolean));
  if (typeof renderDegree === 'function') renderDegree();
}

/* ---------- search ---------- */

function search(q) {
  const raw = q.trim().toLowerCase();
  if (!raw) return [];
  const tight = raw.replace(/\s+/g, '');
  const out = [];
  for (const c of data.courses) {
    if (state.picked.includes(c.id)) continue;
    const id = c.id.toLowerCase().replace(/\s+/g, '');
    let rank = -1;
    if (id.startsWith(tight)) rank = 0;
    else if (id.includes(tight)) rank = 1;
    else if (c.title.toLowerCase().includes(raw)) rank = 2;
    else if ((data.subjects[c.subj] || '').toLowerCase().startsWith(raw)) rank = 3;
    if (rank >= 0) out.push({ c, rank });
  }
  out.sort((a, b) => a.rank - b.rank);
  return out.slice(0, 14).map((x) => x.c);
}

function renderHits() {
  const box = $('hits');
  const q = $('q').value;
  const hits = search(q);
  box.replaceChildren();
  box.hidden = !q.trim();
  if (!q.trim()) return;
  if (!hits.length) { box.append(el('li', 'none', 'No course matches that. Try a subject code such as ECN.')); return; }
  hitIndex = Math.min(hitIndex, hits.length - 1);
  hits.forEach((c, i) => {
    const li = el('li', i === hitIndex ? 'on' : '');
    const left = el('span');
    left.append(el('b', null, c.id), document.createTextNode(` ${c.title}`));
    li.append(left, el('span', 'n', `${c.sections.length} section${c.sections.length === 1 ? '' : 's'}`));
    li.onmousedown = (e) => { e.preventDefault(); addCourse(c.id); };
    box.append(li);
  });
}

function addCourse(id) {
  if (shared) return;
  if (!state.picked.includes(id)) state.picked.push(id);
  $('q').value = '';
  hitIndex = 0;
  renderHits();
  update();
}

/* ---------- saving, sharing, loading ---------- */

function save() {
  try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* private mode: nothing to do */ }
}
function restore() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (!s) return;
    state.term = s.term || null;
    state.picked = Array.isArray(s.picked) ? s.picked : [];
    state.excluded = s.excluded || {};
    Object.assign(state.prefs, s.prefs || {});
    state.blocks = Array.isArray(s.blocks) ? s.blocks : [];
    state.view = s.view === 'schedule' ? 'schedule' : 'degree';
    state.have = Array.isArray(s.have) ? s.have : [];
    state.program = s.program || '';
    state.groups = Array.isArray(s.groups) ? s.groups : [];
    state.major = typeof s.major === 'string' ? s.major : '';
    state.majorDone = Array.isArray(s.majorDone) ? s.majorDone : [];
    state.coreNeed = s.coreNeed || {};
    state.coreDone = Array.isArray(s.coreDone) ? s.coreDone : [];
    if (s.plan && s.plan.why && Array.isArray(s.plan.skip)) Object.assign(state.plan, s.plan);
  } catch (e) { /* ignore a damaged save */ }
}
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  return { term: p.get('t'), nrs: (p.get('n') || '').split(',').filter((x) => /^\d+$/.test(x)) };
}
function toast(msg) {
  $('toast').textContent = msg;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { $('toast').textContent = ''; }, 2500);
}
async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    const t = el('textarea');
    t.value = text;
    document.body.append(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
  toast(done);
}

/** A warning when every weekday is marked off, which is easy to do by mistake; null otherwise. */
function daysOffWarning() {
  const off = state.prefs.daysOff;
  if (state.prefs.mode === 'online' || ![0, 1, 2, 3, 4].every((d) => off.includes(d))) return null;
  const all = off.length === DAYS.length;
  const box = el('div', 'problem daysWarn');
  const left = state.prefs.mode === 'inperson'
    ? (all ? 'no in-person class can fit' : 'only weekend classes can fit')
    : (all ? 'only online classes with no set meeting time can fit' : 'only weekend classes and online classes with no set meeting time can fit');
  box.append(el('p', null, `You marked ${all ? 'every day' : 'every weekday'} as a day off, so ${left}. Days off are days you can\u2019t have class.`));
  const clear = el('button', 'btn small', 'Clear days off');
  clear.type = 'button';
  clear.onclick = () => { state.prefs.daysOff = []; syncControls(); update(); };
  box.append(clear);
  return box;
}

function syncControls() {
  const p = state.prefs;
  $('earliest').value = p.earliest ?? '';
  $('latest').value = p.latest ?? '';
  $('mode').value = p.mode;
  $('sort').value = p.sort;
  $('full').checked = p.full;
  for (const box of $('daysOff').querySelectorAll('input')) box.checked = p.daysOff.includes(Number(box.value));
  renderBusy();
}
function renderBusy() {
  const ul = $('busyList');
  ul.replaceChildren();
  state.blocks.forEach((b, i) => {
    const li = el('li');
    const x = el('button', 'x', '\u00d7');
    x.setAttribute('aria-label', 'Remove busy time');
    x.onclick = () => { state.blocks.splice(i, 1); renderBusy(); update(); };
    li.append(el('span', null, `${b.days.map((d) => DAYS[d]).join(', ')} ${span(b.start, b.end)}`), x);
    ul.append(li);
  });
}

async function loadTerm(code) {
  const res = await fetch(`data/${encodeURIComponent(code)}.json`);
  if (!res.ok) throw new Error('Course data could not be loaded.');
  data = await res.json();
  byId = new Map(data.courses.map((c) => [c.id, c]));
  byNr = new Map();
  const tally = new Map();
  for (const c of data.courses) {
    for (const sec of c.sections) {
      byNr.set(sec.nr, { course: c, sec });
      tally.set(sec.dates, (tally.get(sec.dates) || 0) + 1);
    }
  }
  usualDates = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  renderDates(data.code);
  const when = new Date(data.fetched);
  $('fresh').textContent = `${data.name} data was copied from CSU's public class search on ${when.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })} at ${when.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.`;
}

function chipRow(host, name) {
  DAYS.forEach((d, i) => {
    const label = el('label', 'chip');
    const box = el('input');
    box.type = 'checkbox';
    box.value = i;
    box.name = name;
    label.append(box, el('span', null, d));
    host.append(label);
  });
}

async function start() {
  for (const [id, from, to, label] of [['earliest', 7, 13, 'Any time'], ['latest', 12, 22, 'Any time']]) {
    const sel = $(id);
    const any = el('option', null, label);
    any.value = '';
    sel.append(any);
    for (let h = from; h <= to; h++) {
      const o = el('option', null, clock(h * 60));
      o.value = h * 60;
      sel.append(o);
    }
  }
  chipRow($('daysOff'), 'off');
  chipRow($('busyDays'), 'busy');
  restore();

  let terms;
  try {
    terms = await (await fetch('data/terms.json')).json();
  } catch (e) {
    $('empty').querySelector('p').textContent = 'Course data could not be loaded. Please try again shortly.';
    return;
  }
  const hash = readHash();
  for (const t of terms) {
    const o = el('option', null, t.name);
    o.value = t.code;
    $('term').append(o);
  }
  const known = (c) => terms.some((t) => t.code === c);
  const term = known(hash.term) ? hash.term : known(state.term) ? state.term : terms[0].code;
  if (hash.nrs.length) shared = hash.nrs;
  if (state.term !== term && !shared) { state.picked = []; state.excluded = {}; }
  if (!shared) state.term = term;
  $('term').value = term;
  await loadTerm(term);
  syncControls();
  update();

  $('term').onchange = async () => {
    shared = null;
    history.replaceState(null, '', location.pathname);
    state.term = $('term').value;
    state.picked = [];
    state.excluded = {};
    await loadTerm(state.term);
    update();
  };
  $('q').oninput = () => { hitIndex = 0; renderHits(); };
  $('q').onfocus = renderHits;
  $('q').onblur = () => { $('hits').hidden = true; };
  $('q').onkeydown = (e) => {
    const hits = search($('q').value);
    if (e.key === 'ArrowDown') { hitIndex = Math.min(hitIndex + 1, hits.length - 1); renderHits(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { hitIndex = Math.max(hitIndex - 1, 0); renderHits(); e.preventDefault(); }
    else if (e.key === 'Enter' && hits[hitIndex]) { addCourse(hits[hitIndex].id); e.preventDefault(); }
    else if (e.key === 'Escape') { $('q').value = ''; renderHits(); }
  };
  const num = (v) => (v === '' ? null : Number(v));
  $('earliest').onchange = () => { state.prefs.earliest = num($('earliest').value); update(); };
  $('latest').onchange = () => { state.prefs.latest = num($('latest').value); update(); };
  $('mode').onchange = () => { state.prefs.mode = $('mode').value; update(); };
  $('sort').onchange = () => { state.prefs.sort = $('sort').value; update(); };
  $('full').onchange = () => { state.prefs.full = $('full').checked; update(); };
  $('daysOff').onchange = () => {
    state.prefs.daysOff = [...$('daysOff').querySelectorAll('input:checked')].map((b) => Number(b.value));
    update();
  };
  $('busyAdd').onclick = () => {
    const days = [...$('busyDays').querySelectorAll('input:checked')].map((b) => Number(b.value));
    const mins = (v) => { const [h, m] = v.split(':').map(Number); return h * 60 + m; };
    const s = mins($('busyStart').value || '0:0');
    const e = mins($('busyEnd').value || '0:0');
    if (!days.length || !(e > s)) { toast('Pick at least one day and an end time after the start.'); return; }
    state.blocks.push({ days, start: s, end: e });
    for (const b of $('busyDays').querySelectorAll('input')) b.checked = false;
    renderBusy();
    update();
  };
  $('jump').onclick = () => $('results').scrollIntoView({ behavior: 'smooth' });
  $('prev').onclick = () => { if (index > 0) { index--; renderSchedule(); } };
  $('next').onclick = () => { if (index < results.length - 1) { index++; renderSchedule(); } };
  document.addEventListener('keydown', (e) => {
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName) || shared || !results.length) return;
    if (e.key === 'ArrowLeft') $('prev').click();
    if (e.key === 'ArrowRight') $('next').click();
  });
  $('copyNrs').onclick = () => {
    const nrs = results[index].options.map((o) => chosen(o).nr);
    copy(nrs.join(', '), 'Class numbers copied.');
  };
  $('share').onclick = () => {
    const nrs = results[index].options.map((o) => chosen(o).nr);
    const url = `${location.origin}${location.pathname}#t=${data.code}&n=${nrs.join(',')}`;
    copy(url, 'Link copied.');
  };
  $('editShared').onclick = () => {
    const ids = [...new Set(shared.map((nr) => byNr.get(nr)?.course.id).filter(Boolean))];
    shared = null;
    history.replaceState(null, '', location.pathname);
    state.term = data.code;
    state.picked = ids;
    state.excluded = {};
    state.view = 'schedule';
    update();
  };
}

start();
