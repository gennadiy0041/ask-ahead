import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, recordAnswer, deskState, planProblems, checkData } from '../web/core/rules.js';
import { zonedToMs, wallClock, toIso } from '../web/core/time.js';
import { dataOk, dataFailed } from '../web/core/live.js';
import { answerText, buildScript } from '../web/core/script.js';
import { at, when, alert, minneapolis, buffalo, local, eventsAt, allWords, CHICAGO } from './helpers.js';

const plan = minneapolis.plan; // leaves 13:00, treated 14:00, home 15:30, desk 8:00 to 16:30
const dates = (d) => d.trips.map((t) => t.date);

// ---------- the two saved storms ----------

test('Minneapolis, Sun 19 Feb 2:31 pm: a Watch covers Wednesday and Thursday', () => {
  const d = at(minneapolis, '2023-02-19 14:31');
  assert.equal(d.state, 'ASK_TODAY');
  assert.deepEqual(dates(d), ['2023-02-22', '2023-02-23']);
  assert.equal(d.desk.open, false);
  assert.equal(d.desk.opensNext.date, '2023-02-20');
  assert.equal(at(minneapolis, '2023-02-19 14:29').state, 'NOTHING');
});

test('Minneapolis, Mon 20 Feb: at 2:09 pm the screen flips', () => {
  const before = at(minneapolis, '2023-02-20 14:08');
  assert.equal(before.state, 'ASK_TODAY');
  assert.deepEqual(dates(before), ['2023-02-22', '2023-02-23']);
  const after = at(minneapolis, '2023-02-20 14:10');
  assert.equal(after.state, 'ASK_NOW');
  assert.deepEqual(dates(after), ['2023-02-21', '2023-02-22', '2023-02-23']); // rule 8: one request
  assert.deepEqual(after.limit, { date: '2023-02-21', day: 'Tuesday', homeBefore: '15:00', leaveAfter: null });
  assert.deepEqual(after.trips.map((t) => t.limit !== null), [true, false, false]);
  assert.equal(after.trips[0].leg, 'home');
  assert.equal(after.trips[0].minutes, 30);
  assert.equal(after.desk.closesAt, '16:30');
  assert.equal(at(minneapolis, '2023-02-20 14:09').desk.minutesLeft, 141); // 2 h 21 min
  assert.equal(after.quote.issuedLocal.time, '14:09');
});

test('Minneapolis, Tue 21 Feb in the morning: call before you leave', () => {
  const closed = at(minneapolis, '2023-02-21 07:00');
  assert.equal(closed.state, 'MORNING');
  assert.equal(closed.desk.open, false);
  assert.equal(closed.desk.opensNext.time, '08:00');
  assert.equal(closed.desk.opensAfterLeaving, false);
  assert.equal(closed.desk.afterHoursPhone, plan.afterHoursPhone);
  assert.equal(closed.request.leaveBy, '13:00');
  assert.equal(at(minneapolis, '2023-02-21 09:00').desk.open, true);
});

test('Buffalo, December 2022: Watch on Tuesday, Blizzard Warning on Thursday, open question', () => {
  assert.equal(at(buffalo, '2022-12-20 14:00').state, 'NOTHING');
  assert.equal(at(buffalo, '2022-12-20 14:30').state, 'ASK_TODAY');
  const d = at(buffalo, '2022-12-22 09:00');
  assert.equal(d.state, 'ASK_NOW');
  assert.equal(d.trips[0].alert, 'Blizzard Warning');
  assert.equal(d.limit, null);
  assert.equal(d.request.question, 'OPEN');
  assert.equal(at(buffalo, '2022-12-23 07:00').state, 'MORNING');
});

// ---------- rules one by one ----------

test('rule 1: extreme cold does not prompt, but it is named', () => {
  const d = when('2023-02-20 10:00', [alert('other', '2023-02-21 00:00', '2023-02-22 00:00')]);
  assert.equal(d.state, 'NOTHING');
  assert.deepEqual(d.otherAlerts, ['Extreme Cold Warning']);
});

test('rule 4: an advisory never asks for a call', () => {
  const d = when('2023-02-20 10:00', [alert('advisory', '2023-02-20 00:00', '2023-02-25 00:00')]);
  assert.equal(d.state, 'ADVISORY');
  assert.equal(d.request, null);
  assert.equal(buildScript(d), null);
  assert.doesNotMatch(allWords(d), /\b(call|ask)\b/i);
  assert.equal(d.quote.name, 'Winter Weather Advisory');
  assert.notEqual(d.nextCheck, null);
});

