// What the clinic said: it must survive a failed check, an edit of the plan and a correction.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordAnswer, keepAfterEdit } from '../web/core/rules.js';
import { answerText, buildScript, driverMessage } from '../web/core/script.js';
import { stripModel, daySentence } from '../web/strip.js';
import { when, alert, minneapolis, local, CHICAGO } from './helpers.js';

const plan = minneapolis.plan;
const ten = { leave: '09:00', appointment: '10:00', home: '11:30' };
const save = (date, type, at, events, extra = {}) => recordAnswer({ date, type, plan, events, now: local(at), timeZone: CHICAGO, ...extra });
const from3pm = [alert('warning', '2023-02-21 15:00', '2023-02-22 06:00')];
const from9am = [alert('warning', '2023-02-21 09:00', '2023-02-22 18:00')];
const moved = save('2023-02-21', 'MOVED', '2023-02-20 10:00', from3pm, { trip: ten });

test('when the check fails, the clinic\'s plan is complete, also where the alert had become worse', () => {
  const d = when('2023-02-20 17:00', from9am, { answers: [moved], dataState: { status: 'FAILED', reason: 'FETCH_FAILED', fetchedAt: local('2023-02-20 16:30') } });
  assert.equal(d.state, 'UNKNOWN');
  assert.deepEqual(d.clinicAnswers.map((t) => [t.date, t.appointment, t.changedSinceAnswer]), [['2023-02-21', '10:00', true]]);
});

test('an edit of the plan keeps new times and cancelled sessions, and names what it removes', () => {
  const answers = [
    save('2023-02-20', 'MOVED', '2023-02-20 09:00', [], { trip: { ...ten, date: '2023-02-24' } }),
    save('2023-02-21', 'OFF', '2023-02-20 09:00', []), save('2023-02-22', 'KEEP', '2023-02-20 09:00', []),
  ];
  const edit = (more, today = '2023-02-21') => {
    const r = keepAfterEdit({ answers, before: plan, after: { ...plan, ...more }, today });
    return [r.kept.map((a) => a.date), r.gone.map((a) => a.date)];
  };
  const later = Object.fromEntries(Object.entries(plan.trips).map(([k, t]) => [k, { ...t, leave: '12:30' }]));
  assert.deepEqual(edit({ deskPhone: '612-555-0199' }), [['2023-02-20', '2023-02-21', '2023-02-22'], []]);
  assert.deepEqual(edit({ trips: later }), [['2023-02-20', '2023-02-21'], ['2023-02-22']]);
  assert.deepEqual(edit({ closedDays: ['2023-02-22'] }), [['2023-02-20', '2023-02-21'], ['2023-02-22']]);
  // Another clinic has said nothing yet. Monday's session, moved to Friday, is named too.
  assert.deepEqual(edit({ clinic: { ...plan.clinic, name: 'Elsewhere' } }), [[], ['2023-02-20', '2023-02-21', '2023-02-22']]);
});

test('the driver hears about the day that a moved session has left', () => {
  const friday = save('2023-02-21', 'MOVED', '2023-02-20 10:00', from3pm, { trip: { ...ten, date: '2023-02-24' } });
  const only = [alert('warning', '2023-02-21 15:00', '2023-02-21 23:00')];
  const text = driverMessage(when('2023-02-20 17:00', only, { answers: [friday] }));
  assert.match(text, /^Tuesday: no trip\. It moved to Friday\.\nFriday: leave at 9 am/);
  assert.equal(text.match(/Friday: leave/g).length, 2); // the usual session and the moved one
});

test('an alert that misses every trip is named beside a Watch and beside the clinic\'s plan', () => {
  const night = alert('warning', '2023-02-20 20:00', '2023-02-21 00:00');
  const watch = when('2023-02-20 17:00', [night, alert('watch', '2023-02-22 06:00', '2023-02-22 20:00')]);
  assert.equal(watch.state, 'ASK_TODAY');
  assert.match(answerText(watch).detail, /A winter storm warning is also out, but not during your trips\.$/);
  assert.equal(watch.quote.level, 'watch');
  const off = save('2023-02-21', 'OFF', '2023-02-20 10:00', []);
  const said = when('2023-02-20 17:00', [night, alert('advisory', '2023-02-22 06:00', '2023-02-22 20:00')], { answers: [off] });
  assert.equal(said.state, 'CLINIC_SAID');
  assert.match(answerText(said).detail, /advisory covers Wednesday's trip\. A winter storm warning is also out/);
  // One that meets a trip is never called "not during your trips".
  assert.equal(when('2023-02-20 17:00', from3pm).nearby, null);
});

test('midnight belongs to the evening before', () => {
  const d = when('2023-02-20 17:00', [alert('warning', '2023-02-21 20:00', '2023-02-22 00:00')]);
  assert.match(answerText(d).detail, /^It starts Tuesday at 8 pm and runs until Tuesday at midnight\./);
});

test('an alert only in the night is drawn and read aloud', () => {
  const now = local('2023-02-20 17:00'); const events = [alert('warning', '2023-02-20 21:00', '2023-02-21 05:00')];
  const m = stripModel({ decision: when('2023-02-20 17:00', events), events, now, timeZone: CHICAGO });
  assert.deepEqual([m.from, m.to], [0, 1440]);
  assert.match(daySentence(m.days.find((x) => x.name === 'Tuesday')), /Winter Storm Warning until 5 am\./);
});

test('two sessions on one day: "both sessions"', () => {
  const same = save('2023-02-21', 'MOVED', '2023-02-20 10:00', from3pm, { trip: { ...ten, date: '2023-02-22' } });
  const d = when('2023-02-20 16:00', [alert('warning', '2023-02-22 00:00', '2023-02-23 00:00')], { answers: [same] });
  assert.match(buildScript(d).text, /What is your plan for both sessions\?/);
});
