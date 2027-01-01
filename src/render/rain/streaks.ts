import { Color, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial, Vector2, Vector3, Vector4, type IUniform } from 'three';
import { RAIN_STREAK, SNOW_FLAKE } from '../../materials';
import { createRandom } from '../../sim/random';
import { GLASS_BLENDING } from '../post/edges';
import type { Look } from '../toon';

/*
 * The rain falling outside (#190): one draw of fine streaks, in layers from the window outwards. A drop's place in its
 * layer is its own for good, and the layer slides past and down as a whole by the ride's time (a wrap wider than the
 * window's view), so no buffer is ever written. Seen from the train a drop falls at a slant, by the train's speed against its own;
 * a streak is as long as the eye blurs it, so that one frame's meets the next. They are the colour of the low sky,
 * laid thinly on: light against anything dark, and next to nothing against the sky itself.
 *
 * In winter the same mesh and program draw snow (#369): each drop is a soft round flake, as large as it is near, that sways as it
 * falls and is drawn out a little by the ride. What differs is in `uKind`, and the rain's own numbers leave its picture as it was.
 */

const LAYERS = RAIN_STREAK.depths.length;
/** A layer's width and height by its depth from the eye: a little over what the window shows of it. */
const WIDE = 1.75;
const HIGH = 0.66;
/** After so many falls through a layer its pattern begins again. */
const TURNS = 512;
const f = (x: number): string => x.toFixed(5);

