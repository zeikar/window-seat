import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, Mesh, Points, type Vector2 } from 'three';
import { CAMERA_FOV_DEG, PYLON, WIRE_RENDER_ORDER } from '../config';
import { ALBEDO } from '../palette';
import { pylonsIn, type Pylon } from '../world/pylons';
import { catenaryDrop, catenaryParameter } from '../world/wires';
import type { FarChunk, FeatureLayer, LayerFactory, LayerKind } from './ChunkBuilder';
import { createWireMaterial } from './surface';

/*
 * The power lines' towers and wires (world/pylons.ts), in the far band: every member is a ribbon in
 * the overhead wires' material (render/surface.ts, createWireMaterial), at least a pixel wide and paler by as
 * much as it was widened, so a lattice this thin pales with distance and never crawls. One mesh a
 * slot of a fixed size, drawn only where a run passes; no program or texture of its own.
 *
 * A tower is a few thick members, not a true lattice: four legs drawn in to a waist, a zigzag of
 * braces, and three pairs of cross arms.
 */

/** The most towers in one far chunk, each with its wires on to the next. */
export const MAX_PYLONS = 16;
/** Most ribbons in a tower, and its wires: one from each arm's end and one off its top. */
const TOWER_RIBBONS = 32;
const WIRES = PYLON.arms.length * 2 + 1;
const VERTICES = MAX_PYLONS * (TOWER_RIBBONS * 4 + WIRES * (PYLON.wireSegments + 1) * 2);
const INDICES = MAX_PYLONS * (TOWER_RIBBONS + WIRES * PYLON.wireSegments) * 12;

type P3 = readonly [number, number, number];

class RibbonWriter {
  vertices = 0;
  indices = 0;
  constructor(
    private readonly position: Float32Array,
    private readonly normal: Float32Array,
    private readonly index: Uint16Array,
  ) {}

  /** A pair of vertices at `p` on a ribbon running along `d`, `radius` thick. */
  private pair(p: P3, dx: number, dy: number, radius: number): void {
    const len = Math.hypot(dx, dy);
    // Square to it as the line sees it, turned up; one that runs straight away lies level.
    let nx = len > 1e-3 ? -dy / len : 0;
    let ny = len > 1e-3 ? dx / len : 1;
    if (ny < 0) [nx, ny] = [-nx, -ny];
    ny = Math.max(ny, 1e-3);
    for (const s of [radius, -radius]) {
      const v = this.vertices++ * 3;
      this.position.set(p, v);
      this.normal[v] = nx * s;
      this.normal[v + 1] = ny * s;
      this.normal[v + 2] = 0;
    }
  }

  /**
   * A ribbon through `points`. The material draws one face of the two, and which one the line sees of a
   * ribbon running away from it changes as the train goes by, so such a one (`both`) has a triangle each way;
   * an upright one is always seen from the same. `r0` thick at its start, `r1` at its end.
   */
  line(points: readonly P3[], r0: number, r1 = r0, both = false): void {
    const least = both ? 12 : 6;
    if ((this.vertices + points.length * 2) * 3 > this.position.length || this.indices + (points.length - 1) * least > this.index.length) return;
    const a = points[0]!;
    const b = points[points.length - 1]!;
    const first = this.vertices;
    // Its first vertex of each pair is on the upper side: on its left, or its right where it runs back along the line.
    const up = b[0] - a[0] >= 0;
    points.forEach((p, i) => this.pair(p, b[0] - a[0], b[1] - a[1], r0 + ((r1 - r0) * i) / (points.length - 1)));
    for (let i = 0; i + 1 < points.length; i++) {
      const v = first + i * 2;
      for (const k of up ? [v, v + 2, v + 1, v + 1, v + 2, v + 3] : [v, v + 1, v + 2, v + 1, v + 3, v + 2]) this.index[this.indices++] = k;
      if (both) for (const k of up ? [v, v + 1, v + 2, v + 1, v + 3, v + 2] : [v, v + 2, v + 1, v + 1, v + 2, v + 3]) this.index[this.indices++] = k;
    }
  }
}

/** A point of a tower: `arm` m along its arms, `along` m the way the wires run, `y` up. */
function onTower(p: Pylon, start: number, arm: number, along: number, y: number): P3 {
  return [p.x - start + p.armX * arm + p.armLateral * along, y, -(p.lateral + p.armLateral * arm - p.armX * along)];
}

function writeTower(w: RibbonWriter, p: Pylon, start: number): void {
  const h = p.height;
  const { footM, waistM, waistAt, legRadius, braceRadius, armRadius, arms } = PYLON;
  const at = (arm: number, along: number, y: number): P3 => onTower(p, start, arm, along, y);
  const half = (y: number): number => (y < waistAt * h ? footM + ((waistM - footM) * y) / (waistAt * h) : waistM * (1 - (0.6 * (y - waistAt * h)) / ((1 - waistAt) * h)));
  const waist = waistAt * h;
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      w.line([at(a * footM, b * footM, -1), at(a * waistM, b * waistM, waist)], legRadius[0], legRadius[1]);
      w.line([at(a * waistM, b * waistM, waist), at(a * half(h), b * half(h), h)], legRadius[1], legRadius[2]);
    }
  }
  // The braces: one zigzag up the middle of the tower, lost far out.
  const far = p.lateral > PYLON.plainM;
  let side = 1;
  const levels = [0, 0.22, 0.4, 0.52, 0.6, 0.72, 0.84, 0.95];
  for (let i = 0; !far && i + 1 < levels.length; i++, side = -side) {
    const y0 = levels[i]! * h;
    const y1 = levels[i + 1]! * h;
    const thick = (y: number): number => braceRadius[0] + ((braceRadius[1] - braceRadius[0]) * y) / h;
    w.line([at(side * half(y0), 0, y0), at(-side * half(y1), 0, y1)], thick(y0), thick(y1));
  }
  for (const [share, reach] of arms) {
    const y = share * h;
    w.line([at(-reach, 0, y), at(reach, 0, y)], armRadius, armRadius, true);
    if (!far) for (const s of [-1, 1]) w.line([at(s * reach, 0, y), at(s * half(y), 0, y + h * 0.05)], armRadius * 0.7, armRadius * 0.7, true);
  }
}

