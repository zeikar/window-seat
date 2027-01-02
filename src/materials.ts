// Physical parameters per surface (PLAN §6, "Material parameters live only in src/materials.ts").
//
// One row per surface: how rough and how metallic it is, its reflectance, how strongly a normal
// map bends it, its sun-side rim, how soft its ramp's band edges are, whether its highlight is
// stepped and whether it carries hull outlines, and which palette colour is its albedo. The
// surface material (render/surface.ts) takes a row's key, never numbers, so these values live
// here alone (a unit test guards it). Colours stay in palette.ts: a row names its albedo by its
// key there, `TABLE.key` or `TABLE.key.index` (`ALBEDO.concrete.1`), or `NEUTRAL_ALBEDO` for a
// surface whose baked texture carries its colours.

import * as palette from './palette';

/** The palette's surface-colour tables, which a row's albedo can come from. */
export const PALETTE_TABLES = ['ALBEDO', 'CARRIAGE', 'CROSSING', 'FOREST', 'STATION', 'STATION_BOARD', 'TUNNEL', 'VILLAGE', 'WATERSIDE'] as const;
export type PaletteTable = (typeof PALETTE_TABLES)[number];

/** A palette colour by its key: `NEUTRAL_ALBEDO`, `TABLE.key` or `TABLE.key.index`. */
export type PaletteColorKey = 'NEUTRAL_ALBEDO' | `${PaletteTable}.${string}`;

export interface SurfaceParams {
  /**
   * The albedo when the call site gives no colour of its own: a palette key. `NEUTRAL_ALBEDO`
   * for a surface whose baked texture is its colour.
   */
  readonly albedo: PaletteColorKey;
  /** Perceptual roughness, 0 (mirror) to 1; GGX's α is its square. */
  readonly roughness: number;
  /** 0 for a dielectric, 1 for a bare metal (whose albedo is its specular colour). */
  readonly metalness: number;
  /**
   * A dielectric's reflectance at normal incidence (0.04 for most; water 0.02). Under 0.02 it
   * also dims the grazing sheen (Fresnel's f90 = 50 × f0, as in Filament): read as
   * micro-shadowing, for grass, foliage and cloth, whose blades and pile hide their own sheen.
   */
  readonly f0: number;
  /**
   * How strongly a normal map tilts the surface (#51 bakes the maps, slopes up to 1): the
   * tangent-plane slope is scaled by this, so the tilt is at most `atan(normalStrength)`.
   */
  readonly normalStrength: number;
  /** The sun-side rim's strength, 0–1, times the palette's `rimIntensity`. */
  readonly rim: number;
  /**
   * Half-width of the ramp's band edges in `N·L` (0 for edges about two pixels wide, as the
   * Phase 1 toon had). Wider is softer.
   */
  readonly rampSoftness: number;
  /** A hard-edged anime highlight in place of the smooth GGX lobe (a shader variant). */
  readonly steppedHighlight: boolean;
  /** Whether its objects carry inverted-hull outlines (PLAN §6: never terrain or foliage); from Medium up the large ones are inked by the depth edges instead. */
  readonly outline: boolean;
}

/**
 * The stepped highlight (`steppedHighlight`): where the sun's GGX lobe (× π, the ramp's units)
 * passes `at`, the highlight is a flat `level` × the Fresnel colour × the sun; below it, none.
 * `edge` is its least antialiasing half-width, in the lobe's units.
 */
export const STEPPED_HIGHLIGHT = { at: 1, edge: 0.05, level: 1.5 } as const;

/** Most surfaces' band edges: soft, but well clear of the interior's flat faces (Carriage). */
const SOFT = 0.03;

/**
 * The ground's: its flat `N·L` (about 0.21 under the 12° sun) sits about 0.06 above the mid
 * band's edge (PLAN §6, "The sun"), so its softness and its normal maps' tilt together stay
 * well inside that gap, and the paddies never break into band noise (materials.test.ts).
 */
const GROUND_SOFTNESS = 0.015;
const GROUND_NORMAL_STRENGTH = 0.03;

