import type { Random } from '../sim/random';

const mod = (a: number, n: number): number => ((a % n) + n) % n;

/**
 * Tiling value noise in [0, 1]: `octaves` octaves from `cellsX` × `cellsY` lattice cells across
 * the grid, each twice the last's frequency at half its amplitude. It wraps across x always,
 * and across y with whole cells (as it has here).
 */
export function fbm(width: number, height: number, cellsX: number, cellsY: number, octaves: number, rng: Random): Float32Array {
  const out = new Float32Array(width * height);
  // Per column (and per row): the lattice cells either side and the smoothed weight between.
  const x0 = new Int32Array(width);
  const x1 = new Int32Array(width);
  const wx = new Float32Array(width);
  let amplitude = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const cx = cellsX << o;
    const cy = cellsY << o;
    const lattice = new Float32Array(cx * cy);
    for (let i = 0; i < lattice.length; i++) lattice[i] = rng.next();
    for (let x = 0; x < width; x++) {
      const fx = ((x + 0.5) / width) * cx;
      const i = Math.floor(fx);
      const t = fx - i;
      x0[x] = mod(i, cx);
      x1[x] = mod(i + 1, cx);
      wx[x] = t * t * (3 - 2 * t);
    }
    for (let y = 0; y < height; y++) {
      const fy = ((y + 0.5) / height) * cy;
      const j = Math.floor(fy);
      const ty = fy - j;
      const sy = ty * ty * (3 - 2 * ty);
      const row0 = mod(j, cy) * cx;
      const row1 = mod(j + 1, cy) * cx;
      const o = y * width;
      // The cell's corners, read once as a row enters it.
      let cell = -1;
      let a = 0;
      let ab = 0;
      let c = 0;
      let cd = 0;
      for (let x = 0; x < width; x++) {
        const i = x0[x]!;
        if (i !== cell) {
          cell = i;
          a = lattice[row0 + i]!;
          ab = lattice[row0 + x1[x]!]! - a;
          c = lattice[row1 + i]!;
          cd = lattice[row1 + x1[x]!]! - c;
        }
        const sx = wx[x]!;
        const top = a + ab * sx;
        out[o + x]! += (top + (c + cd * sx - top) * sy) * amplitude;
      }
    }
    total += amplitude;
    amplitude *= 0.5;
  }
  const scale = 1 / total;
  for (let i = 0; i < out.length; i++) out[i]! *= scale;
  return out;
}
