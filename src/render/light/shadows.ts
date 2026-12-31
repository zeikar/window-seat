import { UniformsLib, UniformsUtils, type IUniform, type ShaderMaterial } from 'three';
import { CLOUD_SHADOW_GLSL } from './cloudShadows';
import { SUN_SHADOW_FADE_FRACTION, SUN_SHADOW_FIT_MARGIN_M } from '../../config';

// The sun's cast shadows on the receiving materials (#55; PLAN §6, "Shading model"): the GLSL
// every receiver shares, and the switch that puts it in force.
//
// Three.js renders the shadow maps: the Sun's cascades are DirectionalLights with `castShadow`
// (render/light/Sun.ts), and a receiver is a ShaderMaterial with `lights: true`, so the renderer
// hands it each cascade's depth map, matrix and bias in its own `directionalShadow*` uniforms.
// The receiver's GLSL is ours, not three's chunks: it reads only the shadow uniforms (never the
// lights' colours: the palette lights every surface), picks the cascade by view depth, and
// returns the sun's shadow, 0 in the shadow and 1 in the light. The diffuse ramps
// `N·L × shadow`, so a cast shadow lands in the coloured shadow band with its soft edge.
//
// The receivers draw shadows only where the preset has them (SURFACE_SHADOWS, put in force by
// setShadowReceivers before the preset's programs compile): Low compiles exactly the programs
// it drew before #55.

/** The define that turns a receiver's shadow on. */
export const SHADOW_DEFINE = 'SURFACE_SHADOWS';

/**
 * Declarations and the vertex half: `sunShadowVertex(world, normal, viewDepth)` writes the
 * shadow-map coordinates of each cascade, the position pushed out along the world normal by the
 * cascade's normal bias (normal-offset bias, a few texels of that cascade), and the view depth
 * that picks the cascade. Without shadows it is empty.
 */
export const SHADOW_VERTEX_GLSL = /* glsl */ `
#if defined(SURFACE_SHADOWS) && defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
  struct DirectionalLightShadow {
    float shadowIntensity;
    float shadowBias;
    float shadowNormalBias;
    float shadowRadius;
    vec2 shadowMapSize;
  };
  uniform DirectionalLightShadow directionalLightShadows[NUM_DIR_LIGHT_SHADOWS];
  uniform mat4 directionalShadowMatrix[NUM_DIR_LIGHT_SHADOWS];
  varying vec4 vSunShadowCoord[NUM_DIR_LIGHT_SHADOWS];
  varying float vSunViewDepth;
  varying vec2 vCloudAt;
  void sunShadowVertex(vec3 world, vec3 normal, float viewDepth) {
    vSunShadowCoord[0] = directionalShadowMatrix[0] * vec4(world + normal * directionalLightShadows[0].shadowNormalBias, 1.0);
    #if NUM_DIR_LIGHT_SHADOWS > 1
      vSunShadowCoord[1] = directionalShadowMatrix[1] * vec4(world + normal * directionalLightShadows[1].shadowNormalBias, 1.0);
    #endif
    vSunViewDepth = viewDepth;
    vCloudAt = world.xz;
  }
#else
  void sunShadowVertex(vec3 world, vec3 normal, float viewDepth) {}
#endif
`;

/**
 * The fragment half: `sunShadow()`, the sun's shadow here (1 lit, 0 shadowed). The first cascade
 * draws up to `uSunCascadeSplit` of view depth, the second beyond it, blended across the fit
 * margin either side of the split (both boxes hold it), so the step in texel size never shows
 * as a seam; outside its cascade's box a point is lit. Over the last SUN_SHADOW_FADE_FRACTION
 * of the reach (`uSunShadowFar`) the shadow fades out to lit, so it never ends on the box's
 * straight edge. Medium and High take one hardware-filtered tap (bilinear PCF); a cascade with
 * a radius (Ultra, `softPcf`) takes five on a Vogel disk of that many texels, turned per pixel.
 * A mesh with `receiveShadow` off (the far band) is lit.
 *
 * A material that defines SHADOW_CLEAN_EDGE (the ground, #159) gets one clean contour instead: the
 * far cascade's texels are several pixels wide where its shadows lie flat before the eye, and the
 * ramp's hard cut drew their corners as steps.
 */
