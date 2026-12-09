import {
  BackSide,
  Matrix4,
  Color,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  ShaderMaterial,
  Vector2,
  Vector3,
  type IUniform,
  type Texture,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { RICE_OPACITY, RICE_ROW_COVER, RICE_ROW_M, RIDGE_FOG_STEPS, RIDGE_LAYERS, LEVEE_WIDTH_M } from '../../config';
import { ALBEDO } from '../../palette';
import { kawaraBandV, type BakedTextures } from '../bake';
import type { LightColorUniforms, Look } from '../toon';
import { hifiOn, hifiParam } from './flag';
import { HIFI_AERIAL_GLSL, HIFI_SKY_GLSL, HIFI_UNIFORMS, HIFI_UNIFORMS_GLSL } from './shaderlib';
import { getHifiMaps } from './textures';

// SPIKE: the hybrid NPR-PBR material family. Three's MeshStandard/MeshPhysical (GGX, image-based
// light from the sky's PMREM, shadow maps, normal and roughness maps) patched with:
// - a soft two-band ramp on the direct sun's N·L (wide soft band edges, not Lambert),
// - a warm backlit rim from the sun, masked by its shadow,
// - height-fog aerial perspective into the physical sky in place of three's fog.

/** What a surface is, so it gets the right procedural maps and BRDF parameters. */
export type HifiSurface =
  | 'atlas'
  | 'grass'
  | 'wood'
  | 'concrete'
  | 'wire'
  | 'asphalt'
  | 'paint'
  | 'lamp'
  | 'panel'
  | 'moquette'
  | 'stainless'
  | 'poster'
  | 'strap'
  | 'floor'
  | 'ceiling'
  | 'plain';

export interface HifiToonOptions {
  readonly color?: number;
  readonly map?: Texture;
  readonly light?: Vector3;
  readonly lightColors?: LightColorUniforms;
  readonly vertexColors?: boolean;
  readonly surface?: HifiSurface;
}

// Atlas v ranges: foliage spans the cedar and broadleaf bands (adjacent rows).
const FOLIAGE_V = [kawaraBandV('broadleaf')[0] - 0.003, kawaraBandV('cedar')[1] + 0.003] as const;
const CEDAR_TOP_V = (kawaraBandV('cedar')[0] + kawaraBandV('broadleaf')[1]) / 2 + 0.0;

let textures: BakedTextures | null = null;
/** Hand the baked textures over once (main.ts), for the derived normal/roughness maps. */
export function setHifiTextures(t: BakedTextures): void {
  textures = t;
}

const RAMP_MIX = hifiParam('hifiRamp', 0.75);
const RIM = hifiParam('hifiRim', 0.6);

const RAMP_GLSL = /* glsl */ `
uniform float uHRampMix;
uniform float uHRim;
vec3 hifiRimAcc = vec3(0.0);
vec3 hifiTransAcc = vec3(0.0);
float hifiRamp(float ndl) {
  // Two soft bands: a wide terminator and a soft second step into full light.
  float soft = smoothstep(-0.06, 0.2, ndl) * 0.62 + smoothstep(0.28, 0.72, ndl) * 0.38;
  return mix(clamp(ndl, 0.0, 1.0), soft, uHRampMix);
}
`;

const PATCH_RE_DIRECT_FROM = 'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );';
const PATCH_RE_DIRECT_TO = /* glsl */ `
  float hNdl = dot( geometryNormal, directLight.direction );
  float dotNL = hifiRamp( hNdl );
  // Backlit rim: grazing to the eye, with the light behind the surface; shadowed light gives none.
  float hFacing = 1.0 - saturate( dot( geometryNormal, geometryViewDir ) );
  hifiTransAcc += directLight.color * pow( saturate( dot( -geometryViewDir, directLight.direction ) ), 3.0 );
  hifiRimAcc += directLight.color * pow( hFacing, 3.0 ) * ( 0.25 + 0.75 * saturate( dot( -geometryViewDir, directLight.direction ) ) ) * smoothstep( -0.4, 0.2, hNdl );
`;

let materialId = 0;

/** The carriage's own lights (rig-local metres), shared by every interior material. */
export const INTERIOR_UNIFORMS = {
  uHIntGain: { value: hifiParam('hifiInterior', 2.4) },
  uHIntSpecMax: { value: hifiParam('hifiIntSpecMax', 1.2) },
  uStripY: { value: 2.47 },
  uStripZ: { value: new Vector2(-0.55, 0.55) },
  uStripColor: { value: new Color(0.93, 0.97, 1.0).multiplyScalar(hifiParam('hifiStrips', 2.6)) },
  uFillTop: { value: new Color(0.98, 0.98, 0.97).multiplyScalar(hifiParam('hifiFill', 0.9)) },
  uFillBottom: { value: new Color(0.62, 0.58, 0.55).multiplyScalar(hifiParam('hifiFill', 0.9)) },
};

/** Planar reflection of the ground plane (filled by the pipeline each frame). */
export const REFLECTION_UNIFORMS = {
  uRefl: { value: null as Texture | null },
  uReflMat: { value: new Matrix4() },
  uReflOn: { value: 0 },
};

interface PatchOptions {
  /** Extra uniforms (beyond the shared hifi ones). */
  readonly uniforms?: Record<string, IUniform>;
  /** Interior light (carriage): direction (world) and colours. */
  readonly interior?: { dir: Vector3; colors: LightColorUniforms };
  /** Don't apply aerial perspective (the interior, a metre away). */
  readonly noAerial?: boolean;
  readonly extraVertexPars?: string;
  readonly extraVertex?: string;
  readonly extraFragmentPars?: string;
  /** Replaces/augments the fragment after <color_fragment>. */
  readonly afterColor?: string;
  readonly afterRoughness?: string;
  readonly afterNormal?: string;
  /** Inserted just before <opaque_fragment> (outgoingLight is final there). */
  readonly beforeOutput?: string;
  readonly beginNormal?: string;
  /** The village/forest atlas: foliage gets crown-sphere normals and leaf translucency. */
  readonly foliage?: boolean;
}

/** Patch a standard material into the hifi NPR-PBR model. */
export function patchHifi(material: MeshStandardMaterial, options: PatchOptions = {}): MeshStandardMaterial {
  const key = `hifi-${materialId++}`;
  const interiorUniforms = options.interior ? INTERIOR_UNIFORMS : {};
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, HIFI_UNIFORMS, interiorUniforms, options.uniforms ?? {}, {
      uHRampMix: { value: RAMP_MIX },
      uHRim: { value: RIM },
    });
    let vs = shader.vertexShader;
    vs = vs.replace(
      '#include <common>',
      `#include <common>\nvarying vec3 vHWorld;\n${options.interior ? 'varying vec3 vHRig;' : ''}\n${options.extraVertexPars ?? ''}`,
    );
    if (options.beginNormal) vs = vs.replace('#include <beginnormal_vertex>', options.beginNormal);
    if (options.foliage) {
      vs = vs.replace('#include <common>', '#include <common>\nvarying float vFoliage;');
      vs = vs.replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `#include <beginnormal_vertex>
        // Foliage bands of the atlas (broadleaf, cedar): bend normals towards a sphere round the
        // crown, so a crown of lumps shades as one soft volume, as painted foliage does.
        vFoliage = (uv.y > ${FOLIAGE_V[0].toFixed(5)} && uv.y < ${FOLIAGE_V[1].toFixed(5)}) ? 1.0 : 0.0;
        if (vFoliage > 0.5) {
          bool cedar = uv.y > ${CEDAR_TOP_V.toFixed(5)};
          float cy = cedar ? 8.5 : (position.y > 3.1 ? 5.9 : 1.6);
          vec3 sphereN = normalize(position - vec3(0.0, cy, 0.0) + vec3(0.0, 0.0001, 0.0));
          objectNormal = normalize(mix(objectNormal, sphereN, cedar ? 0.55 : 0.8));
        }`,
      );
    }
    vs = vs.replace(
      '#include <fog_vertex>',
      /* glsl */ `#include <fog_vertex>
      {
        vec4 hw = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          hw = instanceMatrix * hw;
        #endif
        vHWorld = ( modelMatrix * hw ).xyz;
        ${options.interior ? 'vHRig = hw.xyz;' : ''}
      }
      ${options.extraVertex ?? ''}`,
    );
    shader.vertexShader = vs;

    let fs = shader.fragmentShader;
    fs = fs.replace(
      '#include <common>',
      `#include <common>\nvarying vec3 vHWorld;\n${options.foliage ? 'varying float vFoliage;' : ''}\n${HIFI_UNIFORMS_GLSL}\n${HIFI_SKY_GLSL}\n${HIFI_AERIAL_GLSL}\n${RAMP_GLSL}\n${
        options.interior
          ? 'uniform float uHIntGain; uniform float uHIntSpecMax; uniform float uStripY; uniform vec2 uStripZ; uniform vec3 uStripColor; uniform vec3 uFillTop; uniform vec3 uFillBottom; varying vec3 vHRig;'
          : ''
      }\n${options.extraFragmentPars ?? ''}`,
    );
    if (options.afterColor) fs = fs.replace('#include <color_fragment>', `#include <color_fragment>\n${options.afterColor}`);
    if (options.afterRoughness)
      fs = fs.replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${options.afterRoughness}`);
    if (options.afterNormal)
      fs = fs.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${options.afterNormal}`);
    if (options.interior) {
      fs = fs.replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        {
          // The carriage's own light: two continuous ceiling strips along the car (line lights
          // along x, rig-local), cool white. Diffuse from the line's irradiance (1/r, cosine at
          // both ends), specular from the representative point on the line (Karis 2013), so
          // stainless and the floor show long strip highlights.
          vec3 nW = inverseTransformDirection( normal, viewMatrix );
          vec3 p = vHRig;
          vec3 vW = inverseTransformDirection( geometryViewDir, viewMatrix );
          vec3 rW = reflect( -vW, nW );
          vec3 diff = vec3( 0.0 );
          vec3 spec = vec3( 0.0 );
          for ( int i = 0; i < 2; i ++ ) {
            vec3 c = vec3( 0.0, uStripY, i == 0 ? uStripZ.x : uStripZ.y );
            vec3 d = vec3( 0.0, c.y - p.y, c.z - p.z );
            float r = max( length( d ), 0.3 );
            vec3 l = d / r;
            float emit = 0.14 + 0.86 * smoothstep( -0.05, 0.5, l.y );       // the cover faces down; its housing lights the ceiling
            float ndl = dot( nW, l );
            float wrap = saturate( ndl * 0.8 + 0.2 );         // soft, big source
            diff += uStripColor * wrap * emit / r;
            // Representative point: the line point closest to the reflection ray.
            vec3 w0 = p - c;
            float b = rW.x;
            float den = max( 1.0 - b * b, 1e-3 );
            float t = ( w0.x - b * dot( rW, w0 ) ) / den;
            vec3 lp = vec3( t, c.y, c.z );
            vec3 Ls = lp - p;
            float ls = length( Ls );
            vec3 LsV = normalize( ( viewMatrix * vec4( Ls / ls, 0.0 ) ).xyz );
            float ndls = saturate( dot( normal, LsV ) );
            spec += uStripColor * ndls * BRDF_GGX( LsV, geometryViewDir, normal, material ) * emit * 0.35 / max( ls, 0.3 );
          }
          // Fill: the lit ceiling above, warm bounce from the floor and seats below.
          vec3 fill = mix( uFillBottom, uFillTop, nW.y * 0.5 + 0.5 );
          reflectedLight.directDiffuse += ( diff + fill ) * BRDF_Lambert( material.diffuseColor ) * uHIntGain;
          reflectedLight.directSpecular += spec * uHIntGain;
          // Cap the carriage's whole specular (sun, sky env and strips) below the bloom
          // threshold: the sun's glint on a near stainless pole otherwise blooms into a wide halo.
          reflectedLight.directSpecular = min( reflectedLight.directSpecular, vec3( uHIntSpecMax ) );
          reflectedLight.indirectSpecular = min( reflectedLight.indirectSpecular, vec3( uHIntSpecMax ) );
        }`,
      );
    }
    fs = fs.replace(
      '#include <opaque_fragment>',
      /* glsl */ `outgoingLight += hifiRimAcc * mix( vec3( 1.0 ), diffuseColor.rgb * 2.0, 0.5 ) * uHRim;
      ${options.beforeOutput ?? ''}
      ${options.foliage ? 'outgoingLight += vFoliage * hifiTransAcc * diffuseColor.rgb * vec3(1.1, 1.25, 0.6) * 0.9;' : ''}
      #include <opaque_fragment>`,
    );
    fs = fs.replace(
      '#include <fog_fragment>',
      (options.noAerial ? '' : 'gl_FragColor.rgb = hifiAerial( gl_FragColor.rgb, vHWorld );') +
        'gl_FragColor.rgb = clamp( gl_FragColor.rgb, 0.0, 4000.0 );',
    );
    shader.fragmentShader = fs;
    // RE_Direct lives in a chunk; patch its text where it is included.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_physical_pars_fragment>',
      (THREE_CHUNK_LIGHTS_PHYSICAL ?? '')
        .replace(PATCH_RE_DIRECT_FROM, PATCH_RE_DIRECT_TO)
        // Specular keeps the true N·L: the ramp lifts the terminator, and GGX's visibility term
        // blows up where N·L and N·V are both 0.
        .replace(
          'vec3 specularBRDF = BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );',
          'vec3 specularBRDF = BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material ) * ( saturate( hNdl ) / max( dotNL, 1e-3 ) );',
        ),
    );
  };
  material.customProgramCacheKey = () => key;
  return material;
}

