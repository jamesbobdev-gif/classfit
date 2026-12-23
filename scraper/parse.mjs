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
