import { WEAR } from '../palette';
import type { Random } from '../sim/random';
import type { Raster } from './bake';
import { fbm } from './noise';

/*
 * The wear layer (PLAN §9, step 5): what years outdoors leave on a painted surface, painted over
 * it once, as the atlases are baked: mottling and grime, stains, water runs, cracks, cement
 * repairs, moss and rust. `weather` works on any rectangle of a raster, in metres, so a platform's
 * slabs, a roof's sheets and a house's walls each ask for their own amounts of the same wear. It
 * is quiet: every colour is WEAR's (palette.ts) blended over the paint, and nothing is evaluated
 * per pixel per frame. An atlas holds a few panels worn differently, and world/panels.ts picks
 * among them by world position.
 *
 * A raster may carry its relief beside its colours, in its alpha (RELIEF_FLAT is level, more is
 * raised): with `relief`, cracks, repairs and rust also cut into it (or stand up from it), for the
 * normal and ORM maps (render/bakeMaps.ts). A raster whose relief is read from its painted
 * luminance needs none: what is painted dark already lies low.
 */

/** The alpha of a level texel in a raster that carries its relief (see above). */
export const RELIEF_FLAT = 128;

/** A rectangle of a raster to weather (texels, the top row first; y1 is its foot). */
export interface WearRegion {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  /** Its size on the surface (m). */
  readonly width: number;
  readonly height: number;
  /** Cut the wear into the raster's relief too (its alpha). */
  readonly relief?: boolean;
}

/** How much of each kind of wear. Whatever is left out, there is none of. */
export interface WearAmounts {
  /** The surface's uneven tone: the largest share (0–1) its colour is lightened or darkened by. */
  readonly mottle?: number;
  /** Grime gathering towards the foot, or with `grimeRound` in from every edge: its opacity there, and how far up it reaches (m). */
  readonly grime?: number;
  readonly grimeReach?: number;
  readonly grimeRound?: boolean;
  /** Dried stains per m², and their opacity. */
  readonly stains?: number;
  readonly stainOpacity?: number;
  /** Water runs down from the top edge, per metre of it, and their opacity. */
  readonly runs?: number;
  readonly runOpacity?: number;
  /** Cracks (count), and cement repairs (count). */
  readonly cracks?: number;
  readonly patches?: number;
  /** Moss along the foot (with `grimeRound`, every edge): the share of it that is grown over. */
  readonly moss?: number;
  /** Rust runs, per metre of the top edge, and rust creeping in from the foot: its opacity. */
  readonly rust?: number;
  readonly rustFoot?: number;
}

type Rgb = readonly [number, number, number];
const rgb = (hex: number): Rgb => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const clamp01 = (v: number): number => Math.min(Math.max(v, 0), 1);
const smooth = (t: number): number => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};

/** Paints inside one region: texels outside it are left alone. */
class RegionPainter {
  readonly w: number;
  readonly h: number;
  /** Texels a metre, along and down. */
  readonly sx: number;
  readonly sy: number;
  constructor(
    private readonly r: Raster,
    private readonly region: WearRegion,
  ) {
    this.w = region.x1 - region.x0;
    this.h = region.y1 - region.y0;
    this.sx = this.w / region.width;
    this.sy = this.h / region.height;
  }

  blend(x: number, y: number, color: Rgb, alpha: number, relief = 0): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || alpha <= 0) return;
    const i = ((this.region.y0 + y) * this.r.width + this.region.x0 + x) * 4;
    const d = this.r.data;
    const a = Math.min(alpha, 1);
    d[i] = d[i]! + (color[0] - d[i]!) * a;
    d[i + 1] = d[i + 1]! + (color[1] - d[i + 1]!) * a;
    d[i + 2] = d[i + 2]! + (color[2] - d[i + 2]!) * a;
    if (relief !== 0 && this.region.relief) d[i + 3] = Math.min(Math.max(d[i + 3]! + relief * a, 0), 255);
  }
}