let THREE_CHUNK_LIGHTS_PHYSICAL: string | null = null;
/** The lights_physical_pars_fragment chunk text (set from ShaderChunk at startup). */
export function setLightsChunk(chunk: string): void {
  if (!chunk.includes(PATCH_RE_DIRECT_FROM)) console.warn('hifi: RE_Direct patch target not found');
  THREE_CHUNK_LIGHTS_PHYSICAL = chunk;
}

function surfaceOf(options: HifiToonOptions): HifiSurface {
  if (options.surface) return options.surface;
  if (options.map && textures) {
    if (options.map === textures.kawara) return 'atlas';
    if (options.map === textures.grass) return 'grass';
    if (options.map === textures.woodGrain) return 'wood';
    if (options.map === textures.moquette) return 'moquette';
    if (options.map === textures.posters) return 'poster';
  }
  return 'plain';
}

/** The hifi replacement of createToonMaterial. */
export function createHifiToonMaterial(look: Look, options: HifiToonOptions = {}): MeshStandardMaterial {
  void look;
  const surface = surfaceOf(options);
  const maps = textures ? getHifiMaps(textures) : null;
  const params = {
    color: new Color(options.color ?? 0xffffff),
    map: options.map ?? null,
    vertexColors: options.vertexColors ?? false,
    roughness: 0.8,
    metalness: 0,
  };
  let material: MeshStandardMaterial;
  if (surface === 'moquette') {
    material = new MeshPhysicalMaterial({
      ...params,
      roughness: 1,
      sheen: 1,
      sheenRoughness: 0.45,
      sheenColor: new Color(0x8fa0ff),
    });
  } else {
    material = new MeshStandardMaterial(params);
  }
  const useMaps = hifiOn('maps');
  const set = (name: string, scale = 1) => {
    const m = maps?.[name];
    if (!m || !useMaps) return;
    material.normalMap = m.normal;
    material.normalScale = new Vector2(scale, scale);
    material.roughnessMap = m.roughness;
    material.roughness = 1;
  };
  switch (surface) {
    case 'atlas':
      set('atlas', 1.4);
      break;
    case 'grass':
      set('grass', 0.22);
      material.roughness = 1;
      break;
    case 'wood':
      set('wood', 1.2);
      break;
    case 'concrete':
      set('concrete', 1.0);
      break;
    case 'moquette':
      set('moquette', 0.5);
      break;
    case 'wire':
      material.roughness = 0.45;
      material.metalness = 0.2;
      break;
    case 'asphalt':
      set('concrete', 1.5);
      material.color.multiplyScalar(0.9);
      break;
    case 'paint':
      material.roughness = 0.5;
      break;
    case 'lamp':
      material.emissive = new Color(options.color ?? 0xff3020);
      material.emissiveIntensity = 3;
      break;
    case 'panel':
      set('plaster', 0.6);
      material.roughness = 0.6;
      break;
    case 'stainless':
      set('brushed', 0.5);
      material.metalness = 0.85;
      break;
    case 'poster':
      material.roughness = 0.3;
      break;
    case 'floor':
      set('plaster', 0.35);
      material.roughness = 0.42;
      break;
    case 'ceiling':
      set('plaster', 0.25);
      material.roughness = 0.75;
      break;
    case 'strap':
      material.roughness = 0.55;
      break;
    default:
      break;
  }
  const interior = options.light && options.lightColors ? { dir: options.light, colors: options.lightColors } : undefined;
  if (interior) material.envMapIntensity = hifiParam('hifiInteriorEnv', 0.4);
  return patchHifi(material, { interior, noAerial: !!interior, foliage: surface === 'atlas' });
}

