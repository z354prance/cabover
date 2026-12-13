'use strict';
// A workspace's look: colour tokens (light and dark), a font stack and a corner radius.
// The app only ever uses these tokens, so every workspace can look like its own business.

const TOKENS = {
  bg: 'Page background', panel: 'Cards and panels', ink: 'Main text', muted: 'Secondary text', line: 'Borders',
  accent: 'Buttons and highlights', accentInk: 'Text on buttons', positive: 'Money in', negative: 'Money out',
  chart1: 'Chart 1', chart2: 'Chart 2', chart3: 'Chart 3', chart4: 'Chart 4',
};

// Typefaces. "Device" ones use fonts already on the phone or computer; the rest ship with Cabover (latin, OFL; public/fonts).
// Each: [label, CSS stack, @font-face files as [file, weight range] or null].
const FONT_LIST = {
  system: ['Device default', 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', null],
  inter: ['Inter', '"Inter", system-ui, sans-serif', [['inter.woff2', '100 900']]],
  archivo: ['Archivo', '"Archivo", system-ui, sans-serif', [['archivo.woff2', '100 900']]],
  barlow: ['Barlow (road sign)', '"Barlow", system-ui, sans-serif', [['barlow-400.woff2', '400'], ['barlow-600.woff2', '500 600'], ['barlow-700.woff2', '700'], ['barlow-800.woff2', '800 900']]],
  plex: ['IBM Plex Sans', '"IBM Plex Sans", system-ui, sans-serif', [['plex.woff2', '100 700']]],
  atkinson: ['Atkinson Hyperlegible (easiest to read)', '"Atkinson Hyperlegible", system-ui, sans-serif', [['atkinson-400.woff2', '400 500'], ['atkinson-700.woff2', '600 900']]],
  nunito: ['Nunito (rounded)', '"Nunito", ui-rounded, system-ui, sans-serif', [['nunito.woff2', '200 1000']]],
  rounded: ['Rounded (device)', 'ui-rounded, "SF Pro Rounded", Nunito, system-ui, sans-serif', null],
  robotoslab: ['Roboto Slab', '"Roboto Slab", Rockwell, Georgia, serif', [['robotoslab.woff2', '100 900']]],
  slab: ['Slab (device)', 'Rockwell, "Roboto Slab", "Zilla Slab", Georgia, serif', null],
  sourceserif: ['Source Serif', '"Source Serif 4", Charter, Georgia, serif', [['sourceserif.woff2', '200 900']]],
  serif: ['Serif (device)', 'Charter, "Iowan Old Style", Georgia, serif', null],
  jetbrains: ['JetBrains Mono', '"JetBrains Mono", ui-monospace, monospace', [['jetbrains.woff2', '100 800']]],
  mono: ['Monospace (device)', 'ui-monospace, "SF Mono", Menlo, Consolas, monospace', null],
};
const FONTS = Object.fromEntries(Object.entries(FONT_LIST).map(([k, v]) => [k, v[1]]));
const FAMILY = { inter: 'Inter', archivo: 'Archivo', barlow: 'Barlow', plex: 'IBM Plex Sans', atkinson: 'Atkinson Hyperlegible', nunito: 'Nunito', robotoslab: 'Roboto Slab', sourceserif: 'Source Serif 4', jetbrains: 'JetBrains Mono' };
const fontFaces = id => (FONT_LIST[id]?.[2] || []).map(([file, w]) => `@font-face{font-family:"${FAMILY[id]}";src:url(/fonts/${file}) format("woff2");font-weight:${w};font-display:swap}`).join('');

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
    C('#f5f8f3', '#ffffff', '#14251a', '#4b5e4f', '#d8e3d3', '#2e6b45', '#ffffff', '#2e6b45', '#a8361c', '#c96428', '#c99b1e', '#a8361c', '#3f6f87'),
    C('#0f1a13', '#17251b', '#e9f1e8', '#a8bba9', '#2a3b2e', '#7fcf9a', '#0f1a13', '#7fcf9a', '#ff8f73', '#f09252', '#ecc65a', '#e37059', '#7db4cc')) },
  plum: { name: 'Plum', colors: zip(
    C('#fbf7fb', '#ffffff', '#24122a', '#5e4a63', '#eadcea', '#7a3a8c', '#ffffff', '#2e6b45', '#a8361c', '#7a3a8c', '#e08a3c', '#c76fa8', '#4f7a8c'),
    C('#160e19', '#21152a', '#f3eaf5', '#c0aec5', '#38283f', '#d29be3', '#160e19', '#7fcf9a', '#ff8f73', '#d29be3', '#f0a860', '#e3a0cb', '#8fb7c7')) },
  midnight: { name: 'Midnight', colors: zip(
    C('#f6f6f9', '#ffffff', '#171a22', '#50566a', '#dcdee8', '#a35f00', '#ffffff', '#2e6b45', '#a8361c', '#a35f00', '#4f7a8c', '#a8361c', '#6b7a99'),
    C('#12141a', '#1c1f27', '#eef0f5', '#a7adbb', '#2c303b', '#f0a53e', '#1a1206', '#7fcf9a', '#ff8f73', '#f0a53e', '#6fa8dc', '#e0694a', '#a7adbb')) },
  nightshift: { name: 'Night shift', colors: zip(
    C('#f4f5f8', '#ffffff', '#141a26', '#4a5366', '#d9dde6', '#8a5a00', '#ffffff', '#22694a', '#b0362a', '#d98e04', '#2f5d8a', '#8a5a00', '#7a8aa0'),
    C('#0b0f17', '#131925', '#eef1f7', '#a3acbd', '#252d3b', '#ffb02e', '#0b0f17', '#7fcf9a', '#ff8f73', '#ffb02e', '#6fa8dc', '#e0794a', '#a3acbd')) },
  desert: { name: 'Desert', colors: zip(
    C('#fbf5ec', '#fffdf9', '#3a2416', '#6e5240', '#ecdcc6', '#a4441f', '#ffffff', '#2e6b45', '#a8361c', '#c8643a', '#d9a441', '#8b5e3c', '#6d8a8a'),
    C('#1b130d', '#261b13', '#f6eadb', '#c9b49c', '#3e2e22', '#f0956a', '#1b130d', '#7fcf9a', '#ff8f73', '#f0956a', '#e6be66', '#c99a73', '#9cbcbc')) },
  steel: { name: 'Steel', colors: zip(
    C('#f3f5f6', '#ffffff', '#1c2428', '#4f5d63', '#d7dee1', '#106b6b', '#ffffff', '#22694a', '#b0362a', '#c9722a', '#8a9aa1', '#106b6b', '#38505c'),
    C('#101517', '#182024', '#e9eff1', '#a7b6bc', '#29353a', '#4fc4c4', '#101517', '#7fcf9a', '#ff8f73', '#f09a56', '#a7b6bc', '#4fc4c4', '#7ea4b5')) },
  prairie: { name: 'Prairie', colors: zip(
    C('#f8f6ee', '#fffef9', '#24261a', '#575b45', '#e2e0cf', '#5d6b1e', '#ffffff', '#2e6b45', '#a8361c', '#b86b1f', '#d9a62b', '#a0522d', '#5f7f8f'),
    C('#14150e', '#1e2016', '#f1f1e4', '#b8baa1', '#33352a', '#bfd06a', '#14150e', '#7fcf9a', '#ff8f73', '#e59d4a', '#e8c25e', '#d98a60', '#9fbccb')) },
  diesel: { name: 'Diesel', colors: zip(
    C('#f6f5f1', '#ffffff', '#151515', '#4d4c48', '#dddbd3', '#151515', '#ffd23f', '#22694a', '#b0362a', '#e0a800', '#8a8780', '#b0362a', '#4f7a8c'),
    C('#0f0f0f', '#191919', '#f4f3ee', '#b1b0aa', '#2e2e2c', '#ffd23f', '#0f0f0f', '#7fcf9a', '#ff8f73', '#ffd23f', '#d8d6ce', '#ff8f5a', '#8f8e89')) },
  coastal: { name: 'Coastal', colors: zip(
    C('#f2f8f8', '#ffffff', '#11282c', '#466166', '#d3e5e6', '#0e6e7a', '#ffffff', '#22694a', '#b0362a', '#d96846', '#e3a23b', '#0e6e7a', '#2f4f6f'),
    C('#0a1719', '#112124', '#e6f3f3', '#9fbcbf', '#20373a', '#5fd0d8', '#0a1719', '#7fcf9a', '#ff8f73', '#f69573', '#f2c05c', '#5fd0d8', '#8fb3d6')) },
  cherry: { name: 'Cherry', colors: zip(
    C('#fcf6f4', '#ffffff', '#2a1214', '#654345', '#efdcd8', '#9b1c2e', '#ffffff', '#2e6b45', '#9b1c2e', '#9b1c2e', '#e0a04a', '#5c2a3a', '#6b8a99'),
    C('#170b0c', '#231213', '#f6e9e7', '#c8a9a6', '#3b2224', '#ff7a8a', '#170b0c', '#7fcf9a', '#ff8f73', '#ff7a8a', '#f0c070', '#d89aa8', '#a3c2cf')) },
  ink: { name: 'Ink', colors: zip(
    C('#fafafa', '#ffffff', '#111111', '#555555', '#e0e0e0', '#111111', '#ffffff', '#22694a', '#b0362a', '#5c5c5c', '#8c8c8c', '#b8b8b8', '#3f6f8a'),
    C('#0d0d0d', '#171717', '#f2f2f2', '#ababab', '#2c2c2c', '#f2f2f2', '#0d0d0d', '#7fcf9a', '#ff8f73', '#e6e6e6', '#9a9a9a', '#6a6a6a', '#8fb7c7')) },
  sunset: { name: 'Sunset', colors: zip(
    C('#fbf6f8', '#ffffff', '#26142a', '#5e4762', '#ecdde6', '#b0431c', '#ffffff', '#2e6b45', '#a8361c', '#e0602f', '#7a3a8c', '#f2a51a', '#c2507a'),
    C('#150c18', '#201325', '#f5e9f2', '#c3abc3', '#372440', '#ff9a5c', '#150c18', '#7fcf9a', '#ff8f73', '#ff9a5c', '#c58ad6', '#f5b941', '#e886aa')) },
};
const CORNERS = { square: 2, soft: 12, round: 22 };

