// The plan: filled in once, at home, then kept on this device.
import { h } from './dom.js';
import { findZip } from './places.js';
import { planProblems } from './core/rules.js';
import { dayName, addDays, weekday } from './core/time.js';

const DAYS = [['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri']];
const FULL = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday' };

export function setupScreen({ plan, timeZone, onSave, onErase }) {
  const first = plan?.trips?.[plan.treatmentDays[0]] ?? { leave: '', appointment: '', home: '' };
  const v = {
    home: plan?.home ?? null, clinic: plan?.clinic ?? null, timeZone,
    days: new Set(plan?.treatmentDays ?? DAYS.map((d) => d[0])),
    each: !!plan && plan.treatmentDays.some((d) => JSON.stringify(plan.trips[d]) !== JSON.stringify(first)),
    same: { ...first }, trips: Object.fromEntries(DAYS.map(([d]) => [d, { ...(plan?.trips?.[d] ?? first) }])),
    desk: { open: plan?.desk.open ?? '', close: plan?.desk.close ?? '' },
    deskPhone: plan?.deskPhone ?? '', afterHoursPhone: plan?.afterHoursPhone ?? '', lastTreatment: plan?.lastTreatment ?? '',
    onceDaily: plan ? plan.onceDaily : null, closed: [...(plan?.closedDays ?? usualHolidays())],
  };

  const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), hint ? h('small', {}, hint) : null, input);
  const time = (label, obj, key) => field(label, h('input', { type: 'time', value: obj[key], required: true, oninput: (e) => { obj[key] = e.target.value; } }));

  function zip(label, key, hint) {
    const note = h('p', { class: 'found', role: 'status' }, v[key] ? v[key].label : '');
    let turn = 0;
    const look = async (text) => {
      const mine = ++turn;
      v[key] = null;
      if (!/^\d{5}$/.test(text)) { note.textContent = ''; return; }
      note.textContent = 'Looking…';
      try {
        const place = await findZip(text);
        if (mine !== turn) return;
        v[key] = place;
        note.textContent = place ? place.label : 'I cannot find this ZIP code. Try the one next to it.';
      } catch { if (mine === turn) note.textContent = 'The place search did not answer. Try again in a minute.'; }
    };
    const input = h('input', { inputmode: 'numeric', autocomplete: 'postal-code', maxlength: '5', pattern: '\\d{5}', value: v[key]?.zip ?? '', oninput: (e) => look(e.target.value.trim()) });
    return h('div', {}, field(label, input, hint), note);
  }

  const times = h('div');
  const drawTimes = () => times.replaceChildren(...(v.each
    ? DAYS.filter(([d]) => v.days.has(d)).map(([d]) => h('fieldset', {}, h('legend', {}, FULL[d]), h('div', { class: 'three' }, time('I leave home', v.trips[d], 'leave'), time('Appointment', v.trips[d], 'appointment'), time('I am back home', v.trips[d], 'home'))))
    : [h('div', { class: 'three' }, time('I leave home', v.same, 'leave'), time('Appointment', v.same, 'appointment'), time('I am back home', v.same, 'home'))]));
  drawTimes();

  const closed = h('ul', { class: 'closed' });
  const drawClosed = () => closed.replaceChildren(...v.closed.sort().map((d) => h('li', {}, `${dayName(d)}, ${d}`, h('button', { type: 'button', class: 'plain', onclick: () => { v.closed = v.closed.filter((x) => x !== d); drawClosed(); } }, 'Remove'))));
  drawClosed();
  const closedInput = h('input', { type: 'date' });

  const problem = h('div', { class: 'problem', role: 'alert' });
  const form = h('form', { class: 'setup', novalidate: true },
    h('h1', {}, plan ? 'My plan' : 'Set up your trips'),
    h('p', {}, 'Once, in about two minutes. Your treatment times stay on this device.'),

    h('section', {}, h('h2', {}, h('span', { class: 'n' }, '1'), 'Where'),
      h('div', { class: 'two' }, zip('Home ZIP code', 'home'), zip('Clinic ZIP code', 'clinic')),
      h('p', { class: 'small' }, 'The ZIP code goes to Open-Meteo to find the town. The town’s rough position goes to the National Weather Service. Nothing else is sent.')),

    h('section', {}, h('h2', {}, h('span', { class: 'n' }, '2'), 'When'),
      h('fieldset', {}, h('legend', {}, 'Radiation days'), h('div', { class: 'choices days' }, DAYS.map(([d, label]) => h('label', { class: 'choice' },
        h('input', { type: 'checkbox', checked: v.days.has(d), onchange: (e) => { if (e.target.checked) v.days.add(d); else v.days.delete(d); drawTimes(); } }), h('span', {}, label))))),
      times,
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: v.each, onchange: (e) => {
        v.each = e.target.checked;
        if (v.each) for (const [d] of DAYS) v.trips[d] = { ...v.same };
        drawTimes();
      } }), 'My times differ from day to day')),

    h('section', {}, h('h2', {}, h('span', { class: 'n' }, '3'), 'Your clinic'),
      h('div', { class: 'two' }, time('Desk opens', v.desk, 'open'), time('Desk closes', v.desk, 'close')),
      field('Desk phone', h('input', { type: 'tel', value: v.deskPhone, oninput: (e) => { v.deskPhone = e.target.value.trim(); } })),
      h('fieldset', {}, h('legend', {}, 'Is your radiation once a day, and can the time of day change?'),
        h('div', { class: 'choices' }, [[true, 'Yes'], [false, 'No, or not sure']].map(([x, label]) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'once', checked: v.onceDaily === x, onchange: () => { v.onceDaily = x; } }), h('span', {}, label)))),
        h('p', { class: 'small' }, 'Some treatments are twice a day, or need an exact hour or preparation. Then Ask Ahead never asks for another time. It only asks what the plan is.'))),
    h('details', { class: 'optional' }, h('summary', {}, 'Optional: last day, after-hours number, closed days'),
      field('Last radiation day', h('input', { type: 'date', value: v.lastTreatment, oninput: (e) => { v.lastTreatment = e.target.value; } }), 'If you know it. After this day there are no more checks.'),
      field('After-hours phone', h('input', { type: 'tel', value: v.afterHoursPhone, oninput: (e) => { v.afterHoursPhone = e.target.value.trim(); } }), 'If your clinic gave you one.'),
      h('div', { class: 'field' }, h('span', {}, 'Days when the clinic is closed'), h('small', {}, 'Major holidays in the next four months are already added.'),
        h('div', { class: 'add' }, h('label', { class: 'hide', for: 'closed-date' }, 'A day when the clinic is closed'), Object.assign(closedInput, { id: 'closed-date' }), h('button', { type: 'button', class: 'button', onclick: () => { const d = closedInput.value; if (d && !v.closed.includes(d)) { v.closed.push(d); drawClosed(); closedInput.value = ''; } } }, 'Add')), closed)),
    problem,
    h('button', { class: 'button main', type: 'submit' }, plan ? 'Save and check' : 'Check my trips'),
    plan ? h('button', { class: 'plain', type: 'button', onclick: () => { if (confirm('Erase your plan and the clinic’s answers from this device?')) onErase(); } }, 'Erase everything from this device') : null);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const days = DAYS.map((d) => d[0]).filter((d) => v.days.has(d));
    const made = {
      home: v.home, clinic: v.clinic, treatmentDays: days,
      trips: Object.fromEntries(days.map((d) => [d, { ...(v.each ? v.trips[d] : v.same) }])),
      lastTreatment: v.lastTreatment || null, desk: { ...v.desk, days: DAYS.map((d) => d[0]) },
      deskPhone: v.deskPhone, afterHoursPhone: v.afterHoursPhone, onceDaily: v.onceDaily, closedDays: v.closed,
    };
    const zone = v.clinic?.timeZone ?? v.timeZone;
    const bad = [];
    if (!v.home) bad.push('Enter your home ZIP code.');
    if (!v.clinic) bad.push('Enter your clinic’s ZIP code.');
    if (v.clinic) bad.push(...sayDays(planProblems(made, zone), v.each));
    if (v.onceDaily === null) bad.push('Answer the question about once a day.');
    problem.replaceChildren(...bad.map((b) => h('p', {}, b)));
    if (!bad.length) onSave({ plan: made, timeZone: zone });
  });
  return form;
}

/** Thanksgiving, Christmas and New Year's Day, if they fall on a clinic day in the next 120 days. A suggestion only. */
export function usualHolidays(now = new Date()) {
  const from = now.toISOString().slice(0, 10); const to = addDays(from, 120);
  const years = [Number(from.slice(0, 4)), Number(from.slice(0, 4)) + 1];
  const observed = (d) => (weekday(d) === 6 ? addDays(d, -1) : weekday(d) === 0 ? addDays(d, 1) : d);
  return years.flatMap((y) => {
    const first = weekday(`${y}-11-01`);
    return [observed(`${y}-01-01`), `${y}-11-${22 + ((11 - first) % 7)}`, observed(`${y}-12-25`)];
  }).filter((d) => d >= from && d <= to);
}

/** One problem for all days is said once. */
function sayDays(problems, each) {
  if (each) return problems.map((p) => p.replace(/for (mon|tue|wed|thu|fri)\b/, (_, d) => `for ${FULL[d]}`));
  return [...new Set(problems.map((p) => p.replace(/ for (mon|tue|wed|thu|fri)\b/, '')))]
    .map((p) => (p.includes('not in order') ? 'The times are not in order: leave home, appointment, back home.' : p));
}
