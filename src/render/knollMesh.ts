import { KNOLL, KNOLL_GATE, PLATFORM_BACK_LATERAL_M, PLATFORM_HEIGHT_M, PLATFORM_KERB_WIDTH_M } from '../config';
import { createRandom, hash } from '../sim/random';
import { knollHeight, STONE_HALF_M } from '../world/knoll';
import type { StationProp } from '../world/stations';
import { flat, tuft } from './agedMesh';
import { paintCell, pieceCell, swatchCell, type AtlasCell, type Swatch } from './stationAtlas';
import type { TrimWriter, V3 } from './stationMesh';

/*
 * The rise behind a great tree and its stair (#300; world/knoll.ts), in the station's mesh: turf over its rounded ground, stones up it one
 * over the other, a rail of old pipe beside them, and a small gate where they come to it. Its laterals are from the line; the writer's from the platform's own track. The meadow's own grass comes up through its foot, and tufts stand along the stones.
 */

/** How deep into the ground its stones go (m). */
const SUNK_M = 0.9;
const UPWARDS: V3 = [0, 1, 0];
/** Its stones' tops, and their fronts in the shade of them: warm, as a grey one would be blue by night. */
const STONE = { top: 'undercoat', front: 'timberGrey' } as const satisfies Record<string, Swatch>;

export function knollGround(w: TrimWriter, p: StationProp): void {
  if (p.kind !== 'knoll') return;
  const { knoll } = p;
  const { side, grid: { outs, laterals, heights } } = knoll;
  const { u0, u1, v0, v1 } = pieceCell('turf');
  const [ALONG, UP] = [outs.length - 1, laterals.length - 1];
  const height = (i: number, j: number): number => heights[i * (UP + 1) + j]!;
  // Its shading's way at a corner by the corners about it.
  const places = heights.map((y, n): { at: V3; way: V3 } => {
    const [i, j] = [Math.floor(n / (UP + 1)), n % (UP + 1)];
    const [i0, i1, j0, j1] = [Math.max(i - 1, 0), Math.min(i + 1, ALONG), Math.max(j - 1, 0), Math.min(j + 1, UP)];
    const [dx, dl] = [(height(i1, j) - height(i0, j)) / (outs[i1]! - outs[i0]!), (height(i, j1) - height(i, j0)) / (laterals[j1]! - laterals[j0]!)];
    const k = 1 / Math.hypot(dx, 1, dl);
    return { at: [p.stopX + side * outs[i]!, y, p.across - laterals[j]!], way: [-side * dx * k, k, dl * k] };
  });
  for (let i = 0; i < ALONG; i++) {
    for (let j = 0; j < UP; j++) {
      const n = i * (UP + 1) + j;
      const [a, b, c, d] = [places[n]!, places[n + UP + 1]!, places[n + UP + 2]!, places[n + 1]!];
      // Each piece a whole picture of turf, by turns mirrored, so that it runs on from one to the next.
      const [ua, ub] = i % 2 ? [u1, u0] : [u0, u1];
      const [va, vb] = j % 2 ? [v1, v0] : [v0, v1];
      w.quad([a.at, b.at, c.at, d.at], [[ua, va], [ub, va], [ub, vb], [ua, vb]], UPWARDS, undefined, [a.way, b.way, c.way, d.way]);
    }
  }
}

/** The old wall that holds its near edge: stones in two courses under its brow, all of it there is to see over the platform, and the rest in their shade; with moss on them. */
export function knollWall(w: TrimWriter, p: StationProp): void {
  if (p.kind !== 'knoll') return;
  const { knoll } = p;
  const { from, to, lateral0, side } = knoll;
  const rng = createRandom(hash(p.segment >>> 0, 0x57a3));
  const z = p.across - lateral0;
  const top = (out: number): number => knollHeight(knoll, out, lateral0) + 0.02;
  const face = (a: number, b: number, y: (out: number) => number, y1: (out: number) => number, proud: number, cell: Swatch): void => {
    const at = (out: number, h: number): V3 => [p.stopX + side * out, Math.max(h, 0), z + proud];
    flat(w, [at(a, y(a)), at(b, y(b)), at(b, y1(b)), at(a, y1(a))], cell, [0, 0, 1]);
  };
  for (let i = 0; i < 8; i++) face(from + ((to - from) * i) / 8, from + ((to - from) * (i + 1)) / 8, () => 0, top, 0, 'crack');
  const high = 0.4;
  for (const course of [0, 1]) {
    let a = from + 1 + course * 0.3;
    while (a < to - 1.4) {
      const b = a + rng.range(0.42, 0.85);
      const roll = rng.next();
      const [low, up] = [(o: number): number => top(o) - high * (course + 1) + 0.03, (o: number): number => top(o) - high * course];
      if (low(a) > 0.1 && low(b) > 0.1) {
        face(a, b - 0.035, low, up, 0.02 + 0.02 * roll, roll < 0.45 ? 'stone' : roll < 0.75 ? 'damp' : 'concreteLow');
        if (rng.next() < 0.4) face(a, b - 0.035 - 0.3 * rng.next() * (b - a), (o) => up(o) - rng.range(0.06, 0.16), up, 0.045, course === 0 ? 'moss' : 'mossDark');
      }
      a = b;
    }
  }
}

