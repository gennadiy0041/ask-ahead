// The simulation. It uses the same parser and the same decide() as the page.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { buildLedger, known } from '../web/core/vtec.js';
import { decide, exposure } from '../web/core/rules.js';
import { dataOk } from '../web/core/live.js';
import { MINUTE, toMs, toIso, zonedToMs, addDays, dayKey } from '../web/core/time.js';
import * as S from './settings.js';

export const loadHistory = () =>
  JSON.parse(gunzipSync(readFileSync(new URL('../data/history.json.gz', import.meta.url))));

const WORK = ['mon', 'tue', 'wed', 'thu', 'fri'];
const ASKING = ['ASK_NOW', 'ASK_TODAY', 'MORNING'];
const shift = (time, minutes) => {
  const [h, m] = time.split(':').map(Number); const t = h * 60 + m + minutes;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};
const timesFor = (appointment) => ({ leave: shift(appointment, -S.LEAVE_BEFORE_MINUTES), appointment, home: shift(appointment, S.HOME_AFTER_MINUTES) });

function sessionDays(closed) {
  const out = [];
  for (const y of S.WINTERS) {
    for (let d = `${y}-${S.SEASON.from}`; d <= `${y + 1}-${S.SEASON.to}`; d = addDays(d, 1)) {
      if (WORK.includes(dayKey(d)) && !closed.includes(d)) out.push(d);
    }
  }
  return out;
}
function previousWorkingDay(date, closed) {
  let d = addDays(date, -1);
  while (!WORK.includes(dayKey(d)) || closed.includes(d)) d = addDays(d, -1);
  return d;
}

/** One record for every made-up session. */
export function simulate(history, closed) {
  const ledger = buildLedger(history.bulletins, S.CITIES.map((c) => c.zone));
  const rows = [];
  for (const city of S.CITIES) {
    const { zone, timeZone } = city;
    const cache = new Map();
    const eventsAt = (ms) => { if (!cache.has(ms)) cache.set(ms, known(ledger, { home: zone, clinic: zone }, ms)); return cache.get(ms); };
    const squalls = history.squalls.filter((q) => q.county === city.county)
      .map((q) => ({ level: 'warning', name: 'Snow Squall Warning', issued: q.issued, start: q.start, end: q.end }));
    const plans = S.APPOINTMENTS.map((a) => ({
      treatmentDays: WORK, trips: Object.fromEntries(WORK.map((d) => [d, timesFor(a)])),
      desk: { ...S.DESK, days: WORK }, onceDaily: true, closedDays: closed, lastTreatment: null,
    }));
    for (const date of sessionDays(closed)) {
      const before = previousWorkingDay(date, closed);
      S.APPOINTMENTS.forEach((appointment, i) => {
        const plan = plans[i];
        const at = (time) => zonedToMs(date, time, timeZone);
        // What the app says about this session at a given moment.
        const ask = (now) => {
          const d = decide({ now, timeZone, plan, events: eventsAt(now), dataState: dataOk(now) });
          const trip = d.allTrips.find((t) => t.date === date);
          return { asks: ASKING.includes(d.state) && d.trips.some((t) => t.date === date), level: trip.level, limit: trip.limit !== null };
        };
        const t = timesFor(appointment);
        const trip = { leaveAt: toIso(at(t.leave)), appointmentAt: toIso(at(appointment)), homeAt: toIso(at(t.home)) };
        const truth = exposure(trip, eventsAt(toMs(trip.leaveAt))).level; // what was in the alerts when leaving home
        const desk = ask(zonedToMs(before, S.DESK_CHECK, timeZone));
        const session = ask(zonedToMs(before, appointment, timeZone) + S.PREVIOUS_SESSION_MINUTES * MINUTE);
        const morning = ask(at(S.MORNING_CHECK));
        const dayBefore = ask(zonedToMs(addDays(date, -1), S.DESK_CHECK, timeZone)); // may be a Sunday
        const toldBy = (ms) => squalls.filter((q) => toMs(q.issued) <= ms);
        rows.push({
          city: city.id, date, appointment, truth, desk, session, morning, dayBefore, afterGap: before !== addDays(date, -1),
          issuedOnTheWay: truth !== 'warning' && exposure(trip, eventsAt(toMs(trip.homeAt) - MINUTE)).level === 'warning',
          squall: truth !== 'warning' && exposure(trip, toldBy(toMs(trip.leaveAt))).level === 'warning',
          squallOnTheWay: truth !== 'warning' && exposure(trip, toldBy(toMs(trip.homeAt))).level === 'warning',
          // Looking back only: was there any full hour that day without a known warning or watch? Never shown to patients.
          clearTime: desk.asks && clearHour(date, timeZone, eventsAt(zonedToMs(before, S.DESK_CHECK, timeZone))),
        });
      });
    }
  }
  return rows;
}

function clearHour(date, timeZone, events) {
  const risky = events.filter((e) => e.level === 'warning' || e.level === 'watch');
  for (let h = 7; h <= 18; h++) {
    const at = zonedToMs(date, `${String(h).padStart(2, '0')}:00`, timeZone);
    const trip = { leaveAt: at - S.LEAVE_BEFORE_MINUTES * MINUTE, appointmentAt: at, homeAt: at + S.HOME_AFTER_MINUTES * MINUTE };
    if (exposure(trip, risky).level === 'none') return true;
  }
  return false;
}

