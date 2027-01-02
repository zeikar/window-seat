import { describe, expect, it, vi } from 'vitest';
import { POSTER_LATE_S } from '../config';
import { SeasonPrints } from './SeasonPrints';

/** Two printers that keep what they are told, each with some frames' work to a turn. */
function printers() {
  const told: string[] = [];
  const printer = (name: string, steps: number) => {
    let left = 0;
    const tell = (what: string) => (...args: unknown[]): void => void told.push([name, what, ...args].join(' '));
    return {
      printed: true,
      prepare: tell('prepare'),
      turn: (season: string) => {
        tell('turn')(season);
        left = steps;
      },
      next: () => left > 0 && left-- > 0,
      finish: () => {
        tell('finish')();
        left = 0;
      },
      hurry: tell('hurry'),
      late: tell('late'),
      fontsLate: tell('late'),
      seasonsReady: tell('sheets'),
      seasonFontsReady: tell('characters'),
    };
  };
  const posters = printer('posters', 3);
  const fronts = printer('fronts', 2);
  const load = vi.fn();
  const waits: { seconds: number; call: () => void }[] = [];
  const prints = new SeasonPrints({ posters: posters as never, fronts: fronts as never, load, after: (seconds, call) => void waits.push({ seconds, call }) });
  return { posters, fronts, load, waits, told, prints };
}

describe('what is printed with the season (#379)', () => {
  it('asks for the other seasons’ text, drawings and characters when the first is in sight, once, and never for the summer', () => {
    const { prints, load, told } = printers();
    prints.prepare(null);
    prints.prepare('summer');
    prints.turn('summer');
    expect(load).not.toHaveBeenCalled();
    prints.prepare('autumn');
    prints.turn('autumn');
    prints.prepare('winter');
    expect(load).toHaveBeenCalledTimes(1);
    expect(told).toContain('posters prepare autumn');
    expect(told).toContain('fronts prepare autumn');
  });

  it('has a turn’s frames take up one thing each, the sheets and then the notices', () => {
    const { prints, posters, fronts } = printers();
    prints.turn('autumn');
    const [sheet, notice] = [vi.spyOn(posters, 'next'), vi.spyOn(fronts, 'next')];
    let frames = 0;
    while (prints.next()) frames++;
    expect(frames).toBe(5);
    expect(sheet.mock.results.filter(({ value }) => value).length + notice.mock.results.filter(({ value }) => value).length).toBe(5);
  });

  it('goes without what is long in coming', () => {
    const { prints, waits, told } = printers();
    prints.turn('winter');
    expect(waits.map(({ seconds }) => seconds)).toEqual([POSTER_LATE_S]);
    expect(told.filter((what) => what.endsWith('late'))).toEqual([]);
    waits[0]!.call();
    expect(told.filter((what) => what.endsWith('late'))).toEqual(['posters late', 'fronts late']);
  });

  it('is printed when both are', () => {
    const { prints, fronts } = printers();
    expect(prints.printed).toBe(true);
    fronts.printed = false;
    expect(prints.printed).toBe(false);
  });
});
