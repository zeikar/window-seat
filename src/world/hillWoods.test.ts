import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, FENCE_LATERAL, FENCE_RAIL_HEIGHTS, HILL_WOODS, PORTAL_FACE_LATERAL, TUNNEL_HILL_SINK_M, TUNNEL_PORTAL_DEPTH_M } from '../config';
import { generateChunk } from './generate';
import { generateHillWoods, type HillTree } from './hillWoods';
import { nextFeature } from './line';
import { generateTunnelHills, TUNNEL_HILL_REACH, tunnelHillHeight, tunnelHillReach, type TunnelHill } from './tunnel';

interface Hill extends TunnelHill {
  /** The hill's trees, `u` m from its entrance. */
  readonly trees: readonly (HillTree & { u: number })[];
}

/** The first tunnels' hills of a few seeds, each with all its trees. */
const HILLS: Hill[] = [1, 7, 42, 99, 1234].flatMap((seed) => {
  const out: Hill[] = [];
  for (let from = 0, n = 0; n < 3; n++) {
    const t = nextFeature(seed, 'tunnel', from)!;
    from = t.end;
    const start = t.start - TUNNEL_HILL_REACH;
    const length = t.end - t.start + 2 * TUNNEL_HILL_REACH;
    const hill = generateTunnelHills(seed, start, length).find((h) => h.id === generateTunnelHills(seed, t.start, 1)[0]!.id)!;
    out.push({ ...hill, trees: generateHillWoods(seed, start, length).map((tree) => ({ ...tree, u: tree.x - hill.x0 })) });
  }
  return out;
});

const longOf = (h: TunnelHill): number => h.x1 - h.x0;
const over = (h: TunnelHill, u: number): number => Math.max(-u, u - longOf(h), 0);
/** On the sheer bank beside a portal's face, and just over its edge. */
const onBank = (t: HillTree): boolean => !t.under && t.lateral - t.crown < PORTAL_FACE_LATERAL + HILL_WOODS.clearM;

