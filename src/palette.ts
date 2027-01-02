// Time-of-day palettes: the one place colours live (a unit test guards this).
//
// Colours are sRGB `0xRRGGBB` numbers. Every field of a palette entry is a plain number, or a list
// of them, so two entries mix field by field (render/hours.ts); only golden hour ships yet. The look is a slice-of-life anime background at golden hour: a warm, saturated horizon
// rising into a clear blue-violet top, cumulus with warm lit tops and lavender undersides, and
// shadows a cool, nearly neutral blue: white in the shade is a cool white, never violet, grey or
// black.

import type { Season } from './sim/season';

/** One band of the shared toon ramp: it starts at an `N·L` of `from` and lights to `level`. */
export interface RampStop {
  /** `N·L` (0–1) at which this band begins. */
  readonly from: number;
  /** Light level of the band: 0 is the shadow tint, 1 the full sun colour. */
  readonly level: number;
}

/** The painted sky's colours from the horizon up, one at each of SKY_STOPS_DEG (config.ts). */
export type SkyColours = readonly [number, number, number, number, number, number];

/** One colour for each of the far ridges, nearest first (config.ts, RIDGE_LAYERS). */
export type RidgeColours = readonly [number, number, number, number];

/**
 * An hour of the day: one whole entry. Nothing else in the code knows the time, so a second hour
 * needs nothing but a second entry (palette.test.ts holds it to that).
 */
export interface Palette {
  // The painted sky (#134): a few colours by height, away from the sun and towards it.
  /** Opposite the sun. */
  readonly skyAway: SkyColours;
  /** On the sun's side, where the warm band reaches higher. */
  readonly skySunward: SkyColours;
  /** Below the horizon: distant land under haze, until terrain covers it. */
  readonly groundHaze: number;

  // Sun.
  /** Sun direction: degrees above the horizon. */
  readonly sunElevationDeg: number;
  /** Sun direction: degrees clockwise (towards +x, frame right: the rear of travel) from the camera's starting view (-z). */
  readonly sunAzimuthDeg: number;
  /** Colour of direct sunlight on lit faces. */
  readonly sun: number;
  /** The sun's disc in the sky. */
  readonly sunDisc: number;
  /** The glow around the sun. */
  readonly sunGlow: number;
  /** How strong that glow is in the sky, added to its colours. */
  readonly skyGlow: number;

  // Toon light.
  /**
   * Light in the shadow band: a cool tint, nearly neutral, so that each thing keeps its own colour
   * in the shade and white stays white, and dark enough to set the land against the sky. On sky-lit surfaces it is multiplied by the sky light (render/light/ibl.ts): the sky's SH
   * irradiance in the surface's direction, over the whole sky's mean luminance, so a face's
   * shadow is brighter and bluer where it looks at more sky and warmer where it looks to the
   * sun. A face turned away from the sun keeps about this brightness.
   */
  readonly shadowTint: number;
  /** Fill light added to every band: the sky light's art multiplier on sky-lit surfaces. */
  readonly ambient: number;
  /**
   * How much of the sky's own colour (0–1) the sky light lends the shadow band and the ambient:
   * 0 takes only how its brightness varies with direction, 1 its full colour too. Low, because the
   * shadow tint is already cool, and the two multiply: at 0.35 white in the shade came out violet.
   */
  readonly skyLightChroma: number;
  /** The three ramp bands, shadow → mid → lit, in increasing `from`. */
  readonly ramp: readonly [RampStop, RampStop, RampStop];
  /**
   * How far (`N·L`) a band blends into the next to either side of its edge: 0, crisp, at an hour one stays
   * in. Between two hours the day softens it (config.ts, DAY_RAMP_SOFT).
   */
  readonly rampSoft: number;
  /** The sun-side rim's strength (×sun colour) on silhouettes turned to the sun (render/surface.ts). */
  readonly rimIntensity: number;
  /**
   * How strongly a low sun lights the side of things turned to it (0–1): a drawn line of gold along their edges, a clear band down what is
   * round, and the light through thin leaves and blades (render/post/edges.ts, render/surface.ts, render/vegetation/).
   */
  readonly edgeLight: number;
  /** Scales the sun's specular highlight (GGX) on every surface: 1 is physical. */
  readonly specularIntensity: number;

  // Clouds (#134): one set of painted masses (render/cloudPaint.ts), lit and coloured here.
  /**
   * Where their light stands (0–1): 0 low at the side, 1 high. Between the two, the light's edge
   * lies between theirs, so a cloud keeps its shape while the hours pass over it.
   */
  readonly cloudSun: number;
  /** Their shade: at its palest, turned to the sky, and at its deepest, in the creases. Clean colour, never grey. */
  readonly cloudShade: number;
  readonly cloudDeep: number;
  /** Their light: its edge along the shade, its body, and its brightest. */
  readonly cloudEdge: number;
  readonly cloudLit: number;
  readonly cloudTop: number;
  /** What the air low over the horizon washes them with, together with the sky behind. */
  readonly cloudHaze: number;

  // Light (#46): scales the linear image before tone mapping.
  /** Exposure: 1 leaves the image as lit. */
  readonly exposure: number;

  // The air (#52; render/atmosphere/): scales of Earth's (config.ts, ATMOSPHERE_*), so 1 is Earth's
  // clear air. It reddens far surfaces and dims the sun's disc; the sky itself is painted, above.
  /** Rayleigh (air) scattering: more takes more blue out of what is far, and out of a low sun. */
  readonly rayleighScale: number;
  /** Mie (aerosol) scattering and absorption: more takes all colours alike. */
  readonly mieScale: number;
  /** Ozone absorption: more takes orange out of the low sun's disc. */
  readonly ozoneScale: number;
  /** How strong the sun's disc is before the air dims it (linear, before exposure): what bloom and the shafts spread. */
  readonly sunIntensity: number;

  // Aerial perspective and height fog (#53; render/atmosphere/aerial.ts): between the eye and a
  // surface the air (the model above) and a low ground haze attenuate the surface's light and
  // scatter in the sky's, near the horizon in the direction looked.
  /**
   * The haze's extinction at the ground (per km), over the air's own: the most of the fading
   * with distance (at 1 per km a surface 1 km off keeps e⁻¹ of its light). It is an evening's
   * ground haze, dense enough that the middle band's rows step back (config.ts, AERIAL_START_M);
   * much denser and a hillside 60 m off turns brown.
   */
  readonly fogDensity: number;
  /** The light it scatters in, away from the sun and towards it; the thickest of it, at the plain's end, takes the horizon's own colours. */
  readonly hazeAway: number;
  readonly hazeSunward: number;
  /** How fast the haze thins with height (per m): its density falls by e every 1/falloff metres up. */
  readonly fogFalloff: number;
  /**
   * The most (0–1) the atmosphere may fade a surface into the sky's light. The light it scatters
   * in is that of the whole path to the sky, too bright for a shorter one: held under this, a far
   * silhouette never melts into the sky behind it.
   */
  readonly fogMax: number;
  /**
   * The low mist of an evening (render/atmosphere/aerial.ts, mistBank), in still banks between one ridge and the next and over
   * the far fields: how much of it there is where it is thickest (0–1), and its light away from the sun and towards it.
   */
  readonly mist: number;
  readonly mistAway: number;
  readonly mistSunward: number;
  /**
   * The break in a shower's cloud (#304; render/atmosphere/rainAir.ts): the light behind it, in the gap, its shafts and on the water; what the land
   * lit under it gains by it, against its own colour; how strong all that is (0–1), how much of a slit low over the hills the gap is (0–1), and how far
   * the seats take its light in their own gilt, as they do a low sun's (0–1).
   */
  readonly gapLight: number;
  readonly gapLand: number;
  readonly gapLevel: number;
  readonly gapSlit: number;
  readonly gapGild: number;

  // Ambient occlusion (#57; render/post/gtao.ts), on the presets that have it.
  /**
   * What full occlusion multiplies the image by: a cool blue like the shadow tint, so creases
   * and corners darken towards the colour shadows already are, never towards black.
   */
  readonly aoTint: number;
  /** How far full occlusion goes towards {@link aoTint}: 0 leaves the image alone, 1 reaches it. */
  readonly aoStrength: number;

  // Bloom and sun shafts (#58; render/post/bloom.ts, shafts.ts), on the presets that have them.
  // Neither has a colour of its own: each spreads the light the scene already drew.
  /**
   * How much of what is brighter than the bloom threshold (config.ts, BLOOM) spreads round it,
   * added to the linear image before exposure. Night emissives are Phase 3's tuning.
   */
  readonly bloomStrength: number;
  /** How bright the sun shafts are: the radially blurred sky by the sun, added to the linear image. */
  readonly shaftStrength: number;

  // The land (#135). A thing's own colours are the tables below this entry, the same at every hour;
  // what a painter chooses anew for the hour is here: what is sown and grows, bare earth, the
  // ridges, and a tint over the baked textures, whose masses serve every hour.
  /**
   * What the shade adds to a surface whatever its own colour, and how much of it: next to nothing
   * on white, which stays white, and most of what one sees on a dark road or a grey wall, which so
   * shade to a clean colour and never to grey. More of it veils the darks.
   */
  readonly shadeColour: number;
  /** The sunlit ground's light on what is turned down to it, in the shade band: none on a wall. It is what keeps an eave or a platform's roof from going grey. */
  readonly bounce: number;
  readonly shadowLift: number;
  /** Over the baked grass, and over the baked sand. */
  readonly grassTint: number;
  readonly sandTint: number;
  /** Over the grass too: dry fields between the first two, levees the last. */
  readonly fieldTint: readonly [number, number, number];
  /** Grass blades (#64), root → tip. */
  readonly grassBlade: readonly [number, number, number];
  /** Young rice standing in the paddy water as the ground paints it, dark → light, and its blades, root → tip. */
  readonly rice: readonly [number, number, number];
  readonly riceBlade: readonly [number, number, number];
  /**
   * The trees (#136; render/vegetation/treeCards.ts), painted from one set of pictures at every hour:
   * five greens each for the broadleaved, the conifers and the woods on the ridges, from the deepest
   * shade to the brightest light; bark in the shade and in the sun; and what a tree's greens are
   * multiplied by (linear), from the coolest tree to the warmest.
   */
  readonly treeBroad: readonly number[];
  readonly treeConifer: readonly number[];
  readonly treeWood: readonly number[];
  readonly treeBark: readonly [shade: number, sun: number];
  /** The light far in under a plantation's crowns, between its trunks: at its floor, where the far edge is open, and up under the boughs. Under that on the leaves at its edge (treeBroad), or it would look nearer than they do (#352). */
  readonly woodLight: readonly [low: number, high: number];
  /** The same within a bamboo grove, where it comes down through the leaves as well, and how green its culms stand against it. */
  readonly caneLight: readonly [low: number, high: number, culm: number];
  readonly treeCool: readonly [number, number, number];
  readonly treeWarm: readonly [number, number, number];
  /** A dry field's turned soil, and the straw left standing on its ridges. */
  readonly fieldSoil: number;
  readonly stubble: number;
  /** A farm track's packed earth: its wheel ruts, its dusty body, and the dust a shade lighter along its crown (#96's review: no paler, or it reads as planks). */
  readonly track: readonly [number, number, number];
  /**
   * The far ridges as painted, nearest (the tree line) first, before the haze pales them: away
   * from the sun and towards it; and their slopes turned to the sun, ever nearer the silhouette's
   * own colour further off.
   */
  readonly ridge: RidgeColours;
  readonly ridgeSunward: RidgeColours;
  readonly ridgeLit: RidgeColours;
  /**
   * The mountains' heads (#272) as painted, likewise: away from the sun, towards it and in its light. They stand up into the
   * sky over the horizon's band, clear of most haze (config.ts, RIDGE_CLEAR), so each hour has them darker than its own sky there.
   */
  readonly mountain: number;
  readonly mountainSunward: number;
  readonly mountainLit: number;

  // Water (#135). What it mirrors is painted too: the true reflection of a sky blue on one side and
  // gold on the other is a lavender on most of the water between.
  /** Its colour where one looks along it: away from the sun, across, and towards it. */
  readonly waterAway: number;
  readonly waterAcross: number;
  readonly waterSunward: number;
  /** What each of them deepens to where one looks down at it, close by. */
  readonly waterDeep: number;
  /** How much of the mirrored sky is that paint (0–1; the rest, on the presets that have it, the true reflection), and the least share of the water that mirrors at all. */
  readonly waterPaint: number;
  readonly waterMirror: number;
  /** How much of the towers' own painting lies in it, over all that, or of the thin clouds' where a season has no towers (0–1; render/water/cloudMirror.ts). */
  readonly waterCloud: number;
  /** The paint's share of what the paddies mirror (0–1), over the sky itself (render/water/waterShading.ts, stillMirror). */
  readonly paddyPaint: number;
  /** What the open sea takes of that paint, far off and deep (a tint over it), its water between the shallows and the deep, and how much of the light's path lies on it in sparks (1 for the summer noon's; render/water/seaPaint.ts). */
  readonly seaTint: number;
  readonly seaMid: number;
  readonly seaGlitter: number;

  // Inside the carriage (#66; render/light/cabin.ts).
  /** The ceiling lights: on what is turned to them, in the shadow band, and in every band; and how strong they are beside the window. */
  readonly cabinLit: number;
  readonly cabinShade: number;
  readonly cabinAmbient: number;
  readonly cabinLamp: number;
  /** The sunlight that falls through the window, and how strong it is. */
  readonly cabinSun: number;
  readonly cabinSunLevel: number;
  /** How far a low sun fills the car (0–1; materials.ts, CABIN): thrown back on the seats' backs, warm on the side it comes from, a band of gold down the steel. */
  readonly cabinGlow: number;
  /** How far the ceiling's lamps are what one sees by (0–1; materials.ts, CABIN.night): warm pools on the seats and the wall, bands of gold on the steel. */
  readonly cabinNight: number;
  /** What the seat's pile scatters of that sun, and what the light yarn of its figure glints with. */
  readonly cabinPile: number;
  readonly cabinGilt: number;
  /** What stainless mirrors in the windows: the sky, and the land under it. */
  readonly cabinSky: number;
  readonly cabinLand: number;
  /** What it mirrors of the car: the ceiling and its lights, the walls, the floor. */
  readonly cabinCeiling: number;
  readonly cabinWall: number;
  readonly cabinFloor: number;

  // Colour grade (#59; render/post/grade.ts), on every preset, after tone mapping and in sRGB, on
  // channels of 0–1. A split tone is a hue and a saturation: its colour's brightness is not used.
  /** Lift: what black becomes. */
  readonly gradeLift: number;
  /** Gamma: how far the mid-tones are raised (or, below 0, lowered), black and white held. */
  readonly gradeGamma: number;
  /** Gain: what white becomes. */
  readonly gradeGain: number;
  /** Saturation about each colour's own luma: 1 leaves it. */
  readonly gradeSaturation: number;
  /** The dark tones' split tone, and its strength: added in full at black, fading towards white. */
  readonly gradeShadow: number;
  readonly gradeShadowStrength: number;
  /** The light tones' split tone, and its strength: added in full at white, fading towards black. */
  readonly gradeHighlight: number;
  readonly gradeHighlightStrength: number;

  // The dark hours (#139).
  /**
   * How far the lamps have come on (0–1): each lamp has its own moment and lights as this passes it
   * (render/lamps.ts), so windows, street lamps and vending machines come on one after another.
   */
  readonly lampsOn: number;
  /** How strong the light is that a lamp casts about it: its pool on the ground, its halo, its streak in the water. */
  readonly lampPool: number;
  /** Whose light it is: the sun's (0) or the moon's (1). Between the two the one goes out before the other comes (render/hours.ts). */
  readonly moon: number;
  /** How far the sun or the moon is out (0–1): its disc, and the room the clouds make for it. */
  readonly discOut: number;
  /** How bright the stars are (0–1). */
  readonly stars: number;
  /** How dark it is behind the window's glass (0–1), as in a tunnel: how plain the carriage shows in it (render/tunnelGlass.ts). */
  readonly glassDark: number;
  /** What the hour makes of the daylight sky painted in the houses' dark panes (render/houseAtlas.ts): the paint times this, white for as painted. */
  readonly paneSky: number;

  // The weather (#189).
  /** How far the sky is closed over by rain cloud: 0 at a clear hour, 1 at its rainy one, and only the way from the one to the other between (render/LiveHour.ts). */
  readonly cloudCover: number;
  /** How far the small torn clouds are there (0–1; config.ts, CLOUD_LANES). */
  readonly cloudTorn: number;
  /** How far the towers and the banks are there (0–1), and the wisps: all of them in every hour of summer, for a season to take out (#363). Without heaps none stands in the sky or in the water, not even a ride's first. */
  readonly cloudHeaps: number;
  readonly cloudWisps: number;
  /**
   * The high streaks a season has in their place (config.ts, STREAK_LANES; none in summer): how many (0–1, one after another), how soft
   * they are (0: brushed, with an edge; 1: as veils), and how steeply they rise to the right (the rise over the run). And how much higher than in
   * their lanes all the thin clouds lie, the wisps and the torn ones too (deg; below 0: down over the hills).
   */
  readonly cloudStreaks: number;
  readonly cloudLift: number;
  readonly cloudSoft: number;
  readonly cloudSlant: number;
  /** How deep the clouds' shadows lie on the land (0–1; render/light/cloudShadows.ts): 0 where no sun casts any. */
  readonly cloudShadow: number;
}

export const GOLDEN_HOUR: Palette = {
  skyAway: [0xfcbca0, 0xe8a8b0, 0xb0b0e4, 0x70a0e8, 0x2f6cc6, 0x4a84e8],
  skySunward: [0xffdc6c, 0xffc860, 0xffb070, 0xf0a894, 0xa8a4d0, 0x5c90ea],
  groundHaze: 0x7b72a8,

  sunElevationDeg: 12,
  sunAzimuthDeg: 60,
  sun: 0xffd282,
  sunDisc: 0xfff7e6,
  sunGlow: 0xffbf78,
  skyGlow: 0.8,

  shadowTint: 0x8a8a9e,
  ambient: 0x1c1e28,
  skyLightChroma: 0.17,
  ramp: [
    { from: 0, level: 0 },
    { from: 0.15, level: 0.86 },
    { from: 0.5, level: 1 },
  ],
  rampSoft: 0,
  rimIntensity: 1,
  edgeLight: 1,
  specularIntensity: 1,

  cloudSun: 0,
  cloudShade: 0x9484c2,
  cloudDeep: 0x7480bc,
  cloudEdge: 0xf8a274,
  cloudLit: 0xffbc84,
  cloudTop: 0xffedbc,
  cloudHaze: 0xffb488,

  exposure: 1,

  rayleighScale: 1,
  mieScale: 2,
  ozoneScale: 1,
  sunIntensity: 7,

  fogDensity: 1.35,
  hazeAway: 0x7a98ea,
  hazeSunward: 0xffc45c,
  fogFalloff: 0.06,
  fogMax: 0.93,
  mist: 0.6,
  mistAway: 0xb4a8dc,
  mistSunward: 0xffcc8c,
  gapLight: 0xffd79a,
  gapLand: 0xffd070,
  gapLevel: 1,
  gapSlit: 0.35,
  gapGild: 0.9,

  // Lighter than the shadow tint: a darker one draws a smudge inside the poles' outlines.
  aoTint: 0x9094ac,
  aoStrength: 0.9,

  bloomStrength: 0.25,
  shaftStrength: 0.6,

  shadeColour: 0x5048b8,
  bounce: 0xa8903c,
  shadowLift: 0.012,
  grassTint: 0xffffff,
  sandTint: 0xffffff,
  fieldTint: [0xdcf070, 0xf6f878, 0xfff890],
  // Darker at the root, sunlit yellow-green at the tip; the rice a cooler, bluer green.
  grassBlade: [0x2f7434, 0xa0c234, 0xf8ea58],
  rice: [0x3c8a34, 0x98c83a, 0xcce04c],
  riceBlade: [0x2c7e40, 0xa0d43c, 0xf6f25a],
  fieldSoil: 0x7a6230,
  stubble: 0xd8c850,
  track: [0x8f7c5e, 0xa59170, 0xad9978],
  treeBroad: [0x173f48, 0x24614c, 0x6f9c30, 0xc8c83c, 0xfbee8c],
  treeConifer: [0x143a46, 0x1f5548, 0x5a8234, 0xb4ac3c, 0xf4dc7c],
  treeWood: [0x1f4f5c, 0x2c6a5c, 0x6f9238, 0xc4b83e, 0xf6e07c],
  treeBark: [0x4a3b48, 0xd08a5a],
  woodLight: [0x6c4f26, 0x262c31],
  caneLight: [0xf0c468, 0xa8944c, 0x3c6448],
  treeCool: [0.86, 0.95, 1.06],
  treeWarm: [1.12, 1.03, 0.86],
  ridge: [0x34605e, 0x4a7098, 0x7096c2, 0x90a8d0],
  ridgeSunward: [0xb87c48, 0xd08c5c, 0xe8a070, 0xf8b880],
  ridgeLit: [0x9c9450, 0x8c8c80, 0x9a9cb0, 0xa8b4cc],
  mountain: 0x587cb4,
  mountainSunward: 0xa67c9a,
  mountainLit: 0x9688a4,

  waterAway: 0x3f86dc,
  waterAcross: 0x9c90dc,
  waterSunward: 0xffb860,
  waterDeep: 0x2c62b8,
  paddyPaint: 0.72,
  waterPaint: 0.75,
  waterMirror: 0.82,
  waterCloud: 0,
  seaTint: 0xf2e8f0,
  seaMid: 0x2f78d8,
  seaGlitter: 3,

  cabinLit: 0xfff3e0,
  cabinShade: 0x7c80b4,
  cabinAmbient: 0x15161f,
  cabinLamp: 1,
  cabinSun: 0xffae54,
  cabinSunLevel: 1.75,
  cabinGlow: 1,
  cabinNight: 0,
  // An amber: the cloth's own blue would turn the sun's gold a grey near neutral. The yarn greener than gold, for the low sun is redder.
  cabinPile: 0xcc9460,
  cabinGilt: 0xd8f0a4,
  cabinSky: 0xffd8b8,
  cabinLand: 0x9c8c80,
  cabinCeiling: 0xfff0dc,
  cabinWall: 0x9c8c8c,
  cabinFloor: 0x7a6a64,

  gradeLift: 0.022,
  gradeGamma: 0,
  gradeGain: 1,
  gradeSaturation: 1.08,
  gradeShadow: 0x5448a8,
  gradeShadowStrength: 0.02,
  gradeHighlight: 0xffe0a0,
  gradeHighlightStrength: 0.04,

  // The first few windows, and no lamp that casts light (render/surface.ts, LAMPS_CAST_FROM).
  lampsOn: 0.015,
  lampPool: 0,
  moon: 0,
  discOut: 1,
  stars: 0,
  glassDark: 0,
  paneSky: 0xffffff,
  cloudCover: 0,
  cloudTorn: 1,
  cloudHeaps: 1,
  cloudWisps: 1,
  cloudStreaks: 0,
  cloudLift: 0,
  cloudSoft: 0,
  cloudSlant: 0,
  cloudShadow: 0.7,
};

