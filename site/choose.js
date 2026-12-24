'use strict';
// "Choose my classes": picks courses that count toward open requirements, that the student can take, and that fit
// together under the rules on the Build schedule screen. Uses state, data, byId and optionsFor from app.js, and
// majorGroups, assignCourses, altsOf and fits from degree.js.

let details = {}; // course id -> { cr, pre, co, together, ask: sections that need permission }

/** Does this section need the department's or instructor's permission? */
function needsOk(course, sec) {
  return !!details[course.id]?.ask?.includes(`${data.code}:${sec.nr}`);
}

/* ---------- prerequisites ---------- */

/** Course codes in a prerequisite sentence, including "BIO 200 and 202", as tokens with their joining words. */
function preTokens(text, subj = '') {
  const out = [];
  const re = /\b([A-Z]{3})\s*(\d{3}[A-Z]?)\b|\b(\d{3})\b(?!\)?\s*-?\s*(?:credit|hour|level))|\b(and|or|AND|OR)\b|([,;/&()])/g;
  for (const m of text.matchAll(re)) {
    if (m[1]) { subj = m[1]; out.push({ id: `${m[1]} ${m[2]}` }); }
    else if (m[3]) { if (subj) out.push({ id: `${subj} ${m[3]}` }); }
    else if (m[4]) out.push({ op: m[4].toLowerCase() });
    else out.push({ op: m[5] === '&' ? 'and' : m[5] === '/' ? 'or' : m[5] });
  }
  return out;
}
// "or equivalent" and "or permission" name no other course, so they must not turn a list into a choice
const bare = (text) => text.replace(/,?\s*\bor\s+(?:the\s+|its\s+|their\s+|an\s+)?(?:equivalents?|permission|consent|approval|better|higher|above)\b/gi, ' ');
/** Reads the tokens as groups that must all be met, each met by any one course in it. */
function preGroups(text, subj) {
  const groups = [];
  for (const clause of bare(text).split(/;|\.\s/)) {
    const tokens = preTokens(clause, subj).filter((t) => t.op !== '(' && t.op !== ')');
    // joining words between two courses; "or equivalent" and similar have no course after them
    let current = [];
    let join = null;
    tokens.forEach((t, i) => {
      if (t.op) {
        if (t.op === ',') {
          if (!join) join = tokens.slice(i + 1).find((x) => x.op && x.op !== ',')?.op || 'and';
        } else join = t.op;
        return;
      }
      if (current.length && join === 'or') current.push(t.id);
      else { if (current.length) groups.push(current); current = [t.id]; }
      join = null;
    });
    if (current.length) groups.push(current);
  }
  return groups;
}
/** Courses the finished ones build on: whoever passed Calculus I does not need the precalculus before it. */
function builtOn(have) {
  const seen = new Set(have);
  const queue = [...have];
  while (queue.length) {
    const id = queue.pop();
    if (!details[id]?.pre) continue;
    for (const g of preGroups(details[id].pre, id.split(' ')[0])) if (g.length === 1 && !seen.has(g[0])) { seen.add(g[0]); queue.push(g[0]); }
  }
  return seen;
}
const STANDING = { sophomore: 30, junior: 60, senior: 90 };

