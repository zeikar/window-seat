import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vitest/config';
import { firstPaint } from './scripts/first-paint.ts';

// Served from https://zeikar.dev/window-seat/, so every asset URL lives under this base.
export const BASE = '/window-seat/';

/** The commit this build is made from, which `?measure` prints: CI's, else git's (`-dirty` with local changes). */
function buildCommit(): string {
  const sha = process.env.GITHUB_SHA;
  if (sha) return sha.slice(0, 12);
  try {
    const args = ['describe', '--always', '--dirty', '--abbrev=12', '--exclude=*'];
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || 'unknown';
  } catch {
    return 'unknown';
  }
}

export default defineConfig({
  base: BASE,
  plugins: [firstPaint()],
  define: { __BUILD_COMMIT__: JSON.stringify(buildCommit()) },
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