/**
 * High summer, early in the afternoon: the sun high behind the train, white clouds on a deep, clear
 * blue, clean greens and blue haze. Rough until #137 finishes it: only comparisons in dev and e2e
 * builds show it (render/hours.ts).
 */
export const SUMMER_DAY: Palette = {
  ...GOLDEN_HOUR,
  cloudShadow: 0.88,
  skyAway: [0xbfe9f6, 0x8fd2f2, 0x4fa9ea, 0x2380dc, 0x125fc6, 0x0a3f9e],
  skySunward: [0xd2f0f8, 0xa0daf4, 0x5bb1ec, 0x2c88df, 0x1766ca, 0x0d46a6],
  groundHaze: 0x8fb4cc,

  sunElevationDeg: 37,
  sunAzimuthDeg: 152,
  sun: 0xfffaf0,
  sunGlow: 0xffffff,
  skyGlow: 0,

  shadowTint: 0x7484a0,
  shadeColour: 0x32467e,
  skyLightChroma: 0.08,
  ambient: 0x201f1c,
  ramp: [
    { from: 0, level: 0 },
    { from: 0.1, level: 0.8 },
    { from: 0.4, level: 1 },
  ],
  rampSoft: 0,

  cloudSun: 1,
  cloudShade: 0xa6d3ee,
  cloudDeep: 0x80b4e2,
  cloudEdge: 0xc3e2f6,
  cloudLit: 0xe0effa,
  cloudTop: 0xffffff,
  cloudHaze: 0xb4e2f4,

  fogDensity: 0.45,
  hazeAway: 0x8cc6ec,
  hazeSunward: 0xa4d4f0,
  gapLight: 0xfff8e4,
  gapLand: 0xe0c2a2,
  gapLevel: 1,
  gapSlit: 0,
  gapGild: 0,
  bloomStrength: 0.2,
  shaftStrength: 0,

  fieldTint: [0xb4f08c, 0xdcfc9c, 0xf4ffc0],
  grassTint: 0xc4f4ff,
  grassBlade: [0x2a7c46, 0x5cb440, 0xc0ea62],
  rice: [0x3fa232, 0x66c83a, 0xa0ea4c],
  riceBlade: [0x1f8040, 0x4fbe3c, 0xb6ee58],
  fieldSoil: 0x6f8a3c,
  stubble: 0x9ed04c,
  track: [0xb09a78, 0xcbb692, 0xdccaa8],
  treeBroad: [0x145252, 0x1f7352, 0x4fa336, 0x93d044, 0xdaf27c],
  treeConifer: [0x114650, 0x1a6250, 0x37893e, 0x74b844, 0xb9df6c],
  treeWood: [0x08404e, 0x125a44, 0x1e7e2e, 0x4ea22c, 0x9cd24e],
  treeBark: [0x4a3f4c, 0xc09470],
  woodLight: [0x86c67c, 0x16585a],
  caneLight: [0xd6f680, 0x70c04a, 0x1c7048],
  ridge: [0x246858, 0x276c90, 0x3a80c0, 0x66aae0],
  ridgeSunward: [0x246858, 0x276c90, 0x3a80c0, 0x66aae0],
  ridgeLit: [0x408c48, 0x407e98, 0x4c90c8, 0x74b4e4],
  mountain: 0x3478b8,
  mountainSunward: 0x3478b8,
  mountainLit: 0x4688c2,

  bounce: 0x26301a,
  waterAway: 0x348cea,
  waterAcross: 0x409cee,
  waterSunward: 0x68b8f4,
  waterDeep: 0x1f74d4,
  paddyPaint: 0.2,
  waterPaint: 0.85,
  waterMirror: 0.8,
  waterCloud: 0.6,
  seaTint: 0x62b2dc,
  seaMid: 0x0898c2,
  seaGlitter: 1,

  cabinLit: 0xffffff,
  cabinShade: 0x86a4d0,
  cabinLamp: 1.5,
  cabinSun: 0xfffcf2,
  cabinSunLevel: 1.6,
  cabinPile: 0xb6cae0,
  cabinSky: 0xcfe8ff,
  cabinLand: 0x9ec08a,

  gradeLift: 0.01,
  gradeShadow: 0x1f5fae,
  gradeShadowStrength: 0.02,
  gradeHighlight: 0xfff8e8,
  gradeHighlightStrength: 0.02,

  lampsOn: 0,
  // A high sun has no bright side and mist to show, and the car its own plain tones (#303).
  edgeLight: 0,
  fogMax: 0.92,
  mist: 0,
  shadowLift: 0.025,
  cabinGlow: 0,
  cabinCeiling: 0xf2f3f6,
  cabinWall: 0x8f909c,
  cabinFloor: 0x7a7270,
  gradeGamma: 0.02,
  gradeSaturation: 1.02,
  cloudTorn: 0,
};

/**
 * Dusk: the sun just under the horizon, the last of its light a low band of orange, blue-violet over
 * it, the clouds still warm from beneath, and the first windows lit.
 */
export const DUSK: Palette = {
  ...GOLDEN_HOUR,
  cloudShadow: 0,
  skyAway: [0x84688e, 0x585a98, 0x38478c, 0x26387c, 0x1c2c6a, 0x152456],
  skySunward: [0xff9238, 0xcc6c5c, 0x6a508e, 0x3a448e, 0x283a7c, 0x1a2a62],
  groundHaze: 0x4a4a7a,

  sunElevationDeg: -2,
  sunAzimuthDeg: 42,
  sun: 0x945448,
  sunDisc: 0xffb070,
  sunGlow: 0xff8246,
  skyGlow: 0.25,

  shadowTint: 0x525c88,
  ambient: 0x10121e,
  skyLightChroma: 0.25,
  rimIntensity: 0.6,
  // The sun is down: its last light lies on the walls, and flashes in none of them.
  specularIntensity: 0.12,

  // Under the light of a sun gone down: what looks down and towards it is lit, never the tops.
  cloudSun: -0.8,
  cloudShade: 0x3a4288,
  cloudDeep: 0x2c3474,
  cloudEdge: 0x40468c,
  cloudLit: 0x4e4c8e,
  cloudTop: 0x945f82,
  cloudHaze: 0x946a90,

  fogDensity: 2.2,
  hazeAway: 0x4a5898,
  hazeSunward: 0xb8746e,
  gapLight: 0xd88c9c,
  gapLand: 0x8a7488,
  gapLevel: 0.5,
  gapSlit: 1,
  gapGild: 0,
  shaftStrength: 0,

  shadeColour: 0x2c3c90,
  bounce: 0x1a1a24,
  fieldTint: [0x9aa88a, 0xb4ac8a, 0xc0b494],
  grassTint: 0x8a8088,
  sandTint: 0xb0a8bc,
  grassBlade: [0x2a5444, 0x4c7a4c, 0x8c9a5a],
  rice: [0x2c5444, 0x40704c, 0x5a8654],
  riceBlade: [0x245a48, 0x44804e, 0x88a45e],
  fieldSoil: 0x4c4440,
  stubble: 0x8a825c,
  track: [0x544c5e, 0x625867, 0x6a606e],
  treeBroad: [0x1c2f4a, 0x283f56, 0x3a5458, 0x5a6458, 0x94765e],
  treeConifer: [0x182a48, 0x223852, 0x304a54, 0x4c5a58, 0x86705e],
  treeWood: [0x232f5a, 0x2c3f60, 0x3c5262, 0x5a625e, 0x907460],
  treeBark: [0x2c2a44, 0x5a4a5a],
  woodLight: [0x2c2c4a, 0x1a223e],
  caneLight: [0x4e5c78, 0x34465e, 0x1e3248],
  // The far ones near the middle ones' own dark: through all their haze they still stand darker than the afterglow behind them.
  ridge: [0x2c3a5e, 0x3a4878, 0x3e4c7c, 0x424c80],
  ridgeSunward: [0x4c4060, 0x6a5078, 0x6a4c6a, 0x744e62],
  ridgeLit: [0x3a4660, 0x4a5078, 0x4c5482, 0x4e568a],
  mountain: 0x262d5c,
  mountainSunward: 0x3e2a4c,
  mountainLit: 0x2e3664,

  waterAway: 0x3c4e92,
  waterAcross: 0x5e62a2,
  waterSunward: 0xdc8468,
  waterDeep: 0x26367a,
  paddyPaint: 0.35,
  seaTint: 0xe8ecf4,
  seaMid: 0x4a64b8,
  seaGlitter: 1.2,

  cabinLit: 0xffecd0,
  cabinShade: 0x6a74a8,
  cabinLamp: 0.72,
  cabinSun: 0xff9a64,
  cabinSunLevel: 0,
  cabinSky: 0x8a86c0,
  cabinLand: 0x4c5070,

  gradeLift: 0.02,
  gradeShadow: 0x3a3a9a,

  lampsOn: 0.45,
  lampPool: 0.6,
  stars: 0.12,
  glassDark: 0.45,
  paneSky: 0x8a84c4,
  // The sun is gone: no lit edges, no mist's bands, and the car and the grade as they were before them (#303).
  ramp: [
    { from: 0, level: 0 },
    { from: 0.15, level: 0.75 },
    { from: 0.5, level: 1 },
  ],
  edgeLight: 0,
  fogMax: 0.92,
  mist: 0,
  shadowLift: 0.025,
  cabinGlow: 0,
  cabinPile: 0xc0986c,
  cabinCeiling: 0xf2f3f6,
  cabinWall: 0x8f909c,
  cabinFloor: 0x7a7270,
  gradeGamma: 0.02,
  gradeSaturation: 1.02,
  gradeShadowStrength: 0.03,
  gradeHighlight: 0xffe0b0,
  gradeHighlightStrength: 0.06,
  cloudTorn: 0,
};

/**
 * Night: a deep blue, never black, under a moon that shapes the land, the stars out, and every lamp lit.
 */
export const NIGHT: Palette = {
  ...DUSK,
  skyAway: [0x204e80, 0x18407a, 0x12346e, 0x0e2a62, 0x0a2154, 0x071844],
  skySunward: [0x36668e, 0x26548a, 0x1a447e, 0x133670, 0x0d2a5e, 0x091e4a],
  groundHaze: 0x16305c,

  sunElevationDeg: 6.2,
  sunAzimuthDeg: 21,
  sun: 0x5c8abc,
  sunDisc: 0xfff2d4,
  sunGlow: 0x7a9cd8,
  skyGlow: 0.3,
  sunIntensity: 0.06,

  shadowTint: 0x24406c,
  ambient: 0x050c18,
  // Low as the moon stands, the land's slopes and roofs still take its light.
  ramp: [
    { from: 0, level: 0 },
    { from: 0.08, level: 0.6 },
    { from: 0.4, level: 1 },
  ],
  rimIntensity: 0.35,
  specularIntensity: 1,

  cloudSun: 0,
  cloudShade: 0x16366c,
  cloudDeep: 0x112a58,
  cloudEdge: 0x1d4478,
  cloudLit: 0x265286,
  cloudTop: 0x3a6898,
  cloudHaze: 0x244c82,

  fogDensity: 1.1,
  // Darker than the sky low down, so that the farthest hill still stands before it.
  hazeAway: 0x123468,
  hazeSunward: 0x1c4678,
  // A little of it, low before each hill and over the far fields, so that one tells from the next.
  mist: 0.5,
  mistAway: 0x1c4680,
  mistSunward: 0x2c5c92,
  gapLight: 0x8ea8d8,
  gapLand: 0x5c78b0,
  gapLevel: 0.28,
  gapSlit: 0,
  gapGild: 0,

  shadeColour: 0x103468,
  bounce: 0x0a1020,
  grassTint: 0x90b4b8,
  treeBroad: [0x061a2e, 0x0a2a3e, 0x12404c, 0x225e58, 0x4c8678],
  treeConifer: [0x05162c, 0x082438, 0x103646, 0x1c5052, 0x427470],
  treeWood: [0x071c34, 0x0b2a44, 0x123c52, 0x20545e, 0x44787c],
  treeBark: [0x0e1a30, 0x28405a],
  woodLight: [0x152a46, 0x0b1830],
  caneLight: [0x2c5064, 0x1a3450, 0x0e2038],
  ridge: [0x0b2442, 0x0e2e56, 0x133462, 0x163a70],
  ridgeSunward: [0x102c4a, 0x163a62, 0x1a426e, 0x204a7a],
  ridgeLit: [0x12344e, 0x184060, 0x1c4472, 0x1e4878],
  mountain: 0x0a2550,
  mountainSunward: 0x12305c,
  mountainLit: 0x0e2b58,

  waterAway: 0x163a70,
  waterAcross: 0x204c88,
  waterSunward: 0x4c7eb0,
  waterDeep: 0x0c2650,
  paddyPaint: 0.4,
  seaTint: 0xe8ecf4,
  seaMid: 0x3a68b4,
  seaGlitter: 0.9,

  // The car's own lamps are what one sees by: a cream-gold on the walls, and gold in the steel.
  cabinLit: 0xffc684,
  cabinShade: 0x7c6860,
  cabinLamp: 0.8,
  cabinNight: 1,
  // The cloth's blue paled by a warm light, never a grey.
  cabinPile: 0x6aa6b4,
  cabinSun: 0x8aa4d8,
  cabinSky: 0x2c4884,
  cabinLand: 0x202c50,
  cabinCeiling: 0xffce8c,
  cabinWall: 0x7c624e,
  cabinFloor: 0x54444a,

  gradeLift: 0.008,
  gradeShadow: 0x18409a,
  gradeHighlight: 0xffe8c8,
  gradeHighlightStrength: 0.03,

  lampsOn: 1,
  lampPool: 1,
  moon: 1,
  stars: 1,
  glassDark: 0.85,
  paneSky: 0x5c70a8,
};

// The rainy hours (#189): each hour's counterpart under a sky closed by cloud. The light has no
// direction left: `cloudCover` takes the sun's bands off the ramp, so nothing casts a shadow, and what is seen is the sky's
// own soft light from above, in a shadow tint as bright as the hour is. The air is full of rain, pale and near, and
// what is wet is deep and full of colour. The sun, or the moon, stands where it stood, unseen.

/** No light but the sky's. */
const NO_SUN = { sunGlow: 0x010101, rimIntensity: 0, specularIntensity: 0, skyGlow: 0, discOut: 0, stars: 0, shaftStrength: 0, cabinSunLevel: 0, waterCloud: 0, seaGlitter: 0, cloudCover: 1, cloudShadow: 0 } as const;

/** Rain in the afternoon: slate cloud over a silver horizon, deep wet greens under it, and the hills one behind the other in blue-green, white mist between them. */
export const RAINY_DAY: Palette = {
  ...SUMMER_DAY,
  ...NO_SUN,
  skyAway: [0xc8d6da, 0xb0c1ca, 0x92a6b4, 0x778c9f, 0x64798e, 0x4c6078],
  skySunward: [0xd8e2e0, 0xc0ced2, 0x9fb2bd, 0x8296a7, 0x6c8094, 0x50657c],
  groundHaze: 0x8fa3aa,
  sun: 0x7f9a98,

  shadowTint: 0xb6c8c4,
  shadeColour: 0x24505c,
  ambient: 0x101818,

  cloudShade: 0x5c7086,
  cloudDeep: 0x475a72,
  cloudEdge: 0x778b9d,
  cloudLit: 0x98abb8,
  cloudTop: 0xc4d1d7,
  cloudHaze: 0xc4d2d8,

  fogDensity: 1.5,
  hazeAway: 0x8ca6b0,
  hazeSunward: 0x98aeb6,
  mist: 0.85,
  mistAway: 0xc6d4d8,
  mistSunward: 0xd2dddd,

  fieldTint: [0x86dc68, 0xa8e278, 0xc0e690],
  grassTint: 0x9cd8b4,
  grassBlade: [0x146640, 0x3aa844, 0x9ce062],
  rice: [0x26903a, 0x4cb846, 0x88dc5c],
  riceBlade: [0x126a3c, 0x38ac48, 0x98e660],
  fieldSoil: 0x40482c,
  stubble: 0x6a9c44,
  track: [0x635c50, 0x7a7262, 0x8a806c],
  treeBroad: [0x0a363a, 0x12543e, 0x288040, 0x54a84c, 0x9cd86c],
  treeConifer: [0x082c36, 0x0e443e, 0x1c603c, 0x3c8648, 0x78b464],
  treeWood: [0x08283a, 0x0d3a40, 0x164c40, 0x286844, 0x549050],
  treeBark: [0x2a262e, 0x5c4c46],
  woodLight: [0x547c78, 0x1b4148],
  caneLight: [0x98c48c, 0x54905c, 0x144c44],
  ridge: [0x16424a, 0x265866, 0x447286, 0x6c90a0],
  ridgeSunward: [0x16424a, 0x265866, 0x4a7888, 0x6f93a2],
  ridgeLit: [0x24564f, 0x346a70, 0x507f8e, 0x7598a6],
  mountain: 0x4c7484,
  mountainSunward: 0x4c7484,
  mountainLit: 0x547c8a,

  bounce: 0x26341f,
  waterAway: 0x64798a,
  waterAcross: 0x748a98,
  waterSunward: 0x8a9ea8,
  waterDeep: 0x3c5460,
  paddyPaint: 0.7,
  seaTint: 0xc0d0dc,
  seaMid: 0x54808c,

  cabinShade: 0x7e98ac,
  cabinLamp: 1.15,
  cabinSky: 0xc4d2da,
  cabinLand: 0x5c8468,

  lampsOn: 0.22,
  lampPool: 0.35,
  paneSky: 0xa8bcc8,
};

/** Rain at the golden hour: slate cloud going to violet, and under its edge the low sun behind it leaves a pale warm light. */
export const RAINY_GOLDEN: Palette = {
  ...GOLDEN_HOUR,
  ...NO_SUN,
  skyAway: [0xd8c6ba, 0xb8b2b4, 0x9299a8, 0x74819a, 0x606f8c, 0x465676],
  skySunward: [0xffdca4, 0xecc8a0, 0xbcacaa, 0x8e94a4, 0x6c7a94, 0x4c5c7c],
  groundHaze: 0x8c8a90,
  sun: 0x8c8070,

  shadowTint: 0xa49c98,
  shadeColour: 0x344c62,

  cloudShade: 0x62718c,
  cloudDeep: 0x4e5d7a,
  cloudEdge: 0x7e869a,
  cloudLit: 0xa09ca4,
  cloudTop: 0xdcc0a2,
  cloudHaze: 0xecd0ac,

  fogDensity: 1.7,
  hazeAway: 0x98a0a8,
  hazeSunward: 0xd6bc98,
  mistSunward: 0xf0d8b4,
  mistAway: 0xc8c4c4,

  fieldTint: [0x9cc868, 0xbccc74, 0xccd08c],
  grassTint: 0xb0ce9c,
  grassBlade: [0x1e5e38, 0x5e983c, 0xc4cc60],
  rice: [0x2e7c3a, 0x5a9e44, 0x98c85a],
  riceBlade: [0x1a6a42, 0x569e44, 0xbcd462],
  fieldSoil: 0x5a4a30,
  stubble: 0xa4a058,
  track: [0x75685a, 0x8a7c6a, 0x958874],
  treeBroad: [0x123a40, 0x205444, 0x4c7638, 0x8c9446, 0xccc472],
  treeConifer: [0x10323e, 0x1a4642, 0x3c6436, 0x748042, 0xb8b46c],
  treeWood: [0x123646, 0x1e4c48, 0x3c6440, 0x6e7c42, 0xaca868],
  treeBark: [0x3c3038, 0x86644c],
  woodLight: [0x72664a, 0x344240],
  caneLight: [0xc4b47c, 0x7c8058, 0x305848],
  ridge: [0x2c4e54, 0x446470, 0x64808c, 0x8a98a2],
  ridgeSunward: [0x5a6450, 0x7c7c6c, 0xa09888, 0xc4b09a],
  ridgeLit: [0x3c5a54, 0x52706c, 0x74888e, 0x949ea2],
  mountain: 0x5e7486,
  mountainSunward: 0x94887e,
  mountainLit: 0x6c7c8a,

  bounce: 0x4c4c30,
  waterAway: 0x6a7a8c,
  waterAcross: 0x8e8f98,
  waterSunward: 0xd4b48e,
  waterDeep: 0x4c6074,
  paddyPaint: 0.65,
  seaTint: 0xccd0d8,
  seaMid: 0x5c7888,

  cabinCeiling: 0xf2f3f6,
  cabinSky: 0xd8c8b8,
  cabinLand: 0x70785e,

  lampsOn: 0.45,
  lampPool: 0.5,
  paneSky: 0xb8aea8,
  // No sun, so nothing of its low light (#303).
  edgeLight: 0,
  fogMax: 0.92,
  mist: 0.8,
  shadowLift: 0.025,
  cabinLit: 0xfff4e0,
  cabinShade: 0x7488c0,
  cabinSun: 0xffb45c,
  cabinGlow: 0,
  cabinPile: 0xc0986c,
  cabinWall: 0x8f909c,
  cabinFloor: 0x7a7270,
  gradeLift: 0.03,
  gradeGamma: 0.02,
  gradeSaturation: 1.02,
  gradeShadow: 0x5a4a9a,
  gradeShadowStrength: 0.03,
  gradeHighlight: 0xffe0b0,
  gradeHighlightStrength: 0.06,
  cloudTorn: 0,
};

/** Rain at dusk: a deep blue-violet, wet and close, in which the lamps are strong. */
export const RAINY_DUSK: Palette = {
  ...DUSK,
  ...NO_SUN,
  skyAway: [0x6c7cac, 0x55699c, 0x41568a, 0x334678, 0x293a68, 0x1e2c54],
  skySunward: [0x8c88b0, 0x686fa2, 0x4c5a90, 0x3a4a7e, 0x2e3e6c, 0x222f58],
  groundHaze: 0x3c5078,
  sun: 0x3c4c70,

  shadowTint: 0x5a709c,

  cloudShade: 0x2e4070,
  cloudDeep: 0x24335e,
  cloudEdge: 0x3a4c7e,
  cloudLit: 0x4c5c90,
  cloudTop: 0x7078a6,
  cloudHaze: 0x7480ac,

  fogDensity: 2.4,
  hazeAway: 0x46608e,
  hazeSunward: 0x5e6e9c,
  mistSunward: 0x747eaa,
  mistAway: 0x6478a4,
  mist: 0.7,

  grassTint: 0x6c8c84,
  fieldTint: [0x74a47c, 0x8caa7c, 0x9cb088],
  grassBlade: [0x1c5046, 0x387a54, 0x6c9c66],
  rice: [0x20543e, 0x347452, 0x4c8e5e],
  riceBlade: [0x185644, 0x357c54, 0x68a06a],
  treeBroad: [0x162e46, 0x1f4250, 0x2c5854, 0x42705c, 0x688c70],
  treeConifer: [0x142846, 0x1b384e, 0x264c52, 0x386258, 0x5a7e6a],
  treeWood: [0x142a4c, 0x1a3a54, 0x244e56, 0x356258, 0x567c68],
  treeBark: [0x262a40, 0x4a4650],
  woodLight: [0x2d3f5a, 0x182740],
  caneLight: [0x446676, 0x2e4e5c, 0x1a3848],
  ridge: [0x1a3048, 0x243e5e, 0x324c74, 0x445c88],
  ridgeSunward: [0x203650, 0x2c4464, 0x3c567c, 0x4e668e],
  ridgeLit: [0x1e364e, 0x284464, 0x365278, 0x46608a],
  mountain: 0x20385a,
  mountainSunward: 0x243c5e,
  mountainLit: 0x243d60,

  waterAway: 0x344e7c,
  waterAcross: 0x405a86,
  waterSunward: 0x586a94,
  waterDeep: 0x1e345c,
  paddyPaint: 0.65,

  cabinSky: 0x6c80b0,
  cabinLand: 0x3c5068,

  lampsOn: 0.75,
  lampPool: 0.95,
  glassDark: 0.55,
  paneSky: 0x7c90bc,
  track: [0x505e74, 0x5f6e84, 0x68788e],
};

