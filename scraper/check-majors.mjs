// Checks every file in site/data/majors: shapes, counts, course codes. Errors stop publishing; warnings are printed.
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../site/data/', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, dir), 'utf8'));
const known = new Set(Object.keys(read('core.json').titles));
for (const t of read('terms.json')) for (const c of read(`${t.code}.json`).courses) known.add(c.id);

const coreCodes = new Set(read('core.json').categories.map((c) => c.code));
const errors = [];
const warnings = [];
const index = read('majors/index.json');
const listed = index.filter((m) => m.file).map((m) => m.file);
for (const f of readdirSync(new URL('majors/', dir))) {
  if (f !== 'index.json' && !listed.includes(f)) errors.push(`${f}: not in index.json`);
}
if (new Set(index.map((m) => m.name)).size !== index.length) errors.push('index.json: a name appears twice');

for (const { name, file } of index.filter((m) => m.file)) {
  const m = read(`majors/${file}`);
  const bad = (msg) => errors.push(`${name}: ${msg}`);
  if (m.name !== name) bad(`file is named "${m.name}"`);
  if (!m.year || !/\d{4}$/.test(m.checked || '')) bad('needs a year and a checked date');
  for (const [code, n] of Object.entries(m.core || {})) if (!coreCodes.has(code) || !(n >= 0 && n < 7)) bad(`core count ${code}: ${n}`);
  for (const [code, ids] of Object.entries(m.coreAlso || {})) {
    if (!coreCodes.has(code)) bad(`unknown core category ${code}`);
    for (const id of ids) if (!known.has(id)) warnings.push(`${name}: ${id} is not in the current class lists`);
  }
  const titles = m.groups.map((g) => g.title);
  if (new Set(titles).size !== titles.length) bad('two groups share a title');
  const required = new Set();
  for (const g of m.groups) {
    const items = g.courses || [];
    const ids = items.flat();
    if (!items.length && !g.match) bad(`"${g.title}" has no courses`);
    if (g.match && !(g.need >= 1)) bad(`"${g.title}" needs a count`);
    if (!g.match && g.need != null && (g.need < 1 || g.need > items.length)) bad(`"${g.title}" asks for ${g.need} of ${items.length}`);
    if (new Set(ids).size !== ids.length) bad(`"${g.title}" lists a course twice`);
    for (const id of ids) {
      if (!/^[A-Z]{2,4} \d{3}[A-Z]{0,2}$/.test(id)) bad(`"${id}" is not a course code`);
      else if (!known.has(id)) warnings.push(`${name}: ${id} is not in the current class lists`);
    }
    for (const p of g.match || []) if (!/^[A-Z]{2,4} \d{3}-\d{3}$/.test(p)) bad(`"${p}" is not a course range`);
    if (!g.match && (g.need == null || g.need === items.length)) {
      for (const item of items) {
        if (Array.isArray(item)) continue;
        if (required.has(item)) bad(`${item} is required twice`);
        required.add(item);
      }
    }
  }
}
for (const w of warnings) console.log(`warning: ${w}`);
for (const e of errors) console.log(`error: ${e}`);
console.log(`${listed.length} majors checked, ${errors.length} errors, ${warnings.length} warnings`);
process.exit(errors.length ? 1 : 0);
