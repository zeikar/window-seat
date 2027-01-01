import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { STATION_NAME_CHARACTERS } from '../src/world/stationNames';
import { posterCharacters, seasonCharacters } from './poster-characters';
import { outputOf, SUBSETS, subsetArguments, type Subset, type SubsetName } from './subset-font';
import { cmapCodePoints, glyphCount, readWoff2 } from './woff2';

// The font subsets are committed (built by scripts/subset-font.ts, which needs Python and
// fontTools), so these tests are their drift guard: when the characters the page sets change, they
// fail until the subset is rebuilt.

const poster = posterCharacters();
const seasons = seasonCharacters();
/** The characters each subset holds, its size budget (bytes) and the licence's first line. */
const WANTED: Record<SubsetName, { characters: string; budget: number; copyright: string }> = {
  'station-names': { characters: STATION_NAME_CHARACTERS, budget: 150 * 1024, copyright: 'Copyright 2014-2021 Adobe' },
  'poster-gothic': { characters: poster.gothic, budget: 75 * 1024, copyright: 'Copyright 2014-2021 Adobe' },
  'poster-mincho': { characters: poster.mincho, budget: 50 * 1024, copyright: 'Copyright 2012 Google' },
  'poster-round': { characters: poster.round, budget: 15 * 1024, copyright: 'Copyright 2021 The Zen Maru Gothic Project Authors' },
  'seasons-gothic': { characters: seasons.gothic, budget: 30 * 1024, copyright: 'Copyright 2014-2021 Adobe' },
  'seasons-mincho': { characters: seasons.mincho, budget: 32 * 1024, copyright: 'Copyright 2012 Google' },
  'seasons-round': { characters: seasons.round, budget: 5 * 1024, copyright: 'Copyright 2021 The Zen Maru Gothic Project Authors' },
};

const codePoints = (s: string): number[] => [...s].map((c) => c.codePointAt(0) ?? 0);
const show = (points: Iterable<number>): string => String.fromCodePoint(...points);

describe.each(Object.keys(SUBSETS) as SubsetName[])('the font subset %s', (name) => {
  const { characters, budget, copyright } = WANTED[name];
  const subset: Subset = SUBSETS[name];
  const bytes = new Uint8Array(readFileSync(fileURLToPath(new URL(`../${outputOf(name)}`, import.meta.url))));
  const font = readWoff2(bytes);

  it('maps exactly the characters set in it in its cmap (rebuild with scripts/subset-font.ts if not)', () => {
    const expected = new Set(codePoints(characters));
    const covered = cmapCodePoints(font);
    const missing = [...expected].filter((c) => !covered.has(c));
    const extra = [...covered].filter((c) => !expected.has(c));
    expect(show(missing), 'characters the page sets but the subset lacks').toBe('');
    expect(show(extra), 'characters the subset holds but the page never sets').toBe('');
  });

  it('holds no glyphs beyond those characters and .notdef', () => {
    expect(glyphCount(font)).toBe(codePoints(characters).length + 1);
  });

  it('stays under its size budget', () => {
    expect(bytes.byteLength).toBeLessThan(budget);
  });

  it('is a TrueType-outline WOFF2 with no vertical-writing tables, variable where it keeps every weight', () => {
    expect(font.flavor).toBe(0x00010000);
    const tags = font.tables.map((t) => t.tag);
    expect(tags).toEqual(expect.arrayContaining(['cmap', 'glyf', 'loca', 'name', 'maxp']));
    expect(tags).not.toContain('vmtx');
    expect(tags.includes('fvar')).toBe(/-(gothic|mincho)$/.test(name));
  });

  it('keeps the OFL notice, and ships the licence text beside it', () => {
    const table = font.tables.find((t) => t.tag === 'name')?.data ?? new Uint8Array();
    // Windows-platform names are UTF-16BE.
    expect(new TextDecoder('utf-16be').decode(table)).toContain('SIL Open Font License');
    const licence = readFileSync(new URL(`../src/assets/fonts/${subset.licence}`, import.meta.url), 'utf8');
    expect(licence).toContain('SIL OPEN FONT LICENSE Version 1.1');
    expect(licence).toContain(copyright);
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

/** Big-endian bytes for a list of [value, byte width] fields. */
function be(fields: ReadonlyArray<readonly [number, 1 | 2 | 4]>): number[] {
  return fields.flatMap(([value, width]) => Array.from({ length: width }, (_, i) => (value >>> ((width - 1 - i) * 8)) & 0xff));
}

/**
 * A tiny WOFF2 font in memory: a format-12 cmap (U+1F683 → glyph 1, 'A'..'C' → glyphs 2-4) and
 * a maxp with 5 glyphs. `maxpLength` is the length the directory claims for maxp (6 is true).
 */
function tinyWoff2(maxpLength = 6): Uint8Array {
  const groups: Array<[number, number, number]> = [
    [0x41, 0x43, 2],
    [0x1f683, 0x1f683, 1],
  ];
  const subtable = be([
    [12, 2], [0, 2], [16 + groups.length * 12, 4], [0, 4], [groups.length, 4],
    ...groups.flatMap(([start, end, glyph]) => [[start, 4], [end, 4], [glyph, 4]] as const),
  ]);
  const cmap = [...be([[0, 2], [1, 2], [3, 2], [10, 2], [12, 4]]), ...subtable];
  const maxp = be([[0x00005000, 4], [5, 2]]);
  const compressed = brotliCompressSync(new Uint8Array([...cmap, ...maxp]));
  // Directory: known-table indices 0 (cmap) and 4 (maxp), untransformed, one-byte lengths.
  const directory = [0, cmap.length, 4, maxpLength];
  const length = 48 + directory.length + compressed.byteLength;
  const header = be([
    [0x774f4632, 4], [0x00010000, 4], [length, 4], [2, 2], [0, 2], [12 + 32 + cmap.length + maxp.length, 4],
    [compressed.byteLength, 4], [1, 2], [0, 2], [0, 4], [0, 4], [0, 4], [0, 4], [0, 4],
  ]);
  return new Uint8Array([...header, ...directory, ...compressed]);
}

describe('readWoff2', () => {
  it('rejects a file that is not WOFF2', () => {
    expect(() => readWoff2(new Uint8Array(64))).toThrow(/not a WOFF2/);
  });

  it('reads a format-12 cmap with an astral code point, and the glyph count', () => {
    const tiny = readWoff2(tinyWoff2());
    expect(tiny.tables.map((t) => t.tag)).toEqual(['cmap', 'maxp']);
    expect([...cmapCodePoints(tiny)].sort((a, b) => a - b)).toEqual([0x41, 0x42, 0x43, 0x1f683]);
    expect(glyphCount(tiny)).toBe(5);
  });

  it('rejects a directory whose table lengths disagree with the table data', () => {
    expect(() => readWoff2(tinyWoff2(7))).toThrow(/table data is 58 bytes, the directory says 59/);
  });
});
