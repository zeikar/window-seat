import { DynamicDrawUsage, InstancedMesh, type Object3D } from 'three';
import { CAMERA_ACROSS_AISLE, CAMERA_HEIGHT, FIREWORKS, SEA_LIFT_M, VIEW_HALF_WIDTH_TAN } from '../config';
import { hash01 } from '../sim/random';
import { LIFE } from '../sim/seasonLife';
import { shoreLateral } from '../world/coast';
import { trackRise } from '../world/rise';
import { SHELLS, showNear, shownUnder, volley, volleysAt, type FireworkShow, type Shell } from '../world/fireworks';
import { capGlow, createGlowMaterial, createGlowSquare, GLOW, HALO_BLENDING, writeGlow, type Glow } from './lampGlow';
import type { Look } from './surface';
import { strokeSpan, watersIn, type Water } from './waterLamps';

/*
 * The fireworks (world/fireworks.ts) as light alone, in the lamps' one program (render/lampGlow.ts): a star and its tail
 * an instance, a glow in the air about each shell as it opens, and over the sea its path on the water. One draw while a
 * show is in view of a night, and none else; what they are is worked out here each frame, from the time alone.
 */

/** Behind the ridges and the wires, before the clouds. */
const ORDER = -0.9;
/** A show is looked for this far along the line either way (m): as wide as any window sees at its distance. */
const REACH_M = 2100 * VIEW_HALF_WIDTH_TAN;

/** Directions spread evenly over a ball, one after another round it, for the most stars a shell has. */
const AROUND = Math.PI * (3 - Math.sqrt(5));

/**
 * Where a shell's path on the water lies (m out from the line), how long it is either way, and how far off the breakers it keeps. The sea is rough: a light so high is
 * seen all down it, not where a pond would mirror it, which is close by the train.
 */
const PATH = { atM: 420, halfM: 330, offShoreM: 14 } as const;
/** A flooded paddy by the train mirrors a shell itself (#305): in how many strands, each how wide and how far apart in its radii, how strong, and how far along the line paddies are looked for (m). */
const PADDY = { strands: 3, wide: 0.075, apart: 0.5, strong: 0.11, asideM: 60 } as const;
/** A show is looked for again after so many metres. */
const LOOK_M = 100;

interface Star {
  x: number;
  y: number;
  z: number;
}

export class Fireworks {
  readonly object: Object3D;
  /** Under reduced motion fewer go up, and none twinkles. */
  calm = false;
  private readonly mesh: InstancedMesh;
  private readonly look: Look;
  private show: FireworkShow | null = null;
  private lookedAt = NaN;
  private volleys: readonly (readonly Shell[])[] = [];
  private from = NaN;
  private madeCalm = false;
  private count = 0;
  private readonly out: Float32Array;
  private readonly head: Star = { x: 0, y: 0, z: 0 };
  private readonly tail: Star = { x: 0, y: 0, z: 0 };
  private readonly clip: [number, number, number, number] = [0, 0, 0, 0];
  private readonly box: [number, number, number, number] = [0, 0, 0, 0];
  /** Where the sea is a shell's path may lie on, and whether there is any now. */
  private readonly water: [number, number, number, number] = [-1e6, 1e6, 0, 0];
  private mirrored = false;
  /** The still water near enough to mirror what stands so high, and where the train is. */
  private paddies: readonly Water[] = [];
  private distance = 0;
  private readonly glow: { -readonly [K in keyof Glow]: Glow[K] } = { shape: GLOW.spark, light: 'gold', moment: -1, x: 0, y: 0, z: 0, w: 1, h: 1, strength: 1, clip: this.clip, ground: 0, torn: 0 };

  constructor(look: Look, private readonly seed: number) {
    this.look = look;
    this.mesh = new InstancedMesh(createGlowSquare(), createGlowMaterial(look, 0, HALO_BLENDING), FIREWORKS.most);
    this.mesh.name = 'fireworks';
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.renderOrder = ORDER;
    // Drawn only where it is in view (update), and its instances hold no placement to cull by.
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.count = 0;
    this.out = this.mesh.instanceMatrix.array as Float32Array;
    this.object = this.mesh;
  }

  /** The stars, glows and paths drawn now. */
  get drawn(): number {
    return this.mesh.visible ? this.count : 0;
  }

