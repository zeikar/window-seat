/*
 * Chunk streaming for one depth band: which chunks must be built, which may be built ahead,
 * and which can be recycled, as the train's distance changes. Generic over the slot type and
 * free of Three.js, so the rules are unit-tested on their own.
 *
 * A band holds a fixed pool of slots, allocated once. Chunk `k` spans [k·length, (k+1)·length)
 * along the line, and its content may reach `reachBefore` / `reachAfter` beyond that (a wire
 * hung to a pole in the next chunk). At a train distance `d`:
 *
 * - the view is [d − view, d + view]: every chunk whose content reaches into it is built at
 *   once, in the same update, whatever the budget, so nothing in view is ever missing;
 * - chunks up to `ahead` beyond the view are built ahead, at most `budget` per update, nearest
 *   first, so building is spread across frames;
 * - a chunk is recycled only once its content is more than `keepBehind` behind the view (or
 *   beyond the build-ahead range, after a jump backwards). A chunk in view is never recycled,
 *   and building chunk N+1 only takes a free slot, so it never disturbs chunk N.
 */

export interface BandSpec {
  /** Chunk length along the line (m). */
  readonly length: number;
  /** How far content may reach before the chunk's start and past its end (m). */
  readonly reachBefore: number;
  readonly reachAfter: number;
  /** Half-width of the along-line range in view at this band's farthest content (m). */
  readonly view: number;
  /** Build this far ahead of the view (m), within the per-update budget. */
  readonly ahead: number;
  /** Keep a chunk this far behind the view (m) before recycling it. */
  readonly keepBehind: number;
}

/** What a band's pool does with its slots; called by {@link ChunkStreamer}. */
export interface SlotSink<S> {
  /** Fill `slot` with chunk `index` and show it. */
  build(slot: S, index: number): void;
  /** Hide `slot`; it is free for another chunk. */
  release(slot: S): void;
  /** Place `slot` at `offset` = chunk start − train distance (m), small near the view. */
  place(slot: S, offset: number): void;
}

/** Number of slots a band needs: every chunk that can be built or kept at one distance, plus one. */
export function poolSize(spec: BandSpec): number {
  const span = spec.keepBehind + 2 * spec.view + spec.ahead + spec.reachBefore + spec.reachAfter;
  return Math.floor(span / spec.length) + 2;
}

/** The first chunk index whose content reaches past `lo`. */
function firstIndex(spec: BandSpec, lo: number): number {
  return Math.floor((lo - spec.reachAfter) / spec.length);
}

/** The last chunk index whose content starts before `hi`. */
function lastIndex(spec: BandSpec, hi: number): number {
  return Math.ceil((hi + spec.reachBefore) / spec.length) - 1;
}

/** The chunk indices whose content reaches into [lo, hi], as [first, last]. */
export function indexRange(spec: BandSpec, lo: number, hi: number): [number, number] {
  return [firstIndex(spec, lo), lastIndex(spec, hi)];
}

/** Whether chunk `index`'s content reaches into [lo, hi]. */
export function reaches(spec: BandSpec, index: number, lo: number, hi: number): boolean {
  const start = index * spec.length - spec.reachBefore;
  const end = (index + 1) * spec.length + spec.reachAfter;
  return end > lo && start < hi;
}

export class ChunkStreamer<S> {
  readonly spec: BandSpec;
  readonly slots: readonly S[];
  private readonly sink: SlotSink<S>;
  /** Chunk index held by each slot, or NaN when the slot is free. */
  private readonly held: Float64Array;
  private builds = 0;

  constructor(spec: BandSpec, slots: readonly S[], sink: SlotSink<S>) {
    if (slots.length < poolSize(spec)) throw new RangeError(`a band needs ${poolSize(spec)} slots, got ${slots.length}`);
    this.spec = spec;
    this.slots = slots;
    this.sink = sink;
    this.held = new Float64Array(slots.length).fill(Number.NaN);
    for (const slot of slots) sink.release(slot);
  }

  /** Chunks built since construction (each build fills one slot). */
  get buildCount(): number {
    return this.builds;
  }

  /** Slots holding a chunk. */
  get activeCount(): number {
    let n = 0;
    for (let i = 0; i < this.held.length; i++) if (!Number.isNaN(this.held[i])) n++;
    return n;
  }

  /** The chunk index a slot holds, or NaN when free. */
  indexAt(slot: number): number {
    return this.held[slot] ?? Number.NaN;
  }

  /** Whether chunk `index` is built. */
  has(index: number): boolean {
    return this.slotOf(index) >= 0;
  }

  /**
   * Stream for train distance `distance`: recycle chunks left behind, build every chunk in
   * view now, build up to `budget` more ahead, and place every built chunk. Returns the
   * number of chunks built. Allocates nothing itself.
   */
  update(distance: number, budget: number): number {
    const s = this.spec;
    const viewLo = distance - s.view;
    const viewHi = distance + s.view;
    const keepLo = viewLo - s.keepBehind;
    const aheadHi = viewHi + s.ahead;

    for (let i = 0; i < this.held.length; i++) {
      const index = this.held[i] ?? Number.NaN;
      if (Number.isNaN(index) || reaches(s, index, keepLo, aheadHi)) continue;
      this.held[i] = Number.NaN;
      this.sink.release(this.slots[i] as S);
    }

    let built = 0;
    const first = firstIndex(s, viewLo);
    const lastInView = lastIndex(s, viewHi);
    for (let k = first; k <= lastInView; k++) if (this.ensure(k)) built++;
    const lastAhead = lastIndex(s, aheadHi);
    for (let k = lastInView + 1; k <= lastAhead && built < budget; k++) if (this.ensure(k)) built++;

    for (let i = 0; i < this.held.length; i++) {
      const index = this.held[i] ?? Number.NaN;
      if (!Number.isNaN(index)) this.sink.place(this.slots[i] as S, index * s.length - distance);
    }
    return built;
  }

  /** Recycle every slot and build chunks again from scratch on the next update. */
  reset(): void {
    for (let i = 0; i < this.held.length; i++) {
      if (Number.isNaN(this.held[i])) continue;
      this.held[i] = Number.NaN;
      this.sink.release(this.slots[i] as S);
    }
  }

  /** Rebuild every built chunk in its slot (after a build option changed). */
  rebuild(): void {
    for (let i = 0; i < this.held.length; i++) {
      const index = this.held[i] ?? Number.NaN;
      if (Number.isNaN(index)) continue;
      this.sink.build(this.slots[i] as S, index);
      this.builds++;
    }
  }

  private slotOf(index: number): number {
    for (let i = 0; i < this.held.length; i++) if (this.held[i] === index) return i;
    return -1;
  }

  /** Build chunk `index` in a free slot unless it is built already; true when it built. */
  private ensure(index: number): boolean {
    if (this.slotOf(index) >= 0) return false;
    let slot = -1;
    for (let i = 0; i < this.held.length && slot < 0; i++) if (Number.isNaN(this.held[i])) slot = i;
    if (slot < 0) throw new Error(`chunk pool exhausted building chunk ${index}`);
    this.held[slot] = index;
    this.sink.build(this.slots[slot] as S, index);
    this.builds++;
    return true;
  }
}
