import { readFileSync } from 'node:fs';
import { buildLedger, known } from '../web/core/vtec.js';
import { decide } from '../web/core/rules.js';
import { dataOk } from '../web/core/live.js';
import { zonedToMs, toIso } from '../web/core/time.js';
import { answerText, buildScript } from '../web/core/script.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
export const minneapolis = read('../web/replay/minneapolis-2023-02.json');
export const buffalo = read('../web/replay/buffalo-2022-12.json');
export const liveAlert = () => read('./fixtures/live-winter-storm.json');

export const CHICAGO = 'America/Chicago';
export const local = (text, tz = CHICAGO) => zonedToMs(...text.split(' '), tz);

const ledgers = new Map();
export function eventsAt(replay, now) {
  if (!ledgers.has(replay)) ledgers.set(replay, buildLedger(replay.bulletins));
  return known(ledgers.get(replay), replay.zones, now);
}

/** Decision in a replay at a local time. Extra input replaces the defaults. */
export function at(replay, text, extra = {}) {
  const now = local(text, replay.timeZone);
  return decide({ now, timeZone: replay.timeZone, plan: replay.plan, events: eventsAt(replay, now), dataState: dataOk(now), ...extra });
}

/** A made-up alert, for cases that the saved storms do not contain. */
export function alert(level, start, end, more = {}) {
  const name = { warning: 'Winter Storm Warning', watch: 'Winter Storm Watch', advisory: 'Winter Weather Advisory', other: 'Extreme Cold Warning' }[level];
  const iso = (t) => t && toIso(local(t));
  return {
    key: `TEST.${name}`, zone: 'TEST', places: ['home'], name, level, action: 'NEW', start: iso(start), end: iso(end),
    issued: '2023-02-01T00:00:00Z', firstIssued: '2023-02-01T00:00:00Z', source: null, quote: { headline: name, what: null, when: null, impacts: null }, ...more,
  };
}

/** Decision for the demo patient with made-up alerts. */
export function when(text, events, extra = {}) {
  const now = local(text);
  return decide({ now, timeZone: CHICAGO, plan: minneapolis.plan, events, dataState: dataOk(now), ...extra });
}

/** Every sentence that a person could see or say for this decision. */
export function allWords(d) {
  const a = answerText(d); const s = buildScript(d);
  return [a.headline, a.detail, ...(s ? [s.text, s.message, ...s.extra] : [])].join(' ');
}
