import { createRandom, type Random } from '../../sim/random';
import type { Raster } from '../bake';

/*
 * The leaf cards' atlas (#65): clusters of leaves painted at startup, leaf by leaf, as data the
 * foliage shader reads (render/vegetation/foliage.ts): R and G the leaf's normal across the card
 * (`n × 0.5 + 0.5`), B how light it is painted (0 deep in the cluster, 1 on top) and A its
 * coverage. The colours are the palette's, so one cluster serves every tree. Baked with the
 * surfaces' maps (render/bakeMaps.ts, bakeMaps), as more layers of their array texture, when a
 * preset first draws them; never on Low.
 *
 * Each layer holds LEAF_TILES × LEAF_TILES different clusters, each clear of its tile's edges, so
 * neither the mip levels nor the wrap bring a neighbour's leaves in.
 */

/** The leaf clusters, one layer each, in the order of a part's kind (treeForms.ts, PART_KIND). */
export const LEAF_LAYERS = ['broadleaf', 'conifer', 'bamboo'] as const;
export type LeafLayer = (typeof LEAF_LAYERS)[number];
/** Clusters across and down a layer. */
export const LEAF_TILES = 2;
/** How much of its tile's half-width a cluster fills: no leaf reaches past it. */
export const LEAF_CLUSTER_REACH = 0.93;

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** One leaf: a pointed oval from its middle, `long` × `wide` px (halves) along `angle` (0 to the right, anticlockwise as seen). */
interface Leaf {
  x: number;
  y: number;
  long: number;
  wide: number;
  angle: number;
  /** Its tilt, right and up. */
  nx: number;
  ny: number;
  light: number;
}

/** What a row of a leaf needs of it: its middle, its axis, its halves, and the bytes of the half above its midrib and the one below. */
interface LeafPaint {
  readonly cx: number;
  readonly cos: number;
  readonly sin: number;
  readonly long: number;
  readonly wide: number;
  readonly nxUp: number;
  readonly nyUp: number;
  readonly litUp: number;
  readonly nxDown: number;
  readonly nyDown: number;
  readonly litDown: number;
}

/** Paint the columns `from` to `to` of a row of a leaf, `py` above its middle; `o` is the row's first texel. */
function leafRow(d: Uint8Array, o: number, from: number, to: number, py: number, leaf: LeafPaint): void {
  const { cx, cos, sin, long, wide, nxUp, nyUp, litUp, nxDown, nyDown, litDown } = leaf;
  const along = py * cos;
  const across = py * sin;
  for (let x = from; x <= to; x++) {
    const px = x + 0.5 - cx;
    const u = (px * cos + across) / long;
    if (u <= -1 || u >= 1) continue;
    const v = (along - px * sin) / wide;
    const cover = Math.min((1 - u * u - Math.abs(v)) * wide + 0.4, 1);
    if (cover <= 0) continue;
    const i = (o + x) * 4;
    const nx = v > 0 ? nxUp : nxDown;
    const ny = v > 0 ? nyUp : nyDown;
    const lit = v > 0 ? litUp : litDown;
    if (cover === 1) {
      // Most of a leaf: what was under it is gone.
      d[i] = nx + 0.5;
      d[i + 1] = ny + 0.5;
      d[i + 2] = lit + 0.5;
      d[i + 3] = 255;
      continue;
    }
    d[i] = mix(d[i]!, nx, cover) + 0.5;
    d[i + 1] = mix(d[i + 1]!, ny, cover) + 0.5;
    d[i + 2] = mix(d[i + 2]!, lit, cover) + 0.5;
    d[i + 3] = Math.max(d[i + 3]!, cover * 255);
  }
}

/** A −1…1 normal's byte, before rounding, and a 0–1 light's. */
const normalByte = (n: number): number => (Math.min(Math.max(n, -1), 1) * 0.5 + 0.5) * 255;
const lightByte = (light: number): number => Math.min(Math.max(light, 0), 1) * 255;

