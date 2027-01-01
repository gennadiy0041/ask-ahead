import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVtec, parseVtecTime, expandUgc, issueTime, parseBulletin, buildLedger, known, hazardLevel } from '../web/core/vtec.js';
import { loadHistory } from '../sim/simulate.js';
import { minneapolis, buffalo, eventsAt, local } from './helpers.js';

const history = loadHistory();
const only = (...starts) => history.bulletins.filter((b) => starts.some((s) => b.id.startsWith(s)));
const see = (list, zone, now) => known(buildLedger(list), zone, now);

const bulletin = (id, ...segments) => ({
  id, text: `100 \nWWUS41 KBUF 010000\nWSWBUF\n\n${segments.map(([ugc, ...vtec]) => `${ugc}\n${vtec.join('\n')}\nSome County-\n\n...A HEADLINE...\n\n$$\n`).join('\n')}`,
});

test('zone lists, ranges, several states and wrapped lines', () => {
  assert.deepEqual(expandUgc('NYZ012>014-221700-'), ['NYZ012', 'NYZ013', 'NYZ014']);
  assert.deepEqual(expandUgc('NYZ001-010>011-\nPAZ071-NYC029-221700-'), ['NYZ001', 'NYZ010', 'NYZ011', 'PAZ071', 'NYC029']);
  assert.deepEqual(expandUgc('MNZ098>101-010000-'), ['MNZ098', 'MNZ099', 'MNZ100', 'MNZ101']);
});

test('VTEC times: a date, and 000000 for "no time given"', () => {
  assert.equal(parseVtecTime('230221T2100Z'), Date.parse('2023-02-21T21:00:00Z'));
  assert.equal(parseVtecTime('000000T0000Z'), null);
});

test('all ten actions are read; test products are dropped', () => {
  for (const a of ['NEW', 'CON', 'EXT', 'EXA', 'EXB', 'UPG', 'CAN', 'EXP', 'COR', 'ROU']) {
    const [v] = parseVtec(`/O.${a}.KMPX.WS.W.0004.230221T2100Z-230224T0000Z/`);
    assert.equal(v.action, a);
    assert.equal(v.removes, ['CAN', 'UPG', 'EXP'].includes(a));
    assert.equal(v.sets, !['CAN', 'UPG', 'EXP', 'ROU'].includes(a));
  }
  assert.deepEqual(parseVtec('/T.NEW.KMPX.WS.W.0004.230221T2100Z-230224T0000Z/'), []);
});

test('rule 1: which alerts count', () => {
  for (const p of ['BZ', 'WS', 'IS', 'LE', 'SQ']) assert.equal(hazardLevel(p, 'W'), 'warning');
  assert.equal(hazardLevel('WS', 'A'), 'watch');
  assert.equal(hazardLevel('WW', 'Y'), 'advisory');
  for (const [p, s] of [['EC', 'W'], ['WC', 'W'], ['WC', 'Y'], ['HW', 'W'], ['LS', 'W']]) assert.equal(hazardLevel(p, s), 'other');
});

test('issue time is read from the text, also across midnight UTC and New Year', () => {
  const t = (head, line) => new Date(issueTime(`1 \nWWUS43 KMPX ${head}\nWSWMPX\n\n${line}\n`)).toISOString();
  assert.equal(t('202009', '209 PM CST Mon Feb 20 2023'), '2023-02-20T20:09:00.000Z');
  assert.equal(t('010536', '1136 PM CST Sat Dec 31 2022'), '2023-01-01T05:36:00.000Z');
});

test('UPG with NEW in one bulletin: the Watch goes, the Warning comes', () => {
  const before = eventsAt(minneapolis, local('2023-02-20 14:08'));
  const after = eventsAt(minneapolis, local('2023-02-20 14:09'));
  assert.deepEqual(before.map((e) => [e.name, e.start, e.end]), [['Winter Storm Watch', '2023-02-22T00:00:00Z', '2023-02-24T00:00:00Z']]);
  assert.deepEqual(after.map((e) => [e.name, e.start, e.end]), [['Winter Storm Warning', '2023-02-21T21:00:00Z', '2023-02-24T00:00:00Z']]);
});

test('the quote is short, human and word for word', () => {
  const [e] = eventsAt(minneapolis, local('2023-02-20 14:10'));
  assert.equal(e.quote.headline, 'WINTER STORM WARNING IN EFFECT FROM 3 PM TUESDAY TO 6 PM CST THURSDAY');
  assert.match(e.quote.what, /18 to 22 inches/);
  assert.match(e.quote.impacts, /^Travel could be very difficult to impossible/);
  assert.equal(e.quote.when, 'From 3 PM Tuesday to 6 PM CST Thursday.');
  assert.deepEqual(e.places, ['home', 'clinic']);
});