/** Rain by night: no moon and no stars, a low dark sky, and the lamps carry the picture. */
export const RAINY_NIGHT: Palette = {
  ...NIGHT,
  ...NO_SUN,
  skyAway: [0x2c446c, 0x243a60, 0x1c3054, 0x162848, 0x11203c, 0x0d1a34],
  skySunward: [0x2f486e, 0x263d62, 0x1e3256, 0x172a4a, 0x12223e, 0x0e1b36],
  groundHaze: 0x1c2c4c,
  sun: 0x1c2a48,

  shadowTint: 0x344c74,

  cloudShade: 0x162644,
  cloudDeep: 0x0f1c38,
  cloudEdge: 0x1e3052,
  cloudLit: 0x2a3e62,
  cloudTop: 0x3e527a,
  cloudHaze: 0x304a70,

  fogDensity: 2.6,
  hazeAway: 0x263e68,
  hazeSunward: 0x2a4470,
  mistSunward: 0x344a70,
  mistAway: 0x30466c,
  mist: 0.55,

  waterAway: 0x1a2e50,
  waterAcross: 0x1e3458,
  waterSunward: 0x243c62,
  waterDeep: 0x10203e,
  paddyPaint: 0.6,

  cabinSky: 0x24385c,
  cabinLand: 0x1c2a44,

  glassDark: 0.85,
  track: [0x4c5a74, 0x596882, 0x62728c],
  treeBroad: [0x0c1c34, 0x11253e, 0x18324a, 0x233f56, 0x385a6c],
  treeConifer: [0x0a1832, 0x0f213a, 0x162c46, 0x203a50, 0x305064],
  treeWood: [0x0f1e3a, 0x142843, 0x1b344e, 0x26425a, 0x3a5a6e],
  ridge: [0x142644, 0x1a3052, 0x213a60, 0x2a4670],
  ridgeSunward: [0x162a48, 0x1d3456, 0x243f66, 0x2d4a74],
  ridgeLit: [0x18304c, 0x1f3858, 0x264268, 0x2e4c74],
  mountain: 0x11223c,
  mountainSunward: 0x12233d,
  mountainLit: 0x12233e,
};

/** The hour the ride is at. Only src/main.ts reads it, and hands it on as the look's palette. */
export const ACTIVE_PALETTE: Palette = GOLDEN_HOUR;

/** The neutral base colour: multiplying by it leaves a baked texture's colours as painted. */
export const NEUTRAL_ALBEDO = 0xffffff;

/**
 * Surface colours, independent of the time of day (the light comes from the palette). Each
 * list runs dark → light; the baked textures paint with them.
 */
export const ALBEDO = {
  /** As light and warm as any hour has it: an hour tints it down (`grassTint`). */
  grass: [0x44863c, 0x72aa40, 0xacc84a, 0xe2da68],
  /** A paddy seen through its shallow water: wet mud, silt, and the water where it is clear. */
  paddyWater: [0x4a423c, 0x6f665a, 0x9fae9f],
  woodGrain: [0x6b4128, 0x8a5734, 0xa8703f, 0xc38d55],
  /** Concrete utility poles. */
  concrete: [0x8a8c85, 0xa7a89d, 0xc9c9ba],
  /** Overhead wires: crisp dark lines against the sky. */
  wire: [0x2b2735, 0x3a3446, 0x4b4458],
  /** A power line's galvanised towers and its wires, far off. */
  pylon: [0x2c2e3a, 0x7d8088, 0x9a9ca2],
  /**
   * Seat moquette: a commuter bench's deep blue pile, dark → light. Saturated and mid-dark, so
   * its lit band reads as clean blue and its shadow band clearly darker, not just bluer. The figure
   * is woven in the lightest; the sun and the pile's sheen (CARRIAGE.pileSheen) pale it further.
   */
  moquette: [0x1a2350, 0x243475, 0x2e4087, 0x6479bc],
  /** Beach sand and river gravel (the baked sand texture paints with these). */
  sand: [0xb59a7a, 0xcdb48e, 0xe2cfa6, 0xf2e5c4],
} as const satisfies Record<string, readonly number[]>;

/**
 * River valleys, bridges and the coast: the water's own colour under the sky it mirrors, the
 * surf, the meadow on the valley floor, the wet sand at the waterline and the bridge's paint.
 * The piers, abutments and sea wall are concrete (ALBEDO.concrete).
 */
export const WATERSIDE = {
  /** A clear river: a deep green-blue, and over its stony bed close by. */
  riverWater: 0x3f7f7c,
  riverShallow: 0x7fa08a,
  /** What one sees looking down into a pool of it, and the tint that makes the sand's picture its pale stones. */
  riverPool: 0x2f9a86,
  /** The wooded far bank and hills, mirrored in it. */
  riverWoods: 0x3f7a5c,
  gravel: 0xd2cbbb,
  /** The sea: a deeper, bluer water than the river, so it stands apart from the sky at the horizon, turquoise over the sand, and dark enough that its waves show under a pale sky. */
  seaWater: 0x0f62b4,
  seaShallow: 0x34bcbc,
  /** The stones and the weed on its bed, seen through the shallows. */
  seaBed: 0x2a6a72,
  /** The surf breaking along the waterline. */
  surf: 0xfdf8ec,
  /** Tint over the grass on the valley floor and sides: a lush meadow. */
  meadow: 0xd8ecb0,
  /** Tint over the sand where the waves wet it. */
  wetSand: 0xa89a90,
  /** The bridge's girders: oxide-red paint. */
  girder: 0x9a4c3c,
  /** The walkway and its railing: grey-blue painted steel. */
  railing: 0x8d96a8,
} as const satisfies Record<string, number>;

/**
 * The carriage interior, a clean commuter car, dimmer than the evening outside: flat colours for its surfaces (the
 * seat fabric and the ad posters multiply these into their baked textures). The interior's
 * own light (the hour's `cabin` colours) shades them, from its own direction (config.ts).
 */
export const CARRIAGE = {
  /** The sun's light as the sea casts it up into the car, over the sun's own colour (render/light/seaLight.ts). */
  seaCast: 0xffe4b4,
  /** Off-white painted panels: the wall around the window. */
  wall: 0xedecee,
  /** Light grey metal: the window frame and mullion, panel seams and poster frames. */
  trim: 0xc3c9d1,
  /**
   * The same paint in the window's reveal, by its depth: at the glass, where the light comes in, deep
   * in towards the room, and on the worn lip at the room's edge.
   */
  reveal: 0xdcd9d0,
  revealDeep: 0xaca79c,
  revealLip: 0xcfcbc2,
  /** The narrow pane's sash bar, bare aluminium, its edge to the ceiling lights and its underside, and its two catches. */
  sash: 0xa6acb4,
  sashLit: 0xd3d8de,
  sashUnder: 0x666c75,
  sashCatch: 0x8b9097,
  /** Brushed stainless: grab poles, the luggage rack and the strap rail. */
  stainless: 0xdde2e8,
  /** The stainless kick plate, in the shade under the bench's cushion. */
  kickPlate: 0xd6dae2,
  /** Over the seat moquette: the cushion, catching the ceiling light. */
  seat: NEUTRAL_ALBEDO,
  /**
   * Over the seat moquette: the backrest, a shade deeper, so it stands apart from the cushion, and
   * bluer, so it stays blue cloth in the interior's near-neutral shade.
   */
  seatBack: 0xb0c4ff,
  /** Over the baked ad posters. */
  poster: NEUTRAL_ALBEDO,
  /** The hanging grab straps and their triangular handles: pale ivory plastic. */
  strap: 0xf4f0e4,
  /** Over the strap: its band, a greyer vinyl than the handle. */
  strapBand: 0xb9b2a4,
  /** Its sleeve on the rail and the socket the handle hangs in: a dark grey plastic. */
  strapSleeve: 0x747880,
  /** Where hands have worn the handle: a deeper ivory. */
  strapWorn: 0xe2d2b0,
  /** The tips of the moquette's pile, seen along it, and where it is worn: a dusty blue. */
  pileSheen: 0x7a96da,
  /**
   * The faint tint of the window glass: dark, as clean glass only takes a little light away. It
   * lies unlit over the whole view, so a pale one veils every dark in it (#128).
   */
  glass: 0x24343a,
} as const satisfies Record<string, number>;

/** Opacity of the window glass's tint (0–1): faint, so the view stays clear and its darks dark. */
export const GLASS_TINT_OPACITY = 0.01;

/**
 * Tunnels: the concrete lining seen from the window in the dark, its lamps and the pools of
 * light they cast, the portal faces and the wooded hill over the tunnel. The lining is a deep,
 * cool blue-grey, never black, so the dark window still reads as painted.
 */
export const TUNNEL = {
  /** The lining's wall between the lamps. */
  wall: 0x2a2b3a,
  /** The wall's foot along the cable trough, a shade deeper. */
  wallLow: 0x1f2030,
  /** The arch over the track, deeper still. */
  arch: 0x1c1c2a,
  /** The lining's joints. */
  joint: 0x15151f,
  /** A lamp's fitting: a warm white. */
  lamp: 0xfff1cc,
  /** The pool of light a lamp casts on the wall, added over it at its brightest. */
  lampGlow: 0x8a6a3c,
  /** The portal faces: weathered concrete. */
  portal: 0xa9a297,
  /** Over the grass texture: the wooded hill over the tunnel. */
  hill: 0x6f9a5a,
} as const satisfies Record<string, number>;

/**
 * The light each kind of lamp casts by night (render/lampGlow.ts), the same at every hour: a house's
 * window, a vending machine's cold white, a street lamp's yellow, a platform's tubes, a crossing's
 * red, and the carriage's own through its windows.
 */
export const LAMP_LIGHTS = {
  window: 0xffb058,
  vending: 0xc4e0ff,
  street: 0xffd894,
  tube: 0xf0f4dc,
  signal: 0xff3020,
  train: 0xffdca4,
} as const satisfies Record<string, number>;
export type LampLight = keyof typeof LAMP_LIGHTS;

/** What fireworks burn in (world/fireworks.ts), seen far off: charcoal's gold and its embers, magnesium's white, and the salts' colours. */
export const FIREWORK_LIGHTS = {
  gold: 0xffa83c,
  ember: 0xff6a1c,
  white: 0xffe6b8,
  red: 0xff2430,
  green: 0x34ff62,
  blue: 0x4a78ff,
  violet: 0xd84cff,
} as const satisfies Record<string, number>;
export type FireworkLight = keyof typeof FIREWORK_LIGHTS;

/**
 * The glass's reflection of the interior in a tunnel: its opacity in full darkness (0–1). Low,
 * so it stays a faint ghost over the wall and lamps.
 */
export const GLASS_REFLECTION_MAX_OPACITY = 0.08;
/** The same by night, over an open view, where the outside is not black and the ghost has to stand on it. */
export const GLASS_REFLECTION_NIGHT_OPACITY = 0.115;
/** In a tunnel, what is left of that where the car is lit by its lamps alone (`cabinNight`, #305): its walls are the lighter for it. */
export const GLASS_REFLECTION_LAMPLIT = 0.4;
/** Over an open view, how bright what is mirrored has to be then to be seen at all, and to be seen whole (luminance): the lit walls would lie over the land as boxes, and the lamps, the rails and the poles are what shines. */
export const GLASS_REFLECTION_LAMPLIT_SHINES = [0.8, 1.1] as const;
/** And how much of GLASS_REFLECTION_NIGHT_OPACITY that is seen at. */
export const GLASS_REFLECTION_SHINING = 0.7;

/**
 * The advertisements' inks (render/posters/sheets.ts): a table for each sheet, and `print`, what all of
 * them share. The whitest paper stays a step under white, so that no sheet outshines the view.
 */
export const POSTER = {
  /** The film over every sheet, its lamp-side gloss and its shaded edges, the paper a figure is printed on, a printer's black and the search box's grey. */
  print: { paper: 0xf6f1e6, film: 0xe9e4d6, gloss: 0xffffff, edge: 0x3a3548, black: 0x25242c, white: 0xf6f3ea, box: 0xc9c6bf },
  fireworks: { high: 0x0b1b45, low: 0x34387c, water: 0x11234f, gold: 0xffcf6e, type: 0xf7f3ea },
  dayTicket: { high: 0x48aeec, low: 0xa4e4f6, field: 0xb4d650, type: 0xfbf8ee, deep: 0x14427a, ink: 0x2b3340 },
  manners: { paper: 0xfdffff, ground: 0xfbfaf5, stone: 0xefebdf, ink: 0x2f3532, rule: 0x3f8a55, type: 0xfdfaf2 },
  onsen: { high: 0xd57f93, low: 0xfb8f66, water: 0x22504a, type: 0xfbf6ea, ink: 0x3b2a26 },
  weekly: { paper: 0xf4f1e8, ink: 0x22222a, blue: 0x2456a6, red: 0xd0402f, yellow: 0xf6d446, rule: 0xa9a59b, white: 0xf9f5ea, pink: 0xf6dcd2, sky: 0xd6e6f2, beetle: 0x3b241c, beetleTop: 0x7a4a33 },
  cramSchool: { ground: 0xfbd23c, step: 0xf1a92c, riser: 0xd98a1f, band: 0x1f4fa3, white: 0xf9f6ea, leaf: 0xfaf6e6, leafTop: 0xd9483a, shaft: 0x3f9a63, shaftDark: 0x2c7a4c, wood: 0xf0d2a0, lead: 0x4a3f4a,
    stepLight: 0xffe08a, line: 0x8f4a16, leafDark: 0xac2f30, leafShade: 0xd9d3e0, shaftLight: 0x7cc98a, shaftLine: 0x17523f },
  barleyTea: { ground: 0xd3eaec, ripple: 0xbcdde1, tea: 0xb5692a, teaDeep: 0x7c3f17, teaPale: 0xdb9a4c, glass: 0xf4fbfa, glassEdge: 0x86b4bc, ice: 0xfbf3e2, ink: 0x4a2a17, label: 0x34508c, cap: 0x3b7a5c, white: 0xf6f4ea, line: 0x54260f, iceLine: 0x8a4a1c, glassLine: 0x4a8596, capLine: 0x1f5044 },
  ramune: { high: 0x0a55b8, sky: 0x1f70d4, low: 0x4596ee, type: 0xf8f7ef, edge: 0x0f4fa8 },
  clinic: { paper: 0xf3f4ec, green: 0x4fae8b, pale: 0xdcefe4, ink: 0x33505a, soft: 0x7d949a, bird: 0x2d4257, breast: 0xf6f3ea, throat: 0xc9694f, birdLight: 0x5480a6, birdLine: 0x1b2a40, slope: 0xb4dcc4, slopeShade: 0x8fc6ab, slopeLine: 0x3d6f6c, roof: 0x7fa3b8, roofShade: 0x4f7690, white: 0xf8f8f0 },
  creditBank: { ground: 0xf7ecd2, table: 0xecdab4, tin: 0xe2704a, tinDark: 0xb9502f, tinPale: 0xf0936c, band: 0xf7e3b8, gold: 0xd9b45a, goldDark: 0xa98436, silver: 0xb9bcc4, silverDark: 0x888d99, pencil: 0xf1c232, pencilDark: 0xcb9a1d, wood: 0xecd0a2, lead: 0x3a3a40, line: 0x7c2f22, tinShade: 0x9c3c44, tableShade: 0xd3b48c, shine: 0xfff4d8, goldLine: 0x7a5420, silverLine: 0x565c74, ink: 0x1f5a4a },
  museum: { paper: 0xf1f2ed, glass: 0x9fc4cf, stroke: 0x2f64ad, tag: 0xdfe8ea, tagEdge: 0xb4c6cc, thread: 0x9aa3a6, veil: 0xe2e8e7, ink: 0x2e3338, fish: 0xd4573f },
  farmShop: { yellow: 0xfbdc4e, box: 0xf8f4e4, red: 0xd9362b, green: 0x3d8f45, deep: 0x2b6b35, leaf: 0x6fb14f, maize: 0xf5c33a, maizeDark: 0xd99a20, tomato: 0xdf4a35, tomatoDark: 0xb5311f, melon: 0x4f9a4b, melonDark: 0x24552d, melonFlesh: 0xe4544e, rind: 0xe5eec6, plum: 0x57407c, plumDark: 0x382755, peach: 0xf5b49a, peachDark: 0xe37f74, ink: 0x2a2a2a, seed: 0x2d2522, line: 0x1c4a2c, maizeLine: 0xa35f12, tomatoLine: 0x7c1e22, plumLine: 0x231640, peachLine: 0xb04c56 },
  flats: { high: 0x12327f, low: 0x5a63c0, wet: 0x43497f, gold: 0xffdc96, type: 0xf8f5ee },
  drivingSchool: { high: 0x3984e4, low: 0x9ccefb, grass: 0x9ec460, white: 0xf8f7ef, edge: 0x173a66, leaf: 0xffe21e },
  paperbacks: { high: 0x958cca, mauve: 0xcfa4ca, low: 0xfcbf94, type: 0xfdf3e2, ink: 0x2f2a52 },
  stampRally: { card: 0xf8edd0, grid: 0xe0cfa6, vermilion: 0xd6503f, indigo: 0x35538f, green: 0x3f8d5e, empty: 0xc2ae86, flesh: 0xe4544e, rind: 0x2f7d43, rindPale: 0xdcebbd, fleshShade: 0xc93a4c, line: 0x1d4a34, seed: 0x2d2522, ink: 0x3a2d28 },
  beach: { high: 0x1a72d4, low: 0x9dd0f8, sand: 0xf8dfbe, white: 0xf8f7ef, deep: 0x10609c, navy: 0x173e78 },
  wagashi: { ground: 0x1f2d4d, groundPale: 0x2d3f66, plate: 0xdfe7e6, plateEdge: 0xa9b9bf, jelly: 0x5a2b2e, jellyTop: 0x74393b, jellySide: 0x431d22, wet: 0xd79a9c, leaf: 0x5e9a5b, leafPale: 0xb4d88e, leafShade: 0x3f7650, leafLine: 0x1f4a3c, plateLine: 0x5f7690, line: 0x230d18, glow: 0xa8503f, shadow: 0x121c38, type: 0xf5f1e6 },
  newspaper: { paper: 0xe9e5d8, ink: 0x2a2a2a, grey: 0xa9a69d, pale: 0xcfcbbf, red: 0xc23b32, clear: 0xf1ede1, night: 0x3a3a40, white: 0xf5f1e6 },
  mosquitoCoil: { high: 0x3f3a68, low: 0x8a7aa6, coil: 0x2f5a45, coilPale: 0x8fc79a, coilDark: 0x1f3d30, coilLight: 0x3f7356, coilLine: 0x141f30, ember: 0xff7a3d, ash: 0xc9c1bb, smoke: 0xefe9f2, type: 0xfbf1d9, ink: 0x2f5a45, tray: 0x37325c },
  space: { paper: 0xf4f3ec, ink: 0x23262b, dash: 0xb2b8bf, soft: 0x6f757d, green: 0x3f9a63, pin: 0xcf4a3a, pinDark: 0x9c3227 },
  tatami: { old: 0xd9b970, oldDark: 0xc7a45b, fresh: 0x8fb36a, freshDark: 0x7ba258, cloth: 0x2f3d4a, clothPale: 0x51657a, ink: 0x26302a, type: 0xf3efe2 },
} as const;

/**
 * What the other three seasons print with (render/posters/seasons/): `things` and `farm` are small drawings' inks, `farm` beside
 * POSTER.farmShop's; `scene` the new parts of the large drawings; `dyes` what a summer part is dipped in, from hue to hue (degrees)
 * and then its inks from dark to light; the rest are sheets' own.
 */
