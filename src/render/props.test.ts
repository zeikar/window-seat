import { describe, expect, it } from 'vitest';
import { FARM_SHED, MARKER_STONE } from '../config';
import { PROP_KINDS, propExtent } from '../world/props';
import { KAWARA_BANDS } from './bake';
import { propGeometry } from './props';

describe('prop shapes', () => {
  it('stand on the ground, as high as they are said to be, inside the footprint the generator keeps clear', () => {
    for (const kind of PROP_KINDS) {
      const g = propGeometry(kind);
      g.computeBoundingBox();
      const { min, max } = g.boundingBox!;
      const { halfX, halfLateral } = propExtent(kind, 0);
      expect(min.y, kind).toBeCloseTo(0, 6);
      expect(max.y, kind).toBeCloseTo((kind === 'shed' ? FARM_SHED : MARKER_STONE).height, 5);
      for (const x of [-min.x, max.x]) expect(x, kind).toBeLessThanOrEqual(halfX + 1e-6);
      for (const z of [-min.z, max.z]) expect(z, kind).toBeLessThanOrEqual(halfLateral + 1e-6);
      g.dispose();
    }
  });

  it('are a few dozen triangles each, facing the way their normals do, on the atlas', () => {
    for (const kind of PROP_KINDS) {
      const g = propGeometry(kind);
      const [pos, nor, uv, index] = [g.getAttribute('position'), g.getAttribute('normal'), g.getAttribute('uv'), g.index!];
      expect(index.count / 3).toBeLessThanOrEqual(40);
      for (let t = 0; t < index.count; t += 3) {
        const [a, b, c] = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
        const e = (i: number): [number, number, number] => [pos.getX(i) - pos.getX(a), pos.getY(i) - pos.getY(a), pos.getZ(i) - pos.getZ(a)];
        const [p, q] = [e(b), e(c)];
        const n = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]] as const;
        expect(Math.hypot(...n), `${kind} triangle ${t / 3}`).toBeGreaterThan(1e-6);
        expect(n[0] * nor.getX(a) + n[1] * nor.getY(a) + n[2] * nor.getZ(a), `${kind} triangle ${t / 3}`).toBeGreaterThan(0);
      }
      for (let i = 0; i < uv.count; i++) expect(uv.getY(i) >= 0 && uv.getY(i) <= 1, kind).toBe(true);
      g.dispose();
    }
    // The bands they are mapped from: boards, stone, door and roof.
    expect(Object.keys(KAWARA_BANDS)).toEqual(expect.arrayContaining(['bark', 'blocks', 'soffit', 'footing', 'ridge']));
  });
});
