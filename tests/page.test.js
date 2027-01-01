// The parts of the page that can be tested without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripModel, daySentence } from '../web/strip.js';
import { pickPlace } from '../web/places.js';
import { usualHolidays } from '../web/setup.js';
import { at, eventsAt, local, minneapolis } from './helpers.js';

const model = (text) => {
  const now = local(text);
  return stripModel({ decision: at(minneapolis, text), events: eventsAt(minneapolis, now), now, timeZone: minneapolis.timeZone });
};

test('the picture shows the storm moving from 6 pm to 3 pm', () => {
  const before = model('2023-02-20 14:08').days.find((d) => d.date === '2023-02-21');
  const after = model('2023-02-20 14:10').days.find((d) => d.date === '2023-02-21');
  assert.deepEqual([before.spans[0].level, before.spans[0].starts], ['watch', '6 pm']);
  assert.deepEqual([after.spans[0].level, after.spans[0].starts], ['warning', '3 pm']);
});

test('the same facts are there in words', () => {
  const days = model('2023-02-20 14:10').days.map(daySentence);
  assert.equal(days[1], 'Tuesday: trip from 1 pm to 3:30 pm, session at 2 pm. Winter Storm Warning from 3 pm.');
  assert.equal(days[2], 'Wednesday: trip from 1 pm to 3:30 pm, session at 2 pm. Winter Storm Warning all day.');
  assert.equal(days[4], 'Friday: trip from 1 pm to 3:30 pm, session at 2 pm. No winter storm alert.');
});

test('a session moved to a day that already has one shows both', () => {
  const t = (appointment, off) => ({ date: '2023-02-24', leave: '08:00', appointment, home: '16:00', off });
  const now = local('2023-02-20 14:10');
  const day = (trips, said = []) => stripModel({ decision: { allTrips: trips, clinicAnswers: said }, events: [], now, timeZone: minneapolis.timeZone }).days.find((d) => d.date === '2023-02-24');
  const two = day([t('09:00'), t('14:00')]);
  assert.match(daySentence(two), /session at 9 am, and trip .* session at 2 pm\./);
  assert.equal(day([t('09:00')], [t('14:00', true)]).trip.appointment, '09:00');
});

test('a ZIP code is matched only to a place that has it', () => {
  const list = [{ name: 'Elsewhere', country_code: 'US', latitude: 1, longitude: 2, postcodes: ['11111'], timezone: 'America/New_York' },
    { name: 'Buffalo', admin1: 'New York', country_code: 'US', latitude: 42.88645, longitude: -78.87837, postcodes: ['14201'], timezone: 'America/New_York' }];
  assert.deepEqual(pickPlace(list, '14201'), { label: 'Buffalo, New York', lat: 42.89, lon: -78.88, timeZone: 'America/New_York', zip: '14201' });
  assert.equal(pickPlace(list, '99999'), null);
});

test('suggested holidays are clinic days', () => {
  assert.deepEqual(usualHolidays(new Date('2022-11-01T12:00:00Z')), ['2022-11-24', '2022-12-26', '2023-01-02']);
  assert.deepEqual(usualHolidays(new Date('2027-01-01T12:00:00Z')), ['2027-01-01']);
});
