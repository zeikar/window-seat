import {
  MOUNTAIN_RIDGE_RAISE,
  PORTAL_FACE_LATERAL,
  PORTAL_FACE_RISE,
  PORTAL_FACE_TOP,
  TRACK_BED_HEIGHT,
  TUNNEL_ARCH_SEGMENTS,
  TUNNEL_DARKNESS_RAMP_M,
  TUNNEL_HIDDEN_VIEW_HALF_M,
  TUNNEL_HILL_CREST,
  TUNNEL_HILL_FLANK_RUN,
  TUNNEL_HILL_FLANK_START_M,
  TUNNEL_HILL_OUTER,
  TUNNEL_HILL_PEAK_MAX,
  TUNNEL_HILL_PEAK_MIN,
  TUNNEL_HILL_SINK_M,
  TUNNEL_HILL_VARIATION,
  TUNNEL_LAMP_END_MARGIN_M,
  TUNNEL_LAMP_HEIGHT,
  TUNNEL_LAMP_SIZE,
  TUNNEL_LAMP_SPACING_M,
  TUNNEL_PORTAL_DEPTH_M,
  TUNNEL_LINING_M,
  TUNNEL_SPRINGLINE,
  TUNNEL_WALL_FOOT_M,
  TUNNEL_WALL_LATERAL,
} from '../config';
import { hash01 } from '../sim/random';
import { biomeWeights, emptyWeights } from './biomes';
import type { Footprint, FootprintSource } from './gauge';
import { featureAt, featuresIn, ownsPoint, type LineFeature, type TunnelFeature } from './line';

/*
 * Tunnels as data: what a chunk holds of each tunnel (its lining, lamps, portals and the hill
 * over it), the darkness the window sees, and the mountains round it. Pure; no Three.js.
 *
 * The schedule (world/line.ts) places a tunnel in every mountain core; its portals are at the
 * feature's `start` and `end`. The lining is a vertical side wall beside the window that turns
 * at the springline into a quarter-circle arch over the track (config.ts, "Tunnels"); only the
 * window side is built. Lamps stand on the wall at a fixed spacing, centred in the tunnel. Each
 * portal is a concrete face across the cutting, and a hill rises behind it over the tunnel,
 * its flanks reaching on along the line beyond the portals away from the track.
 */

/** The part of a tunnel's lining in a chunk, clipped to [0, length) (chunk-local m). */
export interface TunnelWall {
  /** The tunnel's global feature id. */
  id: number;
  x0: number;
  x1: number;
}

/** A lamp on a tunnel's wall: the centre of its fitting. */
export interface TunnelLamp {
  /** The tunnel's global feature id, and the lamp's number from the entrance. */
  id: number;
  index: number;
  x: number;
  lateral: number;
  height: number;
}

/** A portal face, in the chunk that owns its point along the line. */
export interface TunnelPortal {
  id: number;
  x: number;
  /** The entrance (at the tunnel's start, facing the oncoming train) or the exit (at its end). */
  side: 'entrance' | 'exit';
}

/** The hill over a tunnel, in every chunk its flanks reach into. */
export interface TunnelHill {
  id: number;
  /** The tunnel's whole extent, chunk-local and unclipped (m): x0 may be < 0, x1 > length. */
  x0: number;
  x1: number;
  /** The crest's height (m) and the phase of its variation along the line. */
  peak: number;
  phase: number;
}

const SALT_HILL_PEAK = 0x8101;
const SALT_HILL_PHASE = 0x8201;

/** The arch's centre above the ground datum (m): the springline, on the track centreline. */
export const TUNNEL_ARCH_CENTRE = TRACK_BED_HEIGHT + TUNNEL_SPRINGLINE;
/** The lining's back, lateral (m): where the hill starts. */
export const TUNNEL_HILL_INNER = TUNNEL_WALL_LATERAL + TUNNEL_LINING_M;
/** Furthest a hill's flank reaches along the line beyond a portal (m). */
export const TUNNEL_HILL_REACH = tunnelHillReach(TUNNEL_HILL_OUTER);
/** Highest a hill can be (m). */
export const TUNNEL_HILL_TOP = TUNNEL_HILL_PEAK_MAX * (1 + TUNNEL_HILL_VARIATION);

