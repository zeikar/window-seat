import type { Random } from '../sim/random';

const mod = (a: number, n: number): number => ((a % n) + n) % n;

// The startup bake runs once, cold: a loop is only compiled well once its function has run a few
// times. So the painters' inner loops are functions of one row (here, wear.ts, bake.ts and
// bakeMaps.ts), which allocate nothing.

/** One octave of a noise over a grid, at one of its rows. */
class Octave {
  /** The lattice rows above and below the row, interpolated at every column, and how far between them it is. */
  top: Float64Array;
  bottom: Float64Array;
  between = 0;
  private readonly lattice: Float32Array;
  // Per column: the lattice cells either side and the smoothed weight between.
  private readonly x0: Int32Array;
  private readonly x1: Int32Array;
  private readonly weight: Float32Array;
  /** The lattice row `top` holds. */
  private above = NaN;

  constructor(
    width: number,
    private readonly height: number,
    private readonly cx: number,
    private readonly cy: number,
    rng: Random,
  ) {
    this.top = new Float64Array(width);
    this.bottom = new Float64Array(width);
    this.lattice = new Float32Array(cx * cy);
    for (let i = 0; i < this.lattice.length; i++) this.lattice[i] = rng.next();
    this.x0 = new Int32Array(width);
    this.x1 = new Int32Array(width);
    this.weight = new Float32Array(width);
    for (let x = 0; x < width; x++) {
      const fx = ((x + 0.5) / width) * cx;
      const i = Math.floor(fx);
      const t = fx - i;
      this.x0[x] = mod(i, cx);
      this.x1[x] = mod(i + 1, cx);
      this.weight[x] = t * t * (3 - 2 * t);
    }
  }

  /** Move to row `y`, from the one before it or none: the lattice rows are the same for every row between them, and the lower is the next's upper. */
  to(y: number): void {
    const fy = ((y + 0.5) / this.height) * this.cy;
    const j = Math.floor(fy);
    const t = fy - j;
    this.between = t * t * (3 - 2 * t);
    if (j === this.above) return;
    const spare = this.top;
    this.top = this.bottom;
    this.bottom = spare;
    if (j !== this.above + 1) this.interpolate(j, this.top);
    this.interpolate(j + 1, this.bottom);
    this.above = j;
  }

  private interpolate(j: number, into: Float64Array): void {
    const { lattice, x0, x1, weight } = this;
    const row = mod(j, this.cy) * this.cx;
    for (let x = 0; x < into.length; x++) {
      const a = lattice[row + x0[x]!]!;
      into[x] = a + (lattice[row + x1[x]!]! - a) * weight[x]!;
    }
  }
}

/**
 * Add three octaves to a row, the first of `amplitude` and each half the last's, then scale the
 * sum. Each is its lattice rows above and below, and how far between them the row is. Three at once, as a pass over the grid costs as much as the noise.
 */
function addRow(
  out: Float32Array,
  o: number,
  a0: Float64Array,
  a1: Float64Array,
  at: number,
  b0: Float64Array,
  b1: Float64Array,
  bt: number,
  c0: Float64Array,
  c1: Float64Array,
  ct: number,
  amplitude: number,
  scale: number,
): void {
  const half = amplitude / 2;
  const quarter = amplitude / 4;
  for (let x = 0; x < a0.length; x++) {
    const a = a0[x]!;
    const b = b0[x]!;
    const c = c0[x]!;
    const first = Math.fround(out[o + x]! + (a + (a1[x]! - a) * at) * amplitude);
    const second = Math.fround(first + (b + (b1[x]! - b) * bt) * half);
    out[o + x] = Math.fround(second + (c + (c1[x]! - c) * ct) * quarter) * scale;
  }
}

/**
 * Tiling value noise in [0, 1]: `octaves` octaves from `cellsX` × `cellsY` lattice cells across
 * the grid, each twice the last's frequency at half its amplitude. It wraps across x always,
 * and across y with whole cells (as it has here).
 */
export function fbm(width: number, height: number, cellsX: number, cellsY: number, octaves: number, rng: Random): Float32Array {
  const out = new Float32Array(width * height);
  // For the octaves past the last.
  const none = new Float64Array(width);
  // The octaves' amplitudes: 1, ½, ¼ …
  const scale = 1 / (2 - 2 ** (1 - octaves));
  for (let k = 0; k < octaves; k += 3) {
    const octave = (i: number): Octave | undefined => (k + i < octaves ? new Octave(width, height, cellsX << (k + i), cellsY << (k + i), rng) : undefined);
    const a = octave(0)!;
    const b = octave(1);
    const c = octave(2);
    const last = k + 3 >= octaves;
    for (let y = 0; y < height; y++) {
      a.to(y);
      b?.to(y);
      c?.to(y);
      addRow(out, y * width, a.top, a.bottom, a.between, b?.top ?? none, b?.bottom ?? none, b?.between ?? 0, c?.top ?? none, c?.bottom ?? none, c?.between ?? 0, 0.5 ** k, last ? scale : 1);
    }
  }
  return out;
}
