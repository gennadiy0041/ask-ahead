// Small helpers for building the page. Text is always set as text, never as HTML.
const SVG = 'http://www.w3.org/2000/svg';

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') for (const [name, value] of Object.entries(v)) el.style.setProperty(name, value);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const PATHS = {
  warning: ['M12 3 22 21H2Z', 'M12 10v5', 'M12 18v.01'],
  nearby: ['M12 3 22 21H2Z', 'M12 10v5', 'M12 18v.01'],
  watch: ['M12 3a9 9 0 1 0 .01 0', 'M12 7v5l3.5 2'],
  advisory: ['M4 5h16v11h-9l-5 4v-4H4Z', 'M8 10.5h8'],
  clinic: ['M5 3h14v18H5Z', 'M9 8h6', 'M9 12h6', 'M9 16h3'],
  unknown: ['M8.5 9a3.5 3.5 0 1 1 5 3.2c-1 .5-1.5 1.2-1.5 2.3', 'M12 18v.01'],
  none: ['M4 12h16'],
};

/** A line icon. It is decoration: the word beside it says the same. */
export function icon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of PATHS[name]) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}
