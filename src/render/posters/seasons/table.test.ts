import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { typeOf } from '../../../../scripts/poster-characters';
import { cmapCodePoints, readWoff2 } from '../../../../scripts/woff2';
import { SEASONS, type Season } from '../../../sim/season';
import { FRONT_PAINTERS, SEASON_FRONTS } from '../../fronts/Fronts';
import { SUMMER_NOTICES } from '../../fronts/notices';
import { SEASON_NOTICES } from '../../fronts/seasonNotices';
import * as figures from '../figures/figures';
import { drawParts } from '../figures/kit';
import { Print, type Face, type PrintContext } from '../print';
import { hasPicture, isSeasonal, SHEET_NAMES, SHEETS, SUMMER, type PictureName, type SeasonalName } from '../sheets';
import { dipped } from './dye';
import { seasonSheets, type OtherSeason, type Version } from './table';
import { crystal, maple } from './things';

const { FIGURES } = figures;
const SEASON_SHEETS = seasonSheets(figures);

const OTHERS = SEASONS.filter((season): season is OtherSeason => season !== 'summer');

/** What names a season, and the months (1 to 12) that are its own. */
const NAMES: Readonly<Record<Season, { readonly words: RegExp; readonly months: readonly number[] }>> = {
  summer: { words: /夏|花火|海開き|海水浴|ラムネ|入道|ビー玉|蝉|蚊|麦茶|夕立|熱中症|風鈴|カブトムシ|ひまわり|すいか|水ようかん|涼|そうめん|トマト|きゅうり|なす|えだまめ|桃|とうもろこし/, months: [6, 7, 8] },
  autumn: { words: /秋|紅葉|新米|栗|鈴虫|月を待つ|さんま|コスモス|十五夜|観月|夜長|運動会/, months: [9, 10, 11] },
  winter: { words: /冬|雪|初もうで|お年玉|新年|雑煮|帰省|こたつ|みかん|つばき|湯たんぽ/, months: [12, 1, 2] },
  spring: { words: /春|桜|さくら|花見|新学期|新入学|花粉|潮干狩り|菜の花|新茶|いちご|たけのこ/, months: [3, 4, 5] },
};
/** Said of another season on purpose: in spring the winter's clothes are put away. */
const SAID = /冬服、おやすみ！/;
const said = (draw: (p: Print) => void): string => typeOf({ draw }).map(({ text }) => text).join('');
/** The months it names: figures are set as one, and the month after them. */
const monthsIn = (draw: (p: Print) => void): number[] => typeOf({ draw }).flatMap(({ text }, i, all) => (/^\d+$/.test(text) && all[i + 1]?.text === '月' ? [Number(text)] : []));

/** Every call on the context, its numbers as they are given. */
function callsOf(draw: (context: PrintContext) => void): string[] {
  const calls: string[] = [];
  const own: Record<string, unknown> = {};
  draw(new Proxy(own, {
    get: (_, key) => (key in own ? own[key as string] : (...args: unknown[]): unknown => {
      const numbers = args.filter((arg) => typeof arg === 'number');
      if (numbers.length > 0) calls.push(`${String(key)} ${numbers.map((n) => n.toFixed(2)).join(' ')}`);
      return { width: 50, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 50, addColorStop: () => undefined };
    }),
  }) as unknown as PrintContext);
  return calls;
}
const small = (draw: (p: Print) => void): string => callsOf((context) => draw(new Print(context, true, 1))).join('\n');
/** The small pictures of a summer's entry. */
const picturesIn = (entry: unknown): ((p: Print) => void)[] => (typeof entry === 'function' ? [entry as (p: Print) => void] : typeof entry === 'object' && entry !== null ? Object.values(entry).flatMap(picturesIn) : []);

/** What only a summer has of its large drawings. */
const SUMMER_PARTS: Readonly<Partial<Record<keyof typeof FIGURES, readonly string[]>>> = {
  fireworks: ['fireworks', 'fan', 'goldfish', 'yukata', 'hibiscus'],
  ramune: ['sky', 'hat', 'hatUnder', 'bottle', 'blouse'],
  beach: ['sky', 'parasol', 'shirt'],
  mannersCicada: ['leaves', 'shell', 'head', 'wing', 'hindWing', 'body'],
  dayTicket: ['sky'],
  drivingSchool: ['sky', 'grass', 'field'],
  onsenInn: ['leaves'],
};

