import {
  CAMERA_ACROSS_AISLE,
  CAMERA_FOV_DEG,
  CAMERA_HEIGHT,
  HILL_WOODS,
  PORTAL_FACE_LATERAL,
  TREE_CARDS,
  TREE_JITTER,
  TREE_SHAPES,
  TUNNEL_HILL_OUTER,
  TUNNEL_HILL_SINK_M,
  TUNNEL_PORTAL_DEPTH_M,
  UNDERGROWTH,
  VIEW_HALF_WIDTH_TAN,
} from '../config';
import { hash01, valueNoise1D } from '../sim/random';
import type { Tree } from './forests';
import type { FootprintSource } from './gauge';
import { generateTunnelHills, tunnelHillHeight, tunnelHillReach, type TunnelHill } from './tunnel';

/*
 * The woods on a tunnel's hill (#149): trees standing on its ground (world/tunnel.ts,
 * tunnelHillHeight), as on a mountain most of them sugi, in stands. Pure; no Three.js.
 *
 * - The hill is a grid of cells about HILL_WOODS.pitchM a side, each with at most one tree,
 *   jittered; towards the hill's foot and the cutting they give way to undergrowth.
 * - No crown reaches before the portal's face, or past the hill's own foot. Only the scrub along the
 *   top of the wing wall beside a face, and the young trees close behind it, lean out over the verge,
 *   far short of the poles.
 * - Only what the train can see is there: a tree behind the crest, or above the window's top
 *   wherever it could be seen from, is left out. A preset may draw a share of them (`rank`): Low does.
 */

/** A tree on a hill: its foot at `ground` above the ground datum (m). */
export interface HillTree extends Tree {
  ground: number;
  /** Its place in the order they are left out in, 0 to 1: a preset draws those up to its share (config.ts, `trees.hill`), a tree and its undergrowth together. */
  rank: number;
}

const SALT = 0x8300;
const SALT_STAND = 0x8401;
/** Cells across the hill, for a cell's key. */
const STRIDE = 64;
/** The rows past them key the cutting's banks and the scrub along the foot. */
const BANK_ROW = 40;
const FOOT_ROW = 41;
const EYE_OUT = CAMERA_ACROSS_AISLE;
const VIEW_UP_TAN = Math.tan((CAMERA_FOV_DEG * Math.PI) / 360);

