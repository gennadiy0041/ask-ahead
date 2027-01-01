// The page: three screens (plan, answer, ask) and the replay of two real storms.
// All decisions are made in core/. This file only shows them.
import { h, icon } from './dom.js';
import { makeStrip, stripLegend, stripModel } from './strip.js';
import { setupScreen } from './setup.js';
import { toMs, wallClock, zonedToMs, addDays, dayKey, dayName, sayTime, MINUTE } from './core/time.js';
import { decide, recordAnswer, keepAfterEdit, SETTINGS } from './core/rules.js';
import { answerText, buildScript, buildReminder, driverMessage, FOOTER } from './core/script.js';
import { checkPoints, replayDataState, FALLBACK_PAGE } from './core/live.js';
import { buildLedger, known } from './core/vtec.js';

const $ = (id) => document.getElementById(id);
const main = $('main');

// ---------- what is kept on this device ----------

const KEY = 'ask-ahead';
function load() { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } }
const saved = { plan: null, timeZone: null, answers: [], events: [], fetchedAt: null, ...load() };
function save() { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* private mode: it works until the page is closed */ } }

// ---------- replay ----------

export const REPLAYS = {
  minneapolis: {
    file: 'replay/minneapolis-2023-02.json', city: 'Minneapolis', when: 'February 2023',
    stops: [
      'A storm watch is out. It would start on Tuesday evening, after the trip home.',
      'Tuesday still looks clear.',
      'The storm moved up three hours. It now meets Tuesday’s trip home.',
      'If nobody asked on Monday. The desk is still closed.',
      'The desk is open, and there are four hours left before leaving.',
      'The warning has expired. Its last bulletin still speaks of “hazardous travel conditions”, so this page never says “safe”.',
    ],
  },
  buffalo: {
    file: 'replay/buffalo-2022-12.json', city: 'Buffalo', when: 'December 2022',
    stops: [
      'Tuesday afternoon. Nothing is out yet.',
      'Half an hour later, a watch is out for Friday.',
      'Now a blizzard warning. No hour on Friday is clear, so the page names none.',
      'Friday morning. The desk is still closed.',
      'The desk is open.',
    ],
  },
};
let replay = null; // { id, data, ledger, stop, answers }

async function startReplay(id, stop) {
  const data = await fetch(REPLAYS[id].file).then((r) => r.json());
  replay = { id, data, ledger: buildLedger(data.bulletins), stop: Math.min(Math.max(stop, 0), data.stops.length - 1), answers: [] };
}

// ---------- one picture of the situation ----------

let failed = null; // why the last live check failed
let busy = false;
let run = 0; // number of the live check that counts
let notice = ''; // one line about what the last change did

function situation() {
  if (replay) {
    const now = toMs(replay.data.stops[replay.stop]);
    const { timeZone, plan } = replay.data;
    const events = known(replay.ledger, replay.data.zones, now);
    const answers = replay.answers.filter((a) => toMs(a.savedAt) <= now);
    return { now, timeZone, plan, events, answers, decision: decide({ now, timeZone, plan, events, dataState: replayDataState(replay.data, now), answers }) };
  }
  const now = Date.now();
  const { timeZone, plan, events, answers } = saved;
  const dataState = failed ? { status: 'FAILED', reason: failed, fetchedAt: saved.fetchedAt } : saved.fetchedAt ? { status: 'OK', fetchedAt: saved.fetchedAt } : undefined;
  return { now, timeZone, plan, events, answers, decision: decide({ now, timeZone, plan, events, dataState, answers }) };
}

async function check() {
  if (replay || !saved.plan || busy) return;
  const mine = ++run;
  busy = true; render();
  const { events, dataState } = await checkPoints({ home: saved.plan.home, clinic: saved.plan.clinic, fetchFn: (...a) => fetch(...a) });
  if (mine !== run) return; // the plan changed while waiting: this result is for the old place
  failed = dataState.status === 'OK' ? null : dataState.reason;
  if (!failed) { saved.events = events; saved.fetchedAt = dataState.fetchedAt; save(); }
  busy = false; render();
}

function keepAnswers(list) {
  const store = replay ?? saved;
  // "No answer yet" never removes what the clinic said before.
  const replaced = (old) => list.some((a) => a.date === old.date && (a.type !== 'NO_ANSWER' || old.type === 'NO_ANSWER'));
  store.answers = [...store.answers.filter((a) => !replaced(a)), ...list.filter((a) => a.type !== 'REMOVE')];
  if (!replay) save();
}

