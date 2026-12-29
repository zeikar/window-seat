import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, InstancedMesh, Points, Sphere } from 'three';
import { hash01 } from '../sim/random';
import { bayIn, HEADLAND_BRINK, HEADLAND_COLUMNS, HEADLAND_ROWS, type Headland, headlandFoot, headlandOf, headlandRocks } from '../world/bay';
import type { FarChunk, FeatureLayer, LayerKind } from './ChunkBuilder';
import { coastPartGeometry, type Paint, paintUv } from './coastShapes';
import { boundWritten, EdgeWriter, writePart } from './hamletEdges';
import { createSurfaceMaterial } from './surface';

/*
 * A bay's headland (world/bay.ts, #301): its body, the cliffs along its foot and the rocks before them, one mesh in the far
 * band where a bay is. It is in the houses' material and program, on the kawara atlas's flat colours, as the coasts' other
 * shapes are (render/coastShapes.ts), but stands farther out and longer than a slot of the middle band could show without its coming and
 * going at the window's edge: so it is a draw of its own, there and nowhere else. Its woods are cards among the far
 * ridges' (render/vegetation/ridgeCrowns.ts), and the white water at its foot is the sea's own (render/coastLayer.ts).
 */

/** The most rocks one has (a test counts them), and the pools that hold it. */
export const MAX_HEADLAND_ROCKS = 72;
const shapes = (): Record<'crag' | 'rock', BufferGeometry> => ({ crag: coastPartGeometry('crag'), rock: coastPartGeometry('rock') });
const FACES = (HEADLAND_COLUMNS - 1) * (HEADLAND_ROWS - 1) * 2;
/** Vertices and triangles: its own faces, three vertices each, and the rocks'. */
export const MAX_HEADLAND_VERTICES = FACES * 3 + 19_500;
export const MAX_HEADLAND_TRIANGLES = FACES + 6_600;

const SALT_FACE = 0x30171;
/** How long a splash along its foot is, about (m). */
const SPRAY_M = 3.4;

/**
 * The paint of a length of the cliff between two columns and two rows, both its triangles alike: a dark wet foot, clefts in shade from foot to brink, and
 * between them stone of a few near tones that lie in beds, paler towards the top. What green hangs over the brink is cards (world/bay.ts, headlandCrowns).
 */
function stoneOf(seed: number, head: Headland, column: number, row: number): Paint {
  if (row === 0) return 'gutterBrown';
  const r = (k: number, n: number): number => hash01(seed, head.key + n, SALT_FACE + k);
  if (head.cleft[column] || (head.cleft[column + 1] && row < 3)) return 'footing';
  // A bed runs on through the buttresses, with a slab of another tone now and then.
  const bed = row / (HEADLAND_BRINK - 1) + 0.22 * (r(1, column * 8 + row) - 0.5) + 0.5 * (r(5, Math.floor(column / 3)) - 0.5);
  return bed < 0.42 ? 'stone' : bed < 0.62 ? 'gutterGrey' : 'mortar';
}

type Place = readonly [number, number, number];
/** The way four corners in order round it face on the whole, up or out from the crest behind them. */
function slab(p: Place, q: Place, s: Place, t: Place, crest: Place): number[] {
  const [e, f] = [[s[0] - p[0], s[1] - p[1], s[2] - p[2]], [t[0] - q[0], t[1] - q[1], t[2] - q[2]]] as const;
  const n = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!] as const;
  const long = Math.hypot(...n) || 1;
  const out = n[1] + (n[0] * (p[0] - crest[0]) + n[2] * (p[2] - crest[2])) * 0.02;
  return n.map((v) => (out < 0 ? -v : v) / long);
}

