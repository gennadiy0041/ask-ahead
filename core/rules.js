// The decision rules. Pure functions: same input, same answer. No AI, no network, no page.
import {
  MINUTE, DAY_KEYS, toMs, toIso, wallClock, zonedToMs, addDays, dayKey, dayName,
} from './time.js';

/** Design choices of this project, not official rules. */
export const SETTINGS = {
  maxDataAgeMinutes: 60, // older data are treated as "could not check"
  workingDaysAhead: 5, // one request covers today and the next 5 working days
  reminderBeforeCloseMinutes: 60, // the daily check, one hour before the desk closes
  checkBeforeLeavingMinutes: 60, // the morning check, one hour before leaving home
};

export const STATES = ['ASK_NOW', 'ASK_TODAY', 'ADVISORY', 'NOTHING', 'MORNING', 'CLINIC_SAID', 'UNKNOWN'];

const RANK = { none: 0, advisory: 1, watch: 2, warning: 3 };
const SEVERITY = ['Blizzard Warning', 'Ice Storm Warning']; // shown first when several warnings overlap
const WORKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];

// ---------- plan ----------

const isTime = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t ?? '');
const isDate = (d) => /^\d{4}-\d\d-\d\d$/.test(d ?? '') && !Number.isNaN(Date.parse(d)) && addDays(d, 0) === d; // 30 February is not a date
const hasTimes = (t) => [t?.leave, t?.appointment, t?.home].every(isTime);
const inOrder = (t) => t.leave <= t.appointment && t.appointment < t.home;

/** Returns a list of plain sentences about what is wrong in the plan. Empty = fine. */
export function planProblems(plan, timeZone) {
  const bad = [];
  try { wallClock(0, timeZone); if (!timeZone) throw 0; } catch { bad.push('The time zone is not known.'); }
  if (!plan) return [...bad, 'There is no plan yet.'];
  const days = plan.treatmentDays ?? [];
  if (!days.length) bad.push('No treatment days are chosen.');
  for (const d of days) {
    const t = plan.trips?.[d];
    if (!DAY_KEYS.includes(d)) bad.push(`"${d}" is not a day.`);
    else if (!hasTimes(t)) bad.push(`The trip times for ${d} are missing.`);
    else if (!inOrder(t)) bad.push(`The trip times for ${d} are not in order.`);
  }
  if (plan.lastTreatment != null && !isDate(plan.lastTreatment)) bad.push('The last treatment date is not a date.');
  if (!isTime(plan.desk?.open) || !isTime(plan.desk?.close) || plan.desk.open >= plan.desk.close) bad.push('The desk hours are missing or not in order.');
  else if (!deskDays(plan).some((d) => DAY_KEYS.includes(d))) bad.push('No desk days are chosen.');
  return bad;
}

const deskDays = (plan) => plan.desk.days ?? WORKDAYS;
const isDeskDay = (plan, date) => deskDays(plan).includes(dayKey(date)) && !(plan.closedDays ?? []).includes(date);

function makeTrip(date, t, timeZone, extra = {}) {
  return {
    date, day: dayName(date), leave: t.leave, appointment: t.appointment, home: t.home,
    leaveAt: toIso(zonedToMs(date, t.leave, timeZone)),
    appointmentAt: toIso(zonedToMs(date, t.appointment, timeZone)),
    homeAt: toIso(zonedToMs(date, t.home, timeZone)),
    ...extra,
  };
}

const ANSWERS = ['MOVED', 'KEEP', 'CALLED', 'OFF', 'NO_ANSWER'];

/** A saved answer that cannot be read is left out: then the session counts as not answered, and the page asks again. */
const readable = (a) => ANSWERS.includes(a?.type) && isDate(a.date) && !Number.isNaN(toMs(a.savedAt))
  && (a.trip ? hasTimes(a.trip) && inOrder(a.trip) && (a.trip.date == null || isDate(a.trip.date)) : a.type !== 'MOVED');

/**
 * Last saved answer for each original session date. "No answer" does not replace a real answer.
 * "Keep it" after an earlier move means the moved time, not the time in the plan.
 */