/** Hifi outline: a thinner hull whose colour is the base darkened in the HDR scene's units. */
export function hifiOutlineWidthScale(): number {
  return hifiParam('hifiOutline', 0.45);
}

// ---------------------------------------------------------------------------------------------
// The middle band's ground: fields, paddies with rice rows, levees.

export function createHifiGroundMaterial(water: Texture, grass: Texture): MeshStandardMaterial {
  void water;
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  const maps = textures ? getHifiMaps(textures) : null;
  if (maps && hifiOn('maps')) {
    material.normalMap = maps.grass?.normal ?? null;
    material.normalScale = new Vector2(0.2, 0.2);
  }
  // `normalMap` needs uv; the ground has it.
  const uniforms: Record<string, IUniform> = {
    uGrassTex: { value: grass },
    uFieldLow: { value: new Color(ALBEDO.fieldTint[0]) },
    uFieldHigh: { value: new Color(ALBEDO.fieldTint[1]) },
    uLevee: { value: new Color(ALBEDO.fieldTint[2]) },
    uGrassMid: { value: new Color(ALBEDO.grass[1]) },
    uLeveeWidth: { value: LEVEE_WIDTH_M },
    uRiceLow: { value: new Color(ALBEDO.rice[0]) },
    uRiceHigh: { value: new Color(ALBEDO.rice[2]) },
    uRiceRow: { value: RICE_ROW_M },
    uRiceCover: { value: RICE_ROW_COVER },
    uRiceOpacity: { value: RICE_OPACITY },
  };
  Object.assign(uniforms, REFLECTION_UNIFORMS);
  return patchHifi(material, {
    uniforms,
    beginNormal: 'vec3 objectNormal = vec3( 0.0, 1.0, 0.0 );',
    extraVertexPars: /* glsl */ `
      attribute vec2 aLocal; attribute vec2 aSize; attribute float aKind; attribute float aShade;
      varying vec2 vLocal; varying vec2 vSize; varying float vKind; varying float vShade;`,
    extraVertex: 'vLocal = aLocal; vSize = aSize; vKind = aKind; vShade = aShade;',
    extraFragmentPars: /* glsl */ `
      uniform sampler2D uGrassTex;
      uniform sampler2D uRefl; uniform mat4 uReflMat; uniform float uReflOn;
      vec2 hRipple = vec2(0.0);
      uniform vec3 uFieldLow; uniform vec3 uFieldHigh; uniform vec3 uLevee; uniform vec3 uGrassMid;
      uniform float uLeveeWidth; uniform vec3 uRiceLow; uniform vec3 uRiceHigh;
      uniform float uRiceRow; uniform float uRiceCover; uniform float uRiceOpacity;
      varying vec2 vLocal; varying vec2 vSize; varying float vKind; varying float vShade;
      float gHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      float gNoise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), u.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), u.x), u.y); }
      float gFbm(vec2 p) { float s = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { s += a * gNoise(p); p *= 2.03; a *= 0.5; } return s; }
      float hRiceMask; float hLevee; float hWater;
    `,
    afterColor: /* glsl */ `
    {
      vec2 wp = vHWorld.xz;
      // Field colour: patches at several scales, so it is never a flat tint.
      float big = gFbm(wp * 0.035);
      float mid = gFbm(wp * 0.22 + 7.0);
      float fine = gFbm(wp * 1.7 + 3.0);
      vec3 grassTex = texture2D(uGrassTex, vHWorld.xz / 8.0).rgb;
      vec3 field = mix(uGrassMid, grassTex, 0.35) * mix(uFieldLow, uFieldHigh, clamp(vShade + (big - 0.5) * 0.6, 0.0, 1.0));
      field *= 0.78 + 0.35 * mid + 0.12 * (fine - 0.5);
      // Paddy: dark muddy water (it shows mostly by reflection) with rice in rows along the line.
      vec3 waterAlbedo = vec3(0.045, 0.06, 0.05) * (0.8 + 0.4 * mid);
      float rows = vLocal.y / uRiceRow;
      float fw = max(fwidth(rows), 1e-4);
      float d = abs(fract(rows) - 0.5) * 2.0;
      float clump = gNoise(vec2(vLocal.x * 3.0, floor(rows)) ) ;
      float cover = uRiceCover * (0.75 + 0.5 * clump);
      float plants = 1.0 - smoothstep(cover - fw, cover + fw, d);
      plants = mix(plants, cover, smoothstep(0.25, 0.6, fw));
      vec3 rice = mix(uRiceLow, uRiceHigh, clamp(vShade + (mid - 0.5) * 0.8 + (1.0 - d) * 0.3, 0.0, 1.0));
      hWater = step(vKind, 0.5);
      hRiceMask = hWater * plants * uRiceOpacity;
      vec3 paddy = mix(waterAlbedo, rice, hRiceMask);
      vec3 col = mix(field, paddy, hWater);
      // Levees: grassy banks, a fixed width, with worn earth on top.
      vec2 edges = min(vLocal, vSize - vLocal);
      float e = min(edges.x, edges.y);
      float aa = max(fwidth(e), 1e-4);
      hLevee = 1.0 - smoothstep(uLeveeWidth - aa, uLeveeWidth + aa, e);
      vec3 bank = mix(grassTex * uLevee, vec3(0.42, 0.36, 0.26), smoothstep(0.55, 0.8, fine) * 0.5);
      col = mix(col, bank * (0.85 + 0.3 * mid), hLevee);
      diffuseColor.rgb = col;
    }`,
    beforeOutput: /* glsl */ `
    if (uReflOn > 0.5) {
      float open = hWater * (1.0 - hLevee) * (1.0 - hRiceMask);
      if (open > 0.001) {
        vec4 ru = uReflMat * vec4(vHWorld, 1.0);
        vec2 ruv = ru.xy / ru.w + hRipple;
        vec3 refl = texture2D(uRefl, ruv).rgb;
        float NoV = saturate(dot(normal, geometryViewDir));
        float F = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
        // Muddy water: the reflection darkens a little and takes the water's tint.
        vec3 water = outgoingLight;
        outgoingLight = mix(water, refl * vec3(0.86, 0.9, 0.92), clamp(F * 1.1, 0.0, 0.92) * open)
          + water * 0.0;
      }
    }`,
    afterRoughness: /* glsl */ `
      roughnessFactor = mix(0.92, mix(0.05, 0.75, hRiceMask), hWater * (1.0 - hLevee));`,
    afterNormal: /* glsl */ `
    if (hWater * (1.0 - hLevee) > 0.5 && hRiceMask < 0.5) {
      // Ripples on the paddy water: a few travelling waves, in world xz.
      vec2 wp = vHWorld.xz;
      float t = uHTime;
      vec2 g = vec2(0.0);
      g += vec2(0.8, 0.3) * cos(dot(wp, vec2(0.8, 0.3)) * 3.0 + t * 1.3) * 0.5;
      g += vec2(-0.4, 0.9) * cos(dot(wp, vec2(-0.4, 0.9)) * 4.7 + t * 1.7) * 0.35;
      g += vec2(0.2, -1.0) * cos(dot(wp, vec2(0.2, -1.0)) * 9.0 + t * 2.3) * 0.2;
      g += (vec2(gNoise(wp * 2.0), gNoise(wp * 2.0 + 9.0)) - 0.5) * 0.6;
      vec3 nW = normalize(vec3(-g.x * 0.04, 1.0, -g.y * 0.04));
      hRipple = g * 0.0035;
      normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
    }`,
  });
}

