import type { Random } from '../sim/random';

const mod = (a: number, n: number): number => ((a % n) + n) % n;

// The startup bake runs once, cold: a loop is only compiled well once its function has run a few
// times. So the painters' inner loops are functions of one row (here, wear.ts, bake.ts and
// bakeMaps.ts), which allocate nothing.

/** One lattice row, interpolated at every column. */
function latticeRow(lattice: Float32Array, row: number, x0: Int32Array, x1: Int32Array, wx: Float64Array, into: Float64Array): void {
  for (let x = 0; x < into.length; x++) {
    const a = lattice[row + x0[x]!]!;
    into[x] = a + (lattice[row + x1[x]!]! - a) * wx[x]!;
  }
}

/** Add a row between two interpolated lattice rows, `sy` of the way down, then scale the sum. */
function addRow(out: Float32Array, o: number, top: Float64Array, bottom: Float64Array, sy: number, amplitude: number, scale: number): void {
  for (let x = 0; x < top.length; x++) {
    const a = top[x]!;
    out[o + x] = Math.fround(out[o + x]! + (a + (bottom[x]! - a) * sy) * amplitude) * scale;
  }
}

/**
 * Add one octave of tiling value noise, `cx` × `cy` lattice cells across the grid, to `out`, and
 * multiply the sum by `scale`. `single` rounds the columns' weights to single precision, as fbm's are.
 */
export function addOctave(out: Float32Array, width: number, height: number, cx: number, cy: number, rng: Random, amplitude: number, scale: number, single: boolean): void {
  const lattice = new Float32Array(cx * cy);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rng.next();
  // Per column: the lattice cells either side and the smoothed weight between.
  const x0 = new Int32Array(width);
  const x1 = new Int32Array(width);
  const wx = new Float64Array(width);
  for (let x = 0; x < width; x++) {
    const fx = ((x + 0.5) / width) * cx;
    const i = Math.floor(fx);
    const t = fx - i;
    x0[x] = mod(i, cx);
    x1[x] = mod(i + 1, cx);
    const w = t * t * (3 - 2 * t);
    wx[x] = single ? Math.fround(w) : w;
  }
  let top = new Float64Array(width);
  let bottom = new Float64Array(width);
  let above = NaN;
  for (let y = 0; y < height; y++) {
    const fy = ((y + 0.5) / height) * cy;
    const j = Math.floor(fy);
    const ty = fy - j;
    // The lattice rows either side are the same for every row between them, and the lower is the next's upper.
    if (j !== above) {
      const spare = top;
      top = bottom;
      bottom = spare;
      if (j !== above + 1) latticeRow(lattice, mod(j, cy) * cx, x0, x1, wx, top);
      latticeRow(lattice, mod(j + 1, cy) * cx, x0, x1, wx, bottom);
      above = j;
    }
    addRow(out, y * width, top, bottom, ty * ty * (3 - 2 * ty), amplitude, scale);
  }
}

/**
 * Tiling value noise in [0, 1]: `octaves` octaves from `cellsX` × `cellsY` lattice cells across
 * the grid, each twice the last's frequency at half its amplitude. It wraps across x always,
 * and across y with whole cells (as it has here).
 */
export function fbm(width: number, height: number, cellsX: number, cellsY: number, octaves: number, rng: Random): Float32Array {
  const out = new Float32Array(width * height);
  let amplitude = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    total += amplitude;
    addOctave(out, width, height, cellsX << o, cellsY << o, rng, amplitude, o === octaves - 1 ? 1 / total : 1, true);
    amplitude *= 0.5;
  }
  return out;
}