function answersByDate(answers) {
  const real = new Map(); const tried = new Map();
  for (const a of (answers ?? []).filter(readable).sort((x, y) => toMs(x.savedAt) - toMs(y.savedAt))) {
    if (a.type === 'NO_ANSWER') { tried.set(a.date, a); continue; }
    const moved = ['KEEP', 'CALLED'].includes(a.type) && !a.trip ? real.get(a.date)?.trip : null;
    real.set(a.date, moved ? { ...a, trip: moved, seen: null } : a);
  }
  return { real, tried };
}

/** Trips not finished yet: today and the next working days, with the clinic's changes applied. */
export function upcomingTrips({ plan, now, timeZone, answers = [] }) {
  const ms = toMs(now);
  const today = wallClock(ms, timeZone).date;
  const { real, tried } = answersByDate(answers);
  const window = [today];
  for (let d = today, n = 0, i = 0; n < SETTINGS.workingDaysAhead && i < 60; i++) {
    d = addDays(d, 1);
    window.push(d);
    if (WORKDAYS.includes(dayKey(d)) && !(plan.closedDays ?? []).includes(d)) n++;
  }
  const trips = [];
  for (const date of window) {
    if (!plan.treatmentDays.includes(dayKey(date))) continue;
    if ((plan.closedDays ?? []).includes(date)) continue;
    if (plan.lastTreatment && date > plan.lastTreatment) continue;
    if (real.get(date)) continue; // handled below
    trips.push(makeTrip(date, plan.trips[dayKey(date)], timeZone, { sessionDate: date, answer: null, tried: tried.get(date) ?? null }));
  }
  for (const [date, a] of real) {
    if (a.type === 'OFF') continue; // the clinic cancelled this session
    const times = a.trip ?? plan.trips[dayKey(date)];
    const on = a.trip?.date ?? date;
    if (!times || on < today) continue; // a session moved further away is still shown
    const later = tried.get(date); // asked again after this answer, and nobody picked up
    trips.push(makeTrip(on, times, timeZone, { sessionDate: date, answer: a, tried: later && toMs(later.savedAt) > toMs(a.savedAt) ? later : null }));
  }
  return trips
    .filter((t) => toMs(t.homeAt) > ms)
    // treated: today's session has started or is over, so only the trip home is left.
    .map((t) => ({ ...t, phase: toMs(t.leaveAt) > ms ? 'ahead' : 'underway', treated: toMs(t.appointmentAt) <= ms }))
    .sort((a, b) => toMs(a.leaveAt) - toMs(b.leaveAt));
}

// ---------- trip against alerts ----------

const endMs = (e) => (e.end === null ? Infinity : toMs(e.end));
const overlaps = (e, from, to) => toMs(e.start) < to && endMs(e) > from;

/**
 * How a trip meets the alerts. Level is the most serious one on either point.
 * leg: 'whole' | 'there' | 'home' | 'part'. minutes and spans: overlap with that level only.
 */
export function exposure(trip, events, from = -Infinity) {
  const a = Math.max(toMs(trip.leaveAt), from);
  const b = toMs(trip.homeAt);
  const hits = a < b ? events.filter((e) => RANK[e.level] && overlaps(e, a, b)) : [];
  if (!hits.length) return { level: 'none', minutes: 0, leg: null, events: [], spans: [] };
  const top = hits.reduce((m, e) => (RANK[e.level] > RANK[m] ? e.level : m), 'none');
  const same = hits.filter((e) => e.level === top).sort(moreSerious);
  const spans = merge(same).map(([s, e]) => [Math.max(s, a), Math.min(e, b)]).filter(([s, e]) => e > s);
  const minutes = Math.round(spans.reduce((n, [s, e]) => n + e - s, 0) / MINUTE);
  const first = spans[0][0]; const last = spans.at(-1)[1]; const mid = toMs(trip.appointmentAt);
  const leg = spans.length === 1 && first === a && last === b ? 'whole'
    : first >= mid ? 'home' : last <= mid ? 'there' : 'part';
  return { level: top, minutes, leg, events: same, spans };
}

function moreSerious(a, b) {
  const rank = (e) => { const i = SEVERITY.indexOf(e.name); return i < 0 ? SEVERITY.length : i; };
  return rank(a) - rank(b) || toMs(a.start) - toMs(b.start) || toMs(b.issued) - toMs(a.issued);
}