/** Counts sessions and city-days. Sessions of one day share a storm, so both are always given. */
export function summarise(rows) {
  const count = (test) => {
    const hit = rows.filter(test);
    return { sessions: hit.length, cityDays: new Set(hit.map((r) => r.city + r.date)).size };
  };
  const inWarning = (r) => r.truth === 'warning';
  return {
    all: count(() => true),
    inWarning: count(inWarning),
    caughtAtDeskCheck: count((r) => inWarning(r) && r.desk.asks),
    caughtByPreviousSession: count((r) => inWarning(r) && r.session.asks),
    knownAtSix: count((r) => inWarning(r) && r.morning.asks),
    missed: count((r) => inWarning(r) && !r.desk.asks),
    missedNothingOut: count((r) => inWarning(r) && !r.desk.asks && r.desk.level === 'none'),
    missedOnlyAdvisory: count((r) => inWarning(r) && !r.desk.asks && r.desk.level === 'advisory'),
    // Misses on the first day after a weekend or holiday, and how many a check at the same hour on the day before would have seen.
    missedAfterGap: count((r) => inWarning(r) && !r.desk.asks && r.afterGap),
    missedButOutTheDayBefore: count((r) => inWarning(r) && !r.desk.asks && r.dayBefore.asks),
    flagged: count((r) => r.desk.asks),
    flaggedEndedAsWarning: count((r) => r.desk.asks && inWarning(r)),
    flaggedEndedAsAdvisory: count((r) => r.desk.asks && r.truth === 'advisory'),
    unneeded: count((r) => r.desk.asks && !['warning', 'advisory'].includes(r.truth)),
    flaggedWithLimit: count((r) => r.desk.asks && r.desk.limit),
    clearTimeExisted: count((r) => r.clearTime),
    ifAdvisoryAlsoAsked: {
      extraFlags: count((r) => !r.desk.asks && r.desk.level === 'advisory'),
      extraCaught: count((r) => !r.desk.asks && r.desk.level === 'advisory' && inWarning(r)),
    },
    warningIssuedOnTheWay: count((r) => r.issuedOnTheWay),
    snowSquall: { inForceWhenLeaving: count((r) => r.squall), inForceOrIssuedOnTheWay: count((r) => r.squallOnTheWay) },
  };
}

/** The days behind a number, so that misses can be read one by one. */
export function byDay(rows, test, describe) {
  const days = new Map();
  for (const r of rows.filter(test)) {
    const key = `${r.city} ${r.date}`;
    if (!days.has(key)) days.set(key, { city: r.city, date: r.date, sessions: [] });
    days.get(key).sessions.push({ at: r.appointment, ...describe(r) });
  }
  return [...days.values()].sort((a, b) => (a.date + a.city < b.date + b.city ? -1 : 1));
}

export function results(history) {
  const run = (closed) => {
    const rows = simulate(history, closed);
    return { rows, out: { total: summarise(rows), cities: S.CITIES.map((c) => ({ id: c.id, name: c.name, zone: c.zone, ...summarise(rows.filter((r) => r.city === c.id)) })) } };
  };
  const main = run(S.CLOSED_DAYS);
  const strict = run([...S.CLOSED_DAYS, ...S.OTHER_FEDERAL_HOLIDAYS]);
  const issued = history.bulletins.map((b) => b.id.slice(0, 8)).sort();
  return {
    madeBy: 'node sim/run.js',
    source: history.source,
    settings: {
      winters: S.WINTERS, season: S.SEASON, appointments: S.APPOINTMENTS, leaveBeforeMinutes: S.LEAVE_BEFORE_MINUTES,
      homeAfterMinutes: S.HOME_AFTER_MINUTES, desk: S.DESK, deskCheck: S.DESK_CHECK, morningCheck: S.MORNING_CHECK,
      previousSessionMinutes: S.PREVIOUS_SESSION_MINUTES, closedDays: S.CLOSED_DAYS, otherFederalHolidays: S.OTHER_FEDERAL_HOLIDAYS,
    },
    bulletins: history.bulletins.length, firstBulletin: issued[0], lastBulletin: issued.at(-1),
    notes: [
      'Sessions and patients are made up. The alerts are real.',
      'Sessions on one day share one storm, so they are not independent. City-days are given beside sessions.',
      'An alert is not a missed treatment.',
      'Snow squall warnings are short and come for counties, minutes ahead. They are counted apart and are not in the main numbers.',
    ],
    ...main.out,
    withoutOtherFederalHolidays: strict.out,
    missedDays: byDay(main.rows, (r) => r.truth === 'warning' && !r.desk.asks, (r) => ({ outAtDeskCheck: r.desk.level, knownTheDayBefore: r.dayBefore.asks, knownAtSix: r.morning.asks })),
    unneededDays: byDay(main.rows, (r) => r.desk.asks && !['warning', 'advisory'].includes(r.truth), (r) => ({ flaggedFor: r.desk.level })),
  };
}
