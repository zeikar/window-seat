import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Sphere,
  Vector2,
  Vector4,
  type IUniform,
} from 'three';
import { BLADE_SHAPES, EDGE_LIGHT, GRASS, GRASS_CREEP_M, LAND_SWELL, LEVEE_HEIGHT_M, LEVEE_WIDTH_M, MIDDLE_BAND_MIN, POTATOES, RICE, RIVER_VALLEY_LEVEL_FROM_M, RIVER_VALLEY_LEVEL_TO_M, RIVER_VALLEY_SIDE_M, SEASON_FIELDS, WIND, WIND_WAVES } from '../../config';
import { BEAN_GREEN, BLADES, LAND_FORM, POTATO_GREEN, RICE_TONES, RIPE_HOLD, RIPE_TONES } from '../../materials';
import { hash } from '../../sim/random';
import type { Season } from '../../sim/season';
import { dryCrop } from '../../world/crops';
import type { ChunkDescription, GroundCover, GroundStrip } from '../../world/generate';
import { TUNNEL_HILL_REACH } from '../../world/tunnel';
import { AERIAL_GLSL } from '../atmosphere/aerial';
import { SUN_FLAT_GLSL } from '../atmosphere/luts';
import { bakeSurfaceMaps } from '../bake';
import type { FeatureLayer, LayerFactory, LayerFrame, LayerKind } from '../ChunkBuilder';
import { receiveShadows, SHADOW_FRAGMENT_GLSL, SHADOW_VERTEX_GLSL } from '../light/shadows';
import { PRESETS, type QualityPreset } from '../quality';
import { creep, CREEP_GLSL, RELIEF_GLSL } from '../relief';
import { LOOK_UNIFORMS_GLSL, SURFACE_RAMP_GLSL, type Look } from '../surface';
import { skyColorUniforms } from '../worldMaterials';
import { RICE_ROWS_GLSL, riceAlong, riceAlongLean, riceGrowth, riceOffset, riceRange, rowCrop } from './riceRows';
import { updateWaves, waveOffset, Wind, WIND_WAVES_GLSL } from './wind';

// Dense instanced grass and rice with wind (#64; PLAN §6, "Vegetation"), in the middle band, on
// the presets whose `grass.rangeM` is above 0 (Medium to 50 m, High to 100 m, Ultra to 150 m and
// denser). Low draws none: its ground keeps its shader rows (render/worldMaterials.ts), and its
// programs, draws and startup are as they were.
//
// Each middle slot draws its grass in one instanced draw of a clump of blades, with no
// per-instance attribute: the vertex shader places clump `gl_InstanceID` itself, from the
// slot's small table of cover regions (uniforms, built from the chunk's ground strips at each
// build: {@link grassTable}), a hash and the slot's seed. A region is a rectangle of the slot's
// ground (chunk-local `x`, lateral) with a grid of `cols` × `rows` cells, one clump per cell,
// and the index of its first clump; the shader finds a clump's region by a binary search over
// those first indices. The regions come from the land use's parcels (world/landuse.ts; one
// ground strip each, world/generate.ts). Its kind is grass (a dry field, an orchard's floor),
// beans (#223: a share of the dry fields, in the rice's rows), rice (tufts in a field's rows, which run away from the line: riceRows.ts; standing in a paddy
// block's water, none in one still open), a levee's grass (over the slopes of each of the four
// levees round a paddy block, lifted onto them:
// render/parcels.ts) or rough, sparser grass (a hamlet's land without lots, clear of anything
// standing on it, and the verge the land use leaves beside the line's features). A paddy's water
// (the parcel within its levees, all four sides) holds only rice; a hamlet's yards (bare earth)
// and gardens, a crossing road, a tunnel's hill, a bridge's river valley, the forest, the groves
// and the shore (the ground beyond the coast's land reach, under its sand) hold none, but for a fringe that thins
// out in tongues down a valley's sides and under the forest's and the groves' first trees along the
// railway (config.ts, GRASS_CREEP_M): the grass before them ends on no line. No clump is nearer
// than MIDDLE_BAND_MIN, so none is on a platform or in the near band. The land use's lanes,
// ditches hold none either, and the farm tracks only what stands between their ruts: they lie between the parcels.
//
// Density thins smoothly with lateral distance (GRASS: fewer, larger clumps further out, and
// none past the range, fading over its last share): a clump is kept when its hash is under the
// density there over its cell's, and shrinks as it nears that limit, so the thinning has no
// edge. A clump's lateral distance never changes as the train runs, so no clump ever pops in
// or out. {@link clumpAt} is the placement's CPU mirror, for tests.
//
// Shading: the surface family's ramp over `N·L × shadow`, with each blade's normal leaned to
// the ground's (materials.ts, BLADES) so the cel bands stay as calm as the field's, colour
// from root to tip from the palette (ALBEDO.grassBlade, ALBEDO.riceBlade) darkened towards the
// root, and a backlit translucency term (the golden-hour sun is in front of the camera). Grass
// receives the sun's shadows and casts none (render/World.ts, SHADOW_NON_CASTERS).
//
// Wind: render/vegetation/wind.ts, the gust noise baked with the surface maps
// (render/bakeMaps.ts), so the grass adds no texture and Low never bakes it.

/** What a clump is, as the table and the shader code it: a levee's is grass, standing on the levee's top; a fringe's is grass thinning out over ground that holds none; the beans' (#223) stand in a dry field's rows, as rice does. */
export const GRASS_KIND = { grass: 0, rice: 1, village: 2, levee: 3, fringe: 4, beans: 5 } as const;
export type GrassKindName = keyof typeof GRASS_KIND;
type KindCode = (typeof GRASS_KIND)[GrassKindName];

/** A preset's grass: config.ts, QUALITY_PRESETS' `grass`. */
export interface GrassSettings {
  readonly rangeM: number;
  readonly dense: boolean;
}

/** One cover region of a slot's table: chunk-local `x`, lateral (m), its grid and its first clump. */
export interface GrassRegion {
  readonly x0: number;
  readonly x1: number;
  readonly l0: number;
  readonly l1: number;
  readonly cols: number;
  readonly rows: number;
  readonly kind: KindCode;
  /** A paddy's shade, by which its rice stands and has grown; how deep a fringe's valley is, over FRINGE_DROP_M; 0 on other cover. */
  readonly field: number;
  /** How far (in rows, 0–1) a paddy's first row's cell starts before `x0`, or, where its rows run along the line, how far their lean has brought them out there; where a fringe comes from ({@link fringeFrom}). */
  readonly ahead: number;
  /** Index of its first clump in the slot's draw. */
  readonly start: number;
}

/** A box no village grass stands in (a house, a vending machine): chunk-local `x`, lateral (m). */
export interface GrassBox {
  readonly x0: number;
  readonly x1: number;
  readonly l0: number;
  readonly l1: number;
}

/** A slot's grass: its regions in order of their first clump, its village boxes, and its draw. */
export interface GrassTable {
  readonly regions: readonly GrassRegion[];
  readonly exclusions: readonly GrassBox[];
  /** Clumps drawn (the instance count). */
  readonly clumps: number;
  /** The slot's seed for the clumps' hash (24 bits). */
  readonly seed: number;
  /** The chunk's start modulo the gust tile (m), so the gusts are anchored to the ground. */
  readonly gustOrigin: number;
}

const SALT_GRASS_SEED = 0x9a01;
/** Binary-search steps over the regions: enough for GRASS.maxEntries. */
const SEARCH_STEPS = Math.ceil(Math.log2(GRASS.maxEntries));
/** A clump within this much of its keep limit (in the density's share) is shrunk, so thinning has no edge. */
const THIN_SOFT = 0.2;
/** Rice keeps this far (m) inside the levees round its paddy. */
export const RICE_INSET_M = 0.25;
/**
 * How far a tuft may stand off its place along its row (a share of the way to the next), and off
 * the row (m): hardly, just planted; full, the plants reach over to the next row and close up.
 */