/**
 * The lining's inner face across the line, from the wall's foot up to the crown: points
 * `[lateral, height]` (m), the side wall's foot, the springline, then the arch in
 * TUNNEL_ARCH_SEGMENTS straight segments to the crown over the centreline.
 */
export function tunnelSection(): [number, number][] {
  const r = TUNNEL_WALL_LATERAL;
  const points: [number, number][] = [[r, -TUNNEL_WALL_FOOT_M]];
  for (let i = 0; i <= TUNNEL_ARCH_SEGMENTS; i++) {
    const a = (i / TUNNEL_ARCH_SEGMENTS) * (Math.PI / 2);
    points.push([i === TUNNEL_ARCH_SEGMENTS ? 0 : r * Math.cos(a), TUNNEL_ARCH_CENTRE + r * Math.sin(a)]);
  }
  return points;
}

/** The portal face's top above the ground at a lateral (m): over the arch, then rising outwards. */
export function portalFaceTop(lateral: number): number {
  return PORTAL_FACE_TOP + Math.max(0, Math.min(lateral, PORTAL_FACE_LATERAL) - TUNNEL_HILL_INNER) * PORTAL_FACE_RISE;
}

/** The same at the face's outer edge, where the hill's near slope begins (m). */
const PORTAL_FACE_EDGE = portalFaceTop(PORTAL_FACE_LATERAL);

/** Where a tunnel's lamps are: the first one's distance from the entrance, and how many (spaced TUNNEL_LAMP_SPACING_M). */
export function tunnelLampOffsets(length: number): { first: number; count: number } {
  const usable = length - 2 * TUNNEL_LAMP_END_MARGIN_M;
  const count = usable >= 0 ? Math.floor(usable / TUNNEL_LAMP_SPACING_M) + 1 : 0;
  return { first: (length - (count - 1) * TUNNEL_LAMP_SPACING_M) / 2, count };
}

/** The world distances of a tunnel's lamps, entrance first. */
export function tunnelLampPositions(tunnel: { readonly start: number; readonly end: number }): number[] {
  const { first, count } = tunnelLampOffsets(tunnel.end - tunnel.start);
  return Array.from({ length: count }, (_, i) => tunnel.start + first + i * TUNNEL_LAMP_SPACING_M);
}

/**
 * How far a hill's flank reaches along the line beyond a portal at a lateral (m): nowhere up to
 * the portal face's edge, then TUNNEL_HILL_FLANK_START_M and TUNNEL_HILL_FLANK_RUN per metre out.
 */
export function tunnelHillReach(lateral: number): number {
  return lateral > PORTAL_FACE_LATERAL
    ? TUNNEL_HILL_FLANK_START_M + (lateral - PORTAL_FACE_LATERAL) * TUNNEL_HILL_FLANK_RUN
    : 0;
}

function smoothstep01(t: number): number {
  const x = Math.min(Math.max(t, 0), 1);
  return x * x * (3 - 2 * x);
}

/**
 * The height of a tunnel's hill above the ground datum (m) at `u` m along the line from the
 * entrance and `lateral` m out, for a tunnel `length` m long with crest `peak` and variation
 * `phase` (TunnelHill). render/tunnelLayers.ts mirrors it in GLSL (HILL_GLSL).
 *
 * Over the tunnel: from the lining's back, the portal face's height (portalFaceTop) out to the
 * face's edge, then rising to the crest and falling to its outer foot, below the ground. Beyond
 * a portal, each lateral's height shrinks to below the ground over the flank's reach there,
 * which is none up to the face's edge: near the track, the hill ends at the face.
 */
