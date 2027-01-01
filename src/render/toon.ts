import {
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  LinearFilter,
  RGBAFormat,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  type IUniform,
  type Texture,
} from 'three';
import { ATMOSPHERE_VIEW_ALTITUDE_KM, CAMERA_HEIGHT, RAMP_TEXTURE_WIDTH } from '../config';
import { ALBEDO, type Palette, type RampStop } from '../palette';
import type { Season } from '../sim/season';
import { airExtinction, airOf, type Air, type Rgb } from './atmosphere/skyRadiance';
import { applySeason, createSeasonUniforms, type SeasonUniforms } from './seasonLook';

// The shared look: the palette's light and colours as one set of uniforms every material reads
// (the 3-band ramp, coloured shadows, aerial perspective's air and haze, the sky's colours), and
// the GLSL that reads them. The palette drives the light: the sun's direction and colour, the
// shadow tint and the ambient are palette entries written into these uniforms, and the surface
// material (surface.ts) does its own lighting maths with them (ramp diffuse, GGX specular, rim),
// so no Three.js light objects are used.

/** Every palette-driven uniform, as one object whose entries all materials share, and the season's (seasonLook.ts). */
export interface LookUniforms extends SeasonUniforms {
  [name: string]: IUniform;
  /** World-space unit vector towards the sun. */
  uSunDir: IUniform<Vector3>;
  uSunColor: IUniform<Color>;
  uSunDisc: IUniform<Color>;
  uSunGlow: IUniform<Color>;
  uShadowTint: IUniform<Color>;
  /** The shade's own colour added in the shadow band, over the shadow tint (the shaders multiply it by the tint and the sky's light). */
  uShadowLift: IUniform<Vector3>;
  /** The sunlit ground's light on a face turned down to it, over the shadow tint too: part of the sky light (render/surface.ts). */
  uBounce: IUniform<Vector3>;
  uAmbient: IUniform<Color>;
  /**
   * Aerial perspective (render/atmosphere/aerial.ts): the air's extinction at the eye (per m,
   * linear RGB, from the palette's atmosphere), the haze's at the eye's height (per m) and its falloff
   * with height (per m), and the most the two may fade a surface (0–1).
   */
  uAerialExtinction: IUniform<Vector3>;
  uFogDensity: IUniform<number>;
  uFogFalloff: IUniform<number>;
  uFogMax: IUniform<number>;
  /** The low mist (render/atmosphere/aerial.ts, mistBank): how much of it there is at its thickest, and the place on the land at the origin (m, within LAND_MIST.wrapM); and its light, away from the sun and towards it. */
  uMist: IUniform<Vector2>;
  uMistSky: IUniform<Color[]>;
  /** The break in a shower's cloud (#304; render/atmosphere/rainAir.ts): how far it is open now, how much of a slit it is at the hour and how strong its light; that light; and what the lit land gains by it. */
  uGap: IUniform<Vector3>;
  /** And how this one is torn (render/atmosphere/rainAir.ts, gapCast). */
  uGapCast: IUniform<Vector4>;
  uGapLight: IUniform<Color>;
  uGapLand: IUniform<Color>;
  uRamp: IUniform<Texture>;
  uGroundHaze: IUniform<Color>;
  uSkyAway: IUniform<Color[]>;
  uSkySunward: IUniform<Color[]>;
  uSkyGlow: IUniform<number>;
  uCloudSun: IUniform<number>;
  /** How far the small torn clouds are there (config.ts, CLOUD_LANES). */
  uCloudTorn: IUniform<number>;
  /** How far the heaps are there, and the wisps; and of a season's high streaks how many, how much higher, how soft and how slanting (Palette.cloudHeaps to cloudSlant). */
  uCloudHeaps: IUniform<number>;
  uCloudWisps: IUniform<number>;
  uCloudStreaks: IUniform<Vector4>;
  uCloudShade: IUniform<Color>;
  uCloudDeep: IUniform<Color>;
  uCloudEdge: IUniform<Color>;
  uCloudLit: IUniform<Color>;
  uCloudTop: IUniform<Color>;
  uCloudHaze: IUniform<Color>;
  /** The land in the hour's colours (palette.ts), for the materials that name them: the tints over the baked grass and sand, and the grass's middle tone so tinted. */
  uGrassTint: IUniform<Color>;
  uGrassMid: IUniform<Color>;
  uSandTint: IUniform<Color>;
  /** The tint over the baked grass where it grows long: the verges'. */
  uVerge: IUniform<Color>;
  uFieldTint: IUniform<Color[]>;
  uGrassColors: IUniform<Color[]>;
  uRice: IUniform<Color[]>;
  uRiceColors: IUniform<Color[]>;
  uFieldSoil: IUniform<Color>;
  uStubble: IUniform<Color>;
  uTrack: IUniform<Color[]>;
  uRidge: IUniform<Color[]>;
  uRidgeSunward: IUniform<Color[]>;
  uRidgeLit: IUniform<Color[]>;
  /** The mountains' heads (#272): away from the sun, towards it and in its light. */
  uMountain: IUniform<Color[]>;
  /** The trees' (render/vegetation/treeCards.ts): five greens each for the broadleaved, the conifers and the ridges' woods, these last by themselves too, the same colours; the bark; and what the coolest and the warmest tree's greens are multiplied by. */
  uTreeGreens: IUniform<Color[]>;
  uWoodGreens: IUniform<Color[]>;
  uTreeBark: IUniform<Color[]>;
  uWoodLight: IUniform<Color[]>;
  uCaneLight: IUniform<Color[]>;
  uTreeTones: IUniform<Color[]>;
  /** The water's paint (render/water/waterShading.ts): away from the sun, across, towards it, and what it deepens to; its share of what is mirrored, and the least that mirrors. */
  uWaterPaint: IUniform<Color[]>;
  uWaterMirror: IUniform<Vector3>;
  /** That paint's share in the paddies. */
  uStillPaint: IUniform<number>;
  /** The sea's own (render/water/seaPaint.ts): the tint over that paint, its water between shallow and deep, and how much of the light's path lies on it in sparks. */
  uSeaTint: IUniform<Color>;
  uSeaMid: IUniform<Color>;
  uSeaGlitter: IUniform<number>;
  /** The ramp's two band edges in `N·L` (mid, lit), for the surface material's analytic ramp. */
  uRampEdges: IUniform<Vector2>;
  /** How far a band blends into the next to either side of its edge (`N·L`); 0 is crisp. */
  uRampSoft: IUniform<number>;
  /** The ramp's three levels (shadow, mid, lit). */
  uRampLevels: IUniform<Vector3>;
  /** The same for what has a light of its own (the carriage, a crossing's lamps), whatever the sky: a closed one takes the sun's off the others (Palette.cloudCover). */
  uOwnRampLevels: IUniform<Vector3>;
  uRimIntensity: IUniform<number>;
  /** How strongly a low sun lights the side of things turned to it (Palette.edgeLight). */
  uEdgeLight: IUniform<number>;
  uSpecularIntensity: IUniform<number>;
  /**
   * The view depth (m) where the sun's second shadow cascade takes over from the first
   * (render/light/Sun.ts sets it per preset).
   */
  uSunCascadeSplit: IUniform<number>;
  /** How far the lamps have come on (0–1), and how strong the light is that they cast (render/lampGlow.ts, render/surface.ts). */
  uLampsOn: IUniform<number>;
  uLampPool: IUniform<number>;
  /** Whether the light is the moon's, and how far its disc or the sun's is out (0–1). */
  uMoon: IUniform<number>;
  uDiscOut: IUniform<number>;
  /** How bright the stars are (0–1; render/Sky.ts). */
  uStars: IUniform<number>;
  /** How far the sky is closed over by rain cloud (0–1; render/Sky.ts). */
  uOvercast: IUniform<number>;
  /** The clouds' shadows (light/cloudShadows.ts): where they are along the line (m), and how deep. */
  uCloudAt: IUniform<Vector2>;
  /** The sun through a great tree's leaves (light/leafLight.ts), on the land and in the carriage: where it is, how deep its shade, how still it lies, and the wind's phase. */
  uLeafAt: IUniform<Vector4>;
  uLeafCabin: IUniform<Vector4>;
  /** The sun off the water in the carriage (light/seaLight.ts): how strong it is, and how far on in its round. */
  uSeaCabin: IUniform<Vector2>;
  /** The shadow of a pole beside the line in the carriage (light/postShade.ts): where the pole is, how deep its shadow, half its width, and the pole's z. */
  uPostCabin: IUniform<Vector4>;
  /** How much of a low sun the land close by keeps out of the carriage (light/landShade.ts). */
  uLandCabin: IUniform<number>;
  /** The sky in the houses' dark panes, over the daylight painted there (render/surface.ts). */
  uPaneSky: IUniform<Color>;
  /**
   * The view depth (m) where the sun's cast shadows have faded out: the preset's shadow reach
   * (render/light/Sun.ts sets it per preset; 0 without shadows).
   */
  uSunShadowFar: IUniform<number>;
  /**
   * The rain (render/rain/): how wet things are and how hard it rains (0–1 each), its time (s), and the box before the window where
   * none falls: from and to along x and z (world space) and its top; no length for none.
   */
  uWet: IUniform<number>;
  uRain: IUniform<number>;
  /** How far what falls has people take their washing in: as wet as the rain has made it, and the snow as well, which wets nothing. */
  uTakenIn: IUniform<number>;
  uRainTime: IUniform<number>;
  /** Where the window is along the line, within the pattern of puddles and rings (m). */
  uRainAt: IUniform<number>;
  uShelter: IUniform<Vector4>;
  uShelterTop: IUniform<number>;
  /** How far out from its place beside the line the platform near us stands (world/shelter.ts), for the snow swept from it (snow.ts). */
  uDeckAt: IUniform<number>;
}

