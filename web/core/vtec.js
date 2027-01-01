// Reads National Weather Service (NWS) bulletins and keeps a two-clock record:
// when a hazard applies, and when people were told about it.
import { HOUR, toMs, toIso, addDays } from './time.js';

const PHENOMENA = {
  BZ: 'Blizzard', WS: 'Winter Storm', IS: 'Ice Storm', LE: 'Lake Effect Snow', SQ: 'Snow Squall',
  WW: 'Winter Weather', WC: 'Wind Chill', CW: 'Cold Weather', EC: 'Extreme Cold',
};
const SIGNIFICANCE = { W: 'Warning', A: 'Watch', Y: 'Advisory', S: 'Statement' };
const DAY = 24 * HOUR;
const REMOVES = new Set(['CAN', 'UPG', 'EXP']);
const SETS = new Set(['NEW', 'CON', 'EXT', 'EXA', 'EXB', 'COR']);

/** Rule 1: which alerts count. Everything else, such as extreme cold, is 'other'. */
export function hazardLevel(phenomenon, significance) {
  if (significance === 'W' && ['BZ', 'WS', 'IS', 'LE', 'SQ'].includes(phenomenon)) return 'warning';
  if (significance === 'A' && phenomenon === 'WS') return 'watch';
  if (significance === 'Y' && phenomenon === 'WW') return 'advisory';
  return 'other';
}

/** '230221T2100Z' -> ms. '000000T0000Z' -> null (already started, or no end given). */
export function parseVtecTime(text) {
  if (text === '000000T0000Z') return null;
  const m = /^(\d\d)(\d\d)(\d\d)T(\d\d)(\d\d)Z$/.exec(text);
  return m ? Date.UTC(2000 + +m[1], m[2] - 1, +m[3], +m[4], +m[5]) : NaN;
}

const VTEC = /\/([OTEX])\.(NEW|CON|EXT|EXA|EXB|UPG|CAN|EXP|COR|ROU)\.([A-Z]{4})\.([A-Z]{2})\.([A-Z])\.(\d{4})\.(\d{6}T\d{4}Z)-(\d{6}T\d{4}Z)\//g;

/** All operational VTEC lines in a text. Test and experimental lines are dropped. */
export function parseVtec(text) {
  const out = [];
  for (const m of String(text).matchAll(VTEC)) {
    if (m[1] !== 'O') continue;
    out.push({
      action: m[2], office: m[3], phenomenon: m[4], significance: m[5], number: m[6],
      key: `${m[3]}.${m[4]}.${m[5]}.${m[6]}`,
      name: `${PHENOMENA[m[4]] ?? m[4]} ${SIGNIFICANCE[m[5]] ?? m[5]}`,
      level: hazardLevel(m[4], m[5]),
      start: parseVtecTime(m[7]), end: parseVtecTime(m[8]),
      removes: REMOVES.has(m[2]), sets: SETS.has(m[2]),
    });
  }
  return out;
}

/** 'NYZ001-010>012-PAZ071-221700-' -> ['NYZ001','NYZ010','NYZ011','NYZ012','PAZ071'] */
export function expandUgc(block) {
  const zones = new Set();
  let prefix = null;
  for (const raw of block.replace(/\s/g, '').split('-')) {
    if (!raw || /^\d{6}$/.test(raw)) continue; // the six digits are the lapse time
    const m = /^([A-Z]{2}[CZ])?(\d{3}|ALL)(?:>(\d{3}))?$/.exec(raw);
    if (!m) continue;
    if (m[1]) prefix = m[1];
    if (!prefix) continue;
    if (m[2] === 'ALL') { zones.add(`${prefix}ALL`); continue; }
    for (let n = +m[2]; n <= +(m[3] ?? m[2]); n++) zones.add(prefix + String(n).padStart(3, '0'));
  }
  return [...zones];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Issue time of a bulletin. The WMO header gives day, hour and minute in UTC;
 * the local date line gives month and year.
 */
export function issueTime(text) {
  const head = /^[A-Z]{4}\d{2} [A-Z]{4} (\d\d)(\d\d)(\d\d)/m.exec(text);
  const line = /\b\d{3,4} [AP]M [A-Z]{3,4} [A-Z][a-z]{2} ([A-Z][a-z]{2}) +(\d{1,2}) (\d{4})/.exec(text);
  if (!head || !line) return NaN;
  const local = `${line[3]}-${String(MONTHS.indexOf(line[1]) + 1).padStart(2, '0')}-${line[2].padStart(2, '0')}`;
  for (const shift of [0, 1, -1]) { // the UTC day can be one day off the local day
    const day = addDays(local, shift);
    if (day.slice(8) === head[1]) return Date.parse(`${day}T${head[2]}:${head[3]}:00Z`);
  }
  return NaN;
}

const tidy = (s) => s.replace(/\s+/g, ' ').trim();

/** Short human quote for one event, taken word for word from a bulletin segment. */
export function quoteFrom(body, name) {
  const heads = [...body.matchAll(/^\.\.\.([\s\S]*?)\.\.\.[ \t]*$/gm)].map((m) => tidy(m[1]));
  const headline = heads.find((h) => h.toUpperCase().includes(name.toUpperCase())) ?? null;
  return { headline, ...bullets(body) };
}

/** The WHAT, WHEN and IMPACTS paragraphs. Live alerts use the same layout. */
export function bullets(body) {
  const out = { what: null, when: null, impacts: null };
  for (const m of String(body ?? '').matchAll(/^\* (WHAT|WHEN|IMPACTS)\.\.\.([\s\S]*?)(?=\n\s*\n|\n\* |\n&&|(?![\s\S]))/gm)) {
    out[m[1].toLowerCase()] ??= tidy(m[2]);
  }
  return out;
}

/**
 * One bulletin -> { id, issued, segments:[{ zones, vtec, body }] }.
 * @param {{text:string, id?:string}} bulletin id is the archive's product id;
 *   its first 12 digits are the issue time in UTC.
 */
export function parseBulletin({ text, id = null }) {
  const clean = text.replace(/\r/g, '');
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)-/.exec(id ?? '');
  const issued = m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) : issueTime(clean);
  if (Number.isNaN(issued)) throw new Error(`No issue time in bulletin ${id ?? ''}`);
  const segments = [];
  for (const part of clean.split('$$')) {
    const ugc = /^([A-Z]{2}[CZ](?:\d{3}|ALL)[\dA-Z>\-\n ]*?\d{6}-)[ \t]*$/m.exec(part);
    if (!ugc) continue;
    const body = part.slice(ugc.index + ugc[0].length);
    const vtec = parseVtec(body);
    if (vtec.length) segments.push({ zones: expandUgc(ugc[1]), vtec, body });
  }
  return { id, issued, segments };
}