export function tunnelHillHeight(length: number, peak: number, phase: number, u: number, lateral: number): number {
  if (lateral < TUNNEL_HILL_INNER + 0.005) return -TUNNEL_HILL_SINK_M;
  const over = Math.max(-u, u - length, 0);
  const reach = over <= 0 ? 0 : tunnelHillReach(lateral);
  if (over > 0 && over >= reach) return -TUNNEL_HILL_SINK_M;
  const envelope = over <= 0 ? 1 : smoothstep01(1 - over / reach);
  const crest = peak * (1 + TUNNEL_HILL_VARIATION * Math.sin(u * 0.013 + phase) * Math.cos(u * 0.031 + 1.7 * phase));
  let profile: number;
  if (lateral <= PORTAL_FACE_LATERAL) profile = portalFaceTop(lateral);
  else if (lateral <= TUNNEL_HILL_CREST) {
    profile = PORTAL_FACE_EDGE + (crest - PORTAL_FACE_EDGE) * smoothstep01((lateral - PORTAL_FACE_LATERAL) / (TUNNEL_HILL_CREST - PORTAL_FACE_LATERAL));
  } else {
    const fall = smoothstep01((lateral - TUNNEL_HILL_CREST) / (TUNNEL_HILL_OUTER - TUNNEL_HILL_CREST));
    profile = (crest + TUNNEL_HILL_SINK_M) * (1 - fall) - TUNNEL_HILL_SINK_M;
  }
  return envelope * (profile + TUNNEL_HILL_SINK_M) - TUNNEL_HILL_SINK_M;
}

function isTunnel(f: LineFeature | null): f is TunnelFeature {
  return f !== null && f.kind === 'tunnel';
}

/**
 * The tunnel whose extent, grown by `reach` (m) at both ends, holds `distance`, or null.
 * `reach` must be under half the shortest tunnel and the feature spacing. Allocates nothing.
 */
function tunnelAround(seed: number, distance: number, reach: number): TunnelFeature | null {
  const here = featureAt(seed, distance);
  if (isTunnel(here)) return here;
  const ahead = featureAt(seed, distance + reach);
  if (isTunnel(ahead)) return ahead;
  const behind = featureAt(seed, distance - reach);
  return isTunnel(behind) ? behind : null;
}

/**
 * How dark the window's view is from tunnels at a distance along the line: 0 outside any tunnel,
 * 1 inside, ramping smoothly (and monotonically) through each portal over TUNNEL_DARKNESS_RAMP_M
 * centred on it. Pure, a function of distance alone (so continuous across chunk edges), and
 * allocation-free on a warm layout cache, so it can be asked every frame. The glass's reflection
 * follows it; the night will reuse it.
 */
export function tunnelDarkness(seed: number, distance: number): number {
  const h = TUNNEL_DARKNESS_RAMP_M / 2;
  const tunnel = tunnelAround(seed, distance, h);
  if (!tunnel) return 0;
  const enter = smoothstep01((distance - (tunnel.start - h)) / TUNNEL_DARKNESS_RAMP_M);
  const leave = smoothstep01((tunnel.end + h - distance) / TUNNEL_DARKNESS_RAMP_M);
  return Math.min(enter, leave);
}

/**
 * Whether the window shows only a tunnel's wall at a distance: the tunnel runs on at least
 * TUNNEL_HIDDEN_VIEW_HALF_M either side. Then nothing beyond the wall needs drawing. Pure and
 * allocation-free.
 */
export function tunnelHidesView(seed: number, distance: number): boolean {
  const f = featureAt(seed, distance);
  return isTunnel(f) && f.start <= distance - TUNNEL_HIDDEN_VIEW_HALF_M && distance + TUNNEL_HIDDEN_VIEW_HALF_M <= f.end;
}