/** Paint a leaf over what is there; `x`, `y` from the tile's middle (y up). */
function paintLeaf(r: Raster, ox: number, oy: number, size: number, leaf: Leaf): void {
  const { long, wide } = leaf;
  const cos = Math.cos(leaf.angle);
  const sin = Math.sin(leaf.angle);
  const cx = ox + size / 2 + leaf.x;
  const cy = oy + size / 2 - leaf.y;
  // How far from its midrib it covers anything, and so how far it reaches up and across.
  const broad = wide + 0.4;
  const reachX = Math.min(long * Math.abs(cos) + broad * Math.abs(sin), long + 1) + 1;
  const reachY = Math.min(long * Math.abs(sin) + broad * Math.abs(cos), long + 1) + 1;
  const x0 = Math.max(ox, Math.floor(cx - reachX));
  const x1 = Math.min(ox + size - 1, Math.ceil(cx + reachX));
  const y0 = Math.max(oy, Math.floor(cy - reachY));
  const y1 = Math.min(oy + size - 1, Math.ceil(cy + reachY));
  const paint: LeafPaint = {
    cx,
    cos,
    sin,
    long,
    wide,
    // Folded along its midrib, so its two halves take the light apart.
    nxUp: normalByte(leaf.nx - sin * 0.16),
    nyUp: normalByte(leaf.ny + cos * 0.16),
    litUp: lightByte(leaf.light + 0.05),
    nxDown: normalByte(leaf.nx - sin * -0.16),
    nyDown: normalByte(leaf.ny + cos * -0.16),
    litDown: lightByte(leaf.light - 0.05),
  };
  // The columns where a row crosses the leaf, a thin slanting strip of its box.
  const slant = Math.abs(sin) > 0.05 ? 1 / sin : 0;
  const half = Math.abs(broad * slant) + 1;
  const lean = Math.abs(cos) > 0.05 ? 1 / cos : 0;
  const reach = Math.abs(long * lean) + 1;
  for (let y = y0; y <= y1; y++) {
    const py = cy - (y + 0.5);
    // Within its breadth of the midrib, and within its length along it.
    const middle = cx + py * cos * slant - 0.5;
    const centre = cx - py * sin * lean - 0.5;
    const from = Math.max(x0, slant === 0 ? x0 : Math.floor(middle - half), lean === 0 ? x0 : Math.floor(centre - reach));
    const to = Math.min(x1, slant === 0 ? x1 : Math.ceil(middle + half), lean === 0 ? x1 : Math.ceil(centre + reach));
    leafRow(r.data, y * r.width, from, to, py, paint);
  }
}

/** A cluster of broad leaves: a lumpy outline of leaf tips round a full middle, lighter towards its top. */
function paintBroadleaf(r: Raster, ox: number, oy: number, size: number, rng: Random): void {
  const R = (size / 2) * LEAF_CLUSTER_REACH;
  // The cluster's outline: a few lobes of their own reach.
  const lobes = Array.from({ length: 7 }, () => rng.range(0.7, 1));
  const edge = (angle: number): number => {
    const t = ((angle / (Math.PI * 2)) % 1 + 1) % 1 * lobes.length;
    const i = Math.floor(t);
    const f = t - i;
    return mix(lobes[i % lobes.length]!, lobes[(i + 1) % lobes.length]!, f * f * (3 - 2 * f));
  };
  const leaves: Leaf[] = [];
  const add = (radius: number, angle: number, light: number, scale: number): void => {
    const long = size * rng.range(0.052, 0.076) * scale;
    const at = Math.min(radius * edge(angle) * R, R - long);
    const x = Math.cos(angle) * at;
    const y = Math.sin(angle) * at;
    leaves.push({
      x,
      y,
      long,
      wide: long * rng.range(0.5, 0.68),
      // Leaves point out of the cluster, and hang a little.
      angle: angle + rng.range(-0.9, 0.9) - 0.25 * Math.cos(angle),
      nx: (x / R) * 0.55 + rng.range(-0.42, 0.42),
      ny: (y / R) * 0.5 + rng.range(-0.35, 0.5),
      light,
    });
  };
  // Deep leaves fill the middle, then tips round the edge, then sprays that catch the light.
  for (let i = 0; i < 120; i++) add(Math.sqrt(rng.next()) * 0.8, rng.next() * Math.PI * 2, rng.range(0.12, 0.38), 1.15);
  for (let i = 0; i < 84; i++) {
    const a = rng.next() * Math.PI * 2;
    add(rng.range(0.68, 0.94), a, 0.42 + 0.22 * Math.sin(a) + rng.range(-0.12, 0.12), 1);
  }
  for (let s = 0; s < 13; s++) {
    const a = rng.next() * Math.PI * 2;
    const radius = Math.sqrt(rng.next()) * 0.72;
    const sx = Math.cos(a) * radius;
    const sy = Math.sin(a) * radius;
    const light = 0.6 + 0.3 * sy + rng.range(-0.1, 0.1);
    for (let i = 0; i < 7; i++) {
      const x = sx + rng.range(-0.17, 0.17);
      const y = sy + rng.range(-0.12, 0.12);
      add(Math.min(Math.hypot(x, y), 0.95), Math.atan2(y, x), light + rng.range(-0.12, 0.14), 0.95);
    }
  }
  for (const leaf of leaves) paintLeaf(r, ox, oy, size, leaf);
}

