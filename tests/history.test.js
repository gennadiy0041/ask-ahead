// Properties that must hold over the whole saved history: 4 winters, 4 cities.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildLedger, known, parseBulletin, issueTime, changes } from '../web/core/vtec.js';
import { decide, exposure } from '../web/core/rules.js';
import { dataOk } from '../web/core/live.js';
import { toMs, HOUR, sayTime, wallClock } from '../web/core/time.js';
import { loadHistory, results } from '../sim/simulate.js';
import { CITIES } from '../sim/settings.js';
import { minneapolis, allWords } from './helpers.js';

const history = loadHistory();
const zones = CITIES.map((c) => c.zone);
const ledger = buildLedger(history.bulletins, zones);

// A small fixed random generator, so that a failure can be repeated.
function random(seed) { let s = seed; return () => { s = (s * 48271) % 2147483647; return s / 2147483647; }; }

test('every bulletin is read: issue time, and every alert line', () => {
  for (const b of history.bulletins) {
    const p = parseBulletin(b);
    assert.equal(issueTime(b.text), p.issued, b.id); // the text and the archive agree
    const inText = (b.text.match(/^\/O\.[A-Z]{3}\./gm) ?? []).length;
    assert.equal(p.segments.reduce((n, s) => n + s.vtec.length, 0), inText, b.id);
    for (const s of p.segments) {
      assert.ok(s.zones.length, b.id);
      for (const v of s.vtec) assert.ok(!Number.isNaN(v.start) && !Number.isNaN(v.end), b.id);
    }
  }
});

test('no bulletin from the future is ever used', () => {
  const rnd = random(7);
  const all = zones.flatMap((z) => changes(ledger, z).map((t) => [z, toMs(t)]));
  for (let i = 0; i < 400; i++) {
    const [zone, t] = all[Math.floor(rnd() * all.length)];
    const now = t + Math.floor((rnd() - 0.5) * 24) * HOUR - Math.floor(rnd() * 2); // often just before a bulletin
    // Only bulletins of the last 30 days are needed to check this; the cut-off is what matters.
    const past = history.bulletins.filter((b) => { const x = parseId(b.id); return x <= now && x > now - 30 * 24 * HOUR; });
    const seen = known(ledger, zone, now);
    assert.deepEqual(seen, known(buildLedger(past, [zone]), zone, now));
    for (const e of seen) assert.ok(toMs(e.issued) <= now && toMs(e.firstIssued) <= toMs(e.issued));
  }
});
const parseId = (id) => Date.UTC(id.slice(0, 4), id.slice(4, 6) - 1, id.slice(6, 8), id.slice(8, 10), id.slice(10, 12));

test('every known alert is sound and has a quote from its own bulletin', () => {
  const texts = new Map(history.bulletins.map((b) => [b.id, b.text.replace(/\s+/g, ' ')]));
  let n = 0;
  for (const zone of zones) {
    for (const now of changes(ledger, zone)) {
      const events = known(ledger, zone, now);
      assert.equal(new Set(events.map((e) => e.key)).size, events.length);
      for (const e of events) {
        assert.ok(e.end === null || toMs(e.end) > toMs(now));
        assert.ok(e.end === null || toMs(e.end) > toMs(e.start), e.source);
        for (const k of ['headline', 'what', 'when', 'impacts']) assert.ok(texts.get(e.source).includes(e.quote[k]), `${e.source} ${k}`);
        assert.ok(e.quote.headline.toUpperCase().includes(e.name.toUpperCase()));
        n++;
      }
    }
  }
  assert.ok(n > 500);
});

test('at every change in four winters the decision keeps its promises', () => {
  const states = {};
  for (const { zone, timeZone } of CITIES) {
    for (const t of changes(ledger, zone)) {
      for (const now of [toMs(t), toMs(t) + 5 * HOUR]) {
        const events = known(ledger, { home: zone, clinic: zone }, now);
        const plan = { ...minneapolis.plan, lastTreatment: null };
        const d = decide({ now, timeZone, plan, events, dataState: dataOk(now) });
        states[d.state] = (states[d.state] ?? 0) + 1;
        const levels = d.allTrips.map((x) => exposure(x, events, now).level);
        const asks = ['ASK_NOW', 'ASK_TODAY', 'MORNING'].includes(d.state);
        // A warning or watch on a trip always asks. An advisory or nothing never does.
        assert.equal(asks, levels.includes('warning') || levels.includes('watch'));
        assert.equal(d.state === 'ASK_TODAY', levels.includes('watch') && !levels.includes('warning'));
        if (d.state === 'NOTHING') assert.ok(levels.every((l) => l === 'none'));
        if (asks) assert.ok(d.quote.headline && d.trips.length === levels.filter((l) => l === 'warning' || l === 'watch').length);

        const text = allWords(d);
        assert.doesNotMatch(text, /safe to (travel|drive|go)|\bis safe\b|undefined|null|NaN|\bskip\b|do not travel/i);
        // No proposed time: each time in the words is the patient's own, the desk's, an alert's or the next check.
        const allowed = new Set([plan.desk.open, plan.desk.close, d.nextCheck.time, ...d.allTrips.map((x) => x.appointment),
          ...events.flatMap((e) => [e.start, e.end]).filter(Boolean).map((x) => wallClock(toMs(x), timeZone).time)].map(sayTime));
        for (const [time] of text.matchAll(/\b\d{1,2}(:\d\d)? [ap]m\b/g)) assert.ok(allowed.has(time), `${time} in: ${text}`);

        // The same moment with failed data never looks calm.
        const failed = decide({ now, timeZone, plan, events, dataState: { status: 'FAILED', fetchedAt: null } });
        assert.equal(failed.state, 'UNKNOWN');
        assert.doesNotMatch(allWords(failed), /no winter storm alert/i);
      }
    }
  }
  for (const s of ['ASK_NOW', 'ASK_TODAY', 'MORNING', 'ADVISORY', 'NOTHING']) assert.ok(states[s] > 0, s);
});

test('web/results.json is exactly what the simulation gives', () => {
  const saved = JSON.parse(readFileSync(new URL('../web/results.json', import.meta.url), 'utf8'));
  assert.deepEqual(JSON.parse(JSON.stringify(results(history))), saved);
  const t = saved.total;
  assert.equal(t.caughtAtDeskCheck.sessions + t.missed.sessions, t.inWarning.sessions);
  assert.equal(t.missedNothingOut.sessions + t.missedOnlyAdvisory.sessions, t.missed.sessions);
  assert.equal(t.flaggedEndedAsWarning.sessions + t.flaggedEndedAsAdvisory.sessions + t.unneeded.sessions, t.flagged.sessions);
  for (const key of ['inWarning', 'flagged']) assert.equal(saved.cities.reduce((n, c) => n + c[key].sessions, 0), t[key].sessions);
});