/** Lighten and darken a row of `w` texels, from byte `i`, by its row of noise: by `amount` at the noise's ends. */
function mottleRow(d: Uint8Array, i: number, w: number, noise: Float32Array, o: number, amount: number): void {
  for (let x = 0; x < w; x++, i += 4) {
    const k = 1 + amount * (noise[o + x]! - 0.5);
    d[i] = Math.min(d[i]! * k, 255);
    d[i + 1] = Math.min(d[i + 1]! * k, 255);
    d[i + 2] = Math.min(d[i + 2]! * k, 255);
  }
}

/** A stain: a ragged blot, its rim a little darker, as water leaves it when it dries. */
function stain(p: RegionPainter, noise: Float32Array, cx: number, cy: number, radius: number, color: Rgb, opacity: number): void {
  const rx = radius * p.sx;
  const ry = radius * p.sy;
  for (let y = Math.floor(cy - ry * 1.4); y <= cy + ry * 1.4; y++) {
    for (let x = Math.floor(cx - rx * 1.4); x <= cx + rx * 1.4; x++) {
      if (x < 0 || y < 0 || x >= p.w || y >= p.h) continue;
      const u = (x - cx) / rx;
      const v = (y - cy) / ry;
      const d = Math.sqrt(u * u + v * v) + (noise[y * p.w + x]! - 0.5) * 1.3;
      if (d >= 1) continue;
      const body = smooth((1 - d) * 5);
      const rim = Math.max(1 - Math.abs(d - 0.88) / 0.1, 0);
      p.blend(x, y, color, opacity * body * (0.7 + 0.5 * rim));
    }
  }
}

/** A run down from (x, 0): thin, wavering, fading out over `length` texels. */
function run(p: RegionPainter, rng: Random, x: number, length: number, width: number, color: Rgb, opacity: number, relief: number): void {
  let cx = x;
  for (let y = 0; y < Math.min(length, p.h); y++) {
    cx += rng.range(-0.25, 0.25);
    const t = y / length;
    const half = (width / 2) * (1 - 0.5 * t);
    const fade = opacity * (1 - t) * (1 - 0.35 * rng.next());
    for (let i = Math.floor(cx - half - 1); i <= Math.ceil(cx + half + 1); i++) p.blend(i, y, color, fade * clamp01(half + 0.5 - Math.abs(i + 0.5 - cx)), relief);
  }
}

/** A hairline crack: a wandering line from (x, y), now and then forking. */
function crack(p: RegionPainter, rng: Random, x: number, y: number, angle: number, length: number, color: Rgb, depth = 0): void {
  let a = angle;
  const step = 2;
  for (let s = 0; s < length; s += step) {
    a += rng.range(-0.3, 0.3);
    const nx = x + Math.cos(a) * step;
    const ny = y + Math.sin(a) * step * (p.sy / p.sx);
    for (let k = 0; k < 4; k++) {
      const px = Math.floor(x + ((nx - x) * k) / 4);
      const py = Math.floor(y + ((ny - y) * k) / 4);
      p.blend(px, py, color, 0.3 * (1 - (0.6 * s) / length), -45);
    }
    x = nx;
    y = ny;
    if (depth < 1 && rng.next() < 0.05) crack(p, rng, x, y, a + (rng.next() < 0.5 ? -0.9 : 0.9), length * 0.35, color, depth + 1);
  }
}

/** A repair: a trowelled rectangle of paler cement, its edge a thin dark line. */
function patch(p: RegionPainter, rng: Random, noise: Float32Array, color: Rgb, edge: Rgb): void {
  const w = rng.range(0.25, 0.55) * p.sx;
  const h = rng.range(0.2, 0.4) * p.sy;
  const x0 = Math.floor(rng.range(0.08, 0.92) * Math.max(p.w - w, 1));
  const y0 = Math.floor(rng.range(0.08, 0.92) * Math.max(p.h - h, 1));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const rim = Math.min(x, y, w - 1 - x, h - 1 - y) < 1;
      const n = noise[(y0 + y) * p.w + x0 + x] ?? 0.5;
      p.blend(x0 + x, y0 + y, rim ? edge : color, rim ? 0.2 : 0.55 + 0.3 * (n - 0.5), rim ? -30 : 14);
    }
  }
}

