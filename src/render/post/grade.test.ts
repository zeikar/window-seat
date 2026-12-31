import { BufferGeometry, Color, Group, Matrix3, Mesh, ShaderChunk, ShaderMaterial, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { TONE_MAPPING } from '../../config';
import { ALBEDO, GOLDEN_HOUR } from '../../palette';
import { deltaE2000, hueOf, labDifference, labOf, linearToSrgb, mapRgb, rgbOf, srgbToLinear } from '../../testing/color';
import { createGradeUniforms, gradeColor, gradeLow, gradeParam, IDENTITY_GRADE, installDirectGrade, shareGradeUniforms, writeGrade, writeThroughPane } from './grade';
import { GLASS_TINT } from '../Carriage';
import { softToneMap, type Rgb } from './toneMapping';

const golden = createGradeUniforms(GOLDEN_HOUR);
const linear = (hex: number): Rgb => mapRgb(rgbOf(hex), srgbToLinear);

/** What the screen shows of a linear colour: the operator, the encoding, then the palette's grade. */
function shown(color: Readonly<Rgb>): Rgb {
  const out: Rgb = { r: 0, g: 0, b: 0 };
  softToneMap({ ...color }, GOLDEN_HOUR.exposure, out);
  return gradeColor(golden, mapRgb(out, linearToSrgb), out);
}

const { fieldTint, grassBlade, rice, riceBlade, track, ridge, ridgeLit } = GOLDEN_HOUR;
const swatchesOf = (rows: object) => Object.entries(rows).flatMap(([name, row]) => (row as readonly number[]).map((hex) => ({ name: `${name} ${hex.toString(16)}`, hex })));
/** What the sun lights. */
const litSwatches = swatchesOf({ ...ALBEDO, fieldTint, grassBlade, rice, riceBlade, track });
/** With the far ridges, which are painted as they look at the hour (#135): no light falls on them, only the operator and the grade. */
const swatches = [...litSwatches, ...swatchesOf({ ridge, ridgeLit })];
const times = (a: Readonly<Rgb>, b: Readonly<Rgb>): Rgb => ({ r: a.r * b.r, g: a.g * b.g, b: a.b * b.b });
const plus = (a: Readonly<Rgb>, b: Readonly<Rgb>, k = 1): Rgb => ({ r: a.r + b.r * k, g: a.g + b.g * k, b: a.b + b.b * k });

const sun = linear(GOLDEN_HOUR.sun);
const tint = linear(GOLDEN_HOUR.shadowTint);
const ambient = linear(GOLDEN_HOUR.ambient);
/** The light on a surface at a level of the ramp: shadow tint to sun, and the ambient (toon.ts). */
const lightAt = (level: number): Rgb => plus(plus(ambient, sun, level), tint, 1 - level);

describe('the colour difference the tests use', () => {
  it('is CIEDE2000, by the published test pairs', () => {
    // Sharma, Wu and Dalal (2005), table 1: pairs 1, 7, 9, 17, 24 and 34.
    expect(labDifference([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 4);
    expect(labDifference([50, 0, 0], [50, -1, 2])).toBeCloseTo(2.3669, 4);
    expect(labDifference([50, 2.49, -0.001], [50, -2.49, 0.0009])).toBeCloseTo(7.1792, 4);
    expect(labDifference([50, 2.5, 0], [73, 25, -18])).toBeCloseTo(27.1492, 4);
    expect(labDifference([50, 2.5, 0], [50, 3.2592, 0.335])).toBeCloseTo(1, 4);
    expect(labDifference([2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514])).toBeCloseTo(0.9082, 4);
    expect(labOf({ r: 1, g: 1, b: 1 })[0]).toBeCloseTo(100, 3);
  });
});

describe('the colour grade', () => {
  it('changes nothing as the identity', () => {
    const identity = createGradeUniforms(IDENTITY_GRADE);
    const out: Rgb = { r: 0, g: 0, b: 0 };
    for (const { hex } of swatches) {
      const c = rgbOf(hex);
      gradeColor(identity, c, out);
      expect(out.r).toBeCloseTo(c.r, 12);
      expect(out.g).toBeCloseTo(c.g, 12);
      expect(out.b).toBeCloseTo(c.b, 12);
    }
    expect([gradeParam('?grade=0'), gradeParam('?grade=1'), gradeParam('')]).toEqual([false, null, null]);
  });

  it('lifts black to a violet, and turns white to a warm paper white, short of a glare', () => {
    const black = shown({ r: 0, g: 0, b: 0 });
    expect(black.b).toBeGreaterThan(black.r);
    expect(black.r).toBeGreaterThan(black.g);
    expect(Math.min(black.r, black.g, black.b)).toBeGreaterThan(0.02);
    expect(Math.max(black.r, black.g, black.b)).toBeLessThan(0.2);
    const white = gradeColor(golden, { r: 1, g: 1, b: 1 }, { r: 0, g: 0, b: 0 });
    expect(white.r).toBeGreaterThan(white.b + 0.01);
    expect(white.b).toBeGreaterThan(0.88);
  });

  it('is monotonic on greys, so no gradient turns back on itself', () => {
    let last = -1;
    for (let i = 0; i <= 255; i++) {
      const c = gradeColor(golden, { r: i / 255, g: i / 255, b: i / 255 }, { r: 0, g: 0, b: 0 });
      expect(c.g).toBeGreaterThan(last);
      last = c.g;
    }
  });

  it('is written in place on a palette change', () => {
    const uniforms = createGradeUniforms(GOLDEN_HOUR);
    const { value } = uniforms.uGradeCurve;
    writeGrade(uniforms, IDENTITY_GRADE);
    expect(uniforms.uGradeCurve.value).toBe(value);
    expect(value.toArray()).toEqual([0, 1, -0, 1]);
  });
});

describe('palette fidelity (PLAN §6: vibrant but natural)', () => {
  it('shows every albedo within ΔE2000 < 6 of its swatch, fully lit, once the light’s own colour is taken out', () => {
    // The operator and the grade alone may not repaint the palette. The light may tint it, and at
    // golden hour must: with the sun's colour left in, no warm sun passes this (PLAN §6).
    expect(TONE_MAPPING).toBe('soft');
    expect(swatches.length).toBeGreaterThan(40);
    for (const { name, hex } of swatches) expect(deltaE2000(shown(linear(hex)), rgbOf(hex)), name).toBeLessThan(6);
  });

  it('keeps the palette recognisable under the golden sun itself, seen by an eye used to that light', () => {
    // The same with the lit band's real light, then discounted as the eye does (a von Kries
    // adaptation, in Bradford's cone space, from the lit white on screen to white). An amber sun
    // leaves the blues little to give back, so the bound is on the mean, and the worst is looser.
    const white = mapRgb(shown(lightAt(1)), srgbToLinear);
    // Not the ridges: the sun no longer lights them.
    const differences = litSwatches.map(({ hex }) => {
      const seen = adapt(mapRgb(shown(times(linear(hex), lightAt(1))), srgbToLinear), white);
      return deltaE2000(mapRgb(seen, (x) => linearToSrgb(Math.min(Math.max(x, 0), 1))), rgbOf(hex));
    });
    expect(differences.reduce((sum, d) => sum + d, 0) / differences.length).toBeLessThan(5);
    expect(Math.max(...differences)).toBeLessThan(10);
  });
});

/** Linear sRGB to CIE XYZ, then to Bradford's cone responses. */
const CONES = new Matrix3()
  .set(0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296)
  .multiply(new Matrix3().set(0.4124564, 0.3575761, 0.1804375, 0.2126729, 0.7151522, 0.072175, 0.0193339, 0.119192, 0.9503041));
const TO_RGB = CONES.clone().invert();

/** A linear colour seen under a light whose white shows as `white`, as it would look under white. */
function adapt(color: Readonly<Rgb>, white: Readonly<Rgb>): Rgb {
  const cones = (c: Readonly<Rgb>): Vector3 => new Vector3(c.r, c.g, c.b).applyMatrix3(CONES);
  const v = cones(color).multiply(cones({ r: 1, g: 1, b: 1 })).divide(cones(white)).applyMatrix3(TO_RGB);
  return { r: v.x, g: v.y, b: v.z };
}

describe('light coherence (PLAN §9)', () => {
  const chroma = (c: Readonly<Rgb>): number => Math.hypot(labOf(c)[1], labOf(c)[2]);

  it('shows what the sun lights in the sun’s hue, the ground’s low band too, and what it does not in the sky’s violet', () => {
    const sunHue = hueOf(rgbOf(GOLDEN_HOUR.sun));
    const lit = shown(lightAt(1));
    // The land lies in the ramp's middle band: the sun is 12° up.
    const ground = shown(lightAt(GOLDEN_HOUR.ramp[1].level));
    const shade = shown(lightAt(0));
    for (const [name, c] of Object.entries({ lit, ground })) {
      expect(Math.abs(hueOf(c) - sunHue), `${name} ${hueOf(c)} by the sun's ${sunHue}`).toBeLessThan(25);
      expect(chroma(c), name).toBeGreaterThan(12);
    }
    expect(hueOf(shade)).toBeGreaterThan(280);
    expect(hueOf(shade)).toBeLessThan(335);
  });
});

describe('the direct path’s grade (Low)', () => {
  it('extends the two chunks every canvas material includes, once, only where three.js tone maps', () => {
    installDirectGrade();
    installDirectGrade();
    expect(ShaderChunk.tonemapping_pars_fragment.split('vec3 lowOutput').length).toBe(2);
    expect(ShaderChunk.colorspace_fragment.split('lowOutput').length).toBe(2);
    // Three.js's own conversion stays for the rest.
    expect(ShaderChunk.colorspace_fragment.replace(/\s+/g, ' ')).toMatch(/^#ifdef TONE_MAPPING gl_FragColor\.rgb = lowOutput\(gl_FragColor\.rgb\); #else .*linearToOutputTexel.*#endif/);
  });

  it('is the CPU copy’s formula, term for term', () => {
    const glsl = ShaderChunk.tonemapping_pars_fragment.replace(/\s+/g, ' ');
    expect(glsl).toContain('color = uLowCurve.x * sqrt(color) + (uLowCurve.y * color + uLowCurve.z);');
    expect(glsl).toContain('return color + ((uLowTone2 * luma + uLowTone1) * luma + uGradeTone0);');
  });

  it('is the LUT’s grade of the sRGB-encoded colour, its worst channel under 3 levels off on average and never 6', () => {
    const at = { r: 0, g: 0, b: 0 };
    for (const grade of [GOLDEN_HOUR, IDENTITY_GRADE]) {
      const uniforms = createGradeUniforms(grade);
      let sum = 0;
      let count = 0;
      for (let i = 0; i < 17 ** 3; i++) {
        // Even steps to the eye, black and white among them.
        const [r, g, b] = [i % 17, Math.floor(i / 17) % 17, Math.floor(i / 289)].map((x) => x! / 16) as [number, number, number];
        const low = gradeLow(uniforms, { r: srgbToLinear(r), g: srgbToLinear(g), b: srgbToLinear(b) }, { r: 0, g: 0, b: 0 });
        gradeColor(uniforms, { r, g, b }, at);
        const off = Math.max(Math.abs(low.r - at.r), Math.abs(low.g - at.g), Math.abs(low.b - at.b)) * 255;
        expect(off, `${r}, ${g}, ${b}`).toBeLessThan(6);
        sum += off;
        count++;
      }
      expect(sum / count).toBeLessThan(3);
    }
  });

  it('folds a pane’s tint into the grade of what is seen through it, as if the pane were drawn over the picture (#327)', () => {
    const through = createGradeUniforms();
    const out = { r: 0, g: 0, b: 0 };
    const seen = { r: 0, g: 0, b: 0 };
    for (const palette of [GOLDEN_HOUR, IDENTITY_GRADE]) {
      const grade = createGradeUniforms(palette);
      for (const pane of [GLASS_TINT, { color: { r: 0.2, g: 0.5, b: 0.9 }, opacity: 0.4 }]) {
        writeThroughPane(through, grade, pane);
        for (const [r, g, b] of [[0.1, 0.2, 0.3], [0.5, 0.4, 0.2], [0.7, 0.7, 0.7], [0.02, 0.3, 0.6]] as const) {
          gradeLow(grade, { r, g, b }, out);
          gradeLow(through, { r, g, b }, seen);
          for (const c of ['r', 'g', 'b'] as const) expect(seen[c]).toBeCloseTo(out[c] * (1 - pane.opacity) + pane.color[c] * pane.opacity, 6);
        }
      }
    }
  });

  it('shares one set of uniforms with every tone-mapped material, and leaves the rest alone', () => {
    const uniforms = createGradeUniforms(GOLDEN_HOUR);
    const graded = new ShaderMaterial({ uniforms: { uColor: { value: new Color() } } });
    const added = new ShaderMaterial({ toneMapped: false });
    const root = new Group();
    root.add(new Mesh(new BufferGeometry(), graded), new Mesh(new BufferGeometry(), [added, graded]));
    shareGradeUniforms(root, uniforms);
    expect(graded.uniforms.uGradeCurve).toBe(uniforms.uGradeCurve);
    expect(graded.uniforms.uGradeTone0).toBe(uniforms.uGradeTone0);
    expect(graded.uniforms.uLowCurve).toBe(uniforms.uLowCurve);
    expect(graded.uniforms.uLowTone1).toBe(uniforms.uLowTone1);
    expect(graded.uniforms.uLowTone2).toBe(uniforms.uLowTone2);
    expect(added.uniforms.uGradeCurve).toBeUndefined();
  });
});