export const POSTER_SEASONS = {
  /** The platforms' notices (render/fronts/seasonNotices.ts), flat and few as the summer's are (DRAWN.prints). */
  notices: {
    moon: [0xffe9a8, 0xf2d27c], leaves: [0xe4532f, 0xf2943a, 0xf4c344], snow: [0xf8fbff, 0xd5e2f1, 0x7c93bd], blossom: [0xfbd3de, 0xf4b1c6, 0xd9627f],
    bark: 0x6a4a46, warm: [0xf6643c, 0xffd27a], pink: [0xf58ba6, 0xffe3c4], foot: { autumn: 0xb8402c, winter: 0x2f6fae, spring: 0xd95f84 },
    cosmos: [0xf08fb4, 0xfbe3ec, 0xc9447e], cosmosDeep: 0xa83a6c, stalk: 0x6fae52, stubble: 0xd9b65c, sand: 0xeadcae, meadow: 0x9fce6e, leaf: 0x3f8a52, leafDeep: 0x2b6a46,
    camellia: [0xd8394a, 0x9c2438], rape: [0xffe45c, 0xf4c92c], basket: 0xe3b673, carrot: 0xf08a34, satchel: [0xd8433c, 0xa82f36], grape: 0x6a4a9c, mandarin: 0xf59a2c,
  },
  things: {
    red: 0xd8432e, redDeep: 0xa82a2c, redLine: 0x6b1a22, gold: 0xf3bf3c, goldDeep: 0xd8962a, goldLine: 0x8a5514, orange: 0xe9853a,
    nut: 0xa8683a, nutDeep: 0x7a4528, nutLine: 0x3f2118, husk: 0x8f7346, cream: 0xfbeed2,
    petal: 0xfbdbe2, petalDeep: 0xe98fa8, petalLine: 0xb4586f, pollen: 0xf2c04a, snow: 0xf8fafc, snowShade: 0xc3d3e8, snowLine: 0x7f97b8,
  },
  farm: {
    yam: 0xb0436a, yamDark: 0x7f2a4e, yamLine: 0x4a1630, gourd: 0x3f7a48, gourdDark: 0x23502f, husk: 0xc39a5c, huskLine: 0x6b4a24,
    sack: 0xe3c592, sackDark: 0xb98f56, sackLine: 0x6f4c26, kaki: 0xef8430, kakiDark: 0xcb5c20, kakiLine: 0x8a3612,
    nut: 0x8f4a2c, nutDark: 0x5f2a1e, nutLine: 0x38170f, mush: 0xa9714a, white: 0xf7f7ee, whiteShade: 0xcfdcd2, rootRed: 0xe0607a,
    orange: 0xf79a2c, bark: 0xa5713f, berry: 0xe23b42, onion: 0xdf9f4c, stalk: 0x8fc06a,
  },
  bank: { bag: 0xf8f3e6, bagShade: 0xd9cfbe, cord: 0xd8432e, book: 0x4f8fb8, bookDark: 0x35688c, bookLine: 0x1f3f5c },
  tea: {
    autumn: { bowl: 0xd9c3a0, bowlDark: 0xa98a63, glaze: 0x7a4a34, line: 0x4a2a1c, tea: 0xa85a26, teaLit: 0xd98f48, label: 0x8a3a2c, cap: 0x7a4a34, capLine: 0x43241a },
    winter: { bowl: 0xf3efe4, bowlDark: 0xbcc4cc, glaze: 0x3c5f92, line: 0x2c3f5c, tea: 0xe9b43c, teaLit: 0xf8dc7c, label: 0xb8721a, cap: 0xd89a2a, capLine: 0x7a4f12 },
    spring: { bowl: 0xe6e9da, bowlDark: 0xaab99a, glaze: 0x6f9a5c, line: 0x35523a, tea: 0xa9b93c, teaLit: 0xdbe07c, label: 0x3f7a4a, cap: 0x5f9a54, capLine: 0x2c5a34 },
    steam: 0xfdfefb,
  },
  sweets: {
    leafRed: 0xcf4a30, leafRedShade: 0x9a2c2a, leafRedPale: 0xf0a060, leafRedLine: 0x551a1c, chestnut: 0xf2c45a, chestnutDark: 0xcb8f34,
    bun: 0xfaf8f4, bunShade: 0xc6cfe0, bunLine: 0x5f7090, eye: 0xc23b32, rice: 0xf3b3bf, riceShade: 0xd98498, riceLine: 0x8f4258,
  },
  house: {
    clay: 0xb5714a, clayDark: 0x824530, clayLight: 0xd99a6a, clayLine: 0x2c1620, glaze: 0xefe2c6, rice: 0xfbf8ee, riceShade: 0xcfc9d4, flame: 0xff8a3d,
    tin: 0xc9a24a, tinDark: 0x8f6a2c, tinLight: 0xf2d98c, tinLine: 0x3a2618, knit: 0xc8483c, knitDark: 0x8f2a34, knitLight: 0xe98070,
    cloth: 0x7fae8a, clothDark: 0x4f7f68, clothLight: 0xb8d8b4, clothLine: 0x1d3a3a, wool: 0x6f84b4, woolDark: 0x48598a, woolLine: 0x1e2444, wood: 0xc79a66,
  },
  museum: { bowl: 0x5d6a74, bowlDark: 0x38424c, bowlLight: 0x98a6ab, moon: 0xeed9a2, gold: 0xc9a24a, paper: 0xfaf3e6, red: 0xc8483c, redDark: 0x94303a, navy: 0x34508c, navyDark: 0x223662, ink: 0x2a2530, flake: 0x6f9cc4 },
  rally: { sack: 0xe3c592, sackDark: 0xbf965e, box: 0xd9a866, boxDark: 0xb07c40, line: 0x5f3a1c },
  kimono: {
    autumn: [0xc8553a, 0xf0c05a, 0xf6e6c4, 0x7a2c2c], winter: [0xf3b9c0, 0xfbf3ee, 0xf2c45a, 0x3f6a54], spring: [0xf4a9bd, 0xfbe6ea, 0xf0c662, 0x6f9a5c],
    fur: 0xfbf8f6, furShade: 0xcfd3e6, furLine: 0x8f93b4,
  },
  scene: {
    moon: 0xfdeeb8, moonShade: 0xf2d487, moonLight: 0xffd98a, reed: 0xf0dcae, reedShade: 0xb89a66, reedStem: 0x8f8a4e, cloud: 0x6f76ac, cloudLit: 0xb9b6d4,
    torii: 0xd9482e, toriiDark: 0x98281f, toriiLit: 0xf98a5c, toriiLine: 0x4a141c, black: 0x241a28, lantern: 0xffe2a0, lanternLit: 0xfff6d8, lanternLine: 0x8a4a24, lanternRed: 0xe2503a,
    snow: 0xf6f9ff, snowShade: 0xb4c6e6, snowDeep: 0x7f97c6, snowNight: 0x7283b6, snowNightDeep: 0x44538a, snowGrove: 0x6273a8, pine: 0x2f5a48, pineDark: 0x1c3a36, pineLit: 0x5f8a68,
    petal: 0xfbd5df, petalLit: 0xfff1f4, petalShade: 0xea9db4, petalDeep: 0xc4708f, petalNight: 0xd98fae, petalNightDeep: 0x7f4a7c, bark: 0x5a3c38, barkLit: 0x8f6450, barkDark: 0x33201f,
    wood: 0xe8cfa0, arrow: 0xfbf8f0, arrowRed: 0xd8432e, arrowGold: 0xe6b54a, line: 0x4a2a24, dango: 0xf5a3b5, dangoWhite: 0xfbf6ea, dangoGreen: 0xa9c46a,
    rape: 0xf9d934, rapeLit: 0xfff08a, rapeShade: 0xd9a81e, stubble: 0x9c8a6a, red: 0xdc4a2c, redLit: 0xf98a42, redDark: 0x96262a, gold: 0xf6b73c,
    felt: 0x8f3440, feltLit: 0xc05a5c, feltDark: 0x5c1e30, feltLine: 0x35101c, knit: 0xf5ecdd, knitShade: 0xcfbfb4, knitLine: 0x8a6f6c, knitRed: 0xcf4438, knitRedDark: 0x94283a, knitRedLit: 0xec7a62, rose: 0xf0aeba, roseLit: 0xfbd8dc, roseDark: 0xc97488, roseLine: 0x7f3c50,
    bird: 0xfbfaf6, birdShade: 0xc9cdd8, birdBack: 0x4a4550, birdLine: 0x34303c, birdPink: 0xe3b9b4, warbler: 0x94a04a, warblerDark: 0x66702f, warblerLit: 0xc4c97c, warblerLine: 0x333a1c,
    cricket: 0x3a2a24, cricketLit: 0x8a6a4c, wing: 0xc9a878, wingVein: 0x5a3c2a, feeler: 0xf3ead2, flagBlue: 0x1f5aa0, flagDeep: 0x143c74, flagWhite: 0xf8f5ea, flagRed: 0xdc4432, flagGold: 0xf4c03c, pole: 0xc9a46a, poleDark: 0x8a6438, fish: 0x8fb0cc, fishDark: 0x3a5a80, crab: 0xe2502e, crabDark: 0xa82c24, crabLit: 0xf98f62,
    pool: 0x9fd4ee, clam: 0xd9c2a2, clamDark: 0x8f7258, clamLine: 0x4a352c,
  },
  skies: {
    moonNight: [0x0c1740, 0x1c2a5c, 0x3a4478, 0x5f5a88], snowNight: [0x0f1c44, 0x24366c, 0x4a5c92, 0x7f8cb8], bloomNight: [0x141840, 0x2c2a5e, 0x5a4478, 0x8f6490],
    autumn: [0x2f7fd0, 0x62a8e4, 0xa4d0ee, 0xe2ecea], autumnBlue: [0x1a5cb4, 0x3a80cc, 0x6fa8e0, 0xb4d4ee], winter: [0x6fa4dc, 0x9cc2ea, 0xc6dcf2, 0xe8f0f6], winterBlue: [0x3a78c0, 0x6098d4, 0x92bce6, 0xc8dcf0],
    spring: [0x62b2ea, 0x96cff2, 0xc4e6f4, 0xf4f0ee], springBlue: [0x3f8ede, 0x6cacec, 0x9ccaf4, 0xd4e4f6], autumnCloud: 0xfbf6ee, winterCloud: 0xf2f5fa, springCloud: 0xfffafa,
  },
  dyes: {
    // The fields of rice, the grass and the hills.
    harvest: [[62, 175, 0x5a4320, 0x9a7428, 0xd8a638, 0xf0cc62, 0xfbeaa8]],
    meadow: [[62, 175, 0x4c4a26, 0x857a38, 0xb4a850, 0xd4ca7c, 0xf0ecbe]],
    maples: [[62, 175, 0x5a1f22, 0xa8382a, 0xdc6a34, 0xf2a648, 0xfbdc92]],
    snow: [[50, 185, 0x4f6690, 0x8ba3cc, 0xbccee8, 0xe4ecf8, 0xfbfdff]],
    snowWoods: [[50, 260, 0x3a4a70, 0x6f85b0, 0xa8bcdc, 0xdce6f4, 0xfbfdff]],
    fresh: [[62, 175, 0x3a6a34, 0x6fa03e, 0xa4c858, 0xcce27e, 0xf0f6c0]],
    bloom: [[62, 175, 0x6a4a58, 0xb87c90, 0xe8aec0, 0xf8d4dc, 0xfff2f4]],
    // The sea, and the shore at night.
    coldSky: [[170, 260, 0x4a5c80, 0x7f94b8, 0xaabcd6, 0xd2deec, 0xf4f8fc]],
    coldSea: [[170, 260, 0x18324e, 0x2f5c84, 0x5f8cae, 0xa4c4d8, 0xeaf2f6]],
    autumnSea: [[170, 260, 0x12355c, 0x235f92, 0x4a90bc, 0x94c2d8, 0xeef4f2]],
    snowSand: [[0, 170, 0x6f86b4, 0xa4b6d8, 0xccd8ec, 0xe8eff8, 0xfbfdff]],
    nightSnow: [[0, 360, 0x1c2a58, 0x4a5c94, 0x8496c6, 0xc4d0ea, 0xfafcff]],
    // Clothes: what is white or grey, a blue denim, a yellow shirt, a yukata's pale cloth.
    navyWool: [[0, 360, 0x0f1730, 0x1a2746, 0x24365c, 0x34497a, 0x566ea2]],
    camel: [[0, 360, 0x3a2418, 0x6f4a2c, 0xa0703f, 0xc4945a, 0xe4c08c]],
    creamKnit: [[0, 360, 0x5a4440, 0x94807a, 0xcdbdb0, 0xece0d2, 0xfdf8f0]],
    rosePale: [[0, 360, 0x6a3848, 0xa8687c, 0xdc9cac, 0xf4cad2, 0xfdeef0]],
    mint: [[0, 360, 0x2c4a48, 0x5a8a82, 0x94bfb0, 0xc8e2d4, 0xf0f8f0]],
    brick: [[0, 360, 0x35141a, 0x6c2626, 0xa03f32, 0xc4664c, 0xe49a78]],
    ochreJacket: [[205, 225, 0x3a2716, 0x70491f, 0xa87430, 0xcf9c4e, 0xefcd8c]],
    redCoat: [[205, 225, 0x35101c, 0x701f2c, 0xa83438, 0xcc5a50, 0xee9a86]],
    sageJacket: [[205, 225, 0x2c4438, 0x5c7c62, 0x94b28c, 0xc2d6b2, 0xeaf2dc]],
    yellowRust: [[18, 70, 0x3a1410, 0x7a2f1c, 0xb4502c, 0xd87a44, 0xf4b884]],
    yellowNavy: [[18, 70, 0x101a34, 0x1f3258, 0x34508a, 0x5a7cb8, 0xb0c8ea]],
    yellowWhite: [[18, 70, 0x4a5a78, 0x8fa0bc, 0xc8d4e4, 0xe8eef6, 0xfdfeff]],
    kimonoAutumn: [[0, 360, 0x3a1418, 0x74262a, 0xa83c34, 0xc85c44, 0xe89470]],
    kimonoWinter: [[0, 360, 0x2a0f24, 0x5e1a34, 0x982c40, 0xbc4a54, 0xe48c88]],
    kimonoSpring: [[0, 360, 0x2c4a3c, 0x5c8468, 0x94ba8c, 0xc4dcac, 0xeaf4d4]],
    // A bottle's blue glass: apple, citron, cherry.
    apple: [[140, 260, 0x701c1c, 0xb03a2a, 0xe0743c, 0xf6b06a, 0xfde8c4]],
    citron: [[140, 260, 0x7a5410, 0xc08a1c, 0xecbc3a, 0xf8dc7a, 0xfdf6d0]],
    cherry: [[140, 260, 0x7c2c4c, 0xc05c80, 0xec94ac, 0xf8c4d0, 0xfdeef0]],
    // The evening over a hot spring and behind a reader's window.
    duskSnow: [[255, 65, 0x2c3460, 0x54629c, 0x8a98cc, 0xbcc6e6, 0xecf0fa]],
    duskDeep: [[180, 40, 0x1c2048, 0x3c3c78, 0x6c5c9c, 0xa484b0, 0xe4b8bc]],
    duskPale: [[180, 40, 0x4c5a80, 0x8494b8, 0xaebad4, 0xd2daea, 0xf4f6fa]],
    duskSpring: [[180, 40, 0x6a5a90, 0xa896cc, 0xd0b8e0, 0xf0cfe0, 0xfdecec]],
    rocksSnow: [[0, 360, 0x1c2440, 0x3c4868, 0x7484a4, 0xc4d0e4, 0xf8fbff]],
  },
} as const;

/**
 * The inks of the nine advertisements with a drawing of their own (render/posters/figures/), a table for each by what it paints, and
 * `pen`, a lock's line and shade where a picture gives none. The light in them is the picture's own, printed on paper.
 */
