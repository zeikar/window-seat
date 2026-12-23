// Time-of-day palettes: the one place colours live (a unit test guards this).
//
// Colours are sRGB `0xRRGGBB` numbers. Every field of a palette entry is a plain number so two
// entries can be blended field by field when the day cycle arrives; Phase 1 ships only golden
// hour. The look is a slice-of-life anime background at golden hour: a warm, saturated horizon
// rising into a clear blue-violet top, cumulus with warm lit tops and lavender undersides, and
// shadows a cool, nearly neutral blue: white in the shade is a cool white, never violet, grey or
// black.

/** One band of the shared toon ramp: it starts at an `N·L` of `from` and lights to `level`. */
export interface RampStop {
  /** `N·L` (0–1) at which this band begins. */
  readonly from: number;
  /** Light level of the band: 0 is the shadow tint, 1 the full sun colour. */
  readonly level: number;
}

/** The painted sky's colours from the horizon up, one at each of SKY_STOPS_DEG (config.ts). */
export type SkyColours = readonly [number, number, number, number, number, number];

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
  /** The sun-side rim's strength (×sun colour) on silhouettes turned to the sun (render/surface.ts). */
  readonly rimIntensity: number;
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
  /** How fast the haze thins with height (per m): its density falls by e every 1/falloff metres up. */
  readonly fogFalloff: number;
  /**
   * The most (0–1) the atmosphere may fade a surface into the sky's light. The light it scatters
   * in is that of the whole path to the sky, too bright for a shorter one: held under this, a far
   * silhouette never melts into the sky behind it.
   */
  readonly fogMax: number;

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

  // Inside the carriage (#66; render/light/cabin.ts), whose ceiling lights are INTERIOR_LIGHT.
  /** The sunlight that falls through the window. */
  readonly cabinSun: number;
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
}

export const GOLDEN_HOUR: Palette = {
  skyAway: [0xfabc98, 0xe8b2ae, 0xa4b4dc, 0x5f93d8, 0x2f6cc6, 0x4a84e4],
  skySunward: [0xffd778, 0xffc67a, 0xf6bd88, 0xa8b2cc, 0x4f8fd4, 0x6499ec],
  groundHaze: 0x7b72a8,

  sunElevationDeg: 12,
  sunAzimuthDeg: 60,
  sun: 0xffd690,
  sunDisc: 0xfff7e6,
  sunGlow: 0xffbf78,
  skyGlow: 0.8,

  shadowTint: 0x7c8095,
  ambient: 0x1c1e28,
  skyLightChroma: 0.1,
  ramp: [
    { from: 0, level: 0 },
    { from: 0.15, level: 0.75 },
    { from: 0.5, level: 1 },
  ],
  rimIntensity: 0.5,
  specularIntensity: 1,

  cloudSun: 0,
  cloudShade: 0xb498b4,
  cloudDeep: 0x8c8cc2,
  cloudEdge: 0xffa46c,
  cloudLit: 0xffc98a,
  cloudTop: 0xfff0c8,
  cloudHaze: 0xffc08a,

  exposure: 1,

  rayleighScale: 1,
  mieScale: 2,
  ozoneScale: 1,
  sunIntensity: 7,

  fogDensity: 2.6,
  fogFalloff: 0.06,
  fogMax: 0.92,

  // Lighter than the shadow tint: a darker one draws a smudge inside the poles' outlines.
  aoTint: 0x9094ac,
  aoStrength: 0.9,

  bloomStrength: 0.25,
  shaftStrength: 0.6,

  cabinSun: 0xffba72,
  cabinSky: 0xffe2d2,
  cabinLand: 0xa39a9c,
  cabinCeiling: 0xf2f3f6,
  cabinWall: 0x8f909c,
  cabinFloor: 0x7a7270,

  gradeLift: 0.03,
  gradeGamma: 0.02,
  gradeGain: 1,
  gradeSaturation: 1.02,
  gradeShadow: 0x5a4a9a,
  gradeShadowStrength: 0.03,
  gradeHighlight: 0xffe0b0,
  gradeHighlightStrength: 0.06,
};

/**
 * What of an hour belongs to its trees (#136; render/vegetation/treeCards.ts), painted from one set
 * of pictures at every hour: five greens each for the broadleaved, the conifers and the woods on
 * the ridges, from the deepest shade to the brightest light; bark in the shade and in the sun; and
 * what a tree's greens are multiplied by, from the coolest tree to the warmest.
 */