// ---------- routes ----------

const nice = (text) => text.replace(/'/g, '’').replace(/(\d) (am|pm|more)\b/g, '$1\u00a0$2');
const go = (hash) => { location.hash = hash; };
const route = () => location.hash.replace(/^#\/?/, '') || 'answer';
let shownRoute = null;

function render() {
  const s = situation();
  const r = !s.plan ? (route() === 'plan' ? 'plan' : 'welcome') : ['ask', 'plan', 'answer'].includes(route()) ? route() : 'answer';
  const moved = r !== shownRoute;
  if (r === 'plan' && !moved) return; // never redraw a form while somebody is filling it in
  shownRoute = r;
  document.body.dataset.route = r;
  drawNav(r, s);
  ({ welcome, answer, ask, plan: planScreen })[r](s, moved);
  drawReplay(s);
  if (moved) { scrollTo(0, 0); if (document.activeElement !== document.body) main.focus({ preventScroll: true }); }
}

function drawNav(r, s) {
  const links = [];
  if (s.plan && r !== 'answer') links.push(h('a', { href: '#/' }, 'Back'));
  if (s.plan && !replay && r !== 'plan') links.push(h('a', { href: '#/plan' }, 'My plan'));
  if (replay) links.push(h('a', { href: location.pathname }, 'Leave the replay'));
  $('nav').replaceChildren(...links);
}

// ---------- welcome ----------

let hero = null;
function welcome(_, moved) {
  if (!moved) return;
  const strip = makeStrip();
  const time = h('b'); const line = h('span');
  const again = h('button', { class: 'plain', type: 'button', onclick: () => play() }, 'Play it again');
  let play = () => {};
  main.replaceChildren(
    h('div', { class: 'welcome' },
      h('div', { class: 'pitch' },
        h('h1', {}, 'A storm is coming on a radiation day. Who do you ask, and when?'),
        h('p', {}, 'Ask Ahead compares official US storm alerts with your next radiation appointments. If a storm overlaps a trip, it gives you the words to ask your clinic while someone can still answer.'),
        h('div', { class: 'stack' },
          h('a', { class: 'button main', href: '?replay=minneapolis&stop=1#/' }, 'See it in a real storm'),
          h('a', { class: 'button', href: '#/plan' }, 'Set up my trips'))),
      h('div', { class: 'hero' }, h('p', { class: 'hero-caption' }, h('span', { class: 'small' }, 'Minneapolis, February 20, 2023'), time, line), h('div', { 'aria-hidden': 'true' }, strip.el, stripLegend(['watch', 'warning'])), again),
      h('p', { class: 'small fine' }, 'For adults who have radiation once a day, and for the people who travel with them. Free, no account. Live alerts cover the United States only.')));
  clearTimeout(hero);
  fetch(REPLAYS.minneapolis.file).then((x) => x.json()).then((data) => {
    const ledger = buildLedger(data.bulletins);
    const at = (i) => {
      const now = toMs(data.stops[i]); const events = known(ledger, data.zones, now);
      const decision = decide({ now, timeZone: data.timeZone, plan: data.plan, events, dataState: replayDataState(data, now) });
      // Monday's trip is under way: leave it out, so that both pictures have the same days.
      strip.update(stripModel({ decision: { ...decision, allTrips: decision.allTrips.filter((t) => !t.today) }, events, now, timeZone: data.timeZone, rows: 4 }));
      time.textContent = sayTime(wallClock(now, data.timeZone).time);
      line.textContent = i === 1 ? 'The storm starts on Tuesday at 6 pm, after the trip home.' : 'It moved up three hours. Now it meets the trip home.';
      line.parentElement.dataset.look = i === 1 ? 'watch' : 'warning';
    };
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    play = () => { clearTimeout(hero); at(1); hero = setTimeout(() => at(2), still ? 4000 : 3200); };
    play();
  }).catch(() => {});
}

// ---------- the answer ----------

const LOOK = {
  ASK_NOW: ['warning', 'Warning'], MORNING: ['warning', 'Warning, today'], ASK_TODAY: ['watch', 'Watch'],
  ADVISORY: ['advisory', 'Advisory'], NOTHING: ['none', 'No alert'], CLINIC_SAID: ['clinic', 'Clinic’s answer'], UNKNOWN: ['unknown', 'Not checked'],
};
const BUTTONS = { ASK: 'Show me what to say', CHECK_AGAIN: 'Check again', TRY_AGAIN: 'Try again', FIX_PLAN: 'Change my plan', SHOW_PLAN: 'Change what the clinic said' };

let screen = null; // the answer screen is kept, so that the storm can move instead of jumping
function answer(s, moved) {
  const d = s.decision;
  if (moved || !screen) {
    const strip = makeStrip();
    screen = { strip, panel: h('section', { class: 'panel' }), legend: h('div'), strips: h('section', { class: 'trips', 'aria-label': 'Your next trips and the alerts' }), rest: h('div') };
    screen.strips.append(strip.el, screen.legend);
    main.replaceChildren(screen.panel, screen.strips, screen.rest);
  }
  const first = busy && d.state === 'UNKNOWN' && d.reason !== 'PLAN'; // the first answer is still on its way
  const text = first ? { headline: 'Checking the alerts for your trips…', detail: 'This takes a few seconds.' } : answerText(d);
  const [look, word] = first ? ['none', 'Checking'] : d.state === 'NOTHING' && d.nearby ? ['nearby', 'Alert nearby'] : LOOK[d.state];
  screen.panel.dataset.look = look;
  const act = {
    ASK: () => go('#/ask'), SHOW_PLAN: () => go('#/ask'), FIX_PLAN: () => go('#/plan'), CHECK_AGAIN: check, TRY_AGAIN: check,
  }[text.button];
  const idle = replay && ['CHECK_AGAIN', 'TRY_AGAIN', 'FIX_PLAN'].includes(text.button);
  screen.panel.replaceChildren(...[
    h('p', { class: 'state' }, icon(look), word, h('span', { class: 'checked' }, busy ? 'Checking…' : d.data.checkedAt ? `${d.state === 'UNKNOWN' ? 'Last check' : 'Checked'} ${nice(when(d.data.checkedAt, s))}` : '')),
    h('h1', { 'aria-live': 'polite' }, d.state === 'CLINIC_SAID' ? 'Your clinic’s plan' : nice(text.headline)),
    d.state === 'CLINIC_SAID' ? saidList(d) : null,
    h('p', { class: 'detail' }, nice(text.detail)),
    idle || first ? null : h('button', { class: text.button === 'SHOW_PLAN' ? 'button' : 'button main', type: 'button', onclick: act, disabled: busy }, BUTTONS[text.button]),
    d.state === 'CLINIC_SAID' ? driver(d) : null,
    d.state === 'UNKNOWN' && d.reason !== 'PLAN' && !first ? h('div', { class: 'stack' },
      h('a', { class: 'button', href: FALLBACK_PAGE }, 'Open weather.gov'),
      h('a', { class: 'button', href: '#/ask' }, 'Show me what to say anyway')) : null,
  ].filter(Boolean));
  const canDraw = d.state !== 'UNKNOWN' && d.allTrips.length + d.clinicAnswers.length > 0;
  screen.strips.hidden = !canDraw;
  if (canDraw) {
    const m = stripModel({ decision: d, events: s.events, now: s.now, timeZone: s.timeZone });
    screen.strip.update(m);
    screen.strips.classList.toggle('stale', busy);
    const levels = ['warning', 'watch', 'advisory'].filter((l) => m.days.some((x) => x.spans.some((p) => p.level === l)));
    screen.legend.replaceChildren(stripLegend(levels));
  }
  screen.rest.replaceChildren(...[notice ? h('p', { class: 'card small', role: 'status' }, notice) : null, keptPlan(d), lastKnown(s), quote(d.quote), others(d), reminder(s)].filter(Boolean));
}

const saidList = (d) => h('ul', { class: 'said' }, [...d.clinicAnswers].sort((a, b) => (a.sessionDate < b.sessionDate ? -1 : 1)).map((t) => saidLine(t)));
function saidLine(t) {
  const inside = { warning: 'during the warning', watch: 'during the watch' }[t.level];
  const other = !t.off && t.date !== t.sessionDate; // moved to another day
  const day = t.today ? 'Today' : t.day;
  return h('li', {}, h('b', {}, `${other ? dayName(t.sessionDate) : day}: `), t.off ? 'no session' : nice(`${other ? `moved to ${t.today ? 'today' : t.day}, ` : ''}${sayTime(t.appointment)}`), !t.off && inside ? h('span', {}, `, ${inside}`) : null);
}

/** '2:10 pm', or 'Monday 2:10 pm' when it was not today. */
function when(iso, s) {
  const a = wallClock(toMs(iso), s.timeZone); const b = wallClock(s.now, s.timeZone);
  return `${a.date === b.date ? '' : `${dayName(a.date)} `}${sayTime(a.time)}`;
}

/** When the check fails, what the clinic said is still true, and still needed. */
function keptPlan(d) {
  if (d.state !== 'UNKNOWN' || !d.clinicAnswers.length) return null;
  return h('section', { class: 'card kept' }, h('h2', {}, 'Your clinic’s plan'), saidList(d), h('p', { class: 'small' }, 'Saved on this phone. Follow what your clinic told you.'));
}

/** For the person who drives. Opens the phone's own share sheet, or copies the text. */
function driver(d) {
  const text = driverMessage(d);
  if (!text) return null;
  const note = h('p', { class: 'small', role: 'status' });
  return h('div', {}, h('button', { class: 'button', type: 'button', onclick: async () => {
    try {
      if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); note.textContent = 'Copied. Paste it into a message.'; }
    } catch (e) { if (e.name !== 'AbortError') note.textContent = text; }
  } }, 'Tell my driver'), note);
}