// Independent Revenue-vs-Cost graph & money palettes, each readable across every look.
const CHART_PALETTES = {
  own: { name: 'Look’s own (distinct)', desc: 'Matches your look while keeping Revenue and Costs distinct' },
  copper: {
    name: 'Warm Copper & Pine',
    desc: 'Crisp pine revenue bars against warm copper & gold costs',
    colors: {
      positive: ['#1f6e4a', '#6dd49b'], negative: ['#b8421b', '#ff8c66'],
      chart1: ['#d45d27', '#f0894f'], chart2: ['#e3a72b', '#f5c351'], chart3: ['#9e3529', '#e06a5a'], chart4: ['#3b6b82', '#7ab3cc'],
    },
  },
  accounting: {
    name: 'Classic Accounting',
    desc: 'Traditional emerald inflow vs crimson & navy outflow',
    colors: {
      positive: ['#1a6b3c', '#6fd194'], negative: ['#b52a2a', '#ff7b7b'],
      chart1: ['#b52a2a', '#ff7b7b'], chart2: ['#c98618', '#f2b44b'], chart3: ['#2a4f7a', '#76a6db'], chart4: ['#6b7280', '#a3aab8'],
    },
  },
  ocean: {
    name: 'Ocean & Coral',
    desc: 'Teal-green earnings vs warm coral & slate costs',
    colors: {
      positive: ['#13706a', '#5fd1c9'], negative: ['#c44736', '#ff8773'],
      chart1: ['#d95d43', '#f2836b'], chart2: ['#e39e2b', '#f2be5c'], chart3: ['#285b8f', '#73aae3'], chart4: ['#75538c', '#b891d1'],
    },
  },
  okabe: {
    name: 'Colorblind-Safe',
    desc: 'Okabe-Ito palette tuned for red-green color vision',
    colors: {
      positive: ['#007d5b', '#40cf9f'], negative: ['#c94c00', '#ff8f47'],
      chart1: ['#d55e00', '#ff8738'], chart2: ['#e69f00', '#f7be3e'], chart3: ['#0072b2', '#56b4e9'], chart4: ['#a64d79', '#db8ab5'],
    },
  },
  cobalt: {
    name: 'Cobalt & Ochre',
    desc: 'Deep blue-teal earnings paired with ochre and amber costs',
    colors: {
      positive: ['#1b6375', '#61cce0'], negative: ['#ad3f1a', '#f28b66'],
      chart1: ['#c47714', '#f0aa48'], chart2: ['#2b5387', '#73a6e6'], chart3: ['#963c2c', '#e07a68'], chart4: ['#5e6d7d', '#9ba8b8'],
    },
  },
  forestplum: {
    name: 'Forest & Plum',
    desc: 'Pine revenue bars contrasted with rich plum and berry costs',
    colors: {
      positive: ['#1c6941', '#6fd199'], negative: ['#9c254d', '#f27da5'],
      chart1: ['#7c2d62', '#d478b5'], chart2: ['#c77a22', '#f0ab51'], chart3: ['#3b6285', '#7da8cf'], chart4: ['#66717d', '#a2abb5'],
    },
  },
  editorial: {
    name: 'Editorial Mono',
    desc: 'Subdued slate and muted bronze for distraction-free books',
    colors: {
      positive: ['#216354', '#6ec9b5'], negative: ['#9e3229', '#f07c70'],
      chart1: ['#3e4752', '#9aa6b5'], chart2: ['#85673b', '#d1ae75'], chart3: ['#5d6873', '#a6b1bc'], chart4: ['#78828c', '#b8c1c9'],
    },
  },
};

