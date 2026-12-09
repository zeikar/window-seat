import { defineConfig } from 'vitest/config';

// Served from https://zeikar.dev/window-seat/, so every asset URL lives under this base.
export const BASE = '/window-seat/';

export default defineConfig({
  base: BASE,
  build: {
    target: 'es2022',
    // Three.js alone is ~500 kB minified (~130 kB gzipped); warn only beyond that.
    chunkSizeWarningLimit: 800,
  },
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    environment: 'node',
    // CI runners are shared and slow, and some property sweeps take 2–3 s locally.
    testTimeout: process.env.CI ? 20_000 : 5_000,
  },
});