const VERTEX = /* glsl */ `
attribute vec4 aDrop;
uniform vec2 uSlide[LAYERS];
uniform vec4 uLayer[LAYERS];
uniform vec2 uFall;
uniform vec2 uView;
// How plain it is against the sky; and of snow how wide (half, m) a flake is, 0 for rain, and how far it sways (m).
uniform vec3 uKind;
uniform vec4 uShelter;
uniform float uShelterTop;
varying vec2 vAt;
flat varying float vAlpha;
// A flake's radius and how far it is drawn out (px), or none.
flat varying vec2 vFlake;

void main() {
  vFlake = vec2(0.0);
  int layer = int(aDrop.z);
  vec4 l = uLayer[layer];
  // Its layer, wider and higher by a streak on every side, so that none is cut off.
  vec2 room = vec2(l.x * ${f(WIDE)}, l.x * ${f(HIGH)}) + abs(uFall);
  // Each time it has fallen through its layer it comes in at the top somewhere else, so that no pattern comes round again.
  float y = aDrop.y + uSlide[layer].y;
  float turn = floor(y);
  float own = fract(sin(turn * 12.9898 + aDrop.w * 78.233) * 43758.5453);
  vec2 p = (vec2(fract(aDrop.x + uSlide[layer].x + own), y - turn) - 0.5) * room + vec2(0.0, 0.02 * l.x);
  vec3 head = vec3(p, -l.x * (1.0 + 0.16 * (aDrop.w - 0.5)));
  if (uKind.y > 0.0) p.x += uKind.z * (sin(1.9 * p.y + 40.0 * aDrop.w) + 0.5 * sin(4.3 * p.y + 71.0 * own));
  // Not under a roof.
  bool dry = head.x > uShelter.x && head.x < uShelter.y && head.z > uShelter.z && head.z < uShelter.w && head.y < uShelterTop;
  if (dry) {
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0); // palette-guard: not a colour
    vAt = vec2(0.0);
    vAlpha = 0.0;
    return;
  }
  vec4 a = projectionMatrix * viewMatrix * vec4(head, 1.0);
  vec4 b = projectionMatrix * viewMatrix * vec4(head - vec3(uFall * (0.45 + 0.9 * own * own), 0.0), 1.0);
  vec2 along = (a.xy / a.w - b.xy / b.w) * uView;
  float len = max(length(along), 1e-3);
  // Never under a pixel wide, and paler by as much.
  float real = ${f(RAIN_STREAK.wide)} * projectionMatrix[1][1] * uView.y / l.x;
  float drawn = max(real, 0.45);
  vec4 clip = mix(b, a, uv.y);
  if (uKind.y > 0.0) {
    // A flake: round, its two ends as far out as its sides, and softer and fainter the nearer it is to the eye.
    float look = fract(aDrop.w * 7.31 + own);
    float half_ = uKind.y * (0.55 + 0.95 * look * look) * mix(1.5, 1.0, smoothstep(4.0, 9.0, l.x)) * projectionMatrix[1][1] * uView.y / l.x;
    float r = max(half_, 0.8);
    vec2 way = along / len;
    clip.xy += (way * (uv.y * 2.0 - 1.0) + vec2(-way.y, way.x) * (uv.x * 2.0 - 1.0)) * (r + 0.5) / uView * clip.w;
    vFlake = vec2(r, len);
    vAt = vec2((uv.x * 2.0 - 1.0) * (r + 0.5), uv.y * (len + 2.0 * r + 1.0) - r - 0.5);
    vAlpha = min(half_ / r, 1.0) * mix(0.72, 0.96, smoothstep(5.0, 17.0, l.x)) * mix(1.0, uKind.x, smoothstep(0.0, 0.14, head.y / l.x)) / (1.0 + 0.06 * len / r);
    gl_Position = clip;
    return;
  }
  clip.xy += vec2(-along.y, along.x) / len * (uv.x * 2.0 - 1.0) * (drawn + 0.5) / uView * clip.w;
  vAt = vec2((uv.x * 2.0 - 1.0) * (drawn + 0.5), uv.y);
  vAlpha = l.y * min(real / drawn, 1.0) * (0.25 + 1.1 * pow(fract(aDrop.w * 3.17 + own), 2.0));
  // Against the sky it is all but lost.
  vAlpha *= mix(1.0, uKind.x, smoothstep(0.0, 0.14, head.y / l.x));
  gl_Position = clip;
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 uStreak;
varying vec2 vAt;
flat varying float vAlpha;
flat varying vec2 vFlake;

void main() {
  if (vFlake.x > 0.0) {
    float d = length(vec2(vAt.x, vAt.y - clamp(vAt.y, 0.0, vFlake.y))) / vFlake.x;
    gl_FragColor = vec4(uStreak, vAlpha * (1.0 - smoothstep(0.3, 1.0 + 0.5 / vFlake.x, d)));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }
  float half_ = max(fwidth(vAt.x), 0.5);
  float across = 1.0 - smoothstep(0.0, 1.0, abs(vAt.x) / (half_ + 0.6));
  // Plainest towards its foot, and no hard end.
  float along = smoothstep(0.0, 0.7, vAt.y) * (1.0 - smoothstep(0.75, 1.0, vAt.y));
  gl_FragColor = vec4(uStreak, vAlpha * across * along);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const drawnOnce = new WeakSet<Mesh>();

/** Have a mesh with nothing to draw yet in the first frame, so that its buffers and its program are the renderer's before the first drop falls. */
export function makeAtOnce(mesh: Mesh): void {
  mesh.onAfterRender = () => void drawnOnce.add(mesh);
}
export const made = (mesh: Mesh): boolean => drawnOnce.has(mesh);

export class Streaks {
  readonly mesh: Mesh;
  /** Their colour: the hour's low sky. */
  readonly colour = new Color();
  private readonly geometry = new InstancedBufferGeometry();
  private readonly uniforms: Record<string, IUniform> & {
    readonly uSlide: IUniform<Vector2[]>;
    readonly uFall: IUniform<Vector2>;
    readonly uView: IUniform<Vector2>;
    readonly uKind: IUniform<Vector3>;
  };
  private readonly material: ShaderMaterial;

  constructor(look: Look, seed: number, room: number, shelter: { readonly uShelter: IUniform<Vector4>; readonly uShelterTop: IUniform<number> }) {
    const random = createRandom(seed);
    const drops = new Float32Array(room * 4);
    // Spread over the layers evenly along the list, so that any first part of it is all of the rain, thinner.
    const due = RAIN_STREAK.shares.map(() => 0);
    for (let i = 0; i < room; i++) {
      let layer = 0;
      for (let k = 0; k < LAYERS; k++) {
        due[k]! += RAIN_STREAK.shares[k]!;
        if (due[k]! > due[layer]!) layer = k;
      }
      due[layer]!--;
      drops.set([random.next(), random.next(), layer + 0.5, random.next()], i * 4);
    }
    const square = new PlaneGeometry(2, 2);
    this.geometry.setIndex(square.getIndex());
    this.geometry.setAttribute('position', square.getAttribute('position'));
    this.geometry.setAttribute('uv', square.getAttribute('uv'));
    this.geometry.setAttribute('aDrop', new InstancedBufferAttribute(drops, 4));
    this.geometry.instanceCount = 0;
    this.uniforms = {
      uSlide: { value: RAIN_STREAK.depths.map(() => new Vector2()) },
      uLayer: { value: RAIN_STREAK.depths.map((depth, i) => new Vector4(depth, RAIN_STREAK.alpha[i], 0, 0)) },
      uFall: { value: new Vector2() },
      uView: { value: new Vector2(640, 360) },
      uKind: { value: new Vector3(RAIN_STREAK.skyward, 0, 0) },
      uStreak: { value: this.colour },
      ...shelter,
    };
    this.material = new ShaderMaterial({
      name: 'rain-streaks',
      uniforms: { ...look.uniforms, ...this.uniforms },
      defines: { LAYERS },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      // A streak's square turns with it.
      side: DoubleSide,
      depthWrite: false,
      ...GLASS_BLENDING,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = 'rain-streaks';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = STREAKS_ORDER;
    makeAtOnce(this.mesh);
  }

  /**
   * The rain of this frame: `share` of `room` drops, falling at `fall` m/s and blown past at `speed`; `dt` seconds on. The view's
   * size in pixels of the target; `snow`: it falls as that. Allocates nothing.
   */
  update(dt: number, share: number, room: number, speed: number, fall: number, width: number, height: number, snow = false): void {
    const on = share > 0;
    this.mesh.visible = on || !made(this.mesh);
    this.geometry.instanceCount = on ? Math.ceil(share * room) : 0;
    if (!on) return;
    const { uSlide, uFall, uView, uKind } = this.uniforms;
    const { shutter, skyward, half, sway } = snow ? SNOW_FLAKE : RAIN_STREAK;
    uKind.value.set(skyward, half, sway);
    uFall.value.set(speed * shutter, -fall * shutter);
    uView.value.set(width / 2, height / 2);
    for (let i = 0; i < LAYERS; i++) {
      const depth = RAIN_STREAK.depths[i]!;
      const slide = uSlide.value[i]!;
      // The farther ones a little slower past, so that no two layers stay in step.
      slide.x = wrap(slide.x + (speed * dt) / (depth * WIDE + speed * shutter));
      slide.y = (TURNS + slide.y - (fall * dt) / (depth * HIGH + fall * shutter)) % TURNS;
    }
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** Over the clouds, the wires and the lamps' light, under the drops on the glass. */
export const STREAKS_ORDER = -0.02;

const wrap = (x: number): number => x - Math.floor(x);
