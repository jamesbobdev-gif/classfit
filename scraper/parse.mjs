// Turns one CampusNet class-search response (XML wrapping an HTML table) into course objects.

const DAY = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

function text(html) {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function minutes(t) {
  const m = /^(\d{1,2}):(\d{2})\s*([AP])M$/i.exec(t.trim());
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3].toUpperCase() === 'P') h += 12;
  return h * 60 + Number(m[2]);
}

function meeting(daysText, timeText, room) {
  const days = daysText
    .split(',')
    .map((d) => DAY[d.trim()])
    .filter((d) => d !== undefined);
  const parts = timeText.split('-');
  const start = parts.length === 2 ? minutes(parts[0]) : null;
  const end = parts.length === 2 ? minutes(parts[1]) : null;
  return { days, start, end, room };
}

export function parseClasses(xml) {
  const cdata = /<!\[CDATA\[([\s\S]*?)\]\]>/.exec(xml);
  if (!cdata) return [];
  const rows = cdata[1].split(/<tr\b/i).slice(1);
  const courses = [];
  let course = null;
  let cols = null;
  let last = null;

  for (const row of rows) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => text(m[1]));
    if (!cols) {
      // header row names the columns; guests and students get slightly different sets
      if (cells.includes('ClassNr')) cols = cells;
      continue;
    }
    if (/class="bigfont"/.test(row.slice(0, 200))) {
      const m = /^([A-Z&]+)\s+(\S+)\s+(.*)$/.exec(cells[0] || '');
      if (!m) { course = null; continue; }
      course = { id: `${m[1]} ${m[2]}`, subj: m[1], num: m[2], title: m[3], sections: [] };
      courses.push(course);
      last = null;
      continue;
    }
    if (!course || !/valign="baseline"/i.test(row.slice(0, 200))) continue;
    const get = (name) => {
      const i = cols.indexOf(name);
      return i >= 0 ? cells[i] || '' : '';
    };
    const nr = get('ClassNr');
    const meet = meeting(get('Days'), get('Time'), get('Room'));
    if (!nr) {
      // a row without a class number is a further meeting time of the section above it
      if (last && (meet.days.length || meet.room)) last.meets.push(meet);
      continue;
    }
    const same = course.sections.find((s) => s.nr === nr);
    if (same) {
      // the same class number listed twice is a second meeting pattern
      const dup = same.meets.some((x) => JSON.stringify(x) === JSON.stringify(meet));
      if (!dup) same.meets.push(meet);
      last = same;
      continue;
    }
    const seats = /^(\d+)\s*\/\s*(\d+)$/.exec(get('Enrl/Tot'));
    last = {
      nr,
      sect: get('Sect.'),
      sess: get('Sess.'),
      dates: get('Begin Date - End Date'),
      comp: get('Comp.'),
      open: get('Stat.') === 'O',
      enrl: seats ? Number(seats[1]) : null,
      cap: seats ? Number(seats[2]) : null,
      instr: get('Instructor'),
      meets: [meet],
    };
    course.sections.push(last);
  }
  return courses;
}

export function parseSubjects(xml) {
  const codes = [...xml.matchAll(/<Subject>([^<]*)<\/Subject>\s*<Descr>([^<]*)<\/Descr>/g)];
  return codes.map((m) => ({ code: m[1], name: text(m[2]) }));
}

/** The readable text of one class-details response. */
export function detailsText(xml) {
  return text((/<!\[CDATA\[([\s\S]*?)\]\]>/.exec(xml) || [])[1] || '').replace(/&nbsp;?/g, ' ');
}

/** Credits, permission, prerequisite and corequisite wording from that text. "id" is the course it describes. */
export function parseDetails(body, id) {
  const credits = /Credits:\s*([\d.]+)(?:\s*-\s*([\d.]+))?/.exec(body);
  if (!credits) return null;
  const out = { cr: Number(credits[1]) };
  if (credits[2]) out.max = Number(credits[2]);
  const consent = /Consent:\s*(.*?)\s*Component:/.exec(body)?.[1] || '';
  if (consent && !/^No Special/i.test(consent)) out.consent = consent.replace(/&nbsp;?/g, '').trim();
  // "1) ART 211. 2) Degree-seeking" becomes "ART 211; Degree-seeking"
  const descr = (/Course Description:\s*(.*?)\s*(?:Textbook Info|$)/.exec(body)?.[1] || '').replace(/[.;,]?\s*\b\d\)\s*/g, (m, at) => (at ? '; ' : '')).replace(/:\s*;/g, ':');
  // the wording runs to the end of its sentence; full stops inside "GPA of 2.5" do not end it
  const PRE = /\bPre-?\s?req(?:uisite)?s?(?:\(s\))?(?:\s*(?:or|and|\/)\s*co-?req(?:uisite)?s?(?:\(s\))?)?\s*:?\s*(.+?)(?:\.(?=\s|$)|$)/i;
  const CO = /(?:^|[^a-z-])(?<!or |and |\/)Co-?req(?:uisite)?s?(?:\(s\))?\s*:?\s*(.+?)(?:\.(?=\s|$)|$)/i;
  const pre = PRE.exec(descr)?.[1].replace(/[;,.]?\s*(?<!or |\/)\bCo-?req(?:uisite)?s?\b.*$/i, '').trim();
  let co = CO.exec(descr)?.[1].trim();
  // a department note above the description: "CHM 261 and CHM 266 are corequisites and must be taken together"
  const pair = /([A-Z]{3} \d{3}) and ([A-Z]{3} \d{3}) are co-?requisites and must be taken together/i.exec(body);
  if (!co && pair && pair.slice(1).includes(id)) co = pair[1] === id ? pair[2] : pair[1];
  if (pre && !/^(?:to|for) /i.test(pre) && /^[;\s]*[A-Za-z0-9(]/.test(pre)) out.pre = pre.replace(/^[;\s]+/, '');
  if (co && /\d{3}/.test(co)) out.co = co.replace(/^,\s*/, '');
  // "Prerequisite or corequisite" may be taken in the same term
  if (out.pre && /\bPre-?\s?req(?:uisite)?s?(?:\(s\))?\s*(?:or|\/)\s*co-?req/i.test(descr)) out.together = true;
  return out;
}