export const SURFACES = {
  /** Utility poles, platforms, the sea wall, bridge piers and tunnel portals. */
  concrete: {
    albedo: 'ALBEDO.concrete.1',
    roughness: 0.9,
    metalness: 0,
    f0: 0.04,
    normalStrength: 0.5,
    rim: 0.5,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: true,
  },
  /** Bare wood over the baked grain: nothing of the ride's now, only the tests' surface probe. */
  wood: {
    albedo: 'NEUTRAL_ALBEDO',
    roughness: 0.8,
    metalness: 0,
    f0: 0.04,
    normalStrength: 0.5,
    rim: 0.5,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: true,
  },
  /** Painted wood: a station's rafters and beam. */
  paintedWood: {
    albedo: 'STATION.rafter',
    roughness: 0.7,
    metalness: 0,
    f0: 0.04,
    normalStrength: 0.3,
    rim: 0.5,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: true,
  },
  /**
   * The village atlas (render/bake.ts): kawara roofs over plastered walls, wooden boards and
   * windows, in one material. Fired-clay tiles have a soft sheen.
   */
  kawara: {
    albedo: 'NEUTRAL_ALBEDO',
    roughness: 0.6,
    metalness: 0,
    f0: 0.04,
    normalStrength: 0.6,
    rim: 0.5,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: true,
  },
  /** Plastered walls (the atlas's walls, once #51's ORM maps tell them apart). */
  plaster: {
    albedo: 'VILLAGE.plaster.1',
    roughness: 0.95,
    metalness: 0,
    f0: 0.04,
    normalStrength: 0.3,
    rim: 0.4,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: true,
  },
  /** Crossing roads. */
  asphalt: {
    albedo: 'CROSSING.asphalt',
    roughness: 0.95,
    metalness: 0,
    f0: 0.04,
    normalStrength: GROUND_NORMAL_STRENGTH,
    rim: 0,
    rampSoftness: GROUND_SOFTNESS,
    steppedHighlight: false,
    outline: false,
  },
  /** The white lines painted on a road. */
  roadPaint: {
    albedo: 'CROSSING.roadLine',
    roughness: 0.8,
    metalness: 0,
    f0: 0.04,
    normalStrength: GROUND_NORMAL_STRENGTH,
    rim: 0,
    rampSoftness: GROUND_SOFTNESS,
    steppedHighlight: false,
    outline: false,
  },
  /**
   * Brushed stainless: the carriage's grab poles, luggage rack and kick plate, with a hard-edged
   * anime highlight. Only partly metallic: brushing and the film on worn steel scatter part of
   * the light diffusely, and a fuller metalness (its diffuse gone) left the poles a muddy grey
   * in the carriage's flat light, which gives a mirror little to reflect.
   */
  stainless: {
    albedo: 'CARRIAGE.stainless',
    roughness: 0.3,
    metalness: 0.75,
    f0: 0.04,
    normalStrength: 0.3,
    rim: 0.3,
    rampSoftness: SOFT,
    steppedHighlight: true,
    outline: true,
  },
  /**
   * Painted steel: station roofs, pillars, frames and railings, bridge girders and crossing
   * signals.
   */
  paintedMetal: {
    albedo: 'STATION.roof',
    roughness: 0.55,
    metalness: 0,
    f0: 0.04,
    normalStrength: 0.2,
    rim: 0.6,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: true,
  },
  /**
   * Painted steel in the colours of the geometry's own vertex colours (pass `vertexColors`),
   * on a neutral albedo: the crossing signals' black-and-yellow masts, arms and backboards,
   * in one draw. Painted metal's parameters otherwise.
   */
  vertexPaintedMetal: {
    albedo: 'NEUTRAL_ALBEDO',
    roughness: 0.55,
    metalness: 0,
    f0: 0.04,
    normalStrength: 0.2,
    rim: 0.6,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: true,
  },
  /**
   * A crossing barrier's arm: a smooth tube under a coat of clear varnish, as `vertexPaintedMetal`
   * else. The coat's gloss is its low roughness, with no layer (and no shader variant) of its own.
   */
  barrierPaint: {
    albedo: 'NEUTRAL_ALBEDO',
    roughness: 0.25,
    metalness: 0,
    f0: 0.05,
    normalStrength: 0,
    rim: 0.6,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: true,
  },
  /** A crossing's unlit signal lens: a polished glass dome. */
  signalLens: {
    albedo: 'CROSSING.lampUnlit',
    roughness: 0.15,
    metalness: 0,
    f0: 0.04,
    normalStrength: 0,
    rim: 0,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: false,
  },
  /**
   * A lit lens, shaded by its own light straight down its axis: fully rough, so no highlight
   * sits on its face and it shows its own red.
   */
  litLens: {
    albedo: 'CROSSING.lampLit',
    roughness: 1,
    metalness: 0,
    f0: 0.04,
    normalStrength: 0,
    rim: 0,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: false,
  },
  /** The carriage's seat moquette: a deep pile, with no highlight to speak of. */
  moquette: {
    albedo: 'CARRIAGE.seat',
    roughness: 1,
    metalness: 0,
    f0: 0.01,
    normalStrength: 0.5,
    rim: 0.2,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: false,
  },
  /** The carriage's painted panels: the wall, the window frame, seams and trim. */
  carriagePanel: {
    albedo: 'CARRIAGE.wall',
    roughness: 0.6,
    metalness: 0,
    f0: 0.04,
    normalStrength: 0.2,
    rim: 0.2,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: false,
  },
  /** Plastic: grab straps. */
  plastic: {
    albedo: 'CARRIAGE.strap',
    roughness: 0.45,
    metalness: 0,
    f0: 0.04,
    normalStrength: 0.1,
    rim: 0.3,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: true,
  },
  /** Printed paper behind a sheen of varnish or film: ad posters and station name boards. */
  paper: {
    albedo: 'CARRIAGE.poster',
    roughness: 0.7,
    metalness: 0,
    f0: 0.04,
    normalStrength: 0,
    rim: 0.2,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: false,
  },
  /**
   * The station's trim (render/stationAtlas.ts): everything on a platform in one material, over
   * its painted atlas, whose maps give each band its own surface's roughness and relief. The row
   * is what Low, which draws no maps, shades it all with: weathered concrete and paint.
   */
  stationTrim: {
    albedo: 'NEUTRAL_ALBEDO',
    roughness: 0.75,
    metalness: 0,
    f0: 0.04,
    normalStrength: 0.5,
    rim: 0.5,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: true,
  },
  /** Corrugated sheet under faded paint: a station's roof (a band of the trim atlas). */
  corrugated: {
    albedo: 'STATION.roof',
    roughness: 0.6,
    metalness: 0,
    f0: 0.04,
    normalStrength: 0.8,
    rim: 0.5,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: true,
  },
  /**
   * A glossy face: a station's enamelled name board, and a band of the trim atlas: the other
   * train's paints, and the plain spot (render/stationAtlas.ts, STATION_PLAIN_UV) from which
   * everything drawn in render/fronts/ takes its normal and its ORM.
   */
  glossPanel: {
    albedo: 'STATION_BOARD.panel',
    roughness: 0.22,
    metalness: 0,
    f0: 0.04,
    normalStrength: 0.1,
    rim: 0.2,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: false,
  },
  /**
   * A house's windows and their frames (bands of the village atlas). Real glass seen head on
   * mirrors a twentieth of what is before it; a painter's window holds the sky. So it is part
   * mirror (its painted sky its reflectance), and old enough to bend what it holds a little.
   */
  windowPane: {
    albedo: 'VILLAGE.glass.1',
    roughness: 0.12,
    metalness: 0.35,
    f0: 0.04,
    normalStrength: 0.08,
    rim: 0.2,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: false,
  },
  /** Window glass (render/Carriage.ts and the tunnel glass shade it themselves, for now). */
  glass: {
    albedo: 'CARRIAGE.glass',
    roughness: 0.05,
    metalness: 0,
    f0: 0.04,
    normalStrength: 0,
    rim: 0,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: false,
  },
  /** Grass over the baked texture: the embankment, the plain, the yards and the forest floor. */
  grass: {
    albedo: 'ALBEDO.grass.2',
    roughness: 1,
    metalness: 0,
    f0: 0.008,
    normalStrength: GROUND_NORMAL_STRENGTH,
    rim: 0,
    rampSoftness: GROUND_SOFTNESS,
    steppedHighlight: false,
    outline: false,
  },
  /** The forest atlas: cedar and broadleaf crowns, and their trunks. */
  foliage: {
    albedo: 'NEUTRAL_ALBEDO',
    roughness: 0.85,
    metalness: 0,
    f0: 0.015,
    normalStrength: 0.6,
    rim: 0.6,
    rampSoftness: SOFT,
    steppedHighlight: false,
    outline: false,
  },
  /** Open water: the paddies, rivers and the sea (WATERS holds what tells them apart). */
  water: {
    albedo: 'WATERSIDE.riverWater',
    roughness: 0.08,
    metalness: 0,
    f0: 0.02,
    normalStrength: 0.4,
    rim: 0,
    rampSoftness: GROUND_SOFTNESS,
    steppedHighlight: false,
    outline: false,
  },
  /**
   * Beach sand and river gravel (the waterside's own material paints them, for now; their
   * baked maps are ready in the sand tile).
   */
  sand: {
    albedo: 'ALBEDO.sand.1',
    roughness: 0.95,
    metalness: 0,
    f0: 0.04,
    normalStrength: GROUND_NORMAL_STRENGTH,
    rim: 0,
    rampSoftness: GROUND_SOFTNESS,
    steppedHighlight: false,
    outline: false,
  },
} as const satisfies Record<string, SurfaceParams>;