/** Write a headland, its places from `origin` (world m), from the writer's start. */
export function writeHeadland(w: EdgeWriter, seed: number, head: Headland, origin: number, rocks: Record<'crag' | 'rock', BufferGeometry>): void {
  w.vertices = 0;
  w.triangles = 0;
  const at = (c: number, k: number): [number, number, number] => {
    const p = head.columns[c]![k]!;
    return [p.x - origin, p.y, -p.lateral];
  };
  for (let c = 0; c + 1 < head.columns.length; c++) {
    for (let k = 0; k + 1 < HEADLAND_ROWS; k++) {
      const [p, q, s, t] = [at(c, k), at(c + 1, k), at(c + 1, k + 1), at(c, k + 1)];
      (((c + k) % 2 ? [[p, q, s], [p, s, t]] : [[p, q, t], [q, s, t]]) as [number, number, number][][]).forEach((corners) => {
        const [a, b, d] = corners as [[number, number, number], [number, number, number], [number, number, number]];
        const [e, f] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [d[0] - a[0], d[1] - a[1], d[2] - a[2]]] as const;
        let n = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!];
        const long = Math.hypot(...n);
        if (long < 1e-3 || !w.fits(3, 1)) return;
        // Up the slope, or out from the cliff's foot, away from the crest behind it.
        const crest = at(c, HEADLAND_ROWS - 1);
        const out = n[1]! * 1 + (n[0]! * (a[0] - crest[0]) + n[2]! * (a[2] - crest[2])) * 0.02;
        const turned = out < 0;
        n = n.map((v) => (turned ? -v : v) / long);
        // Of stone the two halves are one slab, in one light.
        if (k < HEADLAND_BRINK) n = slab(p, q, s, t, crest);
        const paint = k < HEADLAND_BRINK ? stoneOf(seed, head, c, k) : 'leafDark';
        const [u, v] = paintUv(paint);
        const first = w.vertices;
        for (const point of turned ? [a, d, b] : [a, b, d]) w.vertex(...point, n[0]!, n[1]!, n[2]!, u, v);
        w.add(first, first + 1, first + 2);
      });
    }
  }
  // White water broken on its foot: from this far off, and so nearly level with it, all that is seen of it is how high it stands.
  const foot = headlandFoot(head);
  const [u, v] = paintUv('washWhite');
  const r = (n: number): number => hash01(seed, head.key + n, SALT_FACE + 2);
  for (let i = 0; i + 1 < foot.length; i++) {
    const [p, q] = [foot[i]!, foot[i + 1]!];
    const long = Math.hypot(q.x - p.x, q.lateral - p.lateral);
    for (let k = 0; k < Math.ceil(long / SPRAY_M); k++) {
      const n = i * 16 + k;
      if (r(n) < 0.2 || !w.fits(4, 2)) continue;
      const place = (t: number, out: number): [number, number] => [p.x + (q.x - p.x) * t + p.outX * out - origin, -(p.lateral + (q.lateral - p.lateral) * t) - p.outLateral * out];
      const [t0, t1] = [(k * SPRAY_M) / long, Math.min(((k + 1.5) * SPRAY_M) / long, 1)];
      const out = 1.6 + 1.4 * r(n + 5000);
      const [[ax, az], [bx, bz]] = [place(t0, out), place(t1, out)];
      const high = 0.3 + 0.75 * r(n + 10_000) ** 2;
      const lean = 0.25 + 0.5 * r(n + 15_000);
      const first = w.vertices;
      for (const [s, y] of [[0, -0.1], [1, -0.1], [lean + 0.2, high], [lean - 0.2, high * 0.8]] as const) w.vertex(ax + (bx - ax) * s, y, az + (bz - az) * s, p.outX, 0.3, -p.outLateral, u, v);
      w.triangle(first, first + 1, first + 2);
      w.triangle(first, first + 2, first + 3);
    }
  }
  for (const rock of headlandRocks(seed, head)) writePart(w, rocks[rock.kind], { x: rock.x - origin, lateral: rock.lateral, rotation: rock.rotation }, rock.y, rock.scale);
}

export function createHeadlandGeometry(): { geometry: BufferGeometry; writer: EdgeWriter } {
  const geometry = new BufferGeometry();
  const attribute = (name: string, size: number): Float32Array => {
    const a = new BufferAttribute(new Float32Array(MAX_HEADLAND_VERTICES * size), size);
    a.setUsage(DynamicDrawUsage);
    geometry.setAttribute(name, a);
    return a.array as Float32Array;
  };
  const index = new BufferAttribute(new Uint16Array(MAX_HEADLAND_TRIANGLES * 3), 1);
  index.setUsage(DynamicDrawUsage);
  geometry.setIndex(index);
  return { geometry, writer: new EdgeWriter(attribute('position', 3), attribute('normal', 3), attribute('uv', 2), index.array as Uint16Array) };
}

/** The far band's headlands: register in FAR_LAYERS (render/layers.ts). */
export const headlandLayer: LayerKind<FarChunk> = {
  name: 'headlands',
  setup({ look, textures }) {
    const rocks = shapes();
    const material = createSurfaceMaterial(look, 'foliage', { map: textures.kawara, ink: 'solid' });
    return {
      create(): FeatureLayer<FarChunk> {
        const object = new Group();
        object.name = 'headland';
        const { geometry, writer } = createHeadlandGeometry();
        // One instance, so it draws with the houses' programs; and a keeper that is never drawn, so its buffers are there from the first frame (render/hamletEdges.ts).
        const mesh = new InstancedMesh(geometry, material, 1);
        mesh.name = 'headland-body';
        mesh.visible = false;
        const keeper = new Points(geometry, []);
        keeper.frustumCulled = false;
        object.add(mesh, keeper);
        geometry.boundingSphere = new Sphere();
        return {
          object,
          build(far) {
            const bay = bayIn(far.seed, far.start, far.start + far.length);
            mesh.visible = bay !== null;
            if (!bay) {
              geometry.setDrawRange(0, 0);
              return;
            }
            writeHeadland(writer, far.seed, headlandOf(far.seed, bay), far.start, rocks);
            geometry.setDrawRange(0, writer.triangles * 3);
            for (const a of [geometry.getAttribute('position'), geometry.getAttribute('normal'), geometry.getAttribute('uv'), geometry.index] as BufferAttribute[]) {
              a.clearUpdateRanges();
              a.addUpdateRange(0, a === geometry.index ? writer.triangles * 3 : writer.vertices * a.itemSize);
              a.needsUpdate = true;
            }
            boundWritten(geometry, writer);
            mesh.computeBoundingSphere();
          },
          dispose() {
            geometry.dispose();
            mesh.dispose();
          },
        };
      },
      dispose() {
        for (const shape of Object.values(rocks)) shape.dispose();
        material.dispose();
      },
    };
  },
};