// ---------------------------------------------------------------------------------------------
// The far ridges: forested silhouettes in layers, lit softly and dissolved into the sky.

const RIDGE_VERTEX = /* glsl */ `
attribute float aLayer;
attribute float aBelow;
varying float vLayer;
varying float vBelow;
varying float vHeight;
varying vec3 vWorld;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vLayer = aLayer;
  vBelow = aBelow;
  vHeight = position.y;
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const RIDGE_FRAGMENT = /* glsl */ `
${HIFI_UNIFORMS_GLSL}
${HIFI_SKY_GLSL}
${HIFI_AERIAL_GLSL}
uniform vec3 uRidge[RIDGE_LAYERS];
uniform float uFootHeight[RIDGE_LAYERS];
uniform float uFogStep[RIDGE_LAYERS];
varying float vLayer;
varying float vBelow;
varying float vHeight;
varying vec3 vWorld;
float rHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float rNoise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(rHash(i), rHash(i + vec2(1.0, 0.0)), u.x), mix(rHash(i + vec2(0.0, 1.0)), rHash(i + vec2(1.0, 1.0)), u.x), u.y); }
float rFbm(vec2 p) { float s = 0.0; float a = 0.5; for (int i = 0; i < 5; i++) { s += a * rNoise(p); p *= 2.07; a *= 0.5; } return s; }

