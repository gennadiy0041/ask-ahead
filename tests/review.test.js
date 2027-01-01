// Regression tests: each one is a defect found in review, or a case that nothing covered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, recordAnswer, planProblems } from '../web/core/rules.js';
import { answerText, buildScript } from '../web/core/script.js';
import { buildLedger, known } from '../web/core/vtec.js';
import { dataOk, eventsFromAlerts } from '../web/core/live.js';
import { when, alert, minneapolis, local, liveAlert, CHICAGO } from './helpers.js';

const plan = minneapolis.plan; // leaves 13:00, treated 14:00, home 15:30, desk 8:00 to 16:30
const warning = (start, end, more) => alert('warning', start, end, more);
const withTimes = (leave, appointment, home) => ({ ...plan, trips: Object.fromEntries(plan.treatmentDays.map((d) => [d, { leave, appointment, home }])) });
const save = (date, type, at, events, more = {}) => recordAnswer({ date, type, plan, events, now: local(at), timeZone: CHICAGO, ...more });
const at3pm = [warning('2023-02-21 15:00', '2023-02-22 00:00')];
const at9am = [warning('2023-02-21 09:00', '2023-02-22 00:00')];
const tenOClock = { leave: '09:00', appointment: '10:00', home: '11:30' };

// ---------- after the session ----------

test('after today\'s session nobody asks to be seen earlier: only the way home is left', () => {
  const d = when('2023-02-20 14:30', [warning('2023-02-20 15:00', '2023-02-20 20:00')]);
  assert.equal(d.state, 'ASK_NOW');
  assert.equal(d.trips[0].treated, true);
  assert.equal(d.limit, null);
  assert.equal(answerText(d).headline, 'A winter storm warning covers today\'s trip home.');
  assert.equal(buildScript(d).text, 'Hello, I had radiation today at 2 pm. A winter storm warning covers my trip home. What should I do before I leave?');
  // The next day's session is still asked about.
  const two = when('2023-02-20 14:30', [warning('2023-02-20 15:00', '2023-02-21 20:00')]);
  assert.match(buildScript(two).text, /before I leave\? The warning also covers Tuesday\. What is your plan for that day\? If I miss it,/);
});

test('on the way to the clinic there is no "I cannot leave before"', () => {
  const d = when('2023-02-20 13:20', [warning('2023-02-20 10:00', '2023-02-20 13:45')]);
  assert.equal(d.trips[0].phase, 'underway');
  assert.equal(d.limit, null);
});

test('under way, and the desk opens only after this trip: no "ask then"', () => {
  const p = withTimes('15:00', '16:00', '17:30');
  const d = when('2023-02-20 16:40', [warning('2023-02-20 15:00', '2023-02-20 23:00')], { plan: p });
  assert.equal(d.desk.opensAfterLeaving, true);
  assert.equal(answerText(d).detail, 'The desk is closed. It opens Tuesday at 8 am. That is after your trip. Call the after-hours number.');
});

// ---------- limits ----------

test('a limit that no clinic can meet becomes the open question', () => {
  const early = when('2023-02-20 10:00', [warning('2023-02-21 08:15', '2023-02-22 00:00')], { plan: withTimes('07:30', '08:30', '10:00') });
  assert.equal(early.limit, null);
  assert.equal(early.request.question, 'OPEN');
  // Shortest case for the demo trip: session at 8:00 when the desk opens, home at 9:30.
  const start = (t) => when('2023-02-20 10:00', [warning(`2023-02-21 ${t}`, '2023-02-22 00:00')]).limit?.homeBefore;
  assert.equal(start('09:29'), undefined);
  assert.equal(start('09:30'), '09:30');
  // The warning ends at 16:15, and the session would start after the desk has closed.
  assert.equal(when('2023-02-20 10:00', [warning('2023-02-21 00:00', '2023-02-21 16:15')], { plan: withTimes('15:00', '16:00', '17:30') }).limit, null);
  // Today, half an hour before the warning starts.
  assert.equal(when('2023-02-21 12:45', [warning('2023-02-21 13:15', '2023-02-22 00:00')]).limit, null);
  // No room between an earlier and a later warning.
  const squeezed = [warning('2023-02-21 00:00', '2023-02-21 12:45'), warning('2023-02-21 15:00', '2023-02-22 00:00', { key: 'B' })];
  assert.equal(when('2023-02-20 10:00', squeezed).limit, null);
});