/**
 * The waters (render/water/waterShading.ts), over the `water` row's reflectance. How their waves
 * lie and move is config.ts's (WAVES); their own colours are palette.ts's.
 * - `slope`: the steepest slope of the swell and of the ripples: how far the reflection breaks up
 *   (a paddy is nearly a mirror);
 * - `roughness`, near and far: how blurred the reflected sky is, growing with distance, where
 *   a pixel holds many waves;
 * - `lean`, near and far: how far the facets one sees lean to the eye on the whole. Seen along
 *   the surface, a wave's near face hides its far one, so water with waves mirrors a higher,
 *   bluer sky and less of it, which parts the sea from the horizon's glow;
 * - `rise`: the least the mirrored ray rises: keeps the mirror off the horizon's orange band
 *   (hidden by hills over the paddies) and on the pink above it;
 * - `graze`: scales the angle to the surface in the Fresnel term. Below 1 the water mirrors as if
 *   seen more along it: still paddies at 5 to 10° should read as sky, not mud;
 * - `clouds`: how much of the mirrored sky has the clouds in it, where the preset's reflection
 *   does (the PMREM): the pale undersides over a shallow paddy, low contrast between its rows,
 *   greyed the pink and violet it mirrors on Low;
 * - `towers`: how much of the clouds' own painting, laid in where the hour has it there
 *   (render/water/cloudMirror.ts), it holds together: all in a paddy, none in the sea's waves.
 */
export const WATERS = {
  paddy: { slope: [0.05, 0.02], roughness: [0.05, 0.3], lean: [0, 0.05], rise: 0.1, graze: 0.85, clouds: 0.35, towers: 1, glint: [8, 44] },
  river: { slope: [0.13, 0.07], roughness: [0.05, 0.4], lean: [0, 0.1], rise: 0.05, graze: 1, clouds: 1, towers: 0.35, glint: [3, 0] },
  sea: { slope: [0.26, 0.14], roughness: [0.1, 0.5], lean: [0.08, 0.17], rise: 0.05, graze: 1, clouds: 1, towers: 0, glint: [9, 0] },
} as const;
/**
 * The clouds' painting laid in the water (render/water/cloudMirror.ts): `aside`: how far (rad) a wave's
 * slope moves it, which breaks its outline; `strokes`, `breaks`: where it holds together less than the
 * one it breaks up, under the first there is none, and how far a wave's slope counts in that.
 * In the paddies and their ditches (`paddy`, #297, #302) it is whole, for they lie still, only softer than the cloud itself: read `lod` levels
 * down in the painting, four times on top of itself, each `drawn` (rad) nearer the eye than the last;
 * the waves move it `aside` less, and water shows through all of it (`most`: the share it covers at most).
 */
export const CLOUD_IN_WATER = {
  aside: 0.9, strokes: [0.25, 0.85], breaks: 6, 
  paddy: { aside: 0.5, lod: 1, drawn: 0.006, most: 0.92 },
} as const;
/**
 * The paddies' water as a mirror (#302): `tilt`: how far a wave's slope tilts the sky in it; `paler`: as what share of its height over the horizon it shows the sky, paler than overhead as a painter has it; `stars`: how bright they are in it;
 * `clearM`: from where on, and how far off, the land in it goes soft (m); `ruffles`: between which heights of the wind's waves a breath of wind ruffles it, `ruffled` how far that wipes the picture out, `strokes` how many level strokes it lies in to each doubling of the distance where woods are mirrored, and `inWoods` how much of it is left there;
 * `deeper`: how much darker than the things themselves all of it is.
 */
export const STILL_WATER = { tilt: 0.4, paler: 0.6, stars: 0.8, clearM: [35, 130], ruffles: [0.55, 0.85], ruffled: 0.7, strokes: 34, inWoods: 0.55, deeper: 0.94 } as const;
/**
 * The land in the paddies' water (render/water/landMirror.ts, #302): `crownsM`, how far the treetops stand over a wooded ridge's
 * crest; `stretch`: how much taller all of it is drawn than a mirror would have it, as a painter draws it out towards the eye;
 * `crowns`: how deep the crowns bite into the woods' outline (a rise, in metres a metre); `aside`, `breaks`, `strokes`: how far a wave's slope moves
 * what is mirrored along, and towards the eye, and breaks up the light on it; `soft`: how soft the outlines are close by and far off; `far`: how
 * much of the woods is left far off, where the water shimmers; `woodsHaze`, `hillsHaze`: the sky's share over each;
 * `sunward`: how far the woods turn to the sun's own colours towards it; `grove`, `gate`: what share of their height a shrine's grove and its gate have there, being so
 * high so near the water, for each metre the eye is over it: from up on a bank one sees as much more of the water.
 * In spring alone: `thin`, how much of the sky shows through the woods, and `blossom`, through the cherries.
 */
export const LAND_IN_WATER = {
  crownsM: 4, stretch: 1.4, crowns: 0.013, aside: 0.16, breaks: 0.12, strokes: 4, soft: [0.004, 0.02], far: 0.55, woodsHaze: 0.04, hillsHaze: 0.25, sunward: 0.6, grove: 0.06, gate: 0.067, thin: 0.76, blossom: 0.2,
} as const;
/**
 * What a flooded paddy mirrors where the preset's reflection has the clouds in it (Medium and up),
 * in place of its `rise`, `graze` and `clouds` above, which are Low's. A low sun's paddy is the brightest
 * thing on the ground: it takes all of the clouds' light, nearly as much of it close by as far off,
 * from a little higher in the sky than the hills behind it stand.
 */
export const PADDY_MIRROR = { rise: 0.16, graze: 0.35, clouds: 1 } as const;
export type WaterKey = keyof typeof WATERS;

