import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, InstancedMesh, Points, Sphere } from 'three';
import { BIRDS, CAMERA_ACROSS_AISLE, TRAVEL_SCREEN_X, VIEW_HALF_WIDTH_TAN } from '../config';
import type { Season } from '../sim/season';
import { LIFE } from '../sim/seasonLife';
import { birdState, isOut, placeBird, sightingsOf, wireHeightAt, type Bird, type Sighting } from '../world/birds';
import { birdShapes, HUNCHED, type BirdShape } from './birdShapes';
import type { LayerContext } from './ChunkBuilder';
import type { Look } from './surface';

/*
 * The birds in view (world/birds.ts), one mesh for them all: their shapes (render/birdShapes.ts) copied into
 * one small dynamic geometry each frame, where each bird is and as it holds its wings, in the pole
 * fittings' own material. So they cost one draw while there are any in view and none else, no program
 * and no texture, and a frame allocates nothing: a cell's sightings are made as the train comes near it,
 * as a chunk is.
 *
 * They cast no shadow: a flying one's would fall far from it, and a standing one's is a line.
 */

/** The most points and faces drawn at once: test-checked to hold any sightings that meet. */
export const MAX_BIRD_VERTICES = 4096;
export const MAX_BIRD_INDICES = 12_288;
/** How far either side of the train cells are kept made (m). */
const NEAR_M = 420;

interface Kept {
  readonly sighting: Sighting;
  /** Each bird's height over its own: a wire's under it. */
  readonly lift: Float64Array;
  /** Whether it is out: it changes only out of sight, and with the season. */
  out: boolean;
  /** Whether they sit hunched against the rain: that too. */
  hunched: boolean;
  fresh: boolean;
}

export class Birds {
  readonly object = new Group();
  /** Under reduced motion nothing beats its wings. */
  still = false;
  /** How hard it rains (0–1). */
  rain = 0;
  private readonly mesh: InstancedMesh;
  private readonly position: BufferAttribute;
  private readonly normal: BufferAttribute;
  private readonly color: BufferAttribute;
  private readonly index: BufferAttribute;
  private readonly shapes = birdShapes();
  private readonly state = birdState();
  private readonly look: Look;
  private readonly points = { start: 0, count: 0 };
  private readonly faces = { start: 0, count: 0 };
  private kept: Kept[] = [];
  private first = NaN;
  private last = NaN;
  private season: Season;
  private density = 1;
  private vertices = 0;
  private indices = 0;