// Layout choices, for the whole business. Each value maps to a fixed block of CSS below (nothing from the browser reaches the CSS).
const LAYOUT = {
  density: ['compact', 'regular', 'roomy'],
  scale: ['90', '100', '110', '120'],
  sidebar: ['dark', 'light', 'accent', 'tinted', 'midnight'],
  cards: ['dark', 'cab', 'accent', 'light'],
  mode: ['auto', 'light', 'dark'],
  shell: ['sheet', 'flush', 'elevated'],
  surface: ['crisp', 'soft', 'outlined', 'flat'],
  stripe: ['off', 'top', 'side', 'both'],
  bgPattern: ['none', 'dots', 'glow'],
  navWidth: ['regular', 'compact', 'wide', 'rail'],
  navPos: ['left', 'right'],
  navStyle: ['pill', 'bar', 'solid'],
  contentWidth: ['normal', 'focused', 'full'],
  sidecar: ['right', 'left', 'top'],
  ledgerSplit: ['split', 'wide', 'list'],
  numStyle: ['default', 'mono', 'bold'],
  chartStyle: ['rounded', 'sharp', 'pill'],
  motion: ['normal', 'reduced'],
};
const DEFAULT_LAYOUT = Object.freeze({
  density: 'regular',
  scale: '100',
  sidebar: 'dark',
  cards: 'dark',
  mode: 'auto',
  headFont: null,
  shell: 'sheet',
  surface: 'crisp',
  stripe: 'off',
  bgPattern: 'none',
  navWidth: 'regular',
  navPos: 'left',
  navStyle: 'pill',
  contentWidth: 'normal',
  sidecar: 'top',
  ledgerSplit: 'split',
  numStyle: 'default',
  chartStyle: 'rounded',
  motion: 'normal',
});
const LAYOUT_CSS = {
  density: {
    compact: '.app-main{gap:10px;padding-top:12px}.panel,.fgroup{padding:12px;gap:8px}.card{padding:16px}.item{min-height:46px;padding:7px 12px}.kpi,.mini{padding:9px 11px}input,select,button,a.button{min-height:38px;padding-top:7px;padding-bottom:7px}.hero{padding-top:14px}.fh-main,.sumcard{padding:14px 16px}.side a{min-height:36px}',
    regular: '',
    roomy: '.app-main{gap:20px;padding-top:22px}.panel,.fgroup{padding:22px;gap:14px}.card{padding:clamp(22px,3.4vw,34px)}.item{min-height:64px;padding:14px 16px}.kpi,.mini{padding:14px 16px}input,select,button,a.button{min-height:50px}.hero{padding-top:24px}.fh-main,.sumcard{padding:24px}.side a{min-height:48px}',
  },
  scale: { 90: 'body.app-on{zoom:.9}', 100: '', 110: 'body.app-on{zoom:1.1}', 120: 'body.app-on{zoom:1.2}' },
  navWidth: {
    regular: '',
    compact: '@media (min-width:900px){.app{--side-w:208px}}',
    wide: '@media (min-width:900px){.app{--side-w:288px}}',
    rail: '@media (min-width:900px){.app{--side-w:68px}.app .side{width:var(--side-w);padding:12px 8px;overflow-x:hidden;transition:width .16s ease}.app .side .brand{justify-content:center;padding:4px 0 12px}.app .side .brand .biz,.app .side .sect,.app .side .side-search span,.app .side .side-search kbd,.app .side .nav-badge,.app .side .side-year{display:none}.app .side a span:not(.nav-badge),.app .side .side-fb span{display:none}.app .side a,.app .side .side-search,.app .side button.side-fb{justify-content:center;padding:0;min-height:38px}.app .side .side-ut-btns{flex-direction:column;align-items:center;width:100%}.app .side:hover{position:sticky;top:0;z-index:25;width:248px;background:var(--c-frame);box-shadow:16px 0 42px -12px rgba(0,0,0,.42)}.app .side:hover .brand{justify-content:flex-start;padding:4px 6px 14px}.app .side:hover .brand .biz,.app .side:hover .sect,.app .side:hover .side-search span,.app .side:hover .side-search kbd,.app .side:hover .nav-badge,.app .side:hover .side-year{display:revert}.app .side:hover a span:not(.nav-badge),.app .side:hover .side-fb span{display:revert}.app .side:hover a,.app .side:hover .side-search,.app .side:hover button.side-fb{justify-content:flex-start;padding:0 11px}.app .side:hover .side-ut-btns{flex-direction:row;width:auto}}',
  },
  navPos: {
    left: '',
    right: '@media (min-width:900px){.app{grid-template-columns:minmax(0,1fr) var(--side-w,248px)}.app .side{order:2;justify-self:end;width:var(--side-w,248px)}.app .app-body{padding:12px 0 12px 12px}.app .side:hover{box-shadow:-16px 0 42px -12px rgba(0,0,0,.42)}}',
  },
  shell: {
    sheet: '',
    flush: '@media (min-width:900px){.app{background:var(--c-bg);gap:0}.app .app-body{padding:0}.app .app-sheet{margin:0;border-radius:0;box-shadow:none;border-inline:1px solid var(--c-line);min-height:100dvh}.app .side{border-inline-end:1px solid var(--c-line)}}',
    elevated: '@media (min-width:900px){.app .app-sheet{margin:16px 16px 16px 4px;box-shadow:0 26px 56px -18px rgba(0,0,0,.46),0 0 0 1px color-mix(in srgb,var(--c-line) 70%,transparent)}}',
  },
  surface: {
    crisp: '',
    soft: '.app :is(.panel,.fgroup,.mini,.kpi,.list,.sl-detail,.ltools,.fh-stat){border-color:transparent;box-shadow:0 1px 3px color-mix(in srgb,var(--c-ink) 6%,transparent),0 8px 22px -8px color-mix(in srgb,var(--c-ink) 8%,transparent)}',
    outlined: '.app :is(.panel,.fgroup,.mini,.kpi,.list,.sl-detail,.ltools,.fh-stat){box-shadow:none;border:1.5px solid color-mix(in srgb,var(--c-ink) 20%,var(--c-line))}',
    flat: '.app :is(.app-sheet,.panel,.fgroup,.mini,.kpi,.list,.sl-detail,.fh-stat){box-shadow:none}',
  },
  navStyle: {
    pill: '',
    bar: '.app .side a[aria-current=page]{background:color-mix(in srgb,currentColor 8%,transparent);border-radius:4px;box-shadow:inset 3.5px 0 0 var(--c-accent)}',
    solid: '.app .side a[aria-current=page]{background:var(--c-accent);color:var(--c-accent-ink);opacity:1;box-shadow:0 2px 10px -3px color-mix(in srgb,var(--c-accent) 45%,transparent)}',
  },
  sidebar: {
    dark: '',
    light: '@media (min-width:900px){.app{background:color-mix(in srgb,var(--c-ink) 4.5%,var(--c-bg))}.app .side{background:var(--c-panel);background:transparent;color:var(--c-ink);color-scheme:inherit;border-right:0}.app .side:hover{background:color-mix(in srgb,var(--c-ink) 5%,var(--c-bg))}.app .app-sheet{border:1px solid var(--c-line)}.app .side a:hover,.app .side .side-search:hover{background:color-mix(in srgb,var(--c-ink) 6%,transparent)}.app .side a[aria-current=page]{background:var(--c-panel);color:var(--c-ink);box-shadow:0 1px 2px color-mix(in srgb,var(--c-ink) 8%,transparent),inset 0 0 0 1px var(--c-line)}}',
    accent: '@media (min-width:900px){.app{background:var(--c-accent)}.app .side{background:var(--c-accent);color:var(--c-accent-ink);color-scheme:inherit}.app .side:hover{background:var(--c-accent)}.app .side a:hover,.app .side .side-search:hover{background:color-mix(in srgb,var(--c-accent-ink) 12%,transparent)}.app .side a[aria-current=page]{background:color-mix(in srgb,var(--c-accent-ink) 20%,transparent)}}',
    tinted: '@media (min-width:900px){.app{background:color-mix(in srgb,var(--c-accent) 13%,var(--c-bg))}.app .side{background:transparent;color:var(--c-ink);color-scheme:inherit}.app .side:hover{background:color-mix(in srgb,var(--c-accent) 16%,var(--c-bg))}.app .app-sheet{border:1px solid color-mix(in srgb,var(--c-accent) 22%,var(--c-line))}.app .side a:hover,.app .side .side-search:hover{background:color-mix(in srgb,var(--c-accent) 12%,transparent)}.app .side a[aria-current=page]{background:var(--c-panel);color:var(--c-accent);box-shadow:0 1px 3px color-mix(in srgb,var(--c-accent) 18%,transparent)}}',
    midnight: '@media (min-width:900px){.app{background:#0b1017}.app .side{background:#0b1017;color:#e9eef5;color-scheme:dark}.app .side:hover{background:#0b1017}.app .side a:hover,.app .side .side-search:hover{background:rgba(255,255,255,.09)}.app .side a[aria-current=page]{background:rgba(255,255,255,.15);color:#fff}}',
  },
  cards: {
    dark: '',
    cab: '.app :is(.hero,.sumcard,.fh-main){background:linear-gradient(145deg,color-mix(in srgb,var(--c-accent) 22%,var(--c-frame)),var(--c-frame));color:var(--c-frame-ink);color-scheme:inherit}',
    accent: '.app :is(.hero,.sumcard,.fh-main){background:var(--c-accent);color:var(--c-accent-ink);color-scheme:inherit}',
    light: '.app :is(.hero,.sumcard,.fh-main){background:var(--c-panel);color:var(--c-ink);color-scheme:inherit;border:1px solid var(--c-line)}',
  },
  stripe: {
    off: '',
    top: '.app .app-sheet{position:relative}.app .app-sheet::before{content:"";position:absolute;left:0;right:0;top:0;height:4px;background:var(--c-accent);z-index:3;pointer-events:none}',
    side: '.app .app-sheet{position:relative}.app .app-sheet::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--c-accent);z-index:3;pointer-events:none}',
    both: '.app .app-sheet{position:relative;box-shadow:inset 0 4px 0 0 var(--c-accent),inset 4px 0 0 0 var(--c-accent)}',
  },
  bgPattern: {
    none: '',
    dots: '.app .app-sheet{background-image:radial-gradient(color-mix(in srgb,var(--c-ink) 8%,transparent) 1px,transparent 1px);background-size:18px 18px}',
    glow: '.app .app-sheet{background-image:radial-gradient(760px 340px at 88% -6%,color-mix(in srgb,var(--c-accent) 12%,transparent),transparent 70%)}',
  },
  contentWidth: {
    normal: '',
    focused: '.app .app-main{max-width:980px}',
    full: '.app .app-main{max-width:none}',
  },
  sidecar: {
    top: '',
    right: '@media (min-width:1040px){.app .cockpit:not(.solo){grid-template-columns:minmax(0,1fr) 300px;gap:18px 26px}.app .cockpit:not(.solo) .cockpit-hero{grid-column:1;grid-row:1}.app .cockpit:not(.solo) .cockpit-rest{grid-column:1;grid-row:2}.app .cockpit:not(.solo) .homegrid{grid-template-columns:minmax(0,1fr)}.app .cockpit:not(.solo) .homegrid>*{grid-column:1 / -1}.app .cockpit:not(.solo) .cockpit-side{grid-column:2;grid-row:1 / span 2;padding-left:24px;border-left:1px solid var(--c-line);position:sticky;top:18px}.app .cockpit:not(.solo) .cockpit-side .side-sec{padding:0 0 16px;border:0;border-bottom:1px solid var(--c-line);border-radius:0;background:transparent;box-shadow:none}.app .cockpit:not(.solo) .cockpit-side .side-sec:last-child{padding-bottom:0;border-bottom:0}.app .cockpit:not(.solo) .cockpit-side .side-sec.lamps{flex-direction:column;align-items:stretch}.app .cockpit:not(.solo) .cockpit-side .lamp-list{flex-direction:column}.app .cockpit:not(.solo) .cockpit-side .lamp-row{border-radius:var(--r-sm)}.app .cockpit:not(.solo) .cockpit-side .wk-body{display:flex;flex-direction:column}}',
    left: '@media (min-width:1040px){.app .cockpit:not(.solo){grid-template-columns:300px minmax(0,1fr);gap:18px 26px}.app .cockpit:not(.solo) .cockpit-hero,.app .cockpit:not(.solo) .cockpit-rest{grid-column:2}.app .cockpit:not(.solo) .cockpit-hero{grid-row:1}.app .cockpit:not(.solo) .cockpit-rest{grid-row:2}.app .cockpit:not(.solo) .homegrid{grid-template-columns:minmax(0,1fr)}.app .cockpit:not(.solo) .homegrid>*{grid-column:1 / -1}.app .cockpit:not(.solo) .cockpit-side{grid-column:1;grid-row:1 / span 2;padding-right:24px;border-right:1px solid var(--c-line);position:sticky;top:18px}.app .cockpit:not(.solo) .cockpit-side .side-sec{padding:0 0 16px;border:0;border-bottom:1px solid var(--c-line);border-radius:0;background:transparent;box-shadow:none}.app .cockpit:not(.solo) .cockpit-side .side-sec:last-child{padding-bottom:0;border-bottom:0}.app .cockpit:not(.solo) .cockpit-side .side-sec.lamps{flex-direction:column;align-items:stretch}.app .cockpit:not(.solo) .cockpit-side .lamp-list{flex-direction:column}.app .cockpit:not(.solo) .cockpit-side .lamp-row{border-radius:var(--r-sm)}.app .cockpit:not(.solo) .cockpit-side .wk-body{display:flex;flex-direction:column}}',
  },
  ledgerSplit: {
    split: '',
    wide: '@media (min-width:960px){.app .split-ledger{grid-template-columns:minmax(270px,4fr) minmax(0,8fr)}}',
    list: '@media (min-width:960px){.app .split-ledger{grid-template-columns:minmax(420px,7fr) minmax(0,5fr)}}',
  },
  numStyle: {
    default: '',
    mono: '.app :is(.big,.wk-big,.kpi b,.mini .big,.sl-m b,.fh-stat b,.item .amt b,.bars b){font-family:ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;letter-spacing:-.04em}',
    bold: '.app :is(.big,.wk-big,.kpi b,.mini .big,.sl-m b,.fh-stat b){font-weight:900;letter-spacing:-.035em}',
  },
  chartStyle: {
    rounded: '',
    sharp: '.app :is(.bars .t,.bars .t i,.pm .t,.pm .t i,.split,.split i,.hero .dollar .split){border-radius:0}.app svg rect{rx:0;ry:0}',
    pill: '.app :is(.bars .t,.bars .t i,.pm .t,.pm .t i,.split,.split i,.hero .dollar .split){border-radius:999px}.app svg rect{rx:5;ry:5}',
  },
  motion: {
    normal: '',
    reduced: ':root *,:root *::before,:root *::after{animation-duration:.001ms !important;transition-duration:.001ms !important;scroll-behavior:auto !important}',
  },
};
// Layout rules must outrank app.css's own rules of the same shape, so each selector is put under :root.
const scoped = css => css.replace(/(^|\})([^{}@]+)\{/g, (m, a, sel) => a + sel.split(',').map(x => ':root ' + x.trim()).join(',') + '{');
function validateLayout(input) {
  const out = { ...DEFAULT_LAYOUT };
  if (!input || typeof input !== 'object') return out;
  for (const [k, allowed] of Object.entries(LAYOUT)) {
    if (input[k] === undefined) continue;
    const v = String(input[k]);
    if (!allowed.includes(v)) throw themeError(`Unknown ${k} setting.`);
    out[k] = v;
  }
  if (input.headFont != null && input.headFont !== '') {
    if (!Object.hasOwn(FONT_LIST, input.headFont)) throw themeError('Unknown heading font.');
    out.headFont = input.headFont;
  }
  return out;
}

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

