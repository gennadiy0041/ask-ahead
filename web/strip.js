// The week as rows: one row is one day, left to right is morning to evening.
// The black bar is the trip, the stripes are the alert. Where they cross, there is something to ask.
import { h } from './dom.js';
import { MINUTE, toMs, wallClock, zonedToMs, addDays, dayKey, dayName, sayTime } from './core/time.js';

const LEVELS = ['advisory', 'watch', 'warning']; // the later one is drawn on top
const HOUR = 60;
const minutesOf = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const WORK = ['mon', 'tue', 'wed', 'thu', 'fri'];

/** Facts for the picture, without any page. Exported for tests. */
export function stripModel({ decision, events, now, timeZone, rows = 5 }) {
  const today = wallClock(toMs(now), timeZone).date;
  const trips = [...decision.allTrips, ...decision.clinicAnswers.filter((t) => t.off)];
  const dates = new Set(trips.map((t) => t.date));
  for (let d = today, i = 0; dates.size < rows && i < 14; i++, d = addDays(d, 1)) if (WORK.includes(dayKey(d)) && (d !== today || dates.has(d))) dates.add(d);
  const list = [...dates].sort().slice(0, rows);
  let from = 6 * HOUR; let to = 21 * HOUR;
  for (const t of trips) if (t.leave) { from = Math.min(from, minutesOf(t.leave) - 30); to = Math.max(to, minutesOf(t.home) + 30); }
  // An alert that lies only in the night would not be seen: then the whole day is drawn.
  for (const date of list) for (const e of events) {
    if (!LEVELS.includes(e.level)) continue;
    const zero = zonedToMs(date, '00:00', timeZone);
    const a = Math.max(0, (toMs(e.start) - zero) / MINUTE); const b = e.end === null ? 24 * HOUR : Math.min(24 * HOUR, (toMs(e.end) - zero) / MINUTE);
    if (b > a && (b <= from || a >= to)) { from = 0; to = 24 * HOUR; }
  }
  from = Math.max(0, Math.floor(from / HOUR) * HOUR); to = Math.min(24 * HOUR, Math.ceil(to / HOUR) * HOUR);
  const days = list.map((date) => {
    const zero = zonedToMs(date, '00:00', timeZone);
    const at = (ms) => (ms - zero) / MINUTE;
    const spans = [];
    for (const e of events) {
      if (!LEVELS.includes(e.level)) continue;
      const a = at(toMs(e.start)); const b = e.end === null ? Infinity : at(toMs(e.end));
      if (a >= 24 * HOUR || b <= 0) continue;
      const clock = (iso) => sayTime(wallClock(toMs(iso), timeZone).time);
      spans.push({
        level: e.level, name: e.name, from: Math.max(a, from), to: Math.min(b, to),
        starts: a >= 0 && a < 24 * HOUR ? clock(e.start) : null, ends: b <= 24 * HOUR ? clock(e.end) : null,
      });
    }
    const shown = spans.filter((s) => s.to > s.from).sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
    const here = trips.filter((t) => t.date === date).sort((a, b) => !!a.off - !!b.off); // a moved session can share a day with the usual one
    return { date, name: dayName(date), today: date === today, trip: here[0] ?? null, second: here[1] && !here[1].off ? here[1] : null, spans: shown };
  });
  return { from, to, days };
}

/** One sentence per day, for people who do not see the picture. */
export function daySentence(day) {
  const say = (t) => `trip from ${sayTime(t.leave)} to ${sayTime(t.home)}, session at ${sayTime(t.appointment)}`;
  const t = day.trip;
  const trip = !t ? 'no trip' : t.off ? 'the clinic said no session' : say(t) + (day.second ? `, and ${say(day.second)}` : '');
  const alerts = day.spans.map((s) => `${s.name}${s.starts ? ` from ${s.starts}` : ''}${s.ends ? ` until ${s.ends}` : ''}${!s.starts && !s.ends ? ' all day' : ''}`);
  return `${day.name}: ${trip}. ${alerts.length ? `${alerts.join('. ')}.` : 'No winter storm alert.'}`;
}

