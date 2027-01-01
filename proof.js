// The numbers page. Nothing is typed in by hand: it reads results.json, made by `npm run sim`.
import { h } from './dom.js';
import { stripLegend } from './strip.js';
import { buildLedger, known, changes } from './core/vtec.js';
import { toMs, wallClock, zonedToMs, addDays, dayName, sayTime } from './core/time.js';
import { FOOTER } from './core/script.js';

const $ = (id) => document.getElementById(id);
const get = (path) => fetch(path).then((r) => r.json());
const [r, storm] = await Promise.all([get('results.json'), get('replay/minneapolis-2023-02.json')]);
const t = r.total;
const num = (n) => n.toLocaleString('en-US');

const numbers = {
  all: t.all.sessions, inWarning: t.inWarning.sessions, caught: t.caughtAtDeskCheck.sessions, missed: t.missed.sessions, flagged: t.flagged.sessions,
  atSix: t.knownAtSix.sessions, afterGap: t.missedAfterGap.sessions, dayBefore: t.missedButOutTheDayBefore.sessions, withDayBefore: t.caughtAtDeskCheck.sessions + t.missedButOutTheDayBefore.sessions, bulletins: r.bulletins,
  moreFlags: t.ifAdvisoryAlsoAsked.extraFlags.sessions, moreCaught: t.ifAdvisoryAlsoAsked.extraCaught.sessions,
};
for (const el of document.querySelectorAll('[data-n]')) el.textContent = num(numbers[el.dataset.n]);

/** One square is one trip. The list below says the same in words. */
function waffle(el, groups) {
  const label = groups.map((g) => `${g.n.sessions}: ${g.text}`).join('. ');
  el.append(
    h('div', { class: 'waffle', role: 'img', 'aria-label': label }, groups.flatMap((g) => Array.from({ length: g.n.sessions }, () => h('i', { 'data-k': g.k, title: g.text })))),
    h('ul', { class: 'groups' }, groups.map((g) => h('li', {}, h('span', { class: 'waffle', 'aria-hidden': 'true' }, h('i', { 'data-k': g.k })), h('b', {}, String(g.n.sessions)), h('span', {}, g.text, h('small', {}, ` on ${g.n.cityDays} days`))))));
}
waffle($('caught'), [
  { k: 'yes', n: t.caughtAtDeskCheck, text: 'yes: a warning or a watch was out, so it said “ask”' },
  { k: 'advisory', n: t.missedOnlyAdvisory, text: 'missed: only an advisory was out' },
  { k: 'no', n: t.missedNothingOut, text: 'missed: nothing was out yet' },
]);
waffle($('flags'), [
  { k: 'yes', n: t.flaggedEndedAsWarning, text: 'a warning' },
  { k: 'advisory', n: t.flaggedEndedAsAdvisory, text: 'a less serious alert (advisory)' },
  { k: 'calm', n: t.unneeded, text: 'nothing. The question was not needed' },
]);

const cell = (x, label) => h('td', { 'data-label': label }, num(x.sessions), h('small', {}, `${x.cityDays} ${x.cityDays === 1 ? 'day' : 'days'}`));
const head = (words) => h('thead', {}, h('tr', {}, words.map((w) => h('th', { scope: 'col' }, w))));
$('cities').append(head(['City', 'Trips in a warning', 'Known at 4 pm the clinic day before', 'Missed', 'Not needed']),
  h('tbody', {}, [...r.cities, { ...t, name: 'All four' }].map((c) => h('tr', {}, h('th', { scope: 'row' }, c.name), cell(c.inWarning, 'Trips in a warning'), cell(c.caughtAtDeskCheck, 'Known in time'), cell(c.missed, 'Missed'), cell(c.unneeded, 'Not needed')))));

const city = Object.fromEntries(r.cities.map((c) => [c.id, c.name]));
const date = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
$('missed').append(head(['Day', 'City', 'Sessions missed', 'What was out at 4 pm']),
  h('tbody', {}, r.missedDays.map((d) => h('tr', {}, h('th', { scope: 'row' }, date(d.date)), h('td', {}, city[d.city]), h('td', {}, d.sessions.map((s) => sayTime(s.at)).join(', ')),
    h('td', {}, [...new Set(d.sessions.map((s) => s.outAtDeskCheck))].map((x) => (x === 'none' ? 'nothing was out' : 'only an advisory')).join(', '))))));

// The two clocks: left to right is the storm, top to bottom is what people were told.
{
  const { timeZone: tz } = storm; const zone = storm.zones.home;
  const ledger = buildLedger(storm.bulletins);
  const from = zonedToMs('2023-02-20', '00:00', tz); const to = zonedToMs('2023-02-25', '00:00', tz);
  const pct = (ms) => `${((Math.min(Math.max(ms, from), to) - from) / (to - from)) * 100}%`;
  const days = Array.from({ length: 5 }, (_, i) => addDays('2023-02-20', i));
  const cols = days.map((d) => { const a = zonedToMs(d, '13:00', tz); const b = zonedToMs(d, '15:30', tz); return [pct(a), `${((b - a) / (to - from)) * 100}%`]; });
  const say = (iso) => { const w = wallClock(toMs(iso), tz); return `${dayName(w.date).slice(0, 3)} ${sayTime(w.time)}`; };
  const rows = changes(ledger, zone).map((iso) => {
    const e = known(ledger, zone, iso).find((x) => ['watch', 'warning'].includes(x.level));
    const words = e ? `${e.name} from ${say(e.start)} to ${say(e.end)}` : 'The warning expires at noon';
    return h('div', { class: `clock-row${iso === '2023-02-20T20:09:00Z' ? ' turn' : ''}`, role: 'img', 'aria-label': `Told ${say(iso)}: ${words}`, title: words },
      h('span', {}, h('b', {}, say(iso))),
      h('div', { class: 'track' }, e ? h('div', { class: 'storm', 'data-level': e.level, style: { left: pct(toMs(e.start)), width: `calc(${pct(toMs(e.end))} - ${pct(toMs(e.start))})` } }) : null,
        cols.map(([left, width]) => h('i', { class: 'col', style: { left, width } }))));
  });
  $('clocks').append(h('div', { class: 'clock-rows' },
    h('div', { class: 'clock-row', 'aria-hidden': 'true' }, h('span', {}, 'Told on'), h('div', { class: 'track' }, days.map((d) => h('span', { class: 'dayname', style: { left: pct(zonedToMs(d, '12:00', tz)) } }, dayName(d).slice(0, 3))))), rows),
  stripLegend(['watch', 'warning']));
}

$('others').append(...[
  ['https://github.com/TheerawitDev/snow-day', 'Snow Day', 'shares out catch-up sessions after a clinic was closed by a storm.'],
  ['https://github.com/hihoviv/warmpath', 'WarmPath', 'plans rides and backup rides to treatment.'],
  ['https://geiselmed.dartmouth.edu/roas/wp-content/uploads/sites/126/2026/10/PROACT-RT_ASCO_QCS_Poster_Lichter.pptx.pdf', 'PROACT-RT', 'at Dartmouth links weather forecasts to hospital records, so that the clinic can act early.'],
].map(([url, name, text]) => h('li', {}, h('a', { href: url }, name), ` ${text}`)));
$('footer').textContent = FOOTER;
document.documentElement.dataset.ready = 'yes';