test('start 000000 keeps the start we knew and EXT changes the end', () => {
  const [e] = eventsAt(minneapolis, local('2023-02-21 20:50'));
  assert.equal(e.action, 'EXT');
  assert.equal(e.start, '2023-02-21T21:00:00Z');
  assert.equal(e.end, '2023-02-23T18:00:00Z');
});

test('start 000000 without an earlier start means "from the issue time"', () => {
  const b = bulletin('202501010000-KBUF-X', ['NYZ010-010600-', '/O.NEW.KBUF.WS.W.0001.000000T0000Z-250102T0000Z/']);
  assert.equal(see([b], 'NYZ010', Date.parse('2025-01-01T01:00Z'))[0].start, '2025-01-01T00:00:00Z');
});

test('end 000000 means until further notice, and stays until it is cancelled', () => {
  const list = [
    bulletin('202501010000-KBUF-X', ['NYZ010-010600-', '/O.NEW.KBUF.WS.W.0001.250101T0000Z-000000T0000Z/']),
    bulletin('202501050000-KBUF-X', ['NYZ010-050600-', '/O.CAN.KBUF.WS.W.0001.000000T0000Z-000000T0000Z/']),
  ];
  assert.equal(see(list, 'NYZ010', Date.parse('2025-01-04T23:59Z'))[0].end, null);
  assert.deepEqual(see(list, 'NYZ010', Date.parse('2025-01-05T00:00Z')), []);
});

test('EXB adds a zone to an old event (Buffalo, 31 Dec 2025)', () => {
  const list = only('202512310');
  const at = Date.parse('2025-12-31T05:45Z');
  const has = (now) => see(list, 'NYZ010', now).some((e) => e.key === 'KBUF.WS.W.0006');
  assert.equal(has(at - 60_000), false);
  assert.equal(has(at), true);
});

test('COR repeats and corrects an event (Buffalo, 7 Feb 2025)', () => {
  const list = history.bulletins.filter((b) => /^202502(06|07)/.test(b.id) && b.id.includes('KBUF'));
  const at = Date.parse('2025-02-07T21:13Z');
  const now = see(list, 'NYZ010', at).filter((e) => e.key === 'KBUF.WW.Y.0013');
  assert.equal(now.length, 1); // one event, not two
  assert.equal(now[0].action, 'COR');
  assert.equal(now[0].end, '2025-02-09T15:00:00Z');
});

test('event numbers are used again every year: an old storm is not mixed with a new one', () => {
  const list = [
    bulletin('202401010000-KBUF-X', ['NYZ010-010600-', '/O.NEW.KBUF.WS.W.0001.240101T0000Z-240102T0000Z/']), // never closed
    bulletin('202501100000-KBUF-X', ['NYZ010-100600-', '/O.EXB.KBUF.WS.W.0001.000000T0000Z-250111T0000Z/']),
  ];
  const [e] = see(list, 'NYZ010', Date.parse('2025-01-10T01:00Z'));
  assert.deepEqual([e.start, e.firstIssued], ['2025-01-10T00:00:00Z', '2025-01-10T00:00:00Z']);
});

test('several segments: each zone gets its own times for the same event', () => {
  const b = bulletin('202501010000-KBUF-X',
    ['NYZ001-010600-', '/O.NEW.KBUF.WS.W.0001.250101T1200Z-250102T0000Z/'],
    ['NYZ010>012-010600-', '/O.NEW.KBUF.WS.W.0001.250101T1800Z-250102T0600Z/']);
  const now = Date.parse('2025-01-01T01:00Z');
  const both = see([b], { home: 'NYZ001', clinic: 'NYZ011' }, now);
  assert.deepEqual(both.map((e) => [e.places[0], e.start]), [['home', '2025-01-01T12:00:00Z'], ['clinic', '2025-01-01T18:00:00Z']]);
});

test('an alert whose end has passed is gone, even without a closing bulletin', () => {
  const b = bulletin('202501010000-KBUF-X', ['NYZ010-010600-', '/O.NEW.KBUF.WS.W.0001.250101T0000Z-250101T1200Z/']);
  assert.equal(see([b], 'NYZ010', Date.parse('2025-01-01T11:59Z')).length, 1);
  assert.equal(see([b], 'NYZ010', Date.parse('2025-01-01T12:00Z')).length, 0);
});

test('replay files give the same alerts as the full history', () => {
  const full = buildLedger(history.bulletins, ['MNZ060', 'NYZ010']);
  for (const r of [minneapolis, buffalo]) {
    for (const now of [r.from, ...r.changes, r.to]) assert.deepEqual(eventsAt(r, now), known(full, r.zones, now));
  }
});

test('a bulletin without any time is an error, not a silent gap', () => {
  assert.throws(() => parseBulletin({ text: 'nothing here' }));
});