const RICE_JITTER = { along: 0.6, youngM: 0.05, fullM: 0.75 } as const;
/** The golden ratio's fraction: whole steps of it fall evenly over a stretch, however many there are. */
const GOLDEN = 0.618034;
/** The grass on a levee is left to grow taller than a field's (a share of its height), so that it shows over the rice before it (#223). */
const LEVEE_TALL = 1.35;
/** The beans stand as close as a rice field most of the way grown. */
const BEANS_GROWTH = 0.6;
/** The rice in a just planted field, and a full one, over GRASS.density.rice. */
const RICE_DENSITY = [0.8, 1.15] as const;

const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};

/** The base density (clumps per m² at MIDDLE_BAND_MIN) of a kind on a preset. */
function baseDensity(kind: KindCode, settings: GrassSettings): number {
  const { density } = GRASS;
  const d = kind === GRASS_KIND.rice ? density.rice : kind === GRASS_KIND.beans ? density.beans : kind === GRASS_KIND.village ? density.village : kind === GRASS_KIND.levee ? density.levee : kind === GRASS_KIND.fringe ? density.fringe : density.grass;
  return d * (settings.dense ? GRASS.dense : 1);
}

/** How fast a kind thins with the distance: a levee, seen across its width, as fast as a row of rice. */
function falloffOf(kind: KindCode): number {
  return kind === GRASS_KIND.rice || kind === GRASS_KIND.beans || kind === GRASS_KIND.levee ? RICE.falloff : GRASS.falloff;
}

/**
 * Clumps per m² of a kind at a lateral distance on a preset: the base density, thinning as
 * (MIDDLE_BAND_MIN / lateral)^falloff, and fading to none over the range's last
 * GRASS.fade. Mirrored by `grassDensity` in the shader.
 */
export function grassDensity(kind: KindCode, lateral: number, settings: GrassSettings): number {
  if (settings.rangeM <= 0) return 0;
  const thin = (MIDDLE_BAND_MIN / Math.max(lateral, MIDDLE_BAND_MIN)) ** falloffOf(kind);
  const fade = 1 - smoothstep(settings.rangeM * (1 - GRASS.fade), settings.rangeM, lateral);
  return baseDensity(kind, settings) * thin * fade;
}

/** The deepest valley a fringe can grow down (m), which its region's `field` is a share of. */
const FRINGE_DROP_M = 8;

/** Where a fringe comes from, packed in its region's `ahead`: over its valley's edge before `x0` or after `x1`, that far (m) before the region; or from the railway. */
const fringeFrom = (side: 'railway' | 'start' | 'end', before = 0): number => (side === 'railway' ? 0 : (side === 'start' ? 0.25 : 0.6) + (0.25 * before) / GRASS_CREEP_M.valley);

/** How much (0–1) of a fringe grows at a place in it, and how far below the land that lies (m). Mirrored by the shader's `fringe`. */
function fringe(r: GrassRegion, x: number, lateral: number): { share: number; drop: number } {
  const valley = r.ahead > 0.2;
  const before = ((r.ahead - (r.ahead > 0.55 ? 0.6 : 0.25)) / 0.25) * GRASS_CREEP_M.valley;
  const into = !valley ? lateral - r.l0 : before + (r.ahead > 0.55 ? r.x1 - x : x - r.x0);
  const reach = valley ? GRASS_CREEP_M.valley * (0.25 + 0.75 * creep(lateral)) : GRASS_CREEP_M.forest * (0.2 + 0.8 * creep(x));
  const share = 1 - smoothstep(0.4 * reach, reach, into);
  const level = 1 - smoothstep(RIVER_VALLEY_LEVEL_FROM_M, RIVER_VALLEY_LEVEL_TO_M, lateral);
  return { share, drop: valley ? r.field * FRINGE_DROP_M * level * smoothstep(0, RIVER_VALLEY_SIDE_M, into) : 0 };
}

/** How a ground strip's cover grows: rice (with grass levees), grass, a hamlet's yard grass, or nothing. */
function coverKind(cover: GroundCover): 'paddy' | KindCode | null {
  switch (cover) {
    case 'paddy':
      return 'paddy';
    case 'field':
    case 'orchard':
      return GRASS_KIND.grass;
    // The verge beside the line's features (a station's yard) is rough, sparse grass, as a
    // hamlet's land without lots is.
    case 'verge':
    case 'farm':
    case 'hamlet':
      return GRASS_KIND.village;
    // The forest's and the groves' floor is under their trees; the shore under the coast's
    // sea wall, sand and sea. A lot's yard is bare, swept earth, and its garden is dug.
    case 'forest':
    case 'grove':
    case 'shore':
    case 'yard':
    case 'garden':
    case 'bank':
      return null;
  }
}

/** Spans of [x0, x1) clear of every blocked interval (sorted or not). */
function clearSpans(x0: number, x1: number, blocked: readonly (readonly [number, number])[]): [number, number][] {
  let spans: [number, number][] = [[x0, x1]];
  for (const [b0, b1] of blocked) {
    const next: [number, number][] = [];
    for (const [a, b] of spans) {
      if (b1 <= a || b0 >= b) {
        next.push([a, b]);
        continue;
      }
      if (b0 > a) next.push([a, b0]);
      if (b1 < b) next.push([b1, b]);
    }
    spans = next;
  }
  return spans.filter(([a, b]) => b - a > 0.05);
}

interface Draft {
  x0: number;
  x1: number;
  l0: number;
  l1: number;
  cols: number;
  rows: number;
  kind: KindCode;
  field: number;
  ahead: number;
}

/** A grass region's grid: square cells holding at least the density at its near edge. */
function gridDraft(x0: number, x1: number, l0: number, l1: number, kind: KindCode, settings: GrassSettings): Draft | null {
  const rho = grassDensity(kind, l0, settings);
  if (!(rho > 0) || x1 - x0 <= 0 || l1 - l0 <= 0) return null;
  const cell = 1 / Math.sqrt(rho);
  return { x0, x1, l0, l1, cols: Math.max(1, Math.ceil((x1 - x0) / cell)), rows: Math.max(1, Math.ceil((l1 - l0) / cell)), kind, field: 0, ahead: 0 };
}

/**
 * A levee's single row of grass over its width, at least the density at its near edge: along
 * the line (`x0`–`x1`, `l0`–`l1` its width) or, for a levee across the line, across it
 * (`l0`–`l1`, `x0`–`x1` its width).
 */
function leveeDraft(x0: number, x1: number, l0: number, l1: number, across: boolean, settings: GrassSettings): Draft | null {
  const rho = grassDensity(GRASS_KIND.levee, l0, settings);
  if (!(rho > 0) || x1 - x0 <= 0 || l1 - l0 <= 0) return null;
  const n = Math.max(1, Math.ceil((x1 - x0) * (l1 - l0) * rho));
  return { x0, x1, l0, l1, cols: across ? 1 : n, rows: across ? n : 1, kind: GRASS_KIND.levee, field: 0, ahead: 0 };
}

/**
 * A paddy's rice (or a dry field's beans, `kind`) between `x0` and `x1`, clear of the levees; null where none grows. Its columns are the
 * field's rows (riceRows.ts), each cell RICE.rowM wide; along a row stand as many tufts as the
 * density comes to over its length, further apart further out ({@link riceLateral}).
 */
function riceDraft(x0: number, x1: number, strip: GroundStrip, settings: GrassSettings, kind: KindCode = GRASS_KIND.rice): Draft | null {
  const l0 = Math.max(strip.lateral0 + LEVEE_WIDTH_M + RICE_INSET_M, MIDDLE_BAND_MIN);
  const l1 = Math.min(strip.lateral1 - LEVEE_WIDTH_M - RICE_INSET_M, settings.rangeM);
  const growth = growthOf(kind, strip.shade);
  if (growth <= 0 || l1 <= l0 || x1 <= x0) return null;
  const s = RICE.rowM;
  const cells = (x0 - strip.parcelX0) / s;
  const along = (riceAlongLean(strip.shade) * (x0 - strip.parcelX0)) / RICE.along.rowM;
  const ahead = alongLine(kind, strip.shade) ? along - Math.floor(along) : cells - Math.floor(cells);
  const k = RICE.falloff - 1;
  const over = (MIDDLE_BAND_MIN ** RICE.falloff * (l0 ** -k - l1 ** -k)) / k;
  const density = baseDensity(kind, settings) * (RICE_DENSITY[0] + (RICE_DENSITY[1] - RICE_DENSITY[0]) * growth);
  return { x0, x1, l0, l1, cols: Math.ceil((x1 - x0) / s + ahead), rows: Math.max(1, Math.ceil(density * s * over)), kind, field: strip.shade, ahead };
}

