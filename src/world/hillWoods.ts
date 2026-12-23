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
 * - No crown reaches before the portal's face, or past the hill's own foot. Only the scrub on the
 *   sheer bank beside a face leans out from it, over the verge, far short of the poles.
 * - Only what the train can see is there: a tree behind the crest, or above the window's top
 *   wherever it could be seen from, is left out.
 */

/** A tree on a hill: its foot at `ground` above the ground datum (m). */
export interface HillTree extends Tree {
  ground: number;
}

const SALT = 0x8300;
const SALT_STAND = 0x8401;
/** Cells across the hill, for a cell's key. */
const STRIDE = 64;
/** The rows past them are the cutting's banks: one a portal. */
const BANK_ROW = 40;
const EYE_OUT = CAMERA_ACROSS_AISLE;
const VIEW_UP_TAN = Math.tan((CAMERA_FOV_DEG * Math.PI) / 360);

const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(Math.max((v - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Whether a tree at `u` m from the entrance is ever in view from the train: not behind the hill, nor above the window. */
function seen(hill: TunnelHill, u: number, lateral: number, ground: number, top: number): boolean {
  const length = hill.x1 - hill.x0;
  const out = lateral + EYE_OUT;
  if (ground - CAMERA_HEIGHT > out * VIEW_UP_TAN) return false;
  const half = Math.min(VIEW_HALF_WIDTH_TAN, HILL_WOODS.viewTan) * out;
  for (let k = -2; k <= 2; k++) {
    const eye = u + (k / 2) * half;
    // Within the tunnel the window shows its wall.
    if (eye > 6 && eye < length - 6) continue;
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
    // The bank beside each portal's face stands sheer: scrub grows out of it, one side of the face.
    for (const exit of [0, 1]) {
      for (let k = 0; k < HILL_WOODS.bank; k++) {
        const r = (n: number): number => hash01(own, (exit * 64 + k) * STRIDE + BANK_ROW, SALT + n);
        // Bushes on the sheer side itself, young trees on the steep ground just over its edge.
        const young = k % 2 === 1;
        const height = young ? 4 + 3.5 * r(0) : 1.8 + 1.9 * r(0);
        const crown = height * TREE_SHAPES[young ? 'broadleaf' : 'bush'].crown;
        const lateral = PORTAL_FACE_LATERAL + (young ? 0.3 + 5 * r(2) : -0.1 - 0.4 * r(2));
        const over = TUNNEL_PORTAL_DEPTH_M + crown + 0.2 + (tunnelHillReach(Math.max(lateral, PORTAL_FACE_LATERAL + 0.01)) - crown) * r(3);
        const u = exit ? long + over : -over;
        const x = hill.x0 + u;
        const ground = (young ? Math.max(at(u, lateral), 0) : Math.max(at(u, PORTAL_FACE_LATERAL + 0.02), 0) * r(4) ** 0.7) - 0.15 * height;
        if (x < 0 || x >= length || ground - CAMERA_HEIGHT > (lateral + EYE_OUT) * VIEW_UP_TAN) continue;
        trees.push({ kind: young ? 'broadleaf' : 'bush', x, lateral, height, crown, rotation: r(5) * Math.PI * 2, ground });
      }
    }
    const rows = Math.floor((TUNNEL_HILL_OUTER - PORTAL_FACE_LATERAL) / pitch);
    for (let a = Math.floor(-hill.x0 / pitch) - 1; a <= Math.ceil((length - hill.x0) / pitch); a++) {
      for (let row = 0; row < rows; row++) {
        const key = (a + 512) * STRIDE + row;
        const r = (k: number): number => hash01(own, key, SALT + k);
        const stand = (tree: Pick<Tree, 'kind' | 'under'>, height: number, crown: number, u: number, lateral: number, turn: number): void => {
          const x = hill.x0 + u;
          if (x < 0 || x >= length || (tree.under ? lateral - 0.3 : lateral - crown) < PORTAL_FACE_LATERAL + HILL_WOODS.clearM * (tree.under ? 0 : 1)) return;
          const ground = at(u, lateral);
          // On the hill, its crown within the hill's own land.
          const over = Math.max(-u, u - long, 0) + crown;
          if (ground <= -TUNNEL_HILL_SINK_M * 0.5 || over > tunnelHillReach(lateral)) return;
          // Over the cutting it stands back from the face's edge; its foot sinks in on a steep slope.
          if (over > 0 && over < 2 * crown && lateral < PORTAL_FACE_LATERAL + 6 && !tree.under) return;
          const steep = Math.hypot(at(u + 1, lateral) - at(u - 1, lateral), at(u, lateral + 1) - at(u, lateral - 1)) / 2;
          const foot = Math.max(ground, 0) - Math.min(steep, 1) * crown * HILL_WOODS.sink;
          if (!seen(hill, u, lateral, foot, foot + height)) return;
          trees.push({ ...tree, x, lateral, height, crown, rotation: turn * Math.PI * 2, ground: foot });
        };
        const u = (a + 0.5 + (r(0) * 2 - 1) * TREE_JITTER) * pitch;
        const lateral = PORTAL_FACE_LATERAL + (row + 0.5 + (r(1) * 2 - 1) * TREE_JITTER) * pitch;
        // The wood is full where the hill stands clear of the field and the cutting.
        const full = smooth(HILL_WOODS.edgeM[0], HILL_WOODS.edgeM[1], at(u, lateral)) * smooth(-4, 7, lateral - PORTAL_FACE_LATERAL);
        const far = smooth(TREE_CARDS.twoWithinM - 14, TREE_CARDS.twoWithinM + 10, lateral);
        if (r(2) < full * (HILL_WOODS.share[0] + (HILL_WOODS.share[1] - HILL_WOODS.share[0]) * far)) {
          const patch = valueNoise1D(seed, SALT_STAND, (start + hill.x0 + u) / HILL_WOODS.standM + lateral / HILL_WOODS.standM);
          const kind = patch < HILL_WOODS.cedar !== r(3) < 0.12 ? 'cedar' : 'broadleaf';
          const shape = TREE_SHAPES[kind];
          const height = (shape.minHeight + (shape.maxHeight - shape.minHeight) * r(4)) * (0.6 + 0.4 * smooth(0, 24, lateral - PORTAL_FACE_LATERAL));
          stand({ kind }, height, height * shape.crown, u, lateral, r(5));
        }
        // Scrub: thick along the foot and on the cutting's steep side, a few mounds within the wood.
        const open = Math.max(1 - full, 1 - smooth(HILL_WOODS.scrubM[0], HILL_WOODS.scrubM[1], lateral - PORTAL_FACE_LATERAL), 1 - smooth(1, 5, at(u, lateral)));
        for (let k = 0; k < 3; k++) {
          // Farther off fewer and taller: small ones look like stones in the grass.
          if (r(16 + k) >= (HILL_WOODS.scrub[0] + (HILL_WOODS.scrub[1] - HILL_WOODS.scrub[0]) * open) * (1 - 0.5 * far)) continue;
          const high = UNDERGROWTH.heightM[1];
          const low = UNDERGROWTH.heightM[0] + 1.1 * far;
          const height = low + (high * 1.15 - low) * r(24 + k) ** 1.2;
          const crown = height * (UNDERGROWTH.crown[0] + (UNDERGROWTH.crown[1] - UNDERGROWTH.crown[0]) * r(32 + k));
          stand({ kind: 'bush', under: true }, height, crown, (a + r(40 + k)) * pitch, PORTAL_FACE_LATERAL + (row + r(48 + k)) * pitch, r(56 + k));
        }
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
