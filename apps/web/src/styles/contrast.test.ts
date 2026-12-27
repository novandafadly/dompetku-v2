import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { pairs, skyPairs } from './token-pairs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.join(dir, 'tokens.css'), 'utf8');

type Tokens = Record<string, string>;

function declarations(body: string): Tokens {
  const out: Tokens = {};
  for (const [, name = '', value = ''] of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    out[name] = value.trim().toUpperCase();
  }
  return out;
}

/** Isi blok `selector { ... }` pertama yang cocok persis (tanpa blok bersarang). */
function block(selector: string): Tokens {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`blok tidak ditemukan: ${selector}`);
  const open = css.indexOf('{', start);
  return declarations(css.slice(open + 1, css.indexOf('}', open)));
}

const dark = block(":root,\n[data-theme='dark']");
const light = block("[data-theme='light']");
const system = block("  [data-theme='system']");

/**
 * Nilai handoff (docs/design/panel-malam/README.md, tabel Design tokens).
 * Tiga nilai terang sengaja digelapkan dari handoff (kontras): income 1B7A4B, warning 9A5B00,
 * chart-aman 7FAE2A. Lihat IMPLEMENTATION-REPORT.md, bagian Penyimpangan.
 */
const HANDOFF: Record<string, [string, string]> = {
  bg: ['#0F1211', '#F4F6F3'],
  surface: ['#1A1F1D', '#FFFFFF'],
  'surface-2': ['#232927', '#EBEFEA'],
  'surface-3': ['#2C3330', '#E1E6E0'],
  text: ['#EDF1EE', '#141917'],
  'text-soft': ['#C9D1CD', '#38423D'],
  'text-muted': ['#9BA5A0', '#56605B'],
  border: ['#737E79', '#7D8782'],
  hairline: ['#262C2A', '#DDE2DE'],
  accent: ['#C4EE6A', '#C4EE6A'],
  'accent-hover': ['#D3F58C', '#B5E54F'],
  'accent-press': ['#B0DB52', '#A5D63E'],
  'accent-edge': ['TRANSPARENT', '#4A6A0F'],
  'on-accent': ['#11160A', '#11160A'],
  'accent-text': ['#C4EE6A', '#4A6A0F'],
  'accent-tint': ['#26301A', '#E8F6C8'],
  income: ['#5FD8A4', '#1A7447'],
  danger: ['#FF8F7D', '#B8322A'],
  'danger-tint': ['#3A201C', '#FBE6E3'],
  'on-danger': ['#1A0905', '#FFFFFF'],
  warning: ['#F0B44C', '#945700'],
  'warning-tint': ['#33290F', '#FBEFD9'],
  pribadi: ['#C4EE6A', '#4A6A0F'],
  'pribadi-tint': ['#26301A', '#E8F6C8'],
  'pribadi-fill': ['#C4EE6A', '#C4EE6A'],
  'on-pribadi': ['#11160A', '#11160A'],
  bersama: ['#B6A3FF', '#5B45C9'],
  'bersama-tint': ['#2A2540', '#ECE8FF'],
  'bersama-fill': ['#B6A3FF', '#5B45C9'],
  'on-bersama': ['#160F33', '#FFFFFF'],
  focus: ['#C4EE6A', '#3F5F0A'],
  'toast-bg': ['#EDF1EE', '#141917'],
  'toast-text': ['#0F1211', '#F4F6F3'],
  'toast-action': ['#3D5A0A', '#C4EE6A'],
  scrim: ['RGB(4 6 5 / 0.66)', 'RGB(20 25 23 / 0.42)'],
  tab: ['#141816', '#FFFFFF'],
  hover: ['#212725', '#F0F3EF'],
  'chart-aman': ['#C4EE6A', '#75A127'],
  'chart-tagihan': ['#F0B44C', '#D99A2B'],
  'chart-tagihan-2': ['#B8862F', '#B07A1C'],
  'chart-wajib': ['#FF8F7D', '#D9564B'],
  'chart-expense': ['#8A9590', '#6B7670'],
  'chart-income': ['#5FD8A4', '#1A7447'],
  'chart-income-tint': ['#253D33', '#E4EFE9'],
};

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const hi = Math.max(luminance(a), luminance(b));
  const lo = Math.min(luminance(a), luminance(b));
  return (hi + 0.05) / (lo + 0.05);
}

