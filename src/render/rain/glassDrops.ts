import { Color, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial, Vector2, Vector4, type IUniform } from 'three';
import { CARRIAGE_WALL_LATERAL } from '../../config';
import { GLASS_DROP } from '../../materials';
import type { GlassRain } from '../../sim/GlassRain';
import { WAKE_POINTS } from '../../sim/GlassRain';
import { WINDOW } from '../Carriage';
import { GLASS_BLENDING } from '../post/edges';
import type { Look } from '../toon';
import { made, makeAtOnce } from './streaks';

/*
 * The drops on the window, painted (#190): one draw, one square an instance, nothing sampled of the picture behind.
 * A drop is a small lens: the sky stands on its head in it, so its foot is bright and its head dark, with a line of
 * shade round its foot and a speck of light. The bright and the dark are the hour's own sky and land. A runner's
 * wake is a strip of the same two, bright along one side and dark along the other.
 *
 * In winter a few flakes stick there instead (#369), white and ragged, each of which melts to a small drop: `aLook.w` below 0 says how much of one it still is.
 *
 * It lies on the outside of the glass: behind the frame, the mullion and the sash bar, which hide it by depth, and
 * under the glass's own tint and reflection.
 */

const f = (x: number): string => x.toFixed(4);
const D = GLASS_DROP;