/** Whether a region is rice in rows along the line (riceRows.ts). */
const alongLine = (kind: KindCode, field: number): boolean => kind === GRASS_KIND.rice && riceAlong(field);

/** How far a crop in rows has grown (0–1): the rice by its field and the season, the beans all alike, and not at all but in summer. */
const growthOf = (kind: KindCode, field: number, season: Season = 'summer'): number => (kind !== GRASS_KIND.beans ? riceGrowth(field, season) : SEASON_FIELDS[season].crops ? BEANS_GROWTH : 0);

/** How far out (m) the place `t` (0–1) of the way along a rice row's tufts is: they thin as lateral^RICE.falloff. */
function riceLateral(l0: number, l1: number, t: number): number {
  const k = 1 - RICE.falloff;
  return (l0 ** k + (l1 ** k - l0 ** k) * t) ** (1 / k);
}

/** Where grass stands across a farm track, as shares of its width: the middle between its ruts, then its edges. */
const TRACK_GRASS = [[0.41, 0.59], [0, 0.08], [0.92, 1]] as const;
/** On the presets whose grass reaches this far (High and up): Medium's allowance is full at the paddies (e2e/budgets.ts, GRASS_TRIANGLES). */
const TRACK_GRASS_RANGE_M = 100;

/**
 * A slot's grass for a chunk on a preset: its cover regions, near first, each a grid holding at
 * least the density at its near edge (the shader thins the rest), and the village's house
 * boxes. Regions and clumps beyond the table's room (GRASS.maxEntries, GRASS.maxClumps) are
 * left out, the farthest first. Pure: the same chunk and settings give the same table.
 */
export function grassTable(chunk: ChunkDescription, settings: GrassSettings): GrassTable {
  const seed = hash(chunk.seed, chunk.index, SALT_GRASS_SEED) >>> 8;
  const span = WIND.gustTileM;
  const gustOrigin = ((chunk.start % span) + span) % span;
  const range = settings.rangeM;
  if (range <= MIDDLE_BAND_MIN) return { regions: [], exclusions: [], clumps: 0, seed, gustOrigin };

  // Along the line, nothing grows on a crossing road (it runs out across the fields), in a
  // bridge's river valley, or under a tunnel's hill.
  const blocked: [number, number][] = [];
  for (const f of chunk.features) {
    if (f.kind === 'crossing') blocked.push([f.roadX0 - GRASS.roadMarginM, f.roadX1 + GRASS.roadMarginM]);
    else if (f.kind === 'bridge') blocked.push([f.x0, f.x1]);
    else if (f.kind === 'tunnel') blocked.push([f.x0 - TUNNEL_HILL_REACH, f.x1 + TUNNEL_HILL_REACH]);
  }

  // The houses and vending machines that stand on village grass, nearest first (a lot's yard is
  // bare, so few do). That grass stops short of the nearest box the table has no room for, so
  // none grows in one.
  const boxes: GrassBox[] = [];
  for (const h of chunk.middle.houses) {
    boxes.push({ x0: h.x - h.halfX, x1: h.x + h.halfX, l0: h.lateral - h.halfLateral, l1: h.lateral + h.halfLateral });
  }
  for (const v of chunk.middle.vendingMachines) boxes.push({ x0: v.x - 0.8, x1: v.x + 0.8, l0: v.lateral - 0.8, l1: v.lateral + 0.8 });
  const grown = chunk.middle.groundStrips.filter((s) => coverKind(s.cover) === GRASS_KIND.village);
  const onGrass = (b: GrassBox): boolean => grown.some((s) => b.x1 > s.x0 && b.x0 < s.x1 && b.l1 > s.lateral0 && b.l0 < s.lateral1);
  const inReach = boxes.filter((b) => b.l0 < range && onGrass(b)).sort((a, b) => a.l0 - b.l0);
  const exclusions = inReach.slice(0, GRASS.maxExclusions);
  const villageReach = inReach[GRASS.maxExclusions]?.l0 ?? range;

  const drafts: Draft[] = [];
  const add = (d: Draft | null): void => {
    if (d) drafts.push(d);
  };
  // Down a river valley's sides, from the land at each end of it.
  for (const v of chunk.middle.rivers) {
    const field = Math.min(v.depth / FRINGE_DROP_M, 0.99);
    const wide = Math.min(GRASS_CREEP_M.valley, (v.x1 - v.x0) / 2);
    for (const side of ['start', 'end'] as const) {
      // Not over a dyke: its grass is kept short.
      if (v.dykes[side === 'start' ? 0 : 1] > 0) continue;
      const from = side === 'start' ? v.x0 : v.x1 - wide;
      const x0 = Math.max(from, 0);
      const x1 = Math.min(from + wide, chunk.length);
      const draft = gridDraft(x0, x1, MIDDLE_BAND_MIN, range, GRASS_KIND.fringe, settings);
      if (draft) add({ ...draft, field, ahead: fringeFrom(side, side === 'start' ? x0 - v.x0 : v.x1 - x1) });
    }
  }
  for (const strip of chunk.middle.groundStrips) {
    if ((strip.cover === 'forest' || strip.cover === 'grove') && strip.lateral0 <= MIDDLE_BAND_MIN) {
      for (const [x0, x1] of clearSpans(strip.x0, strip.x1, blocked)) add(gridDraft(x0, x1, MIDDLE_BAND_MIN, Math.min(strip.lateral1, MIDDLE_BAND_MIN + GRASS_CREEP_M.forest), GRASS_KIND.fringe, settings));
    }
    const kind = coverKind(strip.cover);
    if (kind === null || strip.lateral0 >= range) continue;
    const l0 = Math.max(strip.lateral0, MIDDLE_BAND_MIN);
    const l1 = Math.min(strip.lateral1, range);
    for (const [x0, x1] of clearSpans(strip.x0, strip.x1, blocked)) {
      // Under sunflowers the ground is bare of blades: they stand on their own cards (world/crops.ts).
      if (strip.cover === 'field' && dryCrop(strip.shade) === 'sunflowers') continue;
      if (strip.cover === 'field' && rowCrop(strip.shade)) {
        const inset = LEVEE_WIDTH_M + RICE_INSET_M;
        add(riceDraft(Math.max(x0, strip.parcelX0 + inset), Math.min(x1, strip.parcelX1 - inset), strip, settings, GRASS_KIND.beans));
        continue;
      }
      if (kind !== 'paddy') {
        add(gridDraft(x0, x1, l0, kind === GRASS_KIND.village ? Math.min(l1, villageReach) : l1, kind, settings));
        continue;
      }
      // A paddy block: rice in its water, inside its levees on all four sides (the parcel's own
      // ends, as the ground draws them, even where a chunk edge cuts it), and grass over
      // its levees. A parcel narrower than two levees either way is all levee that way,
      // as the ground draws it (render/parcels.ts, writeLevees).
      const X0 = strip.parcelX0;
      const X1 = strip.parcelX1;
      const wx = Math.min(LEVEE_WIDTH_M, (X1 - X0) / 2);
      const wl = Math.min(LEVEE_WIDTH_M, (strip.lateral1 - strip.lateral0) / 2);
      add(riceDraft(Math.max(x0, X0 + wx + RICE_INSET_M), Math.min(x1, X1 - wx - RICE_INSET_M), strip, settings));
      // The long levees, at its near and far edges, and those across the line at its ends.
      add(leveeDraft(x0, x1, strip.lateral0, strip.lateral0 + wl, false, settings));
      if (strip.lateral1 <= range) add(leveeDraft(x0, x1, strip.lateral1 - wl, strip.lateral1, false, settings));
      for (const e of [X0, X1 - wx]) {
        add(leveeDraft(Math.max(x0, e), Math.min(x1, e + wx), strip.lateral0 + wl, Math.min(strip.lateral1 - wl, range), true, settings));
      }
    }
  }

  // Near first, so the farthest are what the table's room leaves out.
  drafts.sort((a, b) => a.l0 - b.l0 || a.x0 - b.x0);
  // A farm track that runs away from the line has its grass standing between its ruts and in from its edges (#302;
  // the ground paints the rest of it: render/worldMaterials.ts, trackEarth), in what room the crops leave.
  const tracks = range < TRACK_GRASS_RANGE_M ? [] : chunk.middle.roads.filter((r) => r.kind === 'track' && r.axis === 'across');
  for (const [a, b] of TRACK_GRASS) {
    // One that a chunk's edge cuts has in each what lies in it.
    for (const r of tracks) add(gridDraft(Math.max(r.x0 + a * (r.x1 - r.x0), 0), Math.min(r.x0 + b * (r.x1 - r.x0), chunk.length), Math.max(r.lateral0, MIDDLE_BAND_MIN), Math.min(r.lateral1, range), GRASS_KIND.grass, settings));
  }

  const regions: GrassRegion[] = [];
  let clumps = 0;
  for (const d of drafts) {
    if (regions.length >= GRASS.maxEntries) break;
    const n = d.cols * d.rows;
    if (clumps + n > GRASS.maxClumps) continue;
    regions.push({ ...d, start: clumps });
    clumps += n;
  }

  return { regions, exclusions, clumps, seed, gustOrigin };
}

