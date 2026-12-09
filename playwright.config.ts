import { defineConfig, devices } from '@playwright/test';

// Not 4173, the default `vite preview` port, so a running preview of the production
// build is never mistaken for the e2e build.
const PORT = 4174;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  // On CI, one test at a time: SwiftShader renders on the CPU and uses every core, so two
  // browsers drawing at once starve each other to a frame or two a second.
  workers: process.env.CI ? 1 : undefined,
  // Software rendering on a shared runner is slow; the waits for frames allow for it (see
  // e2e/timing.ts), and a test as a whole gets room for them. A hang still fails.
  timeout: process.env.CI ? 60_000 : 30_000,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    // The site is served under the GitHub Pages base path, exactly as in production.
    baseURL: `http://localhost:${PORT}/window-seat/`,
    screenshot: 'on',
    trace: 'off',
  },
  projects: [
    {
      name: 'chromium-swiftshader',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          // Software WebGL so the tests render the same on any CI machine, with no GPU.
          args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
        },
      },
    },
  ],
  webServer: {
    command: `npm run build:e2e && npx vite preview --outDir dist-e2e --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/window-seat/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