/**
 * A paddy's rice as the ground paints it (render/worldMaterials.ts), in a just planted field and
 * a full one: `wide`, a row's width in rows; `far`, how far the plants hide the water past where the
 * preset's blades stand; and on Low, which has none, `tint`, the green over the whole water, and
 * `line`, how strong its painted tufts are on it (render/vegetation/riceRows.ts, RICE_TUFTS), and their average where they are too small to
 * draw, which is gone between `fadeM` out (m, lateral). `shade`: how much of the water their shade
 * and stems hide in a full field; `mirrored`: how dark the rows stand in the water at their own feet.
 * `low`: how many times faster than it grows a field younger than any of summer's, as spring's are (#362), loses size on Low.
 */
export const PADDY_ROWS = {
  young: { wide: 0.16, far: 0.22, tint: 0.05, line: 1 },
  full: { wide: 0.34, far: 0.8, tint: 0.3, line: 0.85 },
  low: 4,
  fadeM: [30, 60],
  shade: 0.62,
  mirrored: 0.22,
} as const;

/**
 * How the hour's paint lies on every water (palette.ts, waterAway and its fellows):
 * - `across`, `sunward`: between which cosines from the sun's azimuth it passes from the colour away
 *   from the sun to the one across, and on to the sunward one;
 * - `down`, `deep`: between which slopes of the view it deepens, close by, and how far;
 * - `strokes`, `breaks`: how far a wave's slope moves those two passages, which breaks them up;
 * - `shade`, `dark`, `light`: how much its slope darkens or lightens the paint, and the most;
 * - `round`: close round the sun's own direction, from the cosine `none` to `full`, it is `deeper`
 *   by that share, so that the sun's path shows on a sea as bright as gold. It begins 19° from the
 *   sun: the golden hour's stands farther than that outside the frame.
 */
export const WATER_PAINT = {
  across: [0.18, 0.6],
  sunward: [0.52, 0.86],
  down: [0.05, 0.15],
  deep: 0.75,
  strokes: 0.6,
  breaks: 0.25,
  shade: 3.5,
  dark: 0.22,
  light: 0.3,
  round: { none: 0.945, full: 0.98, deeper: 0.7 },
} as const;

/**
 * The sun's glints on every water, as multiples of the palette's sun glow, so in HDR. Both are
 * flat shapes with a soft edge, like the stepped highlight:
 * - `calmM`: the distance (m) by which the facets that glint are half as steep: farther off a wave
 *   is thinner than a pixel, and would sparkle;
 * - `path`: where the facets, as many times as steep as those that mirror the sky as a water's `glint`
 *   says (WATERS), turn the sun to the eye: GGX's denominator at `roughness`, full under `full` and none
 *   over `none`. `glint` also breaks it into so many strokes (radians per doubling of the distance out),
 *   0 for none: `waver`, how far a wave's slope moves one; `thin`, the share of it that is dark, close by
 *   and far off, between `thinM` (m out);
 * - `dash`: the crests whose slope towards the sun passes `none` to `full`, wherever one looks
 *   somewhat sunward, so there are a few with the sun outside the frame; and all round, `allRound` of
 *   them, once the sun stands `high` (the sine of its height, from and to). On `still` water a low sun's path reaches farther aside
 *   than its glint (Palette.edgeLight, #303): level strokes, `rows` to a doubling as `glint`'s, from `from` to `full` of the way round to it, as much as
 *   `open` of the water between them, thinner close by (`nearM`), torn by the waves (`broken`), their edge `soft` or as wide as a pixel, and gone where a pixel spans so much of one (`grain`) and far off (`goneM`).
 */
export const WATER_GLINT = {
  calmM: 220,
  path: { roughness: 0.35, waver: 34, thin: [0.8, 0.05], thinM: [12, 70], full: 0.03, none: 0.1, level: 5 },
  dash: {
    none: 0.07, full: 0.12, level: 1.5, allRound: 0.6, high: [0.35, 0.6],
    still: { from: 0.35, full: 0.95, rows: 46, open: 0.42, broken: 6, soft: 0.12, grain: [0.25, 0.7], level: 1.1, nearM: [2, 34], goneM: [70, 160] },
  },
} as const;

/**
 * The land's relief (#70; render/relief.ts): how far a slope that leans straight to the sun (or
 * away from it) moves the light up (or down) from the flat ground's own level, 0–1 of the way from
 * the shadow tint to the full sun. The flat ground sits just above the shadow band's edge, so
 * these are kept low: a slope shades, it never flips a band.
 * - `grass`, `soil`: the clumps of a verge, a bank or a dry field; `blades`: the broad swells the
 *   grass blades lie in, over the whole field; `meadow`: the same swells down a river valley;
 * - `furrow`: a dry field's furrows; `levee`: the round of a levee's bank; `track`: a farm track's
 *   ruts and crown; `sand`: a beach's hummocks;
 * - `pools`: how far the low sun, coming in between the trunks, lights the forest floor's shade
 *   where it falls (0–1 of the full sun); `dapples`: the same where it comes down through a bright wood's
 *   leaves (#351), `dappleShade` of it left between them, and whose moss is `moss` as light as the land's grass;
 * - `tone`: how much brighter (or darker) the same slope is in the sky's light, in sun or shade.
 */
export const LAND_FORM = { grass: 0.2, blades: 0.08, meadow: 0.5, soil: 0.35, furrow: 0.12, levee: 0.45, track: 0.2, sand: 0.25, pools: 0.5, dapples: 0.9, dappleShade: 0.55, moss: 0.6, tone: 0.3 } as const;

/**
 * The far ridges' relief, on the layers that have it (config.ts, RIDGE_RELIEF; nearest first): how
 * strongly the crest's own slope (rise per metre) and the baked crowns or spurs (−1…1) lean the
 * hillside to the sun, and between which leans (as render/relief.ts's `form`) it passes from the
 * shadow band to full light.
 */
export const RIDGE_FORM = { crest: 1.6, relief: [0.55, 0.58, 0.9, 0.9], dark: -0.5, lit: 0.9 } as const;

/**
 * The wooded hills' masses of light (#353): a back or a spur is lit at its head and goes dark down to `down` of its height,
 * so each stands off the one behind it by a step. How far that leans the leaves to the light and out of it
 * (`lean`), how dark and how light it makes their greens (`level`), from what height (`hillM`) a spur has a head of its own, and how far a slope towards the sun or away from it leans
 * them (`slope`, for a rise of 1). Out of the light a wood is one quiet, bluer body: how much nearer its light and shade draw together (`calm`) and its greens to the ridge's own paint (`blue`).
 * A card of crowns leans out of the light to its foot by `foot`, so that no edge shows where it ends on the slope.
 */
