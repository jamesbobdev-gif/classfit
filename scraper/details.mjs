// Copies credits, prerequisites and permission rules from CampusNet's public class details into site/data/details.json.
// Every undergraduate section is read once, because permission can differ between sections of one course: "read" lists
// the sections already seen and "ask" the ones that need permission, both as term:class number.
// Usage: node scraper/details.mjs [most sections to fetch, default 200] [file for the raw text]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detailsText, parseDetails } from './parse.mjs';

const BASE = 'https://campusnet.csuohio.edu';
const AJAX = `${BASE}/AJAX/AJAXMasterServlet?AJAXClassName=AJAX.Ajax_ClassSearch`;
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site', 'data');
const FILE = path.join(OUT, 'details.json');
const LIMIT = Number(process.argv[2] || 200);
const RAW = process.argv[3];
const PAUSE_MS = 250;
const AT_ONCE = 3;
const KEYS = ['origin', 'acadDescr', 'classNbr', 'crse_id', 'print_time', 'print_start_end_dt', 'term', 'termDescr', 'acad', 'searchType', 'attr'];

const jar = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (class schedule copier)', Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
    redirect: 'manual',
    signal: AbortSignal.timeout(30000),
  });
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    jar.set(pair.slice(0, i).trim(), pair.slice(i + 1));
  }
  if (res.status !== 200) throw new Error(`status ${res.status}`);
  return res.text();
}
async function openSession() {
  jar.clear();
  await get(`${BASE}/guest/stage.htm`);
  await get(`${BASE}/guest/search_guest.jsp`);
}

const read = (f) => JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8'));
const saved = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { courses: {} };
const raw = RAW && fs.existsSync(RAW) ? JSON.parse(fs.readFileSync(RAW, 'utf8')) : {};
const save = () => {
  saved.fetched = new Date().toISOString();
  saved.courses = Object.fromEntries(Object.entries(saved.courses).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })));
  fs.writeFileSync(FILE, JSON.stringify(saved));
  if (RAW) fs.writeFileSync(RAW, JSON.stringify(raw));
};

const jobs = [];
for (const { code, name } of read('terms.json')) {
  const keep = new Set(read(`${code}.json`).courses.flatMap((c) => c.sections.map((x) => `${code}:${x.nr}`)));
  const todo = read(`${code}.json`).courses.filter((c) => Number.parseInt(c.num, 10) < 500).map((c) => {
    const d = saved.courses[c.id];
    // sections that are gone from the class list are dropped, so the file does not grow
    for (const k of ['read', 'ask']) if (d?.[k]) d[k] = d[k].filter((x) => !x.startsWith(`${code}:`) || keep.has(x));
    return { id: c.id, subj: c.subj, nrs: c.sections.map((x) => x.nr).filter((nr) => !d?.read?.includes(`${code}:${nr}`)) };
  }).filter((c) => c.nrs.length);
  for (const subj of new Set(todo.map((c) => c.subj))) jobs.push({ code, name, subj, courses: todo.filter((c) => c.subj === subj) });
}
// courses with nothing on file come first
jobs.sort((a, b) => b.courses.some((c) => !saved.courses[c.id]) - a.courses.some((c) => !saved.courses[c.id]));

await openSession();
let fetched = 0;
let failed = 0;
async function readSubject({ code, name, subj, courses }) {
  const list = await get(
    `${AJAX}&function=getClasessResults&termVal=${encodeURIComponent(`${code}-${name}`)}&acadVal=UGRD&location=ALL&subject=${encodeURIComponent(subj)}` +
      `&locations=&mon=N&tue=N&wed=N&thu=N&fri=N&sat=N&sun=N&incl=N&sid=${Math.random()}`,
  ).catch(() => '');
  const calls = new Map();
  for (const m of list.matchAll(/getDetails\(([^)]*)\)/g)) {
    const args = m[1].replace(/&#39;|&quot;/g, "'").split(',').map((a) => a.trim().replace(/^['"]|['"]$/g, ''));
    calls.set(args[2], args);
  }
  for (const c of courses) {
    for (const nr of c.nrs) {
      const args = calls.get(nr);
      if (!args) continue;
      if (fetched >= LIMIT) return;
      fetched++;
      await sleep(PAUSE_MS);
      try {
        const body = detailsText(await get(`${AJAX}&function=getClassDetails&${KEYS.map((k, i) => `${k}=${encodeURIComponent(args[i] ?? '')}`).join('&')}&sid=${Math.random()}`));
        const found = parseDetails(body, c.id);
        if (!found) throw new Error('no details');
        const { consent, ...d } = found;
        const old = saved.courses[c.id];
        const now = old || d; // the first section read describes the course
        const key = `${code}:${nr}`;
        now.read = [...(now.read || []), key];
        if (consent) now.ask = [...(now.ask || []), key];
        if (!old && RAW) raw[c.id] = body;
        saved.courses[c.id] = now;
      } catch (err) {
        failed++;
        if (failed > 25) { save(); throw new Error(`too many failures, last: ${err.message}`); }
        await sleep(1500);
        await openSession().catch(() => {});
      }
    }
  }
}
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  while (jobs.length && fetched < LIMIT) { await readSubject(jobs.shift()); save(); }
}));
save();
console.log(`details: fetched ${fetched}, failed ${failed}, ${Object.keys(saved.courses).length} courses on file`);
