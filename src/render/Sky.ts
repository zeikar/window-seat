import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Sphere,
  SphereGeometry,
  Vector3,
  type Camera,
  type IUniform,
  type Object3D,
  type PerspectiveCamera,
  type Vector2,
  type Vector4,
  type WebGLRenderer,
} from 'three';
import {
  BAKE_SEED,
  CLOUD_CLOSE_OVER,
  CLOUD_GONE_BY,
  RAIN_GAP,
  RAIN_LANES,
  RAIN_STRETCH,
  CLOUD_DISTANCE_M,
  CLOUD_HAZE,
  CLOUD_LANES,
  CLOUD_LIGHT_BODY,
  CLOUD_LIGHT_EDGE,
  CLOUD_ROSE,
  CLOUD_LIGHT_TOP,
  CLOUD_SHADOW,
  CLOUD_SUN_CLEARANCE_DEG,
  SUN_DISC_RADIUS_DEG,
  CLOUD_SUN_EASE_DEG,
  CLOUD_SUN_FADE_DEG,
  CLOUD_SUN_HAZE,
  SKY_RADIUS_M,
  STREAK_COMES_OVER,
  STREAK_FAN,
  STREAK_SUN_FADE_DEG,
  SUN_LIMB_DARKENING,
  type CloudLane,
} from '../config';
import { atmosphereUniforms, SKY_VIEW_GLSL } from './atmosphere/luts';
import type { BakedTextures } from './bake';
import { GAP_SKY } from '../materials';
import { GAP_GLSL } from './atmosphere/rainAir';
import { CLOUD_PLACE_SIZE, CLOUD_SUN_UP_DEG, CloudField, GAP_LANE, SKY_LANES } from './cloudField';
import { CLOUD_ATLAS_HEIGHT, CLOUD_ATLAS_WIDTH, CLOUD_COLUMNS, CLOUD_LIGHT_RANGE, CLOUD_TEXELS_PER_DEG, CLOUD_TILES, FIRST_SHRED, FIRST_STREAK, snugClouds, STREAK_STRETCH, trimClouds, type CloudAtlas } from './cloudPaint';
import { drawAlone } from './light/drawAlone';
import { LOOK_UNIFORMS_GLSL, type Look } from './toon';
import { STARS_GLSL } from './stars';
import { cloudMirrorUniforms, mirrorClouds, type CloudMirrorUniforms } from './water/cloudMirror';
import { SKY_COLOR_GLSL, skyColorUniforms } from './worldMaterials';

// The sky (#134): a dome showing the painted gradient (atmosphere/: the palette's few colours, in
// its sky-view table) with a limb-darkened sun disc in HDR, and the clouds before it, painted once
// as masses of light (cloudPaint.ts) and coloured here by the hour's palette. They stand along
// lanes that slide slowly past (cloudField.ts). Both follow the camera, so the sky stays at
// infinity. The sky light (light/ibl.ts) captures it into a cube ({@link Sky.capture}).
//
// Every preset draws the same sky: one instanced draw, one texture.

const DEG = Math.PI / 180;

const DOME_VERTEX = /* glsl */ `
varying vec3 vDir;

void main() {
#ifdef OUTPUT_DITHER
  // Low's one triangle over the whole view (domeGeometry): the way its corners are looked in,
  // out of the lens, shift and all. It runs straight between them, and each pixel makes it unit.
  vDir = transpose(mat3(modelViewMatrix)) * vec3((position.xy + projectionMatrix[2].xy) / vec2(projectionMatrix[0][0], projectionMatrix[1][1]), -1.0);
  gl_Position = vec4(position.xy, 0.0, 1.0);
#else
  // The view direction, unit at the vertices: across a facet it is within a percent of unit,
  // which the sky's lookup allows (it normalises the azimuth itself), so no pixel normalises it.
  vDir = position * ${(1 / SKY_RADIUS_M).toExponential(8)};
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
#endif
  // Depth pinned just short of the far plane, as for the clouds: the dome is drawn after the
  // opaque scene, and only where nothing else is.
  gl_Position.z = gl_Position.w * 0.999999;
}
`;

/** How far out from the disc the moon's glow lies: as a difference of cosines, and in the disc's radii. */
const MOON_GLOW_COS = 0.01;
const MOON_GLOW_REACH = Math.sqrt(1 + MOON_GLOW_COS / (1 - Math.cos(SUN_DISC_RADIUS_DEG * DEG)));

const DOME_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
${SKY_COLOR_GLSL}
uniform vec3 uSunDiscRadiance;
uniform float uSunDiscCos;
uniform float uStars;
uniform float uMoon;
uniform float uDiscOut;
varying vec3 vDir;

${STARS_GLSL}

// How deep in one of the moon's seas a place on its disc lies (0–1): a few round ones run together.
float moonSeas(vec2 p) {
  float s = 0.0;
  s += 1.0 - smoothstep(0.1, 0.42, length((p - vec2(-0.3, 0.32)) * vec2(1.0, 1.15)));
  s += 1.0 - smoothstep(0.08, 0.34, length(p - vec2(0.24, 0.36)));
  s += 1.0 - smoothstep(0.06, 0.32, length((p - vec2(0.44, 0.02)) * vec2(1.0, 0.85)));
  s += 1.0 - smoothstep(0.1, 0.46, length((p - vec2(-0.52, -0.1)) * vec2(1.3, 0.8)));
  s += 0.7 * (1.0 - smoothstep(0.05, 0.26, length(p - vec2(-0.16, -0.36))));
  return min(s, 1.0);
}