export interface TreeHour {
  readonly broad: readonly number[];
  readonly conifer: readonly number[];
  readonly ridge: readonly number[];
  readonly bark: readonly [number, number];
  readonly tones: readonly (readonly [number, number, number])[];
}

export const GOLDEN_TREES: TreeHour = {
  broad: [0x23454f, 0x35615a, 0x86953a, 0xe2ae44, 0xffe394],
  conifer: [0x1e3f4c, 0x2c5555, 0x6f8238, 0xcf9a40, 0xffd985],
  ridge: [0x2c4f58, 0x3c6660, 0x7d8a44, 0xcf9d4c, 0xf6cf82],
  bark: [0x4a3b48, 0xd08a5a],
  tones: [[0.86, 0.95, 1.06], [1.12, 1.03, 0.86]],
};

/**
 * What of an hour belongs to the sky: the sun's place, the sky's colours and the clouds' light.
 */
export type SkyHour = Pick<
  Palette,
  | 'skyAway' | 'skySunward' | 'groundHaze' | 'sunElevationDeg' | 'sunAzimuthDeg' | 'skyGlow'
  | 'cloudSun' | 'cloudShade' | 'cloudDeep' | 'cloudEdge' | 'cloudLit' | 'cloudTop' | 'cloudHaze'
>;

/**
 * High summer's sky, early in the afternoon: the clouds under the high sun, white on a deep, clear
 * blue. Its land is #137's; until then only the tests and comparisons show it (render/skyHour.ts).
 */
export const SUMMER_SKY: SkyHour = {
  skyAway: [0xbfe9f6, 0x8fd2f2, 0x4fa9ea, 0x2380dc, 0x125fc6, 0x0a3f9e],
  skySunward: [0xd2f0f8, 0xa0daf4, 0x5bb1ec, 0x2c88df, 0x1766ca, 0x0d46a6],
  groundHaze: 0x8fb4cc,
  sunElevationDeg: 47,
  sunAzimuthDeg: 112,
  skyGlow: 0,
  cloudSun: 1,
  cloudShade: 0xa6d3ee,
  cloudDeep: 0x80b4e2,
  cloudEdge: 0xc3e2f6,
  cloudLit: 0xe0effa,
  cloudTop: 0xffffff,
  cloudHaze: 0xb4e2f4,
};

/** The palette in use. Phase 1 has only golden hour. */
export const ACTIVE_PALETTE: Palette = GOLDEN_HOUR;

/** Cleared behind the sky dome: matches the horizon, so a first frame never flashes. */
export const CLEAR_COLOR = GOLDEN_HOUR.skySunward[0];

/** The neutral base colour: multiplying by it leaves a baked texture's colours as painted. */
export const NEUTRAL_ALBEDO = 0xffffff;

/**
 * Surface colours, independent of the time of day (the light comes from the palette). Each
 * list runs dark → light; the baked textures paint with them.
 */