export const SHADOW_FRAGMENT_GLSL = /* glsl */ `
#if defined(SURFACE_SHADOWS) && defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
  struct DirectionalLightShadow {
    float shadowIntensity;
    float shadowBias;
    float shadowNormalBias;
    float shadowRadius;
    vec2 shadowMapSize;
  };
  uniform DirectionalLightShadow directionalLightShadows[NUM_DIR_LIGHT_SHADOWS];
  uniform sampler2DShadow directionalShadowMap[NUM_DIR_LIGHT_SHADOWS];
  uniform float uSunCascadeSplit;
  uniform float uSunShadowFar;
  uniform bool receiveShadow;
  varying vec4 vSunShadowCoord[NUM_DIR_LIGHT_SHADOWS];
  varying float vSunViewDepth;
  varying vec2 vCloudAt;
  ${CLOUD_SHADOW_GLSL}
  #ifdef SHADOW_CLEAN_EDGE
    // How far the shadow's coordinates run across a pixel (x and y in xy and zw), for the cascade next read.
    vec4 sunAcross;
    // Nine texels' tent in four bilinear taps (Castano, "Shadow Mapping Summary", 2013), cut where half
    // of it is in the shadow, about a pixel wide. The cut's width is the tent's own slope, from its taps.
    float sunShadowEdge(sampler2DShadow map, vec2 size, vec3 c) {
      vec2 at = c.xy * size + 0.5;
      vec2 f = fract(at);
      vec2 w0 = 3.0 - 2.0 * f;
      vec2 w1 = 1.0 + 2.0 * f;
      vec2 p0 = (floor(at) - 1.5 + (2.0 - f) / w0) / size;
      vec2 p1 = (floor(at) + 0.5 + f / w1) / size;
      float t00 = texture(map, vec3(p0, c.z));
      float t10 = texture(map, vec3(p1.x, p0.y, c.z));
      float t01 = texture(map, vec3(p0.x, p1.y, c.z));
      float t11 = texture(map, vec3(p1, c.z));
      float lit = (w0.y * (w0.x * t00 + w1.x * t10) + w1.y * (w0.x * t01 + w1.x * t11)) / 16.0;
      vec2 slope = 0.125 * size * vec2(w0.y * (t10 - t00) + w1.y * (t11 - t01), w0.x * (t01 - t00) + w1.x * (t11 - t10));
      float edge = clamp(abs(dot(slope, sunAcross.xy)) + abs(dot(slope, sunAcross.zw)), 0.02, 0.5);
      return smoothstep(0.5 - edge, 0.5 + edge, lit);
    }
  #endif
  float sunShadowTap(sampler2DShadow map, DirectionalLightShadow cascade, vec4 coord) {
    vec3 c = coord.xyz / coord.w;
    c.z += cascade.shadowBias;
    if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
    float lit;
    #ifdef SHADOW_CLEAN_EDGE
    // One tap reads the four texels that hold 9/16 of the tent: all lit, or none, and the edge is elsewhere.
    lit = texture(map, c);
    if (lit > 0.0 && lit < 1.0) lit = sunShadowEdge(map, cascade.shadowMapSize, c);
    #else
    if (cascade.shadowRadius > 0.0) {
      vec2 radius = cascade.shadowRadius / cascade.shadowMapSize;
      float phi = 6.283185307179586 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      lit = 0.0;
      for (int i = 0; i < 5; i++) {
        float r = sqrt((float(i) + 0.5) / 5.0);
        float theta = float(i) * 2.399963229728653 + phi;
        lit += texture(map, vec3(c.xy + vec2(cos(theta), sin(theta)) * r * radius, c.z));
      }
      lit *= 0.2;
    } else {
      lit = texture(map, c);
    }
    #endif
    return mix(1.0, lit, cascade.shadowIntensity);
  }
  float castShadow() {
    #ifdef SHADOW_CLEAN_EDGE
      // Taken before any way out: a derivative is undefined past one.
      sunAcross = vec4(dFdx(vSunShadowCoord[0].xy), dFdy(vSunShadowCoord[0].xy));
      #if NUM_DIR_LIGHT_SHADOWS > 1
        vec4 beyond = vec4(dFdx(vSunShadowCoord[1].xy), dFdy(vSunShadowCoord[1].xy));
      #endif
    #endif
    if (!receiveShadow) return 1.0;
    float fade = smoothstep(uSunShadowFar * ${(1 - SUN_SHADOW_FADE_FRACTION).toFixed(4)}, uSunShadowFar, vSunViewDepth);
    if (fade >= 1.0) return 1.0;
    float shadow;
    #if NUM_DIR_LIGHT_SHADOWS > 1
      float blend = smoothstep(uSunCascadeSplit - ${SUN_SHADOW_FIT_MARGIN_M.toFixed(4)}, uSunCascadeSplit + ${SUN_SHADOW_FIT_MARGIN_M.toFixed(4)}, vSunViewDepth);
      if (blend >= 1.0) {
        #ifdef SHADOW_CLEAN_EDGE
          sunAcross = beyond;
        #endif
        shadow = sunShadowTap(directionalShadowMap[1], directionalLightShadows[1], vSunShadowCoord[1]);
      } else {
        shadow = sunShadowTap(directionalShadowMap[0], directionalLightShadows[0], vSunShadowCoord[0]);
        #ifdef SHADOW_CLEAN_EDGE
          sunAcross = beyond;
        #endif
        if (blend > 0.0) shadow = mix(shadow, sunShadowTap(directionalShadowMap[1], directionalLightShadows[1], vSunShadowCoord[1]), blend);
      }
    #else
      shadow = sunShadowTap(directionalShadowMap[0], directionalLightShadows[0], vSunShadowCoord[0]);
    #endif
    return mix(shadow, 1.0, fade);
  }
  // What sunShadow last had of it: the cast shadow's share, and the clouds'.
  float sunCast = 1.0;
  float sunCloud = 1.0;
  float sunShadow() {
    sunCast = castShadow();
    sunCloud = cloudLight(vCloudAt);
    return sunCast * sunCloud;
  }
  #ifdef SHADOW_CLEAN_EDGE
    uniform mat4 directionalShadowMatrix[NUM_DIR_LIGHT_SHADOWS];
    // How much of the sun a cast shadow takes here, after sunShadow: of what the clouds leave of it, and nothing in the shadow of what
    // is so thin that the light is there again \`aside\` (m, level and square to the sun) to both sides.
    float sunTaken(vec3 aside) {
      if (sunCast >= 1.0) return 0.0;
      vec4 off = vec4(0.0);
      float lit;
      #if NUM_DIR_LIGHT_SHADOWS > 1
        if (vSunViewDepth > uSunCascadeSplit) {
          off.xy = (directionalShadowMatrix[1] * vec4(aside, 0.0)).xy;
          lit = min(sunShadowTap(directionalShadowMap[1], directionalLightShadows[1], vSunShadowCoord[1] - off), sunShadowTap(directionalShadowMap[1], directionalLightShadows[1], vSunShadowCoord[1] + off));
        } else
      #endif
      {
        off.xy = (directionalShadowMatrix[0] * vec4(aside, 0.0)).xy;
        lit = min(sunShadowTap(directionalShadowMap[0], directionalLightShadows[0], vSunShadowCoord[0] - off), sunShadowTap(directionalShadowMap[0], directionalLightShadows[0], vSunShadowCoord[0] + off));
      }
      return sunCloud * (1.0 - max(sunCast, lit));
    }
  #endif
#else
  float sunShadow() { return 1.0; }
  float sunTaken(vec3 aside) { return 0.0; }
#endif
`;

