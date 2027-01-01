import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DAY_STATIONS } from '../src/config';
import * as palette from '../src/palette';
import { TIME_CHOICES } from '../src/render/timeOfDay';
import { SEASONS } from '../src/sim/season';
import { hex, SKY_AT, skyGradient } from '../src/ui/firstSky';
import { FIRST_SKIES, firstPaintCss, firstPaintTags, inkOn, seasonSkies } from './first-paint';

const read = (path: string): string => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8');
const html = read('index.html');
const meta = (name: string): string | undefined => html.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`))?.[1];

const luminance = (colour: number): number => {
  const [r = 0, g = 0, b = 0] = [16, 8, 0].map((shift) => {
    const v = ((colour >> shift) & 255) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe('the first paint', () => {
  it('has a sky for every hour a rider can hold, and opens in the hour the passing day does', () => {
    expect(Object.keys(FIRST_SKIES)).toEqual(TIME_CHOICES.filter((choice) => choice !== 'auto'));
    expect(Object.keys(FIRST_SKIES)[0]).toBe(DAY_STATIONS[0].hour);
    const css = firstPaintCss();
    expect(css).toContain(`:root[data-hour="night"] { --first-sky: linear-gradient(${hex(palette.NIGHT.skyAway[5])} 0%`);
    for (const name of ['--first-sky', '--first-ink']) {
      expect(css).toContain(`${name}: `);
      expect(html).toContain(`var(${name})`);
    }
  });

  /** How clearly the words stand on a sky. */
  const contrast = (hour: Pick<palette.Palette, 'skyAway'>): number => {
    const [dark, light] = [luminance(inkOn(hour)) + 0.05, luminance(hour.skyAway[4]) + 0.05].sort((a, b) => a - b) as [number, number];
    return light / dark;
  };

  it('has its words clear of the sky they stand on, at every hour', () => {
    // Half way down the page.
    expect(SKY_AT[15]).toBe(50);
    const skies = SEASONS.flatMap((season) => Object.entries(seasonSkies(palette.SEASON_COLOURS[season]) ?? {}).map(([name, hour]) => [`${season}: ${name}`, hour] as const));
    for (const [name, hour] of [...Object.entries(FIRST_SKIES), ...skies]) {
      expect(contrast(hour), name).toBeGreaterThan(4.5);
    }
    for (const hour of Object.values(FIRST_SKIES)) expect(inkOn(hour)).toBe(palette.UI_COLORS.ink);
  });

  it('has them dark on a pale sky, as winter and spring have by day, and light again at its night (#364)', () => {
    const pale = { skyAway: [0xe8f3fa, 0xcfe6f8, 0xa9d2f4, 0x86bef0, 0x6aacea, 0x4f97e0] } as const;
    expect(contrast(pale)).toBeGreaterThan(4.5);
    const css = firstPaintCss(['winter'], { ...palette.SEASON_COLOURS, winter: { hours: { day: { clear: pale } } } });
    const ink = (root: string): string | undefined => css.split('\n').find((rule) => rule.startsWith(`${root} {`))?.match(/--first-ink: (#\w+)/)?.[1];
    expect(ink(':root')).toBe(hex(palette.UI_COLORS.ink));
    expect(ink(':root[data-season="winter"]')).toBe(hex(palette.UI_COLORS.surface));
    expect(ink(':root[data-season="winter"][data-hour="night"]')).toBe(hex(palette.UI_COLORS.ink));
  });

  it('has the skies of a season that has its own, every hour of it, and of none that is not offered (#364)', () => {
    const { NIGHT, GOLDEN_HOUR, SEASON_COLOURS } = palette;
    const winter = { hours: { day: { clear: { skyAway: NIGHT.skyAway } } } };
    const css = firstPaintCss(['summer', 'autumn', 'winter'], { ...SEASON_COLOURS, autumn: { hours: { day: { clear: { stars: 1 } } } }, winter });
    expect(css).toContain(`:root[data-season="winter"] { --first-sky: ${skyGradient(NIGHT)}; `);
    // Summer's golden hour, over winter's day.
    expect(css).toContain(`:root[data-season="winter"][data-hour="golden"] { --first-sky: ${skyGradient(GOLDEN_HOUR)}; `);
    expect(css).not.toContain('autumn');
    expect(firstPaintCss(['summer'], { ...SEASON_COLOURS, winter })).not.toContain('data-season');
  });

  it('takes every colour from the palette, the page’s own style and the icon too', () => {
    const known = new Set((JSON.stringify(Object.values(palette)).match(/\d+/g) ?? []).map((n) => hex(Number(n))));
    // The black behind the canvas is no colour of ours.
    const used = [...`${html}${JSON.stringify(firstPaintTags())}${read('src/assets/icon.svg')}`.matchAll(/#[0-9a-f]{3,8}\b/gi)].map((m) => m[0]).filter((c) => c !== '#000');
    expect(used.length).toBeGreaterThan(8);
    for (const colour of used) expect(known, colour).toContain(colour);
  });
});

describe('what a search engine and a shared link are told', () => {
  it('is one page, whatever its query', () => {
    const { length } = [...html.matchAll(/https:\/\/zeikar\.dev\/window-seat\/(?!share\.jpg)[^"]/g)];
    expect(length).toBe(0);
    expect(html).toContain('<link rel="canonical" href="https://zeikar.dev/window-seat/" />');
    expect(meta('og:url')).toBe('https://zeikar.dev/window-seat/');
    expect(read('public/sitemap.xml')).toContain('<loc>https://zeikar.dev/window-seat/</loc>');
  });

  it('fits what they show: a title, a line and a picture of the size the tags say', () => {
    expect(html.match(/<title>([^<]*)<\/title>/)![1]!.length).toBeLessThanOrEqual(60);
    const description = meta('description')!;
    expect(description.length).toBeGreaterThan(70);
    expect(description.length).toBeLessThanOrEqual(160);
    const card = readFileSync(fileURLToPath(new URL('../public/share.jpg', import.meta.url)));
    // A baseline or progressive JPEG's frame header: its height and width.
    let at = 2;
    while (![0xc0, 0xc2].includes(card[at + 1]!)) at += 2 + card.readUInt16BE(at + 2);
    expect([card.readUInt16BE(at + 7), card.readUInt16BE(at + 5)]).toEqual([1200, 630]);
    expect([meta('og:image:width'), meta('og:image:height')]).toEqual(['1200', '630']);
    expect(card.length).toBeLessThan(200_000);
  });

  it('has JSON-LD that parses and says that it is free', () => {
    const data = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1]!) as Record<string, unknown>;
    expect(data).toMatchObject({ '@type': 'WebApplication', name: 'Window Seat', isAccessibleForFree: true, offers: { price: 0 } });
  });

  it('finds the name and what the page is in the HTML itself', () => {
    expect(html.match(/<h1>([^<]*)<\/h1>/)![1]).toBe('Window Seat');
    expect(html).toMatch(/<p class="about">[^<]{60,}<\/p>/);
  });
});