void main() {
  int layer = int(vLayer + 0.5);
  vec3 base = uRidge[0];
  float foot = uFootHeight[0];
  float fogStep = uFogStep[0];
  for (int i = 1; i < RIDGE_LAYERS; i++) {
    if (i == layer) { base = uRidge[i]; foot = uFootHeight[i]; fogStep = uFogStep[i]; }
  }
  // Forest canopy: clumps of crowns along the slope, with pseudo-normals from the noise so the
  // sun picks out the sides facing it.
  vec2 p = vec2(vWorld.x, vHeight) * vec2(0.05, 0.08) + vLayer * 13.0;
  float n = rFbm(p);
  float e = 0.15;
  float nx = rFbm(p + vec2(e, 0.0)) - n;
  float ny = rFbm(p + vec2(0.0, e)) - n;
  vec3 nrm = normalize(vec3(-nx * 6.0, 0.6 - ny * 4.0, 1.0));
  // The flank's slope along the line from the crest's screen-space derivative: hill sides
  // turned to the sun light up, the others fall into the sky's blue shade.
  float crest = vHeight + vBelow;
  float dx = dFdx(vWorld.x);
  float slope = abs(dx) > 1e-4 ? dFdx(crest) / dx : 0.0;
  slope = clamp(slope, -2.0, 2.0);
  vec3 flank = normalize(vec3(-slope, 1.0, 0.7));
  vec3 nTot = normalize(flank + vec3(nrm.x, 0.0, 0.0) * 0.8);
  float sun = smoothstep(-0.05, 0.35, dot(nTot, uHSunDir)) * (0.55 + 0.45 * smoothstep(0.3, 0.7, n));
  vec3 sky = hifiSkyBase(vec3(0.0, 1.0, 0.0));
  vec3 sunLight = uHSunColor * hifiSkyFex(uHSunDir);
  // Every layer is forest; the aerial perspective, not the albedo, makes the far ones pale.
  vec3 albedo = mix(vec3(0.05, 0.11, 0.06), base, 0.25) * (0.7 + 0.6 * n);
  vec3 color = albedo * (sky * 1.1 + sunLight * sun * 0.9);
  // Haze gathering at the foot.
  float footFog = 1.0 - smoothstep(0.0, foot, vHeight);
  vec3 worldPos = vWorld;
  color = hifiAerial(color, worldPos);
  vec3 hd = normalize(vec3(normalize(vWorld - cameraPosition).x, 0.02, normalize(vWorld - cameraPosition).z));
  // Layered depth, as painted: each ridge layer one more step into the haze (blue-violet).
  vec3 haze = mix(hifiSkyBase(hd), hifiSkyBase(normalize(vec3(hd.x, 0.3, hd.z))), 0.45);
  color = mix(color, haze, clamp(0.36 + fogStep * 0.8, 0.0, 0.92));
  color = mix(color, hifiSkyBase(hd), footFog * 0.35);
  // A thin warm rim on the crest towards the sun.
  vec3 dir = normalize(vWorld - cameraPosition);
  float sunward = pow(max(dot(dir, uHSunDir), 0.0), 4.0);
  float w = max(fwidth(vBelow), 1e-4);
  float rim = 1.0 - smoothstep(w * 0.5, w * 3.0, vBelow);
  color += sunLight * rim * (0.05 + 0.5 * sunward);
  gl_FragColor = vec4(color, 1.0);
}
`;

export function createHifiRidgeMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    name: 'hifi-ridge',
    uniforms: {
      ...HIFI_UNIFORMS,
      uRidge: { value: RIDGE_LAYERS.map((_, i) => new Color(ALBEDO.ridge[Math.min(i, ALBEDO.ridge.length - 1)])) },
      uFootHeight: { value: RIDGE_LAYERS.map((l) => l.minHeight + (l.maxHeight - l.minHeight) * 0.6) },
      uFogStep: { value: RIDGE_LAYERS.map((_, i) => RIDGE_FOG_STEPS[i] ?? 0) },
    },
    defines: { RIDGE_LAYERS: RIDGE_LAYERS.length },
    vertexShader: RIDGE_VERTEX,
    fragmentShader: RIDGE_FRAGMENT,
  });
}

// ---------------------------------------------------------------------------------------------
// The sky dome.

const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #ifndef ENV_BAKE
  gl_Position.z = gl_Position.w * 0.999999;
  #endif
}
`;

