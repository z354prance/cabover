'use strict';
// A workspace's look: colour tokens (light and dark), a font stack and a corner radius.
// The app only ever uses these tokens, so every workspace can look like its own business.

const TOKENS = {
  bg: 'Page background', panel: 'Cards and panels', ink: 'Main text', muted: 'Secondary text', line: 'Borders',
  accent: 'Buttons and highlights', accentInk: 'Text on buttons', positive: 'Money in', negative: 'Money out',
  chart1: 'Chart 1', chart2: 'Chart 2', chart3: 'Chart 3', chart4: 'Chart 4',
};

const FONTS = {
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  rounded: 'ui-rounded, "SF Pro Rounded", Nunito, system-ui, sans-serif',
  slab: 'Rockwell, "Roboto Slab", "Zilla Slab", Georgia, serif',
  serif: 'Charter, "Iowan Old Style", Georgia, serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
};

// Cabover's own palette: 70s trucking stripes on cream and dark brown.
const DEFAULT_THEME = Object.freeze({
  font: 'system',
  radius: 12,
  colors: {
    bg: ['#fffaf1', '#1a120c'],
    panel: ['#ffffff', '#24160d'],
    ink: ['#2b1a10', '#f5ead3'],
    muted: ['#6b5444', '#c4b39c'],
    line: ['#e6d8c0', '#3d2a1d'],
    accent: ['#b84a14', '#f08a3e'],
    accentInk: ['#ffffff', '#1a120c'],
    positive: ['#2e6b45', '#7fcf9a'],
    negative: ['#a8361c', '#ff8f73'],
    chart1: ['#e0601f', '#f07a3a'],
    chart2: ['#f2a51a', '#f5b941'],
    chart3: ['#a8361c', '#e0694a'],
    chart4: ['#4f7a8c', '#8fb7c7'],
  },
});

const HEX = /^#[0-9a-f]{6}$/i;

// Ready-made looks, each tuned for light and dark mode and checked for readability (see test/theme.test.js).
const C = (bg, panel, ink, muted, line, accent, accentInk, positive, negative, c1, c2, c3, c4) =>
  ({ bg, panel, ink, muted, line, accent, accentInk, positive, negative, chart1: c1, chart2: c2, chart3: c3, chart4: c4 });
const zip = (l, d) => Object.fromEntries(Object.keys(l).map(k => [k, [l[k], d[k]]]));
const PRESETS = {
  cabover: { name: 'Cabover', colors: DEFAULT_THEME.colors },
  highway: { name: 'Highway', colors: zip(
    C('#f4f7fb', '#ffffff', '#13202e', '#4a5a6c', '#d6e0ec', '#1f5fa8', '#ffffff', '#22694a', '#b0362a', '#1f5fa8', '#e0a21f', '#5aa0d8', '#7a8aa0'),
    C('#0e1620', '#16212e', '#e8eef6', '#a9b6c6', '#2a3848', '#6aa8ec', '#0e1620', '#7fcf9a', '#ff8f73', '#6aa8ec', '#f2c050', '#9cc8ee', '#a9b6c6')) },
  chrome: { name: 'Chrome & red', colors: zip(
    C('#f5f5f4', '#ffffff', '#1b1b1b', '#555552', '#dcdcd9', '#b3261e', '#ffffff', '#25663f', '#b3261e', '#b3261e', '#8a8a86', '#3a3a38', '#c9a227'),
    C('#121212', '#1d1d1d', '#f1f1ef', '#b4b4b0', '#333331', '#ff6b5e', '#121212', '#7fcf9a', '#ff8f73', '#ff6b5e', '#b4b4b0', '#e8e8e4', '#e0c25a')) },
  evergreen: { name: 'Evergreen', colors: zip(
    C('#f5f8f3', '#ffffff', '#14251a', '#4b5e4f', '#d8e3d3', '#2e6b45', '#ffffff', '#2e6b45', '#a8361c', '#2e6b45', '#c9a227', '#7fa86a', '#4f7a8c'),
    C('#0f1a13', '#17251b', '#e9f1e8', '#a8bba9', '#2a3b2e', '#7fcf9a', '#0f1a13', '#7fcf9a', '#ff8f73', '#7fcf9a', '#e6c35a', '#a9d08f', '#8fb7c7')) },
  plum: { name: 'Plum', colors: zip(
    C('#fbf7fb', '#ffffff', '#24122a', '#5e4a63', '#eadcea', '#7a3a8c', '#ffffff', '#2e6b45', '#a8361c', '#7a3a8c', '#e08a3c', '#c76fa8', '#4f7a8c'),
    C('#160e19', '#21152a', '#f3eaf5', '#c0aec5', '#38283f', '#d29be3', '#160e19', '#7fcf9a', '#ff8f73', '#d29be3', '#f0a860', '#e3a0cb', '#8fb7c7')) },
  midnight: { name: 'Midnight', colors: zip(
    C('#f6f6f9', '#ffffff', '#171a22', '#50566a', '#dcdee8', '#a35f00', '#ffffff', '#2e6b45', '#a8361c', '#a35f00', '#4f7a8c', '#a8361c', '#6b7a99'),
    C('#12141a', '#1c1f27', '#eef0f5', '#a7adbb', '#2c303b', '#f0a53e', '#1a1206', '#7fcf9a', '#ff8f73', '#f0a53e', '#6fa8dc', '#e0694a', '#a7adbb')) },
};
const CORNERS = { square: 2, soft: 12, round: 22 };

