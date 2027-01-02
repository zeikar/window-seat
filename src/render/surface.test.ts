import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BackSide,
  BoxGeometry,
  Color,
  InstancedMesh,
  Matrix3,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Quaternion,
  ShaderMaterial,
  Texture,
  Vector2,
  Vector3,
  type Camera,
  type Group,
  type Scene,
  type WebGLRenderer,
  Vector4,
} from 'three';
import { describe, expect, it } from 'vitest';
import { BLOOM, CAMERA_ACROSS_AISLE, CAMERA_HEIGHT, EDGE_LIGHT, OUTLINE_DARKEN, OUTLINE_FADE_FAR_M, OUTLINE_WIDTH_PX, SUN_SHADOW_FADE_FRACTION, SUN_SHADOW_FIT_MARGIN_M, TRACK_POLES } from '../config';
import {
  ORM_OCCLUSION_SCALE,
  ORM_VARIATION,
  STEPPED_HIGHLIGHT,
  SURFACE_KEYS,
  SURFACE_MAPS,
  SURFACES,
  surfaceAlbedo,
  surfaceNormalStrength,
  WINDOW_GLOW,
} from '../materials';
import { ALBEDO, DUSK, GOLDEN_HOUR, NEUTRAL_ALBEDO, NIGHT, type Palette, SUMMER_DAY, VILLAGE } from '../palette';
import {
  applyPalette,
  createLightColors,
  createLook,
  createOutline,
  createOutlineMaterial,
  createSingle,
  createSurfaceMaterial,
  envBrdf,
  fresnel90,
  ggxD,
  LAMP_KINDS,
  EARLY,
  LAMP_EARLY,
  LAMP_MOMENTS,
  LAMPS_CAST_FROM,
  lampOnAt,
  lampU,
  WASHING_IN,
  washingIn,
  washingV,
  tenderV,
  outlineClip,
  outlineColor,
  outlineWidthAt,
  rampLevel,
  schlickFresnel,
  setDepthEdges,
  setOutlineViewport,
  setSurfaceQuality,
  surfaceTextures,
  shadeDiffuse,
  shadeSurface,
  smithV,
  surfaceEnvSpecular,
  surfaceNormalMaps,
  surfaceRampLevel,
  surfaceSkyLight,
  SURFACE_BRDF_GLSL,
  SURFACE_HOOKS_GLSL,
  SURFACE_MAPS_GLSL,
  SURFACE_RAMP_GLSL,
  SURFACE_SHADOW_GLSL,
  type LightColorUniforms,
  type Look,
} from './surface';
import { HOUSE_LAMPS } from './houseMesh';
import { getBakedTextures } from './bake';
import { STATION_ATLAS_HEIGHT, STATION_ATLAS_SIZE, STATION_MAP_SCALE } from './stationAtlas';
import { INK_LEVELS } from './post/edges';
import { CabinLight } from './light/cabin';
import { CpuSkySh, createSh, evalSh, skyLightSh } from './light/ibl';
import { SHADOW_DEFINE, SHADOW_FRAGMENT_GLSL, shadowReceiversOn } from './light/shadows';
import { WATER_GLSL } from './water/waterShading';
import { createWatersideMaterial } from './watersideMaterial';
import { Carriage, CABIN_OPENING } from './Carriage';
import { World } from './World';
import { createGroundMaterial } from './worldMaterials';
import { labOf, linearToSrgb, mapRgb } from '../testing/color';