/** Weather a region of a raster. Deterministic for `rng`'s state. */
export function weather(r: Raster, region: WearRegion, amounts: WearAmounts, rng: Random): void {
  const p = new RegionPainter(r, region);
  const { w, h } = p;
  const area = region.width * region.height;
  // Cells about 0.4 m across, in the region's own proportions.
  const cells = (m: number): number => Math.max(Math.round(m / 0.4), 1);
  const noise = fbm(w, h, cells(region.width), cells(region.height), 3, rng);
  const grime = rgb(WEAR.grime);
  const mossColor = rgb(WEAR.moss);
  const rustColor = rgb(WEAR.rust);
  const stainColor = rgb(WEAR.stain);
  const crackColor = rgb(WEAR.crack);

  for (let i = 0; i < Math.round(amounts.patches ?? 0); i++) patch(p, rng, noise, rgb(WEAR.patch), crackColor);

  const { mottle = 0, moss = 0, rustFoot = 0 } = amounts;
  const film = amounts.grime ?? 0;
  const reach = amounts.grimeReach ?? 0.3;
  const round = amounts.grimeRound ?? false;
  /** The grime, rust and moss on the texels `from` to `to` of a row, `foot` (m) from the nearest edge above or below it. */
  const filmRow = (y: number, from: number, to: number, foot: number): void => {
    for (let x = from; x < to; x++) {
      const n = noise[y * w + x]!;
      const edge = round ? Math.min(foot, (x + 0.5) / p.sx, (w - x - 0.5) / p.sx) : foot;
      // Ragged with the noise, so it never ends on a line.
      const near = 1 - (edge + (n - 0.5) * reach * 1.6) / reach;
      if (near <= 0) continue;
      if (film > 0) p.blend(x, y, grime, film * smooth(near));
      if (rustFoot > 0) p.blend(x, y, rustColor, rustFoot * smooth(near * 1.4 - 0.4));
      if (moss > 0) p.blend(x, y, mossColor, 0.6 * smooth((near - 0.55) * 4) * smooth((n - (1 - moss) * 0.8) * 6 + 0.5), 25);
    }
  };
  // The most the noise can raise the film: further from an edge a texel has only its mottle.
  const most = 1.8 * reach;
  const side = round ? Math.min(Math.ceil(most * p.sx + 0.5), w) : 0;
  for (let y = 0; y < h; y++) {
    if (mottle > 0) mottleRow(r.data, ((region.y0 + y) * r.width + region.x0) * 4, w, noise, y * w, mottle * 2.4);
    const below = (h - y - 0.5) / p.sy;
    const foot = round ? Math.min(below, (y + 0.5) / p.sy) : below;
    if (foot < most) filmRow(y, 0, w, foot);
    else if (round) {
      filmRow(y, 0, side, foot);
      filmRow(y, Math.max(w - side, side), w, foot);
    }
  }

  const many = (rate: number, over: number): number => Math.floor(rate * over + rng.next());
  for (let i = many(amounts.stains ?? 0, area); i > 0; i--) {
    stain(p, noise, rng.next() * w, rng.next() * h, rng.range(0.06, 0.26), stainColor, (amounts.stainOpacity ?? 0.22) * rng.range(0.6, 1));
  }
  for (let i = many(amounts.runs ?? 0, region.width); i > 0; i--) {
    run(p, rng, rng.next() * w, h * rng.range(0.25, 0.9), Math.max(rng.range(0.01, 0.05) * p.sx, 1), stainColor, (amounts.runOpacity ?? 0.3) * rng.range(0.5, 1), 0);
  }
  for (let i = many(amounts.rust ?? 0, region.width); i > 0; i--) {
    run(p, rng, rng.next() * w, h * rng.range(0.3, 0.95), Math.max(rng.range(0.02, 0.07) * p.sx, 1), rustColor, 0.42 * rng.range(0.5, 1), -10);
  }
  for (let i = 0; i < Math.round(amounts.cracks ?? 0); i++) {
    crack(p, rng, rng.next() * w, rng.next() * h, rng.next() * Math.PI * 2, rng.range(0.5, 1.1) * p.sx, crackColor);
  }
}