  /** Put the show about a train at `distance` (m) as it is at `time` (ride seconds). */
  update(distance: number, time: number): void {
    const { mesh } = this;
    const shown = LIFE.fireworks[this.look.season] * shownUnder(this.look.uniforms.uStars.value);
    mesh.visible = false;
    if (shown <= 0) return;
    // Which show is near changes seldom, and a look for it costs little: once in so many metres.
    if (!(Math.abs(distance - this.lookedAt) < LOOK_M)) {
      this.lookedAt = distance;
      this.follow(showNear(this.seed, distance, REACH_M));
      const reach = LOOK_M + PADDY.asideM;
      this.paddies = this.show === null ? [] : watersIn(this.seed, distance - reach, distance + reach);
    }
    const { show } = this;
    if (show === null || Math.abs(show.x - distance) > 400 + (show.lateral + CAMERA_ACROSS_AISLE) * VIEW_HALF_WIDTH_TAN) return;
    const [first, last] = volleysAt(time);
    if (first !== this.from || this.calm !== this.madeCalm) {
      this.from = first;
      this.madeCalm = this.calm;
      this.volleys = Array.from({ length: last - first + 1 }, (_, i) => volley(this.seed, show, first + i, this.calm));
    }
    this.count = 0;
    this.distance = distance;
    // The sea between the train and the show, where the paths cross it.
    const shore = show.sea ? shoreLateral(this.seed, distance + (show.x - distance) * (PATH.atM / show.lateral)) : null;
    this.mirrored = shore !== null;
    this.water[2] = -show.lateral;
    this.water[3] = -((shore ?? 0) + PATH.offShoreM);
    for (const shells of this.volleys) for (const shell of shells) this.fire(show, shell, show.x - distance, time - shell.at, shown * FIREWORKS.strength);
    if (this.count === 0) return;
    capGlow(this.look, mesh.material as Parameters<typeof capGlow>[1]);
    mesh.count = this.count;
    mesh.visible = true;
    mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as { dispose(): void }).dispose();
    this.mesh.dispose();
    this.object.removeFromParent();
  }

  private follow(show: FireworkShow | null): void {
    if (show?.cell === this.show?.cell) return;
    this.show = show;
    this.from = NaN;
  }

  /** One shell, `t` seconds after it opened (before it on its way up). */
  private fire(show: FireworkShow, shell: Shell, along: number, t: number, strength: number): void {
    const { riseS, halfWidthM } = FIREWORKS;
    const x = along + shell.x;
    const { glow, clip } = this;
    glow.clip = clip;
    glow.ground = 0;
    if (t < 0) {
      if (t < -riseS) return;
      // Up it goes, slower and slower, swaying a little, a thread of gold behind it that goes out before it opens.
      const at = (s: number, to: Star): void => {
        const left = Math.min(Math.max(-s / riseS, 0), 1);
        to.x = x + 1.5 * Math.sin(9 * s + 6 * shell.turned);
        to.y = shell.height * (1 - left * left);
        to.z = -show.lateral;
      };
      at(t, this.head);
      at(t - 0.28, this.tail);
      const fade = Math.min(1, (t + riseS) / 0.2) * Math.min(1, -t / 0.45);
      this.star('ember', halfWidthM * 0.8, strength * 0.42 * fade);
      return;
    }
    const { stars, burnS, tailS, drag, sink } = SHELLS[shell.kind];
    if (t > burnS) return;
    const left = 1 - t / burnS;
    // The air about it lights up as it opens, and the sea under it.
    const flash = Math.exp(-2.4 * t) * left;
    glow.shape = GLOW.halo;
    glow.light = shell.light;
    glow.clip = null;
    glow.x = x;
    glow.y = shell.height;
    glow.z = -show.lateral;
    glow.w = glow.h = shell.radius * 2.4;
    glow.strength = strength * 0.1 * flash;
    this.write();
    if (this.mirrored) {
      glow.shape = GLOW.dashes;
      glow.clip = this.water;
      // As high as a lamp whose mirror image lies there (GLOW_VERTEX).
      glow.y = SEA_LIFT_M + (CAMERA_HEIGHT - SEA_LIFT_M) * (show.lateral / PATH.atM - 1);
      glow.w = shell.radius * 0.3;
      glow.h = PATH.halfM;
      glow.ground = SEA_LIFT_M;
      glow.strength = strength * 0.42 * left * shell.full;
      this.write();
      glow.ground = 0;
    }
    if (this.paddies.length > 0) {
      const wide = shell.radius * PADDY.apart * Math.min(3 * t, 1);
      glow.light = shell.turnsTo !== shell.light && left < 0.52 ? shell.turnsTo : shell.light;
      for (let k = 0; k < PADDY.strands; k++) this.mirror(shell, x + (k - (PADDY.strands - 1) / 2) * wide, -show.lateral, strength * PADDY.strong * left, (shell.turned + 0.37 * k) % 1);
    }
    glow.clip = clip;

    const count = Math.round(stars * shell.full);
    const gone = (s: number): number => 1 - Math.exp(-drag * Math.max(0, s));
    const out = gone(t) * shell.radius;
    const back = gone(t - tailS) * shell.radius;
    const down = sink * (t - gone(t) / drag);
    const downBack = sink * (Math.max(0, t - tailS) - gone(t - tailS) / drag);
    // It changes colour late, and burns out star by star.
    const turned = shell.turnsTo !== shell.light && left < 0.52;
    const light = turned ? shell.turnsTo : shell.light;
    const size = halfWidthM * (shell.full < 1 ? 0.85 : 1);
    for (let i = 0; i < count; i++) {
      const own = hash01(i, 0x71, 0x25403);
      const burns = Math.min(1, (left - 0.22 * own) / 0.3);
      if (burns <= 0) continue;
      let dx: number;
      let dy: number;
      let dz: number;
      if (shell.kind === 'ring') {
        // A hoop, seen aslant.
        const a = (i / count) * Math.PI * 2;
        const lean = 0.5 + 1.1 * shell.turned;
        dx = Math.cos(a);
        dy = Math.sin(a) * Math.sin(lean);
        dz = Math.sin(a) * Math.cos(lean);
      } else {
        const up = 1 - (2 * i + 1) / count;
        const flat = Math.sqrt(1 - up * up);
        const a = i * AROUND + shell.turned * Math.PI * 2;
        dx = flat * Math.cos(a);
        dy = up;
        dz = flat * Math.sin(a);
      }
      const reach = 0.93 + 0.1 * own;
      const h = this.head;
      const b = this.tail;
      h.x = x + dx * out * reach;
      h.y = shell.height + dy * out * reach - down;
      h.z = -show.lateral + dz * out * reach;
      b.x = x + dx * back * reach;
      b.y = shell.height + dy * back * reach - downBack;
      b.z = -show.lateral + dz * back * reach;
      // Towards the end some gutter.
      const twinkle = this.calm || left > 0.4 ? 1 : 0.55 + 0.45 * Math.sin(38 * t + 40 * own);
      this.star(light, size, strength * burns * twinkle * (shell.kind === 'willow' ? 0.62 : 1));
    }
  }

  /** An open shell's light in the flooded paddies between it and the train, broken into strokes as a lamp's is. */
  private mirror(shell: Shell, x: number, z: number, strength: number, torn: number): void {
    const { glow, box } = this;
    glow.shape = GLOW.strokes;
    glow.x = x;
    glow.y = shell.height;
    glow.z = z;
    glow.w = shell.radius * PADDY.wide;
    glow.torn = 1 + 0.49 * torn;
    const eye = CAMERA_HEIGHT + trackRise(this.seed, this.distance);
    for (const p of this.paddies) {
      const [far, near] = strokeSpan({ lateral: -z, y: shell.height }, p.level, eye);
      const [l0, l1] = [Math.max(near, p.lateral0), Math.min(far, p.lateral1)];
      const [x0, x1] = [p.x0 - this.distance, p.x1 - this.distance];
      const [a, b] = [(x * l0) / -z, (x * l1) / -z];
      if (l1 <= l0 || Math.max(a, b) + 2 < x0 || Math.min(a, b) - 2 > x1) continue;
      box[0] = x0;
      box[1] = x1;
      box[2] = -p.lateral1;
      box[3] = -p.lateral0;
      glow.clip = box;
      glow.ground = p.level;
      glow.strength = strength * p.share;
      this.write();
    }
    glow.ground = glow.torn = 0;
  }

  /** The star at `head` with its tail back to `tail`. */
  private star(light: Glow['light'], halfWidth: number, strength: number): void {
    const { glow, clip, head, tail } = this;
    glow.shape = GLOW.spark;
    glow.light = light;
    glow.x = head.x;
    glow.y = head.y;
    glow.z = head.z;
    clip[0] = tail.x - head.x;
    clip[1] = tail.y - head.y;
    clip[2] = tail.z - head.z;
    glow.w = glow.h = halfWidth;
    glow.strength = strength;
    this.write();
  }

  private write(): void {
    if (this.count < FIREWORKS.most) writeGlow(this.out, this.count++, this.glow);
  }
}