void main() {
#ifdef OUTPUT_DITHER
  vec3 dir = normalize(vDir);
#else
  vec3 dir = vDir;
#endif
  // The painted sky (below the horizon, the painted ground haze), read from the sky-view table.
  vec3 color = skyColor(dir);
  if (uStars > 0.0) {
    color += uStars * stars(dir);
    // Dusk's sky is too light for it.
    if (uStars > 0.5) color += (2.0 * uStars - 1.0) * milkyWay(dir);
  }

  // The sun's disc in HDR, limb-darkened (cooler and dimmer towards its edge), with a soft rim.
  // Found from the interpolated direction with a margin, then measured on the unit one. Its
  // radiance clips every channel until #58's bloom spreads it (config.ts, SUN_DISC_RADIANCE), so
  // the limb darkening shows only then.
  if (dot(dir, uSunDir) > uSunDiscCos - ${MOON_GLOW_COS.toFixed(3)}) {
    float cosSun = dot(normalize(vDir), uSunDir);
    float x = sqrt(max(1.0 - cosSun, 0.0) / (1.0 - uSunDiscCos));
    vec3 limb = pow(vec3(sqrt(max(1.0 - x * x, 0.0))), vec3(${SUN_LIMB_DARKENING.join(', ')}));
    vec3 disc = uSunDiscRadiance * limb;
    if (uMoon > 0.0) {
      // The moon's (#139): its seas a shade darker, and a soft light about it.
      vec3 aside = normalize(vec3(-uSunDir.z, 0.0, uSunDir.x));
      vec3 off = normalize(vDir) - uSunDir;
      vec2 p = vec2(dot(off, aside), dot(off, cross(aside, uSunDir))) / sqrt(2.0 * (1.0 - uSunDiscCos));
      disc = mix(disc, uSunDiscRadiance * mix(vec3(1.0), vec3(0.5, 0.54, 0.6), moonSeas(p)), uMoon); // palette-guard: not a colour
      float halo = max(1.0 - x / ${MOON_GLOW_REACH.toFixed(2)}, 0.0);
      color += uSunDiscRadiance * (uMoon * uDiscOut) * (0.02 * halo * halo + 0.09 * halo * halo * halo * halo * halo * halo);
    }
    color = mix(color, disc, uDiscOut * (1.0 - smoothstep(0.85, 1.0, x)));
  }

  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #ifdef OUTPUT_DITHER
    // Dither in output space, so the gradient does not band in 8 bits. Drawn straight to the
    // canvas only: on the HDR path the final pass dithers the whole frame instead. Interleaved
    // gradient noise (Jimenez 2014) rather than the baked pattern: on SwiftShader a second
    // texture fetch on every sky pixel costs about 5% of the dome, and Low's sky must cost no
    // more than the painted dome's did.
    float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    gl_FragColor.rgb += (n - 0.5) / 255.0;
  #endif
}
`;

const LANES = SKY_LANES.length;

/** Where the gap in the rain's cloud takes its torn edges from: the inside of one tower's painting (its left, bottom, width and height in the atlas). */
const GAP_TILE = ((t) => [(t.x + 0.16 * t.width) / CLOUD_ATLAS_WIDTH, (t.y + 0.12 * t.height) / CLOUD_ATLAS_HEIGHT, (0.66 * t.width) / CLOUD_ATLAS_WIDTH, (0.5 * t.height) / CLOUD_ATLAS_HEIGHT])(CLOUD_TILES[4]!);

/** GLSL's smoothstep between two constants, without its division. */
const eased = (from: number, to: number, x: string): string => `eased((${x} - ${glsl(from)}) * ${glsl(1 / (to - from))})`;
const glsl = (x: number): string => {
  const y = Number(x.toPrecision(9));
  return Number.isInteger(y) ? y.toFixed(1) : String(y);
};
const EASED_GLSL = 'float eased(float t) { t = clamp(t, 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }';

const CLOUD_VERTEX = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
${SKY_VIEW_GLSL}
${EASED_GLSL}
// Per cloud (render/cloudField.ts): its place along its lane, its foot (deg), its size over the
// painted one (0 for none) and its lane; its tile's rectangle; its haze, opacity, tile and foot in the tile.
attribute vec4 aPlace;
attribute vec4 aTile;
attribute vec4 aLook;
uniform float uSlid[${LANES}];
uniform float uDiscOut;
// How low and how high each tile's cloud reaches at each edge of the strip (trimClouds).
uniform vec2 uTrim[${CLOUD_TILES.length * (CLOUD_COLUMNS + 1)}];
varying vec2 vUv;
// Degrees above the horizon, and above its own foot.
varying vec2 vUp;
// Haze at least, opacity, and 1 for what is thin and soft; for a rain cloud 2 and its tone.
varying vec3 vLook;
varying vec3 vAir;
varying vec3 vBurn;
varying vec3 vThin;

${GAP_GLSL}

void main() {
  if (aPlace.w < ${glsl(GAP_LANE + 0.5)}) {
    // The break in the rain's cloud (#304), and what falls from it before the sky: a piece of the view that stays where the window shows it. vUv is the place in it.
    vec4 gap = gapPlace(uGap.y);
    vUv = gap.xy + vec2((uv.x - 0.5) * ${glsl(2 * GAP_SKY.half)}, mix(${glsl(GAP_SKY.down)}, gap.w * ${glsl(GAP_SKY.over)}, uv.y) - (1.0 - uv.y) * gap.y);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(normalize(vec3(vUv, -1.0)) * ${CLOUD_DISTANCE_M.toFixed(1)}, 1.0);
    gl_Position.z = gl_Position.w * 0.999999;
    vLook = vec3(0.0, 0.0, 4.0); // palette-guard: not a colour
    return;
  }
  int tile = int(aLook.z);
  // The lanes that close the sky over (#189): there are none under a clear one, and behind a closed one none of its own.
  bool rain = aPlace.w > ${glsl(CLOUD_LANES.length - 0.5)} && aPlace.w < ${glsl(CLOUD_LANES.length + RAIN_LANES.length - 0.5)};
  if (rain ? uOvercast <= aLook.x : uOvercast >= ${glsl(CLOUD_GONE_BY[1])}) {
    gl_Position = vec4(2.0);
    return;
  }
  // The torn ones are there as far as the hour has them.
  bool torn = int(aPlace.w) == ${CLOUD_LANES.findIndex((lane) => lane.torn)};
  if (torn && uCloudTorn <= 0.0) {
    gl_Position = vec4(2.0);
    return;
  }
  float soft = rain || tile >= ${FIRST_SHRED} ? 1.0 : 0.0;
  // A season may have no heaps, and high streaks of its own in their place, each from its own moment on (#363).
  bool streaks = aPlace.w > ${glsl(CLOUD_LANES.length + RAIN_LANES.length - 0.5)};
  if ((soft < 0.5 && uCloudHeaps <= 0.0) || (streaks && uCloudStreaks.x <= aLook.x)) {
    gl_Position = vec4(2.0);
    return;
  }
  vec2 trim = uTrim[tile * ${CLOUD_COLUMNS + 1} + int(uv.x * ${CLOUD_COLUMNS}.0 + 0.5)];
  vec2 at = vec2(uv.x, mix(trim.x, trim.y, uv.y));
  // A piece of the sky's sphere, as many degrees wide and high as the cloud was painted.
  vec2 size = aTile.zw * vec2(${glsl(CLOUD_ATLAS_WIDTH / CLOUD_TEXELS_PER_DEG)}, ${glsl(CLOUD_ATLAS_HEIGHT / CLOUD_TEXELS_PER_DEG)}) * aPlace.z;
  if (rain) size.x *= ${glsl(RAIN_STRETCH)};
  else if (tile >= ${FIRST_STREAK}) size.x *= ${glsl(STREAK_STRETCH)};
  float bottom = aPlace.y - aLook.w * aPlace.z;
  float middle = radians(aPlace.x + uSlid[int(aPlace.w)]);
  // A tower or a bank sinks clear of the sun (render/cloudField.ts, sunkFor).
  float haze = streaks ? 0.0 : aLook.x;
  if (soft < 0.5) {
    float sun = degrees(asin(clamp(uSunDir.y, -1.0, 1.0)));
    float away = degrees(acos(clamp(dot(vec2(sin(middle), -cos(middle)), uSunFlat), -1.0, 1.0)));
    float beside = 0.5 * size.x + ${glsl(CLOUD_SUN_CLEARANCE_DEG)};
    float near = (1.0 - smoothstep(beside, beside + ${glsl(CLOUD_SUN_EASE_DEG)}, away)) * ${eased(CLOUD_SUN_UP_DEG[0], CLOUD_SUN_UP_DEG[1], 'sun')} * uDiscOut;
    bottom -= max(bottom + size.y + ${glsl(CLOUD_SUN_CLEARANCE_DEG)} - sun, 0.0) * near;
    // The air there is full of light, and lies over it.
    haze = max(haze, ${glsl(CLOUD_SUN_HAZE)} * near);
  }
  float up = bottom + at.y * size.y;
  // In a season all that is thin lies higher or lower, and the streaks slant, each a little otherwise.
  if (soft > 0.5 && !rain) up += uCloudStreaks.y;
  if (tile >= ${FIRST_STREAK}) up += uCloudStreaks.w * (1.0 + ${glsl(STREAK_FAN)} * sin(7.0 * aPlace.x)) * (at.x - 0.5) * size.x;
  float azimuth = middle + radians((at.x - 0.5) * size.x);
  float elevation = radians(up);
  vec3 d = vec3(sin(azimuth) * cos(elevation), sin(elevation), -cos(azimuth) * cos(elevation));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(d * ${CLOUD_DISTANCE_M.toFixed(1)}, 1.0);
  // Depth pinned just short of the far plane: the clouds are part of the sky, behind every
  // ridge at any heading, however far along the line it is.
  gl_Position.z = gl_Position.w * 0.999999;
  vUv = aTile.xy + at * aTile.zw;
  vUp = vec2(up, up - bottom - aLook.w * aPlace.z);
  // What changes little across a cloud is worked out here, and what is thin fades clear of the sun.
  float toSun = dot(d, uSunDir);
  vLook = vec3(haze, aLook.y * (1.0 - soft * smoothstep(${CLOUD_SUN_FADE_DEG.map((deg) => glsl(Math.cos(deg * DEG))).join(', ')}, toSun) * uDiscOut), soft);
  if (rain) {
    // Only a bank is cut off at its foot.
    if (tile >= ${FIRST_SHRED}) vUp.y = 9.0;
    vLook = vec3(0.0, vLook.y / aLook.y * smoothstep(aLook.x, aLook.x + ${glsl(CLOUD_CLOSE_OVER)}, uOvercast), 2.0 + clamp(aLook.y + 0.035 * (9.0 - up), 0.0, 1.0));
  }
  else if (torn) {
    vLook.y *= uCloudTorn;
    vLook.z = 0.75;
  }
  else if (streaks) {
    vLook.y *= smoothstep(aLook.x, aLook.x + ${glsl(STREAK_COMES_OVER)}, uCloudStreaks.x) * (1.0 - smoothstep(${STREAK_SUN_FADE_DEG.map((deg) => glsl(Math.cos(deg * DEG))).join(', ')}, toSun) * uDiscOut);
    vLook.z = 0.6;
  }
  else if (soft < 0.5) vLook.y *= uCloudHeaps;
  else if (tile < ${FIRST_STREAK}) vLook.y *= uCloudWisps;
  // Those of a clear sky go behind them.
  if (!rain) vLook.y *= 1.0 - smoothstep(${CLOUD_GONE_BY.map(glsl).join(', ')}, uOvercast);
  vec3 behind = skyView(normalize(vec3(d.x, max(d.y, 0.0), d.z)));
  vAir = mix(behind, uCloudHaze, ${glsl(CLOUD_HAZE.tint)});
  float sunward = max(toSun, 0.0);
  sunward *= sunward;
  vBurn = uSunGlow * (uSkyGlow * sunward * sunward);
  // The hue of the sky behind, for what is thin: over a deep blue, white alone would turn violet.
  vThin = 0.8 * soft * (1.0 - sqrt(behind / max(max(behind.r, behind.g), behind.b)));
}
`;

