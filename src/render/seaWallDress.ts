import { COAST_SAMPLE_STEP, SEA_FRONT, SEA_WALL_TOP_M } from '../config';
import { hash01 } from '../sim/random';
import { type SeaWallPiece, seaWallPieces } from '../world/coast';
import type { ChunkDescription } from '../world/generate';
import { type Paint, paintUv } from './coastShapes';
import type { EdgeWriter } from './hamletEdges';

/*
 * What the high sea wall of a sea front shows over its bare concrete (world/seaFront.ts, #301): its coping's lip, the joints
 * between its lengths, and where the damp, the rain and the salt have been at it. Laid along the wall's own line in the
 * hamlet boundaries' mesh (render/hamletEdges.ts), round its turns and down as it sinks, from one end of a coast to the other.
 */

const SALT = 0x30181;
/** How far its coping stands out, how thick it is, and how far it rises over the wall (m). */
const LIP = { out: 0.09, thick: 0.25, over: 0.05 } as const;
/** Between two of its joints, and about how long a length is that has a stain and a rise and fall of the damp of its own (m). */
const JOINT_M = 10;
const LENGTH_M = 1.7;

/** A place on the wall's face: `out` from it (m), along its own normal. */
type Place = (t: number, y: number, out: number) => readonly [number, number, number];

function writePiece(w: EdgeWriter, seed: number, start: number, p: SeaWallPiece): void {
  const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
  const normal = (t: number): readonly [number, number] => {
    const nx = mix(p.start.turn, p.end.turn, t);
    return [nx, Math.sqrt(1 - nx * nx)];
  };
  const place: Place = (t, y, out) => {
    const [nx, nz] = normal(t);
    return [mix(p.x0, p.x1, t) + nx * out, y, -mix(p.start.lateral0, p.end.lateral0, t) + nz * out];
  };
  const quad = (paint: Paint, corners: readonly (readonly [t: number, y: number, out: number])[], up = 0, back = 1): void => {
    if (!w.fits(4, 2)) return;
    const [u, v] = paintUv(paint);
    const first = w.vertices;
    for (const [t, y, out] of corners) {
      const [nx, nz] = up === 0 ? normal(t) : [0, 0];
      w.vertex(...place(t, y, out), back * nx, up, back * nz, u, v);
    }
    w.quad(first, first + 1, first + 2, first + 3);
  };
  // Its top as it sinks: the coping goes into the ground with it and never lies on the grass.
  const top = (t: number): number => {
    const h = mix(p.start.height, p.end.height, t);
    return h + LIP.over - 0.2 * Math.max(1 - h / 0.35, 0);
  };
  const under = (t: number): number => top(t) - LIP.thick;
  const band = (t0: number, t1: number, y0: (t: number) => number, y1: (t: number) => number, out: number, paint: Paint, back = 1): void =>
    quad(paint, [[t0, y0(t0), out], [t1, y0(t1), out], [t1, y1(t1), out], [t0, y1(t0), out]], 0, back);
  const [out, inner] = [LIP.out, -SEA_WALL_TOP_M];
  band(0, 1, under, top, out, 'concrete');
  band(0, 1, under, top, inner, 'concrete', -1);
  quad('concrete', [[0, top(0), out], [1, top(1), out], [1, top(1), inner], [0, top(0), inner]], 1);
  quad('concrete', [[0, under(0), out], [1, under(1), out], [1, under(1), 0], [0, under(0), 0]], -1);
  for (const [cut, t, s] of [[p.capStart, 0, -1], [p.capEnd, 1, 1]] as const) {
    if (!cut || !w.fits(4, 2)) continue;
    const [u, v] = paintUv('concrete');
    const first = w.vertices;
    for (const [y, o] of [[under(t), out], [top(t), out], [top(t), inner], [under(t), inner]] as const) w.vertex(...place(t, y, o), s, 0, 0, u, v);
    w.quad(first, first + 1, first + 2, first + 3);
  }
  const high = Math.max(p.start.height, p.end.height);
  if (high < 0.3) return;
  const share = (t: number): number => mix(p.start.height, p.end.height, t) / SEA_FRONT.heightM;
  band(0, 1, () => -0.05, under, 0.012, 'gutterGrey');
  // By the place on the line, so that two chunks meet: the piece's own number, and how far along it.
  const own = Math.floor((start + p.x0) / COAST_SAMPLE_STEP + 1e-6);
  const r = (k: number, salt: number): number => hash01(seed, own * 64 + k, SALT + salt);
  const long = Math.hypot(p.x1 - p.x0, p.end.lateral0 - p.start.lateral0);
  const jointed = Math.abs((start + p.x0) / JOINT_M - Math.round((start + p.x0) / JOINT_M)) < 1e-6 || long > JOINT_M;
  const n = Math.max(Math.round(long / LENGTH_M), 1);
  const damp = (k: number) => (t: number): number => (0.12 + 0.34 * (k === 0 ? r(0, 1) : k === n ? hash01(seed, (own + 1) * 64, SALT + 1) : r(k, 1))) * share(t);
  for (let k = 0; k < n; k++) {
    const [t0, t1] = [k / n, (k + 1) / n];
    quad('footing', [[t0, -0.05, 0.02], [t1, -0.05, 0.02], [t1, damp(k + 1)(t1), 0.02], [t0, damp(k)(t0), 0.02]]);
    // A run from under the coping, wide where it starts and torn off lower down: here none, there a broad one.
    if (r(k, 2) < 0.3) continue;
    const at = mix(t0, t1, 0.1 + 0.75 * r(k, 3));
    const wide = (0.05 + 0.2 * r(k, 4) ** 2) / long;
    const down = (0.2 + 0.95 * r(k, 5) ** 1.4) * share(at);
    const [a, b] = [Math.max(at - wide, 0), Math.min(at + wide, 1)];
    const [c, d] = [mix(a, b, 0.2 + 0.2 * r(k, 6)), mix(a, b, 0.75)];
    quad(r(k, 7) < 0.3 ? 'mortar' : 'stone', [[a, under(a), 0.027], [b, under(b), 0.027], [d, under(d) - down, 0.027], [c, under(c) - 0.85 * down, 0.027]]);
  }
  if (jointed) {
    const wide = 0.06 / long;
    quad('footing', [[0, -0.05, 0.035], [wide, -0.05, 0.035], [wide, top(wide), out + 0.006], [0, top(0), out + 0.006]]);
  } else if (high > 1.2) {
    // Where the ground behind it drains.
    const [t, half] = [0.45, 0.09 / long];
    quad('footing', [[t - half, 0.44, 0.03], [t + half, 0.44, 0.03], [t + half, 0.6, 0.03], [t - half, 0.6, 0.03]]);
  }
}

/** Write what a chunk's sea wall shows, where it is a sea front's. */
export function writeSeaWallDress(w: EdgeWriter, chunk: Pick<ChunkDescription, 'seed' | 'start' | 'middle' | 'near'>): void {
  if (!chunk.middle.shore.some((s) => s.front > 0)) return;
  for (const piece of seaWallPieces(chunk)) if (piece.high) writePiece(w, chunk.seed, chunk.start, piece);
}
