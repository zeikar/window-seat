import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import { preview } from 'vite';
import { BASE } from '../vite.config.ts';
import type {} from '../src/debug.ts';

/*
 * The survey ride: photographs of many places on the line, over seeds, hours, weathers and presets, laid on
 * sheets to look through. No test can see that a picture is dull or odd, so this is looked through after each
 * batch of work (docs/PLAN.md, section 9).
 *
 *   npm run survey                       # builds, then writes survey/<ride>.jpg and survey/index.txt
 *   npm run survey -- day-high rain-low  # these rides alone
 *   npm run survey -- "mine|seed=11&time=day&weather=clear&quality=high|9000|40"   # one's own: from 9000 m on, every 40 m
 *
 * A picture's place is in index.txt, as the query that opens it (`freeze` in metres).
 */

interface SurveyRide {
  readonly name: string;
  readonly query: string;
  /** Where its first picture is taken, and how far it is to the next (m). */
  readonly from: number;
  readonly every: number;
  /** With the carriage round the window, as a rider sees it; else all that is out there. */
  readonly carriage: boolean;
}

const ride = (name: string, query: string, from: number, every: number, carriage = false): SurveyRide => ({ name, query, from, every, carriage });

/** The steps are no divisor of a chunk's 200 m, or of what else comes round again. */
const RIDES: readonly SurveyRide[] = [
  ride('day-high', 'seed=11&time=day&weather=clear&quality=high', 900, 1660),
  ride('day-low', 'seed=91&time=day&weather=clear&quality=low', 1700, 2290),
  ride('evening-high', 'seed=58&time=golden&weather=clear&quality=high', 1300, 1870),
  ride('dusk-medium', 'seed=23&time=dusk&weather=clear&quality=medium', 700, 1430),
  ride('night-high', 'seed=37&time=night&weather=clear&quality=high', 1100, 1730),
  ride('rain-medium', 'seed=77&time=day&weather=rain&quality=medium', 600, 1910),
  ride('rain-night-low', 'seed=5&time=night&weather=rain&quality=low', 1500, 2110),
  ride('seat-day', 'seed=64&time=day&weather=clear&quality=medium', 800, 1570, true),
  ride('seat-evening', 'seed=42&time=golden&weather=clear&quality=high', 1900, 1790, true),
];

const PICTURES = 12;
const COLUMNS = 3;
const VIEW = { width: 1280, height: 720 };
const SHEET_PICTURE_WIDTH = 660;
/** So many rides at once: each draws on the CPU, with several threads of its own. */
const AT_ONCE = Number(process.env.AT_ONCE ?? 2);

function chosen(args: readonly string[]): SurveyRide[] {
  if (args.length === 0) return [...RIDES];
  return args.map((arg) => {
    const [name = '', query, from, every, carriage] = arg.split('|');
    if (query !== undefined) return ride(name, query, Number(from ?? 0), Number(every ?? 500), carriage === 'seat');
    const known = RIDES.find((r) => r.name === name);
    if (!known) throw new Error(`no ride ${name}: ${RIDES.map((r) => r.name).join(', ')}, or "name|query|from|every|seat"`);
    return known;
  });
}

/** Take a ride's pictures, as data URLs, with where each was taken (m). */
async function photograph(browser: Browser, url: string, r: SurveyRide): Promise<{ at: number; picture: string }[]> {
  const page = await browser.newPage({ viewport: VIEW });
  await page.goto(`${url}?${r.query}&freeze=${r.from}`, { timeout: 120_000 });
  await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 6, null, { timeout: 120_000 });
  await page.evaluate((carriage) => window.__windowSeat!.setCarriageVisible(carriage), r.carriage);
  const out: { at: number; picture: string }[] = [];
  for (let i = 0; i < PICTURES; i++) {
    out.push(
      await page.evaluate((metres) => {
        const seat = window.__windowSeat!;
        // In long steps on the way; the last draws the place it has come to.
        if (metres > 0) seat.fastForward(metres, 200);
        seat.fastForward(1e-6, 1e-6);
        return { at: seat.distance, picture: document.querySelector('canvas')!.toDataURL('image/jpeg', 0.92) };
      }, i > 0 ? r.every : 0),
    );
  }
  await page.close();
  return out;
}

/** Lay a ride's pictures out on one sheet, each with its place under it. */
async function sheet(browser: Browser, pictures: readonly { at: number; picture: string }[], path: string): Promise<void> {
  const page = await browser.newPage({ viewport: { width: COLUMNS * (SHEET_PICTURE_WIDTH + 4), height: 800 } });
  const cells = pictures.map((p) => `<figure><img src="${p.picture}"><figcaption>${Math.round(p.at)} m</figcaption></figure>`).join('');
  await page.setContent(`<style>body{margin:0;display:grid;grid-template-columns:repeat(${COLUMNS},1fr);font:14px sans-serif}figure{margin:2px;position:relative}img{width:100%;display:block}figcaption{position:absolute;left:6px;top:4px;color:#fff;text-shadow:0 0 3px #000}</style>${cells}`);
  await page.screenshot({ path, fullPage: true, type: 'jpeg', quality: 88 });
  await page.close();
}

async function main(args: readonly string[]): Promise<void> {
  const rides = chosen(args);
  const out = resolve('survey');
  mkdirSync(out, { recursive: true });
  const server = await preview({ mode: 'e2e', build: { outDir: 'dist-e2e' }, preview: { port: 4175 } });
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const url = new URL(BASE, server.resolvedUrls!.local[0]).href;
  const index: string[] = [];
  try {
    const waiting = [...rides];
    const work = async (): Promise<void> => {
      for (let r = waiting.shift(); r; r = waiting.shift()) {
        const pictures = await photograph(browser, url, r);
        await sheet(browser, pictures, join(out, `${r.name}.jpg`));
        for (const { at } of pictures) index.push(`${r.name}\t?${r.query}&freeze=${Math.round(at)}`);
        writeFileSync(join(out, 'index.txt'), `${index.join('\n')}\n`);
        console.log(`survey: ${r.name}`);
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
  } finally {
    await browser.close();
    await server.close();
  }
  console.log(`survey: ${rides.length * PICTURES} pictures on ${rides.length} sheets in ${out}`);
}

await main(process.argv.slice(2));
