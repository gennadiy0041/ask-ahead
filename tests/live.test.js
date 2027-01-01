import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventsFromAlerts, checkPoints, alertsUrl, replayDataState } from '../web/core/live.js';
import { decide } from '../web/core/rules.js';
import { answerText } from '../web/core/script.js';
import { liveAlert, minneapolis, when, allWords } from './helpers.js';

const change = (fn) => { const json = liveAlert(); fn(json.features[0].properties, json); return json; };
const reply = (body, status = 200) => async () => ({ ok: status === 200, status, json: async () => body });
const points = { home: { lat: 44.98, lon: -93.27 }, clinic: { lat: 44.97, lon: -93.23 } };
const now = () => Date.parse('2027-01-01T14:00:00Z');

test('a real live alert: the hazard ends at "ends", not at "expires"', () => {
  const [e] = eventsFromAlerts(liveAlert(), { place: 'home' });
  assert.equal(e.name, 'Winter Storm Warning');
  assert.equal(e.start, '2027-01-02T12:00:00Z');
  assert.equal(e.end, '2027-01-03T15:00:00Z');
  assert.equal(e.issued, '2027-01-01T13:39:00Z');
  assert.match(e.quote.headline, /^WINTER STORM WARNING REMAINS IN EFFECT/);
  assert.match(e.quote.what, /between 8 and 18 inches/);
});

test('ends vs expires: after "expires" has passed, the warning still prompts', () => {
  const at = Date.parse('2027-01-01T22:00:00Z'); // expires was 21:45 UTC
  const trip = { leave: '09:00', appointment: '10:00', home: '11:30' };
  const plan = { ...minneapolis.plan, lastTreatment: null, treatmentDays: ['sat'], trips: { sat: trip } };
  const d = decide({ now: at, timeZone: 'America/Denver', plan, events: eventsFromAlerts(liveAlert()), dataState: { status: 'OK', fetchedAt: at } });
  assert.equal(d.state, 'ASK_NOW');
});

test('without onset and ends, the VTEC times are used', () => {
  const [e] = eventsFromAlerts(change((p) => { p.onset = null; p.ends = null; }));
  assert.equal(e.start, '2027-01-02T12:00:00Z');
  assert.equal(e.end, '2027-01-03T15:00:00Z');
});

test('no end anywhere means until further notice, never "expires"', () => {
  const [e] = eventsFromAlerts(change((p) => { p.ends = null; p.parameters.VTEC = ['/O.NEW.KPUB.WS.W.0001.000000T0000Z-000000T0000Z/']; }));
  assert.equal(e.end, null);
  const [f] = eventsFromAlerts(change((p) => { p.ends = null; delete p.parameters.VTEC; }));
  assert.equal(f.end, null);
  assert.equal(f.level, 'warning'); // known by its name
});

test('an upgrade in one alert keeps the Warning and drops the Watch', () => {
  const list = eventsFromAlerts(change((p) => { p.parameters.VTEC = ['/O.UPG.KPUB.WS.A.0001.270102T1200Z-270103T1500Z/', '/O.NEW.KPUB.WS.W.0001.270102T1200Z-270103T1500Z/']; }));
  assert.deepEqual(list.map((e) => e.name), ['Winter Storm Warning']);
});

test('cancelled and test alerts are ignored', () => {
  assert.deepEqual(eventsFromAlerts(change((p) => { p.parameters.VTEC = ['/O.CAN.KPUB.WS.W.0001.270102T1200Z-270103T1500Z/']; })), []);
  assert.deepEqual(eventsFromAlerts(change((p) => { p.messageType = 'Cancel'; })), []);
  assert.deepEqual(eventsFromAlerts(change((p) => { p.status = 'Test'; })), []);
});

test('of two versions of one alert, the newer one counts', () => {
  const json = liveAlert(); const old = structuredClone(json.features[0]);
  old.properties.sent = '2026-12-31T23:24:00-07:00'; old.properties.ends = '2027-01-02T08:00:00-07:00';
  for (const features of [[old, ...json.features], [...json.features, old]]) {
    const list = eventsFromAlerts({ ...json, features });
    assert.deepEqual(list.map((e) => e.end), ['2027-01-03T15:00:00Z']);
  }
});

test('the address sends rounded coordinates only', () => {
  assert.equal(alertsUrl({ lat: 44.977753, lon: -93.265011 }), 'https://api.weather.gov/alerts/active?point=44.98,-93.27');
});

test('rule 11: both points are asked, and both answers are kept', async () => {
  const asked = [];
  const r = await checkPoints({ ...points, now, fetchFn: async (url) => { asked.push(url); return (await reply(url.includes('44.97,') ? liveAlert() : { type: 'FeatureCollection', features: [] }))(); } });
  assert.equal(asked.length, 2);
  assert.equal(r.dataState.status, 'OK');
  assert.deepEqual(r.events.map((e) => e.places), [['clinic']]);
});

test('the same rounded point is asked once', async () => {
  let n = 0;
  const r = await checkPoints({ home: points.home, clinic: points.home, now, fetchFn: async () => { n++; return reply(liveAlert())(); } });
  assert.equal(n, 1);
  assert.deepEqual(r.events[0].places, ['home', 'clinic']);
});

test('every failure is an explicit state and never looks calm', async () => {
  const cases = {
    offline: [async () => { throw new TypeError('Failed to fetch'); }, 'FETCH_FAILED'],
    serverError: [reply({}, 500), 'FETCH_FAILED'],
    outside: [reply({}, 400), 'OUTSIDE_AREA'],
    strangeAnswer: [reply({ hello: 1 }), 'FETCH_FAILED'],
    brokenJson: [async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('x'); } }), 'FETCH_FAILED'],
    onePointFails: [async (url) => reply({ type: 'FeatureCollection', features: [] }, url.includes('44.97,') ? 503 : 200)(), 'FETCH_FAILED'],
  };
  for (const [name, [fetchFn, reason]] of Object.entries(cases)) {
    const r = await checkPoints({ ...points, now, fetchFn });
    assert.equal(r.dataState.status, 'FAILED', name);
    assert.equal(r.dataState.reason, reason, name);
    const d = when('2023-02-20 10:00', r.events, { dataState: r.dataState });
    assert.equal(d.state, 'UNKNOWN', name);
    assert.equal(answerText(d).headline, 'I could not check.');
    assert.doesNotMatch(allWords(d), /no winter storm alert/i);
  }
  const noPlace = await checkPoints({ home: points.home, clinic: null, now, fetchFn: reply({}) });
  assert.equal(noPlace.dataState.reason, 'NO_PLACE');
});

test('a replay knows nothing outside its saved days', () => {
  assert.equal(replayDataState(minneapolis, '2023-02-20T12:00:00Z').status, 'OK');
  assert.equal(replayDataState(minneapolis, '2023-03-20T12:00:00Z').status, 'FAILED');
});