/** The lights uniforms three.js wires a `lights: true` material to: one set per material. */
export function lightUniforms(): Record<string, IUniform> {
  return UniformsUtils.clone(UniformsLib.lights) as Record<string, IUniform>;
}

// The receivers of each look, and whether the preset in force draws shadows.
interface ReceiverRegistry {
  on: boolean;
  readonly materials: Set<ShaderMaterial>;
}

const registries = new WeakMap<object, ReceiverRegistry>();

function registryOf(look: object): ReceiverRegistry {
  let registry = registries.get(look);
  if (!registry) {
    registry = { on: false, materials: new Set() };
    registries.set(look, registry);
  }
  return registry;
}

function apply(material: ShaderMaterial, on: boolean): void {
  // The lights' uniforms are wired, and the shadow GLSL compiled, only where shadows draw.
  material.lights = on;
  if (on) material.defines[SHADOW_DEFINE] = '';
  else delete material.defines[SHADOW_DEFINE];
}

/**
 * Make `material` receive the sun's shadows whenever the look's preset has them: it gets its
 * own lights uniforms (three wires each material to the scene's lights), and follows
 * {@link setShadowReceivers}. Its shaders include SHADOW_VERTEX_GLSL and SHADOW_FRAGMENT_GLSL,
 * and its uniforms the look's (`uSunCascadeSplit` and `uSunShadowFar` among them). Returns the material.
 */
export function receiveShadows<M extends ShaderMaterial>(look: object, material: M): M {
  const registry = registryOf(look);
  Object.assign(material.uniforms, lightUniforms());
  apply(material, registry.on);
  registry.materials.add(material);
  material.addEventListener('dispose', () => registry.materials.delete(material));
  return material;
}

/**
 * Turn the look's receivers' shadows on or off (the preset's `shadows.cascades` > 0): each
 * material is marked for a new program, which Engine.setQuality compiles. Call before the
 * preset's programs compile, as setSurfaceQuality does.
 */
export function setShadowReceivers(look: object, on: boolean): void {
  const registry = registryOf(look);
  if (registry.on === on) return;
  registry.on = on;
  for (const material of registry.materials) {
    apply(material, on);
    material.needsUpdate = true;
  }
}

/** Whether the look's receivers draw shadows now. */
export function shadowReceiversOn(look: object): boolean {
  return registryOf(look).on;
}