test('rule 5: no alert is not "safe"', () => {
  const d = when('2023-02-20 10:00', []);
  assert.equal(d.state, 'NOTHING');
  const a = answerText(d);
  assert.equal(`${a.headline} ${a.detail}`, 'No winter storm alert for your next trips right now. This can change. Check again at noon.');
});

test('rule 6: the desk opens only after the patient leaves', () => {
  const trips = Object.fromEntries(plan.treatmentDays.map((d) => [d, { leave: '07:00', appointment: '08:00', home: '09:30' }]));
  const d = when('2023-02-21 06:00', [alert('warning', '2023-02-21 00:00', '2023-02-22 00:00')], { plan: { ...plan, trips } });
  assert.equal(d.state, 'MORNING');
  assert.equal(d.desk.opensAfterLeaving, true);
  assert.match(allWords(d), /after-hours number/);
});

test('rule 6: a trip that is already under way is not a morning state', () => {
  const d = when('2023-02-20 13:30', [alert('warning', '2023-02-20 15:00', '2023-02-20 20:00')]);
  assert.equal(d.state, 'ASK_NOW');
  assert.equal(d.trips[0].phase, 'underway');
  assert.equal(when('2023-02-20 15:30', [alert('warning', '2023-02-20 15:00', '2023-02-20 20:00')]).state, 'NOTHING'); // home again
});

test('rule 7: limits come only from a Warning edge inside clinic hours', () => {
  const limit = (start, end, level = 'warning', p = plan) => {
    const d = when('2023-02-20 16:00', [alert(level, `2023-02-${start}`, end && `2023-02-${end}`)], { plan: p });
    return d.limit && [d.limit.homeBefore, d.limit.leaveAfter];
  };
  assert.deepEqual(limit('21 15:00', '22 00:00'), ['15:00', null]);
  assert.deepEqual(limit('21 00:00', '21 13:30'), [null, '13:30']);
  assert.deepEqual(limit('21 12:00', '21 14:30'), ['12:00', '14:30']);
  assert.equal(limit('21 00:00', '22 00:00'), null);
  assert.equal(limit('21 03:00', null), null); // until further notice
  assert.equal(limit('21 15:00', '22 00:00', 'watch'), null);
  assert.equal(limit('21 15:00', '22 00:00', 'warning', { ...plan, onceDaily: false }), null); // special timing: open question
});

test('rule 7: a start that has passed is no longer a limit', () => {
  const d = when('2023-02-21 12:30', [alert('warning', '2023-02-21 11:00', '2023-02-22 00:00')]);
  assert.equal(d.state, 'MORNING');
  assert.equal(d.limit, null);
});

test('rule 8: one request covers today and the next five working days, without weekends and closed days', () => {
  const storm = [alert('warning', '2023-02-20 00:00', '2023-03-20 00:00')];
  assert.deepEqual(dates(when('2023-02-20 08:00', storm)), ['2023-02-20', '2023-02-21', '2023-02-22', '2023-02-23', '2023-02-24', '2023-02-27']);
  const closed = when('2023-02-20 08:00', storm, { plan: { ...plan, closedDays: ['2023-02-22'] } });
  assert.deepEqual(dates(closed), ['2023-02-20', '2023-02-21', '2023-02-23', '2023-02-24', '2023-02-27', '2023-02-28']);
  const ending = when('2023-02-20 08:00', storm, { plan: { ...plan, lastTreatment: '2023-02-21' } });
  assert.deepEqual(dates(ending), ['2023-02-20', '2023-02-21']);
  assert.equal(when('2023-02-20 08:00', storm, { plan: { ...plan, lastTreatment: '2023-02-17' } }).reason, 'NO_TRIPS');
});

