import { appendFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TREE_PAINT_BUDGET_MS } from './budgets';

// What painting the trees' pictures (#136) costs the start of the ride: not part of the suite. The
// timing job runs it (`WS_TIMING=1 npx playwright test --project=timing e2e/tree-paint.trend.ts`).
// Every sample is a page in a browser of its own, so no program is in a cache, at the station the ride opens at.
// - `steps`: each step of the painting, the GPU waited for before and after.
//   Other work of the page's can land on the GPU meanwhile (the station signs' font arrives then): a
//   single load's step may stand over its 50 ms for that, so the median of the loads is what the
//   budget judges, and each load's is shown beside an empty step timed just before it.
// - the ride: when its first frame is done, and the longest of the frames after it, with the
//   painting and without (`?treepaint=off`), in turn.

const LOADS = Number(process.env.WS_TREE_LOADS ?? 3);
const FRAMES = 20;
const WORST = { low: 372, high: 214 };

interface Start { readonly first: number; readonly frames: number[]; readonly steps: { what: string; pictures: number; ms: number; script?: number; at?: number; idle?: number }[]; readonly font: number }

const median = (v: readonly number[]): number => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]!;

// Seed 7, the suite's, and of 400 seeds the one whose first pictures are the most to paint (texels, #279).
for (const [quality, seed] of [['low', 7], ['low', WORST.low], ['high', 7], ['high', WORST.high]] as const) {
  test(`painting the trees at the start, ${quality}, seed ${seed}`, async ({ playwright, baseURL, launchOptions }, testInfo) => {
    const load = async (mode: string): Promise<Start> => {
      const browser = await playwright.chromium.launch(launchOptions);
      const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
      await page.addInitScript((count) => {
        document.fonts.addEventListener('loadingdone', () => ((window as { __font?: number }).__font ??= performance.now()));
        const request = window.requestAnimationFrame.bind(window);
        const ends: number[] = [];
        window.requestAnimationFrame = (callback) =>
          request((time) => {
            const from = performance.now();
            const before = window.__windowSeat?.frames ?? 0;
            callback(time);
            const h = window.__windowSeat;
            if (!h || h.frames === before || ends.length > count) return;
            const gl = document.querySelector<HTMLCanvasElement>('#app canvas')!.getContext('webgl2')!;
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
            const now = performance.now();
            ends.push(ends.length === 0 ? now : now - from);
            (window as { __ends?: number[] }).__ends = ends;
          });
      }, FRAMES);
      await page.goto(`${baseURL}?seed=${seed}&time=golden&quality=${quality}${mode && `&treepaint=${mode}`}`);
      await page.waitForFunction((n) => ((window as { __ends?: number[] }).__ends?.length ?? 0) > n, FRAMES, { timeout: 120_000 });
      const start = await page.evaluate(() => {
        const w = window as { __ends?: number[]; __treeSteps?: Start['steps']; __font?: number };
        return { ends: w.__ends!, steps: w.__treeSteps!, font: w.__font ?? 0 };
      });
      await browser.close();
      return { first: start.ends[0]!, frames: start.ends.slice(1), steps: start.steps, font: start.font };
    };
    const samples: Record<string, Start[]> = { '': [], off: [], steps: [] };
    for (let i = 0; i < LOADS; i++) for (const mode of Object.keys(samples)) samples[mode]!.push(await load(mode));

    const ms = (v: number): string => v.toFixed(1);
    const of = (f: (s: Start) => number, mode: string): string => {
      const v = samples[mode]!.map(f);
      return `${ms(median(v))} (${ms(Math.min(...v))}–${ms(Math.max(...v))})`;
    };
    const sum = (s: Start, what: string, first: boolean): number => {
      const all = s.steps.filter((step) => step.what === what);
      return (first ? all.slice(0, 1) : all.slice(1)).reduce((t, step) => t + step.ms, 0);
    };
    const longest = (s: Start, what: string): number => Math.max(0, ...s.steps.filter((step) => step.what === what).slice(1).map((step) => step.ms));
    const { steps } = samples.steps![0]!;
    const before = median(samples.steps!.map((s) => ['brush', 'clumps', 'clear', 'pictures'].reduce((t, what) => t + sum(s, what, true), 0)));
    const later = median(samples.steps!.map((s) => longest(s, 'pictures')));
    const within = (v: number, budget: number): string => `${v.toFixed(1)} of ${budget} (${v <= budget ? 'within' : '**over**'})`;
    const drawn = steps.filter((s) => s.what === 'pictures').map((s) => s.pictures);
    const lines = [
      `## Painting the trees at the start (${quality}, seed ${seed}, SwiftShader runner)`, '',
      `Median (fastest–slowest) of ${LOADS} loads, ms. Pictures before the first frame ${drawn[0]}, then ${drawn.slice(1).join(' + ')}.`, '',
      '| Step | ms |', '|---|---|',
      `| the brush's program | ${of((s) => sum(s, 'brush', true), 'steps')} |`,
      `| the clumps | ${of((s) => sum(s, 'clumps', true), 'steps')} |`,
      `| clearing the atlas | ${of((s) => sum(s, 'clear', true), 'steps')} |`,
      `| the first pictures: lists (CPU) | ${of((s) => sum(s, 'lists', true), 'steps')} |`,
      `| the first pictures: painting | ${of((s) => sum(s, 'pictures', true), 'steps')} |`,
      `| all the others: lists and painting | ${of((s) => sum(s, 'lists', false) + sum(s, 'pictures', false), 'steps')} |`,
      `| **before the first frame, on the GPU** | ${within(before, TREE_PAINT_BUDGET_MS.beforeFirstFrame[quality])} |`,
      `| **the longest step after it** | ${within(later, TREE_PAINT_BUDGET_MS.laterStep)} |`,
      `| the later steps, in order (medians) | ${steps.filter((s) => s.what === 'pictures').slice(1).map((_, i) => ms(median(samples.steps!.map((s) => s.steps.filter((step) => step.what === 'pictures')[i + 1]!.ms)))).join(', ')} |`,
      `| where the longest later step stood, load by load | ${samples.steps!.map((s) => { const all = s.steps.filter((step) => step.what === 'pictures'); const worst = all.slice(1).reduce((a, b) => (b.ms > a.ms ? b : a)); return `no. ${all.indexOf(worst)}: ${ms(worst.ms)}, of it script ${ms(worst.script!)}, at ${worst.at!.toFixed(0)} (first frame ${s.first.toFixed(0)}, fonts ${s.font.toFixed(0)}), an empty step before it ${ms(worst.idle!)}`; }).join('; ')} |`,
      `| the longest later step | ${of((s) => longest(s, 'pictures'), 'steps')} |`, '',
      '| The ride | painting | `treepaint=off` |', '|---|---|---|',
      `| first frame done, from the page's start | ${of((s) => s.first, '')} | ${of((s) => s.first, 'off')} |`,
      `| longest of the next ${FRAMES} frames | ${of((s) => Math.max(...s.frames), '')} | ${of((s) => Math.max(...s.frames), 'off')} |`,
      `| median of them | ${of((s) => median(s.frames), '')} | ${of((s) => median(s.frames), 'off')} |`, '',
    ].join('\n');
    console.log(lines);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines}\n`);
    await testInfo.attach('tree-paint.json', { body: JSON.stringify(samples), contentType: 'application/json' });
    expect(samples.steps![0]!.steps.length).toBeGreaterThan(0);
  });
}
