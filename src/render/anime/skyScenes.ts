import type { SkyScene } from './skyPaint';

/** High summer, early afternoon: one towering cumulus over the ridges, small ones at its foot. */
export const SUMMER_SKY: SkyScene = {
  light: [0.62, 0.62, 0.48],
  heaps: [
    // A far bank low on the horizon.
    { az: 26, base: 0.2, w: 40, h: 4.2, seed: 41, lump: 0.34, levels: 2, shade: 0.35, foot: 1.6, towers: [[-0.6, 0.75, 0.45], [0, 0.95, 0.35], [0.5, 0.7, 0.5]] },
    { az: -44, base: 0.2, w: 30, h: 4.6, seed: 43, lump: 0.34, levels: 2, shade: 0.35, foot: 1.6, towers: [[-0.4, 0.8, 0.5], [0.25, 1, 0.4], [0.7, 0.55, 0.3]] },
    // The tower.
    { az: -4, base: 0.4, w: 38, h: 12.6, seed: 5, lump: 0.2, levels: 3, shade: 0.5, foot: 2, towers: [[0.02, 1, 0.24], [-0.24, 0.8, 0.2], [0.27, 0.7, 0.2], [0.5, 0.42, 0.24], [-0.52, 0.5, 0.24], [-0.8, 0.3, 0.2], [0.8, 0.24, 0.2]] },
    // Its near foot.
    { az: 14, base: 0.6, w: 22, h: 5.2, seed: 71, lump: 0.32, levels: 3, shade: 0.4, foot: 1.2, towers: [[-0.5, 0.8, 0.4], [0.1, 1, 0.4], [0.62, 0.6, 0.36]] },
  ],
  wisps: [
    { az: 22, el: 9.6, w: 9, h: 1.6, seed: 3, slant: 0.05 },
    { az: 31, el: 11.4, w: 6, h: 1.1, seed: 9, slant: 0.05 },
    { az: 13, el: 11.8, w: 4, h: 0.8, seed: 13, slant: 0.1 },
    { az: -33, el: 10.2, w: 5, h: 0.9, seed: 21, slant: 0.05 },
  ],
  streaks: { from: 9, to: 27, strength: 0.4, seed: 19, slant: 0.12 },
};
export const GOLDEN_SKY: SkyScene = {
  light: [0.86, 0.36, 0.12],
  heaps: [
    { az: 8, base: 1, w: 34, h: 3.2, seed: 141, lump: 0.36, levels: 2, shade: 0.2, foot: 1.2, towers: [[-0.6, 0.6, 0.4], [0, 0.95, 0.35], [0.55, 0.7, 0.45]] },
    { az: -14, base: 0.4, w: 44, h: 12.8, seed: 17, lump: 0.2, levels: 3, shade: 0.3, foot: 2.4, towers: [[0.08, 1, 0.24], [0.32, 0.72, 0.18], [-0.2, 0.84, 0.22], [0.54, 0.42, 0.22], [-0.5, 0.62, 0.24], [-0.8, 0.36, 0.2], [0.8, 0.2, 0.18]] },
  ],
  wisps: [
    { az: 12, el: 8.8, w: 12, h: 1.4, seed: 3, slant: 0.06 },
    { az: 25, el: 11.2, w: 14, h: 1.5, seed: 9, slant: 0.05 },
    { az: 6, el: 11.6, w: 5, h: 0.8, seed: 13, slant: 0.1 },
    { az: 28, el: 6.2, w: 16, h: 0.9, seed: 21, slant: 0.02 },
  ],
  streaks: { from: 7, to: 27, strength: 0.55, seed: 19, slant: 0.1 },
};
