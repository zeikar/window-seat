import { describe, expect, it } from 'vitest';
import { typeOf } from '../../../scripts/poster-characters';
import { Print, SHEET_FOLD, SHEET_HEIGHT, SHEET_WIDTH, type PrintContext } from './print';
import * as figures from './figures/figures';
import { seasonSheets } from './seasons/table';
import { isSeasonal, SHEET_NAMES, SHEETS, type Sheet } from './sheets';

const SEASON_SHEETS = seasonSheets(figures);
/** Every sheet, and each in the other seasons (#379), which keep the rules the summer's do. */
const ALL: readonly (readonly [string, Sheet])[] = SHEET_NAMES.flatMap((name) => [
  [name, SHEETS[name]] as const,
  ...(isSeasonal(name) ? Object.entries(SEASON_SHEETS[name]).map(([season, { draw }]) => [`${name} in ${season}`, { ...SHEETS[name], draw }] as const) : []),
]);

/** A context that draws nothing. */
const nowhere = (): PrintContext => new Proxy({} as Record<string, unknown>, {
  get: (own, key) => own[key as string] ?? (() => ({ width: 0, addColorStop: () => undefined })),
  set: (own, key, value) => { own[key as string] = value; return true; },
}) as unknown as PrintContext;

describe('the advertisements', () => {
  it('are some twenty, each a drawing of its own', () => {
    expect(SHEET_NAMES.length).toBeGreaterThanOrEqual(18);
    expect(new Set(Object.values(SHEETS).map((sheet) => sheet.draw)).size).toBe(SHEET_NAMES.length);
  });

  it('do not all speak in one voice: the quiet sentence of two beats is a third of them, and others call out', () => {
    const large = SHEET_NAMES.map((name) => {
      const set = typeOf(SHEETS[name]);
      const most = Math.max(...set.map(({ size }) => size));
      return set.filter(({ size }) => size >= most * 0.4).map(({ text }) => text).join('');
    });
    expect(large.filter((words) => words.includes('、') && words.includes('。')).length).toBeLessThanOrEqual(8);
    expect(large.filter((words) => words.includes('！')).length).toBeGreaterThanOrEqual(4);
  });

  describe.each(ALL)('%s', (_, sheet) => {
    const set = typeOf(sheet);

    it('sets its words on the sheet', () => {
      expect(set.length).toBeGreaterThan(10);
      for (const { text, x, y } of set) {
        expect(x, text).toBeGreaterThan(0);
        expect(x, text).toBeLessThan(SHEET_WIDTH);
        expect(y, text).toBeGreaterThan(0);
        expect(y, text).toBeLessThanOrEqual(SHEET_HEIGHT);
      }
    });

    it('says what it is in large type in the part an ordinary window shows', () => {
      // A character whole below the fold: the row over the window shows no more.
      const large = set.filter(({ y, size }) => y - size * 0.88 >= SHEET_FOLD - 4 && size >= 24);
      expect(large.length, large.map(({ text }) => text).join('')).toBeGreaterThanOrEqual(5);
    });

    it('sets no word on what its picture shows, a figure’s face, hair or hands', () => {
      const { picture } = sheet;
      if (!picture) return;
      expect(picture.clear.length).toBeGreaterThan(0);
      for (const { text, box } of set) for (const part of picture.clear) {
        expect(box[2] > part[0] && box[0] < part[2] && box[3] > part[1] && box[1] < part[3], `${text} on ${part}`).toBe(false);
      }
    });

    it('has a figure’s face in the part an ordinary window shows', () => {
      const { picture } = sheet;
      if (!picture?.face) return;
      const [left, eyes, right, chin] = picture.face;
      expect(eyes).toBeGreaterThan(SHEET_FOLD);
      expect(chin).toBeLessThan(SHEET_HEIGHT);
      expect(chin - eyes).toBeGreaterThan(60);
      expect(left).toBeGreaterThan(0);
      expect(right).toBeLessThan(SHEET_WIDTH);
      // Her face is in her head, and she has a hand besides.
      expect(picture.clear.length).toBeGreaterThanOrEqual(2);
      const [l, t, r, b] = picture.clear[0]!;
      expect(l <= left && t <= eyes && r >= right && b >= chin).toBe(true);
    });

    it('is the same picture in the small printing of the start as in the full one', () => {
      // Both have drawn alike from the sheet's chance when the gloss is laid: no cloud and no light jumps as the full one hangs.
      const [small, full] = [true, false].map((rough) => {
        const print = new Print(nowhere(), false, 1, rough);
        sheet.draw(print);
        return print.random.next();
      });
      expect(small).toBe(full);
    });

    it('gives no telephone number and no address on the web', () => {
      const words = set.map(({ text }) => text).join('');
      expect(words).not.toMatch(/[0-9]+-[0-9]+|電話|www|http|@|\.[a-z]/i);
    });

    it('sets nothing without its faces', () => {
      expect(typeOf(sheet, false)).toEqual([]);
    });
  });
});