function hueDist(a, b) {
  const d = Math.abs(toHsl(a)[0] - toHsl(b)[0]) * 360;
  return d > 180 ? 360 - d : d;
}
/** Builds a full theme from the simple choices: a ready-made look, an optional accent, corners/radius, font and graph palette. */
function buildTheme({ preset = 'cabover', accent = null, corners = 'soft', radius = undefined, font = 'system', chart = 'own' } = {}) {
  if (!Object.hasOwn(PRESETS, preset)) throw themeError('Unknown look.');
  if (!Object.hasOwn(CORNERS, corners)) throw themeError('Unknown corner style.');
  if (!Object.hasOwn(FONTS, font)) throw themeError('Unknown font.');
  if (!Object.hasOwn(CHART_PALETTES, chart)) throw themeError('Unknown graph palette.');
  if (accent !== null && accent !== '' && !HEX.test(String(accent))) throw themeError('Pick the accent colour as #1a2b3c.');
  let finalRadius = CORNERS[corners];
  if (radius !== undefined && radius !== null) {
    const r = Number(radius);
    if (!Number.isInteger(r) || r < 0 || r > 24) throw themeError('Corner radius must be 0 to 24.');
    finalRadius = r;
  }
  const colors = structuredClone(PRESETS[preset].colors);
  if (accent) {
    const fit = fitAccent(accent, colors);
    colors.accent = fit.accent; colors.accentInk = fit.accentInk;
    // Keep green or neutral accents from washing out Revenue vs Costs charts.
    if (hueDist(fit.accent[0], colors.positive[0]) >= 45 && toHsl(fit.accent[0])[1] >= 0.12) colors.chart1 = fit.accent;
  }
  if (chart !== 'own') {
    for (const [k, v] of Object.entries(CHART_PALETTES[chart].colors)) colors[k] = v.slice();
  }
  const look = { preset, accent: accent ? accent.toLowerCase() : null, corners };
  if (chart !== 'own') look.chart = chart;
  if (finalRadius !== CORNERS[corners]) look.radius = finalRadius;
  return { font, radius: finalRadius, colors, look };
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
  out.layout = validateLayout(input.layout);
  // What the simple chooser picked, so Settings can show it again. Dropped once colours are hand-edited.
  const look = input.look;
  if (look && typeof look === 'object' && Object.hasOwn(PRESETS, look.preset) && Object.hasOwn(CORNERS, look.corners) && (look.accent === null || HEX.test(String(look.accent)))) {
    out.look = { preset: look.preset, accent: look.accent ? look.accent.toLowerCase() : null, corners: look.corners };
    if (Object.hasOwn(CHART_PALETTES, look.chart) && look.chart !== 'own') out.look.chart = look.chart;
    if (look.radius !== undefined && look.radius !== null) {
      const lr = Number(look.radius);
      if (Number.isInteger(lr) && lr >= 0 && lr <= 24 && lr !== CORNERS[look.corners]) out.look.radius = lr;
    }
  }
  return out;
}