function writeWires(w: RibbonWriter, p: Pylon, q: Pylon, start: number): void {
  const { arms, sag, wireRadius, wireSegments, plainM } = PYLON;
  // Far out the two circuits lie on each other: one of them, in fewer pieces.
  const far = Math.min(p.lateral, q.lateral) > plainM;
  const n = far ? wireSegments / 2 : wireSegments;
  const wire = (a: P3, b: P3, share: number): void => {
    const span = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const drop = span * share;
    const c = catenaryParameter(span, drop);
    const points: P3[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      points.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - catenaryDrop(t, span, drop, c), a[2] + (b[2] - a[2]) * t]);
    }
    w.line(points, wireRadius, wireRadius, true);
  };
  for (const [share, reach] of arms) {
    for (const s of far ? [1] : [-1, 1]) wire(onTower(p, start, s * reach, 0, share * p.height - 1.4), onTower(q, start, s * reach, 0, share * q.height - 1.4), sag);
  }
  wire(onTower(p, start, 0, 0, p.height), onTower(q, start, 0, 0, q.height), sag * 0.7);
}

/** How far beyond the view's edge a tower still counts as in it (m): its arms, and the camera's sway. */
const VIEW_MARGIN_M = 20;

/**
 * Whether a tower at (`x`, `lateral`), or the wires from it to one at (`nextX`, `nextLateral`), can be in the
 * view of a train at x = 0 that sees `slope` metres to either side per metre out. The view is a wedge, so a
 * straight span misses it only where both its ends lie past the same side.
 */
export function inView(x: number, lateral: number, nextX: number, nextLateral: number, slope: number): boolean {
  const [a, b] = [slope * lateral + VIEW_MARGIN_M, slope * nextLateral + VIEW_MARGIN_M];
  return !((x > a && nextX > b) || (x < -a && nextX < -b));
}

/** The far band's power lines: register in FAR_LAYERS (render/layers.ts). */
export const pylonLayer: LayerKind<FarChunk> = {
  name: 'pylons',
  setup({ look }): LayerFactory<FarChunk> {
    const material = createWireMaterial(look, ALBEDO.pylon[0]);
    const viewport = material.uniforms.uOutlineViewport!.value as Vector2;
    return {
      create(): FeatureLayer<FarChunk> {
        const object = new Group();
        object.name = 'pylons';
        const g = new BufferGeometry();
        const position = new BufferAttribute(new Float32Array(VERTICES * 3), 3);
        const normal = new BufferAttribute(new Float32Array(VERTICES * 3), 3);
        const index = new BufferAttribute(new Uint16Array(INDICES), 1);
        for (const a of [position, normal, index]) a.setUsage(DynamicDrawUsage);
        g.setAttribute('position', position);
        g.setAttribute('normal', normal);
        g.setIndex(index);
        g.setDrawRange(0, 0);
        const mesh = new Mesh(g, material);
        mesh.name = 'pylon-lines';
        mesh.renderOrder = WIRE_RENDER_ORDER;
        mesh.visible = false;
        // Never drawn, but in every frame's scene, so its buffers are there from the first (render/villages.ts).
        const keeper = new Points(g, []);
        keeper.frustumCulled = false;
        object.add(mesh, keeper);
        // Each tower, and the one its wires run to (x, lateral, x, lateral), on the line.
        const spans = new Float64Array(MAX_PYLONS * 4);
        // Where each one's triangles start in the index, and where the last one's end.
        const starts = new Uint32Array(MAX_PYLONS + 1);
        let count = 0;
        return {
          object,
          // A chunk's towers are spread over a kilometre and more, so only the stretch of them that can be seen is drawn, if any.
          update({ distance }) {
            const slope = (Math.tan((CAMERA_FOV_DEG * Math.PI) / 360) * viewport.x) / viewport.y;
            let first = count;
            let last = -1;
            for (let i = 0; i < count; i++) {
              if (!inView(spans[i * 4]! - distance, spans[i * 4 + 1]!, spans[i * 4 + 2]! - distance, spans[i * 4 + 3]!, slope)) continue;
              first = Math.min(first, i);
              last = i;
            }
            mesh.visible = last >= 0;
            if (last >= 0) g.setDrawRange(starts[first]!, starts[last + 1]! - starts[first]!);
          },
          build(far) {
            const w = new RibbonWriter(position.array as Float32Array, normal.array as Float32Array, index.array as Uint16Array);
            count = 0;
            for (const { tower, next } of pylonsIn(far.seed, far.start, far.start + far.length).slice(0, MAX_PYLONS)) {
              writeTower(w, tower, far.start);
              if (next) writeWires(w, tower, next, far.start);
              const end = next ?? tower;
              spans.set([tower.x, tower.lateral, end.x, end.lateral], count++ * 4);
              starts[count] = w.indices;
            }
            mesh.visible = w.indices > 0;
            g.setDrawRange(0, w.indices);
            if (w.indices === 0) return;
            (position.array as Float32Array).fill(0, w.vertices * 3);
            for (const a of [position, normal, index]) a.needsUpdate = true;
            g.computeBoundingSphere();
          },
          dispose() {
            g.dispose();
          },
        };
      },
      dispose() {
        material.dispose();
      },
    };
  },
};