test('rule 9: the clinic\'s answer wins, until the alert gets worse for the new trip', () => {
  const now = local('2023-02-20 14:20');
  const input = { plan, events: eventsAt(minneapolis, now), now, timeZone: CHICAGO };
  const moved = recordAnswer({ ...input, date: '2023-02-21', type: 'MOVED', trip: { leave: '09:00', appointment: '10:00', home: '11:30' } });
  // Tuesday is settled, the other two days are still open.
  assert.deepEqual(dates(at(minneapolis, '2023-02-20 14:21', { answers: [moved] })), ['2023-02-22', '2023-02-23']);
  const answers = [moved, recordAnswer({ ...input, date: '2023-02-22', type: 'OFF' }), recordAnswer({ ...input, date: '2023-02-23', type: 'KEEP' })];
  const d = at(minneapolis, '2023-02-20 14:21', { answers });
  assert.equal(d.state, 'CLINIC_SAID');
  assert.equal(answerText(d).headline, 'Your clinic\'s plan: Tuesday at 10 am, no session Wednesday and Thursday at 2 pm.');
  assert.equal(buildScript(d), null);
  // A repeated bulletin without a change does not prompt again.
  assert.equal(at(minneapolis, '2023-02-21 04:00', { answers }).state, 'CLINIC_SAID');
  // The warning now starts at 9 am and covers the new trip.
  const worse = [alert('warning', '2023-02-21 09:00', '2023-02-22 00:00')];
  const again = when('2023-02-20 15:00', worse, { answers: [moved] });
  assert.equal(again.state, 'ASK_NOW');
  assert.equal(again.trips[0].appointment, '10:00');
  assert.equal(again.trips[0].changedSinceAnswer, true);
});

test('rule 9: a Watch that becomes a Warning prompts again; "no answer" keeps asking', () => {
  const watch = [alert('watch', '2023-02-22 00:00', '2023-02-23 00:00')];
  const warning = [alert('warning', '2023-02-22 00:00', '2023-02-23 00:00')];
  const save = (type) => recordAnswer({ date: '2023-02-22', type, plan, events: watch, now: local('2023-02-20 10:00'), timeZone: CHICAGO });
  assert.equal(when('2023-02-20 11:00', watch, { answers: [save('KEEP')] }).state, 'CLINIC_SAID');
  assert.equal(when('2023-02-20 11:00', warning, { answers: [save('KEEP')] }).state, 'ASK_NOW');
  const tried = when('2023-02-20 11:00', watch, { answers: [save('NO_ANSWER')] });
  assert.equal(tried.state, 'ASK_TODAY');
  assert.match(answerText(tried).detail, /leave a message/);
});

test('rule 10: failed, missing, old or future data never show a calm screen', () => {
  const now = local('2023-02-20 10:00');
  const min = 60_000;
  const cases = [
    [undefined, 'NEVER_CHECKED'], [dataFailed(), 'FETCH_FAILED'], [{ status: 'OK' }, 'NEVER_CHECKED'],
    [{ status: 'LOADING' }, 'FETCH_FAILED'], [dataOk(now - 61 * min), 'TOO_OLD'], [dataOk(now + 10 * min), 'CLOCK_WRONG'],
  ];
  for (const [dataState, reason] of cases) {
    const d = decide({ now, timeZone: CHICAGO, plan, events: [], dataState });
    assert.equal(d.state, 'UNKNOWN');
    assert.equal(d.reason, reason);
    assert.equal(d.lastKnown, null);
    assert.match(allWords(d), /weather\.gov/);
  }
  assert.equal(checkData(dataOk(now - 60 * min), now).ok, true);
});

test('rule 10: an old warning is kept, but marked as old', () => {
  const now = local('2023-02-20 15:30');
  const d = at(minneapolis, '2023-02-20 15:30', { dataState: dataOk(now - 75 * 60_000) });
  assert.equal(d.state, 'UNKNOWN');
  assert.equal(d.lastKnown.state, 'ASK_NOW');
  assert.equal(d.lastKnown.checkedAt, toIso(now - 75 * 60_000));
});

test('rule 11: the more serious alert of the two points is used', () => {
  const d = when('2023-02-20 10:00', [
    alert('advisory', '2023-02-21 00:00', '2023-02-22 00:00'),
    alert('warning', '2023-02-21 15:00', '2023-02-22 00:00', { places: ['clinic'] }),
  ]);
  assert.equal(d.state, 'ASK_NOW');
  assert.deepEqual(d.quote.places, ['clinic']);
});

test('touching is not overlapping', () => {
  assert.equal(when('2023-02-20 10:00', [alert('warning', '2023-02-21 15:30', '2023-02-22 00:00')]).state, 'NOTHING');
  assert.equal(when('2023-02-20 10:00', [alert('warning', '2023-02-21 15:29', '2023-02-22 00:00')]).trips[0].minutes, 1);
  assert.equal(when('2023-02-20 10:00', [alert('warning', '2023-02-20 20:00', '2023-02-21 13:00')]).state, 'NOTHING');
});

// ---------- desk, holidays, daylight saving ----------

