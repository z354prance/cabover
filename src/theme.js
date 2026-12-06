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

module.exports = { TOKENS, FONTS, DEFAULT_THEME, validateTheme, themeCss, contrast, contrastWarnings };