test('two warnings in a row: the script does not give one the start time of the other', () => {
  const d = when('2023-02-20 10:00', [
    warning('2023-02-21 12:00', '2023-02-21 14:00'),
    warning('2023-02-21 14:00', '2023-02-22 00:00', { key: 'B', name: 'Blizzard Warning' }),
  ]);
  assert.equal(d.trips[0].alert, 'Blizzard Warning');
  assert.equal(d.limit.homeBefore, '12:00');
  assert.match(buildScript(d).text, /A storm warning starts at noon, and I need to be home before then\./);
});

// ---------- the clinic's answer ----------

test('"keep it" after an earlier move keeps the moved time', () => {
  const moved = save('2023-02-21', 'MOVED', '2023-02-20 10:00', at3pm, { trip: tenOClock });
  const again = when('2023-02-20 15:00', at9am, { answers: [moved] });
  assert.equal(again.trips[0].changedSinceAnswer, true);
  const kept = save('2023-02-21', 'KEEP', '2023-02-20 15:10', at9am, { answers: [moved] });
  assert.deepEqual(kept.trip, tenOClock);
  const d = when('2023-02-20 15:20', at9am, { answers: [moved, kept] });
  assert.equal(d.state, 'CLINIC_SAID');
  assert.equal(answerText(d).headline, 'Your clinic\'s plan: Tuesday at 10 am.');
  // Also when the page did not pass the earlier answers.
  const blind = save('2023-02-21', 'KEEP', '2023-02-20 15:10', at9am);
  assert.match(answerText(when('2023-02-20 15:20', at9am, { answers: [moved, blind] })).headline, /Tuesday at 10 am/);
});

test('the same number of minutes on another part of the trip is a change', () => {
  const kept = save('2023-02-21', 'KEEP', '2023-02-20 10:00', at3pm); // 30 minutes on the way home
  const d = when('2023-02-20 16:00', [warning('2023-02-21 00:00', '2023-02-21 13:30')], { answers: [kept] }); // 30 minutes on the way there
  assert.equal(d.state, 'ASK_NOW');
  // A warning that only gets shorter does not ask again.
  assert.equal(when('2023-02-20 16:00', [warning('2023-02-21 15:10', '2023-02-22 00:00')], { answers: [kept] }).state, 'CLINIC_SAID');
});