/** Joins overlapping or touching alert times into [start, end] spans. */
function merge(events) {
  const out = [];
  for (const [s, e] of events.map((x) => [toMs(x.start), endMs(x)]).sort((x, y) => x[0] - y[0])) {
    const prev = out.at(-1);
    if (prev && s <= prev[1]) prev[1] = Math.max(prev[1], e);
    else out.push([s, e]);
  }
  return out;
}

/**
 * Rule 7. The patient's limit, only when a Warning starts or ends inside clinic hours
 * on the day of the trip. It states a limit and never names a free time.
 * The limit must leave room for a trip of the same length with a session in clinic hours.
 * If it does not ("home before 8:15 am"), no clinic could help, and the open question is used.
 */
export function limitFor(trip, events, plan, timeZone, now = -Infinity) {
  if (plan.onceDaily === false) return null; // special timing: open question only
  const open = zonedToMs(trip.date, plan.desk.open, timeZone);
  const close = zonedToMs(trip.date, plan.desk.close, timeZone);
  const [leaveAt, appointmentAt, homeAt] = [trip.leaveAt, trip.appointmentAt, trip.homeAt].map(toMs);
  if (appointmentAt <= now) return null; // treated already
  const there = appointmentAt - leaveAt; const back = homeAt - appointmentAt;
  const left = leaveAt <= now;
  const all = merge(events.filter((e) => e.level === 'warning'));
  const spans = all.filter(([s, e]) => s < homeAt && e > leaveAt);
  if (!spans.length) return null;
  const start = spans[0][0]; const end = spans.at(-1)[1];
  const clearFrom = Math.max(now, ...all.filter(([, e]) => e <= start).map(([, e]) => e)); // after an earlier warning
  const clearTo = Math.min(Infinity, ...all.filter(([s]) => s >= end).map(([s]) => s)); // before a later one
  const earliest = Math.max(open, left ? now : clearFrom + there);
  const homeBefore = start <= close && earliest + back <= start ? wallClock(start, timeZone).time : null;
  const leaveAfter = !left && end >= open && end + there < close && end + there + back <= clearTo ? wallClock(end, timeZone).time : null;
  return homeBefore || leaveAfter ? { homeBefore, leaveAfter } : null;
}

// ---------- desk ----------

/** Is somebody at the desk now, until when, and when does it open next? */
export function deskState(plan, now, timeZone) {
  const ms = toMs(now);
  const { date, time } = wallClock(ms, timeZone);
  const { open, close } = plan.desk;
  const isOpen = isDeskDay(plan, date) && time >= open && time < close;
  let next = null;
  for (let i = 0; i < 60 && !next; i++) {
    const d = addDays(date, i);
    if (isDeskDay(plan, d) && zonedToMs(d, open, timeZone) > ms) next = d;
  }
  return {
    open: isOpen,
    closesAt: isOpen ? close : null,
    minutesLeft: isOpen ? Math.floor((zonedToMs(date, close, timeZone) - ms) / MINUTE) : null,
    opensNext: next && { date: next, day: dayName(next), time: open, at: toIso(zonedToMs(next, open, timeZone)), today: next === date },
    phone: plan.deskPhone || null,
    afterHoursPhone: plan.afterHoursPhone || null,
  };
}

/** The next useful moment to look again: before the desk closes, or before leaving home. */
export function nextCheck(plan, trips, now, timeZone) {
  const ms = toMs(now);
  const options = [];
  const today = wallClock(ms, timeZone).date;
  for (let i = 0; i < 60; i++) {
    const d = addDays(today, i);
    // Also on a Sunday or a holiday, when there is a trip on the next day: alerts do not wait for Monday.
    const eve = !isDeskDay(plan, d) && trips.some((t) => t.date === addDays(d, 1));
    const at = eve || isDeskDay(plan, d) ? zonedToMs(d, plan.desk.close, timeZone) - SETTINGS.reminderBeforeCloseMinutes * MINUTE : 0;
    if (at > ms) { options.push([at, eve ? 'DAY_BEFORE' : 'BEFORE_DESK_CLOSES']); break; }
  }
  for (const t of trips) {
    const at = toMs(t.leaveAt) - SETTINGS.checkBeforeLeavingMinutes * MINUTE;
    if (at > ms) { options.push([at, 'BEFORE_YOU_LEAVE']); break; }
  }
  if (!options.length) return null;
  const [at, reason] = options.sort((a, b) => a[0] - b[0])[0];
  const w = wallClock(at, timeZone);
  return { at: toIso(at), date: w.date, day: dayName(w.date), time: w.time, today: w.date === today, reason };
}

