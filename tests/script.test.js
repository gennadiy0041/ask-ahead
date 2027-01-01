import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerText, buildScript, buildReminder, limitSentence, FOOTER } from '../web/core/script.js';
import { at, when, alert, minneapolis, buffalo, local, allWords, CHICAGO } from './helpers.js';

const plan = minneapolis.plan;
const words = (text, r = minneapolis) => buildScript(at(r, text))?.text;

test('the script for the main demo', () => {
  assert.equal(words('2023-02-20 14:10'), 'Hello, I have radiation on Tuesday at 2 pm. A winter storm warning starts at 3 pm, and I need to be home before then. '
    + 'Can you see me earlier that day? The warning also covers Wednesday and Thursday. What is your plan for those days? '
    + 'If I miss one, should it be rescheduled right away, or is a short wait safe?');
  const a = answerText(at(minneapolis, '2023-02-20 14:10'));
  assert.equal(a.headline, 'A winter storm warning covers Tuesday\'s trip home.');
  assert.equal(a.detail, 'Ask now. The desk closes at 4:30 pm. 2 more trips are affected.');
});

test('the script for a Watch, a morning and a blizzard', () => {
  assert.match(words('2023-02-19 14:31'), /A winter storm watch is out for Wednesday and Thursday\. What is the plan if I cannot travel\?/);
  assert.match(words('2023-02-21 07:00'), /^Hello, I have radiation today at 2 pm\./);
  assert.match(words('2022-12-22 09:00', buffalo), /A blizzard warning covers my trip\. What is your plan for that day\? If I miss it,/);
  assert.match(answerText(at(minneapolis, '2023-02-21 07:00')).headline, /^Call before you leave\./);
});

test('limit sentences', () => {
  assert.equal(limitSentence({ homeBefore: '15:00', leaveAfter: null }), 'I need to be home before 3 pm.');
  assert.equal(limitSentence({ homeBefore: null, leaveAfter: '13:00' }), 'I cannot leave before 1 pm.');
  assert.equal(limitSentence({ homeBefore: '12:00', leaveAfter: '14:30' }), 'I need to be home before noon, or leave after 2:30 pm.');
  assert.equal(limitSentence(null), null);
});

test('a second limit, a Watch on another day and "next Monday" are all said', () => {
  const d = when('2023-02-20 10:00', [
    alert('warning', '2023-02-21 15:00', '2023-02-22 14:30'),
    alert('watch', '2023-02-27 00:00', '2023-02-28 00:00'),
  ]);
  const { text } = buildScript(d);
  assert.match(text, /The warning also covers Wednesday\. On Wednesday, I cannot leave before 2:30 pm\. What is your plan for that day\?/);
  assert.match(text, /A storm watch is also out for next Monday\./);
});

// A rough reading grade (Flesch-Kincaid). Syllables are counted as groups of vowels.
function grade(text) {
  const sentences = text.split(/[.?!]+\s/).filter(Boolean).length;
  const list = text.match(/[A-Za-z']+/g);
  const syllables = list.reduce((n, w) => n + Math.max(1, (w.toLowerCase().replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').match(/[aeiouy]+/g) ?? []).length), 0);
  return 0.39 * (list.length / sentences) + 11.8 * (syllables / list.length) - 15.59;
}

test('the words are plain: about grade 6 or lower', () => {
  for (const [r, times] of [[minneapolis, ['2023-02-19 14:31', '2023-02-20 14:10', '2023-02-21 07:00']], [buffalo, ['2022-12-20 14:30', '2022-12-22 09:00', '2022-12-23 07:00']]]) {
    for (const t of times) assert.ok(grade(words(t, r)) <= 6.5, `${t}: ${grade(words(t, r)).toFixed(1)}`);
  }
});

test('the footer is the fixed one', () => {
  assert.equal(FOOTER, 'Not medical advice. Not reviewed by a clinician. Not an official NWS product. Feeling unwell? Call your care team. Emergency: 911.');
});

// ---------- calendar reminder ----------

const unfold = (ics) => ics.replace(/\r\n /g, '').split('\r\n');

test('the reminder: weekdays, one hour before the desk closes, until the last treatment', () => {
  const ics = buildReminder({ plan, timeZone: CHICAGO, now: local('2023-02-19 14:31'), url: 'https://example.org/' });
  const lines = unfold(ics);
  for (const line of [
    'DTSTART;TZID=America/Chicago:20230220T153000', 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;UNTIL=20230311T055900Z',
    'URL:https://example.org/', 'TRIGGER:PT0S', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
  ]) assert.ok(lines.includes(line), line);
  assert.equal(lines.filter((l) => l === 'BEGIN:VEVENT').length, 1);
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
  assert.ok(!/[^\r]\n/.test(ics));
  assert.doesNotMatch(ics, /radiat|treat|cancer/i); // calendars are often shared
});

test('the reminder starts on the next desk day, skips closed days, and ends with the plan', () => {
  const make = (t, extra = {}) => buildReminder({ plan: { ...plan, ...extra }, timeZone: CHICAGO, now: local(t) });
  assert.match(make('2023-02-17 15:30'), /DTSTART;TZID=America\/Chicago:20230220T153000/);
  assert.match(make('2023-02-17 15:30', { closedDays: ['2023-02-20', '2023-02-24'] }), /DTSTART;TZID=America\/Chicago:20230221T153000[\s\S]*EXDATE;TZID=America\/Chicago:20230224T153000/);
  assert.equal(make('2023-03-10 15:45'), null);
  assert.doesNotMatch(make('2023-02-17 15:30', { lastTreatment: null }), /UNTIL/);
});

test('a zone without daylight saving also gets a valid block', () => {
  const ics = buildReminder({ plan, timeZone: 'America/Phoenix', now: local('2023-02-19 14:31') });
  assert.match(ics, /BEGIN:STANDARD\r\nDTSTART:20220101T000000\r\nTZOFFSETFROM:-0700\r\nTZOFFSETTO:-0700/);
});