/** The shared look: uniforms and the ramp texture, created once and reused by every material. */
export interface Look {
  readonly uniforms: LookUniforms;
  readonly ramp: DataTexture;
  /** The palette last applied. It may be written over in place: compare {@link changes}, never the object. */
  palette: Palette;
  /** How many times a palette has been applied. */
  changes: number;
  /** The season in force: ask it here. Only render/LiveSeason.ts changes it. */
  season: Season;
}

/** Light level (0 shadow … 1 lit) of the ramp band an `N·L` falls in, the bands blended by `soft` to either side; mirrors the shader. */
export function rampLevel(ramp: readonly RampStop[], nDotL: number, soft = 0): number {
  let level = ramp[0]?.level ?? 0;
  for (let i = 1; i < ramp.length; i++) {
    const { from, level: next } = ramp[i]!;
    const t = soft > 0 ? Math.min(Math.max((nDotL - from + soft) / (2 * soft), 0), 1) : nDotL >= from ? 1 : 0;
    level += (next - ramp[i - 1]!.level) * t * t * (3 - 2 * t);
  }
  return level;
}

/**
 * The ramp as RGBA texels over `N·L` 0–1: hard steps between flat bands at an hour one stays in, blended by
 * `soft` between two (Palette.rampSoft). A hard edge is softened on screen by the shader (a few taps over
 * one or two pixels), not in the texture.
 */
