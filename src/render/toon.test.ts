import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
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
  Quaternion,
  ShaderMaterial,
  Vector3,
  type Camera,
  type Group,
  type Scene,
  type WebGLRenderer,
} from 'three';
import { describe, expect, it } from 'vitest';
import { OUTLINE_DARKEN, RAMP_TEXTURE_WIDTH } from '../config';
import { ALBEDO, GOLDEN_HOUR, type Palette } from '../palette';
import {
  applyPalette,
  buildRampData,
  createLightColors,
  createLook,
  createOutline,
  createOutlineMaterial,
  createToonMaterial,
  outlineColor,
  rampLevel,
  shadeToon,
  sunDirection,
} from './toon';

/** Runs of equal texel values across a ramp (one per band). */
function bands(data: Uint8Array): number[] {
  const runs: number[] = [];
  for (let i = 0; i < data.length; i += 4) {
    const v = data[i] ?? -1;
    if (runs[runs.length - 1] !== v) runs.push(v);
  }
  return runs;
}

const hueDeg = (c: Color): number => c.getHSL({ h: 0, s: 0, l: 0 }).h * 360;
const hueDistance = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};
/** Relative luminance of a linear colour. */
const luma = (c: Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
/** Linear-space colour from an sRGB palette number. */
const linear = (hex: number): Color => new Color(hex);

describe('toon ramp', () => {
  it('has exactly 3 bands, rising from shadow to lit', () => {
    const data = buildRampData(GOLDEN_HOUR.ramp, RAMP_TEXTURE_WIDTH);
    expect(data).toHaveLength(RAMP_TEXTURE_WIDTH * 4);
    const runs = bands(data);
    expect(runs).toHaveLength(3);
    expect(runs[0]).toBe(0);
    expect(runs[2]).toBe(255);
    expect(runs[0]!).toBeLessThan(runs[1]!);
    expect(runs[1]!).toBeLessThan(runs[2]!);
  });

  it('is the texture every material samples, built at the configured width', () => {
    const look = createLook(GOLDEN_HOUR);
    expect(look.ramp.image.width).toBe(RAMP_TEXTURE_WIDTH);
    expect(bands(look.ramp.image.data as Uint8Array)).toHaveLength(3);
    expect(look.uniforms.uRamp.value).toBe(look.ramp);
  });

  it('maps N·L to the band it falls in', () => {
    const ramp = GOLDEN_HOUR.ramp;
    expect(rampLevel(ramp, 0)).toBe(ramp[0].level);
    expect(rampLevel(ramp, ramp[1].from)).toBe(ramp[1].level);
    expect(rampLevel(ramp, (ramp[1].from + ramp[2].from) / 2)).toBe(ramp[1].level);
    expect(rampLevel(ramp, 1)).toBe(ramp[2].level);
  });
});

describe('toon shading', () => {
  const look = createLook(GOLDEN_HOUR);
  const bases: Record<string, Color> = {
    grey: new Color().setScalar(0.5),
    grass: linear(ALBEDO.grass[2]),
    wood: linear(ALBEDO.woodGrain[2]),
    water: linear(ALBEDO.paddyWater[2]),
  };

  for (const [name, base] of Object.entries(bases)) {
    it(`shifts the shadow of ${name} in hue towards blue-violet, not only darker`, () => {
      const lit = shadeToon(look, base, 1, new Color());
      const shadow = shadeToon(look, base, 0, new Color());
      expect(hueDistance(hueDeg(lit), hueDeg(shadow))).toBeGreaterThan(10);
      // The shadow is bluer relative to its red than the lit colour.
      expect(shadow.b / shadow.r).toBeGreaterThan((lit.b / lit.r) * 1.3);
      // Darker, but never black.
      expect(luma(shadow)).toBeLessThan(luma(lit));
      expect(luma(shadow)).toBeGreaterThan(luma(lit) * 0.2);
    });
  }

  it('shades a neutral surface warm in the light and blue-violet in shadow', () => {
    const grey = bases.grey!;
    const lit = hueDeg(shadeToon(look, grey, 1, new Color()));
    const shadow = hueDeg(shadeToon(look, grey, 0, new Color()));
    expect(lit).toBeGreaterThan(15);
    expect(lit).toBeLessThan(60);
    expect(shadow).toBeGreaterThan(220);
    expect(shadow).toBeLessThan(280);
  });

  it('gives exactly three distinct shades across N·L', () => {
    const shades = new Set<string>();
    for (let i = 0; i <= 100; i++) shades.add(shadeToon(look, bases.grey!, i / 100, new Color()).getHexString());
    expect(shades.size).toBe(3);
  });
});

describe('the shared look', () => {
  it('points the sun from the palette elevation and azimuth', () => {
    const dir = sunDirection(GOLDEN_HOUR, new Vector3());
    expect(dir.length()).toBeCloseTo(1, 6);
    expect(Math.asin(dir.y) * (180 / Math.PI)).toBeCloseTo(GOLDEN_HOUR.sunElevationDeg, 6);
    expect(Math.atan2(dir.x, -dir.z) * (180 / Math.PI)).toBeCloseTo(GOLDEN_HOUR.sunAzimuthDeg, 6);
  });

  it('shares one set of uniform objects across materials', () => {
    const look = createLook(GOLDEN_HOUR);
    const a = createToonMaterial(look, { color: ALBEDO.grass[1] });
    const b = createToonMaterial(look, { color: ALBEDO.woodGrain[1] });
    const outline = createOutlineMaterial(look, ALBEDO.woodGrain[1]);
    for (const name of ['uSunDir', 'uSunColor', 'uShadowTint', 'uFogColor', 'uFogNear', 'uFogFar', 'uRamp']) {
      expect(a.uniforms[name], name).toBe(look.uniforms[name]);
      expect(b.uniforms[name], name).toBe(look.uniforms[name]);
      expect(outline.uniforms[name], name).toBe(look.uniforms[name]);
    }
    // Per-material values stay per material.
    expect(a.uniforms.uBaseColor).not.toBe(b.uniforms.uBaseColor);
  });

  it('reaches every material when a palette is applied, in place', () => {
    const look = createLook(GOLDEN_HOUR);
    const material = createToonMaterial(look);
    const sunColor = look.uniforms.uSunColor.value;
    const other: Palette = { ...GOLDEN_HOUR, sun: 0x808080, sunAzimuthDeg: -90 };
    applyPalette(look, other);
    expect(look.uniforms.uSunColor.value).toBe(sunColor);
    expect(material.uniforms.uSunColor!.value.getHex()).toBe(0x808080);
    expect(material.uniforms.uSunDir!.value.x).toBeCloseTo(-Math.cos((other.sunElevationDeg * Math.PI) / 180), 6);
  });

  it('mixes towards the fog colour by view distance, from config', () => {
    const look = createLook(GOLDEN_HOUR);
    const material = createToonMaterial(look);
    expect(material.fragmentShader).toContain('aerial(');
    expect(look.uniforms.uFogNear.value).toBeLessThan(look.uniforms.uFogFar.value);
    expect(look.uniforms.uFogColor.value.getHex()).toBe(new Color(GOLDEN_HOUR.fog).getHex());
  });

  it('takes a light of its own, still shading through the shared ramp and colours', () => {
    const look = createLook(GOLDEN_HOUR);
    const light = new Vector3(0, 1, 0);
    const material = createToonMaterial(look, { light });
    expect(material.uniforms.uSunDir!.value).toBe(light);
    expect(material.uniforms.uSunDir).not.toBe(look.uniforms.uSunDir);
    for (const name of ['uSunColor', 'uShadowTint', 'uAmbient', 'uRamp']) {
      expect(material.uniforms[name], name).toBe(look.uniforms[name]);
    }
    expect(createToonMaterial(look).uniforms.uSunDir).toBe(look.uniforms.uSunDir);
  });

  it('takes the colours of a light of its own, shared by reference, for shading and outlines', () => {
    const look = createLook(GOLDEN_HOUR);
    const colors = createLightColors(0xfffaf0, 0x7b87c4, 0x15161f);
    const material = createToonMaterial(look, { lightColors: colors });
    for (const name of ['uSunColor', 'uShadowTint', 'uAmbient'] as const) {
      expect(material.uniforms[name], name).toBe(colors[name]);
      expect(material.uniforms[name]).not.toBe(look.uniforms[name]);
    }
    expect(material.uniforms.uRamp).toBe(look.uniforms.uRamp);
    const outline = createOutlineMaterial(look, 0xdde2e8, { lightColors: colors, width: 0.004 });
    expect(outline.uniforms.uShadowTint).toBe(colors.uShadowTint);
    expect(outline.uniforms.uOutlineWidth!.value).toBe(0.004);
    expect(createOutlineMaterial(look, 0xdde2e8).uniforms.uShadowTint).toBe(look.uniforms.uShadowTint);
    // The CPU mirror shades with the same colours.
    const lit = shadeToon(look, new Color(1, 1, 1), 1, new Color(), colors);
    expect(lit.r).toBeCloseTo(colors.uSunColor.value.r + colors.uAmbient.value.r, 9);
  });

  it('multiplies in vertex tints only when asked', () => {
    const look = createLook(GOLDEN_HOUR);
    expect(createToonMaterial(look).vertexColors).toBe(false);
    const tinted = createToonMaterial(look, { vertexColors: true });
    expect(tinted.vertexColors).toBe(true);
    expect(tinted.vertexShader).toContain('vTint = color');
    expect(tinted.fragmentShader).toContain('base *= vTint');
  });

  it('uses the baked map only when given one', () => {
    const look = createLook(GOLDEN_HOUR);
    expect(createToonMaterial(look).defines).not.toHaveProperty('USE_TOON_MAP');
    const map = createLook(GOLDEN_HOUR).ramp;
    const textured = createToonMaterial(look, { map });
    expect(textured.defines).toHaveProperty('USE_TOON_MAP');
    expect(textured.uniforms.uMap!.value).toBe(map);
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

  it('share the geometry of a mesh, and the instance matrices of an instanced mesh', () => {
    const material = createOutlineMaterial(look, ALBEDO.woodGrain[1]);
    const geometry = new BoxGeometry();
    const mesh = new Mesh(geometry, createToonMaterial(look));
    const hull = createOutline(mesh, material);
    expect(hull.geometry).toBe(geometry);
    expect(hull.material).toBe(material);

    const poles = new InstancedMesh(geometry, createToonMaterial(look), 8);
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
    for (const shader of [material.vertexShader, createToonMaterial(look).vertexShader]) {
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

describe('palettes drive the look, not lights', () => {
  const SRC = fileURLToPath(new URL('..', import.meta.url));
  const sources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = join(dir, e.name);
      if (e.isDirectory()) return sources(path);
      return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [path] : [];
    });

  it('uses no lit Three.js material and no Three.js light anywhere in src/', () => {
    const forbidden =
      /\b(?:MeshStandardMaterial|MeshPhysicalMaterial|MeshPhongMaterial|MeshLambertMaterial|MeshToonMaterial|(?:Ambient|Directional|Hemisphere|Point|Spot|RectArea)Light)\b/;
    const files = sources(SRC);
    expect(files.length).toBeGreaterThan(3);
    const hits = files.filter((file) => forbidden.test(readFileSync(file, 'utf8')));
    expect(hits).toEqual([]);
  });

  it('builds toon materials as shader materials, independent of scene lights', () => {
    const material = createToonMaterial(createLook(GOLDEN_HOUR));
    expect(material).toBeInstanceOf(ShaderMaterial);
    expect(material).not.toBeInstanceOf(MeshBasicMaterial);
    expect(material.lights).toBe(false);
  });
});
