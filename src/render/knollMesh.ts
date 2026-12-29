import { KNOLL } from '../config';
import { createRandom, hash } from '../sim/random';
import { knollHeight } from '../world/knoll';
import type { StationProp } from '../world/stations';
import { flat, tuft } from './agedMesh';
import { frontCell, paintCell, swatchCell, type Swatch } from './stationAtlas';
import type { TrimWriter, V3 } from './stationMesh';

/*
 * The rise behind a great tree and its stair (#300; world/knoll.ts), in the station's mesh: turf over its rounded ground, stones up it one
 * over the other, and a rail of old pipe beside them. Its laterals are from the line; the writer's from the platform's own track. The meadow's own grass comes up through its foot, and tufts stand along the stones.
 */

/** Its ground's pieces along the line, over its shoulder, its middle and its end, and up it: small enough that it is round, and the turf on its steep sides is no more drawn out than on its top. */
const OVER = [5, 4, 7] as const;
const ALONG = OVER[0] + OVER[1] + OVER[2];
const UP = 8;
/** The stones' width and how deep into the ground they go (m). */
const STONE_M = 1.2;
const SUNK_M = 0.6;

export function knollGround(w: TrimWriter, p: StationProp): void {
  if (p.kind !== 'knoll') return;
  const { knoll } = p;
  const { from, to, lateral0, lateral1, side } = knoll;
  const { u0, u1, v0, v1 } = frontCell('turf');
  const height = (out: number, l: number): number => knollHeight(knoll, out, l);
  const [a0, b0] = [from + KNOLL.shoulderM, to - KNOLL.endM];
  const along = (i: number): number => {
    if (i <= OVER[0]) return from + ((a0 - from) * i) / OVER[0];
    if (i <= OVER[0] + OVER[1]) return a0 + ((b0 - a0) * (i - OVER[0])) / OVER[1];
    return b0 + ((to - b0) * (i - OVER[0] - OVER[1])) / OVER[2];
  };
  const place = (i: number, j: number): { at: V3; way: V3 } => {
    // Closer together where it rises from the bank.
    const [out, l] = [along(i), lateral0 + (lateral1 - lateral0) * (j / UP) ** 1.25];
    const e = 0.15;
    const [dx, dl] = [(height(out + e, l) - height(out - e, l)) / (2 * e), (height(out, l + e) - height(out, l - e)) / (2 * e)];
    const k = 1 / Math.hypot(dx, 1, dl);
    return { at: [p.stopX + side * out, height(out, l), p.across - l], way: [-side * dx * k, k, dl * k] };
  };
  for (let i = 0; i < ALONG; i++) {
    for (let j = 0; j < UP; j++) {
      const [a, b, c, d] = [place(i, j), place(i + 1, j), place(i + 1, j + 1), place(i, j + 1)];
      // Each piece a whole picture of turf, by turns mirrored, so that it runs on from one to the next.
      const [ua, ub] = i % 2 ? [u1, u0] : [u0, u1];
      const [va, vb] = j % 2 ? [v1, v0] : [v0, v1];
      w.quad([a.at, b.at, c.at, d.at], [[ua, va], [ub, va], [ub, vb], [ua, vb]], [0, 1, 0], undefined, [a.way, b.way, c.way, d.way]);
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

/** The stair and its rail. */
export function knollStair(w: TrimWriter, p: StationProp): void {
  if (p.kind !== 'knoll') return;
  const { steps, side } = p.knoll;
  const rng = createRandom(hash(p.segment >>> 0, 0x57a1));
  const rail: V3[] = [];
  steps.forEach((s, k) => {
    // Its way up, and across that.
    const way: V3 = [side * Math.sin(s.turn), 0, -Math.cos(s.turn)];
    const over: V3 = [Math.cos(s.turn), 0, side * Math.sin(s.turn)];
    const c: V3 = [p.stopX + side * s.out, s.top - SUNK_M / 2, p.across - s.lateral];
    const half = STONE_M / 2 + rng.range(-0.05, 0.05);
    const run = KNOLL.runM * 0.62;
    // Its front is the riser, turned to the track, damp and in its own shade under a lip in the light.
    const axes = [[over[0] * half, 0, over[2] * half], [0, SUNK_M / 2, 0], [-way[0] * run, 0, -way[2] * run]] as [V3, V3, V3];
    w.beam(c, ...axes, swatchCell(k % 3 === 1 ? 'damp' : 'concreteLow'), ['front', 'left', 'right']);
    w.beam(c, ...axes, swatchCell('stone'), ['top']);
    const on = (a: number, down: number): V3 => [c[0] + over[0] * a - way[0] * (run + 0.004), s.top - down, c[2] + over[2] * a - way[2] * (run + 0.004)];
    const out: V3 = [-way[0], 0, -way[2]];
    flat(w, [on(-half, 0.035), on(half, 0.035), on(half, 0), on(-half, 0)], 'stone', out);
    // Moss in its corners, on one side and then the other.
    if (k % 3 !== 2) {
      const [t, reach] = [(k % 2 ? 1 : -1) * half * 0.97, rng.range(0.16, 0.42)];
      const [p0, p1] = t < 0 ? [t, t + reach] : [t - reach, t];
      flat(w, [on(p0, 0.2), on(p1, 0.2), on(t < 0 ? p1 * 0.4 + p0 * 0.6 : p1, 0.06), on(t < 0 ? p0 : p0 * 0.4 + p1 * 0.6, 0.06)], k % 2 ? 'moss' : 'mossDark', out);
    }
    if (k % 4 === 0) rail.push([c[0] + over[0] * side * (half + 0.06), s.top, c[2] + over[2] * side * (half + 0.06)]);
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

/** The grass beside its stones and along its brow. */
export function knollGrass(w: TrimWriter, p: StationProp): void {
  if (p.kind !== 'knoll') return;
  const { knoll } = p;
  const { steps, side, from, to, lateral0, lateral1 } = knoll;
  const rng = createRandom(hash(p.segment >>> 0, 0x57a2));
  const grow = (out: number, l: number, high: number): void => tuft(w, p.stopX + side * out, knollHeight(knoll, out, l) - 0.02, l - p.across, high, false, rng);
  steps.forEach((s, k) => {
    for (const edge of [-1, 1]) {
      if ((k + (edge > 0 ? 1 : 0)) % 3 === 1) continue;
      const off = edge * (STONE_M / 2 + rng.range(0.05, 0.2));
      grow(s.out + Math.cos(s.turn) * off, s.lateral - Math.sin(s.turn) * off - KNOLL.runM * 0.5, rng.range(0.3, 0.5));
    }
  });
  // Longer grass in clumps over its slopes, more of it where they run out.
  const [free, deep] = [to - from - 6, lateral1 - lateral0 - KNOLL.backM - 1];
  for (let i = 0; i < 11; i++) grow(to - 0.8 - free * rng.next() ** 1.4, lateral0 + 0.6 + deep * ((i * 0.618) % 1), rng.range(0.35, 0.6));
  for (let i = 0; i < 14; i++) grow(from + 0.9 + ((to - from) * 0.75 * (i + rng.next())) / 14, lateral0 + (i % 3 ? 0.06 : rng.range(0.5, 1.4)), rng.range(0.28, 0.42));
}
