/**
 * What `index.html` shows before the ride's code has run, in the palette's colours: the sky of the hour
 * the ride opens in, as `--first-sky`, `--first-ink` for the words on it, and the browser's theme colour.
 * Written into the page at build time (vite.config.ts), as src/palette.ts is the one place colours live.
 */
import type { HtmlTagDescriptor, Plugin } from 'vite';
import { SKY_STOPS_DEG } from '../src/config.ts';
import { DUSK, GOLDEN_HOUR, NIGHT, SUMMER_DAY, UI_COLORS, type Palette } from '../src/palette.ts';
import { HOUR_PARAM, TIME_PARAM, TIME_STORAGE_KEY } from '../src/render/timeOfDay.ts';

/** The hours a rider can hold, by their names in the time setting. The passing day opens in the first. */
export const FIRST_SKIES = { day: SUMMER_DAY, golden: GOLDEN_HOUR, dusk: DUSK, night: NIGHT } as const satisfies Record<string, Palette>;

/**
 * How far down the page each of the sky's colours lies (%), by its height in the sky ({@link SKY_STOPS_DEG}):
 * mostly the deep sky, on which the words are read, and the pale horizon at the foot of it.
 */
export const SKY_AT: Readonly<Record<(typeof SKY_STOPS_DEG)[number], number>> = { 0: 100, 3.5: 95, 7: 87, 10.5: 76, 15: 50, 40: 0 };

export const hex = (colour: number): string => `#${colour.toString(16).padStart(6, '0')}`;

export function skyGradient(hour: Palette): string {
  const stops = SKY_STOPS_DEG.map((deg, i) => `${hex(hour.skyAway[i]!)} ${SKY_AT[deg]}%`);
  return `linear-gradient(${stops.reverse().join(', ')})`;
}

export function firstPaintCss(): string {
  const { day, ...held } = FIRST_SKIES;
  return [
    `:root { --first-ink: ${hex(UI_COLORS.ink)}; --first-sky: ${skyGradient(day)}; }`,
    ...Object.entries(held).map(([name, hour]) => `:root[data-hour="${name}"] { --first-sky: ${skyGradient(hour)}; }`),
  ].join('\n');
}

/** The hour the ride begins in, as main.ts will find it, from where it was left (index.html, `comeback`) or the address: no day sky flashes up before a night. */
const HOUR_SCRIPT = `try {
  const from = new URLSearchParams(comeback.taken?.search ?? location.search);
  const time = from.get('${TIME_PARAM}') ?? localStorage.getItem('${TIME_STORAGE_KEY}') ?? 'auto';
  document.documentElement.dataset.hour = time === 'auto' ? (from.get('${HOUR_PARAM}') ?? '') : time;
} catch {}`;

export function firstPaintTags(): HtmlTagDescriptor[] {
  return [
    { tag: 'meta', attrs: { name: 'theme-color', content: hex(UI_COLORS.surface) }, injectTo: 'head' },
    { tag: 'style', children: firstPaintCss(), injectTo: 'head' },
    { tag: 'script', children: HOUR_SCRIPT, injectTo: 'head' },
  ];
}

export const firstPaint = (): Plugin => ({ name: 'window-seat:first-paint', transformIndexHtml: () => firstPaintTags() });