export function buildRampData(ramp: readonly RampStop[], width: number, soft = 0): Uint8Array {
  const data = new Uint8Array(width * 4);
  writeRampData(ramp, data, width, soft);
  return data;
}

function writeRampData(ramp: readonly RampStop[], data: Uint8Array, width: number, soft: number, sun = 1): void {
  for (let i = 0; i < width; i++) {
    const v = Math.round(rampLevel(ramp, (i + 0.5) / width, soft) * sun * 255);
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
}

/** World-space unit vector towards the sun for a palette, written into `target`. */
export function sunDirection(palette: Pick<Palette, 'sunAzimuthDeg' | 'sunElevationDeg'>, target: Vector3): Vector3 {
  const el = (palette.sunElevationDeg * Math.PI) / 180;
  const az = (palette.sunAzimuthDeg * Math.PI) / 180;
  return target.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}

/** How many greens a kind of tree has. */
export const TREE_GREENS = 5;

export function createLook(palette: Palette, season: Season = 'summer'): Look {
  const ramp = new DataTexture(
    buildRampData(palette.ramp, RAMP_TEXTURE_WIDTH, palette.rampSoft),
    RAMP_TEXTURE_WIDTH,
    1,
    RGBAFormat,
    UnsignedByteType,
  );
  ramp.wrapS = ClampToEdgeWrapping;
  ramp.wrapT = ClampToEdgeWrapping;
  ramp.magFilter = LinearFilter;
  ramp.minFilter = LinearFilter;
  ramp.generateMipmaps = false;
  ramp.needsUpdate = true;

  const color = (): IUniform<Color> => ({ value: new Color() });
  const colors = (list: readonly number[]): IUniform<Color[]> => ({ value: list.map(() => new Color()) });
  const treeGreens = Array.from({ length: 3 * TREE_GREENS }, () => new Color());
  const uniforms: LookUniforms = {
    uSunDir: { value: new Vector3() },
    uSunColor: color(),
    uSunDisc: color(),
    uSunGlow: color(),
    uShadowTint: color(),
    uShadowLift: { value: new Vector3() },
    uBounce: { value: new Vector3() },
    uAmbient: color(),
    uAerialExtinction: { value: new Vector3() },
    uFogDensity: { value: 0 },
    uFogFalloff: { value: 0 },
    uFogMax: { value: 0 },
    uMist: { value: new Vector2() },
    uMistSky: { value: [new Color(), new Color()] },
    uGap: { value: new Vector3() },
    uGapCast: { value: new Vector4() },
    uGapLight: color(),
    uGapLand: color(),
    uRamp: { value: ramp },
    uGroundHaze: color(),
    uSkyAway: colors(palette.skyAway),
    uSkySunward: colors(palette.skySunward),
    uSkyGlow: { value: 0 },
    uCloudSun: { value: 0 },
    uCloudTorn: { value: 0 },
    uCloudHeaps: { value: 1 },
    uCloudWisps: { value: 1 },
    uCloudStreaks: { value: new Vector4() },
    uCloudShade: color(),
    uCloudDeep: color(),
    uCloudEdge: color(),
    uCloudLit: color(),
    uCloudTop: color(),
    uCloudHaze: color(),
    uGrassTint: color(),
    uGrassMid: color(),
    uSandTint: color(),
    uVerge: color(),
    uFieldTint: colors(palette.fieldTint),
    uGrassColors: colors(palette.grassBlade),
    uRice: colors(palette.rice),
    uRiceColors: colors(palette.riceBlade),
    uFieldSoil: color(),
    uStubble: color(),
    uTrack: colors(palette.track),
    uRidge: colors(palette.ridge),
    uRidgeSunward: colors(palette.ridgeSunward),
    uRidgeLit: colors(palette.ridgeLit),
    uMountain: colors([palette.mountain, palette.mountainSunward, palette.mountainLit]),
    uTreeGreens: { value: treeGreens },
    uWoodGreens: { value: treeGreens.slice(2 * TREE_GREENS) },
    uTreeBark: colors(palette.treeBark),
    uWoodLight: colors(palette.woodLight),
    uCaneLight: colors(palette.caneLight),
    uTreeTones: { value: [new Color(), new Color()] },
    uWaterPaint: { value: [new Color(), new Color(), new Color(), new Color()] },
    uWaterMirror: { value: new Vector3() },
    uStillPaint: { value: 0 },
    uSeaTint: color(),
    uSeaMid: color(),
    uSeaGlitter: { value: 0 },
    uRampEdges: { value: new Vector2() },
    uRampSoft: { value: 0 },
    uRampLevels: { value: new Vector3() },
    uOwnRampLevels: { value: new Vector3() },
    uRimIntensity: { value: 0 },
    uEdgeLight: { value: 0 },
    uSpecularIntensity: { value: 0 },
    uSunCascadeSplit: { value: 1e30 },
    uLampsOn: { value: 0 },
    uLampPool: { value: 0 },
    uMoon: { value: 0 },
    uDiscOut: { value: 1 },
    uStars: { value: 0 },
    uOvercast: { value: 0 },
    uCloudAt: { value: new Vector2() },
    uLeafAt: { value: new Vector4() },
    uLeafCabin: { value: new Vector4() },
    uSeaCabin: { value: new Vector2() },
    uPostCabin: { value: new Vector4(0, 0, 1, -1) },
    uLandCabin: { value: 0 },
    uPaneSky: { value: new Color() },
    uSunShadowFar: { value: 0 },
    uWet: { value: 0 },
    uRain: { value: 0 },
    uTakenIn: { value: 0 },
    uRainTime: { value: 0 },
    uRainAt: { value: 0 },
    uShelter: { value: new Vector4() },
    uShelterTop: { value: 0 },
    uDeckAt: { value: 0 },
    ...createSeasonUniforms(),
  };
  const look: Look = { uniforms, ramp, palette, changes: 0, season };
  applyPalette(look, palette);
  applySeason(look, season);
  return look;
}

/** The palette's air, rewritten in place by every palette change (made by the first). */
let air: Air | null = null;
const aerialExtinction: Rgb = [0, 0, 0];

/**
 * Aerial perspective's uniforms from a palette, in place: the air's extinction at the eye's
 * altitude, and the haze's
 * density, falloff and maximum, per metre as the world is measured.
 */
function writeAerial(u: LookUniforms, palette: Palette): void {
  air = airOf(palette, air ?? undefined);
  airExtinction(air, ATMOSPHERE_VIEW_ALTITUDE_KM, aerialExtinction);
  u.uAerialExtinction.value.set(aerialExtinction[0] / 1000, aerialExtinction[1] / 1000, aerialExtinction[2] / 1000);
  u.uFogDensity.value = (palette.fogDensity / 1000) * Math.exp(-palette.fogFalloff * CAMERA_HEIGHT);
  u.uFogFalloff.value = palette.fogFalloff;
  u.uFogMax.value = palette.fogMax;
  u.uMist.value.x = palette.mist;
  u.uMistSky.value[0]!.set(palette.mistAway);
  u.uMistSky.value[1]!.set(palette.mistSunward);
  u.uGap.value.y = palette.gapSlit;
  u.uGap.value.z = palette.gapLevel;
  u.uGapLight.value.set(palette.gapLight);
  u.uGapLand.value.set(palette.gapLand);
}

const setColors = (target: IUniform<Color[]>, list: readonly number[]): void => {
  for (let i = 0; i < list.length; i++) target.value[i]!.set(list[i]!);
};

const scratch = new Color();
/** A colour as a multiple of the shadow tint, which the shaders multiply it by. */
function overTint(color: number, tint: Color, target: Vector3): Vector3 {
  scratch.set(color);
  return target.set(scratch.r / Math.max(tint.r, 1e-3), scratch.g / Math.max(tint.g, 1e-3), scratch.b / Math.max(tint.b, 1e-3));
}

/** Write a palette into the shared uniforms and ramp, in place (no allocation). */
export function applyPalette(look: Look, palette: Palette): void {
  const u = look.uniforms;
  sunDirection(palette, u.uSunDir.value);
  u.uSunColor.value.set(palette.sun);
  u.uSunDisc.value.set(palette.sunDisc);
  u.uSunGlow.value.set(palette.sunGlow);
  u.uShadowTint.value.set(palette.shadowTint);
  u.uAmbient.value.set(palette.ambient);
  writeAerial(u, palette);
  u.uGroundHaze.value.set(palette.groundHaze);
  setColors(u.uSkyAway, palette.skyAway);
  setColors(u.uSkySunward, palette.skySunward);
  u.uSkyGlow.value = palette.skyGlow;
  u.uCloudSun.value = palette.cloudSun;
  u.uCloudTorn.value = palette.cloudTorn;
  u.uCloudHeaps.value = palette.cloudHeaps;
  u.uCloudWisps.value = palette.cloudWisps;
  u.uCloudStreaks.value.set(palette.cloudStreaks, palette.cloudLift, palette.cloudSoft, palette.cloudSlant);
  u.uCloudShade.value.set(palette.cloudShade);
  u.uCloudDeep.value.set(palette.cloudDeep);
  u.uCloudEdge.value.set(palette.cloudEdge);
  u.uCloudLit.value.set(palette.cloudLit);
  u.uCloudTop.value.set(palette.cloudTop);
  u.uCloudHaze.value.set(palette.cloudHaze);
  overTint(palette.shadeColour, u.uShadowTint.value, u.uShadowLift.value).multiplyScalar(palette.shadowLift);
  overTint(palette.bounce, u.uShadowTint.value, u.uBounce.value);
  u.uGrassTint.value.set(palette.grassTint);
  u.uGrassMid.value.set(ALBEDO.grass[1]).multiply(u.uGrassTint.value);
  u.uSandTint.value.set(palette.sandTint);
  setColors(u.uFieldTint, palette.fieldTint);
  u.uVerge.value.copy(u.uFieldTint.value[0]!).multiply(u.uGrassTint.value);
  setColors(u.uGrassColors, palette.grassBlade);
  setColors(u.uRice, palette.rice);
  setColors(u.uRiceColors, palette.riceBlade);
  u.uFieldSoil.value.set(palette.fieldSoil);
  u.uStubble.value.set(palette.stubble);
  setColors(u.uTrack, palette.track);
  setColors(u.uRidge, palette.ridge);
  setColors(u.uRidgeLit, palette.ridgeLit);
  setColors(u.uRidgeSunward, palette.ridgeSunward);
  u.uMountain.value[0]!.set(palette.mountain);
  u.uMountain.value[1]!.set(palette.mountainSunward);
  u.uMountain.value[2]!.set(palette.mountainLit);
  const greens = u.uTreeGreens.value;
  for (let i = 0; i < TREE_GREENS; i++) {
    greens[i]!.set(palette.treeBroad[i]!);
    greens[TREE_GREENS + i]!.set(palette.treeConifer[i]!);
    greens[2 * TREE_GREENS + i]!.set(palette.treeWood[i]!);
  }
  setColors(u.uTreeBark, palette.treeBark);
  setColors(u.uWoodLight, palette.woodLight);
  setColors(u.uCaneLight, palette.caneLight);
  u.uTreeTones.value[0]!.fromArray(palette.treeCool);
  u.uTreeTones.value[1]!.fromArray(palette.treeWarm);
  const water = u.uWaterPaint.value;
  water[0]!.set(palette.waterAway);
  water[1]!.set(palette.waterAcross);
  water[2]!.set(palette.waterSunward);
  water[3]!.set(palette.waterDeep);
  u.uWaterMirror.value.set(palette.waterPaint, palette.waterMirror, palette.waterCloud);
  u.uStillPaint.value = palette.paddyPaint;
  u.uSeaTint.value.set(palette.seaTint);
  u.uSeaMid.value.set(palette.seaMid);
  u.uSeaGlitter.value = palette.seaGlitter;
  const [shadow, mid, lit] = palette.ramp;
  u.uRampEdges.value.set(mid.from, lit.from);
  u.uRampSoft.value = palette.rampSoft;
  u.uOwnRampLevels.value.set(shadow.level, mid.level, lit.level);
  u.uRampLevels.value.copy(u.uOwnRampLevels.value).multiplyScalar(1 - palette.cloudCover);
  u.uRimIntensity.value = palette.rimIntensity;
  u.uEdgeLight.value = palette.edgeLight;
  u.uSpecularIntensity.value = palette.specularIntensity;
  u.uLampsOn.value = palette.lampsOn;
  u.uLampPool.value = palette.lampPool;
  u.uMoon.value = palette.moon;
  u.uDiscOut.value = palette.discOut;
  u.uStars.value = palette.stars;
  u.uOvercast.value = palette.cloudCover;
  u.uCloudAt.value.y = palette.cloudShadow;
  u.uPaneSky.value.set(palette.paneSky);
  const image = look.ramp.image as { data: Uint8Array; width: number };
  writeRampData(palette.ramp, image.data, image.width, palette.rampSoft, 1 - palette.cloudCover);
  look.ramp.needsUpdate = true;
  look.palette = palette;
  look.changes++;
}

// GLSL shared by the look's materials. Colours are linear; `colorspace_fragment` converts.

/** Declarations of the shared look uniforms. */
export const LOOK_UNIFORMS_GLSL = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSunDisc;
uniform vec3 uSunGlow;
uniform vec3 uShadowTint;
uniform vec3 uShadowLift;
uniform vec3 uAmbient;
uniform vec3 uAerialExtinction;
uniform float uFogDensity;
uniform float uFogFalloff;
uniform float uFogMax;
uniform sampler2D uRamp;
uniform vec3 uGroundHaze;
uniform float uSkyGlow;
uniform float uCloudSun;
uniform float uCloudTorn;
uniform float uCloudHeaps;
uniform float uCloudWisps;
uniform vec4 uCloudStreaks;
uniform vec3 uCloudShade;
uniform vec3 uCloudDeep;
uniform vec3 uCloudEdge;
uniform vec3 uCloudLit;
uniform vec3 uCloudTop;
uniform vec3 uCloudHaze;
uniform vec2 uRampEdges;
uniform float uRampSoft;
uniform vec3 uRampLevels;
uniform float uRimIntensity;
uniform float uEdgeLight;
uniform float uSpecularIntensity;
uniform float uOvercast;
`;

/**
 * The shared ramp, read with three taps spread over about two pixels of screen space,
 * so band edges are soft but narrow at any scale.
 */
export const RAMP_GLSL = /* glsl */ `
float rampLevel(float x) {
  float w = max(fwidth(x), 0.0005);
  return (
    texture2D(uRamp, vec2(x - w, 0.5)).r +
    texture2D(uRamp, vec2(x, 0.5)).r +
    texture2D(uRamp, vec2(x + w, 0.5)).r
  ) / 3.0;
}
`;

/**
 * {@link RAMP_GLSL} for the land and the water: on Low (without SURFACE_ENV_MAP, water/waterShading.ts) worked out
 * from the ramp's edges and levels, as the surfaces' is (surface.ts), without its three reads. Each edge lies where
 * the texture has it, half way between two texels, and is as wide as the filter and the reads make it there.
 */
export const LAND_RAMP_GLSL = /* glsl */ `
#ifdef SURFACE_ENV_MAP
${RAMP_GLSL}
#else
float rampLevel(float x) {
  float w = max(1.5 * fwidth(x) + 0.0025, uRampSoft);
  vec2 edges = ceil(uRampEdges * ${RAMP_TEXTURE_WIDTH}.0 - 0.5) / ${RAMP_TEXTURE_WIDTH}.0;
  vec2 over = smoothstep(edges - w, edges + w, vec2(x));
  return uRampLevels.x + dot(uRampLevels.yz - uRampLevels.xy, over);
}
#endif
`;

/**
 * A normal from object to world space by `m`'s upper 3×3: divided by each axis's squared
 * scale first, which inverts a non-uniform scale (as three's defaultnormal_vertex does), so
 * squashed or stretched shapes keep perpendicular normals. Normalise the result.
 */
export const NORMAL_GLSL = /* glsl */ `
vec3 transformNormal(mat3 m, vec3 n) {
  return m * (n / vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2])));
}
`;

/** The colours of a light, as uniforms that materials lit by it share. */
export interface LightColorUniforms {
  [name: string]: IUniform;
  uSunColor: IUniform<Color>;
  uShadowTint: IUniform<Color>;
  uAmbient: IUniform<Color>;
}

/** Light colour uniforms from sRGB `0xRRGGBB` numbers (from the palette). */
export function createLightColors(lit: number, shadowTint: number, ambient: number): LightColorUniforms {
  return {
    uSunColor: { value: new Color(lit) },
    uShadowTint: { value: new Color(shadowTint) },
    uAmbient: { value: new Color(ambient) },
  };
}
