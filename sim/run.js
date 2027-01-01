// Runs the simulation, prints the tables and writes web/results.json.
// All choices (cities, winters, session times, holidays) are in sim/settings.js.
import { writeFileSync } from 'node:fs';
import { loadHistory, results } from './simulate.js';

const r = results(loadHistory());
writeFileSync(new URL('../web/results.json', import.meta.url), `${JSON.stringify(r, null, 1)}\n`);

const ROWS = [
  ['All made-up sessions', (x) => x.all],
  ['Inside a warning when leaving home', (x) => x.inWarning],
  ['  caught at the desk check', (x) => x.caughtAtDeskCheck],
  ['  caught by end of previous session', (x) => x.caughtByPreviousSession],
  ['  known by 6 am the same day', (x) => x.knownAtSix],
  ['  missed at the desk check', (x) => x.missed],
  ['    nothing was out yet', (x) => x.missedNothingOut],
  ['    only an advisory was out', (x) => x.missedOnlyAdvisory],
  ['    first day after weekend or holiday', (x) => x.missedAfterGap],
  ['    out at 4 pm on the day before', (x) => x.missedButOutTheDayBefore],
  ['Flagged at the desk check', (x) => x.flagged],
  ['  ended as a warning', (x) => x.flaggedEndedAsWarning],
  ['  ended as an advisory', (x) => x.flaggedEndedAsAdvisory],
  ['  ended with neither (unneeded)', (x) => x.unneeded],
  ['  with a limit sentence', (x) => x.flaggedWithLimit],
  ['  a clear hour existed that day', (x) => x.clearTimeExisted],
  ['If advisories asked too: extra flags', (x) => x.ifAdvisoryAlsoAsked.extraFlags],
  ['  extra sessions caught', (x) => x.ifAdvisoryAlsoAsked.extraCaught],
  ['Warning issued only after leaving', (x) => x.warningIssuedOnTheWay],
  ['Snow squall warning when leaving', (x) => x.snowSquall.inForceWhenLeaving],
  ['  or issued during the trip', (x) => x.snowSquall.inForceOrIssuedOnTheWay],
];

function table(title, { total, cities }) {
  const cell = (c) => `${c.sessions} / ${c.cityDays}`.padStart(13);
  console.log(`\n${title}   (sessions / city-days)`);
  console.log(' '.repeat(38) + [...cities.map((c) => c.name), 'Total'].map((n) => n.padStart(13)).join(''));
  for (const [name, pick] of ROWS) console.log(name.padEnd(38) + [...cities, total].map((c) => cell(pick(c))).join(''));
}
table('Main table', r);
table('Without the other federal holidays', r.withoutOtherFederalHolidays);

console.log('\nMissed at the desk check:');
for (const d of r.missedDays) console.log(`  ${d.date} ${d.city.padEnd(13)}${d.sessions.map((s) => `${s.at} (${s.outAtDeskCheck}${s.knownAtSix ? '' : ', not at 6 am'})`).join(', ')}`);
console.log('\nUnneeded flags:');
for (const d of r.unneededDays) console.log(`  ${d.date} ${d.city.padEnd(13)}${d.sessions.map((s) => `${s.at} (${s.flaggedFor})`).join(', ')}`);
