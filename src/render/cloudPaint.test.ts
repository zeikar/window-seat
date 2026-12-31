import { describe, expect, it } from 'vitest';
import { BAKE_SEED } from '../config';
import { CLOUD_ATLAS_HEIGHT, CLOUD_ATLAS_WIDTH, CLOUD_COLUMNS, CLOUD_LIGHT_RANGE, CLOUD_TEXELS_PER_DEG, CLOUD_TILES, FIRST_SHRED, paintCloudAtlas, snugClouds, trimClouds, type CloudTile } from './cloudPaint';

const atlas = paintCloudAtlas(BAKE_SEED);
const at = (t: CloudTile, x: number, y: number, c: number): number => atlas.data[((t.y + y) * CLOUD_ATLAS_WIDTH + t.x + x) * 4 + c]!;
/** A light ramp's byte as the light it stands for. */
const light = (byte: number): number => CLOUD_LIGHT_RANGE.from + (byte / 255) * (CLOUD_LIGHT_RANGE.to - CLOUD_LIGHT_RANGE.from);
const heaps = CLOUD_TILES.filter((t) => t.kind === 'tower' || t.kind === 'bank');

describe('the clouds’ atlas', () => {
  it('is the same bytes for a seed', () => {
    expect(paintCloudAtlas(BAKE_SEED).data).toEqual(atlas.data);
    expect(paintCloudAtlas(BAKE_SEED + 1).data).not.toEqual(atlas.data);
  });

  it('holds its tiles without overlap', () => {
    for (const [i, a] of CLOUD_TILES.entries()) {
      expect(a.x + a.width).toBeLessThanOrEqual(CLOUD_ATLAS_WIDTH);
      expect(a.y + a.height).toBeLessThanOrEqual(CLOUD_ATLAS_HEIGHT);
      for (const b of CLOUD_TILES.slice(i + 1)) {
        expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `${a.kind} and ${b.kind}`).toBe(true);
      }
    }
  });

  it('leaves hardly any room between them, so that it is no larger than it must be', () => {
    const filled = CLOUD_TILES.reduce((sum, t) => sum + t.width * t.height, 0);
    expect(filled / (CLOUD_ATLAS_WIDTH * CLOUD_ATLAS_HEIGHT)).toBeGreaterThan(0.95);
  });

  it('has towers of clearly different outlines: two apart, an anvil, a long wall and two broad heaps (#274)', () => {
    const outlines = CLOUD_TILES.filter((t) => t.kind === 'tower').map((t) => {
      const foot = Math.round(t.foot * CLOUD_TEXELS_PER_DEG);
      const rise = t.rise * CLOUD_TEXELS_PER_DEG;
      const tops: number[] = [];
      // How much of its width hangs over clear sky.
      let over = 0;
      for (let x = 0; x < t.width; x++) {
        let top = t.height - 1;
        while (top > foot && at(t, x, top, 3) < 128) top--;
        let open = 0;
        for (let y = foot; y < top; y++) if (at(t, x, y, 3) < 128) open++;
        if (open > 0.1 * rise) over += 1 / t.width;
        tops.push((top - foot) / rise);
      }
      // Over its middle: how deep it dips between two tops, and how level it is.
      const middle = tops.slice(Math.round(t.width * 0.2), Math.round(t.width * 0.8));
      const dip = Math.max(...middle.map((top, i) => Math.min(Math.max(...middle.slice(0, i + 1)), Math.max(...middle.slice(i))) - top));
      return { dip, over, level: Math.min(...middle), long: t.width / t.height };
    });
    const having = (is: (o: (typeof outlines)[number]) => boolean): number[] => outlines.flatMap((o, i) => (is(o) ? [i] : []));
    const apart = having((o) => o.dip > 0.4);
    const anvil = having((o) => o.over > 0.1);
    const wall = having((o) => o.level > 0.65 && o.long > 3.3);
    const told = JSON.stringify(outlines);
    for (const one of [apart, anvil, wall]) expect(one, told).toHaveLength(1);
    expect(new Set([...apart, ...anvil, ...wall]).size, told).toBe(3);
    expect(outlines, told).toHaveLength(5);
  });

  it('keeps every cloud clear of its tile’s sides and top, so none is cut off', () => {
    for (const [i, t] of CLOUD_TILES.entries()) {
      for (let y = 0; y < t.height; y++) for (const x of [0, t.width - 1]) expect(at(t, x, y, 3), `tile ${i}, ${x},${y}`).toBeLessThan(128);
      for (let x = 0; x < t.width; x++) expect(at(t, x, t.height - 1, 3), `tile ${i}, top at ${x}`).toBeLessThan(128);
    }
  });

  it('leaves no hole in a heap: no sky shows below its top but at its outline', () => {
    for (const [i, t] of heaps.entries()) {
      const foot = Math.round(t.height * 0.25);
      for (let x = 0; x < t.width; x++) {
        let top = t.height - 1;
        while (top > foot && at(t, x, top, 3) < 128) top--;
        // Overhanging billows may leave a little sky under them near the outline.
        let open = 0;
        for (let y = foot; y < top; y++) if (at(t, x, y, 3) < 128) open++;
        expect(open, `heap ${i}, column ${x}`).toBeLessThan(0.25 * t.height);
      }
    }
  });

  it('paints one shape under two lights: both from the right, the low one leaving more of it in the shade', () => {
    for (const [i, t] of heaps.entries()) {
      const sums = [0, 1].map((c) => {
        let left = 0;
        let right = 0;
        let lit = 0;
        let n = 0;
        for (let y = 0; y < t.height; y++) {
          for (let x = 0; x < t.width; x++) {
            if (at(t, x, y, 3) < 200) continue;
            const l = light(at(t, x, y, c));
            if (x < t.width / 2) left += l;
            else right += l;
            if (l > 0.25) lit++;
            n++;
          }
        }
        return { left, right, lit: lit / n };
      });
      for (const s of sums) expect(s.right, `heap ${i}`).toBeGreaterThan(s.left);
      // Neither all light nor all shade.
      for (const s of sums) expect(s.lit, `heap ${i}`).toBeGreaterThan(0.25);
      for (const s of sums) expect(s.lit, `heap ${i}`).toBeLessThan(0.95);
    }
  });

  it('is as one cloud half way between the lights: the lit part grows from the one’s to the other’s', () => {
    // Every point's light half way lies between its two; so what both light is lit, and what
    // neither lights is not, and the edge between runs between theirs.
    for (const [i, t] of heaps.entries()) {
      const lit = (mix: number): Set<number> => {
        const out = new Set<number>();
        for (let y = 0; y < t.height; y++) {
          for (let x = 0; x < t.width; x++) {
            if (at(t, x, y, 3) >= 200 && light(at(t, x, y, 1) + (at(t, x, y, 0) - at(t, x, y, 1)) * mix) > 0.25) out.add(y * t.width + x);
          }
        }
        return out;
      };
      const low = lit(0);
      const half = lit(0.5);
      const high = lit(1);
      const shared = [...low].filter((k) => high.has(k));
      expect(shared.every((k) => half.has(k)), `heap ${i}`).toBe(true);
      expect([...half].every((k) => low.has(k) || high.has(k)), `heap ${i}`).toBe(true);
      // The two are the same cloud's: most of what the low sun lights, the high one does.
      expect(shared.length / low.size, `heap ${i}`).toBeGreaterThan(0.7);
    }
  });

  it.each([
    ['trimmed to them: nothing of a cloud cut off, and a third of a heap’s clear sky or more left out', (wide: Float32Array) => wide, 0.67],
    ['drawn in further on Low: nothing cut off there either, and over half of it left out (#327)', (wide: Float32Array) => snugClouds(atlas, wide), 0.45],
  ] as const)('are drawn as strips %s', (_, strips, most) => {
    const trims = strips(trimClouds(atlas));
    const edges = CLOUD_COLUMNS + 1;
    for (const [i, t] of CLOUD_TILES.entries()) {
      let clear = 0;
      let drawn = 0;
      let cut = 0;
      for (let x = 0; x < t.width; x++) {
        // Between two edges a strip's rim runs straight.
        const u = ((x + 0.5) / t.width) * CLOUD_COLUMNS;
        const e = Math.floor(u);
        const at = (side: number): number => trims[(i * edges + e) * 2 + side]! * (1 - (u - e)) + trims[(i * edges + e + 1) * 2 + side]! * (u - e);
        for (let y = 0; y < t.height; y++) {
          const covered = atlas.data[((t.y + y) * atlas.width + t.x + x) * 4 + 3]! >= 2;
          const inside = (y + 0.5) / t.height > at(0) && (y + 0.5) / t.height < at(1);
          if (covered && !inside) cut++;
          if (!covered) clear++;
          if (!covered && inside) drawn++;
        }
      }
      expect(cut, `tile ${i}`).toBe(0);
      if (i < FIRST_SHRED) expect(drawn / clear, `tile ${i}`).toBeLessThan(most);
    }
  });
});
