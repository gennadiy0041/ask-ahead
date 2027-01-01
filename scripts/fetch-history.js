// Downloads the winter storm history of the four cities from the Iowa Environmental Mesonet
// archive of NWS bulletins. No key. One request at a time, with a pause, and files that are
// already in the folder are not downloaded again.
// Usage: node scripts/fetch-history.js <cache folder>
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CITIES } from '../sim/settings.js';

const folder = process.argv[2];
if (!folder) throw new Error('Give a cache folder');
mkdirSync(folder, { recursive: true });

const API = 'https://iem.weather.im/json';
const WINTER = new Set(['BZ', 'WS', 'WW', 'LE', 'IS']);
const office = (wfo) => (wfo.length === 4 ? wfo : `K${wfo}`);

async function get(file, url) {
  const path = join(folder, file);
  if (!existsSync(path)) {
    const response = await fetch(url, { headers: { 'User-Agent': 'research-script' } });
    if (!response.ok) throw new Error(`${response.status} ${url}`);
    writeFileSync(path, await response.text());
    await new Promise((done) => setTimeout(done, 500));
  }
  return JSON.parse(readFileSync(path, 'utf8'));
}

const seen = new Set();
for (const { zone, county } of CITIES) {
  const lists = {};
  // Snow squall warnings are issued for counties, all other winter alerts for forecast zones.
  for (const ugc of [zone, county]) {
    lists[ugc] = await get(`list_${ugc}.json`, `${API}/vtec_events_byugc.py?ugc=${ugc}&sdate=2022-10-15&edate=2026-04-15`);
  }
  for (const e of lists[zone].events.filter((x) => WINTER.has(x.phenomena))) {
    const year = /year=(\d{4})/.exec(e.url)[1];
    const name = `${office(e.wfo)}_${year}_${e.phenomena}_${e.significance}_${e.eventid}`;
    await get(`${name}.json`, `${API}/vtec_event.py?wfo=${office(e.wfo)}&year=${year}&phenomena=${e.phenomena}&significance=${e.significance}&etn=${e.eventid}`);
    seen.add(name);
  }
}
console.log(`${seen.size} alert files in the cache`);
