import { defineConfig, devices } from '@playwright/test';
import { RENDER_WAIT } from './e2e/timing';

// Not 4173, the default `vite preview` port, so a running preview of the production
// build is never mistaken for the e2e build.
const PORT = 4174;

const swiftshader = {
  ...devices['Desktop Chrome'],
  launchOptions: {
    // Software WebGL so the tests render the same on any CI machine, with no GPU.
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  },
};

export default defineConfig({
  testDir: 'e2e',
  // CI's shards split the tests by count, in the order of the files' names (then of the tests in
  // each). A slow file's name places it among quick ones, so the shards take about as long as
  // each other: e2e/bloom.spec.ts shares the first with the controls' quick tests, and the last
  // two share out e2e/visualPresets.spec.ts and e2e/withoutEffects.spec.ts.
  fullyParallel: true,
  // On CI, one test at a time: SwiftShader renders on the CPU and uses every core, so two
  // browsers drawing at once starve each other to a frame or two a second.
  workers: process.env.CI ? 1 : undefined,
  // Software rendering on a shared runner is slow; the waits for frames allow for it (see
  // e2e/timing.ts), and a test as a whole gets room for them. A hang still fails. A test
  // should take well under 60 s on CI (#48): one that needs more draws at 640×360 (e2e/views.ts,
  // SMALL_VIEWPORT; a long ride that only counts resources at 320×180, COUNTS_VIEWPORT) or is
  // split. Only Ultra's views and the 3× display's test set a longer timeout (120 s), as room for
  // a slow runner.
  timeout: process.env.CI ? 60_000 : 30_000,
  forbidOnly: !!process.env.CI,
  retries: 0,
  // On CI each shard writes a blob report, which the merge job turns into one HTML report.
  reporter: process.env.CI ? [['list'], ['blob']] : 'list',
  // Screenshot baselines (e2e/screens.spec.ts) live in e2e/__screenshots__/, one PNG per view,
  // with no platform suffix: they are made on CI's runner image only (docs/VERIFICATION.md,
  // "Screenshot baselines"). CI never writes them, so a missing baseline fails there; locally
  // a missing one is written (and is not to be committed).
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFilePath}/{arg}{ext}',
  updateSnapshots: process.env.CI ? 'none' : 'missing',
  expect: {
    // A shared runner's SwiftShader can hold the page's main thread for seconds at a time, so
    // even a wait for something quick (a resize, a key press) gets the renderer's wait on CI.
    timeout: process.env.CI ? RENDER_WAIT.timeout : 5_000,
    // SwiftShader's output can differ a little between runner CPUs: tolerate a few pixels.
    toHaveScreenshot: { maxDiffPixelRatio: 0.01, threshold: 0.15 },
  },
  use: {
    // The site is served under the GitHub Pages base path, exactly as in production.
    baseURL: `http://localhost:${PORT}/window-seat/`,
    screenshot: 'on',
    trace: 'off',
  },
  projects: [
    {
      name: 'chromium-swiftshader',
      use: swiftshader,
    },
    // The frame-time trend (e2e/frame-times.trend.ts): not a test of the suite, run only by
    // the dispatched timing job of e2e-tools.yml (`--project=timing`), which writes it to the job
    // summary.
    ...(process.env.WS_TIMING
      ? [{ name: 'timing', testMatch: /\.trend\.ts$/, timeout: 300_000, use: { ...swiftshader, viewport: { width: 1280, height: 720 } } }]
      : []),
  ],
  webServer: {
    command: `npm run build:e2e && npx vite preview --outDir dist-e2e --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/window-seat/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