describe('the woods on a tunnel’s hill (#149)', () => {
  it('are the same however the line is cut into chunks, each tree in one of them', () => {
    const t = nextFeature(7, 'tunnel', 0)!;
    const first = Math.floor((t.start - TUNNEL_HILL_REACH) / CHUNK_LENGTH);
    const last = Math.floor((t.end + TUNNEL_HILL_REACH) / CHUNK_LENGTH);
    const place = (tree: HillTree, start: number): string => `${tree.kind} ${(start + tree.x).toFixed(3)} ${tree.lateral.toFixed(3)} ${tree.ground.toFixed(3)} ${tree.height.toFixed(3)}`;
    const whole = generateHillWoods(7, first * CHUNK_LENGTH, (last - first + 1) * CHUNK_LENGTH).map((tree) => place(tree, first * CHUNK_LENGTH));
    const parts: string[] = [];
    for (let i = first; i <= last; i++) {
      const { hillTrees } = generateChunk(7, i).middle;
      for (const tree of hillTrees) expect(tree.x >= 0 && tree.x < CHUNK_LENGTH).toBe(true);
      parts.push(...hillTrees.map((tree) => place(tree, i * CHUNK_LENGTH)));
    }
    expect(whole.length).toBeGreaterThan(100);
    expect(parts.sort()).toEqual(whole.sort());
  });

  it('stand on the hill, none lifted off its slope', () => {
    for (const h of HILLS) {
      for (const t of h.trees) {
        const ground = tunnelHillHeight(longOf(h), h.peak, h.phase, t.u, Math.max(t.lateral, PORTAL_FACE_LATERAL + 0.02));
        expect(ground).toBeGreaterThan(-TUNNEL_HILL_SINK_M);
        expect(t.ground).toBeLessThanOrEqual(ground);
        // Let in no deeper than its own height: it always shows.
        if (!onBank(t)) expect(t.ground + t.height).toBeGreaterThan(ground);
      }
    }
  });

  it('keep clear of the portal’s face, the fence and the track', () => {
    for (const h of HILLS) {
      for (const t of h.trees) {
        if (over(h, t.u) > 0 && t.lateral - t.crown < PORTAL_FACE_LATERAL) expect(over(h, t.u) - t.crown).toBeGreaterThan(t.under ? -Infinity : TUNNEL_PORTAL_DEPTH_M);
        if (over(h, t.u) === 0) expect(t.lateral - (t.under ? 0 : t.crown)).toBeGreaterThan(PORTAL_FACE_LATERAL);
        expect(over(h, t.u) + t.crown * 0.9).toBeLessThan(Math.max(tunnelHillReach(t.lateral), tunnelHillReach(PORTAL_FACE_LATERAL + 0.01)) + 1);
        expect(t.lateral - t.crown).toBeGreaterThan(FENCE_LATERAL);
      }
    }
  });

  it('show the bank between a few trees by the portal, no bough before the fence’s rails', () => {
    for (const h of HILLS) {
      const bank = h.trees.filter(onBank);
      expect(bank.length).toBeGreaterThan(2);
      expect(bank.length).toBeLessThanOrEqual(2 * HILL_WOODS.bank);
      for (const t of bank) if (t.kind === 'bush') expect(t.ground).toBeGreaterThan(FENCE_RAIL_HEIGHTS[0]!);
    }
  });

  it('stand on the ground behind the wing wall, none hung on its face, a mound at each young tree’s foot (#194)', () => {
    for (const h of HILLS) {
      const by = h.trees.filter((t) => over(h, t.u) > 0 && t.lateral < PORTAL_FACE_LATERAL + 6);
      for (const t of by) {
        expect(t.lateral).toBeGreaterThan(PORTAL_FACE_LATERAL);
        // No more than half of it below the ground it stands on.
        expect(tunnelHillHeight(longOf(h), h.peak, h.phase, t.u, t.lateral) - t.ground, `${t.kind} ${t.u}`).toBeLessThanOrEqual(0.55 * t.height);
      }
      for (const t of by.filter((b) => onBank(b) && b.kind === 'broadleaf')) expect(by.some((m) => m.under && m.u === t.u && m.lateral <= t.lateral)).toBe(true);
    }
  });

  it('hide the foot of every trunk by the line in a mound close before it, which follows the slope (#332)', () => {
    for (const h of HILLS) {
      const near = h.trees.filter((t) => !t.under && t.kind !== 'bush' && t.lateral < 40);
      const hidden = near.filter((t) => {
        const ground = tunnelHillHeight(longOf(h), h.peak, h.phase, t.u, t.lateral);
        return h.trees.some((m) => m.under && m.rank === t.rank && m.lateral <= t.lateral && t.lateral - m.lateral < 0.6 && Math.abs(m.u - t.u) < 0.35 && m.ground + m.height > ground + 0.2);
      });
      // All but where the mound would stand off the hill, or be out of view.
      expect(hidden.length / near.length).toBeGreaterThan(0.65);
      for (const t of h.trees) {
        if (!t.under) expect(t.slope).toBeUndefined();
        else expect(Math.abs(t.slope!)).toBeLessThanOrEqual(HILL_WOODS.steepest);
      }
      // Uphill into the hill on either flank.
      const leaning = (flank: -1 | 1): number => h.trees.filter((t) => t.under && (flank < 0 ? t.u < 0 : t.u > longOf(h)) && t.slope! * flank < 0).length / h.trees.filter((t) => t.under && (flank < 0 ? t.u < 0 : t.u > longOf(h))).length;
      for (const flank of [-1, 1] as const) expect(leaning(flank)).toBeGreaterThan(0.9);
    }
  });

  it('are left out evenly by a preset that draws a share of them, a tree with the undergrowth at its foot', () => {
    for (const h of HILLS) {
      const woods = h.trees.filter((t) => !onBank(t));
      for (const share of [0.2, 0.4, 0.6]) {
        const trees = woods.filter((t) => !t.under);
        const kept = trees.filter((t) => t.rank < share);
        expect(kept.length / trees.length).toBeGreaterThan(share - 0.1);
        expect(kept.length / trees.length).toBeLessThan(share + 0.1);
      }
      // A preset with a share of 1 draws them all.
      for (const t of h.trees) expect(t.rank >= 0 && t.rank < 1).toBe(true);
      // The undergrowth by a near tree's foot goes with it (all but where it would stand off the hill, or out of view).
      const near = woods.filter((t) => !t.under && t.lateral < 40);
      const footed = near.filter((t) => woods.some((m) => m.under && m.rank === t.rank && m.lateral < t.lateral && t.lateral - m.lateral < 1.3 && Math.abs(m.u - t.u) < 3));
      expect(footed.length).toBeGreaterThan(near.length * 0.6);
    }
  });

  it('meet the field in scrub, each mound into the next', () => {
    for (const h of HILLS) {
      for (const flank of [-1, 1]) {
        const foot = h.trees.filter((t) => t.under && (flank < 0 ? t.u < 0 : t.u > longOf(h)) && tunnelHillReach(t.lateral) - over(h, t.u) < 0.45 * tunnelHillReach(t.lateral) && t.lateral > 18 && t.lateral < 70);
        foot.sort((a, b) => a.lateral - b.lateral);
        expect(foot.length).toBeGreaterThan(10);
        for (let i = 1; i < foot.length; i++) expect(foot[i]!.lateral - foot[i - 1]!.lateral).toBeLessThan(5);
      }
    }
  });
});