export const SKY_FRAGMENT_BODY = /* glsl */ `
${HIFI_UNIFORMS_GLSL}
${HIFI_SKY_GLSL}
`;

export function createHifiSkyMaterial(cloudsGlsl: string, envBake: boolean): ShaderMaterial {
  return new ShaderMaterial({
    name: envBake ? 'hifi-sky-env' : 'hifi-sky',
    uniforms: { ...HIFI_UNIFORMS },
    defines: envBake ? { ENV_BAKE: '' } : {},
    vertexShader: SKY_VERTEX,
    fragmentShader: /* glsl */ `
${SKY_FRAGMENT_BODY}
${cloudsGlsl}
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  vec3 col = hifiSkyBase(d);
  #ifndef ENV_BAKE
    // The sun's disc, limb-darkened, through the atmosphere.
    float cosT = dot(d, uHSunDir);
    float disc = smoothstep(0.99985, 0.99993, cosT);
    col += uHSunColor * hifiSkyFex(uHSunDir) * disc * 60.0;
  #endif
  vec4 c = hifiClouds(d, col);
  col = mix(col, c.rgb, c.a);
  gl_FragColor = vec4(col, 1.0);
}`,
    side: BackSide,
    depthWrite: false,
  });
}

// ---------------------------------------------------------------------------------------------
// The baked cumulus billboards, re-lit: soft volumetric shading from the bake's left/right light
// channels, sun and sky light from the physical model, a silver lining when backlit, detail noise
// on the edges, and haze towards the horizon.