describe('tokens.css', () => {
  it('tema terang mendefinisikan ulang setiap token tema gelap', () => {
    expect(Object.keys(light).sort()).toEqual(Object.keys(dark).sort());
  });

  it('"Ikuti sistem" (prefers-color-scheme: light) sama persis dengan tema terang', () => {
    expect(css).toContain('@media (prefers-color-scheme: light)');
    expect(system).toEqual(light);
  });

  it.each(Object.entries(HANDOFF))('%s sama dengan handoff di kedua tema', (name, [d, l]) => {
    expect(dark[name]).toBe(d);
    expect(light[name]).toBe(l);
  });
});

describe.each([
  ['gelap', dark, 0],
  ['terang', light, 1],
] as const)('kontras WCAG tema %s', (name, theme, index) => {
  const applicable = pairs.filter((p) => p.only === undefined || name === 'terang');
  it.each(applicable)('$note', ({ fg, bg, min, handoff }) => {
    const f = theme[fg];
    const b = theme[bg];
    if (f === undefined || b === undefined) throw new Error(`token hilang: ${fg} / ${bg}`);
    const r = ratio(f, b);
    expect(r).toBeGreaterThanOrEqual(min);
    const stated = handoff?.[index];
    if (typeof stated === 'number') expect(Math.abs(r - stated)).toBeLessThan(0.06);
  });
});

function mixHex(a: string, b: string, t: number): string {
  const ch = (i: number) =>
    Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t)
      .toString(16)
      .padStart(2, '0');
  return `#${ch(1)}${ch(3)}${ch(5)}`.toUpperCase();
}

/** Nilai `meong.css` untuk satu kombinasi waktu x ruang x tema (`light-dark(a, b)` memilih indeks tema). */
function meongTokens(waktu: string, ruang: string, themeIndex: 0 | 1): Tokens {
  const meong = readFileSync(path.join(dir, 'meong.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const out: Tokens = {};
  for (const [, selectorText = '', body = ''] of meong.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = selectorText.split(',').map((x) => x.trim());
    const applies = selectors.some(
      (sel) =>
        sel === ':root' ||
        sel === `[data-waktu='${waktu}']` ||
        sel === `[data-ruang='${ruang}']` ||
        sel === `[data-waktu='${waktu}'][data-ruang='${ruang}']`,
    );
    if (!applies) continue;
    for (const [, name = '', raw = ''] of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
      const pick = /^light-dark\(\s*(#[\w]+)\s*,\s*(#[\w]+)\s*\)$/i.exec(raw.trim());
      out[name] = (
        pick ? ((themeIndex === 0 ? pick[2] : pick[1]) ?? '') : raw.trim()
      ).toUpperCase();
    }
  }
  return out;
}

describe.each([
  ['gelap', 0],
  ['terang', 1],
] as const)('kontras teks di atas langit Meong, tema %s', (_name, themeIndex) => {
  const combos = (['pagi', 'siang', 'sore', 'malam'] as const).flatMap((w) =>
    (['pribadi', 'bersama'] as const).map((r) => [w, r] as const),
  );
  describe.each(combos)('%s, ruang %s', (waktu, ruang) => {
    const tokens = meongTokens(waktu, ruang, themeIndex);
    const l1 = tokens.langit1;
    const l2 = tokens.langit2;
    if (l1 !== undefined && l2 !== undefined) tokens['langit-tengah'] = mixHex(l1, l2, 0.3);
    it.each(skyPairs)('$fg di $bg', ({ fg, bg, min }) => {
      const f = tokens[fg];
      const b = tokens[bg];
      if (f === undefined || b === undefined) throw new Error(`token hilang: ${fg} / ${bg}`);
      expect(ratio(f, b)).toBeGreaterThanOrEqual(min);
    });
  });
});
