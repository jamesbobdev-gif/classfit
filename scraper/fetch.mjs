// Copies one term of Cleveland State's public guest class search into site/data/<code>.json.
// Usage: node scraper/fetch.mjs            (the two newest terms CampusNet lists)
//        node scraper/fetch.mjs "118-Spr 2027" ["119-Sum 2027" ...]
// One request per subject, spaced out, so the copy is gentle on CampusNet.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseClasses, parseSubjects } from './parse.mjs';

const BASE = 'https://campusnet.csuohio.edu';
const AJAX = `${BASE}/AJAX/AJAXMasterServlet?AJAXClassName=AJAX.Ajax_ClassSearch`;
const LEVELS = ['UGRD', 'GRAD'];
const PAUSE_MS = 400;
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site', 'data');

const jar = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (class schedule copier)',
      Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
    },
    redirect: 'manual',
  });
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    jar.set(pair.slice(0, i).trim(), pair.slice(i + 1));
  }
  const body = await res.text();
  if (res.status !== 200) throw new Error(`${res.status} for ${url}`);
  return body;
}

async function withRetry(fn, label) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= 3) throw new Error(`${label}: ${err.message}`);
      await sleep(2000 * attempt);
      await openSession();
    }
  }
}

let listedTerms = [];
async function openSession() {
  jar.clear();
  await get(`${BASE}/guest/stage.htm`);
  const page = await get(`${BASE}/guest/search_guest.jsp`);
  listedTerms = [...page.matchAll(/name="term"[^>]*value="(\d+-[^"]+)"/gi)].map((m) => m[1]);
}

async function copyTerm(term) {
  const [code, name] = [term.slice(0, term.indexOf('-')), term.slice(term.indexOf('-') + 1)];
  const t = encodeURIComponent(term);
  const byId = new Map();
  const subjects = new Map();

  for (const level of LEVELS) {
    const list = parseSubjects(
      await withRetry(
        () => get(`${AJAX}&function=getSubjectsRegular&term=${t}&acad=${level}&college=&subject=&location=&sid=${Math.random()}`),
        `subjects ${level}`,
      ),
    );
    console.log(`${name} ${level}: ${list.length} subjects`);
    for (const s of list) {
      subjects.set(s.code, s.name);
      await sleep(PAUSE_MS);
      const xml = await withRetry(
        () =>
          get(
            `${AJAX}&function=getClasessResults&termVal=${t}&acadVal=${level}&location=ALL&subject=${encodeURIComponent(s.code)}` +
              `&locations=&mon=N&tue=N&wed=N&thu=N&fri=N&sat=N&sun=N&incl=N&sid=${Math.random()}`,
          ),
        `${s.code} ${level}`,
      );
      for (const c of parseClasses(xml)) {
        const known = byId.get(c.id);
        if (!known) {
          byId.set(c.id, { ...c, level });
          continue;
        }
        for (const sec of c.sections) {
          if (!known.sections.some((x) => x.nr === sec.nr)) known.sections.push(sec);
        }
      }
    }
  }

  const courses = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  const sections = courses.reduce((n, c) => n + c.sections.length, 0);
  if (courses.length < 20) throw new Error(`only ${courses.length} courses for ${name}; not saving`);

  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(
    path.join(OUT, `${code}.json`),
    JSON.stringify({ code, name, fetched: new Date().toISOString(), subjects: Object.fromEntries(subjects), courses }),
  );
  console.log(`${name}: saved ${courses.length} courses, ${sections} sections`);
  return { code, name, courses: courses.length, sections };
}

/** Which courses satisfy each Core Curriculum category, merged over every term CampusNet lists. */
async function copyCore() {
  const cats = new Map();
  const titles = {};
  for (const term of listedTerms) {
    const t = encodeURIComponent(term);
    const xml = await withRetry(
      () => get(`${AJAX}&function=getCoreCurriculumDetailOptions&term=${t}&acad=UGRD&sid=${Math.random()}`),
      `core list ${term}`,
    );
    const found = [...xml.matchAll(/<COCU>([^<]*)<\/COCU>\s*<COCUDescr>([^<]*)<\/COCUDescr>/g)];
    for (const [, code, descr] of found) {
      const name = descr.replace(/&amp;/g, '&').replace(/\s*-\s*(Core|SPAC|WAC)\s*$/, '').trim();
      if (!cats.has(code)) cats.set(code, { code, name, courses: new Set() });
      await sleep(PAUSE_MS);
      const res = await withRetry(
        () =>
          get(
            `${AJAX}&function=getClasessResults&termVal=${t}&acadVal=UGRD&location=COCU&subject=&locations=${encodeURIComponent(code)}` +
              `&mon=N&tue=N&wed=N&thu=N&fri=N&sat=N&sun=N&incl=N&sid=${Math.random()}`,
          ),
        `core ${code} ${term}`,
      );
      for (const c of parseClasses(res)) {
        cats.get(code).courses.add(c.id);
        titles[c.id] = c.title;
      }
    }
  }
  const categories = [...cats.values()].map((c) => ({ ...c, courses: [...c.courses].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })) }));
  if (categories.filter((c) => c.courses.length).length < 5) throw new Error('too few core categories');
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'core.json'), JSON.stringify({ fetched: new Date().toISOString(), categories, titles }));
  console.log(`Core Curriculum: ${categories.map((c) => `${c.code} ${c.courses.length}`).join(', ')}`);
}

await openSession();
if (process.argv[2] === '--core-only') {
  await copyCore();
  process.exit(0);
}
let terms = process.argv.slice(2);
if (!terms.length) {
  terms = [...listedTerms].sort((a, b) => parseInt(b, 10) - parseInt(a, 10)).slice(0, 2);
  if (!terms.length) throw new Error('CampusNet listed no terms');
}

const indexFile = path.join(OUT, 'terms.json');
let index = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : [];
let saved = 0;
for (const term of terms) {
  try {
    const done = await copyTerm(term);
    const entry = { code: done.code, name: done.name, fetched: new Date().toISOString() };
    index = index.filter((x) => x.code !== done.code).concat(entry);
    saved++;
  } catch (err) {
    console.error(`Skipped ${term}: ${err.message}`);
  }
}
// keep only terms that have a data file, with the term most students are planning for first
index = index.filter((x) => fs.existsSync(path.join(OUT, `${x.code}.json`)));
const size = (x) => fs.statSync(path.join(OUT, `${x.code}.json`)).size;
index.sort((a, b) => size(b) - size(a));
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(indexFile, JSON.stringify(index));
try {
  await copyCore();
} catch (err) {
  console.error(`Skipped Core Curriculum: ${err.message}`);
}
if (!saved) process.exit(1);