/** Makes the picture once. Call update() with a new model and the storm moves to its new place. */
export function makeStrip() {
  const el = h('div', { class: 'strip' });
  let rows = [];
  const pct = (m, x) => `${((x - m.from) / (m.to - m.from)) * 100}%`;

  function build(m) {
    const ticks = [];
    for (let t = Math.ceil(m.from / 360) * 360; t <= m.to; t += 360) if (t > m.from - 1 && t < m.to) ticks.push(t);
    const label = (t) => (t === 720 ? 'noon' : `${((t / 60 + 11) % 12) + 1} ${t < 720 ? 'am' : 'pm'}`);
    const scale = h('div', { class: 'scale', 'aria-hidden': 'true' }, h('span'), h('div', {}, ticks.map((t) => h('span', { style: { left: pct(m, t) } }, label(t)))));
    rows = m.days.map((d) => {
      const storms = [0, 1, 2].map(() => h('div', { class: 'storm gone' }, h('b')));
      const grid = ticks.map((t) => h('i', { class: 'tick', style: { left: pct(m, t) } }));
      const bars = [0, 1].map(() => h('div', { class: 'trip' }, h('i', { class: 'mark' })));
      const note = h('span', { class: 'row-note' });
      const track = h('div', { class: 'track' }, grid, storms, bars, note);
      const name = h('b'); const time = h('span');
      return { el: h('div', { class: 'row', role: 'img' }, h('div', { class: 'day' }, name, time), track), name, time, storms, bars, note, date: d.date };
    });
    el.replaceChildren(scale, ...rows.map((r) => r.el));
  }

  function update(m) {
    const key = `${m.from}-${m.to}-${m.days.map((d) => d.date)}`;
    if (el.dataset.key !== key) { build(m); el.dataset.key = key; }
    m.days.forEach((d, i) => {
      const r = rows[i];
      r.el.setAttribute('aria-label', daySentence(d));
      r.name.textContent = d.today ? 'Today' : d.name.slice(0, 3);
      r.time.textContent = d.trip && !d.trip.off ? [d.trip, d.second].filter(Boolean).map((t) => sayTime(t.appointment).replace(' ', '\u00a0')).join(', ') : '';
      r.storms.forEach((s, j) => {
        const x = d.spans[d.spans.length - 1 - j]; // slot 0 keeps the most serious alert, so it can move
        s.classList.toggle('gone', !x);
        s.style.zIndex = String(3 - j);
        if (!x) { s.style.width = '0%'; s.style.left = s.style.left || '100%'; s.firstChild.textContent = ''; return; }
        s.dataset.level = x.level;
        s.style.left = pct(m, x.from);
        s.style.width = `${((x.to - x.from) / (m.to - m.from)) * 100}%`;
        s.classList.toggle('at-end', (!x.starts && !!x.ends) || (x.to - x.from) / (m.to - m.from) < 0.36);
        s.firstChild.textContent = j === 0 ? (x.starts ? `from ${x.starts}` : x.ends ? `until ${x.ends}` : '') : '';
      });
      r.note.textContent = d.trip?.off ? 'No session' : '';
      [d.trip, d.second].forEach((t, j) => {
        const bar = r.bars[j];
        bar.hidden = !t || !!t.off;
        if (bar.hidden) return;
        bar.classList.toggle('settled', !!t.settled);
        const [a, b, c] = [t.leave, t.home, t.appointment].map(minutesOf);
        bar.style.left = pct(m, a);
        bar.style.width = `${((b - a) / (m.to - m.from)) * 100}%`;
        bar.firstChild.style.left = `${((c - a) / (b - a)) * 100}%`;
      });
    });
  }
  return { el, update };
}

/** What the signs mean. */
export function stripLegend(levels) {
  const words = { warning: 'Warning', watch: 'Watch', advisory: 'Advisory' };
  return h('p', { class: 'legend', 'aria-hidden': 'true' },
    h('span', {}, h('i', { class: 'key trip-key' }), 'Your trip, door to door'),
    levels.map((l) => h('span', {}, h('i', { class: 'key', 'data-level': l }), words[l])));
}
