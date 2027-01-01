// Live alerts from api.weather.gov, turned into the same event shape as the archive.
import { toMs, toIso } from './time.js';
import { parseVtec, hazardLevel, makeEvent, bullets } from './vtec.js';

export const API = 'https://api.weather.gov';
export const FALLBACK_PAGE = 'https://www.weather.gov/';

/** Two decimals, about 1 km: enough for a forecast zone, and less exact than a home address. */
const round = (x) => Number(x).toFixed(2);
export const alertsUrl = ({ lat, lon }) => `${API}/alerts/active?point=${round(lat)},${round(lon)}`;

// Used only when an alert has no VTEC line.
const BY_NAME = {
  'Blizzard Warning': ['BZ', 'W'], 'Winter Storm Warning': ['WS', 'W'], 'Ice Storm Warning': ['IS', 'W'],
  'Lake Effect Snow Warning': ['LE', 'W'], 'Snow Squall Warning': ['SQ', 'W'],
  'Winter Storm Watch': ['WS', 'A'], 'Winter Weather Advisory': ['WW', 'Y'],
};

const NOT_REAL = new Set(['Test', 'Exercise', 'System', 'Draft']);

const firstNumber = (...values) => values.find((v) => typeof v === 'number' && !Number.isNaN(v));
const time = (text) => (text ? toMs(text) : NaN);

/**
 * Response of /alerts/active?point= -> events.
 * The end of the hazard is `ends`, then the VTEC end. `expires` is only the time when the
 * bulletin lapses, so it is never used for a storm. No end at all means "until further notice".
 */
export function eventsFromAlerts(json, { place = null } = {}) {
  if (json?.type !== 'FeatureCollection' || !Array.isArray(json.features)) throw new Error('Not an alert list');
  const latest = new Map();
  const removed = new Map(); // key -> when it was cancelled, expired or upgraded
  for (const feature of json.features) {
    const p = feature?.properties;
    if (!p) throw new Error('Unreadable alert'); // it could be a warning: a failure, not a hidden alert
    if (NOT_REAL.has(p.status)) continue;
    const sent = firstNumber(time(p.sent), time(p.effective));
    if (sent === undefined) throw new Error('Alert without an issue time'); // better a failure than a hidden alert
    const codes = (p.parameters?.VTEC ?? []).flatMap(parseVtec);
    const gone = codes.filter((v) => v.removes || p.messageType === 'Cancel');
    for (const v of gone) removed.set(v.key, Math.max(sent, removed.get(v.key) ?? 0));
    if (p.messageType === 'Cancel') continue;
    const lines = codes.filter((v) => v.sets);
    if (codes.length && !lines.length) continue; // cancelled, expired or upgraded away
    if (!codes.length && !p.event) throw new Error('Alert without a name');
    const [phenomenon, significance] = BY_NAME[p.event] ?? [];
    const plain = { key: p.id, name: p.event, level: hazardLevel(phenomenon, significance), action: null, start: null, end: null };
    for (const v of lines.length ? lines : [plain]) {
      // With several lines in one alert, onset and ends may belong to another line.
      const own = lines.length < 2;
      const start = own ? firstNumber(time(p.onset), v.start, sent) : firstNumber(v.start, time(p.onset), sent);
      let end = own ? firstNumber(time(p.ends), v.end) ?? null : v.end;
      // A statement without any hazard time, outside our rules, is only listed while it is valid.
      if (end === null && !lines.length && v.level === 'other') end = firstNumber(time(p.expires)) ?? null;
      const name = v.level === 'other' && own && p.event ? p.event : v.name; // 'High Wind Warning', not 'HW Warning'
      const old = latest.get(v.key);
      if (old && toMs(old.issued) > sent) continue;
      latest.set(v.key, makeEvent({
        v: { ...v, name }, zone: p.geocode?.UGC?.[0] ?? null, places: place ? [place] : [],
        start, end, issued: sent, source: p.id ?? null,
        quote: { headline: p.parameters?.NWSheadline?.[0] ?? p.headline ?? null, ...bullets(p.description) },
      }));
    }
  }
  return [...latest.values()].filter((e) => !(removed.get(e.key) > toMs(e.issued)));
}

/** Explicit states of the data. Anything but OK must never look like "no alert". */
export const dataOk = (fetchedAt) => ({ status: 'OK', fetchedAt: toIso(toMs(fetchedAt)), reason: null });
export const dataFailed = (reason = 'FETCH_FAILED', fetchedAt = null) => ({ status: 'FAILED', fetchedAt, reason });

/**
 * Asks for both points (rule 11). Both must succeed, or the whole check has failed.
 * `fetchFn` is passed in, so that this file can be tested without a network.
 * Returns { events, dataState }.
 */
export async function checkPoints({ home, clinic, fetchFn, now = Date.now, timeoutMs = 15_000 }) {
  const startedAt = now(); // the older moment: data are never shown as fresher than they are
  try {
    const urls = new Map(); // one request when both points round to the same place
    for (const [place, point] of Object.entries({ home, clinic })) {
      if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lon)) return { events: [], dataState: dataFailed('NO_PLACE') };
      const url = alertsUrl(point);
      urls.set(url, [...(urls.get(url) ?? []), place]);
    }
    const lists = await Promise.all([...urls].map(async ([url, places]) => {
      const response = await fetchFn(url, { headers: { Accept: 'application/geo+json' }, cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
      // 400 means the point is outside the area that this service covers.
      if (!response.ok) throw Object.assign(new Error('HTTP'), { reason: response.status === 400 ? 'OUTSIDE_AREA' : 'FETCH_FAILED' });
      return eventsFromAlerts(await response.json()).map((e) => ({ ...e, places }));
    }));
    return { events: lists.flat(), dataState: dataOk(startedAt) };
  } catch (error) {
    return { events: [], dataState: dataFailed(error.reason ?? 'FETCH_FAILED') };
  }
}

/** For a replay: data exist only inside the saved period. */
export function replayDataState(replay, now) {
  const ms = toMs(now);
  return ms >= toMs(replay.from) && ms <= toMs(replay.to) ? dataOk(ms) : dataFailed('OUTSIDE_REPLAY');
}
