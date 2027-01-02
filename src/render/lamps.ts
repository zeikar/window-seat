import { BufferGeometry, DynamicDrawUsage, Group, InstancedMesh, Sphere, Vector3, type ShaderMaterial } from 'three';
import { BAY, BLOCK, CAMERA_HEIGHT, CROSSING_ROAD_LIFT_M, FIELD_GROVE, HUT, PLATFORM_BACK_LATERAL_M, PLATFORM_EDGE_LATERAL_M, PLATFORM_HEIGHT_M, SEA_LIFT_M, SEASON_FIELDS, SHORE_NEAR_M, STATION_EXIT_OFFSET_M, STATION_HOUSE, VILLAGE_VENDING_DEPTH_M, VILLAGE_VENDING_HEIGHT_M, VILLAGE_VENDING_WIDTH_M } from '../config';
import { SNOW_LIES } from '../materials';
import { POLE_FITTINGS, STATION, type LampLight } from '../palette';
import { hash01 } from '../sim/random';
import type { Season } from '../sim/season';
import { COAST_PART_SIZE, type CoastPartKind, harbourLights } from '../world/coastFeatures';
import { farVillageAt, type FarVillage } from '../world/farVillages';
import type { ChunkDescription } from '../world/generate';
import { STREET_LAMP, streetLamps } from '../world/lamps';
import type { StationProp } from '../world/stations';
import { generateVillage, type House, type VendingMachine } from '../world/villages';
import { trackRise } from '../world/rise';
import type { FeatureLayer, LayerKind } from './ChunkBuilder';
import { frontMoment } from './houseMesh';
import { capGlow, createGlowSquare, createGlowMaterial, GLOW, GLOW_STRENGTH, glowLight, glowShape, HALO_BLENDING, POOL_BLENDING, writeGlow, type Glow, type GlowShape } from './lampGlow';
import { box, merge, paint, turned } from './parts';
import { LAMPS_CAST_FROM, type Look } from './surface';
import { stationLampMoment, stationVendingMoment } from './stationMesh';
import { headlamps } from './vehicleMesh';
import { vendingMoment } from './villages';
import { edgeScreen, farTreeScreen, houseScreens, litWindows, mirroredLevel, openWays, treeScreen, watersIn, watersUnder, type Screen } from './waterLamps';

/*
 * The dark hours' lamps (#139): the street lamps themselves (world/lamps.ts), and the light every
 * lamp of a chunk casts, as pools on what it falls on and halos round it (render/lampGlow.ts), two
 * draws a slot, and none at an hour without lamps.
 */

const MAX_POOLS = 192;
const MAX_HALOS = 640;
const MAX_STREET = 32;
/** Farther out than this (m) a street lamp is drawn by its light alone: its post is under a pixel wide. */
const LAMP_SEEN_M = 90;
/** A harbour light: when it comes on, how wide its glow is (m), and how strong that and its path on the sea are. */
const HARBOUR_LIGHT = { moment: 0.16, haloM: 3.4, halo: 1.2, streak: 0.8 } as const;
/** A lighthouse's: wider and stronger than a mole's light, it swells once a turn of its lens (s) and sinks to this share of it between. */
const LIGHTHOUSE = { moment: 0.08, haloM: 7, halo: 2.2, streak: 0.9, turnS: 7, low: 0.16 } as const;
/**
 * The lit windows of a harbour's houses, each a pane of theirs (render/coastShapes.ts): its middle in from the house's, and up, half its width and height (m),
 * and when each comes on. House-b's washing hangs before its other one.
 */
const HARBOUR_WINDOWS: Readonly<Partial<Record<CoastPartKind, readonly (readonly [x: number, y: number, w: number, h: number, moment: number])[]>>> = {
  'house-a': [[-2, 1.23, 1.2, 0.88, 0.14], [1.9, 4.2, 0.9, 0.5, 0.5]],
  'house-b': [[1.6, 1.1, 0.8, 0.95, 0.3]],
  'house-c': [[1.5, 3.75, 0.8, 0.5, 0.22]],
  'harbour-shed': [[-2.8, 1.3, 1.85, 1.25, 0.1]],
};
/** How strong such a window is, and its path on the water. */
const HARBOUR_WINDOW = { pane: 0.62, path: 0.5 } as const;
/** How far a path on the sea reaches either way from where the lamp is mirrored, as a share of the lamp's distance: out to the lamp's own foot. */
const SEA_PATH = 0.72;
/** How far out the farmhouses' lights lie (m), before the first tree line. */
const FAR_LIGHTS_M = [190, 270] as const;
const SALT_FAR = 0xd401;
const SALT_STROKE = 0xd441;
/** How bright a lamp that lights a wall looks itself, a street lamp 1. */
const WALL_LAMP = 0.8;
/** How far off a lamp still looks half as bright as by the window (m). */
const LAMP_NEAR_M = 22;
/** Over the ground, clear of it in the depth buffer (m). */
const OVER_M = 0.04;

