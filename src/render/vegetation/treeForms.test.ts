import { describe, expect, it } from 'vitest';
import { LEAF_CARDS, MAX_TREE_PARTS, TREE_FORMS, TREE_SHAPES } from '../../config';
import type { Tree, TreeKind } from '../../world/forests';
import { TREE_KINDS } from '../../world/forests';
import { generateChunk } from '../../world/generate';
import { LEAF_CLUSTER_REACH } from './leafBake';
import { cardSize, leafCard } from './foliage';
import { PART_KIND, partNormal, treeParts, treeRow, treeSway, type TreePart } from './treeForms';

const parts = (t: Tree, seed = 7, start = 0): TreePart[] => {
  const list: TreePart[] = [];
  treeParts(t, seed, start, (p) => list.push({ ...p }));
  return list;
};

/** Trees of every kind at every distance and size, each at its own place. */
const TREES: Tree[] = TREE_KINDS.flatMap((kind) => {
  const s = TREE_SHAPES[kind];
  return [14, 30, 55, 80, 100, 140].flatMap((lateral, i) =>
    Array.from({ length: 24 }, (_, k): Tree => {
      const height = s.minHeight + ((s.maxHeight - s.minHeight) * k) / 23;
      return { kind, x: 7.3 * k + i, lateral, height, crown: height * s.crown, rotation: 0, ...(kind === 'bush' && k % 2 ? { fruit: true as const } : {}) };
    }),
  );
});

/** How far a part's leaves reach from its middle, along x and up (m), over every card of either density. */
function reach(p: TreePart): { x: number; up: number } {
  let x = 0;
  let up = 0;
  const c = Math.cos(p.roll);
  const s = Math.sin(p.roll);
  for (const quads of [LEAF_CARDS.quads, LEAF_CARDS.dense]) {
    for (let i = 0; i < quads; i++) {
      const card = leafCard(p, i, quads);
      const hx = card.halfX * LEAF_CLUSTER_REACH;
      const hy = card.halfY * LEAF_CLUSTER_REACH;
      x = Math.max(x, Math.abs(c * card.x - s * card.y) + Math.hypot(c * hx, s * hy));
      up = Math.max(up, s * card.x + c * card.y + Math.hypot(s * hx, c * hy));
    }
  }
  return { x, up };
}

