// SPIKE (anime look): which hard-coded look is drawn, from `?look=golden` or `?look=summer`.
// Without it the branch draws exactly what it did.
import { GOLDEN_SKY, SUMMER_SKY } from './skyScenes';
import type { SkyScene } from './skyPaint';
import type { Palette } from '../../palette';

export type LookName = 'golden' | 'summer';
const asked = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('look');
export const LOOK: LookName | null = asked === 'golden' || asked === 'summer' ? asked : null;

export interface AnimeLook {
  readonly palette: Partial<Palette>;
  readonly scene: SkyScene;
  /** The painted sky: [elevation (deg), colour away from the sun, colour towards it], from the horizon up. */
  readonly sky: readonly (readonly [number, number, number])[];
  /** Haze in front of the land: away from the sun, towards it. */
  readonly haze: readonly [number, number];
  /** The clouds: shade low and high, light's edge, light, brightest; and their hue low by the horizon. */
  readonly cloud: { readonly shadeLow: number; readonly shadeHigh: number; readonly edge: number; readonly lit: number; readonly top: number; readonly haze: number };
  /** The glow round the sun, and its strength. */
  readonly glow: readonly [number, number];
  /** Cloud shadows on the land: how dark, how much of it they cover (−1…1), and where they lie. */
  readonly shadows: { readonly depth: number; readonly cover: number; readonly at: readonly [number, number] };
  /** What the ground throws up into the shade. */
  readonly bounce: number;
  /** The ridges' height, over what it is. */
  readonly ridge: readonly [number, number, number, number];
  /** Each ridge's colour away from the sun, and towards it. */
  readonly ridges: readonly { readonly flat: number; readonly sunny: number }[];
  /** The mist at their feet (0–1). */
  readonly mist: number;
  /** Foliage, from deep shade to the brightest light. */
  readonly trees: { readonly broad: readonly number[]; readonly conifer: readonly number[]; readonly grass: readonly number[]; readonly hill: readonly number[]; readonly turf: number; readonly bark: readonly [number, number] };
  /** The shares of paddies still open and just planted. */
  readonly rice: { readonly open: number; readonly young: number };
  /** The car: its lamps' share, the sun's, and where a sun behind the train comes from. */
  readonly cabin: { readonly lamp: number; readonly sun: number; readonly behind?: readonly [number, number, number] };
  /** How much higher in the sky the water looks. */
  readonly mirror: number;
  /** What it is painted with: away from the sun, between, towards it; and how much of that. */
  readonly water: readonly [number, number, number, number];
  readonly sparkle?: number;
  readonly colors: Readonly<Record<string, Readonly<Record<string, number | readonly number[]>>>>;
}

