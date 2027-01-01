import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH } from '../config';
import { segmentStretches } from '../world/biomes';
import { COAST_PART_KINDS, coastFeaturesIn } from '../world/coastFeatures';
import { generateChunk } from '../world/generate';
import { SHRINE_PART_KINDS } from '../world/shrine';
import { kawaraBandV } from './bake';
import { createEdgeGeometry, MAX_EDGE_TRIANGLES, MAX_EDGE_VERTICES, placedShapes, writeHamletEdges } from './hamletEdges';
import { SNOW_MARK } from './snow';

const shapes = placedShapes();

/** The chunks of a village stretch. */
function* hamletChunks(seed: number, k: number): Generator<ReturnType<typeof generateChunk>> {
  const { start, end } = segmentStretches(seed, k).at(-1)!;
  for (let i = Math.floor(start / CHUNK_LENGTH); i <= Math.floor(end / CHUNK_LENGTH); i++) yield generateChunk(seed, i);
}

describe('hamlet edge mesh', () => {
  it('keeps every hamlet chunk within 80% of its pools', () => {
    const { writer } = createEdgeGeometry();
    let vertices = 0;
    let triangles = 0;
    for (let s = 0; s < 40; s++) {
      for (const chunk of hamletChunks(s * 7919 + 3, s % 4)) {
        writeHamletEdges(writer, chunk, shapes);
        vertices = Math.max(vertices, writer.vertices);
        triangles = Math.max(triangles, writer.triangles);
      }
    }
    expect(vertices).toBeGreaterThan(0);
    expect(vertices).toBeLessThanOrEqual(MAX_EDGE_VERTICES * 0.8);
    expect(triangles).toBeLessThanOrEqual(MAX_EDGE_TRIANGLES * 0.8);
  });

  // A normal's length is one, or says that the face is an edge that carries snow (snow.ts, SNOW_MARK).
  const unit = (length: number): number => (Math.abs(length - SNOW_MARK.edge) < 1e-3 ? length / SNOW_MARK.edge : length);

  it('writes finite positions, unit normals and triangles that face the way their normals do', () => {
    const { writer: w } = createEdgeGeometry();
    for (const chunk of hamletChunks(7, 0)) {
      writeHamletEdges(w, chunk, shapes);
      for (let i = 0; i < w.vertices * 3; i++) if (!Number.isFinite(w.position[i])) expect.fail(`position ${i}`);
      for (let i = 0; i < w.vertices; i++) expect(unit(Math.hypot(w.normal[i * 3]!, w.normal[i * 3 + 1]!, w.normal[i * 3 + 2]!))).toBeCloseTo(1, 3);
      for (let t = 0; t < w.triangles; t++) {
        const [a, b, c] = [w.index[t * 3]!, w.index[t * 3 + 1]!, w.index[t * 3 + 2]!];
        const e = (i: number, k: number): number => w.position[i * 3 + k]! - w.position[a * 3 + k]!;
        const n = [e(b, 1) * e(c, 2) - e(b, 2) * e(c, 1), e(b, 2) * e(c, 0) - e(b, 0) * e(c, 2), e(b, 0) * e(c, 1) - e(b, 1) * e(c, 0)] as const;
        const facing = n[0] * w.normal[a * 3]! + n[1] * w.normal[a * 3 + 1]! + n[2] * w.normal[a * 3 + 2]!;
        if (facing < -1e-6) expect.fail(`triangle ${t} of chunk ${chunk.index} is wound inwards`);
      }
    }
  });

  it('has room for every coast’s feature, its parts sound, and none cut off (#198)', () => {
    const { writer: w } = createEdgeGeometry();
    const kinds = new Set<string>();
    for (let s = 0; s < 8; s++) {
      const seed = s * 7919 + 3;
      for (const f of coastFeaturesIn(seed, 0, 60_000)) {
        for (let i = Math.floor((f.at - f.half) / CHUNK_LENGTH); i * CHUNK_LENGTH < f.at + f.half; i++) {
          const chunk = generateChunk(seed, i);
          if (chunk.middle.coastParts.length === 0) continue;
          chunk.middle.coastParts.forEach((p) => kinds.add(p.kind));
          writeHamletEdges(w, chunk, shapes);
          expect(w.vertices).toBeLessThanOrEqual(MAX_EDGE_VERTICES * 0.8);
          expect(w.triangles).toBeLessThanOrEqual(MAX_EDGE_TRIANGLES * 0.8);
          for (let v = 0; v < w.vertices; v++) {
            const length = unit(Math.hypot(w.normal[v * 3]!, w.normal[v * 3 + 1]!, w.normal[v * 3 + 2]!));
            if (!Number.isFinite(w.position[v * 3]) || Math.abs(length - 1) > 1e-3) expect.fail(`vertex ${v} of chunk ${i}`);
          }
        }
      }
    }
    expect([...kinds].sort()).toEqual([...COAST_PART_KINDS].sort());
  });

  it('is the same however often a slot is refilled', () => {
    const { writer } = createEdgeGeometry();
    const [a, b] = [...hamletChunks(7, 0)].slice(1, 3) as [ReturnType<typeof generateChunk>, ReturnType<typeof generateChunk>];
    writeHamletEdges(writer, a, shapes);
    const [vertices, triangles, before] = [writer.vertices, writer.triangles, writer.position.slice(0, writer.vertices * 3)];
    expect(triangles).toBeGreaterThan(500);
    writeHamletEdges(writer, b, shapes);
    writeHamletEdges(writer, a, shapes);
    expect([writer.vertices, writer.triangles]).toEqual([vertices, triangles]);
    expect(writer.position.slice(0, vertices * 3)).toEqual(before);
  });

  it('draws nothing where there is no hamlet, farmstead, prop or beach with things on it, and a farmstead’s own wall or hedge', () => {
    const { writer } = createEdgeGeometry();
    let empty = 0;
    let farms = 0;
    for (let k = 0; k < 40; k++) {
      const chunk = generateChunk(7, k);
      const { parcels, props, hamletEdges, coastParts } = chunk.middle;
      if (props.length > 0 || coastParts.length > 0 || parcels.some((p) => p.lot || p.shrine)) continue;
      writeHamletEdges(writer, chunk, shapes);
      if (parcels.some((p) => p.farm?.use === 'stead') && hamletEdges.length > 0) {
        expect(writer.triangles).toBeGreaterThan(0);
        farms++;
      } else if (!parcels.some((p) => p.farm?.use === 'stead')) {
        expect([writer.vertices, writer.triangles]).toEqual([0, 0]);
        empty++;
      }
    }
    expect(empty).toBeGreaterThan(5);
    expect(farms).toBeGreaterThan(0);
  });

  it('meets itself at a chunk border: a run cut there has one section in both chunks', () => {
    const { writer } = createEdgeGeometry();
    const section = (chunk: ReturnType<typeof generateChunk>, x: number): string[] => {
      writeHamletEdges(writer, chunk, shapes);
      const out: string[] = [];
      for (let i = 0; i < writer.vertices; i++)
        if (Math.abs(writer.position[i * 3]! - x) < 1e-4) out.push(`${writer.position[i * 3 + 1]!.toFixed(2)} ${writer.position[i * 3 + 2]!.toFixed(2)}`);
      return [...new Set(out)].sort();
    };
    let cut = 0;
    for (const seed of [3, 7, 11, 19]) {
      const chunks = [...hamletChunks(seed, 0)];
      for (let i = 1; i + 2 < chunks.length; i++) {
        const [a, b] = [section(chunks[i]!, CHUNK_LENGTH), section(chunks[i + 1]!, 0)];
        expect(b).toEqual(a);
        cut += a.length;
      }
    }
    expect(cut).toBeGreaterThan(20);
  });

  it('draws the shrine’s parts from the atlas’s wood, tile, paper and vermilion bands', () => {
    const [v0, v1] = kawaraBandV('vermilion');
    for (const kind of SHRINE_PART_KINDS) {
      const uv = shapes[kind].getAttribute('uv');
      const red = Array.from({ length: uv.count }, (_, i) => uv.getY(i)).filter((v) => v >= v0 && v <= v1).length;
      if (kind === 'gate') expect(red).toBeGreaterThan(50);
      else expect(red).toBe(0);
    }
  });
});