test('desk hours: open, last minute, closed, weekend and holiday', () => {
  const desk = (t, p = plan) => deskState(p, local(t), CHICAGO);
  assert.equal(desk('2023-02-20 07:59').open, false);
  assert.equal(desk('2023-02-20 07:59').opensNext.today, true);
  assert.equal(desk('2023-02-20 08:00').open, true);
  assert.equal(desk('2023-02-20 16:29').minutesLeft, 1);
  assert.equal(desk('2023-02-20 16:30').open, false);
  assert.equal(desk('2023-02-17 17:00').opensNext.date, '2023-02-20'); // Friday evening -> Monday
  assert.equal(desk('2023-02-18 12:00').open, false);
  const holiday = { ...plan, closedDays: ['2023-02-20'] };
  assert.equal(desk('2023-02-20 10:00', holiday).open, false);
  assert.equal(desk('2023-02-17 17:00', holiday).opensNext.date, '2023-02-21');
});

test('next check: before the desk closes, or before leaving home, whichever is first', () => {
  const next = (t) => { const n = when(t, []).nextCheck; return [n.date, n.time, n.reason]; };
  assert.deepEqual(next('2023-02-20 09:00'), ['2023-02-20', '12:00', 'BEFORE_YOU_LEAVE']);
  assert.deepEqual(next('2023-02-20 12:00'), ['2023-02-20', '15:30', 'BEFORE_DESK_CLOSES']);
  assert.deepEqual(next('2023-02-24 15:30'), ['2023-02-26', '15:30', 'DAY_BEFORE']); // Friday evening: look on Sunday
});

test('daylight saving: wall clock times stay right on both change weekends', () => {
  const iso = (d, t) => toIso(zonedToMs(d, t, CHICAGO));
  assert.equal(iso('2023-03-10', '14:00'), '2023-03-10T20:00:00Z');
  assert.equal(iso('2023-03-13', '14:00'), '2023-03-13T19:00:00Z');
  assert.equal(iso('2023-03-12', '02:30'), '2023-03-12T08:30:00Z'); // this hour does not exist: 3:30 is used
  assert.equal(iso('2023-11-05', '01:30'), '2023-11-05T06:30:00Z'); // happens twice: the first one
  assert.deepEqual(wallClock(Date.parse('2023-11-05T07:30:00Z'), CHICAGO), { date: '2023-11-05', time: '01:30' });
});

test('daylight saving: a warning given in UTC meets Monday\'s trip at the right hour', () => {
  const storm = [alert('warning', '2023-03-13 15:00', '2023-03-14 00:00')];
  assert.equal(storm[0].start, '2023-03-13T20:00:00Z');
  const d = when('2023-03-10 14:00', storm, { plan: { ...plan, lastTreatment: null } });
  assert.equal(d.limit.homeBefore, '15:00');
  assert.equal(d.trips[0].minutes, 30);
});

test('the phone\'s own time zone does not matter', () => {
  const old = process.env.TZ;
  const run = () => JSON.stringify(at(minneapolis, '2023-02-20 14:10'));
  const here = run();
  for (const tz of ['Asia/Almaty', 'Pacific/Auckland', 'UTC']) { process.env.TZ = tz; assert.equal(run(), here); }
  if (old === undefined) delete process.env.TZ; else process.env.TZ = old;
});

test('a broken plan gives a clear problem, not a calm screen', () => {
  assert.deepEqual(planProblems(plan, CHICAGO), []);
  const broken = [
    null, { ...plan, treatmentDays: [] }, { ...plan, trips: {} }, { ...plan, desk: { open: '17:00', close: '08:00' } },
    { ...plan, trips: { ...plan.trips, mon: { leave: '15:00', appointment: '14:00', home: '15:30' } } }, { ...plan, lastTreatment: 'soon' },
  ];
  for (const p of broken) {
    const d = when('2023-02-20 10:00', [], { plan: p });
    assert.equal(d.state, 'UNKNOWN');
    assert.equal(d.reason, 'PLAN');
    assert.equal(answerText(d).button, 'FIX_PLAN');
  }
  assert.equal(when('2023-02-20 10:00', [], { timeZone: 'Mars/Base' }).reason, 'PLAN');
});

test('decide() changes nothing in its input and can be saved as JSON', () => {
  const now = local('2023-02-20 14:10');
  const input = { now, timeZone: CHICAGO, plan, events: eventsAt(minneapolis, now), dataState: dataOk(now), answers: [] };
  const copy = structuredClone(input);
  const d = decide(input);
  assert.deepEqual(input, copy);
  assert.deepEqual(JSON.parse(JSON.stringify(d)), d);
});