// ---------- data age ----------

/** Rule 10. Only a successful fetch not older than the limit counts as checked. */
export function checkData(dataState, now) {
  const fetched = toMs(dataState?.fetchedAt ?? NaN);
  const age = (toMs(now) - fetched) / MINUTE;
  const base = { checkedAt: Number.isNaN(fetched) ? null : toIso(fetched), ageMinutes: Number.isNaN(age) ? null : Math.floor(age) };
  const fail = (reason) => ({ ok: false, reason, ...base });
  if (!dataState) return fail('NEVER_CHECKED');
  if (dataState.status !== 'OK') return fail(dataState.reason ?? 'FETCH_FAILED');
  if (Number.isNaN(fetched)) return fail('NEVER_CHECKED');
  if (age > SETTINGS.maxDataAgeMinutes) return fail('TOO_OLD');
  if (age < -5) return fail('CLOCK_WRONG'); // data from the future: the phone clock is off
  return { ok: true, reason: null, ...base };
}

// ---------- the clinic's answer ----------

/**
 * Builds the record to save when the patient enters what the clinic said.
 * type: 'MOVED' (give trip {leave, appointment, home, date?}), 'KEEP', 'CALLED' (clinic already
 * called, times unchanged), 'OFF' (no session that day), 'NO_ANSWER'.
 * date: the trip's `sessionDate`. answers: the list saved so far, so that "keep it" keeps an earlier move.
 * Throws if the new times are missing or not in order: check the form before saving.
 */
export function recordAnswer({ date, type, trip = null, plan, events, now, timeZone, answers = [] }) {
  const earlier = ['KEEP', 'CALLED'].includes(type) ? answersByDate(answers).real.get(date)?.trip : null;
  const answer = { date, type, trip: trip ?? earlier ?? null, savedAt: toIso(toMs(now)), seen: null };
  if (!readable(answer)) throw new Error('The new trip times are missing or not in order.');
  if (type === 'NO_ANSWER' || type === 'OFF') return answer;
  const t = makeTrip(answer.trip?.date ?? date, answer.trip ?? plan.trips[dayKey(date)], timeZone);
  return { ...answer, seen: summary(exposure(t, events)) };
}

/**
 * After a change of the plan: which answers still hold, and which coming ones are gone.
 * A new time or "no session" holds by itself. "Keep my time" holds only while that time is the same.
 * Another clinic has said nothing yet.
 */
export function keepAfterEdit({ answers, before, after, today }) {
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const holds = (a) => same(before?.clinic, after.clinic) && after.treatmentDays.includes(dayKey(a.date))
    && (a.type === 'OFF' || !!a.trip || (same(before.trips[dayKey(a.date)], after.trips[dayKey(a.date)]) && !(after.closedDays ?? []).includes(a.date)));
  return { kept: answers.filter(holds), gone: answers.filter((a) => !holds(a) && a.type !== 'NO_ANSWER' && (a.trip?.date ?? a.date) >= today) };
}

const summary = (x) => ({
  level: x.level, minutes: x.minutes, names: [...new Set(x.events.map((e) => e.name))], spans: x.spans.map((s) => s.map(toIso)),
});

/** Rule 9. Has the alert become worse for the trip the clinic agreed to? */
function worseThanSeen(trip, events) {
  const x = exposure(trip, events);
  if (RANK[x.level] < RANK.watch) return false;
  const { seen, savedAt } = trip.answer;
  if (!seen) return x.events.some((e) => toMs(e.firstIssued) > toMs(savedAt));
  if (RANK[x.level] !== RANK[seen.level]) return RANK[x.level] > RANK[seen.level];
  if (x.events.some((e) => !(seen.names ?? []).includes(e.name))) return true;
  // Any part of the trip that was clear when the clinic answered, also if the total did not grow.
  return x.spans.some(([s, e]) => !(seen.spans ?? []).some(([a, b]) => toMs(a) <= s && toMs(b) >= e));
}