const CLOUD_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
${EASED_GLSL}
uniform sampler2D uClouds;
varying vec2 vUv;
varying vec2 vUp;
varying vec3 vLook;
varying vec3 vAir;
varying vec3 vBurn;
varying vec3 vThin;
${GAP_GLSL}

// Where a pixel of the gap lies from its middle, level with its slant.
vec2 fromGap() {
  vec2 off = vUv - gapPlace(uGap.y).xy;
  off.y -= (${glsl(GAP_SKY.tilt)} + ${glsl(RAIN_GAP.cast.tilt)} * sin(uGapCast.w)) * off.x;
  return off;
}

// Its edges are torn after the painted masses of one great tower, over and over, each way round in turn.
vec2 tornAfter(vec2 off) {
  vec2 round = abs(fract(off * vec2(${GAP_SKY.masses.map(glsl).join(', ')}) + uGapCast.yz) * 2.0 - 1.0);
  return vec2(${GAP_TILE.map(glsl).slice(0, 2).join(', ')}) + vec2(${GAP_TILE.map(glsl).slice(2).join(', ')}) * round;
}

// The gap, from without inward: the cloud lit round it, its own soft masses thinning; the light through its torn edge, here crisp and there lost in it; and
// one small heart, near white. And its shafts before the sky under it.
void paintGap(float mass) {
  vec2 off = fromGap();
  vec2 place = off / gapPlace(uGap.y).zw;
  float far = length(place);
  float broad = 0.5 + 0.3 * sin(9.0 * off.x + 24.0 * off.y + uGapCast.w) + 0.2 * sin(19.0 * off.x - 43.0 * off.y);
  float torn = mix(mass, broad, 0.25) - ${glsl(GAP_SKY.even)};
  // Nothing lies loose outside it, least of all below, where the sky is smooth.
  float body = mix(${glsl(GAP_SKY.least)}, 1.0, uGap.x) - far - max(far - 1.0, 0.0) + ${glsl(GAP_SKY.torn)} * torn * (1.0 - 0.6 * smoothstep(0.2, -0.9, place.y));
  float lit = smoothstep(${glsl(-GAP_SKY.about)}, 0.0, body);
  float open = smoothstep(0.0, mix(${GAP_SKY.edge.map(glsl).join(', ')}, smoothstep(0.35, 0.65, broad)), body) * mix(${glsl(GAP_SKY.thin)}, 1.0, smoothstep(0.0, ${glsl(GAP_SKY.edge[1])}, body));
  float heart = smoothstep(0.0, ${glsl(GAP_SKY.heart.soft)}, 1.0 - length((place - vec2(${GAP_SKY.heart.at.map(glsl).join(', ')})) / vec2(${GAP_SKY.heart.half.map(glsl).join(', ')})) + ${glsl(GAP_SKY.heart.torn)} * torn) * open * uGap.x;
  float shafts = gapShafts(vUv) * ${glsl(RAIN_GAP.shafts.share)};
  float strong = gapStrength();
  float gapped = strong * max(open, ${glsl(GAP_SKY.lit)} * lit);
  float cover = 1.0 - (1.0 - gapped) * (1.0 - strong * shafts);
  if (cover < 0.003) discard;
  vec3 color = mix(mix(uCloudLit, uCloudTop, smoothstep(0.3, 0.9, lit + 0.8 * torn)), uGapLight * ${glsl(GAP_SKY.levels[0])}, max(open, 0.6 * lit * lit));
  color = mix(color, uGapLight * ${glsl(RAIN_GAP.shafts.level)}, shafts * (1.0 - open));
  // Its heart is so bright that it hardly has a colour.
  color = mix(color, mix(uGapLight, vec3(max(uGapLight.r, max(uGapLight.g, uGapLight.b))), ${glsl(GAP_SKY.heart.white)}) * ${glsl(GAP_SKY.levels[1])}, heart);
  gl_FragColor = vec4(color, cover);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}

