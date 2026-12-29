import { describe, expect, it } from 'vitest';
import { typeOf } from '../../../scripts/poster-characters';
import { SHEET_FOLD, SHEET_HEIGHT, SHEET_WIDTH } from './print';
import { SHEET_NAMES, SHEETS } from './sheets';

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

  describe.each(SHEET_NAMES)('%s', (name) => {
    const set = typeOf(SHEETS[name]);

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

    it('gives no telephone number and no address on the web', () => {
      const words = set.map(({ text }) => text).join('');
      expect(words).not.toMatch(/[0-9]+-[0-9]+|電話|www|http|@|\.[a-z]/i);
    });

    it('sets nothing without its faces', () => {
      expect(typeOf(SHEETS[name], false)).toEqual([]);
    });
  });
});