const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(Math.max((v - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** How far along the line to each side the train can be and still see `out` m from the eye (m). */
const viewHalf = (out: number): number => Math.min(VIEW_HALF_WIDTH_TAN, HILL_WOODS.viewTan) * out;
/** Within the tunnel the window shows its wall. */
const walled = (eye: number, length: number): boolean => eye > 6 && eye < length - 6;

const clamp = (x: number, a: number, b: number): number => Math.min(Math.max(x, a), b);

/** Whether a tree at `u` m from the entrance is ever in view from the train: not behind the hill, nor above the window. */
function seen(hill: TunnelHill, u: number, lateral: number, ground: number, top: number): boolean {
  const length = hill.x1 - hill.x0;
  const out = lateral + EYE_OUT;
  if (ground - CAMERA_HEIGHT > out * VIEW_UP_TAN) return false;
  const half = viewHalf(out);
  for (let k = -2; k <= 2; k++) {
    const eye = u + (k / 2) * half;
    if (walled(eye, length)) continue;
    let clear = true;
    for (let i = 1; i <= 7 && clear; i++) {
      const t = 1 - (1 - (PORTAL_FACE_LATERAL + EYE_OUT) / out) * (i / 8);
      const h = tunnelHillHeight(length, hill.peak, hill.phase, eye + (u - eye) * t, out * t - EYE_OUT);
      clear = h < CAMERA_HEIGHT + (top - CAMERA_HEIGHT) * t;
    }
    if (clear) return true;
  }
  return false;
}

/** The trees and the undergrowth on every tunnel's hill whose trunks stand in [start, start + length), chunk-local. */
export function generateHillWoods(seed: number, start: number, length: number): HillTree[] {
  const trees: HillTree[] = [];
  const { pitchM: pitch } = HILL_WOODS;
  for (const hill of generateTunnelHills(seed, start, length)) {
    const long = hill.x1 - hill.x0;
    const own = (seed ^ Math.imul(hill.id, 7919)) >>> 0;
    const at = (u: number, l: number): number => tunnelHillHeight(long, hill.peak, hill.phase, u, l);
    // Beside each portal's face a wing wall holds the slope back: scrub hangs over its top, in clumps, and
    // young trees stand on the slope behind it, a mound at each one's foot.
    for (const exit of [0, 1]) {
      for (let k = 0; k < HILL_WOODS.bank; k++) {
        const at64 = (j: number, n: number): number => hash01(own, (exit * 64 + j) * STRIDE + BANK_ROW, SALT + n);
        const r = (n: number): number => at64(k, n);
        const young = k % 2 === 1;
        const height = young ? 4 + 3.5 * r(0) : 1.3 + 1.1 * r(0);
        const crown = height * TREE_SHAPES[young ? 'broadleaf' : 'bush'].crown;
        const lateral = PORTAL_FACE_LATERAL + (young ? 1.2 + 4.5 * r(2) : 0.1 + 0.4 * r(2));
        const over = TUNNEL_PORTAL_DEPTH_M + crown + 0.2 + (tunnelHillReach(Math.max(lateral, PORTAL_FACE_LATERAL + 0.01)) - crown) * 0.8 * (young ? r(3) : 0.8 * at64(k >> 2, 8) + 0.3 * r(3));
        const u = exit ? long + over : -over;
        const x = hill.x0 + u;
        // Let into the slope as far as it falls away under it: a bush a little, for it hangs over the wall's edge.
        const top = at(u, lateral);
        const fall = top - Math.min(at(u - 0.35 * crown, lateral), at(u + 0.35 * crown, lateral));
        const ground = top - Math.min(fall, (young ? 0.3 : 0.45) * height) - 0.04 * height;
        if (x < 0 || x >= length || ground < HILL_WOODS.bankFootM * (young ? 0.6 : 1) || ground - CAMERA_HEIGHT > (lateral + EYE_OUT) * VIEW_UP_TAN) continue;
        trees.push({ kind: young ? 'broadleaf' : 'bush', x, lateral, height, crown, rotation: r(5) * Math.PI * 2, ground, rank: young ? Math.min((k >> 1) / 5, 0.9) : (k >> 2) / 4 });
        if (!young) continue;
        // Its foot, in a mound close before it on the slope there, high enough to hide where the slope cuts the trunk.
        const low = UNDERGROWTH.heightM[0] + 1.2 + 0.8 * r(6);
        const wide = low * (UNDERGROWTH.crown[0] + (UNDERGROWTH.crown[1] - UNDERGROWTH.crown[0]) * r(7));
        const beside = Math.max(lateral - 0.4, PORTAL_FACE_LATERAL + 0.3);
        const sits = at(u, beside);
        const [before, after] = [at(u - 0.6 * wide, beside), at(u + 0.6 * wide, beside)];
        const slope = clamp((after - before) / (1.2 * wide), -HILL_WOODS.steepest, HILL_WOODS.steepest);
        trees.push({ kind: 'bush', under: true, x, lateral: beside, height: low, crown: wide, rotation: r(8) * Math.PI * 2, ground: sits - clamp(sits - Math.min(before, after, ground), 0.1 * low, 0.52 * low), slope, rank: Math.min((k >> 1) / 5, 0.9) });
      }
    }
    // Plant one with its trunk at `u`, `lateral`, if it stands on the hill and the train can see it.
    const plant = (tree: Pick<Tree, 'kind' | 'under'>, height: number, crown: number, u: number, lateral: number, turn: number, rank: number, ground = at(u, lateral)): boolean => {
      const x = hill.x0 + u;
      if (x < 0 || x >= length || (tree.under ? lateral - 0.3 : lateral - crown - HILL_WOODS.clearM) < PORTAL_FACE_LATERAL) return false;
      // On the hill, its crown within the hill's own land; over the cutting, back from the face's edge.
      const over = Math.max(-u, u - long, 0) + crown;
      if (ground <= -TUNNEL_HILL_SINK_M * 0.5 || over > tunnelHillReach(lateral)) return false;
      if (over > 0 && over < 2 * crown && lateral < PORTAL_FACE_LATERAL + 6 && !tree.under) return false;
      // A card is flat and the slope is not: it is let in as far as the ground falls away under its foot, a mound's its whole width,
      // but never past half its height.
      const half = crown * (tree.under ? 0.85 : HILL_WOODS.seat);
      const [before, after] = [Math.max(at(u - half, lateral), -0.3), Math.max(at(u + half, lateral), -0.3)];
      const foot = ground - Math.min(ground - Math.min(ground, before, after), 0.5 * height) - 0.04 * height;
      if (!seen(hill, u, lateral, foot, foot + height)) return false;
      const slope = clamp((after - before) / (2 * half), -HILL_WOODS.steepest, HILL_WOODS.steepest);
      trees.push({ ...tree, x, lateral, height, crown, rotation: turn * Math.PI * 2, ground: foot, ...(tree.under ? { slope } : null), rank });
      return true;
    };
    const mound = (low: number, a: number, b: number): [height: number, crown: number] => {
      const height = low + (UNDERGROWTH.heightM[1] * 1.1 - low) * a ** 1.3;
      return [height, height * (UNDERGROWTH.crown[0] + (UNDERGROWTH.crown[1] - UNDERGROWTH.crown[0]) * b)];
    };
    const rows = Math.floor((TUNNEL_HILL_OUTER - PORTAL_FACE_LATERAL) / pitch);
    for (let a = Math.floor(-hill.x0 / pitch) - 1; a <= Math.ceil((length - hill.x0) / pitch); a++) {
      for (let row = 0; row < rows; row++) {
        const r = (k: number): number => hash01(own, (a + 512) * STRIDE + row, SALT + k);
        const u = (a + 0.5 + (r(0) * 2 - 1) * TREE_JITTER) * pitch;
        const lateral = PORTAL_FACE_LATERAL + (row + 0.5 + (r(1) * 2 - 1) * TREE_JITTER) * pitch;
        // Over the tunnel's middle, out of sight from either end: nothing to work out.
        const half = viewHalf(lateral + EYE_OUT);
        if (walled(u - half, long) && walled(u + half, long)) continue;
        // Evenly over the hill: those left out leave no bare stretch.
        const rank = ((((a * 2 + row) % 5) + 5) % 5) / 5;
        // The wood is full where the hill stands clear of the field and the cutting.
        const ground = at(u, lateral);
        const full = smooth(HILL_WOODS.edgeM[0], HILL_WOODS.edgeM[1], ground) * smooth(-4, 7, lateral - PORTAL_FACE_LATERAL);
        const far = smooth(TREE_CARDS.twoWithinM - 14, TREE_CARDS.twoWithinM + 10, lateral);
        if (r(2) < full * (HILL_WOODS.share[0] + (HILL_WOODS.share[1] - HILL_WOODS.share[0]) * far)) {
          const patch = valueNoise1D(seed, SALT_STAND, (start + hill.x0 + u) / HILL_WOODS.standM + lateral / HILL_WOODS.standM);
          const kind = patch < HILL_WOODS.cedar !== r(3) < 0.12 ? 'cedar' : 'broadleaf';
          const shape = TREE_SHAPES[kind];
          const height = (shape.minHeight + (shape.maxHeight - shape.minHeight) * r(4)) * (0.6 + 0.4 * smooth(0, 24, lateral - PORTAL_FACE_LATERAL));
          const crown = height * shape.crown;
          // Undergrowth at its foot, so that no trunk ends in the open: one close before it, high enough to hide it where the slope falls away before that, and one beside.
          if (plant({ kind }, height, crown, u, lateral, r(5), rank, ground)) {
            for (let k = 0; k < (kind === 'broadleaf' || far < 0.5 ? 2 : 1); k++) {
              const [h, c] = mound(UNDERGROWTH.heightM[0] + (k === 0 ? 1 : 0.5), r(24 + k), r(32 + k));
              plant({ kind: 'bush', under: true }, h, c, u + (k === 0 ? 0.6 * r(40) - 0.3 : r(41) < 0.5 ? -c : c), lateral - (k === 0 ? 0.3 : 0.8) - 0.2 * r(48 + k), r(56 + k), rank);
            }
          }
        } else if (full > 0.5 && r(16) < HILL_WOODS.scrub) {
          const [h, c] = mound(UNDERGROWTH.heightM[0] + 0.3, r(24), r(32));
          plant({ kind: 'bush', under: true }, h, c, u, lateral, r(56), rank, ground);
        }
      }
    }
    // Along the hill's foot, on both flanks, a band of scrub, each mound into the next.
    for (const exit of [0, 1]) {
      let l = PORTAL_FACE_LATERAL + 0.5;
      for (let k = 0; l < TUNNEL_HILL_OUTER; k++) {
        const r = (n: number): number => hash01(own, (exit * 256 + k) * STRIDE + FOOT_ROW, SALT + n);
        const u = (over: number): number => (exit ? long + over : -over);
        // How far along the hill reaches here: where it is still `footM` high.
        let on = 0;
        let off = tunnelHillReach(l);
        // Only where that lies in this stretch of the line.
        const here = hill.x0 + Math.max(u(0), u(off)) >= 0 && hill.x0 + Math.min(u(0), u(off)) < length;
        for (let i = 0; here && i < 9; i++) {
          const mid = (on + off) / 2;
          if (at(u(mid), l) > HILL_WOODS.footM) on = mid;
          else off = mid;
        }
        const far = l / TUNNEL_HILL_OUTER;
        const [h, c] = mound(UNDERGROWTH.heightM[0] + 0.3 + far, r(0), r(1));
        if (on > c) plant({ kind: 'bush', under: true }, h, c, u(on - 1.4 * r(2)), l, r(3), l < TREE_CARDS.twoWithinM ? 0 : (k % 2) * 0.99);
        l += c * (0.55 + 0.35 * r(4));
      }
    }
  }
  return trees;
}

/** The boxes round the hill's trees, each from its foot to its top. */
export const hillWoodFootprints: FootprintSource = (chunk, out) => {
  for (const t of chunk.middle.hillTrees) {
    out.push({ source: 'middle.hillTrees', kind: `hill-${t.kind}`, x0: t.x - t.crown, x1: t.x + t.crown, lateral0: t.lateral - t.crown, lateral1: t.lateral + t.crown, bottom: t.ground, top: t.ground + t.height });
  }
};