const LOOKS: Record<LookName, AnimeLook> = {
  golden: {
    scene: GOLDEN_SKY,
    palette: {
      sunElevationDeg: 11,
      sunAzimuthDeg: 52,
      sun: 0xffd07a,
      sunGlow: 0xffca70,
      shadowTint: 0x6d86b0,
      ambient: 0x222630,
      skyLightChroma: 0.1,
      rimIntensity: 1.6,
      fogDensity: 1.5,
      bloomStrength: 0.4,
      shaftStrength: 0.5,
      cabinSun: 0xffb45c,
      cabinSky: 0xffdcb0,
      gradeLift: 0.015,
      gradeShadow: 0x2a4a9a,
      gradeShadowStrength: 0.02,
      gradeSaturation: 1.06,
    },
    sky: [
      [0, 0xffc08a, 0xffd778],
      [3.5, 0xf6b49a, 0xffc67a],
      [7, 0xa9b4d6, 0xf3bd92],
      [10.5, 0x5f93d8, 0x9db4d4],
      [15, 0x2f6cc6, 0x4f8fd4],
      [40, 0x1d4696, 0x2a5cae],
    ],
    haze: [0xb9b6cc, 0xffcf8c],
    cloud: { shadeLow: 0xb498b4, shadeHigh: 0x5f7fc0, edge: 0xff9c62, lit: 0xffc98a, top: 0xfff0c8, haze: 0xffc08a },
    glow: [0xffd88a, 0.5],
    shadows: { depth: 0.7, cover: 0.0, at: [348, -127] },
    bounce: 0x3a2a1c,
    ridge: [1, 0.8, 0.62, 0.52],
    ridges: [
      { flat: 0x3f6266, sunny: 0xb98a55 },
      { flat: 0x587a9a, sunny: 0xc79a78 },
      { flat: 0x6f98c4, sunny: 0xeab078 },
      { flat: 0x9fbcd6, sunny: 0xf8c884 },
    ],
    mist: 0.5,
    trees: {
      broad: [0x23454f, 0x35615a, 0x86953a, 0xe2ae44, 0xffe394],
      conifer: [0x1e3f4c, 0x2c5555, 0x6f8238, 0xcf9a40, 0xffd985],
      grass: [0x2c553c, 0x557c36, 0x8c9c38, 0xd2ae46, 0xfadc88],
      hill: [0x2c4f58, 0x3c6660, 0x7d8a44, 0xcf9d4c, 0xf6cf82],
      turf: 0x6b7c34,
      bark: [0x4a3b48, 0xd08a5a],
    },
    rice: { open: 0.22, young: 0.36 },
    mirror: 1.5,
    water: [0x4590cc, 0xb4dcea, 0xffd27a, 0.7],
    cabin: { lamp: 0.95, sun: 1.3 },
    colors: {
      ALBEDO: {
        grass: [0x4a8a40, 0x7cac40, 0xb2c84a, 0xe8dc68],
        grassBlade: [0x447a38, 0x9cb640, 0xf2dc64],
        riceBlade: [0x34804a, 0x7ab844, 0xe4e464],
        fieldTint: [0xb4d080, 0xf8e494, 0xfff0b8],
        ridge: [0x2c4a48, 0x3f5a7c, 0x6a76a8, 0x9a98c8],
      },
      INTERIOR_LIGHT: { lit: 0xffecd0, shadowTint: 0x7488c0 },
      CARRIAGE: { pileSunlit: 0xc4a670, wall: 0xf6ecdc },
      WATERSIDE: { seaWater: 0x1f78b4, seaShallow: 0x4fc4b4 },
    },
  },
  summer: {
    scene: SUMMER_SKY,
    palette: {
      sunElevationDeg: 47,
      sunAzimuthDeg: 112,
      sun: 0xfff6e2,
      sunGlow: 0xffffff,
      shadowTint: 0x9ab2cc,
      ambient: 0x201f1c,
      skyLightChroma: 0.1,
      ramp: [
        { from: 0, level: 0 },
        { from: 0.1, level: 0.8 },
        { from: 0.4, level: 1 },
      ],
      rimIntensity: 0.8,
      fogDensity: 0.7,
      bloomStrength: 0.2,
      shaftStrength: 0,
      cabinSun: 0xfff2d8,
      cabinSky: 0xcfe8ff,
      cabinLand: 0x9ec08a,
      gradeLift: 0.01,
      gradeShadow: 0x1f5fae,
      gradeShadowStrength: 0.02,
      gradeHighlight: 0xfff8e8,
      gradeHighlightStrength: 0.02,
      gradeSaturation: 1.02,
    },
    sky: [
      [0, 0xbfe9f6, 0xd2f0f8],
      [3, 0x93d5f3, 0xa4dcf5],
      [7, 0x4fa9ea, 0x5bb1ec],
      [11, 0x2380dc, 0x2c88df],
      [15, 0x125fc6, 0x1766ca],
      [40, 0x0a3f9e, 0x0d46a6],
    ],
    haze: [0xa9d6ee, 0xbfe2f2],
    cloud: { shadeLow: 0xa6d3ee, shadeHigh: 0x5c97d6, edge: 0xc3e2f6, lit: 0xe0effa, top: 0xffffff, haze: 0xb4e2f4 },
    glow: [0xffffff, 0],
    shadows: { depth: 0.8, cover: 0.0, at: [381, -325] },
    bounce: 0x26301a,
    ridge: [1, 0.8, 0.6, 0.5],
    ridges: [
      { flat: 0x2f7a62, sunny: 0x2f7a62 },
      { flat: 0x3f86a0, sunny: 0x3f86a0 },
      { flat: 0x62a4d2, sunny: 0x62a4d2 },
      { flat: 0x93cbea, sunny: 0x93cbea },
    ],
    mist: 0.35,
    trees: {
      broad: [0x145252, 0x1f7352, 0x4fa336, 0x93d044, 0xdaf27c],
      conifer: [0x114650, 0x1a6250, 0x37893e, 0x74b844, 0xb9df6c],
      grass: [0x1f6e4c, 0x368648, 0x56a044, 0x7cba48, 0xb8dc6a],
      hill: [0x175c58, 0x23785a, 0x3f9648, 0x74bb4c, 0xb0d968],
      turf: 0x4c9444,
      bark: [0x4a3f4c, 0xc09470],
    },
    rice: { open: 0.05, young: 0.5 },
    cabin: { lamp: 1.65, sun: 1.7, behind: [0.36, 0.4, 0.84] },
    mirror: 1.35,
    water: [0x3c9ae6, 0x3c9ae6, 0x3c9ae6, 0.45],
    sparkle: 0.7,
    colors: {
      ALBEDO: {
        grass: [0x3c7f58, 0x5c9c5c, 0x8cbc68, 0xc0dc88],
        grassBlade: [0x26704a, 0x55a648, 0xb4dc68],
        riceBlade: [0x1f8040, 0x4fbe3c, 0xb6ee58],
        rice: [0x3f9a34, 0x62bc3c, 0x96dc4c],
        fieldTint: [0xb8e890, 0xdcf4a0, 0xf2fcc0],
        sand: [0xd2ba90, 0xe6d2a8, 0xf4e6c4, 0xfff6de],
      },
      LAND: { stubble: 0x9ed04c, fieldSoil: 0x6f8a3c, track: [0xb09a78, 0xcbb692, 0xdccaa8] },
      INTERIOR_LIGHT: { lit: 0xffffff, shadowTint: 0x86a4d0 },
      CARRIAGE: { pileSunlit: 0x6fa4ff },
      WATERSIDE: { seaWater: 0x0a6cc0, seaShallow: 0x2ec8c4, surf: 0xffffff },
    },
  },
};

