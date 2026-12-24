// Checks how choose.js reads prerequisite sentences. Usage: node scraper/test-choose.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import { parseDetails } from './parse.mjs';

const ctx = vm.createContext({ byId: new Map([['XXX 300', { id: 'XXX 300', sections: [{ nr: '1' }, { nr: '2' }] }]]), data: { code: '118' }, state: { coreDone: [] }, coreCategories: () => [{ code: 'WRITING', courses: ['ENG 102'] }] });
vm.runInContext(fs.readFileSync(new URL('../site/choose.js', import.meta.url), 'utf8') + '\n;this.api = { preGroups, eligible, set: (d) => { details = d; } };', ctx);
const { preGroups, eligible, set } = ctx.api;
let bad = 0;
const same = (label, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) { bad++; console.log(`FAIL ${label}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`); }
};
const groups = [
  ['ECN 201 and ECN 202 or equivalent', [['ECN 201'], ['ECN 202']]],
  ['BIO 200 and 202', [['BIO 200'], ['BIO 202']]],
  ['ACT 388 or IST 305 with a grade of C or better', [['ACT 388', 'IST 305']]],
  ['ACT 222, junior standing', [['ACT 222']]],
  ['MTH 148, MTH 167, or MTH 181', [['MTH 148', 'MTH 167', 'MTH 181']]],
  ['CIS 260, CIS 265, and MTH 220', [['CIS 260'], ['CIS 265'], ['MTH 220']]],
  ['Completion of 15 credit hours and ENG 100/ENG 101 with a final grade of C or higher', [['ENG 100', 'ENG 101']]],
  ['ACT 332; must be a declared major in the College of Business', [['ACT 332']]],
  ['Junior standing', []],
  ['BBA Students: MTH 148, ENG 101, ENG 102, or equivalents with a grade of "C" or better and all lower division core - (GAD 250, BUS 201)', [['MTH 148'], ['ENG 101'], ['ENG 102'], ['GAD 250'], ['BUS 201']]],
  ['ART 211 and one other Foundations (200) level studio art course', [['ART 211']]],
  ['MTH 182 and PHY 222 or PHY 242 and CHM 262 or CHM 272', [['MTH 182'], ['PHY 222', 'PHY 242'], ['CHM 262', 'CHM 272']]],
  ['BIO 300 or 302, and 304', [['BIO 300', 'BIO 302'], ['BIO 304']]],
  ['CHM 331 AND CHM 336', [['CHM 331'], ['CHM 336']]],
];
for (const [text, want] of groups) same(text, preGroups(text), want);
const cases = [
  [{ pre: 'ECN 201 and ECN 202 or equivalent' }, ['ECN 201'], 30, 'no'],
  [{ pre: 'ECN 201 and ECN 202 or equivalent' }, ['ECN 201', 'ECN 202'], 30, 'yes'],
  [{ pre: 'ACT 222, junior standing' }, ['ACT 222'], 30, 'no'],
  [{ pre: 'ACT 222, junior standing' }, ['ACT 222'], 60, 'yes'],
  [{ pre: 'Completion of 15 credit hours and ENG 100/ENG 101 with a final grade of C or higher' }, ['ENG 101'], 3, 'no'],
  [{ pre: 'Completion of 15 credit hours and ENG 100/ENG 101 with a final grade of C or higher' }, ['ENG 101'], 15, 'yes'],
  [{ pre: 'ACT 332; must be a declared major in the College of Business' }, ['ACT 332'], 60, 'check'],
  [{ pre: 'ACT 221 or permission of instructor' }, ['ACT 221'], 60, 'yes'],
  [{ pre: 'ACT 221 or permission of instructor' }, [], 60, 'no'],
  [{ pre: 'MTH 116 or sufficient score on the math placement test' }, [], 0, 'check'],
  [{ ask: ['118:1', '118:2'] }, [], 0, 'no'], // every section needs permission
  [{ pre: 'Upper-level high-school biology, or BIO 106' }, [], 0, 'check'],
  [{ ask: ['118:1'] }, [], 0, 'yes'], // one section is open to everyone
  [{}, [], 0, 'yes'],
  [{ pre: 'Completion of the Core Curriculum Research & Professional Writing requirement, Junior standing' }, [], 60, 'no'],
  [{ pre: 'Completion of the Core Curriculum Research & Professional Writing requirement, Junior standing' }, ['ENG 102'], 60, 'yes'],
  [{ pre: 'Departmental approval' }, [], 100, 'no'],
  [{ pre: 'Junior or senior standing' }, [], 60, 'yes'],
];
// how the wording is pulled out of a class-details page
const page = (d, note = '') => `Session: Regular Consent: No Special Consent Required Component: Lecture Status: Open Credits: 3.0 Enrollment: 1/2 ${note} Course Description: ${d} Textbook Info`;
const pages = [
  [page('Pre-req: Completion of ENG 102, Junior standing. Topics include law.'), 'BLW 411', { cr: 3, pre: 'Completion of ENG 102, Junior standing' }],
  [page('Prerequisites: 1) ART 211. 2) Open only to degree-seeking students. A study.'), 'ART 221', { cr: 3, pre: 'ART 211; Open only to degree-seeking students' }],
  [page('Prerequisite: CHM 266 Corequisite: CHM 262. Lab.'), 'CHM 267', { cr: 3, pre: 'CHM 266', co: 'CHM 262' }],
  [page('An introduction.', 'CHM 261 and CHM 266 are corequisites and must be taken together.'), 'CHM 261', { cr: 3, co: 'CHM 266' }],
];
for (const [body, id, want] of pages) same(id, parseDetails(body, id), want);
for (const [d, have, credits, want] of cases) {
  set({ 'XXX 300': { cr: 3, ...d } });
  same(`${JSON.stringify(d)} with ${have} at ${credits}`, eligible('XXX 300', have, credits).ok, want);
}
console.log(bad ? `${bad} failed` : `all ${groups.length + cases.length + pages.length} passed`);
process.exit(bad ? 1 : 0);