export const POSTER_FIGURES = {
  pen: { hairLine: 0x4a3032, hairShade: 0x2a181f },
  ramune: {
    sky: { top: 0x0950b3, high: 0x105cc1, mid: 0x1a68cd, low: 0x2b7cde, foot: 0x4295ef, cirrus: 0xa5c8f5 },
    cloud: { shade: 0x70aff3, air: 0x8abef8, soft: 0xc6dcfc, lit: 0xdbe8fe, white: 0xfafbff },
    hair: {
      black: 0x251a1c, ink: 0x3a2727, deep: 0x4c3531, plum: 0x54404a, dark: 0x5d3f39, body: 0x6b463d, brown: 0x745046, soft: 0x80584f,
      rust: 0x95614f, mauve: 0x8d6a68, copper: 0xa6705a, lit: 0xb98468, glow: 0xc8967a, gold: 0xdaa07f, peach: 0xf1b28d,
      bright: 0xfcdcbb,
    },
    skin: {
      ink: 0x4a2d2c, brow: 0x6e4842, line: 0x8a564b, crease: 0xa46554, hollow: 0xba7c6b, shade: 0xcd9883, half: 0xd9a18b,
      blush: 0xf0a08c, cool: 0xd9b0a5, fair: 0xe8b69c, warm: 0xeec1a9, nail: 0xf6cab0, lit: 0xfee4cb,
    },
    lip: {
      dark: 0x622d2e, line: 0x8a463f, throat: 0xa55651, tongue: 0xd47a6d, teeth: 0xe2d6da, upper: 0xeda995, lower: 0xf7ab95,
      gleam: 0xfde8df,
    },
    eye: {
      night: 0x0f1a2a, lid: 0x33201f, lidWarm: 0x46272a, fold: 0x744840, lower: 0x9c5c4c, warm: 0xb57360, ring: 0x1a2f4a,
      pupil: 0x28291d, deep: 0x234059, teal: 0x1d4a6a, slate: 0x40556e, blue: 0x386a8f, sea: 0x3a7c94, mist: 0x4a7087, moss: 0x3a6a6c,
      aqua: 0x4e9f9e, mint: 0x6ca5ad, azure: 0x7fabe0, jade: 0x8fd0c0, leaf: 0x8fc7a6, lime: 0xa4c98a, yellow: 0xf3ef86,
      spark: 0xfbf9d8, glint: 0xffffff, rose: 0xdda688, dust: 0xaaa0a8, whiteDim: 0xcdc3c8, white: 0xe3d6d6, whiteLit: 0xf1dfd9,
    },
    straw: {
      ink: 0x5f4335, plait: 0x7d5b41, line: 0x8d6248, shade: 0x8f6e58, dim: 0xa47a5c, brown: 0xb48a66, tan: 0xbd9671, half: 0xc8a479,
      sand: 0xe2b989, body: 0xf0c795, glow: 0xffd08f, lit: 0xfbd9a6, pale: 0xffe6b9, white: 0xfff2cf,
    },
    navy: { black: 0x141c38, ink: 0x1b2444, deep: 0x203159, body: 0x273a6d, lit: 0x3d5187, sheen: 0x4f629e },
    shirt: {
      ink: 0x726a82, line: 0x6f6f8f, crease: 0x8886a3, deep: 0x9b9dbc, shade: 0xb5b5ce, half: 0xc6c3d7, soft: 0xd3cddb,
      pale: 0xe4dce6, cream: 0xf9ebe8, lit: 0xfdf5ef,
    },
    glass: {
      ink: 0x286180, deep: 0x337896, steel: 0x4f84a6, dark: 0x4d9abb, mid: 0x60a4cd, half: 0x70b3da, soft: 0x7cc1e4, air: 0x93c9ec,
      pale: 0xa2deeb, clear: 0xbbeaf5, lit: 0xd5effa, shine: 0xeefbfe,
    },
  },
  fireworks: {
    night: { top: 0x07183f, high: 0x0c2050, mid: 0x142c69, low: 0x294084, star: 0xd9e4ff, violet: 0x574484, haze: 0x6a5088, cloud: 0x7a5c8c, cloudLit: 0xb07c8c },
    land: { far: 0x1a2856, near: 0x132349, foot: 0x0e1c40, lamp: 0xffc46a, lampHot: 0xfff0c0 },
    water: { top: 0x17285a, mid: 0x10234f, low: 0x122350, ripple: 0x28407c, gold: 0xd9945c, goldHot: 0xffd28a, rose: 0xc4586c, roseHot: 0xff9a88 },
    gold: { glow: 0xa2605e, halo: 0xe87c34, trail: 0xffb056, core: 0xffc868, head: 0xfff0c4, hot: 0xfffbe6 },
    crimson: { glow: 0xa44a6c, halo: 0xe84a58, trail: 0xff8a8c, core: 0xffac80, head: 0xffe0cc, hot: 0xfff4e4 },
    silver: { glow: 0x35589e, halo: 0x5c8ce0, trail: 0xa4c2ee, core: 0xdceafc, head: 0xf4faff, hot: 0xffffff },
    hair: {
      ink: 0x17131f, black: 0x171828, deep: 0x1e1f33, body: 0x2a293f, soft: 0x383650, lock: 0x2c2c44, sheen: 0x504e76, rim: 0x3f3b6e,
      plum: 0x3d303f, brown: 0x614650, rust: 0x8a5f60, copper: 0xb8694a, ember: 0xc98468, peach: 0xf6ae86, glow: 0xfcc89c, gold: 0xffe0b8,
    },
    skin: {
      ink: 0x4a2426, line: 0x8c4238, crease: 0xb8685a, hollow: 0xa85c56, shade: 0xc98678, half: 0xdd9a88,
      body: 0xeeb49e, fair: 0xf3bfa9, warm: 0xf9b897, lit: 0xfee3ca, bright: 0xfff1dd, blush: 0xf08a80, nail: 0xf3b9a8,
    },
    lip: { deep: 0x7c3c40, tongue: 0xe06a5c, tongueDark: 0xc04c4c, teeth: 0xe6cbc6, teethLit: 0xfdeee2, rose: 0xee947e, soft: 0xf8a48c },
    eye: {
      lid: 0x3a2226, lash: 0x2a181e, ring: 0x3a3048, top: 0x54444f, night: 0x5e5874, violet: 0x654966, slate: 0xa898ac, rust: 0x7c4244, amber: 0xf09c4c, honey: 0xffd47c, spark: 0xfff0b8,
      pupil: 0x40201f, white: 0xeadcda, whiteDim: 0xcdb6bc, whiteShade: 0xa88a94, glint: 0xfffaee,
    },
    hibiscus: { deep: 0xb03a3c, shade: 0xcc4c4a, petal: 0xe85f56, lit: 0xf78872, pistil: 0xf0a840, pollen: 0xffe07c },
    pearl: { shade: 0x8488ac, body: 0xc4c4d8, lit: 0xfbf4f2, cord: 0xd8933c, cordLit: 0xffcc5c },
    fan: {
      lit: 0xfde9d8, paper: 0xf0d8ca, dim: 0xdec5c3, fold: 0xb08a8c, rim: 0x6a4030, wood: 0xc08a58, woodLit: 0xeec48c, woodDark: 0x6a4432,
      swirl: 0x9cadd8, weed: 0x4c8088, fish: 0xec5a3a, fishDeep: 0xd23c2c, fishLit: 0xf9a860, fin: 0xf58a68, finLit: 0xfbb898,
    },
    cloth: { ink: 0x3a2430, lit: 0xfeeddd, warm: 0xecd3cd, body: 0xd0b8c0, cool: 0xb4a2b8, shade: 0x9a88a4, rim: 0x9c9cd4, inner: 0x7d7090 },
    glory: { deep: 0x40559c, body: 0x5166b2, lit: 0x7c88c8, pale: 0xa4a8d4, eye: 0xf0cc8c, leaf: 0x486e94, leafDeep: 0x345a80, bud: 0xd8ccae },
  },
  beach: {
    sky: { top: 0x146dce, high: 0x237ddd, mid: 0x3491ea, low: 0x4da8f6, pale: 0x74bffb, edge: 0xa4d6fd },
    cloud: { deep: 0x8bc5fa, shade: 0x9acbfb, soft: 0xb4d7fb, pale: 0xd5e5fc, white: 0xfcfbfe },
    hill: { far: 0x5aa5cb, shade: 0x2f7ba6, body: 0x3b8aa9, leaf: 0x4c9f9c, haze: 0x74b4dd, rock: 0xc9bfc3, rockShade: 0x92a9bf },
    sea: {
      far: 0x1577cf, deep: 0x1382cf, blue: 0x1c94d1, mid: 0x36a8d6, light: 0x60bfdb, pale: 0x7dcbdf, shallow: 0xa3d4e2,
      dark: 0x0f6cc0, glass: 0x66c3d0, foamShade: 0xa9d8ee, foam: 0xfdfaf8, foamGrey: 0xc4c7d2, foamDim: 0xf5f2f2, hollow: 0xc9d6df,
    },
    sand: { wet: 0xd9d2d7, damp: 0xdfcfc6, edge: 0xe6c8ab, back: 0xf4dcc2, body: 0xfbe3c9, front: 0xf8ddbf, grain: 0xe2bd98 },
    shade: {
      gold: 0xfdd269, light: 0xfdecac, glow: 0xfee388, fold: 0xe3a745, cream: 0xfaf0eb, white: 0xfffaf4, grey: 0xe5dbda, greyFold: 0xcfc3c8,
      under: 0xefb555, underDeep: 0xd99c46, back: 0xe6bc86, ink: 0xa5764c, pole: 0xfffbf4, poleShade: 0xbb9777, poleDark: 0x8f6b50,
    },
    hair: {
      ink: 0x2d1f21, deep: 0x372729, dark: 0x49373a, body: 0x5b413d, warm: 0x70493f, light: 0x815548, shine: 0x94685a, tip: 0x694e49,
      rust: 0xb26a4c, gap: 0x6b4338, umber: 0x4c332f, orange: 0xe59a6a, amber: 0xf2ae80, cream: 0xfcd9b6, white: 0xffecd4, cool: 0x454050, coolLight: 0x625c6d,
    },
    skin: {
      ink: 0x5a2c26, line: 0x9c5139, lineSoft: 0xc98163, deep: 0xc67f61, shade: 0xd59575, soft: 0xe3a887, body: 0xefb796, light: 0xf5c09d,
      pink: 0xf5a88b, lit: 0xfeeedb, white: 0xfffaf2,
    },
    eye: {
      lid: 0x33201f, lidWarm: 0x6a3329, rim: 0x2a1a1b, white: 0xe8d3ca, whiteShade: 0xab9791, whiteLit: 0xf5e6de, top: 0x564c5c, brown: 0x62413b,
      amber: 0xc4784a, gold: 0xe6a468, pupil: 0x352123, glint: 0xfff1cd, light: 0xfffdf8, blue: 0x9aa2ba,
    },
    mouth: { ink: 0x6a2f2b, dark: 0x7a3b34, red: 0xc46555, tongue: 0xe6896f, teeth: 0xeadad3, lip: 0xf3a183 },
    shirt: { deep: 0xb07c37, fold: 0xd99e40, turn: 0xdfa642, body: 0xeeb44a, warm: 0xf6c25c, lit: 0xfdeca4, white: 0xfff6cf, ink: 0x7d5029, edge: 0xe08f35 },
  },
  paperbacks: {
    sky: { top: 0x978ccb, high: 0x9f90cd, iris: 0xab96ce, violet: 0xba9cce, lilac: 0xc5a1cd, mauve: 0xd0a5ca, rose: 0xdba9c6, blush: 0xe6adbd, coral: 0xf3b0b2, apricot: 0xfcb8a0, horizon: 0xfeb896,
      cloud: 0xf0a9c6, cloudLow: 0xf29d9f, cloudPale: 0xf7b4b8, shine: 0xffd29a, glow: 0xffc599 },
    sea: { horizon: 0xce92b1, far: 0xc28eb3, near: 0xb388b5, deep: 0xa884b5, dusk: 0x947cb5, foot: 0x8a79b4, low: 0x8f7eb3, dark: 0x7a70b0, light: 0xd49ab4, path: 0xf0a0a4, sun: 0xfbb09c, spark: 0xffd2a4 },
    land: { rock: 0x684b78, rockLit: 0x7d5277, rockDark: 0x5c4470, wall: 0xfdead2, wallShade: 0xb99bba, red: 0xf4604e, redShade: 0xa0455a, roof: 0x6b2a38, lamp: 0xfff6cf, lampGlow: 0xffc873 },
    frame: { dark: 0x4d405d, mid: 0x5f4b64, warm: 0x94646d, rail: 0xe6b0a2, railDim: 0xcf9f9f, railLit: 0xfee6c8, gap: 0x46304c, gapLit: 0xc58279, edge: 0xf3c6a4, sill: 0xf6c0aa, sillLit: 0xffe4c6, sillEdge: 0x8d5458, under: 0x64506e, night: 0x343150, line: 0x241d31 },
    hair: { ink: 0x1f1a2d, black: 0x282339, dark: 0x302a45, deep: 0x363150, body: 0x3b3758, soft: 0x443f63, sheen: 0x544f83, sheenPale: 0x776fa5, edge: 0x625b97, plum: 0x51435f, veil: 0x644f69, tip: 0x79576e, fade: 0x8d6680, dusk: 0x51446a, duskLit: 0x5e4f7b,
      ember: 0xcf7d6c, rust: 0xa76a68, copper: 0xe09a78, gold: 0xfbbd94, cream: 0xffe9cd, wire: 0xd98c79, line: 0xa9543f },
    skin: { ink: 0x3c1f2a, line: 0x8e4a4c, fine: 0xb56a64, deep: 0xa45f60, shade: 0xc67f79, half: 0xd98f83, warm: 0xe8a797, neck: 0xe9b2a1, blush: 0xf2aa9b, base: 0xefbcab, light: 0xf0c0af, glow: 0xfccbb0, lit: 0xfee8cf },
    eye: { ink: 0x1f1722, lash: 0x38262f, lashWarm: 0x5a3a3d, lashLight: 0x6d5968, iris: 0x33283f, irisMid: 0x574870, irisLow: 0x6a5682, irisBlue: 0x6a63a0, violet: 0xa184b4, rose: 0xd9a5ae, peach: 0xf0c5b0, glint: 0xe8b9a8, pupil: 0x2f2747, white: 0xead0cd, whiteShade: 0xb2949e, gleam: 0xffffff },
    mouth: { line: 0x6e2f35, lip: 0xf0a49c, wet: 0xf9c5b9, under: 0xe3a393 },
    rim: { dark: 0x7c4c38, gold: 0xc48d63, light: 0xf0c493, lit: 0xfff0c4, pad: 0xfbe3d3 },
    cloth: { ink: 0x4a3038, line: 0x8f6a72, deep: 0x997480, shade: 0xbd989f, half: 0xcba6a8, base: 0xdfbab0, pale: 0xe6c4b7, warm: 0xfbc7a4, lit: 0xfff0dc },
    book: { ink: 0x16242f, dark: 0x26444f, shade: 0x294d5b, base: 0x2d5663, light: 0x325f69, rim: 0x6fa79f, edge: 0xfff0c8, page: 0xf3d2ba, pageLit: 0xfff0d6, pageLine: 0xc69a8a, pageShade: 0xdcb2a4 },
    hand: { ink: 0x43212b, line: 0xa4595a, shade: 0xcd8278, half: 0xdc9a8d, base: 0xe7b0a0, light: 0xedbcab, lit: 0xffeacb, glow: 0xf9b795, nail: 0xdda19a, nailLit: 0xefc0b4 },
  },
  dayTicket: {
    sky: { top: 0x45adee, high: 0x55bdf4, middle: 0x6acdf7, low: 0x84def8, horizon: 0x9fe9fa },
    cloud: { shade: 0xb3daf3, soft: 0xd8e9f7, edge: 0xcfe5f6, white: 0xf5f6f8 },
    hill: { far: 0x5fa9c4, body: 0x3c829c, deep: 0x2e7180, lit: 0x4f9a80, bright: 0x74b478 },
    tree: { deep: 0x2f6d69, body: 0x46896a, lit: 0x6fae63, bright: 0x9ccb5a },
    house: { roof: 0x74889a, roofLit: 0xa9b9c2, wall: 0x7e8c92, dark: 0x4b5f6c, pole: 0x6f7768, poleLit: 0xa99c74, wire: 0x5d8fa8 },
    train: { cream: 0xefe0c6, creamShade: 0xcdbfae, green: 0x5dab62, greenShade: 0x3d8351, roof: 0x8b8d8f, glass: 0x54707f, dark: 0x3a3a3a, frame: 0x4c4a48, lamp: 0xfff3b8 },
    field: { far: 0xa3c965, farLit: 0xc9e26c, farShade: 0x86b656, bank: 0x7fb04e, bankLit: 0xbcd572, rail: 0x6e5a45, high: 0xbfde4c, top: 0xcfe75a, back: 0x9ccf45, middle: 0x7db33c, front: 0x4f8f35 },
    blade: { night: 0x2c6632, deep: 0x3f7f33, front: 0x5f9d38, middle: 0x8dc041, back: 0xa9d549, body: 0x66a336, lit: 0x93c43e, bright: 0xc4de52 },
    grain: { shade: 0x8a842c, green: 0xb7c244, body: 0xdcc34a, lit: 0xf4e98a },
    card: { paper: 0xfbedcf, low: 0xf7e8ca, line: 0xfa7b63, lit: 0xfdfbf6, side: 0xbfaa86, ink: 0x33301f, inkSun: 0xa26b3d, shade: 0xc3a98f },
    hat: {
      ink: 0x121624, dusk: 0x273350, cloth: 0x2c436d, dawn: 0x33497a, blue: 0x35588a, band: 0x263149, bandLit: 0x2f3b58, glow: 0x8a7382, glint: 0xf0c9a0,
      white: 0xfdf6e6, sun: 0xc78a58, seam: 0x8a5a48, peak: 0x1f2b46, peakLit: 0x2f4768, peakShine: 0x6a7c9b, peakSky: 0x5790c8,
      rim: 0x33507e, rimLit: 0x93a5c0, shine: 0xe6dcd6, gold: 0xdba95c, goldLit: 0xfadb8a, goldDeep: 0xb57f41, goldInk: 0x5b3a25,
    },
    hair: {
      ink: 0x17141c, night: 0x29262f, dusk: 0x322d38, shade: 0x3a323b, body: 0x463d47, warm: 0x54464d, brown: 0x6b5150, grey: 0x7a6c72,
      blue: 0x44557e, blueLit: 0x7d93b0, cream: 0xffefcc, gold: 0xf3cf98, amber: 0xc98b54, rust: 0x7c4d3c, sienna: 0x6b4a3c,
    },
    skin: {
      ink: 0x4a2320, line: 0xa55140, crease: 0xc67a60, deep: 0xcf8c75, shade: 0xdf9d84, soft: 0xeab497, body: 0xfbd3b6, pale: 0xf6caac, lit: 0xfee6cb,
      blush: 0xfba794, blushLine: 0xee9682, ear: 0xd28c78, earDeep: 0xb9715f, lip: 0xfcb99e, brow: 0x453238,
    },
    mouth: { ink: 0x521a18, dark: 0x8d423d, back: 0xc9635a, tongue: 0xee8b75, teeth: 0xebe2df, teethLit: 0xfbf7f4 },
    eye: {
      ink: 0x21151a, lid: 0x4b3230, lidLit: 0x7a5a4d, rust: 0x9a432f, white: 0xefe3e0, whiteShade: 0xc3b2b6, rim: 0x3a2620, deep: 0x30262f, slate: 0x5a5058, blue: 0x566394, sky: 0x8fb4e2,
      brown: 0x6b4336, amber: 0xcc8640, gold: 0xe0a04e, honey: 0xedb562, glow: 0xffe9a6, pupil: 0x2f1f22, pupilLit: 0x6e4a44, sun: 0xfbf3e6, spark: 0xffffff, ray: 0xb8694a,
    },
    shirt: { ink: 0x2a2a44, line: 0x6c7196, deep: 0x8289aa, shade: 0xa3a9c8, soft: 0xbbbed4, body: 0xd1cedd, lit: 0xe2dbe2, sun: 0xfdf8ee, rim: 0x7d5a4c, warm: 0xf3ddcf },
    scarf: { ink: 0x4a1a22, deep: 0xa9474c, shade: 0xc85a57, body: 0xe56e62, lit: 0xf58d74 },
    glove: { ink: 0x352d42, line: 0x8084a6, deep: 0x9aa1c1, shade: 0xbdbdd4, soft: 0xd3cfde, body: 0xe7e2e7, sun: 0xfdf8ef },
  },
  drivingSchool: {
    sky: { top: 0x3482e3, upper: 0x3a8aea, high: 0x4595f1, mid: 0x5dabfb, low: 0x7cc1fc, haze: 0xa4d3fd },
    cloud: { deep: 0xa0c9f9, shade: 0xb6d6fb, pale: 0xd9e8fd, white: 0xfcfdff, far: 0xd6eafe },
    sea: { far: 0x1f78d6, mid: 0x2a8ade, near: 0x46a8df, deep: 0x176cc4, glint: 0xeaf7ff },
    hill: { ridge: 0x256f9c, slope: 0x4a90b8, foot: 0x84b6c6, wood: 0x2a6f98, meadow: 0x9cc69a, cliff: 0xd3d3da, cliffShade: 0x8fa9bd },
    bush: { dark: 0x2f5a57, mid: 0x47725b, light: 0x668f66, far: 0x48746b },
    field: { far: 0xbfdc74, mid: 0xa2cc5c, near: 0x8db34d, deep: 0x70a044, dark: 0x54803f, shade: 0x6a9a47, light: 0xbfdb74, straw: 0xe6e3a2 },
    road: { far: 0xc6c4c8, mid: 0xadabb1, near: 0x98979e, dark: 0x7f7f87, line: 0xefedee },
    car: { body: 0xf1f1f6, shade: 0xb4bfd6, side: 0xd6d9e2, glass: 0x3a587c, pane: 0x7f9cc4, dark: 0x23252f, lamp: 0xb23a35, lampLight: 0xe58e7c, rim: 0xa9acb6, shadow: 0x3f4a63 },
    hair: {
      ink: 0x33231f, line: 0x4a3530, fine: 0x5b4438, deep: 0x4c3b33, nape: 0x4e403b, fall: 0x6a5143, strand: 0x8a6a52, shadow: 0x584539, mid: 0x8f6b56, warm: 0xa67b5d, soft: 0xc1966f,
      light: 0xf0c79b, bright: 0xfbdab2, gleam: 0xd9ad82, gold: 0xc2a067,
    },
    skin: {
      ink: 0x4a2c2a, pen: 0x7a4a3c, line: 0x8a5443, soft: 0xb9765f, deep: 0xb27f68, shade: 0xd99e82, cast: 0xefb79b, base: 0xf9cdb4, lit: 0xfee6d5,
      ear: 0xf4c0a6, blush: 0xef9d8a, lip: 0xfbb8a1, gloss: 0xfff3ea,
    },
    eye: {
      lid: 0x2b1b1c, corner: 0x6d3b30, crease: 0x7a4d42, white: 0xece8ee, shade: 0xb8b2c2, rim: 0x14151f, dark: 0x3a3e52, iris: 0x4c638e,
      low: 0x7f9cc4, pale: 0xadc0d8, pupil: 0x1f2336, light: 0xffffff,
    },
    mouth: { ink: 0x3a2022, inside: 0xbd685d, tongue: 0xe88e7f, teeth: 0xebe8e9 },
    denim: { ink: 0x2b3a58, fold: 0x35486c, deep: 0x3f5e88, shade: 0x5479a8, mid: 0x6a8fbd, soft: 0x7a9cc8, light: 0xcdd9ea },
    tee: { base: 0xe7e2ea, shade: 0xc0bbd0, line: 0x8d889c },
    button: { ring: 0xf0ebe2, face: 0xcfc3b4 },
    band: { ink: 0x151a2b, deep: 0x222b44, mid: 0x35456c, light: 0xa3aad0 },
    mark: { yellow: 0xfee71a, yellowShade: 0xd6b51b, green: 0x0b9e66, frame: 0x3d3d43, white: 0xefeff2, whiteShade: 0xc9cad2, ink: 0x2e2c31 },
  },
  manners: {
    wall: { high: 0xfdffff, low: 0xfbfaf5, sun: 0xfffbf0 },
    shade: {
      leafLit: 0xe3eba2, leafPale: 0xecf1cf, leafSoft: 0xe0e9bc, leafStone: 0xcbd4b5, sunRim: 0xf2dabb,
      stoneGreen: 0xa9b2a6, stone: 0x96a29d, stoneDeep: 0x84928f, stoneBlue: 0x879693, stoneLit: 0xc3cbc3, crack: 0x6e766f, cast: 0x73807d, tip: 0x5a6460, foot: 0x3f4844,
    },
    twig: { green: 0x9a9a35, greenDeep: 0x6f6d24, bark: 0x9a6a3c, lit: 0xc99350, sun: 0xefc27d, deep: 0x6b4526, ink: 0x573a22 },
    leaf: {
      ink: 0x3b6b22, deep: 0x4e7f28, shade: 0x58892e, mid: 0x7ca630, half: 0x96b035, lit: 0xc6d83a, sun: 0xd9e541, vein: 0xb9cf52, dusk: 0x2f4b26, duskLit: 0x3f6529, mirror: 0xb4c831,
    },
    phone: {
      black: 0x141a1b, dark: 0x242b2a, edge: 0x2f3b3b, brown: 0x3b3731, metal: 0x596056, metalPale: 0x8d9a90, metalWarm: 0x5c5847, metalDark: 0x393d36, steel: 0x6f7f84, silver: 0x9fa8a4,
      sky: 0x9db4bf, white: 0xe9efee, gold: 0x8f7a58, haze: 0x9a8f86, lens: 0x26353c,
    },
    sky: {
      top: 0x28619c, high: 0x2c69a6, middle: 0x3878b3, low: 0x4888be, pale: 0x5490be, haze: 0x6a9cc4, cloudDeep: 0x678fb2, cloudShade: 0x84a3bc, cloudSoft: 0xadc0d0, cloud: 0xd8dcde, white: 0xf4f0ea,
      dusk: 0x3a5f74,
    },
    wood: {
      softHigh: 0x26463f, soft: 0x2e4d41, softLow: 0x2b4447,
      floorDark: 0x33464e, night: 0x1b2c23, deep: 0x243c2c, green: 0x44643a, leaf: 0x4e6a3a, moss: 0x62753e, lit: 0x84993f, sun: 0xa0b83c, sand: 0xb2a08a,
    },
    glint: { warm: 0xffe3c8, white: 0xfffdf8 },
    body: {
      ink: 0x241b14, black: 0x352e27, dark: 0x38342f, brown: 0x4e453b, umber: 0x6a4a2e, olive: 0x75644a, tan: 0xa7855a, stone: 0xa1896a, rust: 0xb0733a, gold: 0xe2b878, cream: 0xecd3a4, glow: 0xffdca0,
    },
    eye: { rust: 0x9a6246, red: 0x74402c, dark: 0x3e2620, low: 0x5b4334, pupil: 0x1f1512, lit: 0xc99a78, shine: 0xf4d8c4, white: 0xfffaf2 },
    leg: { ink: 0x2d1a0f, deep: 0x8a4a20, shade: 0x7a3f1c, body: 0xb4652a, lit: 0xcf8038, sun: 0xf0ad62 },
    wing: {
      ink: 0x24180f, dark: 0x41291a, umber: 0x573a28, rust: 0x79502f, brown: 0x8a5a30, orange: 0xb8742c, amber: 0xbd8038, tan: 0xb78447, cream: 0xdcae6c, pale: 0xf0cf8c, gold: 0xe9ae3a, lemon: 0xe6c044, sun: 0xffe08a,
      dusk: 0x7d5c42, shine: 0xfff0dc,
    },
  },
  onsen: {
    sky: { top: 0xc581a0, high: 0xd57f93, rose: 0xe68084, coral: 0xf2827a, low: 0xf57f70, dusk: 0xcf7e9a, fire: 0xfd8e5c, flame: 0xfda24c, gold: 0xfec352, rim: 0xfddc7c, disc: 0xfdf4b2 },
    cloud: { lit: 0xfb9a62, peach: 0xfb8f70, bright: 0xfdb562, gold: 0xfdd070 },
    hill: {
      burnt: 0xf07c58, farHaze: 0xac7291, far: 0x8a678f, warm: 0xb0657a, main: 0x835f86, mid: 0x755c84, blush: 0xb8728a, near: 0x6d5a80, deep: 0x5c5476, mist: 0x7d6685,
      fog: 0x9a7494, fogLit: 0xb0869f, left: 0x7c5876, ember: 0xa8605a, rust: 0xc47048, wood: 0x4c4049, woodLit: 0x6c5050, woodLow: 0x574a58, woodHaze: 0x5c5264, woodDeep: 0x3f3742,
    },
    wood: { body: 0x36434a, deep: 0x24363a, dim: 0x364946, mid: 0x3b553f, lit: 0x4d5e3c, sun: 0x78763c },
    house: {
      wall: 0x5a443f, wallDim: 0x43363a, board: 0x7c6157, boardLow: 0x554844, beam: 0x3a2826, rail: 0x74503f, night: 0x20202c, tile: 0x3e4663, tileLow: 0x363c54, tileLit: 0x7d84a4, edge: 0xb07c62,
      paper: 0xf3b27a, lamp: 0xfdcf8a, lampHot: 0xfff0b8, lattice: 0xa8694a,
    },
    leaf: { wood: 0x2f4a30, body: 0x2f4a26, deep: 0x21381c, dark: 0x182a10, dim: 0x3f5f2a, mid: 0x56762c, lit: 0x92992a, sun: 0xd6b32c, twig: 0x5c3a24 },
    flower: { deep: 0x3f4680, blue: 0x5f78c0, violet: 0x7c74cc, pale: 0xb092d4, sun: 0xf3c3c2, eye: 0xf6dfd6 },
    water: { far: 0x344446, back: 0x2f4848, mid: 0x274845, body: 0x224641, low: 0x1c3f3a, dark: 0x1b302f, light: 0x5c7f7a, warm: 0x7a5848, shadow: 0x4e4a48, rose: 0xac614e, coral: 0xd8704a, amber: 0xf28c48, gold: 0xfcb862, hot: 0xfef0a6, edge: 0xb9b4b4 },
    stone: {
      ink: 0x191712, night: 0x25221c, dark: 0x3a3532, steel: 0x504d52, stone: 0x6c6467, pale: 0x978892, warm: 0x8c6e60, rust: 0x9a6a4c, amber: 0xd98a50, gold: 0xf7bd78, hot: 0xfeeab0, moss: 0x474a1a, plank: 0xb4744e, plankDim: 0x7c6055,
    },
    lantern: { ink: 0x2c1510, dark: 0x4e2416, wood: 0x7c3f1e, lit: 0xb0622e, edge: 0xe0a06a, roof: 0x84524a, roofLit: 0xb87c60, roofDim: 0x5c4240, bar: 0x92441c, paneTop: 0xf6b060, pane: 0xfed27c, paneHot: 0xfeeeaa, paneLow: 0xfbc672, hot: 0xfffbe2 },
    steam: 0xe6c6b0,
    bucket: {
      ink: 0x3a1c0c, line: 0x7a4218, rim: 0xd99c52, rimLit: 0xf0bf76, rimGleam: 0xfde0a0, inner: 0xac6630, innerLit: 0xc07838, innerDeep: 0x8c4c20, edge: 0xe0a45c, lit: 0xdf9f58, wood: 0xcc8a46, deep: 0xb06c32, dark: 0x8a4c22,
      hoop: 0x8c3c18, hoopLit: 0xa84c20, hoopDark: 0x5c2410, hoopGleam: 0xd98450,
    },
    cloth: { line: 0x6f6070, sun: 0xfff0e2, warm: 0xfbeae2, white: 0xf5f0f4, body: 0xe2dae4, shade: 0xb9adc4, deep: 0x9a8ea8, fold: 0xb6aabd },
    maple: { ink: 0x1d2c14, twig: 0x3c2a1c, vein: 0x2c4810, night: 0x22400f, dark: 0x2c520f, body: 0x3b660f, mid: 0x5c8010, lit: 0x8c9c12, gold: 0xd6c81c, sun: 0xaeb41a },
  },
  flats: {
    sky: { top: 0x0d2e7d, high: 0x103187, upper: 0x163996, mid: 0x1d44a8, blue: 0x3558bb, violet: 0x6469c4, mauve: 0x9b7fc1, pink: 0xd584b0, rose: 0xf08fa6, streak: 0x5a5cae, star: 0xe8eeff },
    cloud: { shade: 0x7467b6, dusk: 0x9a72b4, pale: 0xb87db0, rose: 0xe08aa4, peach: 0xf2949c, lit: 0xffa39c },
    hill: { far: 0x213f86, haze: 0x2b4c86, near: 0x12305a, wood: 0x17355a, foot: 0x24456a, dark: 0x0d2341, pale: 0x2d5070 },
    field: { far: 0x2c5058, near: 0x35584e, dark: 0x24382e, pale: 0x5d8078 },
    village: { wall: 0x465178, side: 0x364168, roof: 0x304a78, ridge: 0x6484b0, pole: 0x3c4a6c },
    lamp: { white: 0xfffbe8, pale: 0xffedb8, gold: 0xfccf7c, amber: 0xf0a044, orange: 0xf08a2c, bronze: 0xb87a48, glow: 0xffb748, sconce: 0xf4b47c, window: 0xffcf6e },
    train: { pale: 0xb9b6c8, body: 0x9793a8, shade: 0x5c5c7a, roof: 0x4a5686, band: 0x3f649c, door: 0x46485f, under: 0x23222e, line: 0x2f3350, red: 0xff4a34 },
    roof: { metal: 0x263250, line: 0x141a2e, rim: 0x8c8db4, gutter: 0x6b4c42, under: 0x4a3530, board: 0x8a5c38, beam: 0x3a2c30, brace: 0x5a463e, wall: 0x6a5a5c },
    post: { dark: 0x2a2734, pale: 0x5b586e, warm: 0x5a4442, lit: 0x8c6248 },
    way: { edgeFar: 0x3f4468, edge: 0x3a3c58, line: 0x3f2a26, rim: 0xa9a5c8, soffitFar: 0x7d5a44, soffit: 0x5e4337, soffitLit: 0x90602f },
    wet: { gleam: 0xfab868, bright: 0xffe6ae, far: 0x8b84b4, sky: 0x5864a6, blue: 0x454f8c, deep: 0x333a64, pale: 0x8d92d2, warm: 0x7a5c5a, door: 0xe6a860, line: 0x1e2040 },
    guide: { far: 0xe0a078, near: 0xb0805a, shade: 0x7c5c48, line: 0x4c3638, lit: 0xe8b480 },
    platform: { far: 0x9a7674, mid: 0x5c4a5a, near: 0x3a3548 },
    wall: {
      endHigh: 0x46568a, end: 0x515f94, endLow: 0x60658e, endWarm: 0x8a7478, seam: 0x36416e, jamb: 0xc09a98, lit: 0xc3a4b4, pale: 0xae94aa, edge: 0x4c4660, glint: 0xe2ccd6, capEnd: 0x7a84b4, line: 0x171a34,
      jut: 0x8a7a8c, backFar: 0x6e6276, back: 0x716678, backLit: 0x94808c, shadow: 0x4a3f4c, screen: 0x4c4654, screenBlue: 0x5a5b78,
    },
    stone: {
      body: 0xb6938f, shade: 0xab8888, light: 0xc3a09a, joint: 0x7a5c62, end: 0x565978, endDark: 0x4b4e6c, endJoint: 0x34385a, cool: 0x7f7a98, dusk: 0x8f7a88, warm: 0xb48c7e, foot: 0x9a8086, return: 0x6e5850,
      line: 0x3c3446, curb: 0x6f6a80, curbLit: 0xb4a4a8,
    },
    window: { head: 0x5e4a4c, frame: 0x2d2630, dark: 0x5c4a54, dim: 0xb5865f, lit: 0xf0ae5e, bright: 0xffc66c, pale: 0xffe6a4, fold: 0xa06a34 },
    soffit: { far: 0x5c4a4e, mid: 0x664e4b, near: 0x6e544a },
    wood: { night: 0x2a2220, dark: 0x3a2618, warm: 0x7a4e26, body: 0x94622f, lit: 0xe2a85a },
    linen: { pole: 0xe8dcd8, white: 0xe9d4d2, whiteShade: 0xb59ba6, blue: 0x8ea6dc, blueShade: 0x6378b4, navy: 0x2f4c94, navyShade: 0x203468 },
    glass: { far: 0x6b7ab8, body: 0x5f6fae, pale: 0xb4c0ea, deep: 0x2f4478, end: 0x4d5c80, endLow: 0x636078 },
    slab: { far: 0xb298ae, body: 0xc4a4b2, near: 0xceacb6, end: 0x66688f, glint: 0xe6d0d6, roofEnd: 0x5a628e },
    rail: { dark: 0x23233c, warm: 0xb79a92, pale: 0xdcc6cc },
    hall: { amber: 0xeea24c, wall: 0xf6be6c, lit: 0xfed484, white: 0xfbdc98, ceiling: 0xd9913e, floor: 0xffe0a0, niche: 0xb87c40, line: 0x9a6430, pot: 0x6e5a4c, potLit: 0xa08468 },
    canopy: { far: 0x4a5070, edge: 0x3a4060, near: 0x46507a, end: 0x38446c, line: 0x1b1e34, rim: 0x8f94b8, soffitFar: 0x66493f, soffit: 0x74502f, soffitLit: 0xa06a34 },
    leaf: { deep: 0x14221a, shade: 0x1c2e20, dark: 0x263c22, mid: 0x344b24, olive: 0x576a22, gold: 0x9c9a26, lit: 0xeada4a },
    bloom: { shade: 0x4a549c, body: 0x7f8fd6, lit: 0xc2ccf6 },
    cycle: { tyre: 0x221f2a, spoke: 0xb8aaa8, frame: 0xc8b4ac, basket: 0x6a5a58 },
  },
} as const;