/** A skirt of a conifer's boughs: sprays of needles fanning down from its top, in rows, each hanging over the one below, to a ragged foot. */
function paintConifer(r: Raster, ox: number, oy: number, size: number, rng: Random): void {
  const R = (size / 2) * LEAF_CLUSTER_REACH;
  const rows = 9;
  for (let j = 0; j < rows; j++) {
    // From the foot up, so each row hangs over the one below.
    const t = j / (rows - 1);
    const y = mix(-0.42, 0.82, t);
    const half = mix(0.8, 0.07, t ** 0.85);
    const sprays = Math.round(mix(12, 3, t));
    for (let i = 0; i < sprays; i++) {
      const u = ((i + rng.range(0.1, 0.9)) / sprays) * 2 - 1;
      const x = u * half * R;
      const top = (y + rng.range(-0.09, 0.09) - 0.08 * u * u) * R;
      const down = -Math.PI / 2 + u * 0.75 + rng.range(-0.2, 0.2);
      const light = mix(0.24, 0.7, t) + rng.range(-0.16, 0.16);
      const length = size * rng.range(0.13, 0.21);
      for (let k = 0; k < 8; k++) {
        const angle = down + rng.range(-0.4, 0.4);
        const long = length * rng.range(0.6, 1) * 0.62;
        let lx = x + Math.cos(angle) * long * 0.8;
        let ly = top + Math.sin(angle) * long * 0.8;
        const far = Math.hypot(lx, ly);
        if (far > R - long) {
          lx *= (R - long) / far;
          ly *= (R - long) / far;
        }
        paintLeaf(r, ox, oy, size, {
          x: lx,
          y: ly,
          long,
          wide: size * rng.range(0.016, 0.026),
          angle,
          nx: u * 0.45 + rng.range(-0.3, 0.3),
          ny: 0.25 + rng.range(-0.3, 0.3),
          // Dark at its root, light at the tips' ends that stand out.
          light: light + (k > 5 ? 0.14 : -0.05) + rng.range(-0.05, 0.05),
        });
      }
    }
  }
}

/** Bamboo: sprays of long, narrow leaves hanging from their twigs, with the sky between. */
function paintBamboo(r: Raster, ox: number, oy: number, size: number, rng: Random): void {
  const R = (size / 2) * LEAF_CLUSTER_REACH;
  for (let s = 0; s < 46; s++) {
    const a = rng.next() * Math.PI * 2;
    const radius = Math.sqrt(rng.next()) * 0.78;
    const x = Math.cos(a) * radius * R;
    const y = Math.sin(a) * radius * R + 0.08 * R;
    const light = 0.24 + (s / 46) * 0.3 + (y / R) * 0.2 + rng.range(-0.08, 0.1) + 0.08;
    for (let k = 0; k < 6; k++) {
      const angle = -Math.PI / 2 + rng.range(-1.15, 1.15) + (x / R) * 0.5;
      const long = size * rng.range(0.055, 0.1);
      let lx = x + Math.cos(angle) * long;
      let ly = y + Math.sin(angle) * long;
      const far = Math.hypot(lx, ly);
      if (far > R - long) {
        lx *= (R - long) / far;
        ly *= (R - long) / far;
      }
      paintLeaf(r, ox, oy, size, {
        x: lx,
        y: ly,
        long,
        wide: size * rng.range(0.014, 0.021),
        angle,
        nx: Math.cos(angle) * 0.5 + rng.range(-0.25, 0.25),
        ny: 0.2 + rng.range(-0.35, 0.35),
        light: light + rng.range(-0.1, 0.14),
      });
    }
  }
}

const PAINT: Readonly<Record<LeafLayer, typeof paintBroadleaf>> = { broadleaf: paintBroadleaf, conifer: paintConifer, bamboo: paintBamboo };

/** A layer of leaf clusters, `size` px a side. Pure: the same seed paints the same bytes. */
export function bakeLeaves(layer: LeafLayer, size: number, seed: number): Raster {
  const raster: Raster = { width: size, height: size, data: new Uint8Array(size * size * 4) };
  // Under and round the leaves: no coverage, but a flat normal and a middling light, so a leaf's
  // edge keeps its own colours as the levels blur.
  raster.data.set([128, 128, 96, 0]);
  for (let done = 4; done < raster.data.length; done *= 2) raster.data.copyWithin(done, 0, done);
  const rng = createRandom(seed);
  const tile = size / LEAF_TILES;
  for (let y = 0; y < LEAF_TILES; y++) for (let x = 0; x < LEAF_TILES; x++) PAINT[layer](raster, x * tile, y * tile, tile, rng);
  return raster;
}