/** How much further the window shows only a tunnel's wall (m); 0 where it does not. Pure and allocation-free. */
export function tunnelHiddenAhead(seed: number, distance: number): number {
  const f = featureAt(seed, distance);
  if (!isTunnel(f) || f.start > distance - TUNNEL_HIDDEN_VIEW_HALF_M) return 0;
  return Math.max(f.end - TUNNEL_HIDDEN_VIEW_HALF_M - distance, 0);
}

const ridgeWeights = emptyWeights();

/**
 * How much the far ridges rise in the mountain biome, round every tunnel: 1 plus the layer's
 * MOUNTAIN_RIDGE_RAISE times the mountain weight at the distance. Continuous along the line, as
 * the weights are. Allocates nothing.
 */
export function mountainRidgeScale(seed: number, layer: number, distance: number): number {
  const raise = MOUNTAIN_RIDGE_RAISE[layer] ?? 0;
  if (raise === 0) return 1;
  return 1 + raise * biomeWeights(seed, distance, ridgeWeights).mountain;
}

function tunnelsIn(seed: number, from: number, to: number): TunnelFeature[] {
  return featuresIn(seed, from, to).filter(isTunnel);
}

/** A chunk's part of every tunnel's lining, its lamps and the portals it owns. */
export function generateTunnelNear(
  seed: number,
  start: number,
  length: number,
): { tunnelWalls: TunnelWall[]; tunnelLamps: TunnelLamp[]; tunnelPortals: TunnelPortal[] } {
  const chunk = { length };
  const tunnelWalls: TunnelWall[] = [];
  const tunnelLamps: TunnelLamp[] = [];
  const tunnelPortals: TunnelPortal[] = [];
  for (const t of tunnelsIn(seed, start, start + length)) {
    const x0 = t.start - start;
    const x1 = t.end - start;
    tunnelWalls.push({ id: t.id, x0: Math.max(x0, 0), x1: Math.min(x1, length) });
    tunnelLampPositions(t).forEach((p, index) => {
      const x = p - start;
      if (!ownsPoint(chunk, x)) return;
      tunnelLamps.push({
        id: t.id,
        index,
        x,
        lateral: TUNNEL_WALL_LATERAL - TUNNEL_LAMP_SIZE[2] / 2,
        height: TRACK_BED_HEIGHT + TUNNEL_LAMP_HEIGHT,
      });
    });
    if (ownsPoint(chunk, x0)) tunnelPortals.push({ id: t.id, x: x0, side: 'entrance' });
    if (ownsPoint(chunk, x1)) tunnelPortals.push({ id: t.id, x: x1, side: 'exit' });
  }
  return { tunnelWalls, tunnelLamps, tunnelPortals };
}

/** Every tunnel hill reaching into a chunk, with its crest from hash(seed, tunnel id). */
export function generateTunnelHills(seed: number, start: number, length: number): TunnelHill[] {
  return tunnelsIn(seed, start - TUNNEL_HILL_REACH, start + length + TUNNEL_HILL_REACH).map((t) => ({
    id: t.id,
    x0: t.start - start,
    x1: t.end - start,
    peak: TUNNEL_HILL_PEAK_MIN + hash01(seed, t.id, SALT_HILL_PEAK) * (TUNNEL_HILL_PEAK_MAX - TUNNEL_HILL_PEAK_MIN),
    phase: hash01(seed, t.id, SALT_HILL_PHASE) * Math.PI * 2,
  }));
}

// Footprints (world/gauge.ts): the lining's side wall and arch segments, the lamps, the portal
// faces and the hills, each an axis-aligned box round the part.