/** Renders the theme as CSS custom properties. Only validated values reach this. */
function themeCss(theme) {
  const t = validateTheme(theme);
  const bgHsl = toHsl(t.colors.bg[1]);
  const darkFrame = fromHsl([bgHsl[0], bgHsl[1], Math.max(0.02, bgHsl[2] - 0.035)]);
  const frameVars = `--c-frame:light-dark(${t.colors.ink[0]},${darkFrame});--c-frame-ink:light-dark(${t.colors.bg[0]},${t.colors.ink[1]});`;
  const vars = Object.entries(t.colors).map(([k, [l, d]]) => `--c-${kebab(k)}:light-dark(${l},${d});`).join('') + frameVars;
  const L = t.layout, head = L.headFont || t.font;
  const scheme = L.mode === 'auto' ? 'light dark' : L.mode; // the business's starting mode; each device can still pick
  const layoutCss = [
    scoped(LAYOUT_CSS.density[L.density]),
    LAYOUT_CSS.scale[L.scale],
    LAYOUT_CSS.navWidth[L.navWidth],
    LAYOUT_CSS.navPos[L.navPos],
    LAYOUT_CSS.shell[L.shell],
    LAYOUT_CSS.surface[L.surface],
    LAYOUT_CSS.navStyle[L.navStyle],
    LAYOUT_CSS.sidebar[L.sidebar],
    LAYOUT_CSS.cards[L.cards],
    LAYOUT_CSS.stripe[L.stripe],
    LAYOUT_CSS.bgPattern[L.bgPattern],
    LAYOUT_CSS.contentWidth[L.contentWidth],
    LAYOUT_CSS.sidecar[L.sidecar],
    LAYOUT_CSS.ledgerSplit[L.ledgerSplit],
    LAYOUT_CSS.numStyle[L.numStyle],
    LAYOUT_CSS.chartStyle[L.chartStyle],
    LAYOUT_CSS.motion[L.motion],
  ].filter(Boolean).join('\n');
  return fontFaces(t.font) + (head !== t.font ? fontFaces(head) : '') + '\n' +
    `:root{color-scheme:${scheme};--font:${FONTS[t.font]};--font-head:${FONTS[head]};--radius:${t.radius}px;${vars}}\n` +
    `:root[data-mode=light]{color-scheme:light}:root[data-mode=dark]{color-scheme:dark}\n` +
    (layoutCss ? layoutCss + '\n' : '');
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

module.exports = { TOKENS, FONTS, FONT_LIST, LAYOUT, DEFAULT_LAYOUT, validateLayout, DEFAULT_THEME, PRESETS, CHART_PALETTES, CORNERS, validateTheme, themeCss, contrast, contrastWarnings, buildTheme, fitAccent };