// The clumps' hash: PCG (O'Neill), on 32-bit words, mirrored exactly by the shader's
// `grassPcg`; a value is its top 24 bits, so a float holds it exactly on either side.

/** PCG's output permutation of a 32-bit word. */
export function pcg(v: number): number {
  const s = (Math.imul(v >>> 0, 747796405) + 2891336453) >>> 0;
  const w = Math.imul(((s >>> ((s >>> 28) + 4)) ^ s) >>> 0, 277803737) >>> 0;
  return ((w >>> 22) ^ w) >>> 0;
}

/** A value in [0, 1) from a key and a channel. */
function hash24(key: number, channel: number): number {
  return (pcg((key ^ pcg(channel)) >>> 0) >>> 8) / 16777216;
}

/** The key of clump `i` of a slot. */
function clumpKey(seed: number, i: number): number {
  return pcg((seed ^ pcg(i)) >>> 0);
}

/** Where a clump stands and how big it is: chunk-local `x`, lateral (m), its kind, its size (1 at MIDDLE_BAND_MIN) and how far below the land it stands (a fringe's, down a valley's side; m). */
export interface Clump {
  readonly x: number;
  readonly lateral: number;
  readonly kind: KindCode;
  readonly size: number;
  readonly drop: number;
}

/** The region holding clump `i`: the last whose first clump is at or before it. */
function regionOf(table: GrassTable, i: number): GrassRegion | null {
  let lo = 0;
  let hi = table.regions.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (table.regions[mid]!.start <= i) lo = mid;
    else hi = mid - 1;
  }
  return table.regions[lo] ?? null;
}

/**
 * Clump `i` of a slot's table on a preset, as the vertex shader places it in a season; null where it is
 * thinned out (or nothing grows then, or it stands in a village's house box, or is past the draw).
 */
export function clumpAt(table: GrassTable, i: number, settings: GrassSettings, season: Season = 'summer'): Clump | null {
  if (i < 0 || i >= table.clumps || !SEASON_FIELDS[season].blades) return null;
  const r = regionOf(table, i);
  if (!r) return null;
  const j = i - r.start;
  const col = Math.floor(j / r.rows);
  const row = j - col * r.rows;
  const key = clumpKey(table.seed, i);
  if (r.kind === GRASS_KIND.rice || r.kind === GRASS_KIND.beans) {
    const growth = growthOf(r.kind, r.field, season);
    if (!(growth > 0)) return null;
    const lateral = riceLateral(r.l0, r.l1, (row + 0.5 + (hash24(key, 2) - 0.5) * RICE_JITTER.along) / r.rows);
    if (alongLine(r.kind, r.field)) {
      // The same tufts, drawn in to the nearest row, and spread out along it.
      const g = (row + 0.5) * GOLDEN + hash24(clumpKey(table.seed, r.start + col), 10);
      const x = r.x0 + ((col + g - Math.floor(g)) / r.cols) * (r.x1 - r.x0);
      const failed = hash24(clumpKey(table.seed, r.start + 1024 * Math.floor(row / 3) + Math.floor(x * 2)), 9) < RICE.gaps;
      const { rowM, jitterM, looseM } = RICE.along;
      const from = r.l0 - LEVEE_WIDTH_M - RICE_INSET_M + riceAlongLean(r.field) * (x - r.x0) + r.ahead * rowM;
      const off = jitterM[0] + (jitterM[1] - jitterM[0]) * growth ** 2 + rowM * smoothstep(looseM[0], looseM[1], lateral);
      const l = from + (Math.floor((lateral - from) / rowM) + 0.5) * rowM + (hash24(key, 1) - 0.5) * off;
      const keep = (1 + THIN_SOFT) * (1 - smoothstep(settings.rangeM * (1 - GRASS.fade), settings.rangeM, l)) - hash24(key, 3);
      if (failed || !(keep > 0) || l < r.l0 || l > r.l1) return null;
      return { x, lateral: l, kind: r.kind, size: smoothstep(0, THIN_SOFT, keep) * (l / MIDDLE_BAND_MIN) ** GRASS.growth, drop: 0 };
    }
    // A row that leaves the field at one side comes in at the other.
    const at = col + 0.5 + riceOffset(lateral - r.l0 + LEVEE_WIDTH_M + RICE_INSET_M, r.field) / RICE.rowM;
    const x = r.x0 + (at - Math.floor(at / r.cols) * r.cols - r.ahead) * RICE.rowM + (hash24(key, 1) - 0.5) * (RICE_JITTER.youngM + (RICE_JITTER.fullM - RICE_JITTER.youngM) * growth ** 2);
    const failed = hash24(clumpKey(table.seed, r.start + col * 1024 + Math.floor(row / 3)), 9) < RICE.gaps;
    const keep = (1 + THIN_SOFT) * (1 - smoothstep(settings.rangeM * (1 - GRASS.fade), settings.rangeM, lateral)) - hash24(key, 3);
    if (failed || !(keep > 0) || x < r.x0 || x > r.x1) return null;
    return { x, lateral, kind: r.kind, size: smoothstep(0, THIN_SOFT, keep) * (lateral / MIDDLE_BAND_MIN) ** GRASS.growth, drop: 0 };
  }
  const dx = (r.x1 - r.x0) / r.cols;
  const dl = (r.l1 - r.l0) / r.rows;
  const x = r.x0 + (col + 0.5 + (hash24(key, 1) - 0.5) * GRASS.jitter) * dx;
  const lateral = r.l0 + (row + 0.5 + (hash24(key, 2) - 0.5) * GRASS.jitter) * dl;
  const { share, drop } = r.kind === GRASS_KIND.fringe ? fringe(r, x, lateral) : { share: 1, drop: 0 };
  const keep = share * grassDensity(r.kind, lateral, settings) * dx * dl - hash24(key, 3);
  if (!(keep > 0)) return null;
  if (r.kind === GRASS_KIND.village) {
    for (const b of table.exclusions) if (x > b.x0 && x < b.x1 && lateral > b.l0 && lateral < b.l1) return null;
  }
  // The levees' grass stands at the band's very edge, on them: only the fields' rises out of the verge.
  const edge = r.kind === GRASS_KIND.levee || r.kind === GRASS_KIND.fringe ? 1 : GRASS.edgeSize + (1 - GRASS.edgeSize) * smoothstep(MIDDLE_BAND_MIN, MIDDLE_BAND_MIN + GRASS.edgeM, lateral);
  const size = smoothstep(0, THIN_SOFT, keep) * edge * (lateral / MIDDLE_BAND_MIN) ** GRASS.growth;
  return { x, lateral, kind: r.kind, size, drop };
}