/**
 * The on-screen controls: small translucent dusk-violet pills with warm cream icons, so they
 * sit on the painted sky without shouting. Opacities are 0–1.
 */
export const UI_COLORS = {
  /** Button fill, shown at `surfaceOpacity` over a blur of the view. */
  surface: 0x2a2347,
  surfaceOpacity: 0.38,
  /** Button fill under the pointer. */
  surfaceHoverOpacity: 0.55,
  /**
   * The settings menu's fill: more opaque than a button's, as the menu is taller and sits over
   * brighter scenery. At 0.7 the ink keeps over 5:1 contrast even over a white view.
   */
  menuSurfaceOpacity: 0.7,
  /** Icons and text. */
  ink: 0xfff4e4,
  /** Thin edge around each button. */
  edge: 0xfff4e4,
  edgeOpacity: 0.22,
  /** Hover tint inside the speed pill: the ink, faintly. */
  highlightOpacity: 0.16,
  /** Keyboard focus ring: the warm cloud-rim gold. */
  focus: 0xffd98c,
} as const;

function cssRgb(color: number, opacity = 1): string {
  const r = (color >> 16) & 255;
  const g = (color >> 8) & 255;
  const b = color & 255;
  return opacity >= 1 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${opacity})`;
}

/**
 * The UI colours as CSS custom properties (`--ws-…` → CSS colour), set on the document root at
 * startup, so the controls' stylesheet names only `var(…)` and no colour of its own.
 */
export function uiCssVariables(): Record<string, string> {
  return {
    '--ws-ui-surface': cssRgb(UI_COLORS.surface, UI_COLORS.surfaceOpacity),
    '--ws-ui-surface-hover': cssRgb(UI_COLORS.surface, UI_COLORS.surfaceHoverOpacity),
    '--ws-ui-menu-surface': cssRgb(UI_COLORS.surface, UI_COLORS.menuSurfaceOpacity),
    '--ws-ui-shade': cssRgb(UI_COLORS.surface),
    '--ws-ui-ink': cssRgb(UI_COLORS.ink),
    '--ws-ui-edge': cssRgb(UI_COLORS.edge, UI_COLORS.edgeOpacity),
    '--ws-ui-highlight': cssRgb(UI_COLORS.ink, UI_COLORS.highlightOpacity),
    '--ws-ui-focus': cssRgb(UI_COLORS.focus),
  };
}

// Stations (#27): the platform, its roof and pillars, the name boards, the railing and the
// vending machine. Surface colours, lit by the palette like ALBEDO.

/** Station structures: flat base colours of the toon material. */
export const STATION = {
  /** The platform's precast concrete: its deck, its edge coping and its face, and the kerb at its back. */
  platform: 0xc9c1b2,
  coping: 0xb4ab9c,
  /** The joints between the slabs, and the white line along the edge. */
  joint: 0x7d7468,
  whiteLine: 0xf6f2e8,
  /** Tactile paving: a lemon yellow, which the golden light turns to the paving's own; the raised dots and bars catching the light, and the grooves round them. */
  tactile: 0xf0e61e,
  tactileHigh: 0xfff23e,
  tactileLow: 0xbdb218,
  /** The roof: painted corrugated sheet, a faded rust brown; its troughs, and the purlins under it. */
  roof: 0xa2684a,
  roofLow: 0x7e5034,
  purlin: 0x7a4a3c,
  rafter: 0xe6d8bc,
  pillar: 0x8d8478,
  /** Its gutter and downpipes. */
  gutter: 0xa9a294,
  /** The railing along the platform's back. */
  railing: 0xe8e2d0,
  /** The light fittings, unlit: their housing and their tubes. */
  lampHousing: 0xd8d4c8,
  lampTube: 0xfbf8ee,
  /** The bench's slats. */
  wood: 0x9c6b45,
  woodDark: 0x74492d,
  /** The notice board: its frame and roof. */
  noticeFrame: 0x5f7a6c,
  /** The bottle bin beside the vending machine; and white enamel: its lid, a plate. */
  bin: 0x5d86b5,
  cabinet: 0xf2f4f6,
  /** The planter; and the weeds by the kerb. */
  planter: 0xa8694a,
  leaf: 0x9cc83a,
  weed: 0xb6cf4c,
  /** The hull outlines' colour, darkened by their shader. */
  ink: 0x9a8a80,
} as const satisfies Record<string, number>;

/**
 * The flat paints of the station makes (#195), one small cell each of the trim atlas: timber, plaster and
 * roofing, the ground, light cars and bicycles, and seats. Common colours, of no maker's or railway's.
 */
export const STATION_SWATCHES = {
  timber: 0x6b4a35,
  timberDark: 0x4a3429,
  timberGrey: 0x9a8a78,
  plaster: 0xf0e5cb,
  plasterLow: 0xd6c6a6,
  tileDark: 0x4c5362,
  tile: 0x68707f,
  tinRed: 0xa4513f,
  asphalt: 0x8b8787,
  asphaltPatch: 0x807c7d,
  earth: 0xc9b089,
  earthPatch: 0xbda37b,
  /** Glass, with a room dark behind it by day. */
  glass: 0x5f7688,
  /** A headlamp's glass. */
  lens: 0xe4e8ea,
  /** A car's, always dark, and the band of the sky across it. */
  carGlass: 0x3c4a59,
  carGlare: 0x7f9bb0,
  concrete: 0xc2bfb6,
  concreteLow: 0x9d9a93,
  stone: 0xaaa497,
  hedge: 0x51803a,
  hedgePale: 0x6f9f45,
  hedgeDark: 0x3a632f,
  /** Off-white, silver, dark blue and a pale green, as working cars are; their bumpers and grilles, plates, indicators, and a truck's hood. */
  carWhite: 0xefeee6,
  carSilver: 0xbcc2c7,
  carBlue: 0x3d5878,
  carGreen: 0x9db79a,
  carTrim: 0x565a62,
  carPlate: 0xe9d98f,
  carAmber: 0xd98a3c,
  canvas: 0x6f7f6a,
  tyre: 0x312f36,
  hub: 0xa5a9ad,
  tailLamp: 0xb2362e,
  postRed: 0xcf3b2c,
  seatBlue: 0x3f82ba,
  seatOrange: 0xe58c3f,
  seatGreen: 0x4c9b73,
  wagonBlue: 0x456583,
  wagonGreen: 0x5d7d5c,
  wagonRed: 0x94503f,
  /** What age brings (#300): moss, in the light and in the shade; a crack, a damp stain, and a mended place; rust, fresh and deep; paint worn to its undercoat, and to bare grey wood. */
  moss: 0x8da24a,
  mossDark: 0x64803f,
  crack: 0x6f665f,
  damp: 0x9c9285,
  mended: 0xd6cebf,
  rust: 0x8f5440,
  rustDark: 0x6e4238,
  undercoat: 0xc9bfae,
  bareWood: 0xb7a48c,
  /** Grass and weeds in the joints: their blades in the light, between, and in the shade, and a dandelion. */
  bladeTip: 0xc3da55,
  blade: 0x8dbb3f,
  bladeDark: 0x5b8f3a,
  dandelion: 0xffd23c,
  /** Pots: terracotta, its shade under the rim, a bucket's zinc and a glaze. */
  terracotta: 0xc97b56,
  zinc: 0xa9b3b8,
} as const satisfies Record<string, number>;

/** The brick of an old platform's back: its bricks' tones, and the mortar between them. */
export const STATION_BRICK = { bricks: [0xb06a50, 0xa55d47, 0xbb7860, 0x9a5643], mortar: 0xd0bfa8 } as const;

/**
 * The other train, met at a passing loop: a two-tone livery of its own, ivory over a deep leaf green, with doors in
 * the green, and a warm saloon behind it. What is inside is painted as the shade shows it by day; its lamps lift it by night.
 */
export const OTHER_TRAIN = {
  ivory: 0xe9dfc8,
  green: 0x4f8f78,
  door: 0x5b9b83,
  /** Seams, window rubbers and the gap between the door leaves; frames and sash bars; the roof and its rain rail. */
  rubber: 0x35343c,
  frame: 0xb9bdc0,
  roof: 0x8f959b,
  rail: 0xf3ead6,
  /** The saloon: its wall, seats and their top edge, straps and rack. */
  wall: 0xa89f8d,
  seat: 0x8d4a46,
  seatEdge: 0xa9635c,
  strap: 0xd8cfbc,
  rack: 0x98a0a6,
  /** The deep of the cab, the glass before it, the bellows between the cars, and the lamps and the sign at the ends. */
  cab: 0x4a4c58,
  glass: 0x46637a,
  bellows: 0x6d7078,
  headlamp: 0xfff2d0,
  tailLamp: 0xc8402f,
  sign: 0xf2e6c4,
  /** The light on its panes. */
  glare: 0xe6f0f6,
} as const satisfies Record<string, number>;

/**
 * What is drawn by hand on a platform (render/fronts/): every thing in a lit tone and a shade tone, cooler and never
 * grey, and an ink that is a deep version of its own colour.
 */
export const DRAWN = {
  /** What shade lays over a colour, a cool violet blue; the light on what is smooth; and the ink where no colour of its own is given. */
  cool: 0x5a5f9c,
  white: 0xffffff,
  ink: 0x3a3f5e,
  /** The machines: their bodies (lit, shade, ink), a trim, and the letters on their heads. */
  machines: {
    blue: { body: [0x2f6fc4, 0x24559f, 0x17305f], head: [0x3f86dc, 0xf7fbff], trim: 0xf4f7fa },
    red: { body: [0xd9483a, 0xb0343a, 0x5e1a2a], head: [0xfaf4ea, 0xc93c34], trim: 0xf6efe4 },
    green: { body: [0xf3f3ec, 0xc9d3e0, 0x4b5a72], head: [0x3f9a68, 0xf8fbf2], trim: 0x3f9a68 },
  },
  /** Their window: its case (lit, and under each shelf), its shelves (their front and its foot), the frame round it. */
  window: { back: [0xf1f7fb, 0xb9cbe2], shelf: [0xfcfdfd, 0xaab6cd], frame: [0x39425c, 0x262c42] },
  /** Under each drink: its tag, its figures, the strip of what is sold cold, and the buttons (lit, shade). */
  tag: { card: 0xfffef8, ink: 0x33384f, cold: 0x2f7fd6, warm: 0xd9443a, coldInk: 0xffffff, button: [0xeff6ff, 0x7ea6dc], soldOut: 0xe0483c },
  /** The plate of the coins and notes, its slots, its figures, the pad for cards, and the steel of its fittings (lit, shade). */
  payment: { plate: [0x4b5570, 0x363e57], slot: 0x171b2c, figures: 0xff7a4a, pad: [0x3d8fe0, 0xf4faff], steel: [0xd9dfe6, 0x8f9bb0], note: 0x58c07c },
  /** The flap the drinks fall behind (lit, shade), and the dark behind it. */
  flap: [0x6d7a94, 0x414b66, 0x1b2034],
  /** The drinks: a label's colour, its band or its picture, and its cap or its rim. No maker's. */
  drinks: [
    [0x3f9a58, 0xf6f4e2, 0xf6f6f0],
    [0xf5f3ea, 0x3f86dc, 0x3f86dc],
    [0xf2b632, 0xfdf6e0, 0xe0552f],
    [0xd9443a, 0xfaf1e6, 0xf4f4f0],
    [0x6b4a36, 0xf0d9a8, 0xc9a25e],
    [0xf58a2f, 0xfff4dc, 0xf6f6f0],
    [0x2f7fc4, 0xf4fafc, 0xf4f7fa],
    [0xf7c9d4, 0xd9486a, 0xf6f6f0],
    [0x2c3a5e, 0xe8c25a, 0xd9dfe6],
    [0xb9d64a, 0x3f7a3a, 0x3f7a3a],
    [0x9a6bc4, 0xf6effa, 0xf6f6f0],
  ],
  /** What shows through a bottle: water, green tea, barley tea, lemon and grape; and bare metal (lit, shade). */
  liquids: [0xd6ebf5, 0xc6cf62, 0xb9743a, 0xfbe58a, 0x8a5aa8],
  tin: [0xe6ebf0, 0x9fabc0],
  /** The pictures pasted on their fronts: a summer's sky, sea and clouds, a mountain, a lemon and its leaf. */
  poster: { sky: [0x4fa3e0, 0xbfe3f2], sea: 0x2f78b8, foam: 0xf8fcff, hill: [0x5a8f62, 0x3f6f68], lemon: [0xfbd83c, 0xe0a42c], leaf: 0x3f8a4a, ink: 0x1f3f6e },
  /** The bin: its front, its lid, its holes, and its words. */
  bin: { body: [0x5f8fc0, 0x45699f, 0x263a63], lid: [0xf3f4f0, 0xc3cde0], hole: 0x1f2540, plate: [0xfaf9f2, 0x2f5f9c], can: 0xd9503f, bottle: 0x4a9a68 },
  /** The boards: their backing (lit, shade), the papers, what is printed in general, pins, and a paper's edge. */
  notice: { back: [0xd8c9a2, 0xb3a18c], papers: [0xfdfaf0, 0xf6eed8, 0xeef4f2, 0xfbe9dc], ink: 0x3b3f55, text: 0x7f8296, red: 0xcf4438, blue: 0x2f6fae, green: 0x3f8f62, yellow: 0xf4c63e, pins: [0xd9483a, 0x3f7fc4, 0xf0b13f, 0x4f9d72], edge: 0x8d86a0 },
  /** What is printed on them: a summer's night and its lanterns, a field of sunflowers, a railway's lines, and a lost cat. */
  prints: {
    night: [0x1f2f66, 0x4a4f9c], lantern: [0xf6643c, 0xffd27a], burst: [0xffe08a, 0xff9ab0, 0x9adcf0], hall: 0x141d40,
    sky: [0x57aee6, 0xd3eef6], field: [0xf8c832, 0xdf9a24], stalk: 0x4a8f46, river: 0x7fbfe0, land: 0xe6efd0, hill: 0x9cc48a,
    cat: [0xe59a4c, 0xf9f1e2, 0x5a3a2e], train: [0xf1ead6, 0x4f8f78, 0x2f3a4e],
  },
  /** The clock's dial, and its marks. */
  clock: [0xfbf9f0, 0xcdd5e4, 0x33384f],
  /** Leaves, from the light to the deep of a clump, and its ink: a planter's, a hedge's, a hydrangea's, and the bed's. */
  leaves: {
    planter: [0xa6cf4e, 0x74a93f, 0x4a7d45, 0x27503f],
    hedge: [0x9ccc4a, 0x62a03c, 0x3f7c40, 0x1f4f42],
    hydrangea: [0x8cc05a, 0x5c9a4c, 0x3c7648, 0x1f4a44],
    bed: [0xa2cb52, 0x6fa644, 0x487d44, 0x255040],
  },
  /** Petals: the light, the shade and the ink, and the heart; of a head of many florets, its palest. */
  petals: {
    geranium: [0xf0503f, 0xc22f4c, 0x7a1f3a, 0xff8672],
    marigold: [0xffb52a, 0xee7f1e, 0x9a4420, 0xffdf6a],
    petunia: [0xc77be6, 0x8f52c4, 0x4f2f86, 0xfff2b0],
    petuniaPale: [0xfdeef6, 0xd3b4e0, 0x8a5aa0, 0xf6d85a],
    hydrangeaBlue: [0x9fc2f6, 0x6f8fe0, 0x3f55a8, 0xf4f8ff],
    hydrangeaViolet: [0xd3b2f2, 0xa27fd8, 0x5f479c, 0xfdf4ff],
    sunflower: [0xffd23c, 0xf0a021, 0x8f5a1f, 0x6a4226],
    cosmos: [0xf79ab8, 0xd9608f, 0x8a3560, 0xffdf6a],
    daisy: [0xfffaf0, 0xcfd0ea, 0x7a7fae, 0xf6c23c],
    salvia: [0xe2432f, 0xb02a44, 0x6a1f38, 0xffc08a],
    salviaViolet: [0x9a7ee0, 0x7355bd, 0x3f2f78, 0xd9ccf6],
  },
  /** An old tree's bark: where it takes the light, its middle tone, its shade, the ink of its fissures, and the moss on it. */
  bark: [0xb59a80, 0x94765f, 0x6d5558, 0x43364a, 0x7f9455],
  /** Old boards the weather has turned grey, from the light on their grain to the dark between them; and old paint on wood, a faded blue: lit, its shade, the wood where it has worn through, and the dark between two slats. */
  oldWood: [0xa08c78, 0x84705f, 0x6a584d, 0x40343a],
  oldBlue: [0x8fbfc6, 0x6d9fae, 0xb29a80, 0x35525f],
  /** The turf of a green slope: blades in the light, its middle, its shade and its deep. */
  turf: [0xb4d44c, 0x8dbf43, 0x72a83f, 0x5a913d],
  /** Morning glory: its leaves (lit, middle, shade, ink); its trumpets, blue, violet and pink (lit, shade, ink), the star down each and its pale throat; and the leaf's green behind a shut one. */
  glory: { leaf: [0x9ccc50, 0x6aa945, 0x438543, 0x24543f], blue: [0x5a7be8, 0x3f59c4, 0x26337f], violet: [0xa06ae0, 0x7a48bd, 0x452a7c], pink: [0xf27fb0, 0xd0558f, 0x87305f], star: 0xd9d4fb, throat: 0xfffdf2 },
  /** A sunflower's heart, from its rim in. */
  heart: [0x8a5a2e, 0x5a3825, 0xb98a3c],
  /** The cats asleep on the benches: a coat (lit, shade), its ink, its muzzle and paws, and its stripes; the pink of a nose, and shut eyes on a light coat and on a dark one. */
  cats: {
    catGinger: { coat: [0xf0a552, 0xcf7f45], ink: 0x6a3a2e, pale: 0xfdf3e2, mark: 0xc96f35 },
    catBlack: { coat: [0x4d4a5e, 0x35334a], ink: 0x1b1a2b, pale: 0x5d5a70, mark: null },
    catWhite: { coat: [0xfbf7ee, 0xccd0e4], ink: 0x6b6e92, pale: 0xffffff, mark: null },
    catGrey: { coat: [0xa6a9b8, 0x7f839c], ink: 0x3c3f58, pale: 0xf6f4f0, mark: 0x666a84 },
    pink: 0xf0a0a4,
    line: [0x4a3340, 0xd9b98a],
  },
} as const;

/**
 * What weathers a surface (render/wear.ts): the film of dust and soot, a stain, a crack, fresh
 * cement over a repair, moss and rust.
 */
export const WEAR = {
  grime: 0x6e6457,
  stain: 0x8a7d6c,
  crack: 0x574e47,
  patch: 0xdbd4c7,
  moss: 0x74834a,
  rust: 0x9b5630,
} as const satisfies Record<string, number>;

/**
 * A station's name board, painted with Canvas2D (render/stations.ts): a white panel, the name
 * in a dark navy ink, a line-colour stripe along the bottom holding the neighbouring stations'
 * names in white, and a thin frame round it all.
 */
export const STATION_BOARD = {
  panel: 0xfdfcf6,
  ink: 0x1f2747,
  /** The reading and the romaji, a softer ink. */
  subInk: 0x48506e,
  /** The line colour, a country green, with the neighbours' names on it; and those some stations have instead (#195). */
  stripe: 0x2f8a5a,
  stripeBlue: 0x2f6fae,
  stripeRed: 0xb5493c,
  stripeInk: 0xffffff,
  /** The frame round the panel, and the boards' steel frames and posts. */
  frame: 0x34405e,
} as const satisfies Record<string, number>;

/** A palette colour (sRGB `0xRRGGBB`) as a CSS colour, for Canvas2D painting. */
export function canvasColor(color: number, opacity = 1): string {
  return cssRgb(color, opacity);
}

/**
 * Level crossings: the black-and-yellow stripes of the signal post, the crossing sign and the
 * barrier's arm, the lamps (a lit lamp shows its colour whatever the sun; no glow), the lamps'
 * black backplates, and the road with its white edge lines.
 */
export const POLE_FITTINGS = {
  /** Galvanised steel: braces, step bolts, brackets, the cable's pipe. */
  steel: 0x94908a,
  /** White-glazed porcelain insulators and bushings. */
  porcelain: 0xf4ebd6,
  /** A transformer's drum, and its lid. */
  drum: 0xaaa79d,
  lid: 0x88857f,
  /** The telephone cable's black sheath: its joint box and coil, and a transformer's leads. */
  cable: 0x2b2a34,
  /** The plate round some poles: white enamel with a blue band. */
  plate: 0xf4f1e6,
  plateBand: 0x2c62a8,
} as const satisfies Record<string, number>;

export const CROSSING = {
  /** The yellow of the stripes and the barrier's machine. */
  stripeYellow: 0xffcc12,
  /** The black of the stripes, the lamps' backplates and their bracket. */
  stripeBlack: 0x26232c,
  /** A lit lamp: a clear signal red. */
  lampLit: 0xff2a1f,
  /** An unlit lamp: a dark red lens, toon-shaded. */
  lampUnlit: 0x8e2027,
  /**
   * The light a lit lamp is shaded by, its own (white, so the lens shows its colour), and that
   * light's ambient (none).
   */
  lampLight: 0xffffff,
  lampShade: 0x000000,
  /** Grey steel: the horns, the control box, the barrier machine's lid. */
  fitting: 0xa39f98,
  /** What the furniture's outlines darken: between its yellow and its black, so the line sits on both. */
  ink: 0x7a6236,
  /** The arrows that say which way a train comes. */
  arrow: 0xd8452c,
  /** The road's asphalt and its white edge lines. */
  asphalt: 0x6e7288,
  roadLine: 0xf1eee4,
} as const satisfies Record<string, number>;

/**
 * The land use's roads, farm tracks and ditches (render/roads.ts, drawn by the middle band's
 * ground material). A lane is the crossing road's asphalt (CROSSING.asphalt). Lists run dark →
 * light.
 */
export const LAND = {
  /**
   * An irrigation ditch's weathered precast concrete: its walls, and its rims in the light (no
   * paler, or the rims read as boards beside a track).
   */
  ditch: [0x6f6d68, 0x98938a],
  /** The ditch's water under the sky it mirrors: a shallow green-grey. */
  ditchWater: 0x6f8f84,
  /** A house's yard: bare, swept earth, sandier and paler than a farm track, from lot to lot. */
  yard: [0xb7a07a, 0xc9b48c],
  /** A garden's dug soil. */
  gardenSoil: 0x6a5138,
  /** Its rows of vegetables, from lot to lot. */
  gardenRow: [0x47702f, 0x86a544],
  /** The railway's verge (#196), against the hour's own grass: where it is green, and where it has dried to straw. */
  verge: [0xe2dcb4, 0xe4dca4],
  /** The shoulder's ballast: the dark between its stones, brown with rust, and the stones. */
  ballast: [0x5e5148, 0x92867a],
} as const;

/** The hydrangeas' flowers in the rain, which is their season (#304): from blue by violet to pink, over a bush and from one to the next. */
export const RAIN_BLOOMS = [0x6a9cff, 0xb28af4, 0xff9ad0] as const;

/**
 * The verge's plants (world/verge.ts, #196): their leaves against the hour's own greens of the broadleaved
 * trees, and their flowers from one plant to another. The fence along it: its posts' paint by kind,
 * from post to post; and the line's own posts and their figures.
 */
export const VERGE = {
  susuki: { leaves: 0xd2c69a, bloom: [0xd2c4a0, 0xdcccb8] },
  weeds: { leaves: 0xd8d2a6, bloom: [0xf2efe2, 0xeccb52] },
  kudzu: { leaves: 0x9cba9a, bloom: [0xa03a78, 0xb0467c] },
  hydrangea: { leaves: 0xa8d0b0, bloom: [0x6f8fd8, 0xb48ad0] },
  daylilies: { leaves: 0xc6d4a4, bloom: [0xe6842c, 0xf0a044] },
  reeds: { leaves: 0xc4d8a0, bloom: [0xa89070, 0xb8a284] },
  // What grows wild between them (world/wayside.ts): the lit yellow-green of new growth.
  grasses: { leaves: 0xdaec96, bloom: [0xd8cf98, 0xe2d8a4] },
  broadleaves: { leaves: 0xc4e0a0, bloom: [0xe8e4d6, 0xe8e4d6] },
  shoots: { leaves: 0xdcea9c, bloom: [0xf0e6a0, 0xf0e6a0] },
  goldenrod: { leaves: 0xd0e498, bloom: [0xe8d060, 0xf0dc70] },
  daisies: { leaves: 0xc8dc98, bloom: [0xf6f3ea, 0xfbf8f0] },
  dayflowers: { leaves: 0xb8dc9e, bloom: [0x3f62d4, 0x5878e0] },
  horsetails: { leaves: 0xb4d8a4, bloom: [0xe8e4d6, 0xe8e4d6] },
  foxtails: { leaves: 0xdce094, bloom: [0xc4cc78, 0xd2cc88] },
} as const;
/** The bushes in flower round the villages beyond the fields (world/farVillages.ts): their leaves, and white and rose. */
export const BLOSSOM = { leaves: 0xb8d0a4, bloom: [0xf4dde0, 0xe9a9ba] } as const;
/** What grows in the hamlets' gardens and by their doors (world/yards.ts), painted as the verge's plants are: their leaves, and their flowers or fruit, their tassels or the canes they climb. */
export const YARD_CROP = {
  corn: { leaves: 0xc4d692, bloom: [0xd8bf78, 0xc9a862] },
  cucumber: { leaves: 0xa4cc7c, bloom: [0xc9ad72, 0xd6bd86] },
  tomato: { leaves: 0xa6c48c, bloom: [0xd8402c, 0xe2582e] },
  aubergine: { leaves: 0x9ab09c, bloom: [0x4a2f62, 0x5b3a78] },
  taro: { leaves: 0x86b07e, bloom: [0x8fae6c, 0x9dbb74] },
  himawari: { leaves: 0xb2cc84, bloom: [0xf2b51e, 0xf6c43a] },
  glory: { leaves: 0xa2cc8c, bloom: [0x4f63c8, 0x8a4fb4] },
  greens: { leaves: 0xd2e27e, bloom: [0xe6ecb0, 0xe6ecb0] },
  negi: { leaves: 0x8ab6d8, bloom: [0xe6ecd8, 0xe6ecd8] },
  imo: { leaves: 0x8aac84, bloom: [0x7a4a68, 0x7a4a68] },
  // In their pots, whose clay has the flowers' place.
  potted: { leaves: 0xb0d48c, bloom: [0xb4623e, 0xc27a50] },
  // By the houses' walls: hydrangeas in pink, and zinnias.
  ajisai: { leaves: 0xb0d494, bloom: [0xf4a8c4, 0xdcb0e6] },
  hana: { leaves: 0xb4d48a, bloom: [0xe8553f, 0xee8a3c] },
  // The grass at a wall's foot: in its shade half the day, and duller than the verge's against the grey.
  tuft: { leaves: 0xa4b886, bloom: [0xa8a878, 0xb4b284] },
} as const;
export const FENCE = {
  concrete: [0x8f8d84, 0xa8a59a],
  sleepers: [0x4a3b32, 0x6e5a4a],
  mesh: [0x7f9284, 0x8c9c8e],
  ranch: [0x7a5238, 0x94664a],
  outline: 0x6a6258,
  linePost: 0xdcd8cc,
  figure: 0x3a3a3e,
} as const;

// Villages and forests (render/villages.ts, render/forests.ts, and the kawara atlas in render/bake.ts)

/**
 * Village surfaces: dark kawara roofs over light walls, as rural Japanese houses are. Lists run
 * dark → light.
 */
export const VILLAGE = {
  /** Kawara roof tiles: the shadow between courses, the tile body, its sheen, the crest highlight. */
  kawara: [0x262b36, 0x3b4252, 0x535c70, 0x7a8499],
  /** The same on an old roof, its smoked skin weathered to a pale grey, and glazed brown tiles. */
  kawaraSilver: [0x55565a, 0x75757a, 0x88888a, 0xa3a29e],
  kawaraBrown: [0x2f1d18, 0x573329, 0x744637, 0x9c6650],
  /** Painted roofing sheet, over an old thatch or a shed: faded red oxide, and the blue-green of sheet walls (the furrow, the rib, a bleached sheet). */
  tinRed: [0x5a2c26, 0x8a4438, 0xa56a56],
  tinBlue: [0x42605f, 0x5f8683, 0x91aaa2],
  /** Plastered walls, and the white plaster of a storehouse. */
  plaster: [0xcfc6b2, 0xe6dfcd, 0xf5f1e6],
  /** Ochre clay plaster (its shade, its body), and the clay under a coat that has come off. */
  ochre: [0xaa8d62, 0xc6aa7c],
  clay: 0x9a7650,
  /** Sprayed mortar, the grey-beige of the houses of the 1970s. */
  mortar: [0x958d84, 0xb3aaa0],
  /** Charred cedar cladding (yakisugi): the gaps, the boards, the ones the rain has silvered. */
  yakisugi: [0x17130f, 0x2f2721, 0x4a4038],
  /** Bare cedar siding, weathered from brown to grey: the laps' shadow, the boards, the grey ones. */
  boards: [0x46342a, 0x866650, 0xa89480],
  /** Dark wooden boards along the foot of the walls, and the eaves' undersides. */
  wood: [0x3e2c22, 0x553d2e, 0x6e523d],
  /** The poles beside the farm tracks: weathered, sun-bleached wood, and its darker fittings. */
  pole: [0x6f5642, 0xa88762],
  /** A shrine grove's old trunks. */
  oldWood: 0x6b5644,
  /** Its rise: the field stones of its wall in shade, body and light, the moss on them, and the earth between; the litter under its trees and where the sun falls through on it; and the dark of what grows at its back. */
  fieldStone: [0x8b8b80, 0xa4a293, 0xc0bcaa],
  fieldMoss: [0x5d7440, 0x7f9150],
  fieldEarth: 0x4b4a3a,
  groveLitter: [0x5c6438, 0xa2aa58],
  groveDark: 0x24513f,
  /** Window glass reflecting the sky: the dark room low in it, the sky, and the bright cloud high in it. */
  glass: [0x3f5670, 0x5f8ab4, 0xb6d4e8],
  windowFrame: 0xd6d0c2,
  /** Window frames of dark bronze sash and of old wood; the curtain and paper screen behind a pane. */
  windowBronze: 0x4a4038,
  windowWood: 0x5d4433,
  curtain: [0x8f8f98, 0xc6bfb4],
  /** A window lit from inside: lamplight on a paper screen, dimmer at its edges, and the screen's lattice. */
  windowLit: [0xe39a4a, 0xffd08a],
  windowLitBar: 0xa8652c,
  /** Gutters and downpipes: brown, and bleached grey. */
  gutter: [0x5a4a42, 0x9a9790],
  /** What stands about a house: an air conditioner and its grille, gas cylinders, pots, washing and its poles, stepping stones. */
  aircon: [0x5f6266, 0xd9d5ca],
  gas: 0xb9bdbf,
  pot: 0x9a5a3e,
  leaves: [0x3f6a35, 0x6f9444],
  flowers: [0xcf8296, 0xdcb765],
  washing: [0xf0ece2, 0x86a2c4, 0xd6a0a4, 0xe0d2a4],
  steel: 0xaeb4b8,
  stone: 0x8a8781,
  /** The dark water in a solar heater's panel. */
  solar: 0x2a3547,
  /** A greenhouse's film: what grows behind it, its cool side, its side to the sun, and the light along its shoulder; its hoops; and old film gone dull. */
  film: [0x7f9280, 0xbcc4bf, 0xf0dcb4, 0xfff0cc],
  filmHoop: 0xa9aca4,
  filmWorn: 0xa9a28c,
  /** The concrete footing under the walls, and a storehouse's dark lower walls. */
  footing: [0x3d424c, 0x7c7a78, 0x99958f],
  /** A lot's wall of concrete blocks: the mortar joints, the blocks, and the paler ones and the coping. */
  blockWall: [0x676b6e, 0x969d9c, 0xb4b8b2],
  /** The faded vermilion of a shrine's gate. */
  vermilion: 0xb5452f,
} as const;

/** The birds (render/birds.ts), each in the few colours it is known by. */
export const BIRD_COLOURS = {
  /** A great egret: its plumage, its bill, its legs. */
  egret: { body: 0xf8f8f2, bill: 0xe0ab3c, legs: 0x34333a },
  /** A black kite: brown, darker at the wing's tips and trailing edge, a pale patch under each wrist. */
  kite: { body: 0x6a4a34, dark: 0x3c2b24, patch: 0xc8b08c, tail: 0x805d42, bill: 0x34333a },
  crow: { body: 0x1e2029, wing: 0x272a36, bill: 0x15161c },
  /** A barn swallow: blue-black above, cream below, a rust throat. */
  swallow: { back: 0x232c48, belly: 0xf3ebda, throat: 0xa5472f, wing: 0x2a3148 },
} as const;

/** Forest surfaces: cedar and broadleaf foliage, bark and the forest floor. Lists run dark → light. */
export const FOREST = {
  cedar: [0x1b3529, 0x264a37, 0x356245, 0x4f7f56],
  /** The warmer end of the conifers' greens (a hinoki, a sunnier sugi): each tree lies between the two. */
  cedarWarm: [0x2a3f24, 0x3f5a30, 0x5b7a3f, 0x86a058],
  broadleaf: [0x2f5a2c, 0x467536, 0x629443, 0x8cb658],
  /** The warmer end of the broadleaf greens, towards a young leaf's yellow. */
  broadleafWarm: [0x4c6626, 0x6f8b30, 0x9cb344, 0xcdd46c],
  /** Bamboo: its plumes, a pale yellow-green. */
  bamboo: [0x446a30, 0x6c9340, 0x9dbb58, 0xcfdc85],
  bark: [0x35271f, 0x4d392b, 0x67503c],
  /** The forest floor: moss and fern, and the leaf litter between them. */
  floor: [0x55703a, 0x8f6f42],
} as const;

// The seasons (#359; render/hours.ts, seasonHours, and render/seasonLook.ts). Summer is all that stands above. Each of the others is one
// table with only what it has otherwise, so that an empty one is summer.

/** What a season may have otherwise in an hour's entry. Not where the sun stands, nor whose light it is or how far the sky is closed: the day's way and the weather's rest on those. */
export type SeasonHour = Partial<Omit<Palette, 'sunElevationDeg' | 'sunAzimuthDeg' | 'moon' | 'cloudCover'>>;

/** What clouds stand in a clear sky. Its own entry alone says it, for a sky that closes over as well (render/hours.ts, closeOverInto). */
export type ClearSky = 'cloudHeaps' | 'cloudWisps' | 'cloudStreaks' | 'cloudLift' | 'cloudSoft' | 'cloudSlant';

/** The ground's own colours that go by the season: the verge's two tints (LAND.verge), a wood's floor (FOREST.floor), a garden's soil and its rows (LAND). */
export interface GroundPaint {
  readonly verge: readonly [number, number];
  readonly floor: readonly [number, number];
  readonly gardenSoil: number;
  readonly gardenRow: readonly [number, number];
}

export interface SeasonColours {
  /** By hour, in the clear and under a closed sky. */
  readonly hours?: { readonly [hour in 'day' | 'golden' | 'dusk' | 'night']?: { readonly clear?: SeasonHour; readonly rainy?: Omit<SeasonHour, ClearSky> } };
  readonly ground?: Partial<GroundPaint>;
  /** The trees that turn, in three paints by stand, and those in blossom; and, darker than summer's, the evergreens that stand among them. */
  readonly leaves?: readonly [first: number, second: number, third: number, blossom: number, evergreen?: number];
  /** Small plants in other paints, by name (render/vegetation/plants.ts, PLANTS), as VERGE and YARD_CROP have them: also of what the season draws in the place of one that is out. With the hydrangea's its three in the rain. */
  readonly plants?: { readonly [plant: string]: { readonly leaves: number; readonly bloom: readonly [number, number] } };
  readonly rainBlooms?: readonly [number, number, number];
}

/** Autumn (#366): gold rice, red and ochre hills, a high clear sky. */
const AUTUMN_SKY = { cloudHeaps: 0, cloudTorn: 0, cloudWisps: 0, cloudStreaks: 0.8, cloudSoft: 0.3, cloudSlant: 0.25, cloudShadow: 0 } as const;
/** The streaks' shadows, while the sun is out: pale ones. Never none, for by them the sun is known to come through the leaves and off the sea into the carriage (render/light/leafLight.ts, seaLight.ts). */
const AUTUMN_SHADOW = 0.4;
const AUTUMN: SeasonColours = {
  hours: {
    day: {
      clear: {
        ...AUTUMN_SKY, cloudShadow: AUTUMN_SHADOW,
        skyAway: [0xc4e2f0, 0x8cc6ec, 0x4a9ce2, 0x2272d0, 0x1052b4, 0x08348c],
        skySunward: [0xd4e8f2, 0x9ccdee, 0x58a6e6, 0x2c7cd6, 0x165abc, 0x0c3e98],
        sun: 0xfff0d4,
        fogDensity: 0.35,
        bounce: 0x3a2e14,
        cabinLand: 0xc4a870,
        fieldTint: [0xe8cc58, 0xf8cc60, 0xffd878],
        grassTint: 0xffe4b8,
        grassBlade: [0x5a6a30, 0xb0a83c, 0xf0d868],
        rice: [0xb48424, 0xf0b830, 0xffdc58],
        riceBlade: [0xb48c24, 0xfcc434, 0xffe468],
        fieldSoil: 0x86684a,
        stubble: 0xdcc48c,
        ridge: [0x50643c, 0x34708c, 0x3a80c0, 0x66aae0],
        ridgeSunward: [0x5c6a3c, 0x3c748c, 0x3a80c0, 0x66aae0],
        ridgeLit: [0x848c44, 0x588898, 0x4c90c8, 0x74b4e4],
        woodLight: [0x8c7434, 0x28382a],
        treeWood: [0x1c3c38, 0x2c5838, 0x4c7834, 0x86983c, 0xc8b85c],
        caneLight: [0xe0e488, 0x8cb050, 0x2c6440],
        treeBroad: [0x28503c, 0x446c3c, 0x889638, 0xc4b44c, 0xf0dc84],
        treeConifer: [0x143a2c, 0x205038, 0x3a7038, 0x709840, 0xb0c068],
        seaTint: 0x4488bc,
        seaMid: 0x0c60a4,
      },
      rainy: {
        fieldTint: [0xb4b058, 0xc8b464, 0xd0bc78],
        grassTint: 0xc4b088,
        grassBlade: [0x3c5430, 0x84883c, 0xc4b45c],
        bounce: 0x34301c,
        cabinLand: 0x847850,
        treeWood: [0x142c34, 0x20403c, 0x385440, 0x5c7040, 0x989050],
        rice: [0x947428, 0xd8a838, 0xf4cc58],
        riceBlade: [0x806c2c, 0xd4a838, 0xf4cc58],
        fieldSoil: 0x5c4a38,
        stubble: 0xb0a070,
        treeBroad: [0x28382c, 0x484a2e, 0x786c34, 0xa48a48, 0xd0b870],
        ridge: [0x34504a, 0x3e5e68, 0x54788a, 0x7496a4],
        woodLight: [0x6c6c50, 0x24403c],
      },
    },
    golden: {
      clear: {
        ...AUTUMN_SKY, cloudShadow: AUTUMN_SHADOW,
        cloudSoft: 0.1,
        cloudTop: 0xfff0d4,
        skyAway: [0xf4cca8, 0xd8c0c4, 0xa4b0d8, 0x6c96dc, 0x3c6cc4, 0x3a68c4],
        skySunward: [0xffd884, 0xfcc88c, 0xe0b8a8, 0xacaccc, 0x7c98d4, 0x5080d8],
        fogDensity: 1,
        cabinLand: 0xb08c60,
        ridge: [0x5c6048, 0x607494, 0x7096c2, 0x90a8d0],
        woodLight: [0x7c5828, 0x2c2e2c],
        treeWood: [0x2c3c44, 0x40563c, 0x7c8434, 0xc8a83c, 0xf6dc80],
        fieldTint: [0xf0cc64, 0xfcc86c, 0xffd080],
        grassTint: 0xfce8c0,
        grassBlade: [0x5c5c30, 0xb89c40, 0xf0d070],
        rice: [0xb47c20, 0xf8bc2c, 0xffe058],
        riceBlade: [0x987c20, 0xfcc030, 0xffe85c],
        fieldSoil: 0x7c5c44,
        stubble: 0xdcbc80,
        treeBroad: [0x2c3c40, 0x4c5c3c, 0x988c34, 0xdcb844, 0xfbe48c],
      },
      rainy: {
        cabinLand: 0x847456,
        treeBroad: [0x28342e, 0x46482e, 0x766834, 0xa88c44, 0xd8bc74],
        ridge: [0x44504a, 0x50646c, 0x6a808c, 0x8a98a2],
        treeWood: [0x1c3440, 0x2c483c, 0x506038, 0x807838, 0xb8a460],
        fieldTint: [0xb8b060, 0xc8b068, 0xd0b87c],
        grassTint: 0xc8b898,
        grassBlade: [0x40502c, 0x8c8840, 0xccb45c],
        rice: [0x947428, 0xd8a838, 0xf4cc58],
        riceBlade: [0x806c2c, 0xd4a838, 0xf4cc58],
        fieldSoil: 0x5c4a38,
        stubble: 0xb0a070,
      },
    },
    dusk: {
      clear: {
        ...AUTUMN_SKY,
        cloudShade: 0x4a4c94, cloudEdge: 0x6a5a98, cloudLit: 0x9a6a98, cloudTop: 0xe09088,
        grassTint: 0xa07c70,
        treeBroad: [0x242c44, 0x343a48, 0x505044, 0x786444, 0xa88054],
        fieldTint: [0xa89c80, 0xb8a084, 0xc0a88c],
        grassBlade: [0x40483c, 0x746c48, 0xa89460],
        rice: [0x94702c, 0xe0ac38, 0xf8cc50],
        riceBlade: [0x806c2c, 0xe0ac38, 0xf8cc50],
        fieldSoil: 0x64503c,
        stubble: 0xb8a070,
      },
      rainy: {
        grassTint: 0x907c70,
        grassBlade: [0x343c34, 0x68603c, 0x948454],
        treeBroad: [0x222c3a, 0x343a3e, 0x524e40, 0x746448, 0x9c8a60],
        fieldTint: [0x9c9470, 0xa89874, 0xb0a080],
        rice: [0x84682c, 0xc89c3c, 0xe8c054],
        riceBlade: [0x6c602c, 0xc89c3c, 0xe8c054],
        fieldSoil: 0x504234,
        stubble: 0x98865c,
      },
    },
    night: {
      clear: {
        ...AUTUMN_SKY,
        cloudEdge: 0x2c5a92, cloudLit: 0x42709e, cloudTop: 0x6a94be,
        grassTint: 0xb8a894,
        grassBlade: [0x3c4030, 0x8c8040, 0xc8b060],
        treeBroad: [0x10202e, 0x1c3038, 0x2c4440, 0x4c6048, 0x8c8c60],
        fieldTint: [0xb0a468, 0xb4a070, 0xbcaa80],
        rice: [0xa87420, 0xf0b02c, 0xffdc50],
        riceBlade: [0x705c20, 0xf0b02c, 0xffdc50],
        fieldSoil: 0x5c4a3c,
        stubble: 0xb8a47c,
      },
      rainy: {
        grassTint: 0x9c9484,
        grassBlade: [0x3c4030, 0x847a44, 0xb4a060],
        treeBroad: [0x121e30, 0x1e2a34, 0x323a38, 0x504e3c, 0x747050],
        fieldTint: [0xa09868, 0xa89870, 0xb0a07c],
        rice: [0x946c20, 0xdca834, 0xf8d050],
        riceBlade: [0x705c20, 0xdca834, 0xf8d050],
        fieldSoil: 0x50443a,
        stubble: 0x988a68,
      },
    },
  },
  ground: { verge: [0xf8e8b0, 0xffdc98], floor: [0xb84828, 0xe49c3c], gardenSoil: 0x6e5238, gardenRow: [0x5c7434, 0xa4a848] },
  // Crimson, russet and the gold of oaks; the persimmons' orange; and what stays dark between them.
  leaves: [0xc8301c, 0xdc7020, 0xe8ac30, 0xf08020, 0x3a5c30],
  plants: {
    susuki: { leaves: 0xf8dca0, bloom: [0xece2d0, 0xfaf4e8] },
    // Red spider lilies, in the daylilies' places and the dayflowers'.
    daylilies: { leaves: 0xc6d4a4, bloom: [0xc0181c, 0xe8342c] },
    dayflowers: { leaves: 0xc6d4a4, bloom: [0xc0181c, 0xe8342c] },
    // Sheaves on their rack, and its poles.
    kudzu: { leaves: 0xe8d8c4, bloom: [0x6a4a34, 0x7a5a3c] },
    // Cosmos.
    hydrangea: { leaves: 0xc8d89c, bloom: [0xe850a4, 0xfde6f6] },
    ajisai: { leaves: 0xc8d89c, bloom: [0xe850a4, 0xfde6f6] },
    hana: { leaves: 0xc0c888, bloom: [0xf4c83c, 0xf8f0dc] },
    daisies: { leaves: 0xd0d494, bloom: [0xb8a0dc, 0xd4c4ec] },
    goldenrod: { leaves: 0xd0d494, bloom: [0xf0b818, 0xf8cc30] },
    grasses: { leaves: 0xf8d094, bloom: [0xe4d0a0, 0xecdcb4] },
    broadleaves: { leaves: 0xe0c894, bloom: [0xb06848, 0xc07850] },
    shoots: { leaves: 0xe4c48c, bloom: [0xe8dcb4, 0xe8dcb4] },
    horsetails: { leaves: 0xe0c08c, bloom: [0xe8e4d6, 0xe8e4d6] },
    weeds: { leaves: 0xf0d8a0, bloom: [0xf2ead8, 0xecd060] },
    foxtails: { leaves: 0xf4e0a0, bloom: [0xd8b878, 0xe4c88c] },
    reeds: { leaves: 0xe8d498, bloom: [0xb09478, 0xc8b090] },
  },
  rainBlooms: [0xe070a8, 0xf4a8cc, 0xfce4f0],
};

/** Rape and milk vetch in flower, in the places of summer's own verge plants (render/vegetation/springPictures.ts). */
const RAPE = { leaves: 0xcce890, bloom: [0xffdc28, 0xfff460] } as const;
const VETCH = { leaves: 0xcce498, bloom: [0xc080d8, 0xd898dc] } as const;
/** No summer towers: small torn clouds and soft veils. */
const SPRING_SKY = { cloudHeaps: 0, cloudTorn: 1, cloudWisps: 0.8, cloudStreaks: 0.35, cloudSoft: 1, cloudSlant: 0.1, cloudShadow: 0 } as const;

/** Spring's thin clouds' shadows, while the sun is out: pale ones. Never none, for by them the sun is known to come through the leaves and off the sea into the carriage (render/light/leafLight.ts, seaLight.ts). */
const SPRING_SHADOW = 0.4;

/** Spring (#367): mirror paddies, cherries among fresh green, a milder sky. */
const SPRING: SeasonColours = {
  hours: {
    day: {
      clear: {
        ...SPRING_SKY, cloudShadow: SPRING_SHADOW,
        skyAway: [0xd4ecf8, 0xb4dcf6, 0x8cc4f2, 0x68aaec, 0x5494e2, 0x3e7ed2],
        skySunward: [0xdcf0f8, 0xbce0f6, 0x94c8f2, 0x70b0ec, 0x5498e2, 0x4080d2],
        waterAway: 0x78b0ec, waterAcross: 0x86baf0, waterSunward: 0x9ccaf4, waterDeep: 0x5c98e0,
        grassTint: 0xf4fcd8, fieldTint: [0xc8ec6c, 0xdcf47c, 0xf0fca0], grassBlade: [0x4c9838, 0x94cc44, 0xd8f07c],
        rice: [0x4c9c38, 0x84c83c, 0xbce458], riceBlade: [0x3c8c3c, 0x88cc44, 0xd0ec68], fieldSoil: 0x80684a, stubble: 0xaac860,
        treeBroad: [0x2c6450, 0x428848, 0x78b43c, 0xb0dc4c, 0xe8f488], treeWood: [0x1e5448, 0x347844, 0x5ca038, 0x98cc44, 0xd8ec70],
        ridge: [0x4c8868, 0x5c94b0, 0x74a8d4, 0x98c4e8], ridgeSunward: [0x4c8868, 0x5c94b0, 0x74a8d4, 0x98c4e8], ridgeLit: [0x78a860, 0x74a4b4, 0x8cb8dc, 0xa8d0f0],
        mountain: 0x78a8d8, mountainSunward: 0x78a8d8, mountainLit: 0x98c0e8,
      },
      rainy: {
        grassTint: 0xbce0b4, fieldTint: [0xb0dc78, 0xc4e284, 0xd4e898], grassBlade: [0x347848, 0x74b04c, 0xbce070],
        rice: [0x3c9440, 0x6cb84c, 0xa4dc64], riceBlade: [0x287c44, 0x64b44c, 0xb0e46c], fieldSoil: 0x4c4434, stubble: 0x749c54,
        treeBroad: [0x164640, 0x246848, 0x489448, 0x78b854, 0xb4e07c], treeWood: [0x103844, 0x184c48, 0x28644a, 0x447c4c, 0x74a45c],
      },
    },
    golden: {
      clear: {
        ...SPRING_SKY, cloudShadow: SPRING_SHADOW,
        // A pale evening, peach into rose, where summer's burns.
        skyAway: [0xfcccb8, 0xf0bcc4, 0xc8bce4, 0x94b0e8, 0x6896dc, 0x5c90e4],
        skySunward: [0xffe49c, 0xffd490, 0xffc09c, 0xf4b4b0, 0xbcb0d8, 0x7ca0e4],
        cloudShade: 0xb49ccc, cloudEdge: 0xf8b494, cloudLit: 0xffccac, cloudTop: 0xfff0d4,
        waterAway: 0x7ca4e0, waterAcross: 0xc4a8dc, waterSunward: 0xffc894, waterDeep: 0x5c84cc,
        fieldTint: [0xf0f084, 0xfcf488, 0xfff49c], grassBlade: [0x4c8434, 0xb0c43c, 0xfcf070],
        rice: [0x4c9438, 0x84c03c, 0xbcdc58], riceBlade: [0x3c8440, 0x88c444, 0xd0e468], fieldSoil: 0x745a40, stubble: 0xb8b856,
        treeBroad: [0x2c5c50, 0x447c48, 0x8cac38, 0xd4d44c, 0xfcf094], treeWood: [0x285c5c, 0x3c7c58, 0x80a440, 0xccc84c, 0xf8e888],
      },
      rainy: {
        fieldTint: [0xb4cc74, 0xccd080, 0xd8d898], grassBlade: [0x3c6c3c, 0x84a044, 0xd0d46c],
        rice: [0x448440, 0x74a84c, 0xacd064], riceBlade: [0x307448, 0x70a84c, 0xc4d868], fieldSoil: 0x5c4c38, stubble: 0x949c58,
        treeBroad: [0x1c4844, 0x306848, 0x648c40, 0xa4a84c, 0xdcd480], treeWood: [0x1c4448, 0x2c5c4c, 0x4c7844, 0x849048, 0xbcb870],
      },
    },
    dusk: {
      clear: {
        ...SPRING_SKY,
        skyAway: [0x987898, 0x686aa4, 0x465498, 0x304286, 0x223272, 0x18285a],
        skySunward: [0xffa45c, 0xdc8070, 0x7c5c98, 0x465096, 0x304282, 0x1e2e68],
        cloudShade: 0x4a4c94, cloudEdge: 0x6a5a98, cloudLit: 0x9a6a98, cloudTop: 0xe09088,
        waterAway: 0x4c5c9c, waterAcross: 0x7c6ca8, waterSunward: 0xe89878,
        fieldSoil: 0x4a4244, stubble: 0x6c7860,
        treeBroad: [0x243850, 0x34505c, 0x4c6a5c, 0x74805c, 0xa88c68], treeWood: [0x283864, 0x344c68, 0x486468, 0x6c7864, 0x9c8868],
      },
      rainy: { fieldSoil: 0x343a48, stubble: 0x4c6058 },
    },
    night: {
      clear: {
        ...SPRING_SKY,
        cloudEdge: 0x2c5a92, cloudLit: 0x42709e, cloudTop: 0x6a94be,
        fieldSoil: 0x44404c, stubble: 0x5c8060,
        treeBroad: [0x0a2034, 0x103448, 0x1c4e58, 0x307064, 0x609c88], treeWood: [0x0c2440, 0x123650, 0x1c4c5c, 0x306c6c, 0x5c9490],
      },
      rainy: { fieldSoil: 0x343a48, stubble: 0x4c6058 },
    },
  },
  ground: { verge: [0xf0f4b4, 0xe8e8a8], floor: [0x7c9a48, 0xa08c5c], gardenSoil: 0x8c7454 },
  // Young leaves, a yellower and a greener; the cherries; and the dark of cedars and evergreen oaks.
  leaves: [0xb4d858, 0x98c45c, 0x8cb860, 0xffd8e8, 0x24503c],
  plants: {
    susuki: RAPE, goldenrod: RAPE, foxtails: RAPE, daylilies: RAPE, himawari: RAPE, imo: RAPE,
    kudzu: VETCH, dayflowers: VETCH, aubergine: VETCH,
    // Petals off the cherries.
    ajisai: { leaves: 0xd8ec9c, bloom: [0xffdce8, 0xffe8f0] },
    weeds: { leaves: 0xe0e69c, bloom: [0xf8e060, 0xf8d040] },
    daisies: { leaves: 0xd4e49c, bloom: [0xfaf0f4, 0xf8e8f0] },
    grasses: { leaves: 0xe8f0a0, bloom: [0xd8dc98, 0xe2e4a4] },
    // Spiraea, which has no rain of blue and pink.
    hydrangea: { leaves: 0xd8ec9c, bloom: [0xfcfcf6, 0xf6f8f0] },
    hana: { leaves: 0xb4d48a, bloom: [0xf0a0b8, 0xf4cc50] },
  },
  rainBlooms: [0xf4f8fc, 0xf8f8f8, 0xfcf8f4],
};

/** Snow (#368; render/snow.ts). Its shade is the hour's. */
export const SNOW = 0xf6f9fd;
/** And in its hollows. */
export const SNOW_HOLLOW = 0xd8e2f6;
/** What is left of a night's blue on it. */
export const SNOW_BY_NIGHT = 0xfcd8b8;

/** Winter (#368, #369): white land and blue shade, warm lamps at night. The land under its snow is earth, straw and dark evergreens. */
const WINTER: SeasonColours = {
  ground: { gardenSoil: 0x5e4c40, floor: [0x6a6a5c, 0x8a7c68] },
  // Twigs in three greys; dead silver grass; and what stays dark.
  leaves: [0xaaa2b2, 0xb0a6ac, 0xa098b0, 0xb89a68, 0x3a5a50],
  hours: {
    day: {
      clear: {
        // Under a low white sun and over white land: no warmth in the light but where it falls on straw, and much of it thrown back up.
        sun: 0xfcfcfc,
        shadowTint: 0x8ca2ca,
        ambient: 0x1e2026,
        bounce: 0x4c5668,
        woodLight: [0xc8d8e6, 0x62708a],
        treeBark: [0x4c444c, 0x94827c],
        mountain: 0x7ca6de,
        mountainSunward: 0x7ca6de,
        mountainLit: 0xffffff,
        ridge: [0x50708c, 0x6488ac, 0xa0c2e6, 0xb8d4f0],
        ridgeSunward: [0x50708c, 0x6488ac, 0xa0c2e6, 0xb8d4f0],
        ridgeLit: [0x84a4bc, 0xa0bcd4, 0xdceaf6, 0xe0eef8],
        fieldTint: [0xf0b078, 0xf4b880, 0xf8c890],
        fieldSoil: 0x7c6650,
        stubble: 0xd0bc94,
        cloudHeaps: 0,
        cloudTorn: 1,
        cloudWisps: 1,
        cloudStreaks: 0.3,
        cloudSoft: 1,
        cloudSlant: 0.05,
        cloudLift: -5,
        skyAway: [0xd0e8f8, 0xb4daf6, 0x96c8f2, 0x7cb8ee, 0x6aacea, 0x4e92dc],
        seaTint: 0x7cacd4,
        seaMid: 0x2878b4,
      },
      // Under cloud the land is the lightest thing in sight, and a cool grey in its shade.
      rainy: { skyAway: [0xe2e8ec, 0xd6dfe5, 0xc6d1da, 0xb8c5d1, 0xabb9c8, 0x9eadbf], skySunward: [0xe8ecee, 0xdce4e8, 0xccd6de, 0xbecad5, 0xb0bdcb, 0xa3b1c2], cloudShade: 0xb4c1ce, cloudDeep: 0xa6b4c4, cloudEdge: 0xbfcad5, cloudLit: 0xcbd5de, cloudTop: 0xe2e8ee, cloudHaze: 0xdfe6ec, hazeAway: 0xb4c2ce, hazeSunward: 0xbccad4, mistAway: 0xd6dfe6, mistSunward: 0xdee5ea, sun: 0xb8c4d6, lampPool: 0.18, woodLight: [0xaebccc, 0x58667a], shadowTint: 0xc8d2e2, ambient: 0x12161c, bounce: 0x343c48, mountain: 0x9cb0c4, mountainSunward: 0x9cb0c4, mountainLit: 0xd4dee8, ridge: [0x3c5864, 0x507080, 0x6c8c9c, 0x8ca4b0], ridgeSunward: [0x3c5864, 0x507080, 0x6c8c9c, 0x8ca4b0], ridgeLit: [0x688490, 0x7c98a4, 0x94acb8, 0xa4b8c4], fieldSoil: 0x6c5a4a, stubble: 0xb8aa90 },
    },
    golden: {
      clear: {
        sun: 0xffe4cc,
        shadowTint: 0x7c84bc,
        bounce: 0x8c8088,
        mountain: 0x7c90cc,
        mountainSunward: 0xb898b4,
        mountainLit: 0xffdcc8,
        ridge: [0x506c84, 0x6080ac, 0x849ccc, 0x9cb0d8],
        ridgeSunward: [0xb88c70, 0xd09c7c, 0xe8ac84, 0xf8c090],
        ridgeLit: [0xc0a890, 0xc8b0a4, 0xd4bcb4, 0xd8c4c0],
        fieldTint: [0xc8b070, 0xd8b078, 0xe0b880],
        fieldSoil: 0x74583f,
        stubble: 0xd4b888,
        cloudHeaps: 0,
        cloudTorn: 1,
        cloudWisps: 1,
        cloudSoft: 1,
        cloudLift: -5,
      },
      rainy: { skyAway: [0xdcd0cc, 0xc8c2c8, 0xb4b4c4, 0xa4a8bc, 0x989eb6, 0x8c93ac], skySunward: [0xf0dcc8, 0xdccec6, 0xc2bcc4, 0xaaacbe, 0x9aa0b8, 0x8c93ac], cloudShade: 0x9c9fb4, cloudDeep: 0x8f94ac, cloudEdge: 0xaaa9b9, cloudLit: 0xbab5be, cloudTop: 0xdccabf, cloudHaze: 0xe6d6ca, sun: 0xb0a8b4, lampPool: 0.3, shadowTint: 0xb4b0c0, bounce: 0x4c4c54, mountain: 0x8094a8, mountainSunward: 0xaca098, mountainLit: 0xb4b4b8, ridge: [0x485c68, 0x5c7080, 0x788c9c, 0x98a4b0], ridgeLit: [0x687880, 0x788890, 0x909ca8, 0xa8b0b4], fieldSoil: 0x64503f, stubble: 0xb4a488 },
    },
    dusk: {
      clear: { bounce: 0x20222e, mountain: 0x38447c, mountainSunward: 0x563c64, mountainLit: 0x646498, ridgeLit: [0x505c7c, 0x5c6490, 0x606898, 0x626a9c], fieldTint: [0xb0a080, 0xb8a484, 0xc0ac8c], fieldSoil: 0x5c4a44, stubble: 0xb8a488, cloudHeaps: 0, cloudTorn: 1, cloudSoft: 1, cloudLift: -5, cloudShade: 0x4a4c94, cloudEdge: 0x6a5a98, cloudLit: 0x9a6a98, cloudTop: 0xe09088 },
      rainy: { cloudShade: 0x48547f, cloudDeep: 0x404b74, cloudEdge: 0x525d88, cloudLit: 0x5e6892, cloudTop: 0x767da4, cloudHaze: 0x7882ac, mountain: 0x4c5c88, mountainSunward: 0x4c5c88, mountainLit: 0x6c7aa4, ridgeLit: [0x344c68, 0x3c5878, 0x486488, 0x547098], fieldSoil: 0x4c4440, stubble: 0x9c9080 },
    },
    night: {
      clear: { shadowTint: 0x2c446e, mountain: 0x24467c, mountainSunward: 0x2c5080, mountainLit: 0x4a6ea2, ridgeLit: [0x204a6c, 0x26547a, 0x2a5886, 0x2c5c8c], fieldTint: [0x989488, 0xa09a8c, 0xa8a094], fieldSoil: 0x54483f, stubble: 0xa89a80, cloudHeaps: 0, cloudTorn: 1, cloudSoft: 1, cloudLift: -5, cloudEdge: 0x2c5a92, cloudLit: 0x42709e, cloudTop: 0x6a94be },
      rainy: { skyAway: [0x3a5480, 0x334b75, 0x2d436b, 0x293d64, 0x26385e, 0x233356], skySunward: [0x3c5682, 0x354d77, 0x2f456d, 0x2a3e65, 0x26385e, 0x233356], cloudShade: 0x24345a, cloudDeep: 0x1f2e51, cloudEdge: 0x2b3c63, cloudLit: 0x34466e, cloudTop: 0x42557e, cloudHaze: 0x3c5280, sun: 0x344c74, mountain: 0x223a62, mountainSunward: 0x243c64, mountainLit: 0x38527e, ridgeLit: [0x22405e, 0x28486c, 0x30507a, 0x365684], fieldSoil: 0x443c38, stubble: 0x8c8474 },
    },
  },
};

export const SEASON_COLOURS: Readonly<Record<Season, SeasonColours>> = { summer: {}, autumn: AUTUMN, winter: WINTER, spring: SPRING };