// ---------- the decision ----------

/**
 * @param {object} input
 *   now        ms, Date or ISO string
 *   timeZone   IANA zone of the clinic
 *   plan       see `plan` in web/replay/*.json for an example
 *   events     from vtec.known() or live.eventsFromAlerts(). A missing list counts as a failed check.
 *   dataState  { status:'OK'|'FAILED', fetchedAt, reason? }
 *   answers    list of recordAnswer() results
 */
export function decide({ now, timeZone, plan, events: given, dataState, answers = [] }) {
  const ms = toMs(now);
  const events = given ?? [];
  const checked = checkData(dataState, ms);
  const data = checked.ok && !given ? { ...checked, ok: false, reason: 'FETCH_FAILED' } : checked;
  const problems = planProblems(plan, timeZone);
  const base = {
    state: 'UNKNOWN', reason: null, asOf: Number.isNaN(ms) ? null : toIso(ms), timeZone, data, problems,
    trips: [], request: null, limit: null, desk: null, nextCheck: null, quote: null,
    clinicAnswers: [], tried: null, allTrips: [], otherAlerts: [], nearby: null, lastKnown: null,
  };
  if (Number.isNaN(ms)) return { ...base, reason: 'NO_CLOCK' };
  if (problems.length) return { ...base, reason: 'PLAN' };

  // Most serious alert for every trip that is not over yet.
  const allTrips = upcomingTrips({ plan, now: ms, timeZone, answers }).map((t) => {
    const x = exposure(t, events, ms);
    const limit = x.level === 'warning' ? limitFor(t, events, plan, timeZone, ms) : null;
    const settled = t.answer !== null && !worseThanSeen(t, events);
    return {
      date: t.date, sessionDate: t.sessionDate, day: t.day, today: t.date === wallClock(ms, timeZone).date,
      phase: t.phase, treated: t.treated, leave: t.leave, appointment: t.appointment, home: t.home,
      leaveAt: t.leaveAt, appointmentAt: t.appointmentAt, homeAt: t.homeAt,
      level: x.level, alert: x.events[0]?.name ?? null, minutes: x.minutes, leg: x.leg,
      alertStart: x.events[0]?.start ?? null, alertEnd: x.events[0]?.end ?? null, limit,
      answer: t.answer, settled, changedSinceAnswer: t.answer !== null && !settled, tried: t.tried, hit: x.events[0] ?? null,
    };
  });
  const hitOf = (t) => allTrips.find((x) => x.sessionDate === t?.sessionDate)?.hit ?? null;
  const view = ({ hit, ...t }) => t;
  const desk = deskState(plan, ms, timeZone);

  const ask = allTrips.filter((t) => !t.settled && RANK[t.level] >= RANK.watch); // rules 2, 3, 8
  const advisory = allTrips.filter((t) => !t.settled && t.level === 'advisory'); // rule 4
  const clinicAnswers = [...allTrips.filter((t) => t.settled).map(view), ...cancelled(answers, ms, timeZone)]
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  let state; let shown; let reason = null;
  if (ask.some((t) => t.level === 'warning' && t.today && t.phase === 'ahead')) { state = 'MORNING'; shown = ask; } // rule 6
  else if (ask.some((t) => t.level === 'warning')) { state = 'ASK_NOW'; shown = ask; }
  else if (ask.length) { state = 'ASK_TODAY'; shown = ask; }
  else if (clinicAnswers.length) { state = 'CLINIC_SAID'; shown = clinicAnswers; } // rule 9
  else if (advisory.length) { state = 'ADVISORY'; shown = advisory; }
  else { state = 'NOTHING'; shown = []; reason = allTrips.length ? 'NO_ALERT' : 'NO_TRIPS'; } // rule 5

  const asking = ['MORNING', 'ASK_NOW', 'ASK_TODAY'].includes(state);
  // The main trip is the most serious one; among equals, the first.
  // After the clinic's answer, an alert that is still out is shown too: an answer does not end the storm.
  const main = asking ? shown.find((t) => t.level === (state === 'ASK_TODAY' ? 'watch' : 'warning'))
    : allTrips.reduce((m, t) => (RANK[t.level] > RANK[m?.level ?? 'none'] ? t : m), null);
  // A warning or watch that is out but misses every trip is named, so that "no alert" is never said beside one.
  // It is named only when it is more serious than everything that meets a trip.
  const nearby = events.filter((e) => RANK[e.level] >= RANK.watch && RANK[e.level] > RANK[main?.level ?? 'none']
      && (e.end === null || toMs(e.end) > ms) && !allTrips.some((t) => overlaps(e, toMs(t.leaveAt), toMs(t.homeAt))))
    .sort((a, b) => RANK[b.level] - RANK[a.level] || toMs(a.start) - toMs(b.start))[0] ?? null;
  const limited = shown.find((t) => t.limit);
  // The first trip starts, or ends if it is under way, before anybody is at the desk.
  const opensAfterLeaving = asking && !desk.open && !!desk.opensNext
    && toMs(desk.opensNext.at) >= toMs(shown[0].phase === 'ahead' ? shown[0].leaveAt : shown[0].homeAt);

  const result = {
    ...base, state, reason,
    trips: shown.map(view),
    request: asking ? {
      dates: shown.map((t) => t.date),
      main: main.date,
      mainSession: main.sessionDate,
      question: limited ? 'LIMIT' : 'OPEN',
      leaveBy: shown[0].today && shown[0].phase === 'ahead' ? shown[0].leave : null,
    } : null,
    limit: asking && limited ? { date: limited.date, day: limited.day, ...limited.limit } : null,
    desk: { ...desk, opensAfterLeaving },
    nextCheck: nextCheck(plan, allTrips, ms, timeZone),
    quote: nearby && !asking ? quoteOf(nearby, timeZone) : hitOf(main) ? quoteOf(hitOf(main), timeZone) : null,
    clinicAnswers,
    tried: shown.find((t) => t.tried)?.tried ?? null,
    allTrips: allTrips.map(view),
    otherAlerts: otherAlerts(allTrips, events),
    nearby: nearby ? { name: nearby.name, level: nearby.level, start: nearby.start, end: nearby.end } : null,
  };
  if (data.ok) return result;

  // Rule 10: nothing calm from old data. An old call to ask is kept, marked as old.
  // Everything the clinic said is kept too, also where the last alert had become worse since then.
  const said = [...allTrips.filter((t) => t.answer !== null).map(view), ...clinicAnswers.filter((t) => t.off)].sort((a, b) => (a.date < b.date ? -1 : 1));
  return {
    ...base, reason: data.reason, desk: result.desk, clinicAnswers: said,
    lastKnown: asking ? { state, trips: result.trips, request: result.request, limit: result.limit, quote: result.quote, checkedAt: data.checkedAt } : null,
  };
}

function quoteOf(e, timeZone) {
  const local = (iso) => iso && (({ date, time }) => ({ date, day: dayName(date), time }))(wallClock(toMs(iso), timeZone));
  return {
    name: e.name, level: e.level, ...e.quote, issued: e.issued, issuedLocal: local(e.issued),
    start: e.start, startLocal: local(e.start), end: e.end, endLocal: local(e.end),
    zone: e.zone, places: e.places, key: e.key, source: e.source,
  };
}

/** Coming sessions that the clinic has cancelled: shown, but there is no trip to check. */
function cancelled(answers, ms, timeZone) {
  const today = wallClock(ms, timeZone).date;
  return [...answersByDate(answers).real.values()].filter((a) => a.type === 'OFF' && a.date >= today)
    .map((a) => ({ date: a.date, sessionDate: a.date, day: dayName(a.date), today: a.date === today, off: true, level: 'none', answer: a, settled: true }));
}

/** Names of alerts that touch a trip but are outside these rules, such as extreme cold. */
function otherAlerts(trips, events) {
  const names = events.filter((e) => e.level === 'other'
    && trips.some((t) => overlaps(e, toMs(t.leaveAt), toMs(t.homeAt)))).map((e) => e.name);
  return [...new Set(names)];
}