export const WOODED_FORM = { down: [0.02, 0.46], lean: 0.75, level: [0.62, 1.2], hillM: [6, 12], slope: 0.25, calm: 0.4, blue: 0.5, foot: 0.34 } as const;

/**
 * The light inside the carriage (#66; render/light/cabin.ts), which its surfaces shade in:
 * - `lamp`, `lampAtFloor`: the ceiling lights' share of the palette's interior light at `lampHeightM`
 *   and up, and at the floor: under 1, so that the interior stays calmer than the window;
 * - `contact`, `contactFloor`, `contactM`, `contactRays`: the contact shading: how much of the light a
 *   wholly closed corner loses, the least it keeps, how near a thing must be to count, and how many
 *   directions are tried at each vertex;
 * - `sunWrap`: the `N·L` by
 *   which it is full, its terminator soft below that; `edge`, `edgeSpread`: the half-width (m) of its
 *   shadows' soft edges at the glass, and what each metre from it adds; `passingEdge`: the same of another
 *   train's ends, out beside us (#177);
 * - `glossBelow`: surfaces smoother than this reflect the room; `blur`: how far their brushing
 *   blurs the windows in it; `across`: how bright the windows across the aisle are to the one ahead;
 *   `along`: how much dimmer the room is along the car;
 * - `cap`: the brightest any of it gets, under where bloom starts.
 *
 * At the hours of a low sun (palette.ts, cabinGlow; #303), over that:
 * - `thrown`: the narrow panes across the aisle throw the sun back on what faces the room, from `deg` up, `share` as strong, `onPile` of it in the
 *   pile's sunlit colour with so much of its `gilt`, its edges softer by `spread` for each metre it comes: over the seats' backs
 *   and the wall beside the window, with the shadows of the frames and of the grab poles (`poleM` half their width with its soft edge). It
 *   leans by `slant` along the car for each metre up, as the light on the seats does, and falls in `bars` (m past the mullion, from and to, and how strong), fainter along the bench;
 * - `wash`: the warm light that fills the car on the side it comes in: `share` of the sun's, of which `even` lies everywhere, `turned` on what is turned
 *   that way, and `along` more on each metre of the wall it streams towards. It has been from wall to wall: `cream` of its gold is white by then;
 * - `gold`: the band of it down steel, where that mirrors the way to the sun within this cosine, and how much of the sun's it is.
 *
 * `gap`: what falls in through a break in the rain's cloud (#304): `changes`: by how far closed a sky the sun's light begins to go and is gone, and the break's is whole; how strong, how steeply across the seats (up for each metre in), and in patches how close along them (rad a metre), soft between two heights of their waves; `back`: the share of it the panes across the aisle throw on the seats' backs, that much less of what gilds them, from and to how high up them (m), as it falls `inM` out on the seat.
 *
 * `night`: the ceiling's lamps as one sees them by night (palette.ts, cabinNight; #305), in soft pools `pitchM` apart along the car (`pileM` on the seats), each whole within `full` of that from its middle and
 * gone by `none`, the weakest `least` as strong: on the seats, leaning by `slant` along for each metre up, `onPile` of the pile's own lamplit colour, over `cloth`, what the light between them
 * does to the blue; on the wall between two heights (m), the light there out of a pool and in one, and at the `low` one so much of it; along the frames, a gleam every `frameM`, the light between them and in one; on steel, bands of the ceiling's gold, down a pole every `poleM`: how much of what it mirrors is left between them, and how strong they are.
 */
export const CABIN = {
  lamp: 0.42,
  lampAtFloor: 0.33,
  lampHeightM: 2,
  contact: 1.3,
  contactFloor: 0.22,
  contactM: 0.6,
  contactRays: 24,
  sunWrap: 0.45,
  edge: 0.012,
  edgeSpread: 0.07,
  passingEdge: 0.35,
  glossBelow: 0.5,
  blur: 0.14,
  across: 0.85,
  along: 0.55,
  cap: 1.1,
  thrown: { deg: 7, slant: 0.9, share: 0.45, onPile: 0.92, gilt: 0.32, own: 0.2, spread: 0.008, poleM: 0.05, bars: [[0.02, 0.4, 1], [0.49, 0.68, 0.7], [0.77, 0.85, 0.38]] },
  wash: { share: 0.2, even: 0.3, turned: 0.7, along: 0.16, cream: 0.8 },
  gold: { from: 0.66, share: 0.8 },
  gap: { changes: [0.1, 0.5, 0.75], level: 1.2, lift: 0.95, along: 5.2, patches: [-0.55, 0.6], back: { share: 0.4, gilded: 0.75, inM: 0.33, fromM: [0.02, 0.2], toM: [0.24, 0.42] } },
  night: { pitchM: 1.5, pileM: 0.83, full: 0.04, none: 0.38, least: 0.35, slant: 0.9, onPile: 0.3, cloth: [0.55, 1.75, 1.3], wallM: [0.75, 1.9], wall: [1.7, 4.7], low: 0.4, frameM: 0.85, frame: [0.8, 2.4], poleM: 0.42, steel: [0.7, 1] },
} as const;

/**
 * The seat's moquette in that light: its seats' shape and its pile (m, and shares of the light):
 * - `rollM`, `rollLit`, `rollShade`: how far from a seam a seat's pile rolls down into it, and how much
 *   lighter and darker its two sides are; `grooveM`, `groove`: the seam's own dark line;
 * - `wear`: how far the middle of a seat is worn towards the sheen's paler colour;
 * - `sheen`, `sunSheen`: how much of the room's light and of the sun the pile's tips scatter seen along
 *   them, in the cloth's own blues (CARRIAGE.pileSheen, the palette's cabinPile); `gilt`: how much of the sun
 *   the figure's light yarn glints with there (its cabinGilt), `giltAt` being how light it is woven;
 * - `sunWrap`: the `N·L` by which the cloth has all the sun, high, so that its shape shows; `crown`: how
 *   far a seat's sides turn away from its middle, which the light takes; `own`: how much each seat
 *   differs from the next; `fade`, `fadeM`: how much of the sun is lost over that depth of the seat;
 * - `glowOnBack`, `glowHalfM`: the sunlit seat's glow on the back above it, and the height that halves it.
 */
