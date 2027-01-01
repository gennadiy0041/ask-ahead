// All choices of the simulation, in one place.

export const CITIES = [
  { id: 'philadelphia', name: 'Philadelphia', zone: 'PAZ071', county: 'PAC101', timeZone: 'America/New_York' },
  { id: 'buffalo', name: 'Buffalo', zone: 'NYZ010', county: 'NYC029', timeZone: 'America/New_York' },
  { id: 'minneapolis', name: 'Minneapolis', zone: 'MNZ060', county: 'MNC053', timeZone: 'America/Chicago' },
  { id: 'boston', name: 'Boston', zone: 'MAZ015', county: 'MAC025', timeZone: 'America/New_York' },
];

export const WINTERS = [2022, 2023, 2024, 2025]; // the year in which each winter starts
export const SEASON = { from: '11-01', to: '03-31' };

// Made-up sessions: five start times on every working day.
export const APPOINTMENTS = ['08:00', '10:00', '12:00', '14:00', '16:00'];
export const LEAVE_BEFORE_MINUTES = 60;
export const HOME_AFTER_MINUTES = 90;

export const DESK = { open: '08:00', close: '16:30' };
export const DESK_CHECK = '16:00'; // on the working day before
export const MORNING_CHECK = '06:00'; // on the day of the session
export const PREVIOUS_SESSION_MINUTES = 15; // the patient is still at the clinic 15 min after the previous start

// Days without sessions. Christmas and New Year on a Sunday move to Monday.
export const CLOSED_DAYS = [
  '2022-11-24', '2022-12-26', '2023-01-02',
  '2023-11-23', '2023-12-25', '2024-01-01',
  '2024-11-28', '2024-12-25', '2025-01-01',
  '2025-11-27', '2025-12-25', '2026-01-01',
];

// Decision: on the other federal holidays the main table counts sessions as usual, because we
// found no rule that treatment stops on them. The run prints a second table without these days.
export const OTHER_FEDERAL_HOLIDAYS = [
  '2022-11-11', '2023-01-16', '2023-02-20', // Veterans Day, Martin Luther King Jr. Day, Presidents' Day
  '2023-11-10', '2024-01-15', '2024-02-19', // Veterans Day 2023 is a Saturday: observed on Friday
  '2024-11-11', '2025-01-20', '2025-02-17',
  '2025-11-11', '2026-01-19', '2026-02-16',
];