/* ---------- making one accent colour readable in both modes ---------- */
function toHsl(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function fromHsl([h, s, l]) {
  const f = n => { const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return '#' + [0, 8, 4].map(n => Math.round(f(n) * 255).toString(16).padStart(2, '0')).join('');
}
/** Moves a colour's lightness in steps until test() passes (or it runs out of room). */
function nudge(hex, dir, test) {
  const hsl = toHsl(hex);
  for (let i = 0; i <= 40; i++) {
    const c = fromHsl([hsl[0], hsl[1], Math.max(0, Math.min(1, hsl[2] + dir * i * 0.025))]);
    if (test(c)) return c;
  }
  return dir < 0 ? '#000000' : '#ffffff';
}
/**
 * Fits an accent colour to a palette: in each mode it must stand out from the background (3:1) and carry readable
 * button text (4.5:1 each way: the accent is also link text; button text is white or the background colour). Returns [accent, accentInk] pairs.
 */
function fitAccent(hex, colors) {
  const out = { accent: [], accentInk: [] };
  for (const i of [0, 1]) {
    const bg = colors.bg[i], dark = i === 1;
    const inks = dark ? [bg, '#000000'] : ['#ffffff', bg];
    const ok = c => contrast(c, bg) >= 4.5 && inks.some(ink => contrast(ink, c) >= 4.5); // accent is also used for link text
    const c = ok(hex) ? hex.toLowerCase() : nudge(hex, dark ? 1 : -1, ok);
    out.accent.push(c);
    out.accentInk.push(inks.find(ink => contrast(ink, c) >= 4.5) || (dark ? '#000000' : '#ffffff'));
  }
  return out;
}

/** Builds a full theme from the simple choices: a ready-made look, an optional accent, corners and a font. */
function buildTheme({ preset = 'cabover', accent = null, corners = 'soft', font = 'system' } = {}) {
  if (!Object.hasOwn(PRESETS, preset)) throw themeError('Unknown look.');
  if (!Object.hasOwn(CORNERS, corners)) throw themeError('Unknown corner style.');
  if (!Object.hasOwn(FONTS, font)) throw themeError('Unknown font.');
  if (accent !== null && accent !== '' && !HEX.test(String(accent))) throw themeError('Pick the accent colour as #1a2b3c.');
  const colors = structuredClone(PRESETS[preset].colors);
  if (accent) {
    const fit = fitAccent(accent, colors);
    colors.accent = fit.accent; colors.accentInk = fit.accentInk; colors.chart1 = fit.accent;
  }
  return { font, radius: CORNERS[corners], colors, look: { preset, accent: accent ? accent.toLowerCase() : null, corners } };
}

/** Validates a theme from the browser. Unknown keys are dropped; anything malformed is an error. */
function validateTheme(input) {
  if (!input || typeof input !== 'object') throw themeError('The theme must be an object.');
  const out = { font: DEFAULT_THEME.font, radius: DEFAULT_THEME.radius, colors: {} };
  if (input.font !== undefined) {
    if (!Object.hasOwn(FONTS, input.font)) throw themeError('Unknown font.');
    out.font = input.font;
  }
  if (input.radius !== undefined) {
    const r = Number(input.radius);
    if (!Number.isInteger(r) || r < 0 || r > 24) throw themeError('Corner radius must be 0 to 24.');
    out.radius = r;
  }
  const colors = input.colors || {};
  for (const k of Object.keys(TOKENS)) {
    const v = colors[k] === undefined ? DEFAULT_THEME.colors[k] : colors[k];
    if (!Array.isArray(v) || v.length !== 2 || !v.every(c => HEX.test(c))) throw themeError(`${TOKENS[k]}: use two colours like #1a2b3c (light, dark).`);
    out.colors[k] = v.map(c => c.toLowerCase());
  }
  // What the simple chooser picked, so Settings can show it again. Dropped once colours are hand-edited.
  const look = input.look;
  if (look && typeof look === 'object' && Object.hasOwn(PRESETS, look.preset) && Object.hasOwn(CORNERS, look.corners) && (look.accent === null || HEX.test(String(look.accent))))
    out.look = { preset: look.preset, accent: look.accent ? look.accent.toLowerCase() : null, corners: look.corners };
  return out;
}

/** Renders the theme as CSS custom properties. Only validated values reach this. */
function themeCss(theme) {
  const t = validateTheme(theme);
  const vars = Object.entries(t.colors).map(([k, [l, d]]) => `--c-${kebab(k)}:light-dark(${l},${d});`).join('');
  return `:root{color-scheme:light dark;--font:${FONTS[t.font]};--radius:${t.radius}px;${vars}}\n` +
    `:root[data-mode=light]{color-scheme:light}:root[data-mode=dark]{color-scheme:dark}\n`;
}

/* ---------- contrast (WCAG 2) ---------- */
function luminance(hex) {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
// [text, background, minimum ratio]
const PAIRS = [['ink', 'bg', 4.5], ['ink', 'panel', 4.5], ['muted', 'bg', 4.5], ['muted', 'panel', 4.5],
  ['accentInk', 'accent', 4.5], ['positive', 'panel', 4.5], ['negative', 'panel', 4.5], ['accent', 'bg', 3]];

/** Lists text/background pairs that are hard to read, for each mode. */
function contrastWarnings(theme) {
  const t = validateTheme(theme), out = [];
  for (const [mode, i] of [['light', 0], ['dark', 1]]) {
    for (const [fg, bg, min] of PAIRS) {
      const r = contrast(t.colors[fg][i], t.colors[bg][i]);
      if (r < min) out.push({ mode, text: fg, background: bg, ratio: Math.round(r * 100) / 100, needed: min });
    }
  }
  return out;
}

const kebab = s => s.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
function themeError(message) { return Object.assign(new Error(message), { status: 400, expose: true }); }

module.exports = { TOKENS, FONTS, DEFAULT_THEME, PRESETS, CORNERS, validateTheme, themeCss, contrast, contrastWarnings, buildTheme, fitAccent };
