import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { STATION_NAME_CHARACTERS } from '../src/world/stationNames';
import { OUTPUT, subsetArguments } from './subset-font';
import { cmapCodePoints, glyphCount, readWoff2 } from './woff2';

// The station-name font subset is committed (built by scripts/subset-font.ts, which needs
// Python and fontTools), so these tests are its drift guard: when the generator's characters
// change, they fail until the subset is rebuilt.

/** The subset's size budget, in bytes. */
const SIZE_BUDGET = 150 * 1024;

const fontPath = fileURLToPath(new URL(`../${OUTPUT}`, import.meta.url));
const bytes = new Uint8Array(readFileSync(fontPath));
const font = readWoff2(bytes);
const codePoints = (s: string): number[] => [...s].map((c) => c.codePointAt(0) ?? 0);
const show = (points: Iterable<number>): string => String.fromCodePoint(...points);

describe('the station-name font subset', () => {
  it("maps exactly STATION_NAME_CHARACTERS in its cmap (rebuild with scripts/subset-font.ts if not)", () => {
    const expected = new Set(codePoints(STATION_NAME_CHARACTERS));
    const covered = cmapCodePoints(font);
    const missing = [...expected].filter((c) => !covered.has(c));
    const extra = [...covered].filter((c) => !expected.has(c));
    expect(show(missing), 'characters the generator produces but the subset lacks').toBe('');
    expect(show(extra), 'characters the subset holds but the generator never produces').toBe('');
  });

  it('holds no glyphs beyond those characters and .notdef', () => {
    expect(glyphCount(font)).toBe(codePoints(STATION_NAME_CHARACTERS).length + 1);
  });

  it(`stays under its size budget of ${SIZE_BUDGET / 1024} KB`, () => {
    expect(bytes.byteLength).toBeLessThan(SIZE_BUDGET);
  });

  it('is a TrueType-outline WOFF2 with no vertical-writing tables', () => {
    expect(font.flavor).toBe(0x00010000);
    const tags = font.tables.map((t) => t.tag);
    expect(tags).toEqual(expect.arrayContaining(['cmap', 'glyf', 'loca', 'name', 'maxp']));
    expect(tags).not.toContain('vmtx');
    expect(tags).not.toContain('fvar');
  });

  it('keeps the copyright and the OFL notice, and ships the licence text beside it', () => {
    const name = font.tables.find((t) => t.tag === 'name')?.data ?? new Uint8Array();
    // Windows-platform names are UTF-16BE.
    const text = new TextDecoder('utf-16be').decode(name);
    expect(text).toContain('Adobe');
    expect(text).toContain('SIL Open Font License');
    const licence = readFileSync(new URL('../src/assets/fonts/OFL.txt', import.meta.url), 'utf8');
    expect(licence).toContain('SIL OPEN FONT LICENSE Version 1.1');
    expect(licence).toContain('Copyright 2014-2021 Adobe');
  });
});

describe('subsetArguments', () => {
  it('subsets to the text file, as WOFF2, with kerning only and the full name table', () => {
    expect(subsetArguments('/t/chars.txt', '/o/out.woff2')).toEqual(
      expect.arrayContaining([
        '--text-file=/t/chars.txt',
        '--flavor=woff2',
        '--layout-features=kern',
        '--name-IDs=*',
        '--output-file=/o/out.woff2',
      ]),
    );
  });
});

describe('readWoff2', () => {
  it('rejects a file that is not WOFF2', () => {
    expect(() => readWoff2(new Uint8Array(64))).toThrow(/not a WOFF2/);
  });
});