const hueDeg = (c: Color): number => c.getHSL({ h: 0, s: 0, l: 0 }).h * 360;
const hueDistance = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};
/** Relative luminance of a linear colour. */
const luma = (c: Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
/** Linear-space colour from an sRGB palette number. */
const linear = (hex: number): Color => new Color(hex);
/** A linear colour as the screen shows it: 8-bit sRGB, clamped. */
const bytes = (c: Color): number[] => {
  const s = c.clone().convertLinearToSRGB();
  return [s.r, s.g, s.b].map((v) => Math.round(Math.min(Math.max(v, 0), 1) * 255));
};

/**
 * The Phase 1 toon material's CPU mirror (`shadeToon`, removed by #50), kept as the reference
 * the surface material's diffuse must match.
 */
function oldShadeToon(look: Look, base: Color, nDotL: number, lightColors?: LightColorUniforms): Color {
  const u = lightColors ?? look.uniforms;
  const level = rampLevel(look.palette.ramp, Math.min(Math.max(nDotL, 0), 1));
  const lift = look.uniforms.uShadowLift.value.clone().multiplyScalar(1 - level);
  const light = (c: 'r' | 'g' | 'b'): number =>
    u.uShadowTint.value[c] + (u.uSunColor.value[c] - u.uShadowTint.value[c]) * level + u.uAmbient.value[c];
  return new Color(
    base.r * light('r') + lift.x * u.uShadowTint.value.r,
    base.g * light('g') + lift.y * u.uShadowTint.value.g,
    base.b * light('b') + lift.z * u.uShadowTint.value.b,
  );
}

const UP = new Vector3(0, 1, 0);
/** A light at a given N·L to the normal `UP`, tilted about z, on the +x side. */
const lightAt = (nDotL: number): Vector3 => {
  const c = Math.min(Math.max(nDotL, -1), 1);
  return new Vector3(Math.sqrt(1 - c * c), c, 0);
};
/** The view straight down the normal. */
const HEAD_ON = UP;

const SAMPLE_BASES: Record<string, Color> = {
  grey: new Color().setScalar(0.5),
  grass: linear(ALBEDO.grass[2]),
  wood: linear(ALBEDO.woodGrain[2]),
  water: linear(ALBEDO.paddyWater[2]),
};

/** The ramp's band edges in N·L. */
const EDGES = GOLDEN_HOUR.ramp.slice(1).map((stop) => stop.from);

describe('surface shading (the CPU mirror)', () => {
  const look = createLook(GOLDEN_HOUR);

  it('keeps the old toon diffuse within 2/255 away from soft band edges: a dielectric row on its base, stainless and a house’s windows (the metals) on their dielectric part', () => {
    // The exceptions: a metal's diffuse is its dielectric part's, the old diffuse of the base
    // × (1 − metalness), so stainless's diffuse is 45% under the old toon's.
    // A house's window is part mirror (materials.ts, windowPane).
    expect(SURFACE_KEYS.filter((key) => SURFACES[key].metalness > 0)).toEqual(['stainless', 'windowPane']);
    let compared = 0;
    for (const key of SURFACE_KEYS) {
      const row = SURFACES[key];
      const bases = { ...SAMPLE_BASES, own: linear(surfaceAlbedo(key)) };
      for (const [name, base] of Object.entries(bases)) {
        const dielectric = base.clone().multiplyScalar(1 - row.metalness);
        for (let i = 0; i <= 100; i++) {
          const nDotL = i / 100 - 0.0001;
          if (EDGES.some((edge) => Math.abs(nDotL - edge) <= row.rampSoftness + 0.005)) continue;
          const shaded = shadeSurface(look, key, base, { normal: UP, view: HEAD_ON, light: lightAt(nDotL) });
          const old = oldShadeToon(look, dielectric, nDotL);
          const got = bytes(shaded.diffuse);
          const want = bytes(old);
          for (let c = 0; c < 3; c++) {
            expect(Math.abs(got[c]! - want[c]!), `${key} ${name} N·L ${nDotL}: ${got} vs ${want}`).toBeLessThanOrEqual(2);
          }
          compared++;
        }
      }
    }
    expect(compared).toBeGreaterThan(SURFACE_KEYS.length * 5 * 80);
  });

  for (const key of SURFACE_KEYS) {
    it(`shifts the shadow of ${key} towards blue-violet: its blue/red ratio is 1.3× the lit band's or more`, () => {
      const bases = { ...SAMPLE_BASES, own: linear(surfaceAlbedo(key)) };
      for (const [name, base] of Object.entries(bases)) {
        const lit = shadeSurface(look, key, base, { normal: UP, view: HEAD_ON, light: lightAt(0.8) }).color.clone();
        const shadow = shadeSurface(look, key, base, { normal: UP, view: HEAD_ON, light: lightAt(-0.3) }).color.clone();
        const where = `${key} ${name}: lit ${lit.getHexString()}, shadow ${shadow.getHexString()}`;
        expect(shadow.b / shadow.r, where).toBeGreaterThan((lit.b / lit.r) * 1.3);
        // Darker, but never black.
        expect(luma(shadow), where).toBeLessThan(luma(lit));
        expect(luma(shadow), where).toBeGreaterThan(luma(lit) * 0.15);
      }
    });
  }

  it('turns a hull to the low sun’s light by its side in the world, on what is round alone and in no cast shadow (#303)', () => {
    const hull = createOutlineMaterial(createLook(GOLDEN_HOUR), ALBEDO.concrete[0]);
    const glsl = normaliseGlsl(hull.fragmentShader);
    // A flat face's normal is the same all over it.
    expect(glsl).toContain(normaliseGlsl('float gold = uEdgeLight * uOutlineSun * step(1e-4, dot(fwidth(vNormalW), vec3(1.0)));'));
    expect(glsl).toContain(normaliseGlsl('dot(normalize(vNormalW), uSunDir));'));
    expect(glsl).toContain(normaliseGlsl('mix(color, uSunColor, gold * sunShadow())'));
  });

  it('draws the outline along the top of what carries snow in the snow’s shade, and keeps the ink indoors, on wires and down the sides (#368)', () => {
    const glsl = normaliseGlsl(createOutlineMaterial(createLook(GOLDEN_HOUR), ALBEDO.concrete[0]).fragmentShader);
    expect(glsl).toContain(normaliseGlsl('if (uSnow * uOutlineSun > 0.0 && uWirePixel <= 0.0 && vNormalW.y > 0.1) color = mix(color,'));
    expect(glsl).toContain(normaliseGlsl('smoothstep(0.1, 0.4, normalize(vNormalW).y) * snowOpen(vWorld));'));
  });

  it('draws a band of the low sun down the side of what is round: in the golden hour alone, never in a cast shadow, and never over a flat face (#303)', () => {
    const grey = SAMPLE_BASES.grey!;
    const side = new Vector3(1, 0, 0);
    // Seen flat along its side; and one that faces the eye.
    const grazing = new Vector3(0.3, 0, 1).normalize();
    const at = (hour: Palette, view: Vector3, shadow = 1, round = 1): number => {
      const over = createLook(hour);
      const plain = createLook({ ...hour, edgeLight: 0 });
      const [a, b] = [over, plain].map((l) => shadeSurface(l, 'concrete', grey, { normal: side, view, light: new Vector3(0.95, 0.31, 0) }, { shadow, round }).color);
      return luma(a!) / luma(b!);
    };
    expect(at(GOLDEN_HOUR, grazing)).toBeGreaterThan(1.2);
    expect(at(GOLDEN_HOUR, side)).toBe(1);
    expect(at(GOLDEN_HOUR, grazing, 0)).toBe(1);
    expect(at(GOLDEN_HOUR, grazing, 1, 0)).toBe(1);
    for (const hour of [SUMMER_DAY, DUSK, NIGHT]) expect(at(hour, grazing)).toBe(1);
  });

  it('shades a neutral surface warm in the light and cool in shadow, and keeps white in shadow near white', () => {
    const grey = SAMPLE_BASES.grey!;
    const lit = hueDeg(shadeSurface(look, 'concrete', grey, { normal: UP, view: HEAD_ON, light: lightAt(1) }).color);
    const shadow = hueDeg(shadeSurface(look, 'concrete', grey, { normal: UP, view: HEAD_ON, light: lightAt(0) }).color);
    expect(lit).toBeGreaterThan(15);
    expect(lit).toBeLessThan(60);
    expect(shadow).toBeGreaterThan(220);
    expect(shadow).toBeLessThan(280);
    // The two differ in temperature, not only in brightness: b* is yellow over blue.
    const lab = (base: Color, nDotL: number): [number, number, number] =>
      labOf(mapRgb(shadeSurface(look, 'concrete', base, { normal: UP, view: HEAD_ON, light: lightAt(nDotL) }).color, linearToSrgb));
    expect(lab(grey, 1)[2]).toBeGreaterThan(15);
    expect(lab(grey, 0)[2]).toBeLessThan(-5);
    // The tint cools a white in shade and no more (#128): at most half the chroma (29) it had when
    // white read as violet. The sky's own colour is held to the same in light/ibl.test.ts.
    const [, a, b] = lab(linear(NEUTRAL_ALBEDO), 0);
    expect(Math.hypot(a, b)).toBeLessThan(14.5);
  });

  it('keeps three flat bands, with soft edges that rise steadily across the row softness', () => {
    const shades = new Set<string>();
    for (let i = 0; i <= 100; i++) {
      const nDotL = i / 100;
      if (EDGES.some((edge) => Math.abs(nDotL - edge) <= SURFACES.concrete.rampSoftness)) continue;
      shades.add(shadeDiffuse(look, 'concrete', SAMPLE_BASES.grey!, nDotL, new Color()).getHexString());
    }
    expect(shades.size).toBe(3);
    // Across an edge the level rises without a step, and is halfway at the edge itself.
    const soft = SURFACES.concrete.rampSoftness;
    for (const [i, edge] of EDGES.entries()) {
      const below = GOLDEN_HOUR.ramp[i]!.level;
      const above = GOLDEN_HOUR.ramp[i + 1]!.level;
      let previous = below;
      for (let t = -1; t <= 1; t += 0.1) {
        const level = surfaceRampLevel(look, edge + t * soft, soft);
        expect(level).toBeGreaterThanOrEqual(previous - 1e-12);
        expect(level - previous).toBeLessThan((above - below) * 0.2);
        previous = level;
      }
      expect(surfaceRampLevel(look, edge, soft)).toBeCloseTo((below + above) / 2, 9);
    }
    // At softness 0 it is the hard ramp.
    for (let i = 0; i <= 100; i++) expect(surfaceRampLevel(look, i / 100, 0)).toBe(rampLevel(GOLDEN_HOUR.ramp, i / 100));
    // Between two hours the hour's own softness holds, and the world's texture has the same.
    const between = createLook({ ...GOLDEN_HOUR, rampSoft: 0.08 });
    for (let i = 0; i <= 100; i++) expect(surfaceRampLevel(between, i / 100, 0.02)).toBeCloseTo(rampLevel(GOLDEN_HOUR.ramp, i / 100, 0.08), 12);
  });

  it('shades with the colours of a light of its own', () => {
    const colors = createLightColors(0xfffaf0, 0x7b87c4, 0x15161f);
    const lit = shadeDiffuse(look, 'carriagePanel', new Color(1, 1, 1), 1, new Color(), colors);
    expect(lit.r).toBeCloseTo(colors.uSunColor.value.r + colors.uAmbient.value.r, 9);
    // Its environment term reflects the room that light fills (half lit, half in its shadow
    // tint), not the sky.
    const shaded = shadeSurface(look, 'stainless', new Color(1, 1, 1), { normal: UP, view: HEAD_ON, light: UP }, { lightColors: colors });
    const room = colors.uShadowTint.value.clone().lerp(colors.uSunColor.value, 0.5).add(colors.uAmbient.value);
    expect(shaded.environment.b / shaded.environment.r).toBeCloseTo(room.b / room.r, 9);
  });
});

describe('a baked ORM map in the CPU mirror', () => {
  const look = createLook(GOLDEN_HOUR);
  const base = new Color().setScalar(0.5);

  it('occludes the sky’s light in a crevice, and the sun’s by part of it, as the shader does', () => {
    const u = look.uniforms;
    for (const nDotL of [-0.3, 0.8]) {
      const open = shadeSurface(look, 'moquette', base, { normal: UP, view: HEAD_ON, light: lightAt(nDotL) });
      const occluded = shadeSurface(look, 'moquette', base, { normal: UP, view: HEAD_ON, light: lightAt(nDotL) }, { occlusion: 0.6 });
      expect(luma(occluded.diffuse), `N·L ${nDotL}`).toBeLessThan(luma(open.diffuse));
      expect(luma(occluded.environment)).toBeCloseTo(luma(open.environment) * 0.6, 10);
      // The light the ramp mixes: the tint and ambient × 0.6, the sun × (1 − sun share × 0.4).
      const level = surfaceRampLevel(look, Math.max(nDotL, 0), SURFACES.moquette.rampSoftness);
      const sun = 1 - ORM_VARIATION.sun * 0.4;
      const light = (c: 'r' | 'g' | 'b'): number =>
        u.uShadowTint.value[c] * 0.6 + (u.uSunColor.value[c] * sun - u.uShadowTint.value[c] * 0.6) * level + u.uAmbient.value[c] * 0.6;
      const lift = u.uShadowLift.value.clone().multiplyScalar(1 - level);
      expect(occluded.diffuse.r).toBeCloseTo(0.5 * light('r') + lift.x * u.uShadowTint.value.r, 10);
      expect(occluded.diffuse.b).toBeCloseTo(0.5 * light('b') + lift.z * u.uShadowTint.value.b, 10);
    }
  });

  it('brightens a ridge as it darkens a crevice: occlusion about a mean of 1, lit in proportion', () => {
    const shade = (nDotL: number, occlusion: number): number =>
      luma(shadeSurface(look, 'moquette', base, { normal: UP, view: HEAD_ON, light: lightAt(nDotL) }, { occlusion }).diffuse);
    // In the shadow band the light is linear in the occlusion, so a crevice and a ridge either
    // side of 1 average to the flat row: the relief moves light about and darkens nothing.
    expect((shade(-0.3, 0.7) + shade(-0.3, 1.3)) / 2).toBeCloseTo(shade(-0.3, 1), 10);
    // In the light a ridge keeps the sky light it gains beyond the sun's share, a little more.
    const lit = (shade(0.8, 0.7) + shade(0.8, 1.3)) / 2;
    expect(lit).toBeGreaterThanOrEqual(shade(0.8, 1));
    expect(lit).toBeLessThan(shade(0.8, 1) * 1.05);
    for (const nDotL of [-0.3, 0.8]) expect(shade(nDotL, 1.3)).toBeGreaterThan(shade(nDotL, 1));
    // The shader decodes the map's byte the same way, by the table's scale.
    expect(normaliseGlsl(SURFACE_MAPS_GLSL)).toContain('orm.r*SURFACE_OCCLUSION_SCALE');
    const flat = createLook(GOLDEN_HOUR);
    setSurfaceQuality(flat, 'low');
    expect(createSurfaceMaterial(flat, 'wood').defines).not.toHaveProperty('SURFACE_OCCLUSION_SCALE');
    const mapped = createLook(GOLDEN_HOUR);
    setSurfaceQuality(mapped, 'high');
    expect(Number(createSurfaceMaterial(mapped, 'wood').defines.SURFACE_OCCLUSION_SCALE)).toBe(ORM_OCCLUSION_SCALE);
  });

  it('never brightens a surface in shadow, a ridge (occlusion over 1) or a crevice', () => {
    for (const occlusion of [ORM_VARIATION.occlusion, 0.8, 1, 1.3, 1 / ORM_VARIATION.occlusion]) {
      let last = -Infinity;
      for (let nDotL = 0; nDotL <= 1.0001; nDotL += 0.02) {
        // From the shadow band to the light it rises (or holds), as without a map: so a cast
        // shadow, which lowers N·L × shadow, never brightens it (e2e/shadowProbe.ts).
        const value = luma(shadeDiffuse(look, 'concrete', base, nDotL, new Color(), undefined, { occlusion }));
        expect(value, `occlusion ${occlusion}, N·L ${nDotL.toFixed(2)}`).toBeGreaterThanOrEqual(last - 1e-12);
        last = value;
      }
    }
  });

  it('takes the map’s roughness and metalness in place of the row’s', () => {
    const geometry = { normal: UP, view: lightAt(0.6).clone().setX(-lightAt(0.6).x), light: lightAt(0.6) };
    const smooth = shadeSurface(look, 'wood', base, geometry, { roughness: 0.3 });
    const row = shadeSurface(look, 'wood', base, geometry);
    expect(luma(smooth.specular)).toBeGreaterThan(luma(row.specular));
    const metal = shadeSurface(look, 'wood', base, geometry, { metalness: 1 });
    expect(luma(metal.diffuse)).toBeLessThan(luma(row.diffuse) * 0.2);
  });
});

describe('GGX specular', () => {
  const look = createLook(GOLDEN_HOUR);

  it('matches the reference energy at normal incidence: F0 / (4 α²) × the sun', () => {
    for (const roughness of [0.1, 0.25, 0.5, 0.75, 1]) {
      const alpha = roughness * roughness;
      // D = 1 / (π α²) and V = 1/4 where N, V and L coincide.
      expect(ggxD(1, alpha) * Math.PI * alpha * alpha).toBeCloseTo(1, 12);
      expect(smithV(1, 1, alpha)).toBeCloseTo(0.25, 12);
      expect(schlickFresnel(0.04, 1)).toBeCloseTo(0.04, 12);
      const shaded = shadeSurface(look, 'plastic', new Color(1, 1, 1), { normal: UP, view: UP, light: UP }, { roughness });
      const sun = look.uniforms.uSunColor.value;
      const reference = (SURFACES.plastic.f0 / (4 * alpha * alpha)) * GOLDEN_HOUR.specularIntensity;
      expect(shaded.specular.r / (reference * sun.r)).toBeCloseTo(1, 9);
      expect(shaded.specular.b / (reference * sun.b)).toBeCloseTo(1, 9);
    }
  });

  it('is a normalised distribution with Smith visibility that conserves energy', () => {
    // ∫ D(h) (n·h) dω = 1, and the white-furnace albedo E = ∫ D V (n·l) dω at normal incidence
    // is at most 1, nearer 1 the smoother: single-scattering GGX loses energy to roughness,
    // down to exactly 1 - ln 2 at roughness 1 (D = 1/π, V = 1 / (2 (1 + n·l))).
    const steps = 4000;
    let previous = 1;
    for (const roughness of [0.3, 0.5, 0.75, 1]) {
      const alpha = roughness * roughness;
      let norm = 0;
      let albedo = 0;
      for (let i = 0; i < steps; i++) {
        const theta = ((i + 0.5) / steps) * (Math.PI / 2);
        const dOmega = 2 * Math.PI * Math.sin(theta) * (Math.PI / 2 / steps);
        norm += ggxD(Math.cos(theta), alpha) * Math.cos(theta) * dOmega;
        // At normal incidence, h sits at half l's angle from n.
        const nDotL = Math.cos(theta);
        albedo += ggxD(Math.cos(theta / 2), alpha) * smithV(nDotL, 1, alpha) * nDotL * dOmega;
      }
      expect(norm, `roughness ${roughness}`).toBeCloseTo(1, 2);
      expect(albedo, `roughness ${roughness}`).toBeLessThanOrEqual(previous);
      if (roughness <= 0.5) expect(albedo, `roughness ${roughness}`).toBeGreaterThan(0.85);
      previous = albedo;
    }
    expect(previous).toBeCloseTo(1 - Math.LN2, 5);
  });

  it('puts a warm highlight where the sun mirrors into the eye, brightest on smooth surfaces', () => {
    const l = new Vector3(1, 1, 0).normalize();
    const v = new Vector3(-1, 1, 0).normalize();
    const base = linear(surfaceAlbedo('plastic'));
    const mirror = shadeSurface(look, 'plastic', base, { normal: UP, view: v, light: l }).specular.clone();
    expect(luma(mirror)).toBeGreaterThan(0.1);
    expect(mirror.r).toBeGreaterThan(mirror.b);
    const rough = shadeSurface(look, 'concrete', base, { normal: UP, view: v, light: l }).specular.clone();
    expect(luma(rough)).toBeLessThan(luma(mirror) * 0.2);
    // Off the mirror direction, it falls away.
    const off = shadeSurface(look, 'plastic', base, { normal: UP, view: new Vector3(-0.2, 1, 0.9).normalize(), light: l }).specular;
    expect(luma(off)).toBeLessThan(luma(mirror) * 0.1);
  });

  it('steps a surface’s highlight into a flat, hard-edged one when its row asks', () => {
    const l = new Vector3(1, 1, 0).normalize();
    const v = new Vector3(-1, 1, 0).normalize();
    const base = linear(surfaceAlbedo('stainless'));
    const inside = shadeSurface(look, 'stainless', base, { normal: UP, view: v, light: l }).specular.clone();
    const f0 = SURFACES.stainless.f0 + (base.r - SURFACES.stainless.f0) * SURFACES.stainless.metalness;
    expect(inside.r).toBeCloseTo(
      schlickFresnel(f0, l.dot(new Vector3().addVectors(l, v).normalize())) * STEPPED_HIGHLIGHT.level * look.uniforms.uSunColor.value.r,
      9,
    );
    const outside = shadeSurface(look, 'stainless', base, { normal: UP, view: new Vector3(-0.2, 1, 0.9).normalize(), light: l }).specular;
    expect(outside.getHex()).toBe(0);
  });

  it('reflects the palette’s sky light, weighted by the environment BRDF', () => {
    const base = linear(surfaceAlbedo('concrete'));
    const shaded = shadeSurface(look, 'concrete', base, { normal: UP, view: HEAD_ON, light: lightAt(0.5) });
    const [scale, bias] = envBrdf(1, SURFACES.concrete.roughness);
    const fill = look.uniforms.uShadowTint.value.clone().add(look.uniforms.uAmbient.value);
    expect(shaded.environment.r).toBeCloseTo((SURFACES.concrete.f0 * scale + bias) * fill.r, 12);
    // Grazing views reflect more (Fresnel).
    const grazing = shadeSurface(look, 'concrete', base, { normal: UP, view: new Vector3(1, 0.1, 0).normalize(), light: lightAt(0.5) });
    expect(luma(grazing.environment)).toBeGreaterThan(luma(shaded.environment));
  });

  it('rims silhouettes turned to the sun, and nothing face-on or on the far side', () => {
    const sun = new Vector3(1, 0.2, -0.5).normalize();
    const base = linear(surfaceAlbedo('concrete'));
    // A grazing view of a face turned to the sun, the sun beyond it.
    const view = new Vector3(-0.2, 0, 1).normalize();
    const normal = new Vector3(1, 0, 0.15).normalize();
    const rim = shadeSurface(look, 'concrete', base, { normal, view, light: sun }).rim.clone();
    expect(luma(rim)).toBeGreaterThan(0.02);
    expect(rim.r).toBeGreaterThan(rim.b);
    const away = shadeSurface(look, 'concrete', base, { normal: normal.clone().negate().setZ(0.15).normalize(), view, light: sun }).rim;
    expect(luma(away)).toBe(0);
    const faceOn = shadeSurface(look, 'concrete', base, { normal: view, view, light: sun }).rim;
    expect(luma(faceOn)).toBe(0);
    // Its strength is the palette's.
    const own = createLook({ ...GOLDEN_HOUR, rimIntensity: GOLDEN_HOUR.rimIntensity * 2 });
    const double = shadeSurface(own, 'concrete', base, { normal, view, light: sun }).rim;
    expect(double.r).toBeCloseTo(rim.r * 2, 9);
  });
});

describe('the surface material', () => {
  it('shares one set of look uniform objects across materials', () => {
    const look = createLook(GOLDEN_HOUR);
    const a = createSurfaceMaterial(look, 'grass', { color: ALBEDO.grass[1] });
    const b = createSurfaceMaterial(look, 'wood', { color: ALBEDO.woodGrain[1] });
    const outline = createOutlineMaterial(look, ALBEDO.woodGrain[1]);
    for (const name of ['uSunDir', 'uSunColor', 'uShadowTint', 'uAerialExtinction', 'uFogDensity', 'uFogFalloff', 'uFogMax', 'uAerialSky', 'uSkyViewLut', 'uSunFlat', 'uRampEdges', 'uRimIntensity']) {
      expect(a.uniforms[name], name).toBe(look.uniforms[name]);
      expect(b.uniforms[name], name).toBe(look.uniforms[name]);
      expect(outline.uniforms[name], name).toBe(look.uniforms[name]);
    }
    // Per-material values stay per material.
    expect(a.uniforms.uBaseColor).not.toBe(b.uniforms.uBaseColor);
    expect(a.uniforms.uRoughness).not.toBe(b.uniforms.uRoughness);
  });

  it('takes its parameters from its row of the table, and its colour from the palette', () => {
    const look = createLook(GOLDEN_HOUR);
    for (const key of SURFACE_KEYS) {
      const row = SURFACES[key];
      const material = createSurfaceMaterial(look, key);
      expect(material.name).toBe('surface');
      expect(material.uniforms.uRoughness!.value, key).toBe(row.roughness);
      expect(material.uniforms.uMetalness!.value, key).toBe(row.metalness);
      expect(material.uniforms.uF0!.value, key).toBe(row.f0);
      expect(material.uniforms.uRim!.value, key).toBe(row.rim);
      expect(material.uniforms.uRampSoftness!.value, key).toBe(row.rampSoftness);
      expect(material.uniforms.uNormalStrength!.value, key).toBe(surfaceNormalStrength(key));
      expect(material.uniforms.uBaseColor!.value.getHex(), key).toBe(new Color(surfaceAlbedo(key)).getHex());
      expect('SURFACE_STEPPED_HIGHLIGHT' in material.defines, key).toBe(row.steppedHighlight);
    }
    // A colour of its own replaces the row's.
    const roof = createSurfaceMaterial(look, 'paintedMetal', { color: ALBEDO.concrete[0] });
    expect(roof.uniforms.uBaseColor!.value.getHex()).toBe(new Color(ALBEDO.concrete[0]).getHex());
  });

  it('reaches every material when a palette is applied, in place', () => {
    const look = createLook(GOLDEN_HOUR);
    const material = createSurfaceMaterial(look, 'concrete');
    const sunColor = look.uniforms.uSunColor.value;
    const other: Palette = { ...GOLDEN_HOUR, sun: 0x808080, sunAzimuthDeg: -90 };
    applyPalette(look, other);
    expect(look.uniforms.uSunColor.value).toBe(sunColor);
    expect(material.uniforms.uSunColor!.value.getHex()).toBe(0x808080);
    expect(material.uniforms.uSunDir!.value.x).toBeCloseTo(-Math.cos((other.sunElevationDeg * Math.PI) / 180), 6);
  });

  it('is seen through the atmosphere, its aerial perspective and height fog, by the aerial-perspective hook', () => {
    const look = createLook(GOLDEN_HOUR);
    const material = createSurfaceMaterial(look, 'concrete');
    expect(material.fragmentShader).toContain('vec3 surfaceAerial(vec3 color, vec3 world) { return applyAtmosphereAt(color, world); }');
    expect(material.fragmentShader).toContain('vec3 atmosphereBlend(vec3 color, vec3 sky, vec3 through)');
    expect(look.uniforms.uFogDensity.value).toBeCloseTo((GOLDEN_HOUR.fogDensity / 1000) * Math.exp(-GOLDEN_HOUR.fogFalloff * CAMERA_HEIGHT), 12);
    expect(look.uniforms.uFogMax.value).toBe(GOLDEN_HOUR.fogMax);
  });

  it('has a hook for normal maps, shadows, image-based light and aerial perspective, defaulting to today’s look', () => {
    const shader = createSurfaceMaterial(createLook(GOLDEN_HOUR), 'concrete').fragmentShader;
    for (const hook of ['SURFACE_NORMAL_MAP', 'SURFACE_SHADOWS', 'SURFACE_IBL', 'SURFACE_AERIAL']) {
      expect(shader, hook).toContain(`#ifndef ${hook}`);
    }
    expect(shader).toContain('n = surfaceNormal(n);');
    expect(shader).toContain('float shadow = surfaceShadow();');
    expect(shader).toContain('surfaceRamp(ndl * shadow, uRampSoftness)');
    expect(shader).toContain('vec3 sky = surfaceSkyLight(n);');
    expect(shader).toContain('surfaceEnvRadiance(reflect(-v, n), n, a, sky)');
    expect(shader).toContain('surfaceAerial(color, vWorld)');
  });

  it('reflects the analytic sky only on presets that ask, following a preset change', () => {
    const look = createLook(GOLDEN_HOUR);
    const before = createSurfaceMaterial(look, 'concrete');
    const gone = createSurfaceMaterial(look, 'concrete');
    gone.dispose();
    expect(surfaceEnvSpecular(look)).toBe(false);
    expect(before.defines).not.toHaveProperty('SURFACE_ENV_SPECULAR');
    expect(before.fragmentShader).toContain('skyColor(normalize(mix(r, n, a)))');
    const version = before.version;
    setSurfaceQuality(look, 'high');
    expect(surfaceEnvSpecular(look)).toBe(true);
    expect(before.defines).toHaveProperty('SURFACE_ENV_SPECULAR');
    expect(before.version).toBeGreaterThan(version);
    expect(createSurfaceMaterial(look, 'wood').defines).toHaveProperty('SURFACE_ENV_SPECULAR');
    // A disposed material is no longer followed.
    expect(gone.defines).not.toHaveProperty('SURFACE_ENV_SPECULAR');
    // Another HDR preset changes nothing; Low strips it again.
    const steady = before.version;
    setSurfaceQuality(look, 'medium');
    expect(before.version).toBe(steady);
    setSurfaceQuality(look, 'low');
    expect(before.defines).not.toHaveProperty('SURFACE_ENV_SPECULAR');
    // Each look keeps its own.
    expect(surfaceEnvSpecular(createLook(GOLDEN_HOUR))).toBe(false);
  });

  it('takes a light of its own, still shading through the shared ramp', () => {
    const look = createLook(GOLDEN_HOUR);
    const light = new Vector3(0, 1, 0);
    const material = createSurfaceMaterial(look, 'plastic', { light });
    expect(material.uniforms.uSunDir!.value).toBe(light);
    expect(material.uniforms.uSunDir).not.toBe(look.uniforms.uSunDir);
    for (const name of ['uSunColor', 'uShadowTint', 'uAmbient', 'uRampEdges', 'uRampLevels']) {
      expect(material.uniforms[name], name).toBe(look.uniforms[name]);
    }
    expect(createSurfaceMaterial(look, 'plastic').uniforms.uSunDir).toBe(look.uniforms.uSunDir);
  });

  it('takes the colours of a light of its own, shared by reference, reflecting its fill not the sky', () => {
    const look = createLook(GOLDEN_HOUR);
    const colors = createLightColors(0xfffaf0, 0x7b87c4, 0x15161f);
    const material = createSurfaceMaterial(look, 'carriagePanel', { lightColors: colors });
    for (const name of ['uSunColor', 'uShadowTint', 'uAmbient'] as const) {
      expect(material.uniforms[name], name).toBe(colors[name]);
      expect(material.uniforms[name]).not.toBe(look.uniforms[name]);
    }
    expect(material.uniforms.uEnvSky!.value).toBe(0);
    expect(createSurfaceMaterial(look, 'carriagePanel').uniforms.uEnvSky!.value).toBe(1);
    const outline = createOutlineMaterial(look, 0xdde2e8, { lightColors: colors, width: 0.004 });
    expect(outline.uniforms.uShadowTint).toBe(colors.uShadowTint);
    expect(outline.uniforms.uOutlineWidth!.value).toBe(0.004);
    expect(createOutlineMaterial(look, 0xdde2e8).uniforms.uShadowTint).toBe(look.uniforms.uShadowTint);
  });

  it('multiplies in vertex tints only when asked', () => {
    const look = createLook(GOLDEN_HOUR);
    expect(createSurfaceMaterial(look, 'concrete').uniforms.uTinted!.value).toBe(0);
    const tinted = createSurfaceMaterial(look, 'vertexPaintedMetal', { vertexColors: true });
    expect(tinted.uniforms.uBaseColor!.value.getHex()).toBe(NEUTRAL_ALBEDO);
    expect(tinted.uniforms.uTinted!.value).toBe(1);
    expect(tinted.vertexColors).toBe(true);
    expect(tinted.vertexShader).toContain('vTint = color');
    expect(tinted.fragmentShader).toContain('if (uTinted > 0.5) base *= vTint;');
  });

  it('uses the baked map only when given one', () => {
    const look = createLook(GOLDEN_HOUR);
    const plain = createSurfaceMaterial(look, 'wood');
    expect([plain.uniforms.uMapped!.value, plain.uniforms.uMap!.value]).toEqual([0, null]);
    const map = createLook(GOLDEN_HOUR).ramp;
    const textured = createSurfaceMaterial(look, 'wood', { map });
    expect([textured.uniforms.uMapped!.value, textured.uniforms.uMap!.value]).toEqual([1, map]);
    expect(textured.fragmentShader).toMatch(/if \(uMapped > 0\.5\) \{\s*texel = texture2D\(uMap, vUv\);/);
  });

  it('is one program with tints and a map or without, the world’s and the carriage’s each (#316)', () => {
    const look = createLook(GOLDEN_HOUR);
    const map = new Texture();
    const cabinLight = new CabinLight(look, CABIN_OPENING);
    const cabin = { light: new Vector3(0, 1, 0), lightColors: cabinLight.lamps, cabin: { uniforms: cabinLight.uniforms, sun: cabinLight.sun } };
    // What three keys a program by, of what a material itself brings.
    const key = (m: ShaderMaterial): string => JSON.stringify([m.vertexShader, m.fragmentShader, m.defines, m.vertexColors, m.lights]);
    for (const own of [{}, cabin]) {
      const all = [own, { ...own, vertexColors: true }, { ...own, map }, { ...own, map, vertexColors: true }].map((options) => createSurfaceMaterial(look, 'plastic', options));
      expect(new Set(all.map(key)).size).toBe(1);
    }
  });

  it('gives the engine every surface’s own texture to upload, drawn yet or not, once each, and the shared maps on the presets that draw them (#42)', () => {
    const look = createLook(GOLDEN_HOUR);
    const [a, b] = [new Texture(), new Texture()];
    createSurfaceMaterial(look, 'wood', { map: a });
    createSurfaceMaterial(look, 'grass', { map: a });
    createSurfaceMaterial(look, 'stationTrim', { map: b });
    const maps = createSurfaceMaterial(look, 'concrete').uniforms.uSurfaceMaps!.value;
    expect(surfaceTextures(look)).toEqual([a, b]);
    setSurfaceQuality(look, 'medium');
    expect(new Set(surfaceTextures(look))).toEqual(new Set([maps, a, b]));
    setSurfaceQuality(look, 'low');
    expect(surfaceTextures(look)).toEqual([a, b]);
  });

  it('draws its row’s baked normal and ORM maps on presets that have them, flat on Low and when asked', () => {
    const look = createLook(GOLDEN_HOUR);
    const concrete = createSurfaceMaterial(look, 'concrete');
    const wood = createSurfaceMaterial(look, 'wood');
    const stainless = createSurfaceMaterial(look, 'stainless');
    const flat = createSurfaceMaterial(look, 'wood', { flat: true });
    // Low: the maps are bound, but no program samples them.
    expect(surfaceNormalMaps(look)).toBe(false);
    for (const m of [concrete, wood, stainless, flat]) expect(m.defines).not.toHaveProperty('SURFACE_NORMAL_MAP');
    expect(concrete.uniforms.uSurfaceMaps).toBeDefined();
    expect(flat.uniforms.uSurfaceMaps).toBeUndefined();
    expect(stainless.uniforms.uSurfaceMaps).toBeUndefined();
    const version = wood.version;
    setSurfaceQuality(look, 'high');
    expect(surfaceNormalMaps(look)).toBe(true);
    expect(wood.version).toBeGreaterThan(version);
    expect(wood.defines).toHaveProperty('SURFACE_NORMAL_MAP');
    // Concrete has no painted tile to follow: it projects its noise by position, a size a tile,
    // in the same program as wood's, which follows its UVs (a scale of 0).
    expect(concrete.uniforms.uMapScale!.value).toBeGreaterThan(0);
    expect(wood.uniforms.uMapScale!.value).toBe(0);
    expect(concrete.defines).toEqual(wood.defines);
    expect(concrete.vertexShader).toContain('vMapPos = local.xyz');
    expect(normaliseGlsl(SURFACE_MAPS_GLSL)).toContain('return uMapScale>0.0?p*uMapScale:part;');
    // An atlas higher than its maps (the station's): its bands follow its UVs, and what lies under them takes one plain spot, or a matte one.
    expect(normaliseGlsl(SURFACE_MAPS_GLSL)).toContain('vec2 part=uMapScale<0.0?(v<0.0?(v<SURFACE_MAP_MATTE_BELOW?vec2(SURFACE_MAP_MATTE):vec2(SURFACE_MAP_PLAIN)):vec2(vUv.x,v)):vUv;');
    const station = createSurfaceMaterial(look, 'stationTrim', { map: getBakedTextures().station });
    expect(station.uniforms.uMapScale!.value).toBe(-STATION_MAP_SCALE);
    // The bands' last row is their maps' last.
    expect(1 - (STATION_ATLAS_SIZE / STATION_ATLAS_HEIGHT) * STATION_MAP_SCALE).toBe(0);
    station.dispose();
    // Its derivatives are taken outside any branch: no `if` in the maps' GLSL.
    expect(normaliseGlsl(SURFACE_MAPS_GLSL)).not.toMatch(/\bif\(/);
    for (const m of [stainless, flat]) expect(m.defines).not.toHaveProperty('SURFACE_NORMAL_MAP');
    expect(createSurfaceMaterial(look, 'grass').defines).toHaveProperty('SURFACE_NORMAL_MAP');
    // Leaving the maps frees the shared textures' GPU copies (they keep their data); a switch
    // between presets that both draw them frees nothing.
    const freed: Texture[] = [];
    const maps = [wood, concrete].map((m) => m.uniforms.uSurfaceMaps!.value as Texture);
    maps[0]!.addEventListener('dispose', () => freed.push(maps[0]!));
    setSurfaceQuality(look, 'medium');
    expect(freed).toEqual([]);
    setSurfaceQuality(look, 'low');
    expect(freed).toEqual([maps[0]]);
    expect(maps[0]).toBe(maps[1]);
    expect(wood.defines).not.toHaveProperty('SURFACE_NORMAL_MAP');
    expect(concrete.defines).not.toHaveProperty('SURFACE_NORMAL_MAP');
    // The atlas carries its bands' strengths; the others bend at their row's.
    expect(createSurfaceMaterial(look, 'kawara').uniforms.uNormalStrength!.value).toBe(1);
    expect(wood.uniforms.uNormalStrength!.value).toBe(SURFACES.wood.normalStrength);
    expect(Object.keys(SURFACE_MAPS)).toContain('moquette');
  });

  it('bends its normal tangent-free, from screen-space derivatives, fading out with distance', () => {
    const glsl = normaliseGlsl(SURFACE_MAPS_GLSL);
    for (const term of ['dFdx(vWorld)', 'dFdy(vWorld)', 'dFdx(uv)', 'dFdy(uv)', 'cross(dp2,n)', 'cross(n,dp1)', 'inversesqrt(size)']) {
      expect(glsl, term).toContain(term);
    }
    expect(glsl).toContain('smoothstep(SURFACE_MAP_FADE_NEAR,SURFACE_MAP_FADE_FAR,length(vWorld-cameraPosition))');
    expect(glsl).toContain('uNormalStrength*fade');
    // The ORM map is the layer after the normal map.
    expect(glsl).toContain('texture(uSurfaceMaps,vec3(surfaceMapUv(),uMapLayer+1.0)).rgb');
    const look = createLook(GOLDEN_HOUR);
    setSurfaceQuality(look, 'high');
    const wood = createSurfaceMaterial(look, 'wood');
    expect(wood.vertexShader).not.toMatch(/\btangent\b/);
    expect(normaliseGlsl(wood.fragmentShader)).toContain(glsl);
    expect(Number(wood.defines.SURFACE_MAP_FADE_NEAR)).toBeLessThan(Number(wood.defines.SURFACE_MAP_FADE_FAR));
  });

  it('builds surface materials as shader materials, independent of scene lights', () => {
    const material = createSurfaceMaterial(createLook(GOLDEN_HOUR), 'concrete');
    expect(material).toBeInstanceOf(ShaderMaterial);
    expect(material).not.toBeInstanceOf(MeshBasicMaterial);
    expect(material.lights).toBe(false);
  });
});

/** GLSL with its comments dropped and its whitespace collapsed, to compare by text. */
const normaliseGlsl = (glsl: string): string =>
  glsl
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([(){};,=*+\-/<>?:])\s*/g, '$1')
    .trim();

/*
 * The shader's formulas, pinned term by term to the CPU mirror the rest of this file tests
 * (shadeSurface and its helpers): a change to either side alone fails here, so the mirror's
 * tests keep testing what the GPU draws. Change both together, and these pins with them. Each
 * line names its twin. (e2e/surfaceProbe.ts compares the two on the GPU as well.)
 */

// surfaceRampLevel.
const PINNED_RAMP = /* glsl */ `
float surfaceRamp(float x, float softness) {
  float w = max(fwidth(x), max(softness, uRampSoft));
  float a = smoothstep(uRampEdges.x - w, uRampEdges.x + w, x);
  float b = smoothstep(uRampEdges.y - w, uRampEdges.y + w, x);
  return uRampLevels.x + (uRampLevels.y - uRampLevels.x) * a + (uRampLevels.z - uRampLevels.y) * b;
}
`;

const PINNED_BRDF = /* glsl */ `
#define SURFACE_PI 3.141592653589793
float ggxD(float ndh, float a) {                      // ggxD
  float a2 = a * a;
  float d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / (SURFACE_PI * d * d);
}
float smithV(float ndl, float ndv, float a) {         // smithV
  float a2 = a * a;
  float gv = ndl * sqrt(ndv * ndv * (1.0 - a2) + a2);
  float gl = ndv * sqrt(ndl * ndl * (1.0 - a2) + a2);
  return 0.5 / max(gv + gl, 1e-5);
}
vec3 schlickFresnel(vec3 f0, float f90, float vdh) {  // schlickFresnel
  float c = 1.0 - vdh;
  float c2 = c * c;
  return f0 + (f90 - f0) * (c2 * c2 * c);
}
vec2 envBrdf(float ndv, float roughness) {            // envBrdf
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r = roughness * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * ndv)) * r.x + r.y;
  return vec2(-1.04, 1.04) * a004 + r.zw;
}
`;

// The hooks' defaults; surfaceEnvRadiance's Low branch and its room are shadeSurface's `fill`.
const PINNED_HOOKS = /* glsl */ `
#ifndef SURFACE_NORMAL_MAP
vec3 surfaceNormal(vec3 n) { return n; }
vec3 surfaceOrm() { return vec3(1.0, uRoughness, uMetalness); }  // options.occlusion 1, the row's
#endif
#ifndef SURFACE_SHADOWS
float surfaceShadow() { return 1.0; }                 // options.shadow, default 1
#endif
#ifndef SURFACE_IBL
vec3 surfaceSkyLight(vec3 n) { return max(vSkyEven + (gl_FrontFacing ? vSkyOdd : -vSkyOdd), 0.0); }   // surfaceSkyLight
vec3 surfaceEnvRadiance(vec3 r, vec3 n, float a, vec3 sky) {
  vec3 room = mix(uShadowTint, uSunColor, 0.5) + uAmbient;
  #if defined(SURFACE_ENV_MAP)
    return mix(room, envMapRadiance(normalize(mix(r, n, a * a)), sqrt(a)), uEnvSky);
  #elif defined(SURFACE_ENV_SPECULAR)
    return mix(room, skyColor(normalize(mix(r, n, a))), uEnvSky);
  #else
    return mix(room, (uShadowTint + uAmbient) * sky, uEnvSky);
  #endif
}
#endif
#ifndef SURFACE_AERIAL
vec3 surfaceAerial(vec3 color, vec3 world) { return applyAtmosphereAt(color, world); }  // aerial.ts's applyAtmosphere
#endif
`;

const PINNED_MAIN = /* glsl */ `
void main() {
  vec3 base = uBaseColor;
  if (uTinted > 0.5) base *= vTint;
  vec4 texel = vec4(1.0);
  if (uMapped > 0.5) {
    texel = texture2D(uMap, vUv);
    base *= texel.rgb * vPane;                        // the hour's sky in a dark pane, else 1
  }
  vec3 n = normalize(vNormalW);
  if (!gl_FrontFacing) n = -n;
  vec3 turn = n;                                      // options.round, from how fast the shape's own normal turns (1/m)
  float bend = length(fwidth(turn)) / max(length(fwidth(vWorld)), 1e-6);
  float round = smoothstep(0.50, 1.00, bend) * (1.0 - smoothstep(16.00, 24.00, bend));
  n = surfaceNormal(n);
  bool land = false;                                  // grown land in a map (#300) lies in the light of the fields about it
  float reached = 1.0;
  if (uMapped > 0.5) {
    land = vGlow.y < 0.0 && vGlow.y > -0.0002;
    float own = mix(0.04, 1.0, smoothstep(0.12, 0.45, uSunDir.y));
    if (land) {
      n = normalize(vec3(n.x * own, mix(1.0, n.y, own), n.z * own));
      reached = smoothstep(0.11, 0.20, uSunDir.y);    // a light as low as the moon's passes over it
      base *= mix(0.74, 1.0, reached);
    }
  }
  vec3 orm = surfaceOrm();                            // options.occlusion, roughness, metalness
  // Snow of winter (render/snow.ts, snowCover): a term of its own the mirrors leave out, no other season's.
  float white = 0.0;
  float hollow = 0.0;
  #ifndef SURFACE_CABIN
  if (uSnow > 0.0 && uEnvSky > 0.5) {
    white = snowCover(turn, vWorld, vSnow, uMapped > 0.5, bend, hollow);
    if (vUv.x > 128.0 && vUv.x < 512.0) white = snowOpen(vWorld);
    if (uMapped > 0.5 && turn.y - abs(normalize(cross(dFdx(vWorld), dFdy(vWorld))).y) > 0.3) white *= smoothstep(0.24, 0.32, texel.g) * step(1.1 * texel.r, texel.g);
    if (white > 0.0 && vSnow < 0.5 && hollow <= 0.0) hollow = snowSlope(turn, linePlace(vWorld), vWorld.y + 1.0);
    hollow *= white;
    base = mix(base, snowWhite(hollow), white);
    n = normalize(mix(n, turn, white));
    orm = mix(orm, vec3(1.0, 0.9, 0.0), white);
  }
  #endif
  vec3 v = normalize(cameraPosition - vWorld);
  vec3 l = uSunDir;
  float nl = dot(n, l);
  float ndl = clamp(nl, 0.0, 1.0);
  float shadow = surfaceShadow();
  shadow *= reached;

  // shadeDiffuse: level, light (the sky's occluded, the sun's by ORM_VARIATION.sun of it, a
  // ridge's extra sky light in the light too), base × (1 − metalness) × light + lift × tint, the
  // tint and the ambient each times the sky light.
  float level = surfaceRamp(ndl * shadow, uRampSoftness);
  #ifdef SURFACE_SHADOWS
    level = min(level, surfaceRamp(ndl, uRampSoftness));
  #endif
  if (white > 0.0) level = mix(level, snowLit(level, hollow), white); // the snow's own blue hollows
  if (uLeafAt.y > 0.0 && uEnvSky > 0.5) {             // a great tree's leaves (#300, light/leafLight.ts), else all 1
    float leaves = leafLight(vWorld.x, vWorld.y + ${CAMERA_HEIGHT.toFixed(3)}, vWorld.z + ${CAMERA_ACROSS_AISLE.toFixed(3)}, l, uLeafAt, 1.0);
    leaves = 1.0 - uLeafShare * (1.0 - leaves);      // less of it on a name board's face
    level *= leaves;
    shadow *= leaves;
  }
  vec3 sky = surfaceSkyLight(n);
  if (white > 0.0) sky = mix(sky, vec3(1.0), 0.65 * white); // the white land's own light
  vec3 tint = uShadowTint * sky;
  float sunOcclusion = 1.0 - SURFACE_SUN_OCCLUSION * (1.0 - orm.r);
  vec3 sunLight = uSunColor * sunOcclusion + tint * max(orm.r - sunOcclusion, 0.0);
  vec3 light = mix(tint * orm.r, sunLight, level) + uAmbient * sky * orm.r;
  vec3 color = base * (1.0 - orm.b) * light + (1.0 - level) * uShadowLift * tint;

  // shadeSurface's specular: a, ndv, h, ndh, vdh, f0, f90 (fresnel90), lobe.
  float a = max(orm.g * orm.g, 0.002);
  float ndv = max(dot(n, v), 1e-4);
  vec3 h = normalize(l + v);
  float ndh = clamp(dot(n, h), 0.0, 1.0);
  float vdh = clamp(dot(v, h), 0.0, 1.0);
  vec3 f0 = mix(vec3(uF0), base, orm.b);
  float f90 = clamp(50.0 * dot(f0, vec3(0.33)), 0.0, 1.0);
  float lobe = SURFACE_PI * ggxD(ndh, a) * smithV(ndl, ndv, a) * ndl * shadow;
  #ifdef SURFACE_STEPPED_HIGHLIGHT
    float edge = max(fwidth(lobe), SURFACE_STEP_EDGE);
    lobe = smoothstep(SURFACE_STEP_AT - edge, SURFACE_STEP_AT + edge, lobe) * SURFACE_STEP_LEVEL;
  #endif
  color += schlickFresnel(f0, f90, vdh) * lobe * uSunColor * uSpecularIntensity;

  // shadeSurface's environment: (f0 × scale + f90 × bias) × fill × occlusion.
  vec2 env = envBrdf(ndv, orm.g);
  color += (f0 * env.x + f90 * env.y) * surfaceEnvRadiance(reflect(-v, n), n, a, sky) * orm.r;

  // shadeSurface's rim.
  float rim = 1.0 - ndv;
  rim *= rim;
  rim *= rim;
  rim *= smoothstep(-0.1, 0.3, nl) * (0.3 + 0.7 * clamp(dot(-v, l), 0.0, 1.0)) * shadow;
  color += rim * uRim * uRimIntensity * uSunColor * mix(vec3(1.0), base, 0.5);

  // shadeSurface's band of a low sun (#303): none at the other hours.
  float side = uEdgeLight * round * smoothstep(0.50, 0.55, 1.0 - dot(turn, v)) * smoothstep(0.02, 0.1, dot(turn, l)) * shadow;
  color = mix(color, uSunColor * mix(vec3(1.0), base, 0.45), side * 0.70);

  // Wet by the rain (render/rain/wet.ts): a term of its own the mirrors leave out, dry weather's 0.
  if (uWet > 0.0 && uEnvSky > 0.5) {
    float up = smoothstep(0.35, 0.9, n.y);
    float wet = uWet * mix(WET_UPRIGHT, 1.0, up) * rainOn(vWorld);
    color = land ? soaked(color, 0.5 * wet, WET_GRASS) : soaked(color, wet, 1.0 - up);
    if (up > 0.0 && !land) {
      float pool = puddles(linePlace(vWorld), wet) * smoothstep(0.96, 0.99, n.y);
      color = wetPools(color, vWorld, ndv, up * clamp(1.25 - 0.5 * orm.g, 0.0, 1.0), wet, pool);
      if (uRain > 0.0 && -vWorld.z < WET_SPLASH_M) color *= 1.0 + WET_SPLASH * up * wet * rainRings(linePlace(vWorld));
    }
  }

  color += base * (vGlow.x * max(1.0 - texel.a, vGlow.y));

  gl_FragColor = vec4(surfaceAerial(color, vWorld), 1.0 - uInk * step(vUv.x, 512.0) * (1.0 + gl_FragCoord.w));  // the ink mask (post/edges.ts), no colour
  #ifdef TONE_MAPPING
    gl_FragColor.a = 1.0;
  #endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

describe('sun shadows (#55)', () => {
  const textures = getBakedTextures();
  const receivers = (look: Look): ShaderMaterial[] => [
    createSurfaceMaterial(look, 'concrete'),
    createGroundMaterial(look, textures.waves, textures.grass),
    createWatersideMaterial(look, textures, { water: 'river', surf: false }),
  ];

  it('are drawn by the sun-lit surfaces, the ground and the waterside where the preset has cascades, and never by a surface with a light of its own', () => {
    const look = createLook(GOLDEN_HOUR);
    const own = createSurfaceMaterial(look, 'moquette', { light: new Vector3(0, 1, 0), lightColors: createLightColors(0xffffff, 0x8080ff, 0x202020) });
    const made = receivers(look);
    // Low (the default): no lights wired, no shadow GLSL, the programs Low drew before #55.
    for (const m of [...made, own]) expect([m.name, m.lights, SHADOW_DEFINE in m.defines]).toEqual([m.name, false, false]);
    for (const preset of ['medium', 'high', 'ultra', 'low', 'high'] as const) {
      const versions = made.map((m) => m.version);
      setSurfaceQuality(look, preset);
      const on = preset !== 'low';
      expect(shadowReceiversOn(look)).toBe(on);
      for (const m of made) expect([m.name, m.lights, SHADOW_DEFINE in m.defines], preset).toEqual([m.name, on, on]);
      expect([own.lights, SHADOW_DEFINE in own.defines]).toEqual([false, false]);
      // A change of preset that turns them on or off marks each for a new program.
      if (preset !== 'ultra' && preset !== 'high') made.forEach((m, i) => expect(m.version, `${m.name} ${preset}`).toBeGreaterThan(versions[i]!));
    }
    // Made on a preset with shadows: on from the start, each with its own lights uniforms (three
    // wires each material to the scene it is drawn in).
    const late = receivers(look);
    for (const m of late) expect([m.lights, SHADOW_DEFINE in m.defines]).toEqual([true, true]);
    expect(late[0]!.uniforms.directionalShadowMatrix).toBeDefined();
    expect(late[0]!.uniforms.directionalShadowMatrix).not.toBe(late[1]!.uniforms.directionalShadowMatrix);
    expect(late[0]!.uniforms.uSunCascadeSplit).toBe(look.uniforms.uSunCascadeSplit);
    expect(late[0]!.uniforms.uSunShadowFar).toBe(look.uniforms.uSunShadowFar);
  });

  it('multiply N·L, so a cast shadow lands in the shadow band, in the surface hook, the ground and the waterside', () => {
    expect(normaliseGlsl(SURFACE_SHADOW_GLSL)).toContain(normaliseGlsl('#ifdef SURFACE_SHADOWS\nfloat surfaceShadow() { return sunShadow(); }\n#endif'));
    const look = createLook(GOLDEN_HOUR);
    const [surface, ground, waterside] = receivers(look).map((m) => normaliseGlsl(m.fragmentShader));
    expect(surface).toContain(normaliseGlsl('surfaceRamp(ndl * shadow, uRampSoftness)'));
    for (const water of [ground, waterside]) {
      expect(water).toContain(normaliseGlsl('float sunLit = sunShadow();'));
    }
    expect(waterside).toContain(normaliseGlsl('rampLevel(clamp(dot(n, uSunDir), 0.0, 1.0) * sunLit)'));
    const level = 'clamp((rampLevel(clamp(dot(n, uSunDir), 0.0, 1.0)) + form) * sunLit, 0.0, 1.0)';
    expect(ground).toContain(normaliseGlsl(`float level = ${level};`));
    // What the ground's line means: in full shadow the shadow band's level, whatever its form and the
    // sun's height; in full light the ramp's, leaned by its form.
    const levelOf = new Function('rampLevel', 'dot', 'clamp', 'n', 'uSunDir', 'form', 'sunLit', `return ${level};`) as (...args: unknown[]) => number;
    const clamp = (x: number, a: number, b: number): number => Math.min(Math.max(x, a), b);
    for (const palette of [GOLDEN_HOUR, SUMMER_DAY]) {
      const ramp = (x: number): number => palette.ramp.reduce((at, stop) => (x >= stop.from ? stop.level : at), 0);
      for (const ndl of [0, 0.2, 0.6, 1]) {
        for (const form of [-0.4, 0, 0.4]) {
          expect(levelOf(ramp, () => ndl, clamp, 0, 0, form, 0), `${ndl} ${form}`).toBeCloseTo(palette.ramp[0].level, 12);
          expect(levelOf(ramp, () => ndl, clamp, 0, 0, form, 1), `${ndl} ${form}`).toBeCloseTo(clamp(ramp(ndl) + form, 0, 1), 12);
        }
      }
    }
    // A cast shadow on the water hides the sun's glints there too, on the sea as on a paddy.
    expect(normaliseGlsl(WATER_GLSL)).toContain(normaliseGlsl('* streak + 1.5000 * crest) * lit);'));
    expect(waterside).toContain(normaliseGlsl('body, uFinish, uMirror, sunLit * mirrors);'));
    expect(ground).toContain(normaliseGlsl('uPaddyFinish, uPaddyMirror, ditch ? 0.0 : sunLit);'));
    // At a low sun it darkens the paddy as well, and at no other hour (#313): of what a cloud leaves of the sun alone, and not in a thin pole's.
    expect(ground).toContain(normaliseGlsl('else if (uEdgeLight > 0.0) {'));
    expect(ground).toContain(normaliseGlsl('color *= mix(vec3(1.0), cool, uEdgeLight * 0.50 * sunTaken(0.45 * normalize(vec3(-uSunDir.z, 0.0, uSunDir.x))));'));
    expect(ground).toContain(normaliseGlsl('return sunCloud * (1.0 - max(sunCast, lit));'));
    expect(EDGE_LIGHT.waterThinM).toBeGreaterThan(3 * TRACK_POLES.radiusM[0]);
    // Less deep than the land beside it, and a sunlit cloud's warm goes over to the cool.
    const { uShadowTint, uSunColor } = look.uniforms;
    const cool = (['r', 'g', 'b'] as const).map((c) => uShadowTint.value[c] / uSunColor.value[c]);
    const [r, g, blue] = cool.map((c) => 1 - EDGE_LIGHT.waterShade * (1 - c / Math.max(...cool))) as [number, number, number];
    expect(g).toBeGreaterThan(((1 - EDGE_LIGHT.landShade) * uShadowTint.value.g) / uSunColor.value.g);
    expect(blue).toBe(1);
    expect(r).toBeLessThan(0.7);
    // The CPU mirror: a sunlit face in a cast shadow shades exactly as a face turned from the sun.
    const n = new Vector3(0, 1, 0);
    const base = new Color(0.4, 0.5, 0.3);
    const shaded = shadeSurface(look, 'concrete', base, { normal: n, view: new Vector3(0, 0, 1) }, { shadow: 0 });
    // (In the same sky light, #54: the one at its normal.)
    const sky = surfaceSkyLight(look, n, new Color());
    expect(shaded.diffuse.equals(shadeDiffuse(look, 'concrete', base, 0, new Color(), undefined, {}, sky))).toBe(true);
    expect(shaded.specular.getHex()).toBe(0);
    expect(shaded.rim.getHex()).toBe(0);
  });

  it('fade out to lit over the last of the reach, and blend the cascades across the fit margin at the split', () => {
    const glsl = normaliseGlsl(SHADOW_FRAGMENT_GLSL);
    expect(SUN_SHADOW_FADE_FRACTION).toBe(0.15);
    expect(SUN_SHADOW_FIT_MARGIN_M).toBe(1);
    // Lit from the reach on (Medium 51–60 m, High and Ultra 127.5–150 m), never cut by the box's edge.
    expect(glsl).toContain(normaliseGlsl('float fade = smoothstep(uSunShadowFar * 0.8500, uSunShadowFar, vSunViewDepth);'));
    expect(glsl).toContain(normaliseGlsl('if (fade >= 1.0) return 1.0;'));
    expect(glsl).toContain(normaliseGlsl('return mix(shadow, 1.0, fade);'));
    // The fade is mixed in last: the ground's one edge (#159) is cut within a tap, or it would cut the fade to a line.
    const edge = glsl.indexOf(normaliseGlsl('return smoothstep(0.5 - edge, 0.5 + edge, lit);'));
    expect(edge).toBeGreaterThan(-1);
    expect(edge).toBeLessThan(glsl.indexOf(normaliseGlsl('float sunShadow() {')));
    const whole = glsl.slice(glsl.indexOf(normaliseGlsl('float sunShadow() {')));
    expect(whole.split(normaliseGlsl('#else float sunShadow()'))[0]).not.toContain(normaliseGlsl('shadow = smoothstep('));
    // The second cascade takes over across the split ± the margin, where both boxes hold the view.
    expect(glsl).toContain(
      normaliseGlsl('float blend = smoothstep(uSunCascadeSplit - 1.0000, uSunCascadeSplit + 1.0000, vSunViewDepth);'),
    );
    expect(glsl).toContain(
      normaliseGlsl(
        'if (blend > 0.0) shadow = mix(shadow, sunShadowTap(directionalShadowMap[1], directionalLightShadows[1], vSunShadowCoord[1]), blend);',
      ),
    );
  });
});

describe('the ground’s shadow edge (#159)', () => {
  it('lies only where the first tap’s four texels differ, so taking the other taps there alone loses none', () => {
    // The tent's weights a texel along one axis, as its two bilinear taps spread them: the middle two are the first tap's.
    for (let f = 0; f <= 1; f += 0.05) {
      const w0 = 3 - 2 * f;
      const w1 = 1 + 2 * f;
      const taps = [(2 - f) / w0, f / w1];
      const weights = [w0 * (1 - taps[0]!), w0 * taps[0]!, w1 * (1 - taps[1]!), w1 * taps[1]!].map((w) => w / 4);
      expect(weights.reduce((a, b) => a + b)).toBeCloseTo(1, 12);
      expect(Math.min(...weights)).toBeGreaterThan(-1e-12);
      // Squared over both axes: with all four lit at least 9/16 is lit, with none at most 7/16; the edge is at a half.
      expect((weights[1]! + weights[2]!) ** 2).toBeCloseTo(9 / 16, 12);
    }
    expect(normaliseGlsl(SHADOW_FRAGMENT_GLSL)).toContain(normaliseGlsl('if (lit > 0.0 && lit < 1.0) lit = sunShadowEdge(map, cascade.shadowMapSize, c);'));
  });
});

describe('the sky light on the ground (#159)', () => {
  it('is never darker than the fields’ own, at either hour, and keeps the sky’s hue', () => {
    const vertex = normaliseGlsl(createGroundMaterial(createLook(GOLDEN_HOUR), getBakedTextures().waves, getBakedTextures().grass).vertexShader);
    expect(vertex).toContain(normaliseGlsl('sky / clamp(dot(sky, luma), 0.01, 1.0) : vec3(1.0);'));
    const luma = ([r, g, b]: readonly number[]): number => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    const up = (palette: Palette): number[] => {
      const sh = new CpuSkySh().fill(palette, palette.sunAzimuthDeg, palette.sunElevationDeg, createSh());
      return evalSh(skyLightSh(sh, palette.skyLightChroma, sh), 0, 1, 0, [0, 0, 0]);
    };
    for (const palette of [GOLDEN_HOUR, SUMMER_DAY]) {
      const sky = up(palette);
      const ground = sky.map((c) => c / Math.min(Math.max(luma(sky), 0.01), 1));
      expect(luma(ground)).toBeGreaterThanOrEqual(1 - 1e-9);
      expect(ground[0]! / ground[2]!).toBeCloseTo(sky[0]! / sky[2]!, 9);
      expect(ground[1]! / ground[2]!).toBeCloseTo(sky[1]! / sky[2]!, 9);
    }
    // The golden hour's is bright enough as it is; the summer day's deep zenith is what needs it.
    expect(luma(up(GOLDEN_HOUR))).toBeGreaterThan(1);
    expect(luma(up(SUMMER_DAY))).toBeLessThan(0.5);
  });
});

describe('the shader, pinned to its CPU mirror', () => {
  const look = createLook(GOLDEN_HOUR);
  const fragment = normaliseGlsl(createSurfaceMaterial(look, 'stainless').fragmentShader);

  it('normalises only whitespace and comments, so a changed term shows', () => {
    expect(normaliseGlsl('return 0.5 / max(gv + gl, 1e-5); // x')).toBe('return 0.5/max(gv+gl,1e-5);');
    expect(normaliseGlsl('return 0.25 / max(gv + gl, 1e-5);')).not.toBe(normaliseGlsl('return 0.5 / max(gv + gl, 1e-5);'));
  });

  it('ramps as surfaceRampLevel does', () => {
    expect(normaliseGlsl(SURFACE_RAMP_GLSL)).toBe(normaliseGlsl(PINNED_RAMP));
    expect(fragment).toContain(normaliseGlsl(PINNED_RAMP));
  });

  it('computes GGX, Smith visibility, Schlick Fresnel and the environment BRDF as ggxD, smithV, schlickFresnel and envBrdf do', () => {
    expect(normaliseGlsl(SURFACE_BRDF_GLSL)).toBe(normaliseGlsl(PINNED_BRDF));
    expect(fragment).toContain(normaliseGlsl(PINNED_BRDF));
  });

  it('defaults its hooks to what shadeSurface assumes', () => {
    expect(normaliseGlsl(SURFACE_HOOKS_GLSL)).toBe(normaliseGlsl(PINNED_HOOKS));
    expect(fragment).toContain(normaliseGlsl(PINNED_HOOKS));
  });

  it('shades its main body term by term as shadeDiffuse and shadeSurface do, and nothing more', () => {
    const main = fragment.slice(fragment.indexOf('void main(){'));
    expect(main).toBe(normaliseGlsl(PINNED_MAIN));
  });

  it('uses the depth edges’ ink (#56) in the alpha only, never in the colour: 1 without ink', () => {
    const main = fragment.slice(fragment.indexOf('void main(){'));
    expect(main.split('uInk')).toHaveLength(2);
    expect(main).toContain('gl_FragColor=vec4(surfaceAerial(color,vWorld),1.0-uInk*step(vUv.x,512.0)*(1.0+gl_FragCoord.w));');
    const look = createLook(GOLDEN_HOUR);
    expect(createSurfaceMaterial(look, 'concrete').uniforms.uInk!.value).toBe(0);
    expect(createSurfaceMaterial(look, 'concrete', { ink: 'solid' }).uniforms.uInk!.value).toBe(INK_LEVELS.solid);
    expect(createSurfaceMaterial(look, 'foliage', { ink: 'foliage' }).uniforms.uInk!.value).toBe(INK_LEVELS.foliage);
  });

  it('adds a map’s own light (its alpha, #68) only where a material asks for it: none by default', () => {
    const main = fragment.slice(fragment.indexOf('void main(){'));
    // The strength comes by vertex: the material's own, or a lamp's (#139, below).
    expect(main.split('vGlow.x')).toHaveLength(2);
    const vertex = normaliseGlsl(createSurfaceMaterial(look, 'stainless').vertexShader);
    expect(vertex.split('uGlow')).toHaveLength(3);
    expect(vertex).toContain('vGlow=vec2(uGlow,0.0);');
    const { kawara } = getBakedTextures();
    expect(createSurfaceMaterial(look, 'kawara', { map: kawara }).uniforms.uGlow!.value).toBe(0);
    expect(createSurfaceMaterial(look, 'kawara', { map: kawara, glow: WINDOW_GLOW }).uniforms.uGlow!.value).toBe(WINDOW_GLOW);
    // A lamp passes bloom's threshold (config.ts, BLOOM), by the palette's own colour.
    const lamp = linear(VILLAGE.windowLit[1]);
    expect(luma(lamp) * WINDOW_GLOW).toBeGreaterThan(BLOOM.threshold - BLOOM.knee);
  });

  it('lights a lamp once the hour’s lampsOn passes its moment, from the kind and moment written in its u (#139)', () => {
    const vertex = normaliseGlsl(createSurfaceMaterial(look, 'stainless').vertexShader);
    for (const step of [
      'if(vUv.x<-63.0){',
      'float lamp=-floor(vUv.x)-64.0;',
      'vUv.x=fract(vUv.x);',
      'vec4 kind=uLamps[int(lamp/36.0)];',
      'float moment=mod(lamp,36.0)/32.0;',
      'float on=step(moment<1.0?0.02+0.95*moment:0.096*moment-0.093,uLampsOn);',
      'vUv+=on*kind.xy;',
      // One that moves with no light of its own, a flower that shuts (#300), stays lit as what is about it.
      'bool shuts=kind.y !=0.0 && kind.z==0.0 && kind.w==0.0;',
      'if(!shuts)vGlow=vec2(mix(max(-kind.z,0.0),kind.w,on),kind.z);',
      'if(!shuts && lamp>=36.0 && vGlow.x<=0.0)vPane=uPaneSky;',
    ]) expect(vertex, step).toContain(step);
    for (const u of [0.002, 0.37, 0.998]) for (let kind = 0; kind < LAMP_KINDS; kind++) for (const moment of [EARLY, -0.6, -1e-9, 0, 0.3, 0.99, 1]) {
      // As a 32-bit float holds it.
      const written = Math.fround(lampU(u, kind, moment));
      const lamp = -Math.floor(written) - 64;
      const step = lamp % (LAMP_MOMENTS + LAMP_EARLY);
      expect(Math.floor(lamp / (LAMP_MOMENTS + LAMP_EARLY))).toBe(kind);
      expect(step).toBe(moment < 0 ? LAMP_MOMENTS + Math.floor((moment + 1) * LAMP_EARLY) : Math.min(Math.floor(moment * LAMP_MOMENTS), LAMP_MOMENTS - 1));
      expect(written - Math.floor(written)).toBeCloseTo(u, 4);
      // None is lit by day, the first few alone by the golden hour, which cast no light, and all by night.
      const on = lampOnAt(written)!;
      expect(on).toBeCloseTo(step < LAMP_MOMENTS ? 0.02 + (0.95 * step) / LAMP_MOMENTS : (0.096 * step) / LAMP_MOMENTS - 0.093, 12);
      expect(on).toBeGreaterThan(SUMMER_DAY.lampsOn);
      expect(on).toBeLessThan(NIGHT.lampsOn);
      if (moment < 0) expect(on).toBeLessThan(GOLDEN_HOUR.lampsOn);
      else expect(on).toBeGreaterThanOrEqual(LAMPS_CAST_FROM);
      expect(GOLDEN_HOUR.lampsOn).toBeLessThan(LAMPS_CAST_FROM);
    }
    // Glass that never lights moves to no other picture, so the hour's sky lies in it still.
    expect(HOUSE_LAMPS.filter((k) => k.z === 0 && k.w === 0).every((k) => k.y === 0)).toBe(true);
    // A thing with no lamps takes no notice of them: no u of a texture comes near.
    expect(createSurfaceMaterial(look, 'kawara', { map: getBakedTextures().kawara }).uniforms.uLamps!.value).toEqual(Array.from({ length: LAMP_KINDS }, () => new Vector4()));
  });

  it('draws a sheet of washing up to its pole as the rain wets it or the evening comes, and then draws nothing of it, from what is written in its v (#348)', () => {
    const vertex = normaliseGlsl(createSurfaceMaterial(look, 'stainless').vertexShader);
    for (const step of [
      'if(vUv.y<-63.0){',
      'float sheet=-floor(vUv.y)-64.0;',
      'vUv.y=fract(vUv.y);',
      'vec2 taken=clamp((vec2(uTakenIn,uLampsOn)-mix(from,last,mod(sheet,32.0)/32.0))/0.02,0.0,1.0);',
      'world.y+=up*floor(sheet/32.0)*0.02;',
      'if(up>=1.0)world.xyz=vec3(0.0);',
    ]) expect(vertex, step).toContain(step);
    const { wet, dark, over } = WASHING_IN;
    for (const v of [0.01, 0.4, 0.99]) for (const moment of [0, 0.31, 1]) for (const drop of [0, 0.56, 1.32]) {
      const written = Math.fround(washingV(v, moment, drop));
      expect(written - Math.floor(written)).toBeCloseTo(v, 3);
      expect(washingIn(written, 0, 0)).toEqual({ in: 0, drop: expect.closeTo(drop, 6) });
      // Little by little, never at once, and for good.
      let last = 0;
      for (let x = 0; x <= 1; x += over / 10) {
        const at = washingIn(written, x, 0)!.in;
        expect(at).toBeGreaterThanOrEqual(last);
        expect(at - last).toBeLessThan(0.11);
        last = at;
      }
      expect(washingIn(written, wet[0], dark[0])!.in).toBe(0);
      expect(washingIn(written, wet[1], 0)!.in).toBeCloseTo(1, 6);
      expect(washingIn(written, 0, dark[1])!.in).toBeCloseTo(1, 6);
    }
    // No other place in a texture is one.
    for (const v of [0, 0.5, 1, 3]) expect(washingIn(v, 1, 1)).toBeNull();
    // A plant in a pot is no sheet: no rain and no evening takes it in, and its paint is the one it has.
    for (const v of [0.02, 0.5, 0.97]) {
      const written = Math.fround(tenderV(v));
      expect(washingIn(written, 1, 1)).toBeNull();
      expect(written - Math.floor(written)).toBeCloseTo(v, 3);
    }
  });

  it('lets the day through a greenhouse’s film, and shines no light of its own but a faint lamp’s (#194)', () => {
    const vertex = normaliseGlsl(createSurfaceMaterial(look, 'stainless').vertexShader);
    expect(vertex).toContain('float day=dot(uPaneSky,luma);vGlow=vec2(on*kind.z-kind.w*day*day,0.0);');
    const film = HOUSE_LAMPS.filter((k) => k.w < 0);
    // By day and in the golden hour all of it; at dusk and by night no more than a breath of the sky.
    const day = (p: Palette): number => luma(linear(p.paneSky)) ** 2;
    for (const p of [SUMMER_DAY, GOLDEN_HOUR]) expect(day(p)).toBeCloseTo(1, 12);
    for (const p of [DUSK, NIGHT]) expect(-film[0]!.w * day(p)).toBeLessThan(0.2);
    // Its lamp stays under what blooms, and under a house's window.
    expect(film.map((k) => k.z)).toEqual([0, WINDOW_GLOW / 6]);
    expect(luma(linear(VILLAGE.film[3])) * (WINDOW_GLOW / 6 + 0.2)).toBeLessThan(BLOOM.threshold);
  });

  it('mirrors the pinned constants on the CPU', () => {
    // f90's weights sum as fresnel90's; the step's defines are STEPPED_HIGHLIGHT's.
    expect(fresnel90({ r: 0.01, g: 0.01, b: 0.01 })).toBeCloseTo(Math.min(50 * 0.33 * 0.03, 1), 12);
    expect(fresnel90({ r: 0.04, g: 0.04, b: 0.04 })).toBe(1);
    const stepped = createSurfaceMaterial(look, 'stainless').defines;
    expect(Number(stepped.SURFACE_STEP_AT)).toBe(STEPPED_HIGHLIGHT.at);
    expect(Number(stepped.SURFACE_STEP_EDGE)).toBe(STEPPED_HIGHLIGHT.edge);
    expect(Number(stepped.SURFACE_STEP_LEVEL)).toBe(STEPPED_HIGHLIGHT.level);
    expect(Number(stepped.SURFACE_SUN_OCCLUSION)).toBe(ORM_VARIATION.sun);
    // smithV's 0.5 and floor, envBrdf at its corners, ggxD's normalisation at its peak.
    expect(smithV(1, 1, 1)).toBeCloseTo(0.25, 12);
    const a004 = 2 ** -9.28 + 0.0425;
    const [scale, bias] = envBrdf(1, 0);
    expect(scale).toBeCloseTo(1.04 - 1.04 * a004, 12);
    expect(bias).toBeCloseTo(1.04 * a004 - 0.04, 12);
    expect(ggxD(1, 0.5)).toBeCloseTo(1 / (Math.PI * 0.25), 12);
  });
});

describe('outlines', () => {
  const look = createLook(GOLDEN_HOUR);

  it('are a darkened base colour, not black', () => {
    const base = linear(ALBEDO.woodGrain[2]);
    const outline = outlineColor(look, base, new Color());
    expect(luma(outline)).toBeLessThan(luma(base) * 0.6);
    expect(luma(outline)).toBeGreaterThan(0.01);
    expect(hueDistance(hueDeg(outline), hueDeg(base))).toBeLessThan(40);
  });

  it('take their colour from the live shadow tint, so a palette change reaches them', () => {
    const own = createLook(GOLDEN_HOUR);
    const material = createOutlineMaterial(own, ALBEDO.woodGrain[2]);
    expect(material.uniforms.uShadowTint).toBe(own.uniforms.uShadowTint);
    expect(material.uniforms.uOutlineDarken!.value).toBe(OUTLINE_DARKEN);
    expect(material.fragmentShader).toMatch(/uOutlineBase \* uOutlineDarken \* \(0\.5 \+ 0\.5 \* uShadowTint\)/);
    // What the shader computes, from the material's own uniforms.
    const shaded = (): Color => outlineColor(own, material.uniforms.uOutlineBase!.value as Color, new Color());
    const before = shaded();
    expect(before.equals(outlineColor(own, linear(ALBEDO.woodGrain[2]), new Color()))).toBe(true);
    applyPalette(own, { ...GOLDEN_HOUR, shadowTint: GOLDEN_HOUR.sun });
    expect(shaded().equals(before)).toBe(false);
  });

  it('draw back faces, thinning with distance', () => {
    const material = createOutlineMaterial(look, ALBEDO.woodGrain[1]);
    expect(material.side).toBe(BackSide);
    expect(material.vertexShader).toMatch(/smoothstep\(uOutlineFadeNear, uOutlineFadeFar/);
    expect(material.uniforms.uOutlineFadeNear!.value).toBeLessThan(material.uniforms.uOutlineFadeFar!.value);
  });

  it('are the same width on screen at 7 m and at 40 m, within 10%, whatever the size, shift and side of the view (#56)', () => {
    const viewport = new Vector2(1280, 720);
    const camera = new PerspectiveCamera(50, 1280 / 720, 0.1, 8000);
    camera.position.set(0, CAMERA_HEIGHT, 0);
    camera.setViewOffset(1280, 720, 40, 65, 1280, 720);
    camera.updateMatrixWorld();
    /** How far (CSS px) the hull stands out from a point, seen along the world's normal there. */
    const px = (at: Vector3, normal: Vector3): number => {
      const clip = new Vector3(at.x, at.y, at.z).project(camera);
      const hull = outlineClip(at, normal, camera, viewport);
      return Math.hypot(((hull.x / hull.w - clip.x) * viewport.x) / 2, ((hull.y / hull.w - clip.y) * viewport.y) / 2);
    };
    for (const [x, y] of [[0, 0], [0.4, 0.1], [-0.5, -0.2]] as const) {
      for (const normal of [new Vector3(1, 0, 0), new Vector3(-1, 0, 0), new Vector3(0, 1, 0), new Vector3(0.6, 0, -0.8), new Vector3(-0.3, 0.5, 0.4).normalize()]) {
        const near = px(new Vector3(x * 7, CAMERA_HEIGHT + y * 7, -7), normal);
        const far = px(new Vector3(x * 40, CAMERA_HEIGHT + y * 40, -40), normal);
        expect(near).toBeCloseTo(OUTLINE_WIDTH_PX, 6);
        expect(Math.abs(far - near) / near).toBeLessThan(0.1);
      }
    }
    // Drawn mirrored, the world's normals are mirrored with it: the hull still stands outward.
    const out = outlineClip(new Vector3(2, CAMERA_HEIGHT, -20), new Vector3(1, 0, 0), camera, viewport);
    const back = outlineClip(new Vector3(-2, CAMERA_HEIGHT, -20), new Vector3(-1, 0, 0), camera, viewport);
    expect(out.x / out.w).toBeGreaterThan(new Vector3(2, CAMERA_HEIGHT, -20).project(camera).x);
    expect(back.x / back.w).toBeLessThan(new Vector3(-2, CAMERA_HEIGHT, -20).project(camera).x);
  });

  it('thin out and are gone by 150 m', () => {
    expect(OUTLINE_FADE_FAR_M).toBeLessThanOrEqual(150);
    expect(outlineWidthAt(7)).toBe(OUTLINE_WIDTH_PX);
    expect(outlineWidthAt(90)).toBeLessThan(outlineWidthAt(50));
    expect(outlineWidthAt(150)).toBe(0);
  });

  it('and the surfaces of the world and of the carriage are drawn as instances, one or many: no program of theirs is made twice', () => {
    const own = createLook(GOLDEN_HOUR);
    const textures = getBakedTextures();
    const world = new World(own, textures, { seed: 7 });
    const carriage = new Carriage(own, textures, new PerspectiveCamera());
    const plain: string[] = [];
    for (const root of [world.object, carriage.object]) {
      root.traverse((o) => {
        if (o instanceof Mesh && !(o instanceof InstancedMesh) && /^surface/.test((o.material as ShaderMaterial).name)) plain.push(o.name);
      });
    }
    expect(plain).toEqual([]);
    world.dispose();
  });

  it('stand in place as a single instance does, culled by their geometry’s own bounds however it is refilled', () => {
    const geometry = new BoxGeometry(2, 2, 2);
    const single = createSingle(geometry, createOutlineMaterial(look, ALBEDO.woodGrain[1]));
    expect(single.count).toBe(1);
    const at = new Matrix4();
    single.getMatrixAt(0, at);
    expect(at.equals(new Matrix4())).toBe(true);
    expect(single.boundingSphere!.radius).toBeCloseTo(Math.sqrt(3), 6);
    geometry.translate(5, 0, 0).scale(2, 2, 2);
    geometry.computeBoundingSphere();
    expect(single.boundingSphere).toEqual(geometry.boundingSphere);
    expect(single.boundingSphere!.center.x).toBe(10);
    // Asked for its own, as the layers ask of their instanced meshes, it is the geometry's still, and not empty.
    geometry.translate(1, 0, 0);
    single.computeBoundingSphere();
    expect(single.boundingSphere).toBe(geometry.boundingSphere);
    expect([single.boundingSphere!.center.x, single.boundingSphere!.radius]).toEqual([11, expect.closeTo(2 * Math.sqrt(3), 6)]);
  });

  it('compute that width in the vertex shader as the CPU mirror does, in the viewport the look shares', () => {
    const own = createLook(GOLDEN_HOUR);
    const [a, b] = [createOutlineMaterial(own, ALBEDO.woodGrain[1]), createOutlineMaterial(own, ALBEDO.woodGrain[2], { width: 3 })];
    expect(a.uniforms.uOutlineWidth!.value).toBe(OUTLINE_WIDTH_PX);
    expect(b.uniforms.uOutlineWidth!.value).toBe(3);
    setOutlineViewport(own, 800, 450);
    for (const m of [a, b]) expect((m.uniforms.uOutlineViewport!.value as Vector2).toArray()).toEqual([800, 450]);
    for (const line of [
      'vec2 towards = (along.xy * clip.w - clip.xy * along.w) * uOutlineViewport;',
      'clip.xy += towards / len * width * 2.0 / uOutlineViewport * clip.w;',
      'vec4 moved = clip + along * (width * 2.0 * clip.w / (uOutlineViewport.y * projectionMatrix[1][1]));',
      'clip.z = moved.z / moved.w * clip.w;',
    ]) {
      expect(a.vertexShader).toContain(line);
    }
  });

  it('give way to the depth edges on the large objects only, and come back, with nothing rebuilt or kept (#56)', () => {
    const own = createLook(GOLDEN_HOUR);
    const pole = createOutlineMaterial(own, ALBEDO.woodGrain[1]);
    const house = createOutlineMaterial(own, ALBEDO.woodGrain[1], { large: true });
    const versions = [pole.version, house.version];
    const other = createOutlineMaterial(createLook(GOLDEN_HOUR), ALBEDO.woodGrain[1], { large: true });
    expect([pole.visible, house.visible]).toEqual([true, true]);
    for (let i = 0; i < 3; i++) {
      setDepthEdges(own, true);
      expect([pole.visible, house.visible, other.visible]).toEqual([true, false, true]);
      setDepthEdges(own, false);
      expect([pole.visible, house.visible, other.visible]).toEqual([true, true, true]);
    }
    expect([pole.version, house.version]).toEqual(versions);
    setDepthEdges(own, true);
    // One made while the edges draw starts hidden; one disposed is let go of.
    expect(createOutlineMaterial(own, ALBEDO.woodGrain[1], { large: true }).visible).toBe(false);
    house.dispose();
    setDepthEdges(own, false);
    expect(house.visible).toBe(false);
  });

  it('share the geometry of a mesh, and the instance matrices of an instanced mesh', () => {
    const material = createOutlineMaterial(look, ALBEDO.woodGrain[1]);
    const geometry = new BoxGeometry();
    const mesh = new Mesh(geometry, createSurfaceMaterial(look, 'concrete'));
    const hull = createOutline(mesh, material);
    expect(hull.geometry).toBe(geometry);
    expect(hull.material).toBe(material);

    const poles = new InstancedMesh(geometry, createSurfaceMaterial(look, 'concrete'), 8);
    const poleHulls = createOutline(poles, material);
    expect(poleHulls).toBeInstanceOf(InstancedMesh);
    expect((poleHulls as InstancedMesh).instanceMatrix).toBe(poles.instanceMatrix);
    expect((poleHulls as InstancedMesh).count).toBe(8);
    // A later change to the source's count reaches the hulls before they draw.
    poles.count = 3;
    poleHulls.onBeforeRender({} as WebGLRenderer, {} as Scene, {} as Camera, geometry, material, {} as Group);
    expect((poleHulls as InstancedMesh).count).toBe(3);
  });

  it('keep normals perpendicular under non-uniform scale, in both vertex shaders', () => {
    const material = createOutlineMaterial(look, ALBEDO.woodGrain[1]);
    for (const shader of [material.vertexShader, createSurfaceMaterial(look, 'concrete').vertexShader]) {
      expect(shader).toContain('m * (n / vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2])))');
      expect(shader).toContain('transformNormal(mat3(instanceMatrix), n)');
      expect(shader).toContain('transformNormal(mat3(modelMatrix), n)');
      expect(shader).not.toMatch(/mat3\((?:instanceMatrix|modelMatrix)\) \* n/);
    }
    // The same arithmetic on the CPU matches the true normal matrix (inverse transpose).
    const m4 = new Matrix4().compose(
      new Vector3(1, 2, 3),
      new Quaternion().setFromAxisAngle(new Vector3(1, 1, 0).normalize(), 0.7),
      new Vector3(1, 6, 0.5),
    );
    const m = new Matrix3().setFromMatrix4(m4);
    const e = m.elements;
    const col = (i: number): Vector3 => new Vector3(e[i * 3], e[i * 3 + 1], e[i * 3 + 2]);
    const n = new Vector3(0.3, 0.8, -0.5).normalize();
    const scaled = new Vector3(n.x / col(0).lengthSq(), n.y / col(1).lengthSq(), n.z / col(2).lengthSq());
    const ours = scaled.applyMatrix3(m).normalize();
    const truth = n.clone().applyMatrix3(new Matrix3().getNormalMatrix(m4)).normalize();
    expect(ours.distanceTo(truth)).toBeLessThan(1e-9);
  });
});

describe('palettes drive the light, not Three.js lights', () => {
  const SRC = fileURLToPath(new URL('..', import.meta.url));
  const sources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = join(dir, e.name);
      if (e.isDirectory()) return sources(path);
      return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [path] : [];
    });

  it('uses no lit Three.js material and no Three.js light anywhere in src/, but the sun’s shadow casters', () => {
    const forbidden =
      /\b(?:MeshStandardMaterial|MeshPhysicalMaterial|MeshPhongMaterial|MeshLambertMaterial|MeshToonMaterial|(?:Ambient|Hemisphere|Point|Spot|RectArea)Light)\b/;
    const files = sources(SRC);
    expect(files.length).toBeGreaterThan(3);
    const hits = files.filter((file) => forbidden.test(readFileSync(file, 'utf8')));
    expect(hits).toEqual([]);
    // DirectionalLights are the sun's shadow cascades alone (#55): the receivers read their
    // shadow maps, never their colours or directions (the palette lights every surface).
    const directional = files.filter((file) => /\bDirectionalLight\b/.test(readFileSync(file, 'utf8')));
    expect(directional.map((file) => relative(SRC, file))).toEqual([join('render', 'light', 'Sun.ts')]);
    const lightColours = files.filter((file) => /\b(?:directionalLights|ambientLightColor|hemisphereLights)\b/.test(readFileSync(file, 'utf8')));
    expect(lightColours).toEqual([]);
  });

});
