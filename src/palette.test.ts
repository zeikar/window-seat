import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ACTIVE_PALETTE, ALBEDO, GOLDEN_HOUR } from './palette';

// The palette guard: `src/palette.ts` is the one place colours live.
//
// It scans every `.ts` file under `src/` except `palette.ts` itself and the `*.test.ts` files:
// tests may hold colour literals as fixtures (this file does, to test the patterns). What
// counts as a colour literal:
// - a 24-bit hex number, `0x` and exactly six hex digits (`0xffc98a`). Hash and PRNG
//   constants are eight digits (`0x9e3779b9`) and salts are shorter, so they pass;
// - a CSS hex colour in a string (`'#fff'`, `"#ffc98a"`, `` `#ffc98aff` ``);
// - a CSS colour function in a string (`'rgb(…)'`, `rgba(`, `hsl(`, `hsla(`);
// - a Three.js colour built from literal channels (`setRGB(0.5, …)`, `setHSL(0.1, …)`).
// CSS system colours (`Canvas`, `CanvasText`) are allowed: they follow the browser, not a
// chosen colour.

const SRC = dirname(fileURLToPath(import.meta.url));

const COLOR_PATTERNS: readonly RegExp[] = [
  /\b0x[0-9a-f]{6}\b/i,
  /['"`]#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b/i,
  /['"`][^'"`\n]*\b(?:rgba?|hsla?)\s*\(/i,
  /\.set(?:RGB|HSL)\s*\(\s*-?[\d.]/,
];

/** The colour literals in a source text, as `line: text` entries. */
export function colorLiterals(source: string): string[] {
  return source.split('\n').flatMap((line, i) => {
    // Comments may name colours; only code is guarded.
    const code = line.replace(/\/\/.*$/, '');
    return COLOR_PATTERNS.some((re) => re.test(code)) ? [`${i + 1}: ${line.trim()}`] : [];
  });
}

function guardedFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return guardedFiles(path);
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) return [];
    return path === join(SRC, 'palette.ts') ? [] : [path];
  });
}

describe('palette guard', () => {
  it('recognises colour literals and lets hash constants through', () => {
    const colours = [
      'const a = 0xffc98a;',
      'const b = 0XABCDEF;',
      "el.style.color = '#fff';",
      'const c = "#ffc98a";',
      'const d = `#ffc98a80`;',
      "ctx.fillStyle = 'rgb(255, 200, 100)';",
      "ctx.fillStyle = 'rgba(0,0,0,0.5)';",
      "ctx.fillStyle = 'hsl(30 80% 60%)';",
      'color.setRGB(0.5, 0.4, 0.3);',
      'color.setHSL(.1, 1, 0.5);',
    ];
    for (const line of colours) expect(colorLiterals(line), line).toHaveLength(1);

    const allowed = [
      'h = Math.imul(h, 0x85ebca6b);',
      'state = (state + 0x6d2b79f5) >>> 0;',
      'const SALT = 0x1001;',
      'const mask = 0xff;',
      "'background: Canvas', 'color: CanvasText'",
      "const id = '#app';",
      'target.setRGB(base.r * k, base.g * k, base.b * k);',
      '// a comment may say 0xffc98a or rgb(1, 2, 3)',
      'const bright = rgbOf(hex);',
      'function rgb(hex: number): Rgb {',
    ];
    for (const line of allowed) expect(colorLiterals(line), line).toEqual([]);
  });

  it('finds no colour literal in src/ outside palette.ts', () => {
    const files = guardedFiles(SRC);
    expect(files.length).toBeGreaterThan(3);
    const problems = files.flatMap((file) =>
      colorLiterals(readFileSync(file, 'utf8')).map((hit) => `${relative(SRC, file)}:${hit}`),
    );
    expect(problems).toEqual([]);
  });

  it('finds the colours in palette.ts itself', () => {
    expect(colorLiterals(readFileSync(join(SRC, 'palette.ts'), 'utf8')).length).toBeGreaterThan(10);
  });
});

describe('palette', () => {
  const isRgb = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffffff;

  it('ships golden hour as the active palette', () => {
    expect(ACTIVE_PALETTE).toBe(GOLDEN_HOUR);
  });

  it('holds only numbers, so two entries can be blended field by field', () => {
    for (const [key, value] of Object.entries(GOLDEN_HOUR)) {
      if (key === 'ramp') continue;
      expect(typeof value, key).toBe('number');
    }
    for (const stop of GOLDEN_HOUR.ramp) {
      expect(typeof stop.from).toBe('number');
      expect(typeof stop.level).toBe('number');
    }
  });

  it('has a three-band ramp in increasing order, from full shadow to full light', () => {
    const ramp = GOLDEN_HOUR.ramp;
    expect(ramp).toHaveLength(3);
    expect(ramp[0].from).toBe(0);
    expect(ramp[0].level).toBe(0);
    expect(ramp[2].level).toBe(1);
    expect(ramp[0].from).toBeLessThan(ramp[1].from);
    expect(ramp[1].from).toBeLessThan(ramp[2].from);
    expect(ramp[0].level).toBeLessThan(ramp[1].level);
    expect(ramp[1].level).toBeLessThan(ramp[2].level);
  });

  it('keeps the sun low, as at golden hour', () => {
    expect(GOLDEN_HOUR.sunElevationDeg).toBeGreaterThan(0);
    expect(GOLDEN_HOUR.sunElevationDeg).toBeLessThan(20);
  });

  it('gives every albedo list valid colours, dark to light', () => {
    for (const [name, colours] of Object.entries(ALBEDO)) {
      expect(colours.length, name).toBeGreaterThanOrEqual(3);
      for (const c of colours) expect(isRgb(c), `${name} ${c}`).toBe(true);
      const luma = colours.map((c) => ((c >> 16) & 255) * 0.3 + ((c >> 8) & 255) * 0.59 + (c & 255) * 0.11);
      expect([...luma].sort((a, b) => a - b), name).toEqual(luma);
    }
  });
});