describe('a tree’s form', () => {
  it('stays inside the description’s crown radius and height, bent by the strongest gust', () => {
    for (const t of TREES) {
      const sway = treeSway(t.height);
      for (const p of parts(t)) {
        const what = `${t.kind} ${t.height.toFixed(1)} m at ${t.lateral}`;
        if (p.kind === PART_KIND.bark) {
          expect(p.y + p.ry, what).toBeLessThan(t.height);
          expect(Math.abs(p.x - t.x) + p.ry * Math.abs(Math.sin(p.roll)) + p.rx + sway, what).toBeLessThanOrEqual(t.crown + 0.05);
          continue;
        }
        const r = reach(p);
        expect(Math.abs(p.x - t.x) + r.x + sway, what).toBeLessThanOrEqual(t.crown + 1e-6);
        expect(Math.abs(p.z + t.lateral) + sway, what).toBeLessThanOrEqual(t.crown + 1e-6);
        expect(p.y + r.up, what).toBeLessThanOrEqual(t.height + 1e-6);
      }
    }
  });

  it('fills its height: the crown reaches near its top, and a trunk stands on the ground', () => {
    for (const t of TREES) {
      const list = parts(t);
      const top = Math.max(...list.filter((p) => p.kind !== PART_KIND.bark).map((p) => p.y + p.ry));
      expect(top / t.height, `${t.kind} ${t.lateral}`).toBeGreaterThan(0.78);
      if (t.kind === 'broadleaf' || t.fruit || (t.kind === 'cedar' && treeRow(t.lateral) < 2)) {
        expect(list.some((p) => p.kind === PART_KIND.bark && p.y === 0), t.kind).toBe(true);
      }
    }
  });

  it('is the same for the same tree, and another’s for another', () => {
    for (const t of TREES.slice(0, 200)) expect(parts(t)).toEqual(parts(t));
    // Neighbours of one size: their masses, sizes and greens differ.
    const kinds: TreeKind[] = ['cedar', 'broadleaf', 'bush'];
    for (const kind of kinds) {
      const at = (x: number): TreePart[] => parts({ kind, x, lateral: 30, height: 8, crown: 3, rotation: 0 }).filter((p) => p.kind !== PART_KIND.bark);
      const looks = Array.from({ length: 20 }, (_, i) => at(3 + i * 4));
      expect(new Set(looks.map((l) => l.map((p) => (p.x % 4).toFixed(3)).join())).size, kind).toBe(20);
      const tones = looks.map((l) => l.reduce((a, p) => a + p.tone, 0) / l.length);
      expect(Math.max(...tones) - Math.min(...tones), kind).toBeGreaterThan(0.35);
    }
  });

  it('stands where it does wherever its chunk starts', () => {
    const t: Tree = { kind: 'broadleaf', x: 120, lateral: 30, height: 8, crown: 3, rotation: 0 };
    const moved = parts({ ...t, x: 20 }, 7, 100);
    parts(t).forEach((p, i) => expect(moved[i]!.x).toBeCloseTo(p.x - 100, 9));
  });

  it('is drawn in fewer parts the farther it stands, by its place alone', () => {
    expect([treeRow(TREE_FORMS.rowsM[0] - 1), treeRow(TREE_FORMS.rowsM[0]), treeRow(TREE_FORMS.rowsM[1])]).toEqual([0, 1, 2]);
    for (const kind of TREE_KINDS) {
      const count = (lateral: number): number => {
        let n = 0;
        for (let x = 0; x < 40; x++) n += parts({ kind, x, lateral, height: 9, crown: 3, rotation: 0 }).length;
        return n / 40;
      };
      const rows = [count(30), count(60), count(110)];
      expect(rows[0]! > rows[1]! && rows[1]! > rows[2]!, `${kind} ${rows.join(' ')}`).toBe(true);
    }
  });

  it('shades as one round mass: its normal runs evenly across every mass, out of the crown', () => {
    const n = { x: 0, y: 0, z: 0 };
    for (const t of TREES) {
      for (const p of parts(t)) {
        if (p.kind === PART_KIND.bark) continue;
        const [a, b, c] = [-1, 0, 1].map((u) => ({ ...partNormal(p, u, 0.3, n) }));
        expect(b!.x).toBeCloseTo((a!.x + c!.x) / 2, 9);
        // Towards the line, so towards the window, everywhere.
        expect(p.oz).toBeGreaterThan(0.3);
        // A mass out to one side faces that way.
        if (t.kind === 'broadleaf' && Math.abs(p.x - t.x) > 0.5 * t.crown) expect(Math.sign(p.ox)).toBe(Math.sign(p.x - t.x));
      }
    }
  });

  it('fits every chunk’s trees in a slot’s pool, with room to spare', () => {
    let most = 0;
    let where = '';
    // The fullest chunk of a wider look (60 seeds × 300 chunks), and a sample round it.
    for (const [seed, from, to] of [[182140, 160, 165], [7, 0, 100], [42, 0, 60]] as const) {
      for (let i = from; i < to; i++) {
        const chunk = generateChunk(seed, i);
        let n = 0;
        for (const t of chunk.middle.trees) treeParts(t, seed, chunk.start, () => n++);
        if (n > most) [most, where] = [n, `${seed}/${i} (${chunk.middle.trees.length} trees)`];
      }
    }
    expect(most, `${most} at ${where}`).toBeLessThanOrEqual(MAX_TREE_PARTS * 0.8);
    // The pool is no larger than it needs to be.
    expect(most, `${most} at ${where}`).toBeGreaterThan(MAX_TREE_PARTS * 0.5);
  });

  it('lays a denser preset’s cards smaller', () => {
    expect(cardSize(LEAF_CARDS.dense)).toBeLessThan(cardSize(LEAF_CARDS.quads));
  });
});
