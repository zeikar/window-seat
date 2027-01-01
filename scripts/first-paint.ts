/**
 * What `index.html` shows before the ride's code has run, in the palette's colours: the sky of the hour and the season
 * the ride opens in, as `--first-sky`, `--first-ink` for the words on it, and the browser's theme colour.
 * Written into the page at build time (vite.config.ts), as src/palette.ts is the one place colours live.
 */
import type { HtmlTagDescriptor, Plugin } from 'vite';
import { DUSK, GOLDEN_HOUR, NIGHT, SEASON_COLOURS, SUMMER_DAY, UI_COLORS, type Palette, type SeasonColours } from '../src/palette.ts';
import { SEASON_PARAM, SEASON_STORAGE_KEY } from '../src/render/seasonSetting.ts';
import { HOUR_PARAM, TIME_PARAM, TIME_STORAGE_KEY } from '../src/render/timeOfDay.ts';
import { SEASONS, SEASONS_READY, type Season } from '../src/sim/season.ts';
import { hex, skyGradient } from '../src/ui/firstSky.ts';

/** The hours a rider can hold, by their names in the time setting. The passing day opens in the first. */
export const FIRST_SKIES = { day: SUMMER_DAY, golden: GOLDEN_HOUR, dusk: DUSK, night: NIGHT } as const satisfies Record<string, Palette>;

type FirstSkies = Readonly<Record<keyof typeof FIRST_SKIES, Pick<Palette, 'skyAway'>>>;

/** Those of a season, or null where all are summer's. */
export function seasonSkies({ hours }: SeasonColours): FirstSkies | null {
  const sky = (name: keyof FirstSkies) => ({ skyAway: hours?.[name]?.clear?.skyAway ?? FIRST_SKIES[name].skyAway });
  const skies = { day: sky('day'), golden: sky('golden'), dusk: sky('dusk'), night: sky('night') };
  return Object.entries(skies).some(([name, { skyAway }]) => skyAway !== FIRST_SKIES[name as keyof FirstSkies].skyAway) ? skies : null;
}

/** `colours` is given by tests alone. */
export function firstPaintCss(offered: readonly Season[] = SEASONS_READY, colours: Readonly<Record<Season, SeasonColours>> = SEASON_COLOURS): string {
  // The passing day opens by day, and names no hour.
  const rules = ({ day, ...held }: FirstSkies, root: string): string[] => [
    `${root} { --first-sky: ${skyGradient(day)}; }`,
    ...Object.entries(held).map(([name, hour]) => `${root}[data-hour="${name}"] { --first-sky: ${skyGradient(hour)}; }`),
  ];
  const seasons = offered.flatMap((season) => {
    const skies = seasonSkies(colours[season]);
    return skies ? rules(skies, `:root[data-season="${season}"]`) : [];
  });
  return [`:root { --first-ink: ${hex(UI_COLORS.ink)}; }`, ...rules(FIRST_SKIES, ':root'), ...seasons].join('\n');
}

/** The hour and the season the ride begins in, as main.ts will find them, from where it was left (index.html, `comeback`) or the address: no day sky flashes up before a night, and no summer's before a winter. */
const beginsIn = (offered: readonly Season[]): string => `try {
  const from = new URLSearchParams(comeback.taken?.search ?? location.search);
  const season = [from.get('${SEASON_PARAM}'), localStorage.getItem('${SEASON_STORAGE_KEY}')].find((name) => ${JSON.stringify(offered)}.includes(name));
  if (season) document.documentElement.dataset.season = season;
  const time = from.get('${TIME_PARAM}') ?? localStorage.getItem('${TIME_STORAGE_KEY}') ?? 'auto';
  document.documentElement.dataset.hour = time === 'auto' ? (from.get('${HOUR_PARAM}') ?? '') : time;
} catch {}`;

export function firstPaintTags(offered: readonly Season[] = SEASONS_READY): HtmlTagDescriptor[] {
  return [
    { tag: 'meta', attrs: { name: 'theme-color', content: hex(UI_COLORS.surface) }, injectTo: 'head' },
    { tag: 'style', children: firstPaintCss(offered), injectTo: 'head' },
    { tag: 'script', children: beginsIn(offered), injectTo: 'head' },
  ];
}

/** An e2e or dev build's address may name any season. */
export const firstPaint = (): Plugin => {
  let offered = SEASONS_READY;
  return {
    name: 'window-seat:first-paint',
    config: (_, { mode, command }) => void (offered = mode === 'e2e' || command === 'serve' ? SEASONS : SEASONS_READY),
    transformIndexHtml: () => firstPaintTags(offered),
  };
};
