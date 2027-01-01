// Time helpers. Everything is computed in a named IANA time zone with Intl,
// so the result does not depend on the zone of the phone.
// Instants are numbers (ms since 1970 UTC). Calendar days are 'YYYY-MM-DD'.

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const formatters = new Map();
function formatter(timeZone) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Accepts a number, a Date or an ISO string with a zone. Returns ms, or NaN. */
export function toMs(value) {
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  return typeof value === 'string' ? Date.parse(value) : NaN;
}

/** ms -> '2023-02-20T20:09:00Z' */
export const toIso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');

const QUARTER = 15 * MINUTE;
const offsets = new Map(); // small memory: Intl is slow, and offsets only change on a quarter hour

/** How far the zone's wall clock is ahead of UTC at this instant, in ms. */
export function zoneOffset(ms, timeZone) {
  const start = Math.floor(ms / QUARTER) * QUARTER;
  const id = `${start} ${timeZone}`;
  let offset = offsets.get(id);
  if (offset === undefined) {
    const p = {};
    for (const { type, value } of formatter(timeZone).formatToParts(start)) p[type] = value;
    offset = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`) - start;
    if (offsets.size > 20_000) offsets.clear();
    offsets.set(id, offset);
  }
  return offset;
}

/** Wall clock in the zone: { date:'2023-02-20', time:'14:09' } */
export function wallClock(ms, timeZone) {
  const local = new Date(ms + zoneOffset(ms, timeZone)).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

/**
 * Wall clock -> instant. Daylight saving: a time that happens twice gives the
 * first one; a time that is skipped moves forward by the size of the gap.
 */
export function zonedToMs(date, time, timeZone) {
  const wall = Date.parse(`${date}T${time}:00Z`);
  if (Number.isNaN(wall)) return NaN;
  const before = zoneOffset(wall - 24 * HOUR, timeZone);
  const after = zoneOffset(wall + 24 * HOUR, timeZone);
  for (const offset of [before, after]) {
    const ms = wall - offset;
    if (zoneOffset(ms, timeZone) === offset) return ms;
  }
  return wall - before;
}

export const addDays = (date, n) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 24 * HOUR).toISOString().slice(0, 10);

/** 0 = Sunday ... 6 = Saturday */
export const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
export const dayKey = (date) => DAY_KEYS[weekday(date)];
export const dayName = (date) => DAY_NAMES[weekday(date)];

/** '15:00' -> '3 pm', '16:30' -> '4:30 pm' */
export function sayTime(time) {
  const [h, m] = time.split(':').map(Number);
  if (m === 0 && h === 12) return 'noon';
  if (m === 0 && h === 0) return 'midnight';
  return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'am' : 'pm'}`;
}