function glslFloat(value: number): string {
  return Number.isInteger(value) ? value.toFixed(1) : String(value);
}

const GRASS_VERTEX = /* glsl */ `
uniform vec4 uGrassRegion[GRASS_MAX_ENTRIES];
uniform vec4 uGrassLayout[GRASS_MAX_ENTRIES];
uniform float uGrassEntries;
uniform vec4 uGrassExclusion[GRASS_MAX_EXCLUSIONS];
uniform float uGrassExclusions;
uniform float uGrassSeed;
uniform float uGustOrigin;
uniform float uGrassDensity[6];
uniform vec2 uGrassRange;
uniform vec4 uBladeShape[4];
uniform vec4 uBladeLean;
uniform vec2 uWindDir;
uniform float uWindLean;
uniform float uWindGust;
uniform vec2 uGustOffset;
uniform float uFlutterPhase;
uniform sampler2DArray uGustMaps;
uniform float uGustLayer;
varying float vT;
varying float vKind;
varying float vShade;
varying float vForm;
varying float vStraw;
// Whether a dry field's row is sweet potatoes, and a paddy's tone.
varying float vPotato;
varying vec2 vWave;
varying vec3 vNormalW;
varying vec3 vWorld;
${SHADOW_VERTEX_GLSL}
${SUN_FLAT_GLSL}
${RELIEF_GLSL}
${CREEP_GLSL}
${RICE_ROWS_GLSL}
${WIND_WAVES_GLSL}

uint grassPcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float grassHash(uint key, uint channel) {
  return float(grassPcg(key ^ grassPcg(channel)) >> 8u) / 16777216.0;
}
float grassDensity(float kind, float lateral) {
  // The rice's is in its table.
  float thin = pow(GRASS_MIN / max(lateral, GRASS_MIN), abs(kind - 3.0) < 0.5 ? RICE_FALLOFF : GRASS_FALLOFF);
  return uGrassDensity[int(kind + 0.5)] * thin * (1.0 - smoothstep(uGrassRange.y, uGrassRange.x, lateral));
}
// How much of a fringe grows at (x, lateral) in its region, and how far below the land that lies: from
// is where it comes from (fringeFrom), deep its valley.
vec2 fringe(vec4 region, float from, float deep, float x, float lateral) {
  if (from < 0.2) {
    float reach = FRINGE_FOREST * (0.2 + 0.8 * creep(x));
    return vec2(1.0 - smoothstep(0.4 * reach, reach, lateral - region.z), 0.0);
  }
  bool end = from > 0.55;
  float into = (from - (end ? 0.6 : 0.25)) / 0.25 * FRINGE_VALLEY + (end ? region.y - x : x - region.x);
  float reach = FRINGE_VALLEY * (0.25 + 0.75 * creep(lateral));
  float level = 1.0 - smoothstep(VALLEY_LEVEL.x, VALLEY_LEVEL.y, lateral);
  return vec2(1.0 - smoothstep(0.4 * reach, reach, into), deep * FRINGE_DROP * level * smoothstep(0.0, VALLEY_SIDE, into));
}

void main() {
  int id = gl_InstanceID;
  float fid = float(id);
  // The region holding this clump: the last whose first clump is at or before it.
  int lo = 0;
  int hi = int(uGrassEntries) - 1;
  for (int s = 0; s < GRASS_SEARCH_STEPS; s++) {
    if (lo < hi) {
      int mid = (lo + hi + 1) >> 1;
      if (uGrassLayout[mid].x <= fid) lo = mid;
      else hi = mid - 1;
    }
  }
  vec4 region = uGrassRegion[lo];
  vec4 grid = uGrassLayout[lo];
  int rows = int(grid.z);
  int j = id - int(grid.x);
  int col = j / rows;
  int row = j - col * rows;
  // A paddy's shade and its first row's start are packed in the fractions of the kind and the columns.
  float kind = floor(grid.w);
  float field = 2.0 * fract(grid.w);
  float cols = floor(grid.y);
  float dx = (region.y - region.x) / cols;
  float dl = (region.w - region.z) / grid.z;
  uint key = grassPcg(uint(uGrassSeed) ^ grassPcg(uint(id)));
  float x = region.x + (float(col) + 0.5 + (grassHash(key, 1u) - 0.5) * GRASS_JITTER) * dx;
  float lateral = region.z + (float(row) + 0.5 + (grassHash(key, 2u) - 0.5) * GRASS_JITTER) * dl;
  float keep = grassDensity(kind, lateral) * dx * dl - grassHash(key, 3u);
  float drop = 0.0;
  if (abs(kind - 4.0) < 0.5) {
    vec2 grows = fringe(region, 2.0 * fract(grid.y), field, x, lateral);
    keep = grows.x * grassDensity(kind, lateral) * dx * dl - grassHash(key, 3u);
    drop = grows.y;
  }
  bool beans = kind > 4.5;
  bool potatoes = beans && rowCrop(field) > 1.5;
  bool rice = beans || abs(kind - 1.0) < 0.5;
  float growth = 0.0;
  if (rice) {
    // In the field's rows (riceRows.ts), the tufts further apart further out (riceLateral).
    growth = beans ? BEANS_GROWTH * uFieldSeason.w : riceGrowth(field);
    float t = (float(row) + 0.5 + (grassHash(key, 2u) - 0.5) * RICE_JITTER.x) / grid.z;
    lateral = pow(mix(pow(region.z, 1.0 - RICE_FALLOFF), pow(region.w, 1.0 - RICE_FALLOFF), t), 1.0 / (1.0 - RICE_FALLOFF));
    if (!beans && riceAlong(field)) {
      // Drawn in to the nearest of the rows along the line, and spread out along it.
      float g = (float(row) + 0.5) * GOLDEN + grassHash(grassPcg(uint(uGrassSeed) ^ grassPcg(uint(int(grid.x) + col))), 10u);
      x = region.x + (float(col) + fract(g)) * dx;
      float from = region.z - RICE_FROM + riceAlongLean(field) * (x - region.x) + 2.0 * fract(grid.y) * ALONG_ROW;
      float off = mix(ALONG_JITTER.x, ALONG_JITTER.y, growth * growth) + ALONG_ROW * smoothstep(ALONG_LOOSE.x, ALONG_LOOSE.y, lateral);
      lateral = from + (floor((lateral - from) / ALONG_ROW) + 0.5) * ALONG_ROW + (grassHash(key, 1u) - 0.5) * off;
      keep = (1.0 + GRASS_THIN_SOFT) * (1.0 - smoothstep(uGrassRange.y, uGrassRange.x, lateral)) - grassHash(key, 3u);
      uint few = uint(int(grid.x) + 1024 * (row / 3) + int(floor(x * 2.0)));
      if (grassHash(grassPcg(uint(uGrassSeed) ^ grassPcg(few)), 9u) < RICE_GAPS || lateral < region.z || lateral > region.w) keep = 0.0;
    } else {
    float at = float(col) + 0.5 + riceOffset(lateral - region.z + RICE_FROM, field) / RICE_ROW;
    x = region.x + (at - floor(at / cols) * cols - 2.0 * fract(grid.y)) * RICE_ROW + (grassHash(key, 1u) - 0.5) * mix(RICE_JITTER.y, RICE_JITTER.z, growth * growth);
    keep = (1.0 + GRASS_THIN_SOFT) * (1.0 - smoothstep(uGrassRange.y, uGrassRange.x, lateral)) - grassHash(key, 3u);
    uint few = uint(int(grid.x) + col * 1024 + row / 3);
    if (grassHash(grassPcg(uint(uGrassSeed) ^ grassPcg(few)), 9u) < RICE_GAPS || x < region.x || x > region.y) keep = 0.0;
    }
  }
  if (abs(kind - 2.0) < 0.5) {
    for (int e = 0; e < GRASS_MAX_EXCLUSIONS; e++) {
      if (float(e) >= uGrassExclusions) break;
      vec4 b = uGrassExclusion[e];
      if (x > b.x && x < b.y && lateral > b.z && lateral < b.w) keep = -1.0;
    }
  }
  if (keep <= 0.0 || (rice && growth <= 0.0)) {
    // Thinned out, or a crop that is out of season: every vertex of the clump outside the clip volume, so it draws nothing.
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // palette-guard: not a colour
    return;
  }
  // The levees' grass, a fringe's and the rice stand whole at the band's very edge; the fields' rises out of the verge.
  float edge = rice || kind > 2.5 ? 1.0 : mix(GRASS_EDGE_SIZE, 1.0, smoothstep(GRASS_MIN, GRASS_MIN + GRASS_EDGE, lateral));
  float size = smoothstep(0.0, GRASS_THIN_SOFT, keep) * edge * pow(lateral / GRASS_MIN, GRASS_GROWTH);
  float shade = grassHash(key, 4u);
  // The land under it (render/relief.ts): broad swells that lean a whole patch to the sun or away.
  vec2 swell = landClumps(vec2(x, lateral), GRASS_SWELL);
  vForm = GRASS_FORM * landForm(swell);
  // A dry field's grass is straw where the ground's stubble stands; short and greener between.
  vStraw = kind < 0.5 ? 0.25 + stubbleCover(swell) : 0.0;
  vPotato = beans ? (potatoes ? 1.0 : 0.0) : riceTone(field);

  // The blade: \`position\` is (side −1…1, height 0…1, blade index).
  float side = position.x;
  float t = position.y;
  float blade = position.z;
  vec4 shape = beans ? uBladeShape[3] : rice ? mix(uBladeShape[1], uBladeShape[2], growth) : uBladeShape[0];
  uint bkey = grassPcg(key ^ ((uint(blade) + 1u) * 2654435769u));
  float b1 = grassHash(bkey, 1u);
  float b2 = grassHash(bkey, 2u);
  float b3 = grassHash(bkey, 3u);
  float b4 = grassHash(bkey, 4u);
  // Rice only fills out with the distance: taller, a row would hide the water behind it.
  if (rice) shape.xy /= pow(lateral / GRASS_MIN, GRASS_GROWTH);
  if (potatoes) shape.xyz *= vec3(POTATO_LOW, POTATO_LOW, POTATO_BROAD);
  float h = mix(shape.x, shape.y, b1) * size * (kind < 0.5 ? 0.5 + 0.6 * vStraw : abs(kind - 3.0) < 0.5 ? LEVEE_TALL : 1.0);
  float angle = (blade + b2) * (6.283185307 / GRASS_BLADES);
  vec2 outward = vec2(cos(angle), sin(angle));
  float twist = angle + 1.5707963 + (b3 - 0.5) * 1.2;
  vec2 across = vec2(cos(twist), sin(twist));
  vec2 root = vec2(x, lateral) + outward * (shape.w * size * sqrt(b4));
  float lean = (beans ? uBladeLean.w : rice ? mix(uBladeLean.y, uBladeLean.z, growth) : uBladeLean.x) * (0.4 + 0.6 * b1);

  // Its share of the waves the wind sends over the crops (wind.ts): the rice's as it fills out.
  vWave = vec2(windWave(vec2(x, lateral)), beans ? WAVE_BEANS : rice ? riceSway(growth) : kind < 0.5 ? WAVE_GRASS : 0.0);
  // The wind: a steady lean and the gusts passing over the ground (world-anchored), turned a
  // little by their wander, and a quick flutter in the clump's own phase.
  vec2 gp = vec2(uGustOrigin + x, lateral) / WIND_TILE + uGustOffset;
  vec2 gust = textureLod(uGustMaps, vec3(gp, uGustLayer), 0.0).rg;
  vec2 dir = normalize(uWindDir + vec2(-uWindDir.y, uWindDir.x) * (gust.y - 0.5) * 0.8);
  float flutter = sin(uFlutterPhase + shade * 6.283185307 + blade * 1.7) * WIND_FLUTTER;
  vec2 bend = outward * lean + dir * (uWindLean + uWindGust * gust.x + WAVE_LEAN * vWave.x * vWave.y) + across * flutter;
  float t2 = t * t;
  // A ripe one is thin below, and widest at its ear.
  float wide = rice && !beans ? mix(1.0 - t, t < 0.25 ? 0.3 : 0.8, uFieldSeason.y) : 1.0 - t;
  vec2 p = root + across * (side * 0.5 * shape.z * size * wide) + bend * (h * t2);
  float y = h * t * (1.0 - 0.3 * dot(bend, bend) * t2);
  // A levee's grass grows from its slopes, which meet along its middle (render/parcels.ts); its one row of
  // cells runs along it.
  float over = cols > 1.5 ? (lateral - region.z) / (region.w - region.z) : (x - region.x) / (region.y - region.x);
  float lift = abs(kind - 3.0) < 0.5 ? GRASS_LEVEE_LIFT * (1.0 - abs(2.0 * over - 1.0)) : -drop;
  vec3 local = vec3(p.x, y + lift, -p.y);

  vec4 world = modelMatrix * vec4(local, 1.0);
  vec4 mv = viewMatrix * world;
  vec2 face = vec2(-across.y, across.x);
  vNormalW = normalize(mat3(modelMatrix) * vec3(face.x, 0.0, -face.y));
  vWorld = world.xyz;
  vT = t;
  vKind = kind;
  vShade = shade;
  // The receiver's offset along the ground's normal: the blade leans its own to it.
  sunShadowVertex(vWorld, vec3(0.0, 1.0, 0.0), -mv.z); // palette-guard: not a colour
  gl_Position = projectionMatrix * mv;
}
`;