export const ALBEDO = {
  grass: [0x3f7a3a, 0x5c9a3f, 0x86b84a, 0xb5d36a],
  /** A paddy seen through its shallow water: wet mud, silt, and the water where it is clear. */
  paddyWater: [0x4a423c, 0x6f665a, 0x9fae9f],
  woodGrain: [0x6b4128, 0x8a5734, 0xa8703f, 0xc38d55],
  /** Concrete utility poles. */
  concrete: [0x8f8a86, 0xaca59e, 0xcdc6bb],
  /** Overhead wires: crisp dark lines against the sky. */
  wire: [0x2b2735, 0x3a3446, 0x4b4458],
  /** A power line's galvanised towers and its wires, far off. */
  pylon: [0x2c2e3a, 0x7d8088, 0x9a9ca2],
  /** Far silhouettes, nearest layer (the tree line) first; aerial perspective pales them further. */
  ridge: [0x2c4a48, 0x3f5a7c, 0x6a76a8, 0x9a98c8],
  /**
   * The same silhouettes' slopes turned to the sun: woods in the last light, a warm rose brown, and
   * ever nearer the silhouette's own colour further off (the light multiplies them).
   */
  ridgeLit: [0x566440, 0x82767a, 0x988a9c, 0x968cb0],
  /** Tints over the grass texture: dry fields between the shades, levees the lightest. */
  fieldTint: [0xa8d08a, 0xf4e6a0, 0xfff4c8],
  /** Young rice standing in the paddy water, and the grassy banks round a paddy. */
  rice: [0x4c7f38, 0x6ea544, 0x93c255],
  /** Grass blades (#64), root → tip: darker at the root, sunlit yellow-green at the tip. */
  grassBlade: [0x3a6b2f, 0x6c9e3c, 0xa9c95a],
  /** Young rice blades standing in the water, root → tip: a cooler, bluer green than the grass. */
  riceBlade: [0x3f7438, 0x5f9c45, 0x8fc163],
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
  /** The sea: a deeper, bluer water than the river, so it stands apart from the sky at the horizon, turquoise over the sand, and dark enough that its waves show under a pale sky. */
  seaWater: 0x1a4a86,
  seaShallow: 0x4a9aa0,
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
 * own light (INTERIOR_LIGHT) shades them, from its own direction (config.ts).
 */
export const CARRIAGE = {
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
  seatBack: 0xb8c4f6,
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
  pileSheen: 0x8e9ed0,
  /**
   * What the pile scatters of the low sun: a clear blue, for the sun's gold turns it a grey near
   * neutral. A paler one would go pink.
   */
  pileSunlit: 0x6683cc,
  /** What the light yarn of its figure glints with: greener than gold, for the low sun is redder. */
  pileGilt: 0xd8f0a4,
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
 * The glass's reflection of the interior in a tunnel: its opacity in full darkness (0–1). Low,
 * so it stays a faint ghost over the wall and lamps.
 */
export const GLASS_REFLECTION_MAX_OPACITY = 0.08;

/**
 * The interior's light: the car's ceiling lights, a clean daylight white, constant whatever
 * the time outside. Its shadow band is a cool blue-grey, darker than the lit band.
 */
export const INTERIOR_LIGHT = {
  /** Light on faces turned to the ceiling lights. */
  lit: 0xfffaf0,
  /** Light in the shadow band: cool, hue-shifted towards blue, and clearly darker. */
  shadowTint: 0x7c86a6,
  /** Fill light added to every band. */
  ambient: 0x15161f,
} as const satisfies Record<string, number>;

/**
 * The ad posters' small palette: fictional, abstract advertising (colour blocks, simple
 * shapes and bars standing in for text). The baked posters paint only with these.
 */
export const POSTER = {
  /** Poster backgrounds: pale papers. */
  paper: [0xfffaf0, 0xe6f1fb, 0xfdeef0, 0xebf6ea, 0xfff3cf],
  /** Bold blocks and shapes. */
  accent: [0xe65a4e, 0xf2973b, 0xf4cd47, 0x58b66f, 0x2ea39c, 0x3b7bd3, 0x7a66c6, 0xee86a9],
  /** Bars standing in for text: a dark headline ink and a lighter body ink. */
  ink: [0x323c5a, 0x8a90a8],
  /** Light parts of a picture: a sun's core, a cup's highlight, white bars. */
  light: 0xffffff,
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
  /** The roof: painted corrugated sheet, a faded rust red; its troughs, and the purlins under it. */
  roof: 0xa65a46,
  roofLow: 0x84442f,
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
  /** The notice board: its frame and roof, and the backing behind its glass. */
  noticeFrame: 0x5f7a6c,
  noticeBack: 0xd9dccb,
  /** The bottle bin beside the vending machine. */
  bin: 0x5d86b5,
  binHole: 0x2c3550,
  /** The planter, its soil's plants and their flowers; the weeds by the kerb. */
  planter: 0xa8694a,
  leaf: 0x9cc83a,
  leafDark: 0x6c9e34,
  weed: 0xb6cf4c,
  flowerPink: 0xef8fa8,
  flowerWhite: 0xfaf4e4,
  /** The hull outlines' colour, darkened by their shader. */
  ink: 0x9a8a80,
} as const satisfies Record<string, number>;

/** The sheets on a station's notice board: papers, headings and blocks, with no writing. */
export const NOTICES = {
  papers: [0xfbf7ea, 0xf3ecd6, 0xe9f0ee, 0xf8e6d8],
  blocks: [0xd9604f, 0x3f7fb8, 0x4f9d72, 0xf0b13f, 0x7d6bb5],
  bar: 0x9a978f,
  pin: 0xc94f43,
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
  /** The line colour, a country green, with the neighbours' names on it. */
  stripe: 0x2f8a5a,
  stripeInk: 0xffffff,
  /** The frame round the panel, and the boards' steel frames and posts. */
  frame: 0x34405e,
} as const satisfies Record<string, number>;

/**
 * The vending machine's face (render/bake.ts, paintVendingFront): fictional, with no brand or
 * writing. A cabinet front with a band of colour along the top, a lit-looking window of drink
 * dummies in abstract colour blocks over rows of buttons, a dark coin panel and a dark take-out
 * slot. It is unlit (night lighting is Phase 3).
 */
export const VENDING = {
  /** The cabinet: its face's ground, and its sides and top. */
  cabinet: 0xf2f4f6,
  /** The band of colour across the top, and a thin stripe along the bottom. */
  band: 0x3b7bd3,
  /** Behind the drink dummies: a pale display case. */
  display: 0xdfe9f2,
  /** The drink dummies: cans and bottles as rounded colour blocks. */
  drinks: [0xe65a4e, 0xf2973b, 0xf4cd47, 0x58b66f, 0x2ea39c, 0x3b7bd3, 0x7a66c6, 0xee86a9, 0xfaf3e3],
  /** The buttons under each row of dummies. */
  button: 0x9aa4b4,
  /** The coin panel and the take-out slot. */
  panel: 0x4a5266,
  slot: 0x22273a,
} as const;

/** A palette colour (sRGB `0xRRGGBB`) as a CSS colour, for Canvas2D painting. */
export function canvasColor(color: number): string {
  return cssRgb(color);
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
  asphalt: 0x77727a,
  roadLine: 0xf1eee4,
} as const satisfies Record<string, number>;

/**
 * The land use's roads, farm tracks and ditches (render/roads.ts, drawn by the middle band's
 * ground material). A lane is the crossing road's asphalt (CROSSING.asphalt). Lists run dark →
 * light.
 */
export const LAND = {
  /**
   * A farm track's packed earth and gravel: its worn wheel ruts, its dusty body, and the dust a
   * shade lighter along its crown (#96's review: no paler, or it reads as planks).
   */
  track: [0x8f7c5e, 0xa59170, 0xad9978],
  /**
   * An irrigation ditch's weathered precast concrete: its walls, and its rims in the light (no
   * paler, or the rims read as boards beside a track).
   */
  ditch: [0x6f6d68, 0x98938a],
  /** The ditch's water under the sky it mirrors: a shallow green-grey. */
  ditchWater: 0x6f8f84,
  /** A house's yard: bare, swept earth, sandier and paler than a farm track, from lot to lot. */
  yard: [0xb7a07a, 0xc9b48c],
  /** A dry field's furrows: its turned soil, and the straw left standing on the ridges between. */
  fieldSoil: 0x6b5530,
  stubble: 0xcfae5c,
  /** A garden's dug soil. */
  gardenSoil: 0x6a5138,
  /** Its rows of vegetables, from lot to lot. */
  gardenRow: [0x47702f, 0x86a544],
} as const;

// Villages and forests (render/villages.ts, render/forests.ts, and the kawara atlas in render/bake.ts)

/**
 * Village surfaces: dark kawara roofs over light walls, as rural Japanese houses are, and the
 * vending machines out front (fictional schemes, no brand, unlit). Lists run dark → light.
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
  blockWall: [0x6f6c69, 0x9f9b94, 0xb9b4a9],
  /** The faded vermilion of a shrine's gate. */
  vermilion: 0xb5452f,
  /** Vending machine bodies (two schemes), their trim, display window and the products in it. */
  vendingBody: [0x24428c, 0xf3f1ea],
  vendingTrim: [0x2f9a6e, 0xe0483c],
  vendingWindow: 0xdde7ee,
  vendingProducts: [0xe65a4e, 0xf2973b, 0xf4cd47, 0x58b66f, 0x3b7bd3, 0xf6f2e6],
  /** The dark panel of a vending machine's slot and buttons. */
  vendingPanel: 0x2c2f38,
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
