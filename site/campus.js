'use strict';
// Cleveland State campus facts, copied from CSU's public pages. Loaded before app.js.

// https://www.csuohio.edu/phone/building-addresses
const BUILDINGS = {
  AA: ['Advanced Manufacturing Annex', '1751 East 23rd Street'],
  AC: ['Administration Center', '2300 Euclid Avenue'],
  BH: ['Berkman Hall', '1899 East 22nd Street'],
  BU: ['Ahuja College of Business', '1860 East 18th Street'],
  CH: ['College of Health', '2112 Euclid Avenue'],
  CM: ['Ceramics and Manufacturing', '1768 East 25th Street'],
  FH: ['Fenn Hall', '1960 East 24th Street'],
  FM: ['Film & Media Arts', '1375 Euclid Avenue'],
  HS: ['Health Sciences', '2501 Euclid Avenue'],
  JH: ['Julka Hall', '2485 Euclid Avenue'],
  LB: ['Law Building', '1801 Euclid Avenue'],
  LL: ['Law Library', '1801 Euclid Avenue'],
  MM: ['Mather Mansion', '2605 Euclid Avenue'],
  MU: ['Music and Communication', '2001 Euclid Avenue'],
  PE: ['Physical Education Building', '2451 Euclid Avenue'],
  PH: ['Parker Hannifin Hall', '2258 Euclid Avenue'],
  RC: ['Recreation Center', '2420 Chester Avenue'],
  RT: ['Rhodes Tower', '1860 East 22nd Street'],
  SC: ['Student Center', '2121 Euclid Avenue'],
  SI: ['Science Building', '2399 Euclid Avenue'],
  SR: ['Science and Research Center', '2351 Euclid Avenue'],
  TA: ['Theater Arts', '1901 East 13th Street'],
  UN: ['Union Building', '1836 Euclid Avenue'],
  UR: ['Glickman-Miller Hall', '1717 Euclid Avenue'],
  WH: ['Washkewicz Hall', '2300 Chester Avenue'],
  WO: ['Wolstein Center', '2000 Prospect Avenue'],
};

// https://www.csuohio.edu/registrar/spring-semester-2027 and .../summer-semester-2027
const KEY_DATES = {
  118: [
    ['2027-01-11', 'First weekday of classes'],
    ['2027-01-17', 'Last day to add'],
    ['2027-01-22', 'Last day to drop, full refund'],
    ['2027-03-08', 'Spring recess begins'],
    ['2027-03-26', 'Last day to withdraw'],
    ['2027-04-30', 'Last day of classes'],
    ['2027-05-01', 'Exam week begins'],
    ['2027-05-08', 'Commencement'],
  ],
  119: [
    ['2027-05-17', 'First weekday of classes'],
    ['2027-05-19', 'Last day to add, first 6-week'],
    ['2027-05-20', 'Last day to add, 8-week'],
    ['2027-05-21', 'Last day to add, 12-week'],
    ['2027-06-28', 'Second 6-week classes begin'],
    ['2027-06-30', 'Last day to add, second 6-week'],
  ],
};

function buildingOf(room) {
  const [code, ...rest] = (room || '').split(' ');
  const b = BUILDINGS[code];
  return b ? { name: b[0], address: b[1], number: rest.join(' ') } : null;
}

/** The next few official dates for the chosen term, with a countdown. */
function renderDates(code) {
  const host = document.getElementById('dates');
  host.replaceChildren();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (const [iso, label] of KEY_DATES[code] || []) {
    const day = new Date(`${iso}T00:00`);
    const left = Math.round((day - today) / 86400000);
    if (left < 0) continue;
    const li = document.createElement('li');
    const cal = document.createElement('span');
    cal.className = 'cal';
    const mon = document.createElement('i');
    mon.textContent = day.toLocaleDateString('en-US', { month: 'short' });
    const num = document.createElement('b');
    num.textContent = day.getDate();
    cal.append(mon, num);
    const txt = document.createElement('span');
    txt.textContent = label;
    const count = document.createElement('small');
    count.textContent = left === 0 ? 'Today' : left === 1 ? 'Tomorrow' : `in ${left} days`;
    txt.append(count);
    li.append(cal, txt);
    host.append(li);
    if (host.children.length === 4) break;
  }
  host.hidden = !host.children.length;
}