function lastKnown(s) {
  const k = s.decision.lastKnown;
  if (!k) return null;
  const old = answerText({ ...s.decision, ...k, reason: null });
  return h('section', { class: 'card old' }, h('h2', {}, `Last alert seen, ${nice(when(k.checkedAt, s))}`), h('p', {}, nice(old.headline)), h('p', { class: 'small' }, 'This may have changed since then.'));
}

function quote(q) {
  if (!q) return null;
  const local = q.issuedLocal;
  return h('section', { class: 'card bulletin' },
    h('h2', {}, 'The official alert'),
    h('blockquote', {}, q.headline ? h('p', { class: 'head' }, q.headline) : null, q.what ? h('p', {}, q.what) : null, q.impacts ? h('p', {}, q.impacts) : null),
    h('p', { class: 'small' }, `National Weather Service, issued ${local.day} at ${sayTime(local.time)}.`));
}

function others(d) {
  if (!d.otherAlerts.length) return null;
  return h('section', { class: 'card' }, h('h2', {}, 'Also in force during a trip'), h('p', {}, `${d.otherAlerts.join(', ')}. Ask Ahead only judges winter storms. Read this one at weather.gov.`));
}

function reminder(s) {
  if (s.decision.problems.length) return null;
  const text = buildReminder({ plan: s.plan, timeZone: s.timeZone, now: s.now, url: replay ? '' : location.href.split(/[?#]/)[0] });
  if (!text) return null;
  const time = wallClock(zonedToMs('2027-01-04', s.plan.desk.close, s.timeZone) - SETTINGS.reminderBeforeCloseMinutes * MINUTE, s.timeZone).time;
  return h('section', { class: 'card' },
    h('h2', {}, 'This page cannot wake your phone'),
    h('p', {}, nice(`Your calendar can. Add a reminder at ${sayTime(time)} for every clinic day, and for Sunday if you have a session on Monday.`)),
    h('button', { class: 'button', type: 'button', onclick: () => download('ask-ahead-reminder.ics', text) }, 'Add it to my calendar'));
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar' }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---------- the words, and the clinic's answer ----------

function ask(s, moved) {
  if (!moved) return; // keep what has been chosen
  const d = s.decision;
  const words = buildScript(d);
  const { desk } = d;
  // Days with something to ask, and days with an answer, so that a mistake can be corrected.
  const known = new Map([...(d.trips.length || d.clinicAnswers.length ? [] : d.allTrips), ...d.clinicAnswers, ...d.trips].map((t) => [t.sessionDate, t]));
  const sessions = [...known.values()].filter((t) => !t.treated).sort((a, b) => (a.sessionDate < b.sessionDate ? -1 : 1));
  const today = d.allTrips.find((t) => t.today && t.phase === 'ahead');
  const parts = [];
  if (words) {
    const message = h('p', { class: 'small', role: 'status' });
    const deskLine = desk.open ? `The desk is open until ${sayTime(desk.closesAt)}.`
      : desk.opensNext ? `The desk is closed. It opens ${desk.opensNext.today ? 'today' : desk.opensNext.day} at ${sayTime(desk.opensNext.time)}.` : 'The desk is closed.';
    const inPerson = today && desk.open && d.state !== 'MORNING' ? ` You are there today at ${sayTime(today.appointment)}, so you can also ask in person.` : '';
    parts.push(
      h('h1', {}, 'Say this'),
      h('div', { class: 'script' }, words.lines.map((l) => h('p', {}, nice(l)))),
      h('p', { class: 'detail' }, deskLine + inPerson),
      h('div', { class: 'stack' },
        callButton(desk.phone, desk.open ? 'Call' : 'Call the desk', desk.open || !desk.afterHoursPhone),
        !desk.open && desk.afterHoursPhone ? callButton(desk.afterHoursPhone, 'After hours: call', true) : null,
        h('button', {
          class: 'button', type: 'button', onclick: async () => {
            try { await navigator.clipboard.writeText(words.message); message.textContent = 'Copied. Paste it into the patient portal or a message.'; } catch { message.textContent = `Copying is blocked here. The message: ${words.message}`; }
          },
        }, 'Copy it as a message'), message, driver(d)),
      h('p', { class: 'small' }, 'Your clinic may say no, or may already have a plan. Follow their plan.'), keptPlan(d));
  } else parts.push(h('h1', {}, 'Your clinic’s plan'));
  if (sessions.length && d.reason !== 'PLAN') parts.push(answerForm(s, sessions));
  main.replaceChildren(h('div', { class: 'ask' }, ...parts));
}

function callButton(phone, label, first) {
  if (!phone) return null;
  const cls = `button${first ? ' main' : ''}`;
  if (!replay) return h('a', { class: cls, href: `tel:${phone.replace(/[^\d+]/g, '')}` }, `${label} ${phone}`);
  const note = h('span', { role: 'status' });
  return [h('button', { class: cls, type: 'button', onclick: () => { note.textContent = 'This is a made-up number in a replay. With your own plan, this button calls your clinic.'; } }, `${label} ${phone}`), h('p', { class: 'small' }, note)];
}

/** Once there is an answer, it can be taken back. While an alert asks again, nobody may have picked up. */
function choices(t, moved) {
  const last = t.answer && !t.changedSinceAnswer ? ['REMOVE', 'Remove this answer'] : ['NO_ANSWER', 'No answer yet'];
  return [['KEEP', moved ? nice(`Keep ${sayTime(t.appointment)}`) : 'Keep my time'], ['MOVED', 'New time'], ['OFF', 'No session'], last];
}

function answerForm(s, sessions) {
  const rows = sessions.map((t) => { const was = savedChoice(s, t); return { t, was, ...was }; });
  // Only what was chosen or changed now is saved: a day left alone is not confirmed again.
  const changed = (r) => ['type', 'time', 'date'].some((k) => r[k] !== r.was[k]);
  const button = h('button', { class: 'button main', type: 'submit' }, 'Save what they said');
  const problem = h('p', { class: 'problem', role: 'alert' });
  const form = h('form', { class: 'answers', novalidate: true },
    h('h2', {}, 'What did the clinic say?'),
    h('p', {}, 'Already heard from them? Enter it here. Ask Ahead will follow their plan and check the new time.'),
    rows.map((row, i) => dayChoice(row, i, s)), problem, button);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const bad = rows.find((r) => r.type === 'MOVED' && !r.time);
    const chosen = rows.filter((r) => r.type);
    problem.textContent = bad ? `Enter the new time for ${dayName(bad.t.sessionDate)}.` : chosen.length ? '' : 'Choose an answer for at least one day.';
    if (problem.textContent) return;
    notice = '';
    keepAnswers(chosen.filter(changed).map((r) => (r.type === 'REMOVE' ? { type: 'REMOVE', date: r.t.sessionDate } : recordAnswer({
      date: r.t.sessionDate, type: r.type, trip: r.type === 'MOVED' ? movedTrip(s, r) : null, plan: s.plan, events: s.events, now: s.now, timeZone: s.timeZone, answers: s.answers,
    }))));
    go('#/');
  });
  return form;
}

function savedChoice(s, t) {
  const a = t.answer;
  if (!a) return { type: null, time: '', date: t.date };
  return { type: t.changedSinceAnswer ? null : a.type === 'CALLED' ? 'KEEP' : a.type, time: a.trip?.appointment ?? '', date: a.trip?.date ?? t.date };
}

const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const clock = (n) => { const m = Math.min(Math.max(n, 0), 1439); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

/** A new session time keeps the usual travel times before and after it. */
function movedTrip(s, { t, time, date }) {
  const usual = s.plan.trips[dayKey(t.sessionDate)];
  const shift = minutes(time) - minutes(usual.appointment);
  return { date, leave: clock(minutes(usual.leave) + shift), appointment: time, home: clock(minutes(usual.home) + shift) };
}

function dayChoice(row, i, s) {
  const { t } = row;
  const more = h('div', { class: 'moved' });
  const result = h('p', { class: 'small', role: 'status' });
  const tell = () => {
    if (row.type !== 'MOVED' || !row.time) { result.textContent = ''; return; }
    const m = movedTrip(s, row);
    result.textContent = `You would leave at ${sayTime(m.leave)} and be home at ${sayTime(m.home)}.`;
  };
  const days = [];
  for (let d = wallClock(s.now, s.timeZone).date, n = 0; n < 8; d = addDays(d, 1), n++) days.push(d);
  if (!days.includes(row.date)) days.push(row.date);
  const drawMore = () => {
    more.hidden = row.type !== 'MOVED';
    if (more.hidden || more.childElementCount) return tell();
    more.append(
      h('label', {}, 'Day', h('select', { onchange: (e) => { row.date = e.target.value; tell(); } }, days.map((d) => h('option', { value: d, selected: d === row.date }, dayName(d) + (d === days[0] ? ', today' : ` ${Number(d.slice(8))}`))))),
      h('label', {}, 'Appointment time', h('input', { type: 'time', value: row.time, oninput: (e) => { row.time = e.target.value; tell(); } })), result);
    return tell();
  };
  drawMore();
  const date = t.sessionDate;
  const name = date === wallClock(s.now, s.timeZone).date ? 'Today' : dayName(date);
  const usual = s.plan.trips[dayKey(date)].appointment;
  const moved = !t.off && (t.date !== date || t.appointment !== usual);
  const to = moved ? `, moved to ${t.date === date ? '' : `${dayName(t.date)}, `}${sayTime(t.appointment)}` : '';
  return h('fieldset', {}, h('legend', {}, nice(`${name}, ${sayTime(usual)}${to}`)),
    h('div', { class: 'choices' }, choices(t, moved).map(([type, label]) => h('label', { class: 'choice' },
      h('input', { type: 'radio', name: `day-${i}`, value: type, checked: row.type === type, onchange: () => { row.type = type; drawMore(); } }), h('span', {}, label)))), more);
}

// ---------- the plan ----------

function planScreen() {
  main.replaceChildren(setupScreen({
    plan: saved.plan, timeZone: saved.timeZone,
    onSave: ({ plan, timeZone }) => {
      const moved = JSON.stringify([saved.plan?.home, saved.plan?.clinic]) !== JSON.stringify([plan.home, plan.clinic]);
      if (moved) { saved.events = []; saved.fetchedAt = null; failed = null; }
      const { kept, gone } = keepAfterEdit({ answers: saved.answers, before: saved.plan, after: plan, today: wallClock(Date.now(), timeZone).date });
      const days = [...new Set(gone.map((a) => dayName(a.date)))];
      notice = days.length ? `Your plan has changed, so what the clinic said about ${days.length > 1 ? `${days.slice(0, -1).join(', ')} and ${days.at(-1)}` : days[0]} was removed.` : '';
      saved.answers = kept; saved.plan = plan; saved.timeZone = timeZone; save();
      run++; busy = false; // a check that is still under way is for the old plan
      go('#/'); check();
    },
    onErase: () => { localStorage.removeItem(KEY); location.href = location.pathname; },
  }));
}

// ---------- the replay panel ----------

function drawReplay(s) {
  const el = $('replay');
  el.hidden = !replay;
  document.body.classList.toggle('with-replay', !!replay);
  if (!replay) return;
  const info = REPLAYS[replay.id]; const { stops } = replay.data;
  const say = (iso) => { const w = wallClock(toMs(iso), replay.data.timeZone); return nice(`${dayName(w.date).slice(0, 3)}, ${info.when.slice(0, 3)} ${Number(w.date.slice(8))}, ${sayTime(w.time)}`); };
  const jump = (i) => {
    const inList = document.activeElement?.closest?.('#replay li'); const inSteps = document.activeElement?.closest?.('.steps');
    replay.stop = i;
    history.replaceState(null, '', `?replay=${replay.id}&stop=${i}#/`);
    shownRoute = route() === 'answer' ? shownRoute : null;
    render();
    if (inList) el.querySelectorAll('li button')[i].focus();
    if (inSteps) (el.querySelector(`.steps [data-step="${i > s0 ? 1 : 0}"]:enabled`) ?? el.querySelector('.steps button:enabled')).focus();
  };
  const s0 = replay.stop;
  const step = (i, label, text) => h('button', { class: 'step', type: 'button', disabled: i < 0 || i >= stops.length, 'aria-label': label, onclick: () => jump(i) }, text);
  const bulletin = lastBulletin(s.now);
  el.replaceChildren(
    h('div', { class: 'now' },
      step(replay.stop - 1, 'Earlier', '←'),
      h('div', {}, h('b', {}, say(stops[replay.stop])), h('p', { 'aria-live': 'polite' }, info.stops[replay.stop])),
      step(replay.stop + 1, 'Later', '→')),
    h('div', { class: 'more' },
      h('h2', {}, `A real storm: ${info.city}, ${info.when}`),
      h('p', {}, 'The alerts are real. The patient and the clinic are made up. The page knows only what had been published by this minute.'),
      h('div', { class: 'steps' }, [[replay.stop - 1, '← Earlier', 0], [replay.stop + 1, 'Later →', 1]].map(([i, text, n]) => h('button', { type: 'button', class: 'button', 'data-step': n, disabled: i < 0 || i >= stops.length, onclick: () => jump(i) }, text))),
      h('ol', {}, stops.map((iso, i) => h('li', {}, h('button', { type: 'button', 'aria-current': i === replay.stop ? 'step' : null, onclick: () => jump(i) }, h('b', {}, say(iso)), h('span', {}, info.stops[i]))))),
      bulletin ? h('details', { class: 'raw' }, h('summary', {}, `Newest bulletin at this minute: ${say(bulletin.issued)}`), h('pre', { tabindex: '0' }, bulletin.text)) : null,
      replay.data.id.startsWith('minneapolis') ? h('p', { class: 'small' }, 'February 20, 2023 was Presidents’ Day. This made-up clinic is open that day.') : null,
      h('p', {}, Object.entries(REPLAYS).filter(([id]) => id !== replay.id).map(([id, x]) => h('a', { href: `?replay=${id}#/` }, `See another storm: ${x.city}, ${x.when}`)))));
}

function lastBulletin(now) {
  const time = (b) => Date.UTC(b.id.slice(0, 4), b.id.slice(4, 6) - 1, b.id.slice(6, 8), b.id.slice(8, 10), b.id.slice(10, 12));
  const past = replay.data.bulletins.filter((b) => time(b) <= now).sort((a, b) => time(a) - time(b)).at(-1);
  return past && { issued: new Date(time(past)).toISOString(), text: past.text.trim() };
}

// ---------- start ----------

$('footer').textContent = FOOTER;
const query = new URLSearchParams(location.search);
if (REPLAYS[query.get('replay')]) await startReplay(query.get('replay'), Number(query.get('stop')) || 0);
addEventListener('hashchange', render);
// Back and Forward also bring back the minute of the replay.
addEventListener('popstate', () => {
  const stop = Number(new URLSearchParams(location.search).get('stop'));
  if (replay && stop !== replay.stop && replay.data.stops[stop]) { replay.stop = stop; shownRoute = null; render(); }
});
addEventListener('keydown', (e) => {
  if (!replay || e.altKey || e.ctrlKey || e.metaKey || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
  const b = { ArrowLeft: 0, ArrowRight: 1 }[e.key];
  if (b !== undefined) $('replay').querySelectorAll('.step')[b].click();
});
render();
check();
document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
setInterval(() => { if (document.hidden || replay) return; if (!saved.fetchedAt || failed || Date.now() - toMs(saved.fetchedAt) > 10 * MINUTE) check(); else render(); }, MINUTE);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
document.documentElement.dataset.ready = 'yes';
