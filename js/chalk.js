// Makes SVG look and behave like chalk on a dark board.

function parseColor(value) {
  const v = String(value || '').trim().toLowerCase();
  if (!v || v === 'none' || v === 'transparent' || v === 'currentcolor' || v.startsWith('url') || v.startsWith('var')) return null;
  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  }
  const rgb = v.match(/^rgba?\(([^)]+)\)/);
  if (rgb) return rgb[1].split(/[\s,/]+/).slice(0, 3).map(Number);
  const named = { black: [0, 0, 0], white: [255, 255, 255], red: [200, 30, 30], blue: [30, 60, 200], green: [20, 120, 50], navy: [0, 0, 100], gray: [128, 128, 128], grey: [128, 128, 128] };
  return named[v] || null;
}

/** 0 (black) to 1 (white); null when the value is not a plain colour. */
export function lightness(value) {
  const c = parseColor(value);
  return c && c.every(Number.isFinite) ? (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255 : null;
}

/** The chalk stick nearest to a colour that would be too dark to read on the board. */
export function toChalk(value) {
  const l = lightness(value);
  if (l === null || l >= 0.5) return value;
  const [r, g, b] = parseColor(value);
  const max = Math.max(r, g, b);
  if (max - Math.min(r, g, b) < 40) return '#F4F1E6';
  return max === r ? '#FF9B85' : max === b ? '#9BD6F5' : '#A9E5B4';
}

/** Recolours a drawing made for white paper, and drops any background sheet. */
export function chalkify(svg) {
  const [, , w, h] = (svg.getAttribute('viewBox') || '0 0 0 0').split(/[\s,]+/).map(Number);
  for (const rect of svg.querySelectorAll('rect')) {
    const rw = rect.getAttribute('width');
    const rh = rect.getAttribute('height');
    const full = (v, size) => v === '100%' || (size && parseFloat(v) >= size * 0.97);
    if (full(rw, w) && full(rh, h)) rect.remove();
  }
  for (const el of [svg, ...svg.querySelectorAll('*')]) {
    const text = el.tagName === 'text' || el.tagName === 'tspan';
    if (el.hasAttribute('stroke')) el.setAttribute('stroke', toChalk(el.getAttribute('stroke')));
    const fill = el.getAttribute('fill');
    if (text) {
      if (fill || el.tagName === 'text') el.setAttribute('fill', fill ? toChalk(fill) : '#F4F1E6');
    } else if (fill && lightness(fill) !== null && !el.closest('marker')) {
      // Chalk outlines a shape; it does not flood it.
      el.setAttribute('fill', toChalk(fill));
      if (!el.hasAttribute('fill-opacity')) el.setAttribute('fill-opacity', '0.14');
    }
  }
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Draws every line of an SVG in order, then lets the words appear. */
export function drawStrokes(svg, { total = 2200 } = {}) {
  if (still()) return;
  const lines = [...svg.querySelectorAll('path, line, circle, ellipse, polyline, polygon, rect')].filter(
    (el) => !el.closest('defs, marker') && getComputedStyle(el).stroke !== 'none',
  );
  const step = total / Math.max(3, lines.length);
  lines.forEach((el, i) => {
    let length = 0;
    try {
      length = el.getTotalLength();
    } catch {}
    if (!length) return;
    const opts = { duration: Math.min(900, step * 2.2), delay: i * step, fill: 'backwards', easing: 'ease-in-out' };
    el.animate([{ strokeDasharray: `${length} ${length}`, strokeDashoffset: length }, { strokeDasharray: `${length} ${length}`, strokeDashoffset: 0 }], opts);
    el.animate([{ fillOpacity: 0 }, { fillOpacity: 0, offset: 0.8 }, {}], opts);
  });
  const words = svg.querySelectorAll('text, foreignObject');
  words.forEach((el, i) => {
    el.animate([{ opacity: 0 }, {}], { duration: 350, delay: 300 + (i / words.length) * total, fill: 'backwards' });
  });
}

/** A chalk line that follows a voice. */
export class VoiceLine {
  constructor(canvas) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d');
    this.phase = 0;
    this.last = '';
  }

  draw(level, color) {
    const { canvas, g } = this;
    const { width: w, height: h } = canvas;
    const l = still() ? 0 : Math.min(1, level);
    const flat = l < 0.01;
    const sign = `${flat}${color}`;
    if (flat && this.last === sign) return;
    this.last = sign;
    this.phase += 0.09 + l * 0.12;
    g.clearRect(0, 0, w, h);
    g.beginPath();
    for (let x = 0; x <= w; x += 4) {
      const t = x / w;
      const envelope = Math.sin(Math.PI * t) ** 1.5;
      const wave = Math.sin(t * 15 + this.phase) * 0.6 + Math.sin(t * 31 - this.phase * 1.7) * 0.4;
      const y = h / 2 + wave * envelope * l * h * 0.44;
      if (x) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.strokeStyle = color;
    g.lineWidth = 5;
    g.lineCap = 'round';
    g.stroke();
  }
}