/** The stair and its rail: a landing at the platform's back, level with it and founded on the ground, then stone over stone. */
export function knollStair(w: TrimWriter, p: StationProp): void {
  if (p.kind !== 'knoll') return;
  const { steps, side, foot, lateral0 } = p.knoll;
  const rng = createRandom(hash(p.segment >>> 0, 0x57a1));
  const rail: V3[] = [];
  const back = p.across + PLATFORM_BACK_LATERAL_M;
  const [near, far] = [back - PLATFORM_KERB_WIDTH_M, steps[0]!.lateral];
  const x = p.stopX + side * foot;
  w.box(x - STONE_HALF_M, x + STONE_HALF_M, 0, PLATFORM_HEIGHT_M + 0.012, near - p.across, far - p.across, swatchCell(STONE.front), ['left', 'right']);
  w.box(x - STONE_HALF_M, x + STONE_HALF_M, 0, PLATFORM_HEIGHT_M + 0.012, near - p.across, far - p.across, swatchCell(STONE.top), ['top']);
  steps.forEach((s, k) => {
    // Its way up, and across that.
    const way: V3 = [side * Math.sin(s.turn), 0, -Math.cos(s.turn)];
    const over: V3 = [Math.cos(s.turn), 0, side * Math.sin(s.turn)];
    // On the bank and through the wall down to the ground, and on the rise well into it.
    const sunk = s.lateral < lateral0 + 0.8 ? s.top : SUNK_M;
    const c: V3 = [p.stopX + side * s.out, s.top - sunk / 2, p.across - s.lateral];
    const half = STONE_HALF_M + rng.range(-0.05, 0.03);
    const run = KNOLL.runM * 0.62;
    // Its front is the riser, turned to the track, in its own shade under a lip in the light.
    const axes = [[over[0] * half, 0, over[2] * half], [0, sunk / 2, 0], [-way[0] * run, 0, -way[2] * run]] as [V3, V3, V3];
    w.beam(c, ...axes, swatchCell(k % 4 === 1 ? 'damp' : STONE.front), ['front', 'left', 'right']);
    w.beam(c, ...axes, swatchCell(STONE.top), ['top']);
    const on = (a: number, down: number): V3 => [c[0] + over[0] * a - way[0] * (run + 0.004), s.top - down, c[2] + over[2] * a - way[2] * (run + 0.004)];
    const out: V3 = [-way[0], 0, -way[2]];
    flat(w, [on(-half, 0.03), on(half, 0.03), on(half, 0), on(-half, 0)], STONE.top, out);
    // Moss in its corners, on one side and then the other.
    if (k % 3 !== 2) {
      const [t, reach] = [(k % 2 ? 1 : -1) * half * 0.97, rng.range(0.16, 0.42)];
      const [p0, p1] = t < 0 ? [t, t + reach] : [t - reach, t];
      const [low, high] = [0.105, 0.035];
      flat(w, [on(p0, low), on(p1, low), on(t < 0 ? p1 * 0.4 + p0 * 0.6 : p1, high), on(t < 0 ? p0 : p0 * 0.4 + p1 * 0.6, high)], k % 2 ? 'moss' : 'mossDark', out);
    }
    // It begins past the gate, and ends a few stones before the trees.
    if (s.lateral > p.knoll.gate.lateral + 0.5 && k % 4 === 3 && k < steps.length - 4) rail.push([c[0] + over[0] * side * (half + 0.06), s.top, c[2] + over[2] * side * (half + 0.06)]);
  });
  const pipe = paintCell('railing');
  rail.forEach((a, k) => {
    w.box(a[0] - 0.024, a[0] + 0.024, a[1] - 0.2, a[1] + 0.85, -a[2] - 0.024, -a[2] + 0.024, pipe, ['front', 'left', 'right']);
    const b = rail[k + 1];
    if (!b) return;
    const half: V3 = [(b[0] - a[0]) / 2, (b[1] - a[1]) / 2, (b[2] - a[2]) / 2];
    for (const h of [0.84, 0.46]) {
      const m: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + h, (a[2] + b[2]) / 2];
      // A flat of it to the track and one to the sky: as much as is seen of a pipe.
      const r = 0.022;
      const end = (s: 1 | -1, y: number, z: number): V3 => [m[0] + s * half[0], m[1] + s * half[1] + y, m[2] + s * half[2] + z];
      flat(w, [end(-1, -r, r), end(1, -r, r), end(1, r, r), end(-1, r, r)], pipe, [0, 0, 1]);
      flat(w, [end(-1, r, r), end(1, r, r), end(1, r, -r), end(-1, r, -r)], pipe, [0, 1, 0]);
    }
  });
}

