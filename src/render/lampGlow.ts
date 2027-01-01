import { AddEquation, CustomBlending, DstColorFactor, OneFactor, PlaneGeometry, ShaderMaterial, ZeroFactor, type IUniform } from 'three';
import { CAMERA_HEIGHT } from '../config';
import { SNOW_LIES } from '../materials';
import { FIREWORK_LIGHTS, LAMP_LIGHTS, type FireworkLight, type LampLight } from '../palette';
import { Color } from 'three';
import { surfaceEnvSpecular, type Look } from './surface';
import { ALL_WAYS, WATER_LAMP, WAYS } from './waterLamps';

/*
 * The light a lamp casts, painted (#139): one program for every pool, halo and streak, the tunnel
 * lamps' among them. No surface is told of a lamp; its light is laid over what is already drawn, a
 * square an instance.
 *
 * - A tunnel's pool (render/tunnelLayers.ts): a plain instance, added over the lining.
 * - A lamp's (render/lamps.ts), whose instance matrix holds no placement but its numbers
 *   ({@link writeGlow}): what shape its light has, its colour, the moment it comes on as the hour's
 *   `lampsOn` rises, its size and place, and the box outside which it does not fall.
 *
 * A pool multiplies what it lies on (its blending: the canvas's colour times the light, added to
 * it), so the road, the grass and a platform's tiles come up in their own colours; a halo and a
 * streak are light itself, and are added.
 */

/** The shapes of a lamp's light: on the ground, on a wall, round the lamp, down the water, the train's own through its windows, and on ground wet by the rain; a firework's star with its tail; a lit window far off, itself; the dashes a lamp's light breaks into on the sea; and the upright strokes it is drawn out in by still water. */
export const GLOW = { pool: 1, wall: 2, halo: 3, streak: 4, train: 5, wet: 6, spark: 7, pane: 8, dashes: 9, strokes: 10 } as const;
export type GlowShape = (typeof GLOW)[keyof typeof GLOW];
type Light = LampLight | FireworkLight;
const LIGHTS: Readonly<Record<Light, number>> = { ...LAMP_LIGHTS, ...FIREWORK_LIGHTS };
const COLOURS = Object.keys(LIGHTS) as Light[];
const TAG = 16;
/** The hour's lampsOn over which the lamps' night comes: none of it at dusk, nor at a rainy one, whose lamps are on early. */
const NIGHT_FROM = [0.75, 0.95] as const;
/** By night a pool is this much wider than at dusk, and in its middle this strong: darker as the ground is, it would burn out. */
const NIGHT_POOL = { wider: 0.25, strong: 0.88 } as const;
/** The rows a stroke breaks into: so many for the tangent it is high by, no fewer and no more than these. */
const STROKE_ROWS = { perTan: 85, least: 2.4, most: 12 } as const;
/** A stroke's water is written as its height over this far down (m), so that the number is above 0 as every light's size is. */
const DATUM_M = 100;
const f = (x: number): string => x.toFixed(3);

export interface Glow {
  shape: GlowShape;
  light: LampLight | FireworkLight;
  /** When it comes on (0–1, as the hour's lampsOn passes it); below 0 always. */
  moment: number;
  /** Its middle (chunk-local; z = −lateral), and for a streak the lamp's own place. */
  x: number;
  y: number;
  z: number;
  /** Its half width and half length or height (m). */
  w: number;
  h: number;
  strength: number;
  /** Where it may fall: x0, x1, z0, z1 (chunk-local); null for anywhere. */
  clip: readonly [number, number, number, number] | null;
  /** How high the water or the wet ground lies it is mirrored in (m); 0 by default. */
  ground?: number;
  /** For strokes, how this one is torn (0–1): below a half in one strand, from there in two, a window's panes; 1 more breaks it twice as fine. */
  torn?: number;
  /** For strokes, how high their water lies at its near and its far edge (m; `ground` for both by default), and the ways the lamp is seen by (render/waterLamps.ts, openWays; all by default). */
  level?: readonly [near: number, far: number] | null;
  ways?: number;
  /** There by night alone and not yet at dusk, or at dusk and no more by night. */
  only?: 'night' | 'dusk' | null;
}