export const PILE = {
  rollM: 0.07,
  rollLit: 0.12,
  rollShade: 0.2,
  grooveM: 0.008,
  groove: 0.55,
  wear: 0.07,
  sheen: 0.35,
  sunSheen: 1.8,
  gilt: 1.3,
  giltAt: 0.06,
  sunWrap: 0.95,
  crown: 0.3,
  own: 0.12,
  fade: 0.4,
  fadeM: 0.55,
  glowOnBack: 0.2,
  glowHalfM: 0.08,
} as const;

export type SurfaceKey = keyof typeof SURFACES;

/**
 * How strongly a lit window shines by day's end: its painted lamplight (the village atlas's alpha,
 * render/houseAtlas.ts) times this is added to what lights it, so its lamp passes bloom's threshold
 * (config.ts, BLOOM) and its edges stay under it.
 */
export const WINDOW_GLOW = 2.2;
/** A vending machine's front once it is lit (#139), over its panel's alpha. */
export const VENDING_GLOW = 1.25;

/** The surface keys, in table order. */
export const SURFACE_KEYS = Object.keys(SURFACES) as SurfaceKey[];

/** The palette colour (sRGB `0xRRGGBB`) a key names, or undefined when it names none. */
export function paletteColor(key: string): number | undefined {
  if (key === 'NEUTRAL_ALBEDO') return palette.NEUTRAL_ALBEDO;
  const [table, name, index, ...rest] = key.split('.');
  if (!table || !name || rest.length > 0 || !(PALETTE_TABLES as readonly string[]).includes(table)) return undefined;
  const entry = (palette as unknown as Record<string, unknown>)[table];
  if (typeof entry !== 'object' || entry === null || !Object.hasOwn(entry, name)) return undefined;
  let value: unknown = (entry as Record<string, unknown>)[name];
  if (index !== undefined) {
    if (!Array.isArray(value) || !/^\d+$/.test(index)) return undefined;
    value = value[Number(index)];
  }
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 2 ** 24 ? value : undefined;
}

// Baked normal and ORM maps (#51; render/bakeMaps.ts bakes them at startup).

/**
 * The tiles with baked normal and ORM (occlusion, roughness, metalness) maps: the painted
 * tiles of render/bake.ts (their relief follows what is painted), the kawara atlas (roof tiles,
 * plastered walls and foliage in bands, each band its own surface's), the
 * station's trim atlas (its relief painted beside its colours: render/stationAtlas.ts), and
 * concrete and asphalt, which have no painted tile and take their relief from noise alone.
 */
export const MAP_TILES = ['grass', 'woodGrain', 'moquette', 'sand', 'concrete', 'asphalt', 'station', 'kawara'] as const;
export type MapTile = (typeof MAP_TILES)[number];

/**
 * The tiles with no painted colour to line up with, mapped by the object's position (a box
 * projection, the tile's size in metres) rather than by the geometry's UVs, which poles,
 * platforms, walls and roads don't lay out for a tiling texture.
 */
export const PROJECTED_MAP_TILES: readonly MapTile[] = ['concrete', 'asphalt'];

/**
 * The atlases: one material draws every band, so each band's relief is baked at its own
 * surface's `normalStrength` (the walls' plaster's, the roof's kawara's), and the material
 * bends the map at full strength ({@link surfaceNormalStrength}). An atlas's maps follow its
 * UVs, so a surface draws them only over the atlas's colours (its material's `map`); with any
 * other map, or none, it draws flat (render/surface.ts).
 */
export const ATLAS_MAP_TILES: readonly MapTile[] = ['kawara', 'station'];

/**
 * The tile each surface's maps come from. A tile's ORM is its surface's: the roughness of
 * {@link surfaceOrmRange}, so a tile has one surface (the atlas, one per band). A surface not
 * listed draws flat, with its row's roughness and metalness.
 */
export const SURFACE_MAPS: Readonly<Partial<Record<SurfaceKey, MapTile>>> = {
  grass: 'grass',
  wood: 'woodGrain',
  moquette: 'moquette',
  sand: 'sand',
  concrete: 'concrete',
  asphalt: 'asphalt',
  kawara: 'kawara',
  plaster: 'kawara',
  foliage: 'kawara',
  stationTrim: 'station',
};

/**
 * How far a baked ORM map moves a surface from its row: its roughness by up to `roughness`
 * either way (inside 0–1), and its ambient occlusion by a crevice down to `occlusion` of a
 * ridge's. Metalness stays the row's. The occlusion dims the sky's light (the shadow band's
 * tint and the ambient) in full, and the sun's by `sun` of it: under the golden hour's low
 * sun a crevice's walls shade its floor too, and in the ramp's flat bands that is what draws
 * the relief, as a painter darkens the cracks.
 *
 * Each tile's (and atlas band's) occlusion is scaled to a mean of 1, so the relief moves light
 * between its crevices and ridges and the surface as a whole, near or far (its mipmaps keep the
 * mean), is as bright as its row: the palette's tuning holds on every preset.
 */
export const ORM_VARIATION = { roughness: 0.08, occlusion: 0.55, sun: 0.5 } as const;

/**
 * The ORM map stores occlusion over this (a byte holds 0–1): a mean-1 occlusion reaches past 1
 * on ridges, up to 1 / ORM_VARIATION.occlusion.
 */
export const ORM_OCCLUSION_SCALE = 2;

/**
 * Grass blades and rice tufts (#64; render/vegetation/grass.ts), which shade in the surface
 * family's ramp but are drawn by their own instanced material:
 * - `normalBlend`: how far a blade's normal leans to the ground's (up), 0–1. A blade's own
 *   normal turns every which way, and through the ramp its faces would flicker between bands;
 *   leaned to the ground's, the grass lights as the field under it does, with only a little
 *   variation left, so the cel bands stay calm;
 * - `rampSoftness`: the ramp's band-edge half-width, as a surface row's;
 * - `rootOcclusion`: the light left at a blade's root (the sky's and the sun's), rising to 1
 *   at its tip, as in a painted meadow, darker in the depths;
 * - `translucency`: the sunlight passing through a blade seen against the sun (it is in front
 *   of the camera at golden hour), times the blade's colour, rising to the tip;
 *   `translucencyPower` sharpens it about the sun's direction;
 * - `straw`: how far a dry field's grass turns to the straw of its stubble, where that stands.
 */
export const BLADES = {
  grass: { normalBlend: 0.8, rampSoftness: 0.03, rootOcclusion: 0.55, translucency: 0.55, translucencyPower: 2, straw: 0.7 },
  rice: { normalBlend: 0.75, rampSoftness: 0.03, rootOcclusion: 0.6, translucency: 0.45, translucencyPower: 2 },
} as const;