export const ANIME: AnimeLook | null = LOOK ? LOOKS[LOOK] : null;

/** An sRGB colour as a linear GLSL vec3. */
export function glsl(color: number): string {
  const c = (shift: number): string => {
    const v = ((color >> shift) & 255) / 255;
    return (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).toFixed(5);
  };
  return `vec3(${c(16)}, ${c(8)}, ${c(0)})`;
}
const root = (color: number): string => `sqrt(${glsl(color)})`;

/** The painted sky, in place of the physical one: `vec3 paintedSky(vec3 d)`. */
export function paintedSkyGlsl(look: AnimeLook): string {
  const p = look.palette;
  const el = ((p.sunElevationDeg ?? 0) * Math.PI) / 180;
  const az = ((p.sunAzimuthDeg ?? 0) * Math.PI) / 180;
  const sun = [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)].map((v) => v.toFixed(5)).join(', ');
  const steps = look.sky
    .slice(1)
    .map(([to, away, near], i) => {
      const from = (look.sky[i] as readonly number[])[0]!;
      return `  { float k = clamp((e - ${from.toFixed(1)}) / ${(to - from).toFixed(1)}, 0.0, 1.0); away = mix(away, ${root(away)}, k); near = mix(near, ${root(near)}, k); }`;
    })
    .join('\n');
  return /* glsl */ `
vec3 paintedSky(vec3 d) {
  float len = length(d);
  float e = degrees(asin(clamp(d.y / len, -1.0, 1.0)));
  vec3 away = ${root(look.sky[0]![1])};
  vec3 near = ${root(look.sky[0]![2])};
${steps}
  float c = dot(d.xz, uSunFlat) * inversesqrt(max(dot(d.xz, d.xz), 1e-8));
  float s = 0.5 + 0.5 * c;
  vec3 col = mix(away, near, s * s * s);
  col *= col;
  float g = max(dot(d / len, vec3(${sun})), 0.0);
  col += ${glsl(look.glow[0])} * ${look.glow[1].toFixed(3)} * (0.55 * pow(g, 14.0) + 0.6 * pow(g, 90.0));
  return col;
}
`;
}

/** The shadows of clouds on the land: `float cloudShade(vec3 world)`, 1 in the sun. */
export function cloudShadeGlsl(look: AnimeLook): string {
  const { depth, cover, at } = look.shadows;
  return /* glsl */ `
float cloudShade(vec3 w) {
  // Laid where the eye wants them in a still: they ride with the view (a ride needs the line's own metres).
  w -= cameraPosition;
  vec2 p = vec2(w.x + ${at[0].toFixed(1)}, w.z + ${at[1].toFixed(1)});
  float n = sin(p.x * 0.031 + 1.7 * sin(p.y * 0.043)) + 0.8 * sin(p.y * 0.061 + 1.3 * sin(p.x * 0.047)) + 0.35 * sin(p.x * 0.13 + p.y * 0.17) + 0.2 * sin(p.x * 0.29 - p.y * 0.41);
  return 1.0 - ${depth.toFixed(3)} * smoothstep(${(0.55 - cover * 2).toFixed(3)}, ${(0.95 - cover * 2).toFixed(3)}, n);
}
`;
}
