import { POLE_DENSITY_MIN, POLE_SPACING, POLE_SPACING_JITTER, WIRE_ATTACH_HEIGHTS, WIRE_SAG_RATIO } from '../config';
import { POLE_NUDGE_MAX, wirePoint, wireRunEnd, type ChunkDescription, type Pole, type WireSpan } from './generate';
import { trackRise } from './rise';

/*
 * Overhead wires: their catenary shape, and pole thinning (fewer poles under reduced motion)
 * with the wire spans re-hung between the poles that remain. Pure; no Three.js.
 *
 * Thinning keeps a built pole by its global index alone; a kept pole's wires run to the next
 * kept pole unless the run breaks there (world/generate.ts, wireRunEnd: that pole is not built,
 * or a station, tunnel or bridge lies between), so at every density each span joins two
 * built poles and none crosses those features.
 */

/** A pole density clamped to [POLE_DENSITY_MIN, 1]; anything not finite keeps every pole. */
export function clampPoleDensity(density: number): number {
  if (!Number.isFinite(density)) return 1;
  return Math.min(Math.max(density, POLE_DENSITY_MIN), 1);
}

/**
 * Whether pole `k` stands at a density in (0, 1]: an even, deterministic pattern by global
 * pole index (a pole stands where `floor(k · density)` steps up), independent of chunks, so a
 * pole is kept or dropped the same wherever the ride joins the line. Kept poles are never
 * more than `ceil(1 / density)` indices apart.
 */
export function poleKept(k: number, density: number): boolean {
  if (density >= 1) return true;
  return Math.floor((k + 1) * density) > Math.floor(k * density);
}

/** The first kept pole index after `k`. */
export function nextKeptPole(k: number, density: number): number {
  let j = k + 1;
  while (!poleKept(j, density)) j++;
  return j;
}

/** The largest gap between kept poles, in pole indices, at the least density. */
export const MAX_POLE_GAP = Math.ceil(1 / POLE_DENSITY_MIN);

/**
 * How far (m) a wire span can run past the end of the chunk its first pole is in: the widest
 * gap between kept poles, the last of them moved clear of a crossing.
 */
export const MAX_WIRE_OVERHANG = MAX_POLE_GAP * (POLE_SPACING + 2 * POLE_SPACING_JITTER) + POLE_NUDGE_MAX;

/** The chunk's poles that stand at a density. */
export function keptPoles(chunk: ChunkDescription, density: number): Pole[] {
  const d = clampPoleDensity(density);
  return d >= 1 ? chunk.near.poles : chunk.near.poles.filter((p) => poleKept(p.index, d));
}

/**
 * The chunk's wire spans at a density: at 1, exactly the description's spans; below it, one
 * span per wire from each kept pole to the next kept pole (which may be chunks ahead), sagging
 * by the same ratio, unless the run breaks there. The chunk description itself is never changed.
 */
export function keptWireSpans(chunk: ChunkDescription, density: number): WireSpan[] {
  const d = clampPoleDensity(density);
  if (d >= 1) return chunk.near.wireSpans;
  const spans: WireSpan[] = [];
  for (const pole of chunk.near.poles) {
    if (!poleKept(pole.index, d)) continue;
    const to = wireRunEnd(chunk.seed, chunk.start + pole.x, nextKeptPole(pole.index, d));
    if (to === null) continue;
    const toX = to - chunk.start;
    const [up, toUp] = [trackRise(chunk.seed, chunk.start + pole.x), trackRise(chunk.seed, to)];
    for (let w = 0; w < WIRE_ATTACH_HEIGHTS.length; w++) {
      spans.push({
        wire: w,
        from: wirePoint(pole.x, w, up),
        to: wirePoint(toX, w, toUp),
        sag: (toX - pole.x) * WIRE_SAG_RATIO,
      });
    }
  }
  return spans;
}

/**
 * The catenary parameter `a` (m) of a level span of length `span` that sags `sag` at its
 * middle: the root of a·(cosh(span / 2a) − 1) = sag, found by bisection on log a.
 */
export function catenaryParameter(span: number, sag: number): number {
  const half = span / 2;
  const sagAt = (a: number): number => a * (Math.cosh(half / a) - 1);
  // sagAt falls as a grows; bracket the root between a tight and a slack wire.
  let lo = Math.log(half / 20);
  let hi = Math.log((half * half) / Math.max(sag, 1e-9));
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (sagAt(Math.exp(mid)) > sag) lo = mid;
    else hi = mid;
  }
  return Math.exp((lo + hi) / 2);
}

/**
 * How far a wire hangs below the straight chord between its ends at fraction `t` (0–1) of
 * the span: a catenary through both ends, dropping exactly `sag` at mid-span. A span with no
 * length or no sag is straight.
 */
export function catenaryDrop(t: number, span: number, sag: number, a = catenaryParameter(span, sag)): number {
  if (!(span > 0) || !(sag > 0)) return 0;
  const u = (t - 0.5) * span;
  return Math.max(sag - a * (Math.cosh(u / a) - 1), 0);
}