/** What a paddy's greens are multiplied by, field by field (#302): from a deep, cool field's to one of a lit yellow-green. */
export const RICE_TONES = [[0.74, 0.88, 0.96], [1.24, 1.08, 0.66]] as const;
/** And those of a ripe field (#362), over the season's gold: a little deeper or paler, and no greener. */
export const RIPE_TONES = [[0.94, 0.92, 0.9], [1.06, 1.06, 1.04]] as const;
/** How far a ripe field keeps its own gold (0-1), lit by how bright the light is and not by its colour: blue moonlight turned it olive, and a low sun brown. */
export const RIPE_HOLD = 0.75;
/** The soybeans' green against the rice's of the hour, whose blades and field they are painted from: deeper and cooler (#223). */
export const BEAN_GREEN = [0.42, 0.7, 0.72] as const;
/** And the sweet potatoes' (#238): deeper, their young leaves reddish. */
export const POTATO_GREEN = [0.36, 0.46, 0.6] as const;

/**
 * How strongly a surface's material bends its baked normal map: its row's `normalStrength`, or
 * for an atlas (whose bands carry their own) all of it.
 */
export function surfaceNormalStrength(surface: SurfaceKey): number {
  const tile = SURFACE_MAPS[surface];
  return tile && ATLAS_MAP_TILES.includes(tile) ? 1 : SURFACES[surface].normalStrength;
}

/** A closed range [min, max]. */
export type Range = readonly [number, number];

/**
 * The ranges a surface's baked ORM channels keep to (occlusion, after ORM_OCCLUSION_SCALE;
 * roughness; metalness). Occlusion, a mean of 1 over a tile with crevices down to
 * `ORM_VARIATION.occlusion` of its ridges, lies between that and its inverse.
 */
export function surfaceOrmRange(surface: SurfaceKey): { readonly occlusion: Range; readonly roughness: Range; readonly metalness: Range } {
  const row: SurfaceParams = SURFACES[surface];
  return {
    occlusion: [ORM_VARIATION.occlusion, 1 / ORM_VARIATION.occlusion],
    roughness: [Math.max(row.roughness - ORM_VARIATION.roughness, 0), Math.min(row.roughness + ORM_VARIATION.roughness, 1)],
    metalness: [row.metalness, row.metalness],
  };
}

/** A surface's default albedo (sRGB `0xRRGGBB`): its row's palette colour. */
export function surfaceAlbedo(surface: SurfaceKey): number {
  const color = paletteColor(SURFACES[surface].albedo);
  if (color === undefined) throw new Error(`surface ${surface}: no palette colour ${SURFACES[surface].albedo}`);
  return color;
}

/**
 * The shader defines a row adds to the surface material, beyond the preset's and the
 * material's own (a map, vertex tints): each distinct set is a program variant of its own.
 */
export function surfaceDefines(surface: SurfaceKey, maps = true): Record<string, string> {
  const defines: Record<string, string> = {};
  if (SURFACES[surface].steppedHighlight) defines.SURFACE_STEPPED_HIGHLIGHT = '';
  const tile = SURFACE_MAPS[surface];
  // A projected tile is the same variant: the material's uniform picks the projection.
  if (tile && maps) defines.SURFACE_NORMAL_MAP = '';
  return defines;
}

/**
 * The distinct sets of row defines across the table, the default (none) among them: the
 * surface family's program variants per output it draws to (e2e/budgets.ts, SURFACE_PROGRAMS),
 * on a preset that draws the baked maps (`maps`) or one that draws every row flat.
 */
export function surfaceDefineCombinations(maps = true): number {
  return new Set(SURFACE_KEYS.map((key) => JSON.stringify(Object.keys(surfaceDefines(key, maps)).sort()))).size;
}

/**
 * A drop on the window as it is painted (#190, render/rain/glassDrops.ts), in shares of its radius and opacities:
 * - `horizon`, `bow`, `soft`: where the land above meets the sky below in it, how it bows and how softly;
 * - `dark`, `bright`: how much each covers at the drop's edge, `clear` of that at its middle;
 * - `rim`, `rimDark`, `rimAlpha`: the line of shade round it: how wide, how much of the dark it is, how plain;
 * - `speck`, `speckAlpha`: its speck of light; `hang`: how far the biggest hang down from their place;
 * - `wake`: a runner's: how wide against the drop, how plain its two sides are, and how long it shows (s);
 * - `lamp`: how brightly a lamp outside shows in one, and how near it on the glass (m²) half as brightly; `cabin`: how much of the
 *   carriage's own light shows by night in a drop's bright side and its speck, and in the rain outside.
 */
export const GLASS_DROP = {
  horizon: 0,
  bow: 0.35,
  soft: 0.3,
  dark: 0.62,
  bright: 0.8,
  clear: 0.45,
  rim: 0.13,
  rimDark: 0.6,
  rimAlpha: 0.42,
  speck: 0.16,
  speckAlpha: 0.8,
  hang: 0.35,
  wake: { wide: 0.34, dark: 0.3, bright: 0.42, s: 1.7 },
  lamp: { bright: 2.2, near: 0.06 },
  cabin: { body: 0.1, gleam: 0.75, outside: 0.05 },
} as const;

/**
 * The falling rain (#190, render/rain/streaks.ts), by layers from the window outwards: how far beyond the glass each falls (m), and
 * how plain it is there. `wide`: half a streak's width (m), `shutter`: how long an eye blurs a drop over (s), `fall`: how fast it falls (m/s);
 * `blown`: the ride's speed (m/s) at which the train's own air carries it half as fast past the window as the land goes, so that
 * it always slants less than the drops on the glass run;
 * `skyward`: how much of that shows against the sky.
 */
export const RAIN_STREAK = {
  depths: [4.2, 6, 8.5, 12, 17, 25, 37, 55],
  shares: [0.012, 0.028, 0.06, 0.12, 0.18, 0.2, 0.2, 0.2],
  alpha: [0.24, 0.32, 0.4, 0.48, 0.54, 0.58, 0.58, 0.54],
  wide: 0.0026,
  shutter: 1 / 36,
  fall: 9,
  blown: 20,
  skyward: 0.4,
  half: 0,
  sway: 0,
} as const;
/**
 * The same as snow (#369): flakes, `half` as wide (m, give or take half of it), so the near ones large and soft and the far ones specks. They fall slowly, and the faster the more the train stirs
 * the air (`stirred`, of its speed past the window), swaying by so much (m); the eye blurs them over a shorter time, so that they stay flakes at speed and drive back without drawing out into lines.
 */