/**
 * The ledger: every change, by zone, in the order people were told.
 * Returns { zones: { MNZ060: [entry, ...] }, bulletins: n }.
 */
export function buildLedger(bulletins, onlyZones = null) {
  const wanted = onlyZones && new Set(onlyZones);
  const parsed = bulletins.map(parseBulletin).sort((a, b) => a.issued - b.issued); // stable: a correction stays after its original
  const zones = {};
  for (const b of parsed) {
    for (const s of b.segments) {
      for (const zone of s.zones) {
        if (wanted && !wanted.has(zone)) continue;
        for (const v of s.vtec) {
          (zones[zone] ??= []).push({ issued: b.issued, id: b.id, v, body: s.body });
        }
      }
    }
  }
  return { zones, bulletins: parsed.length };
}

/**
 * What had been said about these zones by `now`. Never reads a bulletin issued later.
 * zones: 'MNZ060', or ['MNZ060'], or { home:'MNZ060', clinic:'MNZ062' }.
 * Returns the list of events in the shape that rules.js and live.js share.
 */
export function known(ledger, zones, now) {
  const limit = toMs(now);
  if (Number.isNaN(limit)) return []; // no clock: nothing is known, and decide() says so
  const places = new Map(); // zone -> ['home','clinic']
  const pairs = typeof zones === 'string' ? [[null, zones]]
    : Array.isArray(zones) ? zones.map((z) => [null, z]) : Object.entries(zones);
  for (const [place, zone] of pairs) {
    if (!places.has(zone)) places.set(zone, []);
    if (place) places.get(zone).push(place);
  }
  const out = [];
  for (const [zone, where] of places) {
    const state = new Map();
    for (const e of ledger.zones[zone] ?? []) {
      if (e.issued > limit) break;
      const { v } = e;
      if (v.removes) { state.delete(v.key); continue; }
      if (!v.sets) continue; // ROU carries no change
      let old = state.get(v.key);
      // Event numbers start again every year: last year's storm is not this one.
      if (old && ((old.end !== null && old.end < e.issued - DAY) || old.e.issued < e.issued - 30 * DAY)) old = undefined;
      // Start '000000' means already in effect: keep the start we knew, if it has passed.
      const start = v.start ?? Math.min(old ? old.start : e.issued, e.issued);
      state.set(v.key, { e, start, end: v.end, firstIssued: old ? old.firstIssued : e.issued });
    }
    for (const { e, start, end, firstIssued } of state.values()) {
      if (end !== null && end <= limit) continue; // over, even if no bulletin said so
      out.push(makeEvent({ v: e.v, zone, places: where, start, end, issued: e.issued, firstIssued, source: e.id, quote: quoteOf(e) }));
    }
  }
  return out;
}

const quotes = new WeakMap(); // one quote per ledger entry, made only when needed
function quoteOf(entry) {
  if (!quotes.has(entry)) quotes.set(entry, quoteFrom(entry.body, entry.v.name));
  return quotes.get(entry);
}

/** The one event shape used by the whole app. Times are ISO strings in UTC. */
export function makeEvent({ v, zone, places, start, end, issued, firstIssued, source, quote }) {
  return {
    key: v.key, zone, places, name: v.name, level: v.level, action: v.action,
    start: toIso(start), end: end === null ? null : toIso(end), // null = until further notice
    issued: toIso(issued), firstIssued: toIso(firstIssued ?? issued), source, quote,
  };
}

/** Times at which something changed for these zones: stops for a replay slider. */
export function changes(ledger, zones) {
  const list = typeof zones === 'string' ? [zones] : Object.values(zones);
  return [...new Set(list.flatMap((z) => (ledger.zones[z] ?? []).map((e) => e.issued)))]
    .sort((a, b) => a - b).map(toIso);
}
