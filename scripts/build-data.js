// Turns the downloaded archive files into the two kinds of data in this repository:
//   data/history.json.gz   every bulletin, complete and unchanged, for the simulation and tests
//   web/replay/*.json      the bulletins of two storms, cut to the demo zone, for the page
// Usage: node scripts/build-data.js <cache folder of fetch-history.js>
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { CITIES } from '../sim/settings.js';
import { buildLedger, known, parseBulletin, changes } from '../web/core/vtec.js';
import { zonedToMs, toIso, toMs } from '../web/core/time.js';

const folder = process.argv[2];
if (!folder) throw new Error('Give the cache folder');
const root = new URL('../', import.meta.url);
const SOURCE = 'National Weather Service bulletins, from the Iowa Environmental Mesonet archive (iem.weather.im/json/vtec_event.py)';

const texts = new Map();
const squalls = [];
for (const file of readdirSync(folder).sort()) {
  const json = JSON.parse(readFileSync(join(folder, file), 'utf8'));
  if (file.startsWith('list_')) {
    for (const e of json.events.filter((x) => x.phenomena === 'SQ')) {
      const id = e.product_id;
      const issued = `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}T${id.slice(8, 10)}:${id.slice(10, 12)}:00Z`;
      squalls.push({ county: e.ugc, id, issued, start: e.issue, end: e.expire });
    }
    continue;
  }
  if (!json.event_exists) throw new Error(`Empty event ${file}`);
  for (const r of [json.report, ...json.svs]) texts.set(r.product_id, r.text);
}
const bulletins = [...texts].map(([id, text]) => ({ id, text })).sort((a, b) => (a.id < b.id ? -1 : 1));
const history = { source: SOURCE, note: 'Snow squall warnings are issued for counties; only their times are listed here.', bulletins, squalls };
mkdirSync(new URL('data/', root), { recursive: true });
writeFileSync(new URL('data/history.json.gz', root), gzipSync(JSON.stringify(history), { level: 9 }));
console.log(`data/history.json.gz: ${bulletins.length} bulletins, ${squalls.length} squall warnings`);

// ---------- replays ----------

const weekdays = (trip) => Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri'].map((d) => [d, trip]));
const fictional = (city, lat, lon, area, trip, lastTreatment, closedDays = []) => ({
  home: { label: `${city} (fictional home)`, lat, lon }, clinic: { label: `${city} (fictional clinic)`, lat, lon },
  treatmentDays: ['mon', 'tue', 'wed', 'thu', 'fri'], trips: weekdays(trip), lastTreatment,
  desk: { open: '08:00', close: '16:30', days: ['mon', 'tue', 'wed', 'thu', 'fri'] },
  deskPhone: `${area}-555-0142`, afterHoursPhone: `${area}-555-0199`, onceDaily: true, closedDays,
});

const REPLAYS = [
  {
    id: 'minneapolis-2023-02', title: 'Minneapolis, 19 to 23 February 2023', city: 'minneapolis', from: '2023-02-19', to: '2023-02-23',
    note: '20 February 2023 was Presidents\' Day. The patient and the clinic are fictional, and this clinic is open that day. The alerts are real.',
    plan: fictional('Minneapolis', 44.98, -93.27, '612', { leave: '13:00', appointment: '14:00', home: '15:30' }, '2023-03-10'),
    stops: [['2023-02-19', '14:31'], ['2023-02-20', '14:08'], ['2023-02-20', '14:10'], ['2023-02-21', '07:00'], ['2023-02-21', '09:00'], ['2023-02-23', '12:30']],
  },
  {
    id: 'buffalo-2022-12', title: 'Buffalo, 20 to 25 December 2022', city: 'buffalo', from: '2022-12-20', to: '2022-12-25',
    note: 'The patient and the clinic are fictional. The alerts are real.',
    plan: fictional('Buffalo', 42.89, -78.88, '716', { leave: '09:00', appointment: '10:00', home: '11:30' }, '2023-01-13', ['2022-12-26', '2023-01-02']),
    stops: [['2022-12-20', '14:00'], ['2022-12-20', '14:30'], ['2022-12-22', '09:00'], ['2022-12-23', '07:00'], ['2022-12-23', '08:15']],
  },
];

/** Keeps the top of the bulletin and the segments for our zone, word for word. */
function cut(bulletin, zone) {
  const parts = bulletin.text.replace(/\r/g, '').split('$$');
  const ugcLine = /^[A-Z]{2}[CZ]\d{3}[\dA-Z>\-\n ]*?\d{6}-[ \t]*$/m;
  const at = parts[0].search(ugcLine);
  const top = parts[0].slice(0, at);
  const kept = [parts[0].slice(at), ...parts.slice(1)].filter((p) =>
    parseBulletin({ id: bulletin.id, text: `${top}${p}$$` }).segments.some((s) => s.zones.includes(zone)));
  return { id: bulletin.id, text: `${top}${kept.map((p) => `${p.replace(/^\n+/, '')}$$\n\n`).join('')}` };
}

mkdirSync(new URL('web/replay/', root), { recursive: true });
for (const r of REPLAYS) {
  const { zone, timeZone } = CITIES.find((c) => c.id === r.city);
  const from = zonedToMs(r.from, '00:00', timeZone);
  const to = zonedToMs(r.to, '23:59', timeZone);
  const ours = bulletins.filter((b) => parseBulletin(b).segments.some((s) => s.zones.includes(zone)));
  // Alerts that were already out when the replay starts are needed too.
  const before = new Set(known(buildLedger(ours, [zone]), zone, from).map((e) => e.source));
  const used = ours.filter((b) => { const t = parseBulletin(b).issued; return before.has(b.id) || (t >= from && t <= to); }).map((b) => cut(b, zone));
  const out = {
    id: r.id, title: r.title, note: r.note, source: SOURCE, cut: 'Parts of each bulletin for other areas are removed. The rest is unchanged.',
    timeZone, zones: { home: zone, clinic: zone }, from: toIso(from), to: toIso(to),
    stops: r.stops.map(([d, t]) => toIso(zonedToMs(d, t, timeZone))),
    changes: changes(buildLedger(used, [zone]), zone).filter((t) => toMs(t) >= from), plan: r.plan, bulletins: used,
  };
  const text = JSON.stringify(out);
  writeFileSync(new URL(`web/replay/${r.id}.json`, root), text);
  console.log(`web/replay/${r.id}.json: ${used.length} bulletins, ${Math.round(text.length / 1024)} KB`);
}