test('the clinic\'s plan never hides an alert that is still out', () => {
  const kept = save('2023-02-21', 'KEEP', '2023-02-20 10:00', at3pm);
  const d = when('2023-02-20 16:00', at3pm, { answers: [kept] });
  assert.match(answerText(d).detail, /^A winter storm warning covers Tuesday's trip home\. Follow what your clinic told you\./);
  assert.equal(d.quote.level, 'warning');
  const other = when('2023-02-20 16:00', [alert('advisory', '2023-02-22 00:00', '2023-02-23 00:00')], { answers: [kept] });
  assert.match(answerText(other).detail, /^A winter weather advisory covers Wednesday's trip\./);
  assert.equal(other.quote.level, 'advisory');
});

test('asked again after a change and nobody picked up: the page says so', () => {
  const moved = save('2023-02-21', 'MOVED', '2023-02-20 10:00', at3pm, { trip: tenOClock });
  const noAnswer = save('2023-02-21', 'NO_ANSWER', '2023-02-20 15:10', at9am);
  const d = when('2023-02-20 15:20', at9am, { answers: [moved, noAnswer] });
  assert.equal(d.tried.type, 'NO_ANSWER');
  // An older "no answer" says nothing about the new question.
  assert.equal(when('2023-02-20 15:20', at9am, { answers: [save('2023-02-21', 'NO_ANSWER', '2023-02-20 09:00', at3pm), moved] }).tried, null);
});

test('broken saved answers do not stop the page, and the session is asked about again', () => {
  const broken = [null, 'x', {}, { date: '2023-02-21', type: 'MOVED', trip: {}, savedAt: '2023-02-20T10:00:00Z' },
    { date: '2023-02-21', type: 'MOVED', trip: null, savedAt: '2023-02-20T10:00:00Z' }, { date: '2023-02-21', type: 'KEEP', savedAt: 'never' }];
  assert.equal(when('2023-02-20 16:00', at3pm, { answers: broken }).state, 'ASK_NOW');
  assert.equal(when('2023-02-20 16:00', [], { answers: null }).state, 'NOTHING');
  for (const trip of [null, {}, { leave: '11:00', appointment: '10:00', home: '12:00' }]) {
    assert.throws(() => save('2023-02-21', 'MOVED', '2023-02-20 10:00', at3pm, { trip }), /trip times/);
  }
});

test('a session moved by two weeks or more is named with its date', () => {
  const moved = save('2023-02-21', 'MOVED', '2023-02-20 10:00', at3pm, { trip: { ...tenOClock, date: '2023-03-14' } });
  assert.equal(answerText(when('2023-02-20 16:00', [], { answers: [moved] })).headline, 'Your clinic\'s plan: Tuesday, March 14 at 10 am.');
});

test('two sessions on one day are not called "Wednesday and Wednesday"', () => {
  const moved = save('2023-02-21', 'MOVED', '2023-02-20 10:00', at3pm, { trip: { ...tenOClock, date: '2023-02-22' } });
  const d = when('2023-02-20 16:00', [warning('2023-02-22 00:00', '2023-02-23 00:00')], { answers: [moved] });
  assert.equal(d.request.mainSession, '2023-02-21');
  assert.match(buildScript(d).text, /on Wednesday at 10 am\..*The warning also covers my other session on Wednesday\./);
});

// ---------- input that is missing or damaged ----------

test('missing alerts with good data are a failure, not "no alert"', () => {
  const now = local('2023-02-20 10:00');
  for (const events of [undefined, null]) {
    const d = decide({ now, timeZone: CHICAGO, plan, events, dataState: dataOk(now) });
    assert.equal(d.state, 'UNKNOWN');
    assert.equal(d.reason, 'FETCH_FAILED');
  }
  assert.deepEqual(known(buildLedger(minneapolis.bulletins), 'MNZ060', 'no time'), []);
});

test('a plan without desk days or with 30 February is not accepted', () => {
  assert.deepEqual(planProblems({ ...plan, desk: { ...plan.desk, days: [] } }, CHICAGO), ['No desk days are chosen.']);
  assert.deepEqual(planProblems({ ...plan, lastTreatment: '2023-02-30' }, CHICAGO), ['The last treatment date is not a date.']);
});

const change = (fn) => { const json = liveAlert(); fn(json.features[0].properties, json); return json; };

test('live: an alert that cannot be read is a failure, not a hidden alert', () => {
  for (const json of [
    change((p, j) => { j.features[0] = null; }), change((p, j) => { j.features[0].properties = null; }),
    change((p) => { delete p.event; delete p.parameters; }), change((p) => { delete p.sent; delete p.effective; }),
  ]) assert.throws(() => eventsFromAlerts(json));
  assert.equal(eventsFromAlerts(change((p) => { delete p.status; }))[0].level, 'warning');
  for (const s of ['Test', 'Exercise', 'System', 'Draft']) assert.deepEqual(eventsFromAlerts(change((p) => { p.status = s; })), []);
});

test('live: a newer cancellation removes the older alert, in any order', () => {
  const code = (a) => [`/O.${a}.KPUB.WS.W.0001.270102T1200Z-270103T1500Z/`];
  for (const edit of [(p) => { p.parameters.VTEC = code('CAN'); }, (p) => { p.parameters.VTEC = code('EXP'); }, (p) => { p.messageType = 'Cancel'; }]) {
    const json = liveAlert(); const end = structuredClone(json.features[0]);
    end.properties.sent = '2027-01-01T08:00:00-07:00'; edit(end.properties);
    for (const features of [[end, ...json.features], [...json.features, end]]) assert.deepEqual(eventsFromAlerts({ ...json, features }), []);
    end.properties.sent = '2026-12-31T08:00:00-07:00'; // an older one does not
    assert.equal(eventsFromAlerts({ ...json, features: [...json.features, end] }).length, 1);
  }
});

test('live: other alerts keep their official name, and a statement ends with its bulletin', () => {
  const [wind] = eventsFromAlerts(change((p) => { p.event = 'High Wind Warning'; p.parameters.VTEC = ['/O.NEW.KPUB.HW.W.0001.270102T1200Z-270103T1500Z/']; }));
  assert.deepEqual([wind.name, wind.level], ['High Wind Warning', 'other']);
  const [note] = eventsFromAlerts(change((p) => { p.event = 'Special Weather Statement'; p.ends = null; delete p.parameters.VTEC; }));
  assert.equal(note.end, '2027-01-01T21:45:00Z');
});