/** The gate over the stair: two posts on dark feet, a beam under the top and one over it that runs out past them, with a cap; painted a vermilion long faded, or of stone with moss on it. */
export function knollGate(w: TrimWriter, p: StationProp): void {
  if (p.kind !== 'knoll') return;
  const { gate, side } = p.knoll;
  const { halfM, postM, highM, pastM, tieM } = KNOLL_GATE;
  const way: V3 = [side * Math.sin(gate.turn), 0, -Math.cos(gate.turn)];
  const over: V3 = [Math.cos(gate.turn), 0, side * Math.sin(gate.turn)];
  const [foot, x, z] = [gate.top - 0.35, p.stopX + side * gate.out, p.across - gate.lateral];
  const wood = swatchCell(gate.painted ? 'tinRed' : 'stone');
  const dark = swatchCell(gate.painted ? 'timberDark' : 'concreteLow');
  /** A piece `half` to either side of `a` across it, from `y0` to `y1` over the ground there, `deep` half through. */
  const piece = (a: number, half: number, y0: number, y1: number, deep: number, cell: AtlasCell): void =>
    w.beam([x + over[0] * a, foot + (y0 + y1) / 2, z + over[2] * a], [over[0] * half, 0, over[2] * half], [0, (y1 - y0) / 2, 0], [-way[0] * deep, 0, -way[2] * deep], cell, ['front', 'back', 'left', 'right', 'top', 'bottom']);
  const top = highM + 0.35;
  for (const s of [-1, 1]) {
    piece(s * halfM, postM, 0.6, top - 0.16, postM, wood);
    piece(s * halfM, postM * 1.35, 0, 0.6, postM * 1.35, dark);
  }
  piece(0, halfM + 0.2, tieM[0] + 0.35 - tieM[1], tieM[0] + 0.35, 0.045, wood);
  piece(0, 0.05, tieM[0] + 0.35, top - 0.16, 0.04, wood);
  piece(0, halfM + pastM * 0.8, top - 0.16, top - 0.03, 0.08, wood);
  piece(0, halfM + pastM, top - 0.03, top + 0.045, 0.11, dark);
  if (gate.painted) return;
  const on = (a: number, y: number): V3 => [x + over[0] * a - way[0] * 0.115, foot + y, z + over[2] * a - way[2] * 0.115];
  for (const [a, b] of [[-0.9, -0.35], [0.5, 0.85]] as const) flat(w, [on(a, top), on(b, top), on(b, top + 0.05), on(a, top + 0.05)], 'moss', [-way[0], 0, -way[2]]);
}

/** The grass beside its stones and along its brow. */
export function knollGrass(w: TrimWriter, p: StationProp): void {
  if (p.kind !== 'knoll') return;
  const { knoll } = p;
  const { steps, side, from, to, lateral0, lateral1 } = knoll;
  const rng = createRandom(hash(p.segment >>> 0, 0x57a2));
  const grow = (out: number, l: number, high: number): void => tuft(w, p.stopX + side * out, knollHeight(knoll, out, l) - 0.02, l - p.across, high, false, rng);
  steps.forEach((s, k) => {
    for (const edge of [-1, 1]) {
      // Not on the bank before the wall.
      if (s.lateral < lateral0 + 0.5) continue;
      if ((k + (edge > 0 ? 1 : 0)) % 3 === 1) continue;
      const off = edge * (STONE_HALF_M + rng.range(0.05, 0.2));
      grow(s.out + Math.cos(s.turn) * off, s.lateral - Math.sin(s.turn) * off - KNOLL.runM * 0.4, rng.range(0.3, 0.5));
    }
  });
  // Longer grass in clumps over its slopes, more of it where they run out.
  const [free, deep] = [to - from - 6, lateral1 - lateral0 - KNOLL.backM - 1];
  for (let i = 0; i < 11; i++) grow(to - 0.8 - free * rng.next() ** 1.4, lateral0 + 0.6 + deep * ((i * 0.618) % 1), rng.range(0.35, 0.6));
  for (let i = 0; i < 14; i++) grow(from + 0.9 + ((to - from) * 0.75 * (i + rng.next())) / 14, lateral0 + (i % 3 ? 0.06 : rng.range(0.5, 1.4)), rng.range(0.28, 0.42));
}