  constructor({ look, kit }: Pick<LayerContext, 'look' | 'kit'>, private readonly seed: number, density = 1) {
    this.look = look;
    this.season = look.season;
    this.density = density;
    this.object.name = 'birds';
    const g = new BufferGeometry();
    const attribute = (name: string): BufferAttribute => {
      const a = new BufferAttribute(new Float32Array(MAX_BIRD_VERTICES * 3), 3);
      a.setUsage(DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    };
    this.position = attribute('position');
    this.normal = attribute('normal');
    this.color = attribute('color');
    this.index = new BufferAttribute(new Uint16Array(MAX_BIRD_INDICES), 1);
    this.index.setUsage(DynamicDrawUsage);
    g.setIndex(this.index);
    g.setDrawRange(0, 0);
    // One instance, so it draws with the pole fittings' program.
    this.mesh = new InstancedMesh(g, kit.fittingMaterial, 1);
    this.mesh.name = 'birds';
    this.mesh.visible = false;
    this.mesh.receiveShadow = true;
    this.mesh.boundingSphere = new Sphere();
    // Never drawn, but in every frame's scene, so its buffers are there from the first (render/villages.ts).
    const keeper = new Points(g, []);
    keeper.frustumCulled = false;
    this.object.add(this.mesh, keeper);
  }

  /** Follow the wires as they are hung again between fewer poles. */
  setPoleDensity(density: number): void {
    this.density = density;
    for (const k of this.kept) this.hang(k);
  }

  /** Put the birds about a train at `distance` where they are at `time` (ride seconds). */
  update(distance: number, time: number): void {
    const first = Math.floor((distance - NEAR_M) / BIRDS.cellM);
    const last = Math.floor((distance + NEAR_M) / BIRDS.cellM);
    if (first !== this.first || last !== this.last) this.make(first, last);
    this.vertices = this.indices = 0;
    const lampsOn = this.look.uniforms.uLampsOn.value;
    const { season } = this.look;
    // Another season comes all at once, in sight or not (LiveSeason.ts).
    const turned = season !== this.season;
    this.season = season;
    let x0 = Infinity;
    let x1 = -Infinity;
    let l0 = Infinity;
    let l1 = -Infinity;
    for (let i = 0; i < this.kept.length; i++) {
      const k = this.kept[i]!;
      const s = k.sighting;
      const seen = Math.abs(s.at - distance) < s.reach + (s.lateral + CAMERA_ACROSS_AISLE) * VIEW_HALF_WIDTH_TAN;
      if (k.fresh || !seen || turned) {
        k.out = LIFE[s.kind][season] > 0 && isOut(s, lampsOn, this.rain);
        k.hunched = this.rain > BIRDS.shelter.rain;
      }
      k.fresh = false;
      if (!seen || !k.out) continue;
      for (let j = 0; j < s.birds.length; j++) {
        const b = s.birds[j]!;
        if (Number.isNaN(k.lift[j]!)) continue;
        const at = placeBird(s, b, time, this.still, this.state);
        at.x -= distance;
        at.y += k.lift[j]!;
        if (at.size <= 0 || Math.abs(at.x) > 3 + (at.lateral + CAMERA_ACROSS_AISLE) * VIEW_HALF_WIDTH_TAN) continue;
        this.write(this.shapeOf(k, b), s.kind === 'homing' ? BIRDS.size.homing : BIRDS.size[b.species]);
        x0 = Math.min(x0, at.x);
        x1 = Math.max(x1, at.x);
        l0 = Math.min(l0, at.lateral);
        l1 = Math.max(l1, at.lateral);
      }
    }
    const { mesh } = this;
    mesh.visible = this.indices > 0;
    mesh.geometry.setDrawRange(0, this.indices);
    if (this.indices === 0) return;
    const sphere = mesh.boundingSphere!;
    sphere.center.set((x0 + x1) / 2, 10, -(l0 + l1) / 2);
    sphere.radius = Math.hypot((x1 - x0) / 2, 14, (l1 - l0) / 2) + 1.5;
    this.points.count = this.vertices * 3;
    this.faces.count = this.indices;
    this.upload(this.position, this.points);
    this.upload(this.normal, this.points);
    this.upload(this.color, this.points);
    this.upload(this.index, this.faces);
  }

  /** What is in view now, for the tests. */
  get drawn(): { readonly vertices: number; readonly triangles: number } {
    return { vertices: this.vertices, triangles: this.indices / 3 };
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.dispose();
    this.object.removeFromParent();
  }

  private make(first: number, last: number): void {
    const before = this.kept;
    this.kept = [];
    for (let cell = first; cell <= last; cell++) {
      if (cell >= this.first && cell <= this.last) {
        // Still near: as it was, whatever the hour has done since.
        this.kept.push(...before.filter((k) => Math.floor(k.sighting.at / BIRDS.cellM) === cell));
        continue;
      }
      for (const sighting of sightingsOf(this.seed, cell)) {
        const k: Kept = { sighting, lift: new Float64Array(sighting.birds.length), out: false, hunched: false, fresh: true };
        this.hang(k);
        this.kept.push(k);
      }
    }
    this.first = first;
    this.last = last;
  }

  /** Sit a wire's crows on it. */
  private hang({ sighting: s, lift }: Kept): void {
    if (s.kind !== 'perched') return;
    for (let j = 0; j < lift.length; j++) lift[j] = wireHeightAt(this.seed, s.pole, s.wire, s.birds[j]!.x, this.density) ?? NaN;
  }

  private shapeOf({ sighting: s, hunched }: Kept, b: Bird): BirdShape {
    if (s.kind === 'homing') return this.shapes.flying;
    // One in four sits as it did.
    return this.shapes[b.species][hunched && s.kind === 'perched' && b.own < 0.75 ? HUNCHED : b.pose]!;
  }

  /** Upload the first of an attribute's numbers. The renderer empties the list of ranges as it reads it: the range itself is kept, not made anew each frame. */
  private upload(a: BufferAttribute, range: { start: number; count: number }): void {
    if (a.updateRanges.length === 0) a.updateRanges.push(range);
    a.needsUpdate = true;
  }

  /** Copy a shape in as the bird in `state` holds itself. */
  private write(shape: BirdShape, scale: number): void {
    const { x, y, lateral, beat, stroke } = this.state;
    const { position, normal, color, span, index, thin, root, elbow, glide } = shape;
    const n = span.length;
    if (this.vertices + n > MAX_BIRD_VERTICES || this.indices + index.length > MAX_BIRD_INDICES) return;
    const k = scale * this.state.size;
    // The wings' angles, the outer half trailing the inner; a beat goes higher than it goes low.
    const inner = glide[0] + beat * (0.12 + 0.62 * Math.sin(stroke));
    const outer = inner + glide[1] - glide[0] + beat * 0.55 * Math.sin(stroke - 1.1);
    const ci = Math.cos(inner);
    const si = Math.sin(inner);
    const co = Math.cos(outer);
    const so = Math.sin(outer);
    const cy = Math.cos(this.state.heading);
    const sy = Math.sin(this.state.heading);
    const cp = Math.cos(this.state.pitch);
    const sp = Math.sin(this.state.pitch);
    const cr = Math.cos(this.state.roll);
    const sr = Math.sin(this.state.roll);
    // Towards the sun, in the world's own axes, for what it shines through.
    const sun = this.look.uniforms.uSunDir.value;
    const sunX = thin * sun.x * TRAVEL_SCREEN_X;
    const sunY = thin * sun.y;
    const sunZ = thin * sun.z;
    const P = this.position.array as Float32Array;
    const N = this.normal.array as Float32Array;
    const C = this.color.array as Float32Array;
    const I = this.index.array as Uint16Array;
    let o = this.vertices * 3;
    for (let i = 0; i < n; i++, o += 3) {
      let pf = position[i * 3]!;
      let pu = position[i * 3 + 1]!;
      let ps = position[i * 3 + 2]!;
      let nf = normal[i * 3]!;
      let nu = normal[i * 3 + 1]!;
      let ns = normal[i * 3 + 2]!;
      const d = span[i]!;
      if (d !== 0) {
        const side = d < 0 ? -1 : 1;
        const near = Math.min(d * side, elbow);
        const far = d * side - near;
        pu += near * si + far * so;
        ps = side * (root + near * ci + far * co);
        const c = far > 0 ? co : ci;
        const s = far > 0 ? so : si;
        const across = ns * side;
        ns = side * (across * c - nu * s);
        nu = nu * c + across * s;
      }
      // Lean, then nose up, then the way it faces.
      let a = pu * cr - ps * sr;
      ps = pu * sr + ps * cr;
      pu = a;
      a = nu * cr - ns * sr;
      ns = nu * sr + ns * cr;
      nu = a;
      a = pf * cp - pu * sp;
      pu = pf * sp + pu * cp;
      pf = a;
      a = nf * cp - nu * sp;
      nu = nf * sp + nu * cp;
      nf = a;
      P[o] = x + (pf * cy + ps * sy) * k;
      P[o + 1] = y + pu * k;
      P[o + 2] = -lateral + (ps * cy - pf * sy) * k;
      N[o] = nf * cy + ns * sy + sunX;
      N[o + 1] = nu + sunY;
      N[o + 2] = ns * cy - nf * sy + sunZ;
      C[o] = color[i * 3]!;
      C[o + 1] = color[i * 3 + 1]!;
      C[o + 2] = color[i * 3 + 2]!;
    }
    for (let i = 0; i < index.length; i++) I[this.indices + i] = this.vertices + index[i]!;
    this.vertices += n;
    this.indices += index.length;
  }
}