/**
 * The square a lamp's light is drawn on, whose round fall ends inside it: the shader lays it out by its `uv` and the
 * light's numbers, so its points all stand at the lamp itself. A light has no body: a ray meets none, and no box round it grows.
 */
export function createGlowSquare(): PlaneGeometry {
  const square = new PlaneGeometry(2, 2);
  square.getAttribute('position').array.fill(0);
  return square;
}

/** Which of a light's sixteen numbers its strength is. */
export const GLOW_STRENGTH = 8;

/** Write a light as instance `i`'s sixteen numbers. */
export function writeGlow(out: Float32Array, i: number, g: Glow): void {
  const o = i * 16;
  out[o] = g.w;
  out[o + 1] = g.h;
  out[o + 2] = g.moment;
  out[o + 3] = g.shape * TAG + COLOURS.indexOf(g.light);
  const c = g.clip;
  out[o + 4] = c ? c[0] : -1e6;
  out[o + 5] = c ? c[1] : 1e6;
  out[o + 6] = c ? c[2] : -1e6;
  out[o + 7] = c ? c[3] : 1e6;
  out[o + GLOW_STRENGTH] = g.strength;
  out[o + 9] = g.ground ?? 0;
  out[o + 10] = g.torn ?? 0;
  out[o + 11] = g.only === 'night' ? 1 : g.only === 'dusk' ? -1 : 0;
  out[o + 12] = g.x;
  out[o + 13] = g.y;
  out[o + 14] = g.z;
  out[o + 15] = 1;
  if (g.shape !== GLOW.strokes) return;
  out[o + 1] = DATUM_M + (g.level?.[0] ?? g.ground ?? 0);
  out[o + 11] = g.level?.[1] ?? g.ground ?? 0;
  out[o + 15] = g.ways ?? ALL_WAYS;
}

/** The shape and the light an instance's fourth number holds ({@link writeGlow}). */
export const glowShape = (tag: number): number => Math.floor(tag / TAG);
export const glowLight = (tag: number): Light => COLOURS[tag % TAG]!;

const GLOW_VERTEX = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uLampLights[${COLOURS.length}];
uniform float uLampsOn;
uniform float uLampPool;
uniform float uWet;
uniform float uSnow;
// For light that brings up what it falls on (1): over the light that lies there already.
uniform float uLampOver;
uniform vec3 uShadowTint;
uniform vec3 uAmbient;
varying vec2 vUv;
varying vec2 vWall;
flat varying vec3 vLight;
flat varying float vShape;
flat varying vec4 vClip;