/** Can the student take this course? 'yes', 'check' (something ClassFit cannot see), or 'no', with a reason. */
function eligible(id, have, credits, sameTerm = []) {
  const d = details[id];
  if (!d) return { ok: 'check', why: 'Prerequisites are not listed. Check CampusNet.' };
  const course = byId.get(id);
  if (d.ask && course?.sections.every((s) => needsOk(course, s))) return { ok: 'no', why: 'Every section needs permission from the department or instructor' };
  if (!d.pre) return { ok: 'yes' };
  const text = d.pre;
  const done = d.together ? [...have, ...sameTerm] : have;
  const groups = preGroups(text, id.split(' ')[0]);
  const met = (g) => g.some((x) => done.includes(x) || done.includes(`${x}H`));
  const mixed = /\(/.test(text) && /\band\b/i.test(bare(text)) && /\bor\b/i.test(bare(text));
  let enough = mixed ? groups.some(met) : groups.every(met);
  let implied = false;
  if (!enough) {
    const under = builtOn(done);
    implied = enough = (mixed ? groups.some.bind(groups) : groups.every.bind(groups))((g) => met(g) || g.some((x) => under.has(x)));
  }
  const placement = /placement|\bscore|high[- ]school|\bSAT\b/i.test(text);
  if (!enough && !placement) return { ok: 'no', why: `Needs ${text}` };
  for (const [word, n] of Object.entries(STANDING)) {
    if (new RegExp(`\\b${word}\\b`, 'i').test(text) && !/\bor (?:higher|above)?\s*(?:permission|consent)/i.test(text)) {
      if (credits < n && !Object.entries(STANDING).some(([w, k]) => k < n && credits >= k && new RegExp(`\\b${w}\\b`, 'i').test(text))) {
        return { ok: 'no', why: `Needs ${word} standing` };
      }
    }
  }
  const hours = /(\d+)\s*(?:or more\s*)?(?:semester\s*)?(?:credit|credits|credit hours|hours)\b/i.exec(text);
  if (hours && credits < Number(hours[1])) return { ok: 'no', why: `Needs ${hours[1]} credits` };
  if (/Research (?:&|and) Professional Writing/i.test(text)) {
    const writing = coreCategories().find((c) => c.code === 'WRITING');
    if (writing && !state.coreDone.includes('WRITING') && !writing.courses.some((x) => done.includes(x))) return { ok: 'no', why: 'Needs your Research & Professional Writing Core course first' };
  }
  const rest = text.replace(/,?\s*\bor\s+(?:the\s+)?(?:permission|consent|approval|equivalent|instructor|department)[^,;.]*/gi, '');
  if (/permission|consent|approval|honors/i.test(rest)) return { ok: 'no', why: `Needs approval: ${text}` };
  if (!enough || implied || mixed || /one other|any two|two college|math course|major|GPA|admi(?:ssion|tted)|department|restricted|only|placement|\bscore/i.test(rest)) {
    return { ok: 'check', why: `Check that you meet this: ${text}` };
  }
  return { ok: 'yes' };
}
const creditsOf = (id) => details[id]?.cr ?? 3;
const sumCredits = (ids) => ids.reduce((n, id) => n + creditsOf(id), 0);

/* ---------- which courses would help ---------- */

const SPECIAL = /independent|internship|honors|thesis|special (?:topics|problems|study)|supervised|research$|practicum|co-?op|current (?:topics|problems)|exit eval|completion|consulting|ind\. study/i;

// writing and Inquiry Launch belong in the first year, so they come before most other courses
const EARLY = { VOICE: 0.6, WRITING: 0.9, INQ_LAUNCH: 1 };
const USUAL = ['ENG 101', 'ENG 102']; // the standard choice when several courses are equally good

/** Open requirements, each with the courses that would count toward it. */
function openSlots(have) {
  const slots = [];
  const groups = majorGroups();
  const counted = picked
    ? assignCourses(groups, have)
    : groups.map((g) => g.courses.map((item) => altsOf(item).find((id) => have.includes(id))).filter(Boolean));
  const named = new Set(groups.flatMap((g) => (g.courses || []).flatMap(altsOf)));
  groups.forEach((g, i) => {
    if (picked && state.majorDone.includes(g.title)) return;
    const items = g.courses || [];
    let left = (g.need ?? items.length) - counted[i].length;
    if (left <= 0) return;
    const required = !g.match && (g.need ?? items.length) === items.length;
    const open = items.filter((item) => !altsOf(item).some((id) => counted[i].includes(id)));
    if (required) {
      for (const item of open) slots.push({ kind: 'required', label: g.title, ids: altsOf(item) });
      return;
    }
    const pool = open.flatMap(altsOf);
    if (g.match) {
      for (const c of data.courses) {
        if (!named.has(c.id) && !have.includes(c.id) && !(g.not || []).includes(c.id) && !SPECIAL.test(c.title) && !/H$/.test(c.id) && g.match.some((p) => fits(c.id, p))) pool.push(c.id);
      }
    }
    while (left-- > 0) slots.push({ kind: 'elective', label: g.title, ids: pool });
  });
  for (const cat of coreCategories()) {
    let left = cat.need - cat.courses.filter((id) => have.includes(id)).length;
    if (state.coreDone.includes(cat.code)) left = 0;
    // required major courses still to come will cover part of the category, so only the rest is offered here
    left -= slots.filter((s) => s.kind === 'required' && s.ids.every((id) => cat.courses.includes(id))).length;
    while (left-- > 0) slots.push({ kind: 'core', label: `Core: ${cat.name}`, code: cat.code, ids: cat.courses });
  }
  return slots;
}

/** Are there sections of all these courses that fit together under the student's rules? */
function canFit(ids) {
  const lists = [];
  for (const id of ids) {
    const c = byId.get(id);
    if (!c) return false;
    for (const comp of partsOf(c)) {
      const opts = optionsFor(c, comp);
      if (!opts.length) return false;
      lists.push(opts);
    }
  }
  lists.sort((a, b) => a.length - b.length);
  let steps = 0;
  const current = [];
  const place = (i) => {
    if (i === lists.length) return true;
    for (const opt of lists[i]) {
      if (++steps > 30000) return false;
      if (current.some((o) => clash(o, opt))) continue;
      current.push(opt);
      if (place(i + 1)) return true;
      current.pop();
    }
    return false;
  };
  return place(0);
}

/** Why none of these courses' sections can go into the plan. */
function noFit(ids) {
  for (const id of ids) {
    const c = byId.get(id);
    const free = c.sections.filter((s) => !needsOk(c, s));
    if (!state.prefs.full && free.every(isFull)) return 'Every section is full right now';
    if (!canFit([id])) return 'No open section fits your rules';
  }
  return 'It meets at the same time as other classes in this plan';
}

/** How many other still-needed required courses name this one in their prerequisites. */
function unlocks(id, neededIds) {
  return neededIds.filter((n) => n !== id && details[n]?.pre && preGroups(details[n].pre, n.split(' ')[0]).some((g) => g.includes(id)));
}
function seatShare(id) {
  const secs = byId.get(id).sections.filter((s) => !isFull(s) && s.cap);
  return secs.length ? Math.max(...secs.map((s) => (s.cap - s.enrl) / s.cap)) : 0;
}

/**
 * Picks courses up to the credit goal. Order: required courses that open up others and lower-numbered courses
 * first, then Core, then electives. Returns the picks with reasons, and what was left out.
 */
function chooseClasses(goal, keep, skip) {
  // one credit over is fine for a full-time load, but part-time students pay by the credit and 18 is the usual limit
  const most = goal >= 12 && goal < 18 ? goal + 1 : goal;
  const first = pickClasses(goal, most, keep, skip);
  if (first.total === goal || (goal >= 12 && first.total >= goal - 1)) return first;
  // a one-credit class can leave a gap no other class fills, so try again without the small ones
  const small = first.chosen.filter((id) => !keep.includes(id) && creditsOf(id) < 3 && !first.why[id].alone && !first.chosen.some((x) => first.why[x]?.alone === id));
  if (!small.length) return first;
  const second = pickClasses(goal, most, keep, [...skip, ...small]);
  if (goal - second.total >= Math.abs(goal - first.total)) return first;
  for (const id of small) if (first.why[id].kind === 'required') second.blocked[id] = 'Left out so your credits add up to your goal';
  return second;
}

function pickClasses(goal, most, keep, skip) {
  const have = state.have;
  const credits = sumCredits(have);
  // a class the student added that has no section open to them stays listed, but the rest is planned without it
  const stuck = keep.filter((id) => !canFit([id]));
  const chosen = [...keep];
  const why = {};
  let total = sumCredits(chosen);
  const counted = () => [...have, ...chosen];
  const neededIds = openSlots(have).filter((s) => s.kind === 'required').flatMap((s) => s.ids);
  const blocked = {};

  const tryAdd = (id, slot) => {
    if (chosen.includes(id) || have.includes(id) || skip.includes(id) || !byId.has(id)) return false;
    if (Number.parseInt(byId.get(id).num, 10) >= 500) return false;
    if (/exit eval|completion/i.test(byId.get(id).title) && credits < 90) return false;
    // courses that must be taken together are added together
    const bundle = [id];
    for (const g of preGroups(details[id]?.co || '', id.split(' ')[0])) {
      if (g.some((x) => counted().includes(x) || bundle.includes(x))) continue;
      const mate = g.find((x) => byId.has(x) && !skip.includes(x));
      if (!mate) { blocked[id] = `Must be taken with ${g.join(' or ')}`; return false; }
      bundle.push(mate);
    }
    let note = '';
    for (const b of bundle) {
      const e = eligible(b, have, credits, [...chosen, ...bundle]);
      if (e.ok === 'no') { blocked[id] = e.why; return false; }
      if (e.ok === 'check') note = e.why;
    }
    if (total + sumCredits(bundle) > most) return false;
    if (!canFit([...chosen.filter((x) => !stuck.includes(x)), ...bundle])) { blocked[id] = blocked[id] || noFit(bundle); return false; }
    for (const b of bundle) {
      chosen.push(b);
      why[b] = { label: slot.label, kind: slot.kind, note, opens: unlocks(b, neededIds).slice(0, 3), alone: b === id ? '' : id };
    }
    total += sumCredits(bundle);
    return true;
  };

  const level = (id) => Math.floor(Number.parseInt(id.split(' ')[1], 10) / 100);
  for (let guard = 0; guard < 40 && total < goal - 1; guard++) {
    const slots = openSlots(counted());
    const openCore = slots.filter((s) => s.kind === 'core');
    // the first writing course has to be finished before the second one
    const firstWriting = coreCategories().find((c) => c.code === 'VOICE');
    const canWrite = !firstWriting || state.coreDone.includes('VOICE') || firstWriting.courses.some((x) => have.includes(x));
    const inquiry = coreCategories().find((c) => c.code === 'SC_INQUIRY')?.courses || [];
    const tries = [];
    for (const slot of slots) {
      if (slot.code === 'WRITING' && !canWrite) continue;
      for (const id of slot.ids) {
        if (!byId.has(id) || chosen.includes(id) || skip.includes(id) || have.includes(id)) continue;
        const c = byId.get(id);
        if (slot.kind !== 'required' && (SPECIAL.test(c.title) || /H$/.test(id))) continue;
        const status = eligible(id, have, credits, chosen).ok;
        if (slot.kind !== 'required' && /admi(?:ssion|tted)/i.test(details[id]?.pre || '')) continue;
        if (status === 'no') { if (slot.kind === 'required') blocked[id] = eligible(id, have, credits, chosen).why; continue; }
        let rank = level(id);
        if (slot.kind === 'required') rank -= Math.min(0.9, unlocks(id, neededIds).length * 0.3);
        if (slot.kind === 'core') {
          // a lab on its own only makes sense next to a science class in the same subject
          if (slot.code === 'SC_INVEST' && creditsOf(id) < 3 && !counted().some((x) => x.startsWith(id.split(' ')[0]) && inquiry.includes(x))) continue;
          if (neededIds.includes(id)) continue; // comes in as a required course, at its own place in the order
          rank = (EARLY[slot.code] ?? 2.1) + level(id) * 0.1 - 0.3 * (new Set(openCore.filter((s) => s.ids.includes(id)).map((s) => s.code)).size - 1);
          rank -= Math.min(0.6, unlocks(id, neededIds).length * 0.2) + (USUAL.includes(id) ? 0.1 : 0);
          if (creditsOf(id) > 4) rank += 0.5; // usually meant for science majors, who get it as a required course
          if (status === 'check' && slot.code !== 'VOICE') rank += slot.code === 'WRITING' ? 0.2 : 1;
        }
        if (slot.kind === 'elective') rank += 0.5 + (status === 'check' ? 0.3 : 0);
        tries.push({ id, slot, rank: rank - seatShare(id) * 0.05 });
      }
    }
    tries.sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
    if (!tries.some((t) => tryAdd(t.id, t.slot))) break;
  }
  const cats = coreCategories().filter((c) => !state.coreDone.includes(c.code));
  for (const [id, w] of Object.entries(why)) {
    const also = w.kind === 'core' ? [] : cats.filter((c) => c.courses.includes(id) && c.courses.filter((x) => have.includes(x)).length < c.need);
    w.also = also.map((c) => c.name);
  }
  return { chosen, why, total, stuck, blocked: Object.fromEntries(Object.entries(blocked).filter(([id]) => neededIds.includes(id))) };
}

/* ---------- the panel ---------- */

function runChoose(skip) {
  const plan = state.plan;
  // courses the student added by hand stay; earlier suggestions are worked out again
  const keep = state.picked.filter((id) => byId.has(id) && !plan.why[id]);
  plan.skip = skip;
  const r = chooseClasses(plan.goal, keep, skip);
  plan.why = r.why;
  plan.ran = data.code;
  plan.blocked = r.blocked;
  plan.stuck = r.stuck;
  state.picked = r.chosen;
  update();
}

function renderChoose() {
  const box = $('choose');
  box.replaceChildren();
  const plan = state.plan;
  const mine = plan.ran === data.code ? state.picked.filter((id) => plan.why[id]) : [];
  box.append(el('h2', null, 'Choose my classes'));
  const note = el('p', 'hint', `ClassFit picks ${data.name} classes that count toward what you still need, that you can take, and that fit together.`);
  box.append(note);
  if (!Object.keys(details).length) {
    box.append(el('p', 'hint', 'Credits and prerequisites could not be loaded, so classes can’t be chosen right now. Please reload the page.'));
    return;
  }
  const row = el('div', 'chooseRow');
  const lab = el('label', null, 'Credits to take ');
  const sel = el('select');
  for (const n of [3, 6, 9, 12, 15, 18]) { const o = el('option', null, String(n)); o.value = n; sel.append(o); }
  sel.value = plan.goal;
  sel.onchange = () => { plan.goal = Number(sel.value); if (mine.length) runChoose(plan.skip); else save(); };
  lab.append(sel);
  const go = el('button', 'btn lime', mine.length ? 'Choose again' : 'Choose my classes');
  go.id = 'chooseGo';
  go.onclick = () => runChoose([]);
  row.append(lab, go);
  box.append(row);

  const tips = [];
  if (!majorGroups().length) tips.push('Pick your major below first, or only Core classes can be chosen.');
  if (!state.have.length) tips.push('You haven’t added any finished courses, so this assumes you are just starting.');
  const p = state.prefs;
  const rules = [p.earliest != null && `no classes before ${clock(p.earliest)}`, p.latest != null && `done by ${clock(p.latest)}`, p.daysOff.length && `${p.daysOff.map((d) => DAYS[d]).join(', ')} off`, p.mode !== 'any' && (p.mode === 'online' ? 'online only' : 'in person only'), state.blocks.length && 'your busy times'].filter(Boolean);
  const rule = el('p', 'hint', `${tips.join(' ')} ${rules.length ? `Using your rules: ${rules.join('; ')}.` : 'No time limits set.'} `.trim() + ' ');
  const change = el('button', 'linkish', rules.length ? 'Change my rules' : 'Add work hours or days off');
  change.onclick = () => setView('schedule');
  rule.append(change);
  box.append(rule);
  const warning = daysOffWarning();
  if (warning) box.append(warning);

  if (plan.ran !== data.code) return;
  if (!mine.length) {
    box.append(el('p', 'problem', state.picked.length
      ? 'Nothing more that you need fits. Raise the credits, loosen your rules, or remove a class you added yourself.'
      : openSlots(state.have).length
        ? 'None of the classes you still need is open to you under your rules. The list below says why. You can loosen your rules, include full sections, or add a general elective on the Build schedule screen.'
        : 'You have covered everything ClassFit tracks. Add general electives on the Build schedule screen, and check what is left with your advisor.'));
  } else {
    const total = sumCredits(state.picked.filter((id) => byId.has(id)));
    box.append(el('h3', null, `${state.picked.length} class${state.picked.length === 1 ? '' : 'es'}, ${total} credits`));
    const ul = el('ul', 'plan');
    for (const id of state.picked) {
      const w = plan.why[id];
      const li = el('li');
      const txt = el('div', 'nm');
      txt.append(el('b', null, id), document.createTextNode(` ${titleOf(id)}`));
      const cr = creditsOf(id);
      const bits = [details[id] ? `${cr} credit${cr === 1 ? '' : 's'}` : 'credits not listed', w ? w.label : 'you added this'];
      if (w?.also?.length) bits.push(`also Core: ${w.also.join(', ')}`);
      if (w?.alone) bits.push(`taken with ${w.alone}`);
      if (w?.opens?.length) bits.push(`needed before ${w.opens.join(', ')}`);
      txt.append(el('small', null, bits.join(' \u00b7 ')));
      if (plan.stuck?.includes(id)) txt.append(el('small', 'warn', 'No section of this class is open under your rules, so there are no schedules to show. Remove it or change your rules to see schedules.'));
      if (w?.note) txt.append(el('small', 'warn', w.note));
      li.append(txt);
      if (w) {
        const swap = el('button', 'btn small', 'Swap');
        swap.setAttribute('aria-label', `Swap ${id} for another class`);
        swap.onclick = () => runChoose([...plan.skip, id]);
        li.append(swap);
      }
      ul.append(li);
    }
    box.append(ul);
    if (total < plan.goal - 1) box.append(el('p', 'hint', `That is ${plan.goal - total} credits short of your goal. Nothing else ClassFit tracks is open to you and fits your rules this term. You can fill the rest with general electives on the Build schedule screen.`));
    const see = el('button', 'btn primary', results.length ? `See ${results.length}${truncated ? '+' : ''} schedule${results.length === 1 ? '' : 's'}` : 'See schedules');
    see.onclick = () => setView('schedule');
    box.append(see);
  }
  const late = Object.entries(plan.blocked || {}).filter(([id]) => !state.picked.includes(id))
    .sort((a, b) => /^Needs/.test(a[1]) - /^Needs/.test(b[1])).slice(0, 12); // full classes first: those have a waitlist
  if (late.length) {
    const det = el('details', 'busy');
    det.append(el('summary', null, 'Required classes left out, and why'));
    const ul = el('ul', 'checks');
    for (const [id, reason] of late) ul.append(el('li', null, `${id}: ${reason.length > 170 ? `${reason.slice(0, 168).replace(/\s\S*$/, '')}\u2026` : reason}`));
    det.append(ul);
    box.append(det);
  }
  box.append(el('p', 'hint', 'This assumes you pass what you are taking now with the grades your program needs. Check the plan with your advisor before you register.'));
}