const HIFI_CLOUD_VERTEX = /* glsl */ `
${HIFI_UNIFORMS_GLSL}
uniform float uMirror;
varying vec2 vUv;
varying float vSunRight;
varying float vBacklit;
varying float vHaze;
varying vec3 vView;

void main() {
  vec3 centre = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 toCamera = cameraPosition - centre;
  vec3 facing = normalize(vec3(toCamera.x, 0.0, toCamera.z));
  vec3 right = vec3(facing.z, 0.0, -facing.x);
  vec2 size = vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz));
  vec3 world = centre + right * position.x * size.x + vec3(0.0, position.y * size.y, 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  gl_Position.z = gl_Position.w * 0.999999;
  vUv = vec2(mix(uv.x, 1.0 - uv.x, uMirror), uv.y);
  vec3 view = normalize(centre - cameraPosition);
  vView = normalize(world - cameraPosition);
  vSunRight = smoothstep(-0.5, 0.5, dot(uHSunDir, right));
  vBacklit = smoothstep(0.3, 0.97, dot(view, uHSunDir));
  vHaze = 0.55 * (1.0 - smoothstep(0.0, 0.3, view.y));
}
`;

const HIFI_CLOUD_FRAGMENT = /* glsl */ `
${HIFI_UNIFORMS_GLSL}
${HIFI_SKY_GLSL}
uniform sampler2D uMap;
uniform float uMirror;
varying vec2 vUv;
varying float vSunRight;
varying float vBacklit;
varying float vHaze;
varying vec3 vView;
float cHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float cNoise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(cHash(i), cHash(i + vec2(1.0, 0.0)), u.x), mix(cHash(i + vec2(0.0, 1.0)), cHash(i + vec2(1.0, 1.0)), u.x), u.y); }
float cFbm(vec2 p) { float s = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { s += a * cNoise(p); p *= 2.1; a *= 0.5; } return s; }

void main() {
  vec4 t = texture2D(uMap, vUv);
  // Billowy detail on the density, strongest at the edges.
  float n = cFbm(vUv * vec2(14.0, 7.0) + uMirror * 5.0);
  float dens = t.r + (n - 0.5) * 0.22;
  float base = smoothstep(0.17, 0.32, vUv.y);
  float aw = max(fwidth(dens) * 1.2, 0.012);
  float alpha = smoothstep(0.52 - aw, 0.52 + aw, dens) * mix(smoothstep(0.4, 0.75, dens), 1.0, base);
  if (alpha <= 0.002) discard;
  vec2 lit2 = mix(t.gb, t.bg, uMirror);
  float lit = mix(lit2.x, lit2.y, vSunRight);
  lit = clamp(lit + (n - 0.5) * 0.25, 0.0, 1.0);
  vec3 sunL = uHSunColor * hifiSkyFex(uHSunDir);
  vec3 skyUp = hifiSkyBase(vec3(0.0, 1.0, 0.0));
  vec3 skyHz = hifiSkyBase(normalize(vec3(vView.x, 0.05, vView.z)));
  // Thick cloud: ambient from the sky above, darker towards the flat base; sunlight wraps softly.
  float thick = smoothstep(0.5, 0.95, dens);
  vec3 lav = uHPSkyUpper / max(dot(uHPSkyUpper, vec3(0.2126, 0.7152, 0.0722)), 1e-3);
  vec3 amb = mix(skyHz, skyUp, 0.6) * mix(1.6, 1.0, thick) * mix(0.8, 1.0, base);
  amb = mix(amb, lav * dot(amb, vec3(0.2126, 0.7152, 0.0722)), 0.45);
  float sunShade = smoothstep(0.1, 0.8, lit) * mix(1.0, 0.45, vBacklit);
  vec3 col = amb * 1.3 + sunL * sunShade * 3.2;
  // Silver lining: thin edges glow when the sun is behind.
  float edge = 1.0 - smoothstep(0.52, 0.7, dens);
  col += sunL * edge * (0.25 + 2.5 * vBacklit);
  col = mix(col, skyHz, vHaze);
  gl_FragColor = vec4(col, alpha);
}
`;

export function createHifiCloudMaterial(map: Texture, mirror: boolean): ShaderMaterial {
  return new ShaderMaterial({
    name: 'hifi-sky-cloud',
    uniforms: { ...HIFI_UNIFORMS, uMap: { value: map }, uMirror: { value: mirror ? 1 : 0 } },
    vertexShader: HIFI_CLOUD_VERTEX,
    fragmentShader: HIFI_CLOUD_FRAGMENT,
    transparent: true,
    depthWrite: false,
  });
}