void main() {
  vUv = uv;
  float tag = instanceMatrix[0].w;
  if (tag < 0.5) {
    vec4 local = instanceMatrix * vec4(position, 1.0);
    vWall = local.xy;
    vLight = uColor;
    vShape = 0.0;
    vClip = vec4(0.0);
    gl_Position = projectionMatrix * modelViewMatrix * local;
    return;
  }
  float shape = floor(tag / ${TAG}.0);
  vec2 q = uv * 2.0 - 1.0;
  vec2 size = instanceMatrix[0].xy;
  float moment = instanceMatrix[0].z;
  // A lamp not lit is no size at all: nothing of it is drawn.
  float on = moment < 0.0 ? 1.0 : smoothstep(moment, moment + 0.02, uLampsOn);
  float power = on * uLampPool * instanceMatrix[2].x;
  // As dusk ends: the lamps are what one sees the ground by, and still water draws them out in strokes.
  float night = smoothstep(${NIGHT_FROM[0].toFixed(2)}, ${NIGHT_FROM[1].toFixed(2)}, uLampsOn);
  if (shape < 9.5 && instanceMatrix[2].w != 0.0) power *= instanceMatrix[2].w > 0.0 ? night : 1.0 - night;
  // Its pools are wider then.
  if (shape < 1.5) {
    power *= mix(1.0, ${f(NIGHT_POOL.strong)}, night);
    size *= 1.0 + ${f(NIGHT_POOL.wider)} * night;
  }
  if (shape > 5.5 && shape < 6.5) power *= uWet;
  // Snow is light already where it lies: as much again over it would burn it out.
  if (uSnow > 0.0 && (shape < 1.5 || (shape > 4.5 && shape < 5.5))) power *= shape < 1.5 ? ${f(SNOW_LIES.lamps)} : ${f(0.5 * SNOW_LIES.lamps)};
  vec3 at = instanceMatrix[3].xyz;
  // The eye, in the slot's frame (which mirrors the line: World.ts).
  vec3 eye = (cameraPosition - modelMatrix[3].xyz) / vec3(modelMatrix[0].x, modelMatrix[1].y, modelMatrix[2].z);
  vec3 local;
  float rows = 1.0;
  if (shape < 1.5) local = at + vec3(q.x * size.x, 0.0, -q.y * size.y);
  else if (shape < 3.5 || (shape > 7.5 && shape < 8.5)) local = at + vec3(q * size, 0.0);
  else if (shape > 6.5 && shape < 7.5) {
    // A star and the tail behind it, a ribbon turned to the eye: the clip's numbers are the way back to the tail's end.
    vec3 back = instanceMatrix[1].xyz;
    float reach = length(back);
    // A star at rest is round: any axis does.
    vec3 axis = reach > 0.01 ? back / reach : normalize(modelMatrix[1].xyz);
    vec3 aside = normalize(cross(axis, at - eye));
    local = at + aside * (q.x * size.x) + axis * mix(reach, -size.x, uv.y);
    // Where along the ribbon the star itself is, for its round head.
    vUv.y = mix(-reach, size.x, uv.y) / size.x;
  } else if (shape > 9.5) {
    // On still water, straight under the lamp from the eye: from by its foot in to below the place it is mirrored at, as wide on screen as the lamp.
    vec2 to = at.xz - eye.xz;
    float over = eye.y - instanceMatrix[2].y;
    float far = length(to);
    float mirrored = (at.y - instanceMatrix[2].y) / over + 1.0;
    // On screen the way down goes by one over the distance.
    float top = 1.0 + ${f(WATER_LAMP.from)} * (mirrored - 1.0);
    float bottom = mirrored * (1.0 + ${f(WATER_LAMP.reach)} * (1.0 + ${f(WATER_LAMP.wet)} * uWet));
    // The water's plane, from its near edge to its far one, and no more of the stroke than lies on it.
    vec2 edge = (instanceMatrix[1].wz - eye.z) / to.y;
    float near = instanceMatrix[0].y - ${f(DATUM_M)};
    float rise = (instanceMatrix[2].w - near) / (edge.y - edge.x);
    float above = eye.y - near + rise * edge.x;
    float down = clamp(mix(top, bottom, 1.0 - uv.y), (above / edge.y - rise) / over, (above / edge.x - rise) / over);
    vUv.y = (bottom - down) / (bottom - top);
    float along = above / (over * down + rise);
    // Never narrower than a pixel, and as much fainter for that.
    float wide = max(1.0, 0.0016 * far / (projectionMatrix[0].x * size.x));
    vec2 p = eye.xz + to * along + vec2(q.x * size.x * wide * along, 0.0);
    local = vec3(p.x, eye.y - over * down * along + 0.03, p.y);
    // From where something nearer hides the lamp its light is not in the water either: each way it is seen by a bit, and one passes into the next.
    float way = clamp((eye.x - at.x) / (eye.z - at.z) * ${f(1 / WAYS.step)} + ${f((WAYS.count - 1) / 2)}, 0.0, ${f(WAYS.count - 1.001)});
    int open = int(instanceMatrix[3].w) >> int(way);
    power *= night / wide * mix(float(open & 1), float((open >> 1) & 1), smoothstep(0.0, 1.0, fract(way)));
    rows = clamp(${f(STROKE_ROWS.perTan)} * over * (bottom - top) / (eye.z - at.z), ${f(STROKE_ROWS.least)}, ${f(STROKE_ROWS.most)}) * (1.0 + 0.35 * uWet);
  } else if (shape < 4.5 || shape > 5.5) {
    // Mirrored in the water at the foot of the slot (y = 0), or in wet ground at its height: the point where the eye sees the lamp, drawn out towards the eye.
    vec2 to = eye.xz - at.xz;
    float ground = instanceMatrix[2].y;
    vec2 mid = at.xz + to * ((at.y - ground) / (at.y + eye.y - 2.0 * ground));
    vec2 d = normalize(to);
    vec2 p = mid + d * (-q.y * size.y) + vec2(d.y, -d.x) * (q.x * size.x);
    local = vec3(p.x, ground + 0.03, p.y);
  } else {
    // Along the train, out to the ends of its own ground and no farther: every slot in view lays one down.
    // From a higher bank it falls farther out, wider and weaker.
    float reach = 1.0 + max(eye.y - ${CAMERA_HEIGHT.toFixed(3)}, 0.0) * 0.2;
    local = vec3(clamp(eye.x + q.x * size.x, instanceMatrix[1].x, instanceMatrix[1].y), at.y, (at.z - q.y * size.y) * reach);
    power /= sqrt(reach);
    q.x = (local.x - eye.x) / size.x;
    vUv = q * 0.5 + 0.5;
  }
  if (power <= 0.0) local = at;
  vWall = shape > 4.5 && shape < 5.5 ? vec2(local.x - eye.x, local.z) : local.xz;
  vLight = uLampLights[int(mod(tag, ${TAG}.0) + 0.5)] * power;
  // What is drawn is the surface's own colour in the shade's light: by the lamp's, over that.
  vec3 shade = uShadowTint + uAmbient;
  // The night's shade is poor in red, but the ground in it is not by as much: measured by that a lamp's light on it would be a red.
  shade.r = mix(shade.r, max(shade.r, 0.52 * shade.g), night);
  vLight /= mix(vec3(1.0), shade, uLampOver);
  if (uSnow > 0.0 && (shape < 1.5 || (shape > 4.5 && shape < 5.5))) {
    // Snow by night is blue itself, and a warm lamp on it a rose: what blue there is in such a light stays out, and it turns to gold.
    vec3 own = uLampLights[int(mod(tag, ${TAG}.0) + 0.5)];
    float warm = clamp(2.2 * (own.r - own.b), 0.0, 1.0) * (shape < 1.5 ? 1.0 : ${f(SNOW_LIES.train)});
    vLight.gb *= vec2(1.0 + ${f(SNOW_LIES.gold)} * warm, 1.0 - warm);
  }
  vShape = shape;
  vClip = instanceMatrix[1];
  gl_Position = projectionMatrix * modelViewMatrix * vec4(local, 1.0);
  if (shape > 9.5) {
    // Its square is laid out on screen, not on the water: its uv undoes the perspective.
    vShape += 0.9 * fract(instanceMatrix[2].z) + floor(instanceMatrix[2].z);
    vUv *= gl_Position.w;
    // It is on its own water already, but for that's ends; how many rows it has goes where its place across the line would.
    vWall.y = rows * (1.0 + floor(instanceMatrix[2].z));
    vClip.zw = vec2(-1.0, 1e6);
  }
}
`;

const GLOW_FRAGMENT = /* glsl */ `
uniform float uLampCap;
uniform float uLampOver;
uniform float uWet;
varying vec2 vUv;
varying vec2 vWall;
flat varying vec3 vLight;
flat varying float vShape;
flat varying vec4 vClip;