export const SNOW_FLAKE = { half: 0.027, sway: 0.16, shutter: 1 / 90, fall: 1.05, stirred: 0.16, blown: 20, skyward: 0.85 } as const;

/**
 * The break in the rain's cloud as the sky has it (#304, render/Sky.ts; where it stands is config.ts's RAIN_GAP), in the view's tangents: `half`: how far to either side of its middle it is
 * drawn at all, `down` how far under the horizon and `over` how many of its half heights up; `tilt`: how far it slants; `masses`: how often the painted masses its edge is
 * torn after come round in the view, `torn` how deep, `even` what of them is neither in nor out; `least`: how much of it there is as it opens, `comes` over how much of that it comes out; `edge`: how far in
 * its edge is whole, where it is crisp and where it is soft, and how much of the light comes through right at it (`thin`); `about`, `lit`: how far the cloud round it is lit, and how much; `levels`: the light within the edge, and of its `heart`, which
 * stands `at` a place in it, `half` its size, is `torn` and `soft` in its turn, and goes so far over to `white`.
 */
export const GAP_SKY = {
  half: 0.5, down: -0.02, over: 3.4, tilt: 0.2, masses: [1.1, 5.2], torn: 1.4, even: 0.4, least: -0.5, comes: 0.25, edge: [0.18, 0.9], thin: 0.7, about: 1.3, lit: 0.55, levels: [0.9, 1.6],
  heart: { at: [0.25, -0.12], half: [0.62, 0.72], torn: 1.1, soft: 0.45, white: 0.6 },
} as const;

/**
 * Wet things (#190, render/rain/wet.ts), by how wet they are (0–1), each its share at the wettest:
 * - `dark`, `rich`: how much darker what soaks is, and how much more of its own colour it keeps, times `grass` for grass; `leaves`: how much lighter the
 *   lit sides of leaves shine; `blooms`: how light the hydrangeas' heads are against the hour's light, their shaded sides against that, and how much lighter their leaves; `upright`: how wet what stands upright is
 *   against what lies open to the sky;
 * - `sheen`, `puddle`: how much of the sky wet ground mirrors, and standing water on it, of that
 *   `seen` so much from straight above; `patchM`: how broad the puddles lie (m);
 * - `ring`: how plainly the drops' rings show on water, and `splash` on wet ground, out to `splashM`;
 *   `ringM`: a ring's cell at `ringAt` metres out, twice as wide twice as far; `rate`: how many fall in each a second.
 */
export const WET = {
  dark: 0.36,
  rich: 0.3,
  grass: 0.6,
  leaves: 0.14,
  blooms: { level: 1.7, shade: 0.7, leaves: 0.5 },
  upright: 0.45,
  sheen: 0.45,
  puddle: 0.9,
  seen: 0.34,
  patchM: 2.6,
  ring: 0.5,
  splash: 0.8,
  splashM: 30,
  ringM: 0.5,
  ringAt: 8,
  rate: 1.1,
} as const;

/**
 * The snow that lies on the land in winter (#368; render/snow.ts).
 * - `bright`: how much lighter than its paint (palette.ts, SNOW) it is drawn, which the grade would leave a grey, and how many times that by `night`, when it is what one sees the land by; `moon`: how much of the moon's light it takes then, which would burn out on it;
 * - `hollow`: how much of the sun's light a hollow is out of; `away`: a roof lies in one all over where it takes less of the sun than this much of what level ground does;
 * - `thrown`: on a roof, how much of the sky's light is the land's own, thrown back at it;
 * - `ink`: how light the outline is along the top of what carries it, of its shade;
 * - `lamps`: how much of a lamp's pool it takes, as light as it is by itself, and half so of the train's windows; `gold`: how much greener a warm one's is there, so that it is gold on its blue and no rose, and by what share of that the train's own; `small`: how many times as strong a house's window's and a vending machine's are, and `wider` how many times as far the first reaches, over the garden's wall;
 * - `turn`: it lies on what is turned up by more than this (a normal's y; the step is at their middle); `thin`: not on what bends faster than this (1/m), a wire or a pipe;
 * - `strokes`: its hollows, a painter's strokes: `longM` along the line, `rows` of them to each doubling of the distance out from `nearM`, drawn where their waves pass `from`, under a sun on the horizon and under one `highSun` high (its direction's y), by an edge so `soft`; as `pale` there, and whole in their `heart`, which begins so much farther in; `tone`: how blue, and on a `roof`;
 * - `eave`: how deep it lies on a roof (m), from how far up an edge (0–1, its foot to the snow's top) it covers it, below where it is round and blue, and how much its lip goes up and down;
 * - `tracks`: a lane's two wheel tracks, their middles from the lane's and half as wide (m), how blue the trodden snow beside them is;
 * - `swept`: a platform is clear as far back as this (m from its edge), by a border that goes in and out so much;
 * - `stubble`: how plainly the straw of a cut field stands out of it; `tufts`: the verge's tufts of dead grass stand one to a `share` of its places, `everyM` along the line (a whole number to RAIN.rings.wrapM) and `rows` of them to a doubling of the distance out;
 * - `leaves`: on a tree, what of its painted masses is turned up by this much; `hedge`: on leaves drawn on an upright face, those whose green is lighter than this (and no cat);
 * - `mountain`: how far apart a far mountain's spurs stand, by its distance.
 */
export const SNOW_LIES = {
  bright: 1.08,
  night: 3.2,
  moon: 0.3,
  hollow: 0.62,
  turn: [0.3, 0.46],
  thin: [9, 14],
  strokes: { longM: 26, rows: 2.6, nearM: 6, from: [-0.05, 0.3], highSun: 0.5, heart: 0.45, soft: 0.1, pale: 0.4, tone: 0.8, roof: 0.7 },
  away: 0.9,
  ink: 0.62,
  lamps: 0.3,
  gold: 0.2,
  train: 0.4,
  small: 2.6,
  wider: 1.7,
  thrown: 0.65,
  eave: { deepM: 0.13, foot: 0.3, round: 0.56, wave: 0.045 },
  tracks: { atM: 0.78, halfM: 0.2, packed: 0.35 },
  swept: { fromM: 3.5, wave: 0.28 },
  stubble: 0.8,
  tufts: { everyM: 2.56, rows: 3.5, share: 0.36 },
  leaves: { turn: [0.12, 0.3] },
  hedge: [0.24, 0.32],
  mountain: { wide: 0.062 },
} as const;