const VERTEX = /* glsl */ `
attribute vec4 aPlace;
attribute vec4 aWay;
attribute vec4 aLook;
uniform vec2 uPixel;
uniform vec4 uLights[LIGHTS];
uniform vec3 uLightColours[LIGHTS];
varying vec2 vAt;
varying vec2 vUp;
varying vec2 vEnds;
flat varying vec3 vSpark;
flat varying vec2 vToLight;
flat varying float vKind;

void main() {
  vec2 q = uv * 2.0 - 1.0;
  vec2 at;
  vKind = aLook.w;
  vToLight = vec2(0.0);
  vSpark = vec3(0.0);
  vUp = vec2(0.0);
  if (aLook.w > 0.5) {
    // A piece of a wake, from one of its points to the next, never under a pixel wide and paler by as much.
    float along = uv.x;
    vec2 side = mix(aWay.xy, aWay.zw, along);
    float half_ = max(length(side), 1e-6);
    float drawn = max(half_, 0.75 * uPixel.x);
    at = mix(aPlace.xy, aPlace.zw, along) + side / half_ * drawn * q.y;
    vAt = vec2(q.y, 0.0);
    vUp = side / half_;
    vEnds = vec2(mix(aLook.x, aLook.y, along) * half_ / drawn, dot(at, vec2(210.0, 170.0)));
  } else {
    // A drop: its middle, its radius, and how far its tail is drawn out behind.
    float r = max(aPlace.z, 0.6 * uPixel.x);
    vec2 way = aWay.xy;
    vec2 p = vec2(q.x * 1.12, q.y > 0.0 ? 1.12 * q.y : 1.12 * q.y * aPlace.w);
    vec2 off = (vec2(-way.y, way.x) * p.x + way * p.y) * r;
    at = aPlace.xy + off;
    vAt = vec2(p.x, q.y > 0.0 ? p.y : p.y / aPlace.w);
    vUp = off / r;
    vEnds = vec2(aLook.x * aPlace.z * aPlace.z / (r * r), aLook.y);
    for (int i = 0; i < LIGHTS; i++) {
      vec2 to = uLights[i].xy - aPlace.xy;
      float near = uLights[i].z / (uLights[i].w + dot(to, to));
      vSpark += uLightColours[i] * near;
      vToLight += to * near;
    }
    float len = length(vToLight);
    vToLight = len > 1e-5 ? vToLight / len : vec2(0.0, 1.0);
  }
  gl_Position = projectionMatrix * modelViewMatrix * vec4(at, 0.0, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 uBright;
uniform vec3 uDark;
uniform vec3 uGleam;
varying vec2 vAt;
varying vec2 vUp;
varying vec2 vEnds;
flat varying vec3 vSpark;
flat varying vec2 vToLight;
flat varying float vKind;

void main() {
  vec3 color;
  float alpha;
  if (vKind > 0.5) {
    float across = abs(vAt.x);
    float aa = max(fwidth(vAt.x), 1e-4);
    // Its upper side in shade, its lower one bright, as in the drops.
    float lit = smoothstep(-aa, aa, -vAt.x * sign(vUp.y + 1e-4) - 0.15);
    color = mix(uDark, uBright, lit);
    alpha = (1.0 - smoothstep(1.0 - min(aa, 1.0), 1.0, across)) * mix(${f(D.wake.dark)}, ${f(D.wake.bright)}, lit) * vEnds.x;
    // Only close behind its drop is it whole; soon it draws together into beads.
    float whole = smoothstep(0.8, 1.0, vEnds.x);
    alpha *= mix(smoothstep(0.1, 0.6, sin(vEnds.y) + 0.5 * sin(0.37 * vEnds.y)), 1.0, whole);
  } else {
    float d = length(vAt);
    float aa = max(fwidth(d), 1e-4);
    float inside = 1.0 - smoothstep(1.0 - 0.5 * aa, 1.0 + 0.5 * aa, d);
    if (inside <= 0.0) discard;
    // On its head: the land above, the sky below, meeting in a bow.
    float down = -vUp.y - ${f(D.horizon)} + ${f(D.bow)} * vAt.x * vAt.x;
    float soft = max(aa, ${f(D.soft)});
    float sky = smoothstep(-soft, soft, down);
    color = mix(uDark, uBright, sky);
    alpha = mix(${f(D.dark)}, ${f(D.bright)}, sky) * mix(max(${f(D.clear)}, vEnds.y), 1.0, d * d);
    // A runner's head is plainer, with a bright edge to the light.
    color = mix(color, uGleam, vEnds.y * smoothstep(0.55, 0.75, d) * smoothstep(0.1, 0.5, -vUp.y));
    // The line of shade round it, heaviest at its foot.
    float rim = smoothstep(1.0 - ${f(D.rim)} - aa, 1.0 - 0.5 * aa, d) * (0.45 + 0.55 * smoothstep(-0.4, 0.5, -vUp.y));
    color = mix(color, uDark * ${f(D.rimDark)}, rim);
    alpha = mix(alpha, ${f(D.rimAlpha)}, rim);
    // Its speck of light, and a lamp's near it, which it shows on its far side.
    float speck = 1.0 - smoothstep(${f(D.speck)} - aa, ${f(D.speck)} + aa, length(vUp - vec2(-0.34, 0.4)));
    color = mix(color, uGleam, speck);
    alpha = max(alpha, ${f(D.speckAlpha)} * speck);
    float lamp = 1.0 - smoothstep(0.3, 0.3 + max(aa, 0.35), length(vUp + 0.5 * vToLight));
    vec3 light = vSpark * (lamp + 0.18 * d * d);
    color = (color * alpha + light) / max(alpha, 1e-3);
    alpha = clamp(alpha + dot(light, vec3(0.5)), 0.0, 1.0); // palette-guard: not a colour
    color = min(color, vec3(6.0)); // palette-guard: not a colour
    if (vKind < 0.0) {
      // A flake: soft lobes round it, white, and under them the drop it melts to.
      float ice = smoothstep(0.0, 0.7, -vKind);
      float turn = atan(vUp.y, vUp.x);
      float flake = 1.0 - smoothstep(0.4, 1.0, d * (1.1 + 0.13 * cos(5.0 * turn + 1.0) + 0.1 * cos(3.0 * turn)));
      color = mix(color, uGleam, ice);
      alpha = mix(alpha, 0.92 * flake, ice);
    }
    alpha *= inside * vEnds.x;
  }
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(color, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** How many lamps outside the drops catch the light of at once. */
export const DROP_LIGHTS = 4;

export interface DropUniforms {
  readonly [name: string]: IUniform;
  readonly uBright: IUniform<Color>;
  readonly uDark: IUniform<Color>;
  readonly uGleam: IUniform<Color>;
  /** One pixel on the glass (m). */
  readonly uPixel: IUniform<Vector2>;
  /** A lamp's place on the glass, its strength and how close it must be (m²). */
  readonly uLights: IUniform<Vector4[]>;
  readonly uLightColours: IUniform<Color[]>;
}

export class GlassDrops {
  readonly mesh: Mesh;
  readonly uniforms: DropUniforms;
  private readonly rain: GlassRain;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly place: InstancedBufferAttribute;
  private readonly way: InstancedBufferAttribute;
  private readonly look: InstancedBufferAttribute;
  private readonly material: ShaderMaterial;

  constructor(rain: GlassRain, look: Look) {
    this.rain = rain;
    const room = rain.beads.r.length + rain.runners.r.length * (WAKE_POINTS + 1);
    const attribute = (): InstancedBufferAttribute => {
      const a = new InstancedBufferAttribute(new Float32Array(room * 4), 4);
      a.setUsage(DynamicDrawUsage);
      return a;
    };
    this.place = attribute();
    this.way = attribute();
    this.look = attribute();
    const square = new PlaneGeometry(2, 2);
    this.geometry.setIndex(square.getIndex());
    this.geometry.setAttribute('position', square.getAttribute('position'));
    this.geometry.setAttribute('uv', square.getAttribute('uv'));
    this.geometry.setAttribute('aPlace', this.place);
    this.geometry.setAttribute('aWay', this.way);
    this.geometry.setAttribute('aLook', this.look);
    this.geometry.instanceCount = 0;
    this.uniforms = {
      uBright: { value: new Color() },
      uDark: { value: new Color() },
      uGleam: { value: new Color() },
      uPixel: { value: new Vector2(0.003, 0) },
      uLights: { value: Array.from({ length: DROP_LIGHTS }, () => new Vector4(0, 0, 0, 1)) },
      uLightColours: { value: Array.from({ length: DROP_LIGHTS }, () => new Color()) },
    };
    this.material = new ShaderMaterial({
      name: 'glass-drops',
      uniforms: { ...look.uniforms, ...this.uniforms },
      defines: { LIGHTS: DROP_LIGHTS },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      // A wake's pieces turn either way.
      side: DoubleSide,
      depthWrite: false,
      ...GLASS_BLENDING,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = 'glass-drops';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = GLASS_DROPS_ORDER;
    this.mesh.position.z = -(CARRIAGE_WALL_LATERAL + WINDOW.wallThickness) - 0.004;
    makeAtOnce(this.mesh);
  }

  /** Write what is on the glass now, wakes first and the runners' heads last. Allocates nothing. */
  update(): void {
    const { rain, geometry } = this;
    this.mesh.visible = !rain.dry || !made(this.mesh);
    if (rain.dry) {
      geometry.instanceCount = 0;
      return;
    }
    const place = this.place.array as Float32Array;
    const way = this.way.array as Float32Array;
    const look = this.look.array as Float32Array;
    let n = this.wakes(place, way, look);
    const down = [Math.sin(rain.lean), -Math.cos(rain.lean)] as const;
    const { beads, runners } = rain;
    for (let i = 0; i < beads.r.length; i++) {
      const r = beads.r[i]!;
      if (r <= 0) continue;
      // The bigger, the more it hangs from its place.
      const hang = 1 + D.hang * Math.min(Math.max((r - 0.007) / 0.011, 0), 1);
      put(place, n, beads.x[i]!, beads.y[i]!, r, hang);
      put(way, n, down[0], down[1], 0, 0);
      put(look, n, 1, 0, 0, -beads.ice[i]!);
      n++;
    }
    for (let i = 0; i < runners.r.length; i++) {
      const r = runners.r[i]!;
      if (r <= 0) continue;
      const [vx, vy] = [runners.vx[i]!, runners.vy[i]!];
      const v = Math.hypot(vx, vy);
      const [dx, dy] = v > 0.01 ? [vx / v, vy / v] : down;
      put(place, n, runners.x[i]! + vx * rain.left, runners.y[i]! + vy * rain.left, r, 1.5 + Math.min(v * 2.2, 1));
      put(way, n, dx, dy, 0, 0);
      put(look, n, 1, 1, 0, 0);
      n++;
    }
    geometry.instanceCount = n;
    for (const a of [this.place, this.way, this.look]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * 4);
      a.needsUpdate = true;
    }
  }

  /** The wakes, piece by piece: each shares its ends' sides with the next, so none overlaps or gapes. */
  private wakes(place: Float32Array, way: Float32Array, look: Float32Array): number {
    const { runners, wake, left } = this.rain;
    const { x, y, age, w } = wake;
    let n = 0;
    for (let i = 0; i < runners.r.length; i++) {
      const from = i * WAKE_POINTS;
      const runs = runners.r[i]! > 0;
      // The first point is the runner itself while it runs.
      let ax = runs ? runners.x[i]! + runners.vx[i]! * left : x[from]!;
      let ay = runs ? runners.y[i]! + runners.vy[i]! * left : y[from]!;
      let [sx, sy, faded] = [0, 0, 1];
      let first = true;
      for (let k = runs ? from : from + 1; k < from + WAKE_POINTS; k++) {
        if (age[k]! < 0 || (first && !runs && age[from]! < 0)) break;
        const [bx, by] = [x[k]!, y[k]!];
        let [dx, dy] = [ax - bx, ay - by];
        const last = k + 1 >= from + WAKE_POINTS || age[k + 1]! < 0;
        if (first) {
          const len = Math.hypot(dx, dy) || 1;
          const half = (runs ? runners.r[i]! : w[from]!) * D.wake.wide;
          [sx, sy] = [(-dy / len) * half, (dx / len) * half];
          faded = runs ? 1 : fade(age[from]! + left);
          first = false;
        }
        if (!last) {
          dx = ax - x[k + 1]!;
          dy = ay - y[k + 1]!;
        }
        const len = Math.hypot(dx, dy) || 1;
        const gone = fade(age[k]! + left);
        const half = w[k]! * D.wake.wide * (0.35 + 0.65 * gone);
        const [tx, ty] = [(-dy / len) * half, (dx / len) * half];
        if (faded > 0) {
          put(place, n, ax, ay, bx, by);
          put(way, n, sx, sy, tx, ty);
          put(look, n, faded, gone, 0, 1);
          n++;
        }
        [ax, ay, sx, sy, faded] = [bx, by, tx, ty, gone];
      }
    }
    return n;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** The drops lie under the glass's tint (0) and its reflection (1), over all that blends outside. */
export const GLASS_DROPS_ORDER = -0.01;

/** How much of a wake is left at an age (s). */
function fade(age: number): number {
  const t = Math.min(Math.max(1 - age / D.wake.s, 0), 1);
  return t * (2 - t);
}

function put(out: Float32Array, i: number, a: number, b: number, c: number, d: number): void {
  const o = i * 4;
  out[o] = a;
  out[o + 1] = b;
  out[o + 2] = c;
  out[o + 3] = d;
}