describe('the sheets of the other seasons (#379)', () => {
  beforeAll(() => void vi.stubGlobal('Path2D', class { constructor() { return new Proxy(this, { get: () => () => undefined }); } }));
  afterAll(() => void vi.unstubAllGlobals());

  it('stand in for every sheet that is not of all the year', () => {
    expect(SHEET_NAMES.filter((name) => !isSeasonal(name))).toEqual(expect.arrayContaining(['flats', 'spaceForHire', 'tatami']));
    expect(SHEET_NAMES.filter((name) => !isSeasonal(name))).toHaveLength(3);
    expect(Object.keys(SEASON_SHEETS).sort()).toEqual(SHEET_NAMES.filter(isSeasonal).sort());
    // And those that stay say nothing of any.
    for (const name of SHEET_NAMES.filter((each) => !isSeasonal(each))) for (const season of SEASONS) expect(said(SHEETS[name].draw), name).not.toMatch(NAMES[season].words);
  });

  describe.each(OTHERS)('%s', (season) => {
    const elsewhere = SEASONS.filter((other) => other !== season);
    it.each(SHEET_NAMES.filter(isSeasonal))('%s names no other season, and no day of one', (name) => {
      const words = said(SEASON_SHEETS[name][season].draw).replace(SAID, '');
      for (const other of elsewhere) expect(words).not.toMatch(NAMES[other].words);
      // Fairs and terms run on a little into the next.
      const [first, , last] = NAMES[season].months;
      const near = [...NAMES[season].months, ((first! + 10) % 12) + 1, (last! % 12) + 1].filter((month) => !NAMES.summer.months.includes(month));
      for (const month of monthsIn(SEASON_SHEETS[name][season].draw)) expect(near).toContain(month);
    });

    it.each(SHEET_NAMES.filter(isSeasonal))('%s has other words or another picture than the summer’s, and none of its pictures', (name) => {
      const version: Version = SEASON_SHEETS[name][season];
      const drawn = small(version.draw);
      expect([said(version.draw), drawn]).not.toEqual([said(SHEETS[name].draw), small(SHEETS[name].draw)]);
      const key = name === 'mannersCicada' ? 'manners' : name === 'onsenInn' ? 'onsen' : name === 'weeklyMagazine' ? 'weekly' : name === 'museumGlass' ? 'museum' : name;
      const own = small(SHEETS[name].draw);
      for (const picture of picturesIn(SUMMER[key])) {
        const alone = small(picture);
        if (!alone) continue;
        expect(own, 'the picture is found on the summer’s own sheet').toContain(alone);
        expect(drawn).not.toContain(alone);
      }
      if (!hasPicture(name)) return;
      const parts = Object.values(version.drawing!);
      for (const part of SUMMER_PARTS[name] ?? []) {
        expect(FIGURES[name][part], part).toBeDefined();
        expect(parts.includes(FIGURES[name][part]!), part).toBe(false);
      }
      expect(new Set(version.ground).size).toBe(3);
    });

    it.each(SHEET_NAMES.filter((name): name is PictureName & SeasonalName => hasPicture(name) && isSeasonal(name)))('%s is drawn whole, a part a step, each leaving the context as it found it, and the same each time', (name) => {
      const { drawing } = SEASON_SHEETS[name][season] as Version;
      let open = 0;
      const context = (calls: string[]): PrintContext => new Proxy({}, {
        get: (_, key) => (...args: unknown[]) => {
          if (key === 'save') open++;
          if (key === 'restore') open--;
          calls.push(`${String(key)} ${args.filter((arg) => typeof arg === 'number').join(' ')}`);
          return { addColorStop: (at: number, colour: string) => calls.push(`${at} ${colour}`) };
        },
        set: (_, key, value) => {
          calls.push(`${String(key)} ${String(value)}`);
          return true;
        },
      }) as unknown as PrintContext;
      const [once, again]: [string[], string[]] = [[], []];
      let steps = 0;
      for (const _ of drawParts(context(once), drawing!)) {
        steps++;
        expect(open).toBe(1);
      }
      expect([steps, open]).toEqual([Object.keys(drawing!).length, 0]);
      for (const _ of drawParts(context(again), drawing!)) continue;
      expect(again).toEqual(once);
      expect(once.filter((call) => /NaN|undefined/.test(call) && !call.endsWith('[object Object]'))).toEqual([]);
      for (const call of once) if (/^(fill|stroke)Style #/.test(call)) expect(call).toMatch(/Style #([0-9a-f]{6}|[0-9a-f]{8})$/);
    });

    it('hangs on the platforms too: the notices and the machine name no other season, and change nothing else on them', () => {
      for (const name of SEASON_FRONTS) {
        const draw = (p: Print): void => FRONT_PAINTERS[name](p, SEASON_NOTICES[season]);
        const [own, summer] = [said(draw), said((p) => FRONT_PAINTERS[name](p))];
        for (const other of elsewhere) expect(own, name).not.toMatch(NAMES[other].words);
        for (const month of monthsIn(draw)) expect(NAMES[season].months).toContain(month);
        expect(own).not.toBe(summer);
        for (const lasting of name === 'noticeTrains' ? ['発車時刻表', 'さがしています', 'おしらせ'] : name === 'noticeSeason' ? ['路線図', 'ごみ'] : ['つめた〜い']) expect(own).toContain(lasting);
      }
      expect(Object.values(SEASON_NOTICES[season]).some((each) => Object.values(SUMMER_NOTICES).includes(each as never))).toBe(false);
    });
  });

  it('show a season’s own signs in no other: a snow crystal only in winter, a red maple leaf only in autumn', () => {
    // Its first ray is every crystal's, plain or rich.
    for (const [sign, calls, own] of [[(p: Print) => crystal(p, 0, 1), 2, 'winter'], [(p: Print) => maple(p), 5, 'autumn']] as const) {
      const outline = small(sign).split('\n').slice(0, calls).join('\n');
      const shown = OTHERS.filter((season) => Object.values(SEASON_SHEETS).some((versions) => small((versions[season] as Version).draw).includes(outline)));
      expect(shown).toEqual([own]);
    }
  });

  it('import nothing of the chunk the summer’s drawings are in, which is asked for again at another address where it fails (main.ts)', () => {
    for (const file of ['table', 'figures', 'scenery', 'dye', 'pictures', 'things']) {
      const text = readFileSync(fileURLToPath(new URL(`./${file}.ts`, import.meta.url)), 'utf8');
      const from = [...text.matchAll(/^import (type )?.*from '([^']+)';$/gm)].filter(([, type]) => !type).map(([, , path]) => path!);
      // The kit is the page's own: Posters.ts draws with it.
      expect(from.filter((path) => path.startsWith('../figures/') && path !== '../figures/kit'), file).toEqual([]);
    }
  });

  it('are set in the faces that are shipped: the summer’s files and the seasons’', () => {
    const held = (face: Face): Set<number> => new Set(['poster', 'seasons'].flatMap((set) => [...cmapCodePoints(readWoff2(new Uint8Array(readFileSync(fileURLToPath(new URL(`../../../assets/fonts/${set}-${face}.woff2`, import.meta.url))))))]));
    const all = [
      ...Object.values(SEASON_SHEETS).flatMap((versions) => Object.values(versions)),
      ...OTHERS.flatMap((season) => SEASON_FRONTS.map((name) => ({ draw: (p: Print) => FRONT_PAINTERS[name](p, SEASON_NOTICES[season]) }))),
    ].flatMap((sheet) => typeOf(sheet));
    for (const face of ['gothic', 'mincho', 'round'] as const) {
      const characters = held(face);
      expect([...new Set(all.filter((type) => type.face === face).flatMap(({ text }) => [...text]))].filter((c) => !characters.has(c.codePointAt(0)!)), face).toEqual([]);
    }
  });
});

describe('a dye', () => {
  const dye = [[60, 180, 0x000000, 0x808080, 0xffffff], [340, 20, 0x100000, 0xff0000]] as const;
  it('takes what lies between its hues by its lightness, from dark to light, its opacity kept, and round the wheel’s end', () => {
    expect(dipped('#00ff00', dye)).toBe('#979797');
    expect(dipped('#003300', dye)).toBe('#1e1e1e');
    expect(dipped('#00ff0080', dye)).toBe('#97979780');
    // Hue 0, between 340 and 20.
    expect(dipped('#ff0000', dye)).toBe('#580000');
  });
  it('leaves the others, and what has no colour at all where red is not dipped', () => {
    expect(dipped('#0000ff', dye)).toBe('#0000ff');
    expect(dipped('#777777', [[60, 180, 0, 0xffffff]])).toBe('#777777');
  });
});