/**
 * A street lamp: its arm, its shade, its bulb and its post, which on a pole of the line's stands inside
 * that, so that every lamp is one mesh. Origin under the lamp's height, its arm along +z.
 */
function streetLampGeometry(): BufferGeometry {
  const { height, reach } = STREET_LAMP.post;
  const parts: BufferGeometry[] = [];
  parts.push(paint(turned([[0.06, 0], [0.045, height + 0.12]], 4, true), POLE_FITTINGS.steel));
  parts.push(paint(box([0.04, 0.04, reach], [0, height + 0.14, reach / 2]), POLE_FITTINGS.steel));
  const shade = turned([[0.21, 0], [0.16, 0.07], [0.04, 0.18]], 6, true);
  const bulb = turned([[0.02, -0.07], [0.13, 0.01]], 6);
  for (const [g, hex] of [[shade, POLE_FITTINGS.drum], [bulb, STATION.lampTube]] as const) {
    g.translate(0, height, reach);
    parts.push(paint(g, hex));
  }
  return merge(parts);
}

/** How much of a lighthouse's light looks this way at `time` (s): 1 as its beam goes over, at 0 s, and nothing for most of its turn. */
export const lighthouseLevel = (time: number): number => (0.5 + 0.5 * Math.cos((2 * Math.PI * time) / LIGHTHOUSE.turnS)) ** 6;