void main() {
  bool gap = vLook.z > 3.0;
  // The masses (render/cloudPaint.ts): the light under a high sun and a low one, the shade's
  // depth, and how far inside the outline.
  vec4 t = texture2D(uClouds, gap ? tornAfter(fromGap()) : vUv);
  // One light, between the two the masses were painted under, and only then cut into shade, its
  // edge, its body and its brightest: so while the sun sinks, the light's edge travels over one cloud.
  float painted = mix(t.g, t.r, uCloudSun);
  if (gap) {
    paintGap(painted);
    return;
  }
  float cover = t.a;
  if (vLook.z < 0.5) {
    // Cut crisply, a pixel wide, at the outline; a wisp keeps its soft edge.
    cover = clamp((t.a - 0.5) / max(fwidth(t.a), 0.004) + 0.5, 0.0, 1.0);
    // A heap's foot sinks into the air over the horizon, more here and less there.
    cover *= ${eased(-0.3, 1.9, 'vUp.y + 1.6 * t.b - 0.64')} * ${eased(-0.65, -0.1, 'vUp.y')};
  }
  bool torn = vLook.z > 0.7 && vLook.z < 0.9;
  // A season's streak is brushed, with an edge, or as soft as it was painted.
  bool streaks = vLook.z > 0.5 && vLook.z < 0.7;
  if (streaks) cover = mix(eased((t.a - 0.05) * 2.6), t.a, uCloudStreaks.z);
  if (torn) cover = eased((t.a - 0.14) * 3.2);
  bool rain = vLook.z > 1.5;
  if (rain) {
    // All soft, its foot too: one mass passes into the next.
    cover = eased(1.25 * t.a - 0.12) * eased(0.4 * vUp.y + 0.8 * (painted - 0.5));
  }
  // None below the horizon, where the haze ends.
  cover *= vLook.y * ${eased(-0.6, 0.4, 'vUp.x')};
  if (cover > 0.002) {
    float light = painted * ${glsl(CLOUD_LIGHT_RANGE.to - CLOUD_LIGHT_RANGE.from)} + ${glsl(CLOUD_LIGHT_RANGE.from)};
    vec3 color;
    if (rain) {
      // Large and soft: how light it is as a whole, and the painted light only stirs that.
      float tone = vLook.z - 2.0 + 0.6 * (light - 0.45);
      color = mix(uCloudDeep, uCloudShade, ${eased(0, 0.35, 'tone')});
      color = mix(color, uCloudEdge, ${eased(0.25, 0.55, 'tone')});
      color = mix(color, uCloudLit, ${eased(0.45, 0.75, 'tone')});
      color = mix(color, uCloudTop, ${eased(0.7, 1, 'tone')});
    } else {
      color = mix(uCloudDeep, uCloudShade, ${eased(0, 0.42, 't.b')});
      // Low down, and on a torn one, which is thin enough for the low sun to colour it from below, the light's edge is rosy.
      vec3 rose = mix(uCloudEdge, uCloudShade, ${glsl(CLOUD_ROSE.share)} * uCloudTorn * (torn ? 1.0 : 1.0 - ${eased(CLOUD_ROSE.upDeg[0], CLOUD_ROSE.upDeg[1], 'vUp.y')}));
      color = mix(color, rose, ${eased(CLOUD_LIGHT_EDGE[0], CLOUD_LIGHT_EDGE[1], 'light')});
      color = mix(color, uCloudLit, ${eased(CLOUD_LIGHT_BODY[0], CLOUD_LIGHT_BODY[1], 'light')});
      color = mix(color, uCloudTop, ${eased(CLOUD_LIGHT_TOP[0], CLOUD_LIGHT_TOP[1], 'light')});
      if (torn) color = mix(color, rose, 0.7 * (1.0 - ${eased(0.35, 0.6, 'light')}));
    }
    // Towards the sun it shines through what is thin: the outline burns.
    color += vBurn * (1.0 - t.a);
    // The air low over the horizon, and in front of what is farther. A season's streaks it takes less of, or they would end high over the hills.
    color = mix(color, vAir, max((streaks ? ${glsl(CLOUD_HAZE.streaks)} : ${glsl(CLOUD_HAZE.most)}) * (1.0 - ${eased(0, CLOUD_HAZE.topDeg, 'vUp.x')}), vLook.x));
    // What is thin takes the hue of the sky behind it.
    color *= 1.0 - vThin * (1.0 - cover);

    gl_FragColor = vec4(color, cover);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  } else {
    discard;
  }
}
`;

/** A cloud as the camera sees it now (see {@link Sky.billboards}). */
export interface CloudBillboard {
  readonly kind: CloudLane['kind'];
  /** World-space centre (m). */
  readonly centre: Vector3;
  readonly width: number;
  readonly height: number;
  /** World height (m) of its foot. */
  readonly baseY: number;
  /** A sphere round it, for view tests. */
  readonly bounds: Sphere;
}

export interface SkyOptions {
  /** Seed of the clouds' places: the line's. */
  readonly seed?: number;
  /** The scene's lights (Sun.object): a capture is drawn under them, with the scene's programs. */
  readonly lights?: Object3D;
}

/**
 * The sky dome and its clouds; add {@link Sky.object} to the scene. The dome reads the
 * atmosphere's uniforms from the look (atmosphere/luts.ts): make the Atmosphere first.
 */
export class Sky {
  readonly object = new Group();
  readonly dome: Mesh;
  /** The clouds in view, in one draw. */
  readonly clouds: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  /** The clouds all round, drawn only into a capture. */
  private readonly cloudsRound: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  /** How far the clouds' strips reach: snug on the direct path. */
  private readonly trims: { readonly wide: Float32Array; readonly snug: Float32Array };
  private readonly field: CloudField;
  private readonly instances: readonly InstancedBufferAttribute[];
  private readonly instancesRound: readonly InstancedBufferAttribute[];
  private readonly sunDir: Vector3;
  private readonly mirror: CloudMirrorUniforms;
  private readonly forward = new Vector3();
  /** Time (s) since the ride set off, for the wind. */
  private time = 0;
  /** Cosine of the sun disc's radius (the look's, shared): above 1 while capturing, so no disc is drawn. */
  private readonly discCos: IUniform<number>;
  /** How far that disc is out (the look's, shared). */
  private readonly discOut: IUniform<number>;
  /** How far the sky is closed over (the look's, shared). */
  private readonly overcast: IUniform<number>;
  /** The break in that (the look's, shared). */
  private readonly gap: IUniform<Vector3>;
  /** What a season has of heaps, of wisps, of torn ones and of high streaks (the look's, shared). */
  private readonly heaps: IUniform<number>;
  private readonly wisps: IUniform<number>;
  private readonly torn: IUniform<number>;
  private readonly streaks: IUniform<Vector4>;
  private readonly shadows: IUniform<Vector2>;
  private readonly lights: Object3D | null;

  constructor(look: Look, textures: Pick<BakedTextures, 'clouds'>, options: SkyOptions = {}) {
    this.object.name = 'sky';
    this.lights = options.lights ?? null;
    this.discCos = atmosphereUniforms(look).uSunDiscCos;
    this.discOut = look.uniforms.uDiscOut;
    this.overcast = look.uniforms.uOvercast;
    this.gap = look.uniforms.uGap;
    this.heaps = look.uniforms.uCloudHeaps;
    this.wisps = look.uniforms.uCloudWisps;
    this.torn = look.uniforms.uCloudTorn;
    this.streaks = look.uniforms.uCloudStreaks;
    this.shadows = look.uniforms.uCloudAt;

    const domeMaterial = new ShaderMaterial({
      name: 'sky-dome',
      uniforms: { ...skyColorUniforms(look) },
      vertexShader: DOME_VERTEX,
      fragmentShader: DOME_FRAGMENT,
      side: BackSide,
      depthWrite: false,
    });
    domeMaterial.defines = { OUTPUT_DITHER: '' };
    this.dome = new Mesh(domeGeometry(), domeMaterial);
    this.dome.name = 'sky-dome';
    // Drawn after every opaque surface (render order 0), so the depth test skips the dome's
    // per-pixel sky lookup wherever the interior (or later the land) already covers it:
    // most of the screen. Its pinned depth keeps it behind them all.
    this.dome.renderOrder = 1;
    this.dome.frustumCulled = false;
    this.object.add(this.dome);

    this.field = new CloudField(options.seed ?? BAKE_SEED);
    this.sunDir = look.uniforms.uSunDir.value;
    this.mirror = cloudMirrorUniforms(look);
    this.mirror.uClouds.value = textures.clouds;
    const attributes = ({ places, tiles, looks }: Pick<CloudField, 'places' | 'tiles' | 'looks'>): InstancedBufferAttribute[] =>
      [places, tiles, looks].map((data) => new InstancedBufferAttribute(data, CLOUD_PLACE_SIZE).setUsage(DynamicDrawUsage));
    this.instances = attributes(this.field.view);
    this.instancesRound = attributes(this.field);
    const atlas = textures.clouds.image as CloudAtlas;
    const wide = trimClouds(atlas);
    this.trims = { wide, snug: snugClouds(atlas, wide) };
    const material = new ShaderMaterial({
      name: 'sky-cloud',
      uniforms: { ...skyColorUniforms(look), uClouds: { value: textures.clouds }, uSlid: { value: this.field.slid }, uTrim: { value: this.trims.wide } },
      vertexShader: CLOUD_VERTEX,
      fragmentShader: CLOUD_FRAGMENT,
      transparent: true,
      depthWrite: false,
    });
    this.clouds = new Mesh(cloudGeometry(this.instances, 0), material);
    this.clouds.name = 'clouds';
    this.cloudsRound = new Mesh(cloudGeometry(this.instancesRound, this.field.common), material);
    this.cloudsRound.name = 'clouds-round';
    this.shapeSky(true);
    this.cloudsRound.visible = false;
    // Placed in the shader: no bounds to cull by, so they are one draw.
    for (const mesh of [this.clouds, this.cloudsRound]) {
      mesh.frustumCulled = false;
      // Before the scene's other transparent surfaces (the carriage's glass): behind them all.
      mesh.renderOrder = -1;
      this.object.add(mesh);
    }
  }

  /**
   * Every cloud there is now, as the camera sees it: its world centre, size and foot, and
   * bounds. Updates the sky's world matrices; allocates (for tests and the debug handle, not the
   * frame loop).
   */
  billboards(): CloudBillboard[] {
    this.object.updateMatrixWorld(true);
    const eye = this.object.position;
    const metres = (deg: number): number => CLOUD_DISTANCE_M * Math.sin(deg * DEG);
    const sun = { azimuth: Math.atan2(this.sunDir.x, -this.sunDir.z) / DEG, elevation: Math.asin(this.sunDir.y) / DEG };
    return this.field.clouds(sun).map((c) => {
      const el = ((c.bottom + c.top) / 2) * DEG;
      const az = c.azimuth * DEG;
      const centre = new Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(CLOUD_DISTANCE_M).add(eye);
      const width = 2 * metres(c.span / 2);
      const height = 2 * metres((c.top - c.bottom) / 2);
      return { kind: c.kind, centre, width, height, baseY: eye.y + metres(c.foot), bounds: new Sphere(centre.clone(), Math.hypot(width, height) / 2) };
    });
  }

  /**
   * Whether the dome dithers its own output (it is drawn straight to the canvas) or leaves
   * that to the final pass (the HDR path). Set before the first compile, and again (before the
   * recompile) when a preset change moves to the other path. There it is one triangle, too, and the clouds' strips
   * are snugger: a software renderer spends as long on the sphere's fifteen hundred triangles as on the sky in them, and
   * on clear sky as on cloud. The other path keeps its picture to the last bit.
   */
  setOutputDither(on: boolean): void {
    const material = this.dome.material as ShaderMaterial;
    if (('OUTPUT_DITHER' in material.defines) === on) return;
    if (on) material.defines.OUTPUT_DITHER = '';
    else delete material.defines.OUTPUT_DITHER;
    this.shapeSky(on);
    material.needsUpdate = true;
  }

  /** Draw the dome as one triangle over the view, or as the sphere ({@link domeGeometry}); the clouds' strips drawn in as far as they go, or wider ({@link snugClouds}). */
  private shapeSky(screen: boolean): void {
    this.clouds.material.uniforms.uTrim!.value = screen ? this.trims.snug : this.trims.wide;
    const { geometry } = this.dome;
    const sphere = geometry.index!.count - 3;
    geometry.setDrawRange(screen ? sphere : 0, screen ? 3 : sphere);
  }

  /** Whether the dome dithers its own output (see {@link setOutputDither}). */
  get outputDither(): boolean {
    return 'OUTPUT_DITHER' in (this.dome.material as ShaderMaterial).defines;
  }

  /**
   * Have the dome and the clouds pick their programs anew at their next draw. Neither uses three's
   * lights, so each keeps the program it last picked, and three keys that by the light count of
   * what it was drawn with: after a preset switch, that would still be the count before it. The sky
   * light calls this before its capture at each switch, so a switch compiles the same programs
   * wherever it comes from (and a round trip through the presets makes no more). Allocates nothing.
   */
  repickPrograms(): void {
    (this.dome.material as ShaderMaterial).needsUpdate = true;
    this.clouds.material.needsUpdate = true;
  }

  /**
   * Draw the sky as an environment into the render target (a cube face) in force: from `camera`,
   * at the sky's centre (where it follows the eye), without the sun's disc, as surfaces light by
   * the sun themselves, and even where the tunnels hide it. The dome and clouds draw with a render
   * target's programs (linear, not tone mapped) under the scene's lights, as for the HDR scene, which the
   * scene's draws and the captures share (light/drawAlone.ts), so a refresh compiles none. Allocates nothing.
   */
  capture(renderer: WebGLRenderer, camera: Camera): void {
    this.followSeason();
    const visible = this.object.visible;
    const clouds = this.clouds.visible;
    const discCos = this.discCos.value;
    this.object.visible = true;
    // Those in the window's view are among those all round.
    this.clouds.visible = false;
    this.cloudsRound.visible = clouds;
    this.discCos.value = 2;
    drawAlone(renderer, this.object, camera, this.lights);
    this.clouds.visible = clouds;
    this.cloudsRound.visible = false;
    this.discCos.value = discCos;
    this.object.visible = visible;
  }

  /** Free the buffers only a capture draws from, once a preset has none; the next one makes them again. */
  freeCapture(): void {
    this.cloudsRound.geometry.dispose();
  }

  /** How far the towers have slid since the ride's start (deg): what the sky light refreshes by. */
  get drift(): number {
    return this.field.slid[TOWER_LANE]!;
  }

  /** Have of heaps and thin clouds what the look has of them now. Before a capture too: a season is put in force, and its light made, between two frames. */
  private followSeason(): void {
    const { field } = this;
    const heaps = this.heaps.value > 0;
    const { x: many, y: lift, z: soft, w: slant } = this.streaks.value;
    // What was written of them while they were not there goes to the GPU as they come.
    if ((heaps && !field.heaps) || (many > 0 && !field.streaks)) this.sendRound();
    field.heaps = heaps;
    field.streaks = many > 0;
    field.many = many;
    field.lift = lift;
    field.soft = soft;
    field.slant = slant;
    field.wisps = this.wisps.value;
    field.torn = this.torn.value;
    this.cloudsRound.geometry.instanceCount = field.streaks ? field.count : field.common;
  }

  private sendRound(): void {
    for (let i = 0; i < this.instancesRound.length; i++) this.instancesRound[i]!.needsUpdate = true;
  }

  /**
   * Follow the camera (its world position), slide the clouds to where the `distance` (m) ridden
   * has put them, with the wind of the time passed, and draw those in its view. Allocates nothing.
   */
  update(dt: number, camera: PerspectiveCamera, distance: number): void {
    // The camera may ride inside the carriage's rig: follow where it is in the world.
    camera.getWorldPosition(this.object.position);
    this.time += dt;
    this.shadows.value.x = (distance + CLOUD_SHADOW.windMps * this.time) % CLOUD_SHADOW.wrapM;
    const { field } = this;
    field.closing = this.overcast.value > 0;
    field.opening = this.gap.value.x > 0;
    this.followSeason();
    const rewritten = field.move(distance, this.time);
    if (rewritten) this.sendRound();
    // The view's angles, from the projection: a corner of it reaches farther round than its side.
    const { elements } = camera.projectionMatrix;
    const across = 1 / elements[0]!;
    const up = Math.atan(1 / elements[5]!) / DEG;
    const { x, y, z } = camera.getWorldDirection(this.forward);
    const pitch = Math.asin(Math.min(Math.max(y, -1), 1)) / DEG;
    const reach = Math.abs(pitch) + up;
    const half = reach > 80 ? 180 : Math.atan(across / Math.cos(reach * DEG)) / DEG + VIEW_MARGIN_DEG;
    const heading = Math.atan2(x, -z) / DEG;
    const sun = this.sunDir;
    mirrorClouds(this.mirror, this.field, TOWER_LANE, CLOUD_TEXELS_PER_DEG, heading, Math.atan2(sun.x, -sun.z) / DEG, Math.asin(Math.min(Math.max(sun.y, -1), 1)) / DEG, this.discOut.value);
    if (!this.field.look(heading, half, pitch - up - VIEW_MARGIN_DEG, pitch + up + VIEW_MARGIN_DEG, rewritten)) return;
    this.clouds.geometry.instanceCount = this.field.inView;
    for (let i = 0; i < this.instances.length; i++) this.instances[i]!.needsUpdate = true;
  }
}

/** How much wider than the view clouds are drawn (deg): the carriage's sway turns it a little. */
const VIEW_MARGIN_DEG = 2;
const TOWER_LANE = CLOUD_LANES.findIndex((lane) => lane.kind === 'tower');

/** The dome's sphere, and after it a triangle that covers the view, its corners in clip space (DOME_VERTEX): in one geometry, so that a switch between them makes and frees nothing. */
function domeGeometry(): BufferGeometry {
  const sphere = new SphereGeometry(SKY_RADIUS_M, 48, 32);
  const points = sphere.getAttribute('position');
  const position = new Float32Array(points.array.length + 9);
  position.set(points.array);
  // Seen from behind, as the sphere is from inside it (BackSide).
  position.set([-1, -1, 0, -1, 3, 0, 3, -1, 0], points.array.length);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setIndex([...sphere.index!.array, points.count, points.count + 1, points.count + 2]);
  return geometry;
}

/** A piece of the sky for each cloud: bent round it, so of a few quads (its uv alone is read). */
function cloudGeometry(instances: readonly InstancedBufferAttribute[], count: number): InstancedBufferGeometry {
  const quad = new PlaneGeometry(1, 1, CLOUD_COLUMNS, 3);
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(quad.index);
  geometry.setAttribute('position', quad.getAttribute('position'));
  geometry.setAttribute('uv', quad.getAttribute('uv'));
  geometry.setAttribute('aPlace', instances[0]!);
  geometry.setAttribute('aTile', instances[1]!);
  geometry.setAttribute('aLook', instances[2]!);
  geometry.instanceCount = count;
  return geometry;
}
