import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, SEA_FRONT } from '../config';
import { seaWallPieces } from '../world/coast';
import { coastFeaturesIn, hasFront } from '../world/coastFeatures';
import { generateChunk } from '../world/generate';
import { createEdgeGeometry } from './hamletEdges';
import { writeSeaWallDress } from './seaWallDress';

// What a sea front's wall shows over its bare concrete (#301).

const { writer: w } = createEdgeGeometry();
const dress = (seed: number, i: number): ReturnType<typeof generateChunk> => {
  const chunk = generateChunk(seed, i);
  w.vertices = w.triangles = 0;
  writeSeaWallDress(w, chunk);
  return chunk;
};

describe('a sea wall’s dressing (#301)', () => {
  const fronts = [2, 7, 11].flatMap((seed) => coastFeaturesIn(seed, 0, 60_000).filter((f) => hasFront(seed, f)).map((f) => ({ seed, f })));

  it('lies on the wall from end to end, round its turns and down with it, wherever there is any', () => {
    expect(fronts.length).toBeGreaterThan(6);
    let round = 0;
    for (const { seed, f } of fronts) {
      for (let i = Math.floor((f.core[0] - 60) / CHUNK_LENGTH); i * CHUNK_LENGTH < f.core[1] + 60; i++) {
        const chunk = dress(seed, i);
        const high = seaWallPieces(chunk).filter((p) => p.high);
        // A coping over every length of it: no fewer than its four faces.
        expect(w.vertices).toBeGreaterThanOrEqual(16 * high.length);
        expect(w.vertices).toBeLessThan(4500);
        for (let v = 0; v < w.vertices; v++) {
          const [x, y, z] = [w.position[v * 3]!, w.position[v * 3 + 1]!, w.position[v * 3 + 2]!];
          expect(Math.hypot(w.normal[v * 3]!, w.normal[v * 3 + 1]!, w.normal[v * 3 + 2]!)).toBeCloseTo(1, 4);
          expect(y).toBeLessThanOrEqual(SEA_FRONT.heightM + 0.06);
          // Within its own thickness of the line of a piece there.
          const near = Math.min(...high.map((p) => {
            const [dx, dl] = [p.x1 - p.x0, p.end.lateral0 - p.start.lateral0];
            const t = Math.min(Math.max(((x - p.x0) * dx + (-z - p.start.lateral0) * dl) / (dx * dx + dl * dl), 0), 1);
            return Math.hypot(x - p.x0 - t * dx, -z - p.start.lateral0 - t * dl);
          }));
          expect(near).toBeLessThan(0.75);
          if (-z > 60) round++;
        }
      }
    }
    expect(round).toBeGreaterThan(500);
  });

  it('meets itself at a chunk’s border, and is not there without a sea front', () => {
    const at = (x: number): string[] => {
      const out = new Set<string>();
      for (let v = 0; v < w.vertices; v++) {
        // The coping's corners and the damp line's there: a joint is one chunk's alone.
        if (Math.abs(w.position[v * 3]! - x) < 1e-3) out.add([1, 2].map((k) => w.position[v * 3 + k]!.toFixed(3)).join());
      }
      return [...out].sort();
    };
    const { seed, f } = fronts.find((o) => o.f.kind === 'bay')!;
    const i = Math.ceil((f.core[0] + 20) / CHUNK_LENGTH);
    dress(seed, i - 1);
    const before = at(CHUNK_LENGTH);
    dress(seed, i);
    const after = new Set(at(0));
    expect(before.length).toBeGreaterThan(6);
    for (const p of before) expect(after.has(p), p).toBe(true);
    dress(7, 3);
    expect(w.vertices).toBe(0);
  });
});