/** Fills a slot's glows from its chunk. */
class GlowWriter {
  count = 0;
  /** How many of them the ground shows dry. */
  dry = 0;
  /** Which of them swell and sink with a lighthouse's turn, and how strong each is at its height. */
  readonly turning: { i: number; strength: number }[] = [];
  constructor(readonly mesh: InstancedMesh, readonly room: number) {}
  add(shape: GlowShape, light: LampLight, moment: number, x: number, y: number, z: number, w: number, h: number, strength: number, clip: Glow['clip'] = null, ground = 0, torn = 0, only: Glow['only'] = null): void {
    if (this.count >= this.room) return;
    writeGlow(this.mesh.instanceMatrix.array as Float32Array, this.count++, { shape, light, moment, x, y, z, w, h, strength, clip, ground, torn, only });
    if (shape !== GLOW.wet) this.dry = this.count;
  }
  /** A lamp drawn out in one still water (lampGlow.ts, {@link Glow}). */
  strokes(light: LampLight, moment: number, x: number, y: number, z: number, w: number, strength: number, clip: Glow['clip'], ground: number, near: number, far: number, torn: number, ways: number): void {
    if (this.count >= this.room) return;
    writeGlow(this.mesh.instanceMatrix.array as Float32Array, this.count++, { shape: GLOW.strokes, light, moment, x, y, z, w, h: 1, strength, clip, ground, level: [near, far], torn, ways });
    this.dry = this.count;
  }
  /** Start again, empty. */
  clear(): void {
    this.count = this.dry = this.turning.length = 0;
  }
  /** Let the light just written turn. */
  turns(strength: number): void {
    if (this.count < this.room) this.turning.push({ i: this.count - 1, strength });
  }
  /** Turn the lighthouses' lights to where they are at `time` (s of ride time). */
  turn(time: number): void {
    if (this.turning.length === 0) return;
    const level = LIGHTHOUSE.low + (1 - LIGHTHOUSE.low) * lighthouseLevel(time);
    for (const { i, strength } of this.turning) (this.mesh.instanceMatrix.array as Float32Array)[i * 16 + GLOW_STRENGTH] = strength * level;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  /** Draw what only wet ground shows, which is written last, or leave it out. */
  follow(wet: boolean): void {
    this.mesh.count = wet ? this.count : this.dry;
    this.mesh.visible = this.mesh.count > 0;
  }
  close(wet: boolean): void {
    this.follow(wet);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** How far out the ground mirrors a lamp at (x, z), `height` up, to the train opposite it, as high as the line has risen there. */
function mirroredAt(chunk: ChunkDescription, x: number, z: number, height: number): number {
  const eye = CAMERA_HEIGHT + trackRise(chunk.seed, chunk.start + x);
  return (-z * eye) / (eye + height);
}

/** The paddy a lamp at (x, z), `height` up, is mirrored in from the train, as a box for its streak; null for none. */
function paddyBefore(chunk: ChunkDescription, x: number, z: number, height: number): Glow['clip'] {
  const lateral = mirroredAt(chunk, x, z, height);
  for (const s of chunk.middle.groundStrips) {
    if (s.cover === 'paddy' && s.x0 <= x && x < s.x1 && s.lateral0 + 0.6 <= lateral && lateral < s.lateral1 - 0.6) return [s.x0 + 0.6, s.x1 - 0.6, -s.lateral1 + 0.6, -s.lateral0 - 0.6];
  }
  return null;
}

/** The road a lamp at (x, z), `height` up, is mirrored in when it is wet, as a box for its streak; null for none. */
function roadBefore(chunk: ChunkDescription, x: number, z: number, height: number): Glow['clip'] {
  const lateral = mirroredAt(chunk, x, z, height);
  for (const r of chunk.middle.roads) {
    if (r.x0 <= x && x < r.x1 && r.lateral0 <= lateral && lateral < r.lateral1) return [r.x0, r.x1, -r.lateral1, -r.lateral0];
  }
  return null;
}

/**
 * The hedge or the wall a lane's lamp stands before, lit by it as a square just this side of it (m), no taller than it is and no longer: how far behind the lamp it may be,
 * how far along it the light reaches, and how strong it is.
 */
const LAMP_LIT = { behind: 3.2, before: 0.12, w: 3.4, strength: 0.5 } as const;
/** How strong a lamp's strokes in the water are: a window's, and a bare lamp's. */
const STROKE = { window: 0.75, lamp: 0.85 } as const;
/** How far along the line of the chunk its lamps' water is looked for (m): past it a lamp is out of the window before its light is there. */
const WATER_ASIDE_M = 200;
/** How far past a chunk's ends a house or a tree may stand before a lamp of its own (m). */
const BESIDE_M = 40;

/** What of a chunk, of the hamlets' ends beside it and of the village beyond its fields hides a lamp behind it. */
function screensOf(chunk: ChunkDescription, far: FarVillage | null): Screen[] {
  const { seed, start, length, middle } = chunk;
  const out = middle.houses.flatMap(houseScreens);
  const trees = [...middle.trees, ...middle.bankPlants, ...middle.stationTrees, ...middle.yardPlants];
  for (const from of [-BESIDE_M, length]) {
    const beside = generateVillage(seed, start + from, start + from + BESIDE_M);
    for (const h of beside.houses) out.push(...houseScreens({ ...h, x: h.x + from }));
    for (const t of beside.trees) trees.push({ ...t, x: t.x + from });
  }
  for (const t of trees) {
    const s = treeScreen(t);
    if (s) out.push(s);
  }
  for (const e of middle.hamletEdges) if (e.axis === 'along') out.push(edgeScreen(e));
  const near = (t: { x: number }): boolean => t.x > start - BESIDE_M && t.x < start + length + BESIDE_M;
  for (const h of far?.houses ?? []) if (near(h)) out.push(...houseScreens({ ...h, x: h.x - start }));
  for (const t of far?.trees ?? []) if (near(t)) out.push(farTreeScreen({ ...t, x: t.x - start }));
  return out;
}

/** Draw the chunk's lamps and lit windows out in the water before them (#305). */
function writeStrokes(chunk: ChunkDescription, halos: GlowWriter, lamps: readonly { light: LampLight; on: number; x: number; y: number; z: number; w: number }[], season: Season): void {
  const { seed, start, length } = chunk;
  const waters = watersIn(seed, start - WATER_ASIDE_M, start + length + WATER_ASIDE_M, season);
  if (waters.length === 0) return;
  const far = farVillageAt(seed, start) ?? farVillageAt(seed, start + length);
  // Asked for only once a lamp has water before it.
  let screens: Screen[] | null = null;
  const put = (light: LampLight, on: number, x: number, y: number, z: number, w: number, strength: number, pair: boolean, house: House | null): void => {
    const lamp = { x: start + x, lateral: -z, y, w };
    const eye = CAMERA_HEIGHT + trackRise(seed, start + x);
    const under = watersUnder(lamp, waters, eye);
    if (under.length === 0) return;
    const ways = openWays({ ...lamp, x }, (screens ??= screensOf(chunk, far)), eye, house);
    if (ways === 0) return;
    const own = hash01(seed, Math.round(10 * (start + x)), SALT_STROKE + Math.round(10 * y));
    // Its strokes in all of a river's rows are one, broken as if in level water where it is mirrored.
    const mirrored = mirroredLevel(lamp, under, eye);
    for (const s of under)
      halos.strokes(light, on, x, y, z, w, strength * s.share, [s.x0 - start, s.x1 - start, -s.lateral1, -s.lateral0], mirrored, s.level, s.far, pair ? 0.5 + 0.49 * own : 0.49 * own, ways);
  };
  for (const l of lamps) put(l.light, l.on, l.x, l.y, l.z, l.w, STROKE.lamp, false, null);
  const lit = (h: House): void => {
    for (const w of litWindows(h)) put('window', w.on, w.x, w.y, w.z, w.w, STROKE.window, w.w > 0.7, h);
  };
  chunk.middle.houses.forEach(lit);
  for (const h of far?.houses ?? []) if (h.x >= start && h.x < start + length) lit({ ...h, x: h.x - start });
}

/** How far round a street lamp its pool reaches at dusk (m); and with vending machines nearer than `by`, what share of the way off from them, and of the way there it may reach. */
const STREET_POOL = { reach: 6, by: 9, aside: 0.25, upTo: 0.62 } as const;
/** How far round the spot before a vending machine its pool does, how strong it is, and by what share stronger for each machine more in the row; and how near such spots across a lane share one (m). */
const VENDING_POOL = { reach: 2.6, strength: 0.55, more: 0.6, across: 4 } as const;

/** Vending machines side by side, and those that face them across a lane: where before their fronts their light falls about, a line or a box (chunk-local, m; z = −lateral). */
interface VendingRow {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
  /** When the first of them comes on. */
  readonly on: number;
  /** How many stand side by side: the more of the two sides of a lane. */
  readonly count: number;
}

/**
 * The chunk's rows of machines, and those just past its ends. Pools multiply one another: three of them, one a machine, come to
 * hundreds of times the night's ground, and in its poorest colour the most, so the cold white burns out as gold (#333). So a row has one, and so have two that face each other across a lane.
 */
function vendingRows(chunk: ChunkDescription): VendingRow[] {
  const { seed, start, length, middle } = chunk;
  const machines: Pick<VendingMachine, 'x' | 'lateral' | 'rotation'>[] = [];
  // A row may stand across the chunk's end, and one past it by a lamp of its own.
  const beside = (from: number): void => {
    for (const m of generateVillage(seed, start + from, start + from + STREET_POOL.by).vendingMachines) machines.push({ ...m, x: m.x + from });
  };
  beside(-STREET_POOL.by);
  machines.push(...middle.vendingMachines);
  beside(length);
  // A row may be laid from either end: in order along it, each stands by the last.
  machines.sort((a, b) => a.x + a.lateral - b.x - b.lateral);
  const out: (VendingRow & { rotation: number })[] = [];
  const add = (row: VendingRow & { rotation: number }, near: number, turn: number, both: (a: number, b: number) => number): void => {
    const at = out.findIndex((r) => Math.cos(r.rotation - row.rotation) * turn > 0.5 && Math.hypot(Math.max(r.x0 - row.x1, row.x0 - r.x1, 0), Math.max(r.z0 - row.z1, row.z0 - r.z1, 0)) < near);
    const r = out[at];
    if (!r) out.push(row);
    else out[at] = { x0: Math.min(r.x0, row.x0), x1: Math.max(r.x1, row.x1), z0: Math.min(r.z0, row.z0), z1: Math.max(r.z1, row.z1), on: Math.min(r.on, row.on), count: both(r.count, row.count), rotation: r.rotation };
  };
  for (const m of machines) {
    const before = VILLAGE_VENDING_DEPTH_M / 2 + 0.9;
    const x = m.x + Math.sin(m.rotation) * before;
    const z = -m.lateral + Math.cos(m.rotation) * before;
    // By its chunk, as its front has it.
    const on = vendingMoment(m.x - length * Math.floor(m.x / length), -m.lateral);
    add({ x0: x, x1: x, z0: z, z1: z, on, count: 1, rotation: m.rotation }, 1.1 * VILLAGE_VENDING_WIDTH_M, 1, (a, b) => a + b);
  }
  for (const row of out.splice(0)) add(row, VENDING_POOL.across, -1, Math.max);
  return out;
}

/**
 * Where a street lamp at (x, z) throws its pool, and how far round. By a row of vending machines it lies off to the row's other side and ends before it:
 * on that ground the machines' own cold white is the stronger light, and two pools there would come to more than both.
 */
function streetPool(x: number, z: number, rows: readonly VendingRow[]): { x: number; z: number; reach: number } {
  const away = (r: VendingRow, px: number, pz: number): [number, number] => [px - Math.min(Math.max(px, r.x0), r.x1), pz - Math.min(Math.max(pz, r.z0), r.z1)];
  let [dx, dz, d] = [0, 0, STREET_POOL.by as number];
  for (const r of rows) {
    const [ax, az] = away(r, x, z);
    const far = Math.hypot(ax, az);
    if (far < d) [dx, dz, d] = [ax, az, far];
  }
  if (d === STREET_POOL.by) return { x, z, reach: STREET_POOL.reach };
  const aside = (STREET_POOL.aside * (STREET_POOL.by - d)) / Math.max(d, 0.01);
  const at = { x: x + dx * aside, z: z + dz * aside };
  return { ...at, reach: rows.reduce((least, r) => Math.min(least, STREET_POOL.upTo * Math.hypot(...away(r, at.x, at.z))), STREET_POOL.reach as number) };
}

/** All the lights of a chunk, as they fall in a season: dry paddies mirror none. */
function writeLights(chunk: ChunkDescription, pools: GlowWriter, halos: GlowWriter, season: Season): void {
  const { wet: flooded } = SEASON_FIELDS[season];
  // On snow the small ones would be lost.
  const [small, wider] = season === 'winter' ? [SNOW_LIES.small, SNOW_LIES.wider] : [1, 1];
  const inWater: { light: LampLight; on: number; x: number; y: number; z: number; w: number }[] = [];
  const streak = (light: LampLight, moment: number, x: number, y: number, z: number, w: number, strength: number): void => {
    // The house's own windows are drawn out each for itself.
    if (light !== 'window' || -z > FAR_LIGHTS_M[0]) inWater.push({ light, on: moment, x, y, z, w: 0.6 * w });
    const water = flooded ? paddyBefore(chunk, x, z, y) : null;
    // The dusk's streak passes over into the night's strokes.
    if (water) halos.add(GLOW.streak, light, moment, x, y, z, w, 5 + 0.08 * -z, strength, water, 0, 0, 'dusk');
    const road = water ? null : roadBefore(chunk, x, z, y);
    if (road) wet.push(() => halos.add(GLOW.wet, light, moment, x, y, z, 1.4 * w, 3 + 0.06 * -z, strength, road));
  };
  // What only wet ground shows, written once all the rest is.
  const wet: (() => void)[] = [];

  const rows = vendingRows(chunk);
  for (const l of streetLamps(chunk)) {
    const { height } = l;
    const { reach } = STREET_LAMP[l.mount];
    const x = l.x + Math.sin(l.rotation) * reach;
    const z = -l.lateral + Math.cos(l.rotation) * reach;
    halos.add(GLOW.halo, 'street', l.moment, x, height - 0.03, z + 0.25, 1.1, 1.1, 1);
    const pool = streetPool(x, z, rows);
    pools.add(GLOW.pool, 'street', l.moment, pool.x, OVER_M, pool.z, pool.reach, pool.reach, 0.75);
    streak('street', l.moment, x, height, z, 0.35, 0.35);
    // And by night the hedge or the wall behind a lane's lamp, up to its top and no farther along than it runs: nothing is lit through the square but that.
    if (l.mount !== 'post') continue;
    const lit = chunk.middle.hamletEdges.find((e) => e.axis === 'along' && e.lateral0 > -z - 0.1 && e.lateral0 < -z + LAMP_LIT.behind && e.x0 < x + 1 && e.x1 > x - 1);
    if (lit) pools.add(GLOW.wall, 'street', l.moment, x, lit.height / 2, -lit.lateral0 + LAMP_LIT.before, LAMP_LIT.w, lit.height / 2, LAMP_LIT.strength, [lit.x0, lit.x1, -1e6, 1e6], 0, 0, 'night');
  }

  // A row's one pool: longer by as much as the row is, and a little stronger for every machine more.
  for (const { x0, x1, z0, z1, on, count } of rows) {
    const x = (x0 + x1) / 2;
    const [w, h] = [(x1 - x0) / 2, (z1 - z0) / 2];
    if (x >= 0 && x < chunk.length) pools.add(GLOW.pool, 'vending', on, x, OVER_M, (z0 + z1) / 2, VENDING_POOL.reach + w, VENDING_POOL.reach + h, small * VENDING_POOL.strength * (1 + VENDING_POOL.more * (count - 1)));
  }
  for (const m of chunk.middle.vendingMachines) {
    const on = vendingMoment(m.x, -m.lateral);
    const front = VILLAGE_VENDING_DEPTH_M / 2;
    if (Math.cos(m.rotation) > 0.5) {
      halos.add(GLOW.wall, 'vending', on, m.x, VILLAGE_VENDING_HEIGHT_M * 0.6, -m.lateral + front + 0.3, 1.9, 1.7, 0.12);
      streak('vending', on, m.x, 1.2, -m.lateral, 0.6, 0.3);
    }
  }

  for (const h of chunk.middle.houses) {
    const on = frontMoment(h.look);
    if (on === null) continue;
    const [sin, cos] = [Math.sin(h.rotation), Math.cos(h.rotation)];
    const out = Math.abs(sin) > 0.7 ? h.halfX : h.halfLateral;
    pools.add(GLOW.pool, 'window', on, h.x + sin * (out + 0.2), OVER_M, -h.lateral + cos * (out + 0.2), (Math.abs(sin) > 0.7 ? 2.6 : 4.2) * wider, (Math.abs(sin) > 0.7 ? 4.2 : 2.6) * wider, 0.4 * small);
    if (cos > 0.5) streak('window', on, h.x, 1.6, -h.lateral + out, 1.1, 0.3);
  }

  // On a platform open to the sky, up to its edge; under a roof it stays dry.
  const onPlatform = (light: LampLight, moment: number, x: number, y: number, z: number, w: number, strength: number, { across, style }: StationProp): void => {
    if (style.roofed && light !== 'tube') return;
    const [near, far] = [across + PLATFORM_EDGE_LATERAL_M, across + PLATFORM_BACK_LATERAL_M];
    wet.push(() => halos.add(GLOW.wet, light, moment, x, y, z, w, 3.2, strength, [-1e6, 1e6, -far, -near], PLATFORM_HEIGHT_M));
  };
  for (const p of chunk.near.stations) {
    const x = (p.x0 + p.x1) / 2;
    const z = -(p.lateral0 + p.lateral1) / 2;
    const floor = PLATFORM_HEIGHT_M + OVER_M;
    if (p.kind === 'lamp' || p.kind === 'lamp-post') {
      const on = stationLampMoment(chunk, x);
      halos.add(GLOW.wall, 'tube', on, x, p.kind === 'lamp' ? p.bottom : p.top - 0.15, -p.lateral0 + 0.05, 1.9, 0.75, 0.2);
      pools.add(GLOW.pool, 'tube', on, x, floor, z, 4.2, 2.6, 0.14);
      if (p.kind === 'lamp-post') onPlatform('tube', on, x, p.top - 0.15, -p.lateral0, 0.4, 0.5, p);
    } else if (p.kind === 'hut') {
      // Its tube on the boards behind the seat, which a pool brings up in their own colour.
      pools.add(GLOW.wall, 'tube', stationLampMoment(chunk, x), x, PLATFORM_HEIGHT_M + 1.6, -(p.lateral1 - HUT.inset.back) + 0.05, (p.x1 - p.x0) / 2 - HUT.inset.end, 1.6, 0.34);
    } else if (p.kind === 'house') {
      // The lamp under the eaves, on its boards and plaster.
      const at = p.stopX + p.style.side * STATION_EXIT_OFFSET_M;
      pools.add(GLOW.wall, 'tube', stationLampMoment(chunk, at), at, PLATFORM_HEIGHT_M + 1.7, -STATION_HOUSE.frontM + 0.1, 3, 1.5, 0.3);
    } else if (p.kind === 'block') {
      pools.add(GLOW.wall, 'tube', stationLampMoment(chunk, x), x, PLATFORM_HEIGHT_M + 1.5, -(p.lateral0 - BLOCK.frontM + BLOCK.backM) + 0.2, BLOCK.widthM / 2 - 0.35, 1.5, 0.34);
    } else if (p.kind === 'wagon') {
      // Its own lamp, on the wall behind its open door.
      pools.add(GLOW.wall, 'tube', stationLampMoment(chunk, x), x, p.bottom + 1.5, -p.lateral0 - 0.45, 0.62, 1.1, 0.36);
    } else if (p.kind === 'vending') {
      pools.add(GLOW.pool, 'vending', stationVendingMoment, x, floor, -p.lateral0 + 0.7, 1.7, 1.1, 0.4);
      onPlatform('vending', stationVendingMoment, x, PLATFORM_HEIGHT_M + 1, -p.lateral0, 0.45, 0.5, p);
    }
  }

  // A harbour's or a breakwater's light, and the path it lays on the sea: in a bay as near as the sea wall.
  const water = (bay: boolean): Glow['clip'] => [-1e6, 1e6, -1e6, -SHORE_NEAR_M - 0.5 + (bay ? BAY.inM : 0)];
  for (const l of harbourLights(chunk)) {
    const light = l.red ? 'signal' : 'street';
    const z = -l.lateral;
    const { moment, haloM, halo, streak: path } = l.turns ? LIGHTHOUSE : HARBOUR_LIGHT;
    halos.add(GLOW.halo, light, moment, l.x, l.height, z + 0.3 + (l.turns ? 0.5 : 0), haloM, haloM, halo);
    if (l.turns) halos.turns(halo);
    halos.add(GLOW.dashes, light, moment, l.x, l.height, z, l.turns ? 2.4 : 1.5, SEA_PATH * l.lateral, path, water(l.turns), SEA_LIFT_M);
    if (l.turns) halos.turns(path);
  }

  // The windows of a harbour's houses, from so far off no more than their light, and under the first of each its path on the water.
  for (const p of chunk.middle.coastParts) {
    HARBOUR_WINDOWS[p.kind]?.forEach(([x, y, w, h, on], k) => {
      const [sin, cos] = [Math.sin(p.rotation), Math.cos(p.rotation)];
      const front = COAST_PART_SIZE[p.kind][1] * p.scale;
      const [wx, wy, z] = [p.x + x * p.scale * cos + front * sin, p.y + y * p.scale, -p.lateral - x * p.scale * sin + front * cos];
      // Its pane is the middle half of the square.
      halos.add(GLOW.pane, 'street', on, wx, wy, z + 0.3, 2 * w * p.scale, 2 * h * p.scale, HARBOUR_WINDOW.pane);
      if (k === 0 && p.lateral > SHORE_NEAR_M + BAY.inM) halos.add(GLOW.dashes, 'street', on, wx, wy, z, 1.1, 0.5 * SEA_PATH * p.lateral, HARBOUR_WINDOW.path, water(true), SEA_LIFT_M);
    });
  }

  // The lamp under a net shed's eaves, over its open front.
  for (const p of chunk.middle.coastParts) {
    if (p.kind !== 'net-shed') continue;
    // Its bay is left of its middle.
    const x = p.x - 1.7;
    const z = -p.lateral + COAST_PART_SIZE['net-shed'][1] + 0.3;
    halos.add(GLOW.halo, 'street', 0.12, x, p.y + 2.5, z + 0.2, 1.7, 1.7, 1);
    pools.add(GLOW.wall, 'street', 0.12, x, p.y + 1.5, z - 0.35, 4.6, 1.9, 0.7);
    pools.add(GLOW.pool, 'street', 0.12, x, p.y + OVER_M, z, 5.5, 3.2, 0.7);
  }

  // A small flame in the stone lanterns of a shrine's grove, before the steps into its dark.
  for (const { parts } of chunk.middle.groves) {
    for (const q of parts) {
      if (q.kind !== 'lantern') continue;
      const [on, y, z] = [0.1 + 0.1 * hash01(chunk.seed, Math.round(chunk.start + q.x), SALT_FAR + 1), q.y + FIELD_GROVE.lantern.lightM * q.scale, -q.lateral + 0.3 * q.scale];
      halos.add(GLOW.halo, 'window', on, q.x, y, z, 1.3, 1.3, 0.9);
      pools.add(GLOW.pool, 'window', on, q.x, q.y + OVER_M, z + 0.5, 3.4, 2.6, 0.55);
      pools.add(GLOW.wall, 'window', on, q.x, 0.8, -q.lateral - 0.95, 2.6, 1.3, 0.3);
    }
  }

  // The headlamps of the cars that wait at the crossings, and their light on the road before them.
  for (const { car } of chunk.near.crossings) {
    if (!car) continue;
    const { x, y, z } = headlamps(car.look);
    const front = -car.lateral + x;
    for (const side of [1, -1]) halos.add(GLOW.halo, 'train', 0.05, car.x + side * z, CROSSING_ROAD_LIFT_M + y, front + 0.25, 0.8, 0.8, 1);
    pools.add(GLOW.pool, 'train', 0.05, car.x, CROSSING_ROAD_LIFT_M + OVER_M, front + 1.5, 1.6, 2, 0.6);
  }

  // Farmhouses out where the plain ends, no more of them than their lights.
  if (chunk.middle.shore.length === 0 && chunk.middle.tunnelHills.length === 0) {
    const roll = (k: number): number => hash01(chunk.seed, chunk.index * 64 + k, SALT_FAR);
    const middle = roll(0) * chunk.length;
    for (let k = 0; k < 2 + Math.floor(6 * roll(1)); k++) {
      const near = k % 3 === 0;
      const x = middle + (roll(k + 8) - 0.5) * 70;
      const light = near ? 'street' : 'window';
      const on = 0.1 + 0.8 * roll(k + 16);
      const y = 1.2 + 2.5 * roll(k + 24);
      const z = -FAR_LIGHTS_M[0] - roll(k + 32) * (FAR_LIGHTS_M[1] - FAR_LIGHTS_M[0]);
      halos.add(GLOW.halo, light, on, x, y, z, 2.6, 2.6, near ? 0.7 : 0.45);
      streak(light, on, x, y, z, 0.5, 0.6);
    }
  }

  writeStrokes(chunk, halos, inWater, season);
  for (const write of wet) write();

  // The train's own light on the ground beside it, wherever that is ground.
  const shut = chunk.features.filter((f) => f.kind === 'bridge' || f.kind === 'tunnel' || f.kind === 'station').sort((a, b) => a.x0 - b.x0);
  let from = 0;
  const lay = (x0: number, x1: number): void => {
    if (x1 > x0) pools.add(GLOW.train, 'train', 0.12, 0, OVER_M + 0.02, -12, 20, 7, 0.95, [x0, x1, -1e6, 1e6]);
  };
  for (const f of shut) {
    lay(from, Math.min(f.x0, chunk.length));
    from = Math.max(from, f.x1);
  }
  lay(from, chunk.length);
}

/** What casts light in the world, for what else catches it ({@link lampsSeen}). */
const seen = new WeakMap<Look, Set<GlowWriter>>();
const place = new Vector3();

/** A lamp seen from the seat: where it stands (world space), its light, and how bright it looks (0 for none). */
export interface LampSeen {
  readonly at: Vector3;
  light: LampLight;
  bright: number;
}

/**
 * The brightest lamps that look out at the window now, by how bright and how near, into `out`: each by how much brighter it is than
 * the next that has no place there, so that none appears or goes at once. Allocates nothing.
 */
export function lampsSeen(look: Look, out: readonly LampSeen[]): void {
  for (const lamp of out) lamp.bright = 0;
  const on = look.uniforms.uLampsOn.value;
  let next = 0;
  for (const writer of seen.get(look) ?? []) {
    if (!lampsLit(look) || writer.mesh.parent?.visible === false || writer.mesh.parent?.parent?.visible === false) continue;
    const a = writer.mesh.instanceMatrix.array as Float32Array;
    for (let i = 0; i < writer.dry; i++) {
      const o = i * 16;
      const shape = glowShape(a[o + 3]!);
      // A street lamp by its halo; a tube and a vending machine by the light on the wall behind.
      if ((shape !== GLOW.halo && shape !== GLOW.wall) || a[o + 2]! + 0.02 > on) continue;
      place.set(a[o + 12]!, a[o + 13]!, a[o + 14]!).applyMatrix4(writer.mesh.matrixWorld);
      const far = place.length() / LAMP_NEAR_M;
      const aside = Math.max(Math.abs(place.x / place.z) - 0.9, 0) * 6;
      const bright = ((shape === GLOW.wall ? WALL_LAMP : a[o + 8]!) * Math.max(1 - aside, 0)) / (1 + far * far);
      if (place.z > -1 || bright <= next) continue;
      let k = out.length - 1;
      next = Math.max(next, out[k]!.bright);
      if (bright <= out[k]!.bright) {
        next = bright;
        continue;
      }
      for (; k > 0 && out[k - 1]!.bright < bright; k--) {
        out[k]!.at.copy(out[k - 1]!.at);
        out[k]!.light = out[k - 1]!.light;
        out[k]!.bright = out[k - 1]!.bright;
      }
      out[k]!.at.copy(place);
      out[k]!.light = glowLight(a[o + 3]!) as LampLight;
      out[k]!.bright = bright;
    }
  }
  for (const lamp of out) lamp.bright = Math.max(lamp.bright - next, 0);
}

export const lampLayer: LayerKind<ChunkDescription> = {
  name: 'lamps',
  setup({ look, kit }) {
    const square = createGlowSquare();
    const pool = createGlowMaterial(look, 0, POOL_BLENDING, true);
    const halo = createGlowMaterial(look, 0, HALO_BLENDING);
    // A pool lies on the ground it lights.
    pool.polygonOffset = true;
    pool.polygonOffsetFactor = -1;
    pool.polygonOffsetUnits = -4;
    const street = streetLampGeometry();
    // Every slot's lights, told here once when the ground turns wet or dry: a slot has no work of its own per frame.
    const writers = new Set<GlowWriter>();
    let wet = false;
    const follow = (): void => {
      for (const material of [pool, halo]) {
        material.visible = lampsLit(look);
        capGlow(look, material);
      }
      if (look.uniforms.uWet.value > 0 === wet) return;
      wet = !wet;
      for (const writer of writers) writer.follow(wet);
    };
    follow();
    return {
      create(): FeatureLayer<ChunkDescription> {
        const object = new Group();
        object.name = 'lamps';
        const glows = (name: string, material: ShaderMaterial, room: number, order: number): GlowWriter => {
          const mesh = new InstancedMesh(square, material, room);
          mesh.name = name;
          mesh.count = 0;
          mesh.instanceMatrix.setUsage(DynamicDrawUsage);
          mesh.renderOrder = order;
          // Its instances hold no placement (lampGlow.ts): the slot's own bounds.
          mesh.boundingSphere = new Sphere(new Vector3(100, 0, -80), 160);
          object.add(mesh);
          return new GlowWriter(mesh, room);
        };
        const pools = glows('lamp-pools', pool, MAX_POOLS, -0.6);
        const halos = glows('lamp-halos', halo, MAX_HALOS, -0.5);
        if (!seen.has(look)) seen.set(look, new Set());
        seen.get(look)!.add(halos);
        writers.add(pools).add(halos);
        const lamps = new InstancedMesh(street, kit.fittingMaterial, MAX_STREET);
        lamps.name = 'street-lamps';
        lamps.count = 0;
        object.add(lamps);
        const light = (chunk: ChunkDescription): void => {
          pools.clear();
          halos.clear();
          writeLights(chunk, pools, halos, look.season);
          pools.close(wet);
          halos.close(wet);
        };
        return {
          object,
          // Which paddies a lamp is mirrored in goes by the season.
          renew: light,
          build(chunk) {
            light(chunk);
            let n = 0;
            for (const l of streetLamps(chunk)) {
              if (l.lateral > LAMP_SEEN_M || n >= MAX_STREET) continue;
              lamps.matrix.makeRotationY(l.rotation).setPosition(l.x, l.height - STREET_LAMP.post.height, -l.lateral);
              lamps.setMatrixAt(n++, lamps.matrix);
            }
            lamps.matrix.identity();
            lamps.count = n;
            lamps.visible = n > 0;
            lamps.instanceMatrix.needsUpdate = true;
            if (n > 0) lamps.computeBoundingSphere();
          },
          update({ time }) {
            if (halo.visible) halos.turn(time);
          },
          dispose() {
            seen.get(look)?.delete(halos);
            writers.delete(pools);
            writers.delete(halos);
            for (const mesh of [pools.mesh, halos.mesh, lamps]) mesh.dispose();
          },
        };
      },
      update: follow,
      dispose() {
        for (const g of [square, street]) g.dispose();
        pool.dispose();
        halo.dispose();
      },
    };
  },
};

/** Whether the hour has any lamp lit that casts light: not the few windows of the golden hour. */
export const lampsLit = (look: Look): boolean => look.uniforms.uLampsOn.value >= LAMPS_CAST_FROM;
