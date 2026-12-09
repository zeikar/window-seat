// Time-of-day palettes: the one place colours live (a unit test guards this).
//
// Colours are sRGB `0xRRGGBB` numbers. Every field of a palette entry is a plain number so two
// entries can be blended field by field when the day cycle arrives; Phase 1 ships only golden
// hour. The look is a slice-of-life anime background at golden hour: a warm, saturated horizon
// rising into a clear blue-violet top, cumulus with warm lit tops and lavender undersides, and
// shadows hue-shifted towards blue-violet, never grey or black.

/** One band of the shared toon ramp: it starts at an `N·L` of `from` and lights to `level`. */
export interface RampStop {
  /** `N·L` (0–1) at which this band begins. */
  readonly from: number;
  /** Light level of the band: 0 is the shadow tint, 1 the full sun colour. */
  readonly level: number;
}

export interface Palette {
  // Sky gradient, from the horizon up.
  /** Horizon on the sun's side: the brightest, warmest part of the sky. */
  readonly horizon: number;
  /** Horizon away from the sun. */
  readonly horizonAway: number;
  /** A low band just above the horizon. */
  readonly skyLow: number;
  /** Partway up. */
  readonly skyUpper: number;
  /** Straight up. */
  readonly skyTop: number;
  /** Below the horizon: distant land under haze, until terrain covers it. */
  readonly groundHaze: number;

  // Sun.
  /** Sun direction: degrees above the horizon. */
  readonly sunElevationDeg: number;
  /** Sun direction: degrees clockwise (towards +x) from the camera's starting view (-z). */
  readonly sunAzimuthDeg: number;
  /** Colour of direct sunlight on lit faces. */
  readonly sun: number;
  /** The sun's disc in the sky. */
  readonly sunDisc: number;
  /** The glow around the sun. */
  readonly sunGlow: number;

  // Toon light.
  /** Light in the shadow band: a blue-violet tint, bright enough that shadows stay coloured. */
  readonly shadowTint: number;
  /** Fill light added to every band. */
  readonly ambient: number;
  /** Aerial perspective: what distant surfaces fade towards. */
  readonly fog: number;
  /** The three ramp bands, shadow → mid → lit, in increasing `from`. */
  readonly ramp: readonly [RampStop, RampStop, RampStop];

  // Clouds (they shade through the same ramp).
  readonly cloudLit: number;
  readonly cloudMid: number;
  readonly cloudShadow: number;
  /** The bright backlit edge of clouds near the sun. */
  readonly cloudRim: number;
}

export const GOLDEN_HOUR: Palette = {
  horizon: 0xffc98a,
  horizonAway: 0xf7b1a0,
  skyLow: 0xf2a8b4,
  skyUpper: 0x8d93df,
  skyTop: 0x3d5bc4,
  groundHaze: 0x7b72a8,

  sunElevationDeg: 9,
  sunAzimuthDeg: 22,
  sun: 0xffd9a6,
  sunDisc: 0xfff7e6,
  sunGlow: 0xffbf78,

  shadowTint: 0x9a98e0,
  ambient: 0x2b2640,
  fog: 0xf4c2a8,
  ramp: [
    { from: 0, level: 0 },
    { from: 0.15, level: 0.55 },
    { from: 0.5, level: 1 },
  ],

  cloudLit: 0xfff2e0,
  cloudMid: 0xf6bdb0,
  cloudShadow: 0x9c98d6,
  cloudRim: 0xffd98c,
};

/** The palette in use. Phase 1 has only golden hour. */
export const ACTIVE_PALETTE: Palette = GOLDEN_HOUR;

/** Cleared behind the sky dome: matches the horizon, so a first frame never flashes. */
export const CLEAR_COLOR = GOLDEN_HOUR.horizon;

/** The neutral base colour: multiplying by it leaves a baked texture's colours as painted. */
export const NEUTRAL_ALBEDO = 0xffffff;

/**
 * Surface colours, independent of the time of day (the light comes from the palette). Each
 * list runs dark → light; the baked textures paint with them.
 */
export const ALBEDO = {
  grass: [0x3f7a3a, 0x5c9a3f, 0x86b84a, 0xb5d36a],
  paddyWater: [0x5d7f8f, 0x7fa3ad, 0xa9c6c4, 0xd3e3d6],
  woodGrain: [0x6b4128, 0x8a5734, 0xa8703f, 0xc38d55],
  /** Seat moquette: a deep blue-green pile, as on an old local train's seats. */
  moquette: [0x24485c, 0x2b5469, 0x325e75, 0x4a7891],
} as const satisfies Record<string, readonly number[]>;

/**
 * The carriage interior, a rural local train: flat colours for its surfaces (the wood and the
 * seat fabric multiply these into their baked textures). The palette's sun colour, shadow tint
 * and ramp light them, from the interior's own light direction (config.ts).
 */
export const CARRIAGE = {
  /** Cream painted metal: wall panels, pillars and the band above the window. */
  wall: 0xf4e2c2,
  /** A honey varnish over the wood grain of the window frame and sill. */
  wood: 0xffe2c0,
  /** Over the seat moquette. */
  seat: NEUTRAL_ALBEDO,
} as const satisfies Record<string, number>;
