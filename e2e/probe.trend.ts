import { execSync, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, symlinkSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, test, type Page } from '@playwright/test';
import { preview } from 'vite';
import { PRE_EPIC_COMMIT } from './budgets';

// A probe, not for main (#327): where the frame's time goes on this runner, in the old build and the new.
const ROOT = resolve(import.meta.dirname, '..');
const sh = (c: string, cwd = ROOT): string => {
  const r = spawnSync('bash', ['-c', c], { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
  return (r.stdout + (r.status ? r.stderr : '')).trim();
};
const out = (...a: unknown[]): void => console.log('PROBE', ...a);

const INIT = `(() => {
  const P = WebGL2RenderingContext.prototype, names = new Map(), of = new Map();
  let current = null; const px = new Uint8Array(4);
  const wrap = (n, f) => { const o = P[n]; P[n] = function (...a) { return f.call(this, o, a); }; };
  wrap('shaderSource', function (o, a) { const m = /#define SHADER_NAME (\\S+)/.exec(a[1]); if (m) names.set(a[0], m[1]); return o.apply(this, a); });
  wrap('attachShader', function (o, a) { if (names.has(a[1])) of.set(a[0], names.get(a[1])); return o.apply(this, a); });
  wrap('useProgram', function (o, a) { current = a[0]; return o.apply(this, a); });
  window.__t = null; window.__skip = null;
  for (const n of ['drawElements', 'drawElementsInstanced', 'drawArrays', 'drawArraysInstanced']) wrap(n, function (o, a) {
    const name = of.get(current) ?? '?';
    if (window.__skip && window.__skip(name)) return;
    if (!window.__t) return o.apply(this, a);
    this.readPixels(0, 0, 1, 1, this.RGBA, this.UNSIGNED_BYTE, px);
    const t0 = performance.now();
    o.apply(this, a);
    this.readPixels(0, 0, 1, 1, this.RGBA, this.UNSIGNED_BYTE, px);
    const t = performance.now() - t0;
    window.__t.push([name, t]);
  });
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (k, o) { return get.call(this, k, /noaa/.test(location.hash) && o ? { ...o, antialias: false } : o); };
})()`;

const draw = (page: Page, seconds: number): Promise<number[]> =>
  page.evaluate((s) => {
    const o: number[] = [];
    const end = performance.now() + s * 1000;
    while (performance.now() < end) {
      const t0 = performance.now();
      window.__windowSeat!.readPixel(0.5, 0.5);
      o.push(performance.now() - t0);
    }
    return o;
  }, seconds);
const med = (a: number[]): string => [...a].sort((x, y) => x - y)[a.length >> 1]!.toFixed(0);

/** The GPU process's CPU (user, system: s), page faults and context switches. */
function gpu(root: number): { pid: number; u: number; s: number; f: number; cs: number } {
  const all = readdirSync('/proc').filter((d) => /^\d+$/.test(d));
  for (const pid of all) {
    try {
      const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8');
      if (!cmd.includes('--type=gpu-process')) continue;
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      const a = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      let cs = 0;
      for (const t of readdirSync(`/proc/${pid}/task`)) for (const m of readFileSync(`/proc/${pid}/task/${t}/status`, 'utf8').matchAll(/ctxt_switches:\s+(\d+)/g)) cs += Number(m[1]);
      return { pid: Number(pid), u: Number(a[11]) / 100, s: Number(a[12]) / 100, f: Number(a[7]), cs };
    } catch {}
  }
  void root;
  return { pid: 0, u: 0, s: 0, f: 0, cs: 0 };
}

test('probe', async () => {
  test.setTimeout(780_000);
  out(sh("lscpu | grep -E 'Model name|^CPU\\(s\\)|Thread|MHz|L2|L3|Hyper'").replace(/\s+/g, ' '), '|', sh('uname -r'), '|', sh('cat /sys/kernel/mm/transparent_hugepage/enabled; free -m | head -2 | tail -1'));
  out(sh("grep -m1 flags /proc/cpuinfo").slice(0, 1800));
  const old = '/tmp/ws-pre';
  if (!existsSync(old)) {
    if (sh(`git cat-file -t ${PRE_EPIC_COMMIT}`) !== 'commit') sh(`git fetch --depth 1 origin ${PRE_EPIC_COMMIT}`);
    sh(`git worktree add --detach ${old} ${PRE_EPIC_COMMIT}`);
    symlinkSync(join(ROOT, 'node_modules'), join(old, 'node_modules'), 'dir');
    execSync(`${process.execPath} ${join(ROOT, 'node_modules/vite/bin/vite.js')} build --mode e2e --outDir dist-e2e`, { cwd: old, stdio: 'ignore' });
  }
  const bases = [] as string[];
  for (const root of [old, ROOT]) bases.push((await preview({ root, configFile: false, base: '/window-seat/', build: { outDir: 'dist-e2e' }, preview: { port: 0 }, logLevel: 'warn' })).resolvedUrls!.local[0]!);
  const perf = sh('which perf || (sudo -n apt-get install -y -q linux-tools-common linux-tools-$(uname -r) >/dev/null 2>&1; which perf)').split('\n').pop();
  out('perf', perf);
  const run = async (label: string, base: string, o: { hash?: string; w?: number; h?: number; view?: string; full?: boolean; args?: string[] } = {}): Promise<void> => {
    const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', ...(o.args ?? [])] });
    const page = await browser.newPage({ viewport: { width: o.w ?? 1280, height: o.h ?? 720 } });
    await page.addInitScript(INIT);
    await page.goto(`${base}?seed=7&${o.view ?? 'freeze=500'}&quality=low${o.hash ? `#${o.hash}` : ''}`);
    await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 2, null, { timeout: 120_000 });
    await page.waitForTimeout(3000);
    const looped = await draw(page, 3);
    await page.evaluate(() => void (window.requestAnimationFrame = () => 0));
    await draw(page, 1);
    const a = gpu(0), t0 = performance.now();
    const times = await draw(page, 5);
    const b = gpu(0), wall = (performance.now() - t0) / 1000, n = times.length;
    out(label, `looped ${med(looped)} ms; alone ${med(times)} ms (${n}); per frame: gpu user ${(((b.u - a.u) / n) * 1000).toFixed(0)} ms, sys ${(((b.s - a.s) / n) * 1000).toFixed(0)} ms, faults ${((b.f - a.f) / n).toFixed(0)}, switches ${((b.cs - a.cs) / n).toFixed(0)}; cores ${((b.u + b.s - a.u - a.s) / wall).toFixed(2)}`);
    if (o.full) {
      const layers = await page.evaluate(() => {
        const w = window as unknown as { __t: [string, number][] | null };
        const sums: Record<string, number[]> = {};
        for (let i = 0; i < 3; i++) {
          w.__t = [];
          window.__windowSeat!.readPixel(0.5, 0.5);
          const one: Record<string, number> = {};
          for (const [k, t] of w.__t) one[k] = (one[k] ?? 0) + t;
          for (const k in one) (sums[k] ??= []).push(one[k]!);
          (sums['#' + 'draws'] ??= []).push(w.__t.length);
        }
        w.__t = null;
        return sums;
      });
      out(label, 'layers', Object.entries(layers).map(([k, v]) => [k, Number(med(v))] as const).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join(', '));
    }
    await browser.close();
  };
  // perf needs the page to be drawing while it records.
  const withPerf = async (label: string, base: string): Promise<void> => {
    if (!perf) return;
    const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(`${base}?seed=7&freeze=500&quality=low`);
    await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 2, null, { timeout: 120_000 });
    await page.waitForTimeout(3000);
    const { pid } = gpu(0);
    const drawing = draw(page, 7);
    const { spawn } = await import('node:child_process');
    await new Promise((r) => spawn('bash', ['-c', `sudo -n ${perf} record -e cpu-clock -F 499 -o /tmp/p.data -p ${pid} -- sleep 5 > /tmp/perf.log 2>&1`]).on('close', r));
    await drawing;
    out(label, 'perf by dso\n' + sh(`sudo -n ${perf} report -i /tmp/p.data --sort dso --stdio 2>/dev/null | grep -v '^#' | grep -v '^$' | head -12`));
    out(label, 'perf by symbol\n' + sh(`sudo -n ${perf} report -i /tmp/p.data --sort dso,symbol --stdio 2>/dev/null | grep -v '^#' | grep -v '^$' | head -40 | cut -c1-150`));
    await browser.close();
  };
  const [pre, now] = bases as [string, string];
  await run('pre', pre, { full: true });
  await run('now', now, { full: true });
  await run('pre-noaa', pre, { hash: 'noaa' });
  await run('now-noaa', now, { hash: 'noaa' });
  await run('pre-320', pre, { w: 320, h: 180 });
  await run('now-320', now, { w: 320, h: 180 });
  await run('now-interior', now, { view: 'freeze=500&view=interior', full: true });
  await run('now-again', now);
  await run('pre-again', pre);
  await withPerf('pre', pre);
  await withPerf('now', now);
});