/** Boxes round the lining's cross-section: the side wall, then each arch segment, `[lateral0, lateral1, bottom, top]`. */
function liningBoxes(): [number, number, number, number][] {
  const r0 = TUNNEL_WALL_LATERAL;
  const r1 = TUNNEL_WALL_LATERAL + TUNNEL_LINING_M;
  const c = TUNNEL_ARCH_CENTRE;
  const boxes: [number, number, number, number][] = [[r0, r1, -TUNNEL_WALL_FOOT_M, c]];
  for (let i = 0; i < TUNNEL_ARCH_SEGMENTS; i++) {
    const a0 = (i / TUNNEL_ARCH_SEGMENTS) * (Math.PI / 2);
    const a1 = ((i + 1) / TUNNEL_ARCH_SEGMENTS) * (Math.PI / 2);
    boxes.push([r0 * Math.cos(a1), r1 * Math.cos(a0), c + r0 * Math.sin(a0), c + r1 * Math.sin(a1)]);
  }
  return boxes;
}

/** Boxes round a portal face: beside the opening, then over each arch segment up to the face's top. */
function portalBoxes(): [number, number, number, number][] {
  const r = TUNNEL_WALL_LATERAL;
  const c = TUNNEL_ARCH_CENTRE;
  const boxes: [number, number, number, number][] = [
    [r, PORTAL_FACE_LATERAL, -TUNNEL_HILL_SINK_M, portalFaceTop(PORTAL_FACE_LATERAL)],
  ];
  for (let i = 0; i < TUNNEL_ARCH_SEGMENTS; i++) {
    const a0 = (i / TUNNEL_ARCH_SEGMENTS) * (Math.PI / 2);
    const a1 = ((i + 1) / TUNNEL_ARCH_SEGMENTS) * (Math.PI / 2);
    boxes.push([r * Math.cos(a1), r * Math.cos(a0), c + r * Math.sin(a0), portalFaceTop(r)]);
  }
  return boxes;
}

const LINING_BOXES = liningBoxes();
const PORTAL_BOXES = portalBoxes();

function pushBoxes(
  out: Footprint[],
  source: string,
  kind: string,
  x0: number,
  x1: number,
  boxes: readonly (readonly [number, number, number, number])[],
): void {
  for (const [lateral0, lateral1, bottom, top] of boxes) out.push({ source, kind, x0, x1, lateral0, lateral1, bottom, top });
}

export const tunnelWallFootprints: FootprintSource = (chunk, out) => {
  for (const w of chunk.near.tunnelWalls) pushBoxes(out, 'near.tunnelWalls', 'tunnel-lining', w.x0, w.x1, LINING_BOXES);
};

export const tunnelLampFootprints: FootprintSource = (chunk, out) => {
  const [along, up, outward] = TUNNEL_LAMP_SIZE;
  for (const l of chunk.near.tunnelLamps) {
    out.push({
      source: 'near.tunnelLamps',
      kind: 'tunnel-lamp',
      x0: l.x - along / 2,
      x1: l.x + along / 2,
      lateral0: l.lateral - outward / 2,
      lateral1: l.lateral + outward / 2,
      bottom: l.height - up / 2,
      top: l.height + up / 2,
    });
  }
};

export const tunnelPortalFootprints: FootprintSource = (chunk, out) => {
  for (const p of chunk.near.tunnelPortals) {
    // The face stands out of the tunnel from the portal: before an entrance, after an exit.
    const x0 = p.side === 'entrance' ? p.x - TUNNEL_PORTAL_DEPTH_M : p.x;
    pushBoxes(out, 'near.tunnelPortals', 'tunnel-portal', x0, x0 + TUNNEL_PORTAL_DEPTH_M, PORTAL_BOXES);
  }
};

export const tunnelHillFootprints: FootprintSource = (chunk, out) => {
  for (const h of chunk.middle.tunnelHills) {
    out.push({
      source: 'middle.tunnelHills',
      kind: 'tunnel-hill',
      x0: Math.max(h.x0 - TUNNEL_HILL_REACH, 0),
      x1: Math.min(h.x1 + TUNNEL_HILL_REACH, chunk.length),
      lateral0: TUNNEL_HILL_INNER,
      lateral1: TUNNEL_HILL_OUTER,
      bottom: -TUNNEL_HILL_SINK_M,
      top: h.peak * (1 + TUNNEL_HILL_VARIATION),
    });
  }
};