const GRASS_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform vec3 uGrassColors[3];
uniform vec3 uRiceColors[3];
uniform vec3 uStubble;
uniform vec4 uFieldSeason;
uniform vec4 uGrassShade;
uniform vec4 uRiceShade;
uniform vec2 uTranslucencyPower;
varying float vT;
varying float vKind;
varying float vShade;
varying float vForm;
varying float vStraw;
varying float vPotato;
varying vec2 vWave;
varying vec3 vNormalW;
varying vec3 vWorld;
${AERIAL_GLSL}
${SURFACE_RAMP_GLSL}
${SHADOW_FRAGMENT_GLSL}
${WIND_WAVES_GLSL}

void main() {
  bool beans = vKind > 4.5;
  bool rice = beans || abs(vKind - 1.0) < 0.5;
  float t = clamp(vT, 0.0, 1.0);
  vec3 c0 = rice ? uRiceColors[0] : uGrassColors[0];
  vec3 c1 = rice ? uRiceColors[1] : uGrassColors[1];
  vec3 c2 = rice ? uRiceColors[2] : uGrassColors[2];
  vec3 base = t < 0.5 ? mix(c0, c1, t * 2.0) : mix(c1, c2, t * 2.0 - 1.0);
  base = mix(base, uStubble * (0.75 + 0.25 * t), GRASS_STRAW * vStraw);
  if (beans) base *= mix(BEAN_GREEN, POTATO_GREEN, vPotato);
  else if (rice) base *= mix(mix(RICE_DEEP, RICE_LIT, vPotato), mix(RIPE_DEEP, RIPE_LIT, vPotato), uFieldSeason.y);
  base = windPale(base * (0.86 + 0.28 * vShade), vWave.x * (0.4 + 0.6 * t), vWave.y);
  // normal blend, ramp softness, root occlusion, translucency
  vec4 look = rice ? uRiceShade : uGrassShade;

  // A thin blade is lit through from either side: its face turned to the sun, leaned to the
  // ground's normal, so it shades in the field's own band.
  vec3 face = normalize(vNormalW);
  if (dot(face, uSunDir) < 0.0) face = -face;
  vec3 n = normalize(mix(face, vec3(0.0, 1.0, 0.0), look.x)); // palette-guard: not a colour
  float ndl = clamp(dot(n, uSunDir), 0.0, 1.0);
  float shadow = sunShadow();
  float level = surfaceRamp(ndl * shadow, look.y);
  #ifdef SURFACE_SHADOWS
    level = min(level, surfaceRamp(ndl, look.y));
  #endif
  level = clamp(level + vForm * shadow, 0.0, 1.0);
  float occlusion = mix(look.z, 1.0, t) * (1.0 + GRASS_TONE * vForm);
  vec3 light = (mix(uShadowTint, uSunColor, level) + uAmbient) * occlusion;
  // Ripe, it keeps its own gold, as the ground's does (materials.ts, RIPE_HOLD).
  if (rice && !beans && uFieldSeason.y > 0.0) light = mix(light, vec3(dot(light, vec3(0.2126, 0.7152, 0.0722))), RIPE_HOLD); // palette-guard: not a colour
  // A low sun's long shadows lie deep over the open land.
  light *= 1.0 - uEdgeLight * ${EDGE_LIGHT.landShade.toFixed(2)} * (1.0 - shadow);
  vec3 color = base * light + (1.0 - level) * uShadowLift * uShadowTint;

  // Back light through the blade, seen against the sun, rising to the tip.
  vec3 v = normalize(cameraPosition - vWorld);
  float power = rice ? uTranslucencyPower.y : uTranslucencyPower.x;
  float back = pow(clamp(dot(-v, uSunDir), 0.0, 1.0), power);
  // A low sun shines through all that stand between it and the eye, and clears their green to yellow.
  vec3 through = base * mix(vec3(1.0), vec3(${EDGE_LIGHT.leaf.map((v) => v.toFixed(2)).join(', ')}), uEdgeLight);
  color += through * uSunColor * ((back * look.w + uEdgeLight * ${EDGE_LIGHT.through.toFixed(2)} * t * smoothstep(-0.2, 0.7, dot(-v, uSunDir))) * t * shadow);

  gl_FragColor = vec4(applyAtmosphereAt(color, vWorld), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** One clump: GRASS.blades blades of two segments and a tip (5 vertices, 3 triangles each). */
export function clumpGeometry(): BufferGeometry {
  const positions: number[] = [];
  const index: number[] = [];
  for (let b = 0; b < GRASS.blades; b++) {
    const v = positions.length / 3;
    // (side, height, blade): two pairs up the blade, then its tip.
    positions.push(-1, 0, b, 1, 0, b, -1, 0.5, b, 1, 0.5, b, 0, 1, b);
    index.push(v, v + 1, v + 3, v, v + 3, v + 2, v + 2, v + 3, v + 4);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  g.setIndex(index);
  return g;
}

/** Triangles per clump. */
export const CLUMP_TRIANGLES = GRASS.blades * 3;

// Each look's grass quality, and the worlds' grass kinds that follow it.
interface GrassRegistry {
  settings: GrassSettings;
  /** Shared by every slot of the look: base densities (by GRASS_KIND), the range and the fade's start (m), and the rice's range, which the ground reads (riceRows.ts). */
  readonly density: IUniform<number[]>;
  readonly range: IUniform<Vector2>;
  readonly rice: IUniform<number>;
  readonly kinds: Set<{ apply(): void }>;
}

const registries = new WeakMap<object, GrassRegistry>();
const OFF: GrassSettings = { rangeM: 0, dense: false };

function registryOf(look: object): GrassRegistry {
  let registry = registries.get(look);
  if (!registry) {
    registry = {
      settings: OFF,
      density: { value: Object.values(GRASS_KIND).map(() => 0) },
      range: { value: new Vector2() },
      rice: riceRange(look),
      kinds: new Set(),
    };
    registries.set(look, registry);
  }
  return registry;
}

/**
 * Put a preset's grass in force on the look's worlds (and those made from now on): its range
 * and density, every slot's table rebuilt for them, the grass shown, or hidden with its
 * geometry's GPU copies freed on a preset without grass (Low). The first preset with grass
 * bakes the gust noise (with the surface maps). Call before the preset's programs compile
 * (Engine.setQuality compiles them), as setSurfaceQuality; never from the frame callback.
 */
export function setGrassQuality(look: Look, preset: QualityPreset): void {
  const registry = registryOf(look);
  const settings = PRESETS[preset].grass;
  if (registry.settings.rangeM === settings.rangeM && registry.settings.dense === settings.dense) return;
  registry.settings = settings;
  writeShared(registry);
  // The gust noise is baked with the surface maps (once).
  if (settings.rangeM > 0) bakeSurfaceMaps();
  for (const kind of registry.kinds) kind.apply();
}

/** The look's grass settings in force (see {@link setGrassQuality}). */
export function grassSettings(look: Look): GrassSettings {
  return registryOf(look).settings;
}

function writeShared(registry: GrassRegistry): void {
  const s = registry.settings;
  for (const kind of Object.values(GRASS_KIND)) registry.density.value[kind] = baseDensity(kind, s);
  registry.rice.value = s.rangeM;
  registry.range.value.set(s.rangeM, s.rangeM * (1 - GRASS.fade));
}

/** A slot's grass: one instanced draw of its clumps, its table in its own material's uniforms. */
class GrassSlot implements FeatureLayer<ChunkDescription> {
  /**
   * The slot's holder: the grass mesh is in it only while the preset has grass, so a preset
   * without (Low) neither draws it nor compiles its program (Engine.compile compiles hidden
   * objects too, so the feature layers out of view are ready).
   */
  readonly object = new Group();
  readonly mesh: Mesh;
  private readonly geometry: InstancedBufferGeometry;
  private readonly material: ShaderMaterial;
  private readonly regionData = new Float32Array(GRASS.maxEntries * 4);
  private readonly layoutData = new Float32Array(GRASS.maxEntries * 4);
  private readonly exclusionData = new Float32Array(GRASS.maxExclusions * 4);
  private chunk: ChunkDescription | null = null;

  constructor(
    clump: BufferGeometry,
    shared: Record<string, IUniform>,
    private readonly registry: GrassRegistry,
    private readonly look: Look,
  ) {
    const g = new InstancedBufferGeometry();
    g.setIndex(clump.index);
    g.setAttribute('position', clump.getAttribute('position'));
    g.instanceCount = 0;
    g.boundingSphere = new Sphere();
    this.geometry = g;
    this.material = receiveShadows(
      look,
      new ShaderMaterial({
        name: 'grass',
        uniforms: {
          ...shared,
          uGrassRegion: { value: this.regionData },
          uGrassLayout: { value: this.layoutData },
          uGrassEntries: { value: 0 },
          uGrassExclusion: { value: this.exclusionData },
          uGrassExclusions: { value: 0 },
          uGrassSeed: { value: 0 },
          uGustOrigin: { value: 0 },
        },
        defines: GRASS_DEFINES,
        vertexShader: GRASS_VERTEX,
        fragmentShader: GRASS_FRAGMENT,
        side: DoubleSide,
      }),
    );
    this.object.name = 'grass-holder';
    this.mesh = new Mesh(g, this.material);
    this.mesh.name = 'grass';
    this.mesh.visible = false;
    // It receives the sun's shadows and casts none (render/World.ts sets the same on the meshes
    // in its bands when made; this one is not in the band then).
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
  }

  build(chunk: ChunkDescription): void {
    this.chunk = chunk;
    this.refresh();
  }

  /** Show its blades, or none in the winter: their table is the same in every season, and what a season grows of it the shader knows. */
  renew(): void {
    this.mesh.visible = this.geometry.instanceCount > 0 && SEASON_FIELDS[this.look.season].blades > 0;
  }

  /** Rebuild the table for the chunk held and the preset in force (a build, or a switch). */
  refresh(): void {
    const settings = this.registry.settings;
    if (settings.rangeM <= 0) {
      this.release();
      return;
    }
    this.object.add(this.mesh);
    if (!this.chunk) {
      this.mesh.visible = false;
      this.geometry.instanceCount = 0;
      return;
    }
    const table = grassTable(this.chunk, settings);
    const u = this.material.uniforms;
    this.regionData.fill(0);
    this.layoutData.fill(0);
    table.regions.forEach((r, i) => {
      this.regionData.set([r.x0, r.x1, r.l0, r.l1], i * 4);
      this.layoutData.set([r.start, r.cols + r.ahead / 2, r.rows, r.kind + r.field / 2], i * 4);
    });
    this.exclusionData.fill(0);
    table.exclusions.forEach((b, i) => this.exclusionData.set([b.x0, b.x1, b.l0, b.l1], i * 4));
    u.uGrassEntries!.value = table.regions.length;
    u.uGrassExclusions!.value = table.exclusions.length;
    u.uGrassSeed!.value = table.seed;
    u.uGustOrigin!.value = table.gustOrigin;
    this.geometry.instanceCount = table.clumps;
    // The slot's ground out to the range, a clump's height above it.
    const length = this.chunk.length;
    const l0 = MIDDLE_BAND_MIN;
    const l1 = Math.max(settings.rangeM, l0);
    const sphere = this.geometry.boundingSphere!;
    sphere.center.set(length / 2, 0.5, -(l0 + l1) / 2);
    sphere.radius = Math.hypot(length / 2 + 1, (l1 - l0) / 2 + 1, 1.5);
    this.renew();
  }

  /**
   * Take the mesh out (no draw, no program) and free the geometry's GPU copies (uploaded again
   * when grass next draws). Every slot's geometry shares the clump's index and position
   * attributes, and `geometry.dispose()` frees their GL buffers for all of them: so the slots
   * must release together (the kind's `apply`, on a preset without grass), never one alone
   * while others still draw.
   */
  release(): void {
    if (this.mesh.parent) {
      this.object.remove(this.mesh);
      this.geometry.dispose();
    }
    this.mesh.visible = false;
    this.geometry.instanceCount = 0;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

const GRASS_DEFINES: Record<string, string> = {
  GRASS_MAX_ENTRIES: String(GRASS.maxEntries),
  GRASS_MAX_EXCLUSIONS: String(GRASS.maxExclusions),
  GRASS_SEARCH_STEPS: String(SEARCH_STEPS),
  GRASS_BLADES: glslFloat(GRASS.blades),
  GRASS_JITTER: glslFloat(GRASS.jitter),
  GRASS_MIN: glslFloat(MIDDLE_BAND_MIN),
  GRASS_FALLOFF: glslFloat(GRASS.falloff),
  GRASS_GROWTH: glslFloat(GRASS.growth),
  GRASS_THIN_SOFT: glslFloat(THIN_SOFT),
  GRASS_EDGE: glslFloat(GRASS.edgeM),
  GRASS_EDGE_SIZE: glslFloat(GRASS.edgeSize),
  RICE_ROW: glslFloat(RICE.rowM),
  RICE_FALLOFF: glslFloat(RICE.falloff),
  RICE_GAPS: glslFloat(RICE.gaps),
  GOLDEN: glslFloat(GOLDEN),
  ALONG_ROW: glslFloat(RICE.along.rowM),
  ALONG_JITTER: `vec2(${RICE.along.jitterM.map(glslFloat).join(', ')})`,
  ALONG_LOOSE: `vec2(${RICE.along.looseM.map(glslFloat).join(', ')})`,
  RICE_DEEP: `vec3(${RICE_TONES[0].map(glslFloat).join(', ')})`,
  RICE_LIT: `vec3(${RICE_TONES[1].map(glslFloat).join(', ')})`,
  RIPE_HOLD: glslFloat(RIPE_HOLD),
  RIPE_DEEP: `vec3(${RIPE_TONES[0].map(glslFloat).join(', ')})`,
  RIPE_LIT: `vec3(${RIPE_TONES[1].map(glslFloat).join(', ')})`,
  RICE_FROM: glslFloat(LEVEE_WIDTH_M + RICE_INSET_M),
  RICE_JITTER: `vec3(${[RICE_JITTER.along, RICE_JITTER.youngM, RICE_JITTER.fullM].map(glslFloat).join(', ')})`,
  GRASS_LEVEE_LIFT: glslFloat(LEVEE_HEIGHT_M),
  FRINGE_FOREST: glslFloat(GRASS_CREEP_M.forest),
  FRINGE_VALLEY: glslFloat(GRASS_CREEP_M.valley),
  FRINGE_DROP: glslFloat(FRINGE_DROP_M),
  VALLEY_LEVEL: `vec2(${glslFloat(RIVER_VALLEY_LEVEL_FROM_M)}, ${glslFloat(RIVER_VALLEY_LEVEL_TO_M)})`,
  VALLEY_SIDE: glslFloat(RIVER_VALLEY_SIDE_M),
  GRASS_SWELL: glslFloat(LAND_SWELL),
  GRASS_FORM: glslFloat(LAND_FORM.blades),
  GRASS_TONE: glslFloat(LAND_FORM.tone),
  GRASS_STRAW: glslFloat(BLADES.grass.straw),
  WIND_TILE: glslFloat(WIND.gustTileM),
  WIND_FLUTTER: glslFloat(WIND.flutter),
  LEVEE_TALL: glslFloat(LEVEE_TALL),
  BEANS_GROWTH: glslFloat(BEANS_GROWTH),
  POTATO_GREEN: `vec3(${POTATO_GREEN.map(glslFloat).join(', ')})`,
  POTATO_LOW: glslFloat(POTATOES.low),
  POTATO_BROAD: glslFloat(POTATOES.broad),
  BEAN_GREEN: `vec3(${BEAN_GREEN.map(glslFloat).join(', ')})`,
  WAVE_LEAN: glslFloat(WIND_WAVES.lean),
  WAVE_BEANS: glslFloat(WIND_WAVES.beans),
  WAVE_GRASS: glslFloat(WIND_WAVES.grass),
};

const shapeOf = (s: (typeof BLADE_SHAPES)['grass']): Vector4 => new Vector4(s.minHeight, s.maxHeight, s.width, s.spread);

/**
 * The grass and rice (#64): a middle-band layer kind (render/layers.ts). Its slots draw only
 * while the look's preset has grass ({@link setGrassQuality}).
 */
export const grassLayer: LayerKind<ChunkDescription> = {
  name: 'grass',
  setup({ look, textures }): LayerFactory<ChunkDescription> {
    const shapes = [BLADE_SHAPES.grass, BLADE_SHAPES.youngRice, BLADE_SHAPES.rice, BLADE_SHAPES.beans].map(shapeOf);
    const lean = new Vector4(BLADE_SHAPES.grass.lean, BLADE_SHAPES.youngRice.lean, BLADE_SHAPES.rice.lean, BLADE_SHAPES.beans.lean);
    // A full field's rice, and a ripe one's, whose ears bow.
    const renew = (): void => {
      const full = SEASON_FIELDS[look.season].ripe ? BLADE_SHAPES.ripeRice : BLADE_SHAPES.rice;
      shapes[2]!.copy(shapeOf(full));
      lean.z = full.lean;
    };
    renew();
    const registry = registryOf(look);
    writeShared(registry);
    const wind = new Wind(textures.maps.layers);
    const clump = clumpGeometry();
    const shade = (b: { readonly normalBlend: number; readonly rampSoftness: number; readonly rootOcclusion: number; readonly translucency: number }): Vector4 => new Vector4(b.normalBlend, b.rampSoftness, b.rootOcclusion, b.translucency);
    const shared: Record<string, IUniform> = {
      ...skyColorUniforms(look),
      ...wind.uniforms,
      uWaveOffset: waveOffset(look),
      uGrassDensity: registry.density,
      uGrassRange: registry.range,
      uBladeShape: { value: shapes },
      uBladeLean: { value: lean },
      uWaves: { value: textures.waves },
      uGrassShade: { value: shade(BLADES.grass) },
      uRiceShade: { value: shade(BLADES.rice) },
      uTranslucencyPower: { value: new Vector2(BLADES.grass.translucencyPower, BLADES.rice.translucencyPower) },
    };
    const slots = new Set<GrassSlot>();
    const kind = {
      apply(): void {
        const on = registry.settings.rangeM > 0;
        for (const slot of slots) {
          if (on) slot.refresh();
          else slot.release();
        }
      },
    };
    registry.kinds.add(kind);
    return {
      create(): FeatureLayer<ChunkDescription> {
        const slot = new GrassSlot(clump, shared, registry, look);
        slots.add(slot);
        return slot;
      },
      renew,
      update(frame: LayerFrame): void {
        wind.update(frame.time);
        updateWaves(look, frame.time);
      },
      dispose(): void {
        registry.kinds.delete(kind);
        clump.dispose();
      },
    };
  },
};