// Folded waves, 0 to 1, rounded at their turns: uneven enough for concrete, and far cheaper than noise.
vec2 folds(vec2 p) {
  vec2 w = abs(fract(p) - 0.5) * 2.0;
  return w * w * (3.0 - 2.0 * w);
}

void main() {
  vec2 q = (vShape > 9.5 ? vUv * gl_FragCoord.w : vUv) * 2.0 - 1.0;
  float rr = dot(q, q);
  float level;
  if (vShape < 0.5) {
    // A tunnel's lining. The concrete: broad stains, longer down the wall than along it, and its coarse grain.
    vec2 broad = folds(vWall * vec2(1.13, 0.61) + vWall.yx * vec2(0.37, 0.29));
    vec2 fine = abs(fract(mat2(5.3, 3.1, -3.7, 6.1) * vWall + 0.8 * broad.yx) - 0.5);
    float stain = 0.6 * broad.x + 0.4 * broad.y;
    // The stains bend the pool's edge a little, so no ellipse shows. Falling off by powers, it meets the
    // disc's edge at nothing.
    float e = max(1.0 - rr * (0.9 + 0.2 * stain), 0.0);
    float e3 = e * e * e;
    level = e3 * (0.48 + 0.72 * e3 * e3) * (0.78 + 0.3 * stain + 0.4 * fine.x * fine.y);
  } else {
    // The light ends inside its square.
    float e = max(1.0 - rr * 1.08, 0.0);
    if (vShape < 2.5) {
      // A pool: a bright middle in a wide, soft fall.
      level = e * e * (0.35 + 0.65 * e * e);
    } else if (vShape < 3.5) {
      // A halo: the lamp itself, and a glow that lies close about it.
      float e4 = e * e * e * e;
      level = 0.14 * e * e + 0.55 * e4 * e4 + 5.0 * smoothstep(0.984, 0.996, e);
    } else if (vShape < 4.5) {
      // A streak: broken across by the ripples, more so towards its ends.
      float across = max(1.0 - q.x * q.x * 1.3, 0.0);
      float ripple = abs(fract(vWall.y * 1.7 + 0.35 * sin(vWall.x * 2.3 + vWall.y)) - 0.5) * 2.0;
      // Far out, where a pixel holds several, what they come to together.
      ripple = mix(ripple, 0.55, smoothstep(0.35, 1.0, fwidth(vWall.y) * 1.7));
      level = across * across * e * smoothstep(0.75 * abs(q.y), 0.75 * abs(q.y) + 0.35, ripple + 0.1);
    } else if (vShape > 9.5) {
      // In still water: a lamp drawn out downwards, whole and as wide as it is near the bank, farther down broken by the ripples into short
      // strokes, each a little aside of the last, thinner and fainter. They hang on the lamp, so they stand still with it.
      float torn = fract(vShape) * ${(1 / 0.9).toFixed(4)};
      float down = 0.5 - 0.5 * q.y;
      // A window's two panes, or one lamp: each strand torn its own way.
      float two = step(0.5, torn);
      float strand = two * step(0.0, q.x);
      float x = mix(q.x, (abs(q.x) - 0.46) * 2.0, two);
      // The ripples lean and bend a little across it, no two as wide.
      float row = (down + 0.035 * sin(14.0 * down + 40.0 * torn)) * vWall.y + 0.4 * torn + 0.37 * strand + (torn - 0.5) * 0.5 * x + 0.12 * x * x;
      float n = floor(row);
      vec3 h = fract(sin((n + 31.0 * torn + 5.0 * strand) * vec3(12.9898, 78.233, 39.425)) * 43758.5453); // palette-guard: not a colour
      float loose = smoothstep(0.12, 0.6, down);
      x -= (0.2 + 0.9 * down) * loose * (h.x - 0.5);
      float wide = mix(0.8, 0.42, down) * mix(1.0, 0.5 + 0.75 * h.y, loose);
      float soft = clamp(fwidth(q.x) * mix(1.0, 2.0, two), 0.35, 0.9);
      float body = 1.0 - smoothstep(wide - 0.5 * soft, wide + 0.5 * soft, abs(x));
      // The dark ripples between them, wider farther down; where a pixel holds a whole one, what they come to together.
      float px = fwidth(row);
      float gap = mix(0.1, 0.5, down) * (0.4 + 1.2 * h.z) * (1.0 + 0.4 * uWet) * smoothstep(0.22, 0.42, down);
      // They taper to their ends.
      float lit = smoothstep(gap - 0.25 - px, gap + 0.3 + px, 1.0 - abs(row - n - 0.5) * (2.0 + 0.4 * abs(x)));
      lit = mix(1.0, lit, smoothstep(0.18, 0.34, down));
      lit = mix(lit, 1.0 - gap, smoothstep(0.4, 1.0, px));
      level = body * lit * smoothstep(0.0, 0.12, down) * (1.0 - down) * (1.15 - 0.4 * down);
    } else if (vShape > 8.5) {
      // On the sea: level dashes, a row to every few metres and longer rows farther out, so that each keeps its height on screen; close together about the
      // place it is mirrored at, fewer and fainter away from it, up to the lamp's own foot.
      float row = log2(max(-vWall.y, 1.0)) * 13.0;
      float n = floor(row);
      vec3 h = fract(sin(n * vec3(12.9898, 78.233, 39.425)) * 43758.5453); // palette-guard: not a colour
      float away = abs(q.y);
      float wide = (0.22 + 0.5 * h.y) * (1.0 - 0.5 * away);
      float body = 1.0 - smoothstep(wide - 0.12, wide + 0.06, abs(q.x - 0.9 * (h.x - 0.5)));
      float soft = clamp(fwidth(row), 0.05, 0.9);
      float thick = 0.16 + 0.14 * h.x;
      body *= (1.0 - smoothstep(thick - 0.5 * soft, thick + 0.5 * soft, abs(row - n - 0.5))) * min(2.0 * thick / soft, 1.0);
      level = 1.25 * body * step(h.z, 1.05 - 0.75 * smoothstep(0.1, 0.8, away)) * (1.0 - 0.8 * smoothstep(0.0, 0.75, away)) * (1.0 - smoothstep(0.85, 1.0, away));
    } else if (vShape > 7.5) {
      // A window far off: its pane, with a bar down its middle, and a little of its light about it.
      vec2 px = max(fwidth(q), 1e-4);
      vec2 in_ = clamp((0.5 - abs(q)) / px + 0.5, 0.0, 1.0);
      float bar = 1.0 - 0.5 * clamp(1.0 - abs(q.x) / max(0.06, px.x), 0.0, 1.0);
      level = in_.x * in_.y * (0.8 + 0.2 * q.y) * bar + 0.09 * e * e;
    } else if (vShape > 6.5) {
      // A star, and its tail thinning out behind it. Along it 0 is the star and its half width the measure, the tail before it.
      float across = max(1.0 - q.x * q.x, 0.0);
      float head = max(1.0 - q.x * q.x - vUv.y * vUv.y, 0.0);
      float tail = vUv.y < 0.0 ? 1.0 / (1.0 + 0.16 * vUv.y * vUv.y) : 0.0;
      level = head * head * 1.6 + across * across * tail * 0.4;
    } else if (vShape > 5.5) {
      // On wet ground: a soft streak, whole where water stands and dull between.
      float across = max(1.0 - q.x * q.x, 0.0);
      float lying = 0.5 + 0.25 * sin(1.9 * vWall.x + 1.7 * sin(1.3 * vWall.y)) + 0.25 * sin(4.3 * vWall.y);
      level = across * across * e * (0.35 + 0.65 * smoothstep(0.35, 0.5, lying));
    } else {
      // The train's windows, one after another along it, thrown out on the ground: blurred the more the farther out.
      float far = 0.5 + 0.5 * q.y;
      float blur = mix(0.05, 0.16, far);
      float along = abs(fract(vWall.x / 4.6 + 0.5) - 0.5) * 2.0;
      level = (1.0 - smoothstep(0.56 - blur, 0.56 + blur, along)) * smoothstep(0.0, 0.16, far) * (1.0 - smoothstep(0.45, 1.0, far)) * smoothstep(0.0, 0.3, 1.0 - q.x * q.x);
    }
    vec4 inside = vec4(vWall.x - vClip.x, vClip.y - vWall.x, vWall.y - vClip.z, vClip.w - vWall.y);
    level *= vShape > 8.5 || (vShape > 1.5 && vShape < 4.5) || (vShape > 5.5 && vShape < 6.5) ? step(0.0, min(min(inside.x, inside.y), min(inside.z, inside.w))) : 1.0;
    if (level <= 0.0) discard;
  }
  vec3 light = vLight * level;
  if (vShape > 0.5 && uLampCap > 0.0) {
    // Low's canvas adds and multiplies colours as they are shown, not as light: a pool brings the
    // ground up by as much as the light would look, and a halo falls off as fast as it does in light.
    // It holds no more than white, so a light past it keeps its hue.
    // (1 + light)^(1 / 2.2), without a power a channel and pixel.
    if (uLampOver > 0.0) light = sqrt(1.0 + light) * (1.0 - 0.0455 * light / (1.0 + 0.5 * light)) - 1.0;
    light /= max(1.0, max(light.r, max(light.g, light.b)));
    // As sRGB shows light^2.2: itself, but for a softer foot.
    gl_FragColor = vec4(light * light * light / (light * light + 0.0035), 1.0);
    return;
  }
  gl_FragColor = vec4(light, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const lights = COLOURS.map((name) => new Color(LIGHTS[name]));

/** A material of the glow's one program: `over` multiplies what it falls on, else the light is added. */
export function createGlowMaterial(look: Look, color: number, blending: Partial<ShaderMaterial>, over = false): ShaderMaterial {
  const { uWet, uSnow, uLampsOn, uLampPool, uShadowTint, uAmbient } = look.uniforms;
  return new ShaderMaterial({
    name: 'tunnel-lamp-glow',
    uniforms: { uColor: { value: new Color(color) }, uLampLights: { value: lights }, uWet, uSnow, uLampsOn, uLampPool, uShadowTint, uAmbient, uLampOver: { value: over ? 1 : 0 }, uLampCap: { value: 0 } } as Record<string, IUniform>,
    vertexShader: GLOW_VERTEX,
    fragmentShader: GLOW_FRAGMENT,
    transparent: true,
    depthWrite: false,
    // Light added to the canvas on Low: what it falls on is graded (post/grade.ts), and grading
    // this too would add the grade's lift where there is no light.
    toneMapped: false,
    ...blending,
  });
}

/** The ink in the target's alpha (render/post/edges.ts) stays as it is under a lamp's light. */
const LIGHT = { blending: CustomBlending, blendEquation: AddEquation, blendDst: OneFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor } as const;
/** Light that brings up what it falls on in its own colours. */
export const POOL_BLENDING = { ...LIGHT, blendSrc: DstColorFactor } as const;
/** Light seen itself. */
export const HALO_BLENDING = { ...LIGHT, blendSrc: OneFactor } as const;

/** Follow the preset: on Low's canvas a light may not pass white (each frame, cheaply). */
export function capGlow(look: Look, material: ShaderMaterial): void {
  material.uniforms.uLampCap!.value = surfaceEnvSpecular(look) ? 0 : 1;
}
