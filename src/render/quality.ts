import {
  QUALITY_AUTO_RECORD_MAX_AGE_MS,
  QUALITY_AUTO_STORAGE_KEY,
  QUALITY_PARAM,
  QUALITY_PRESETS,
  QUALITY_STORAGE_KEY,
} from '../config';
import { AUTO_LADDER, AutoQualityPolicy, type AutoQualityStatus } from './autoQuality';
import type { FrameSampleSource, FrameTimeSink } from './gpuTimer';
import type { RenderPath } from './post/PostChain';

// Quality presets (PLAN §6, "Quality presets and budgets"; #47). Four presets scale the look;
// their table is config.ts's QUALITY_PRESETS, and each feature reads only its own entry. The
// rider picks one with `?quality=`, the settings menu or the Q key, or leaves it on `auto`; the
// choice persists in localStorage. On `auto` the preset follows measured frame times
// (render/autoQuality.ts, #49), starting from auto's record of an earlier visit (AutoRecord),
// or AUTO_PRESET.

/** The presets, lowest first. */
export const QUALITY_PRESET_NAMES = ['low', 'medium', 'high', 'ultra'] as const;
export type QualityPreset = (typeof QUALITY_PRESET_NAMES)[number];

/** What the rider can choose: a preset, or `auto`. The order is the control's cycle. */
export const QUALITY_CHOICES = ['auto', ...QUALITY_PRESET_NAMES] as const;
export type QualityChoice = (typeof QUALITY_CHOICES)[number];

/** The preset `auto` starts on where it has not settled on one before (see {@link readStoredAutoPreset}). */
export const AUTO_PRESET: QualityPreset = 'medium';

/** One preset's entry: every per-preset flag and size (config.ts, QUALITY_PRESETS, has the units). */
export interface QualitySettings {
  readonly renderPath: RenderPath;
  readonly dprCap: number;
  readonly msaaSamples: number;
  readonly shadows: { readonly cascades: number; readonly mapSize: number; readonly distanceM: number; readonly softPcf: boolean };
  readonly pmremSize: number;
  readonly envSpecular: boolean;
  readonly normalMaps: boolean;
  readonly depthEdges: boolean;
  readonly gtao: { readonly resolution: number; readonly directions: number };
  readonly bloom: { readonly levels: number };
  readonly shafts: { readonly resolution: number; readonly taps: number };
  readonly grade: {
    readonly lut: boolean;
    readonly vignette: boolean;
    readonly chromaticAberration: boolean;
  };
  readonly water: { readonly reflection: number; readonly reflects: 'none' | 'far' | 'middle' | 'vegetation' };
  readonly grass: { readonly rangeM: number; readonly dense: boolean };
  readonly trees: { readonly twoCards: boolean; readonly nearTexels: number; readonly farTexels: number; readonly ridgeRows: number; readonly hill: readonly [near: number, far: number]; readonly banks: number; readonly wayside: number };
  readonly posters: { readonly texels: number };
}

/** The preset table, typed: config.ts's QUALITY_PRESETS must fit {@link QualitySettings}. */
export const PRESETS: Readonly<Record<QualityPreset, QualitySettings>> = QUALITY_PRESETS;

export function isQualityChoice(value: unknown): value is QualityChoice {
  return (QUALITY_CHOICES as readonly unknown[]).includes(value);
}

export function isQualityPreset(value: unknown): value is QualityPreset {
  return (QUALITY_PRESET_NAMES as readonly unknown[]).includes(value);
}

/** The preset a choice puts in force: itself, or for `auto` the preset auto is on (by default {@link AUTO_PRESET}). */
export function presetFor(choice: QualityChoice, autoPreset: QualityPreset = AUTO_PRESET): QualityPreset {
  return choice === 'auto' ? autoPreset : choice;
}

/**
 * The choice `?quality=` makes: null when the URL has none, the value when it is one of
 * {@link QUALITY_CHOICES}, and `auto` for any other value.
 */
export function qualityParam(search: string): QualityChoice | null {
  const value = new URLSearchParams(search).get(QUALITY_PARAM);
  if (value === null) return null;
  const choice = value.trim().toLowerCase();
  return isQualityChoice(choice) ? choice : 'auto';
}

/**
 * The choice when neither the URL nor a stored choice makes one: `low` in the e2e build, so CI
 * draws the same frames on every run whatever the device, else `auto`.
 */
export function defaultQuality(mode: string): QualityChoice {
  return mode === 'e2e' ? 'low' : 'auto';
}

/** The choice at load: the URL's, then the stored one, then the build's default. */
export function resolveQuality(search: string, stored: QualityChoice | null, fallback: QualityChoice): QualityChoice {
  return qualityParam(search) ?? stored ?? fallback;
}

/** The next choice in the control's cycle (auto, low, medium, high, ultra, then auto again). */
export function nextQuality(choice: QualityChoice): QualityChoice {
  const i = QUALITY_CHOICES.indexOf(choice);
  return QUALITY_CHOICES[(i + 1) % QUALITY_CHOICES.length] ?? 'auto';
}

/** The parts of `localStorage` the choice is kept in. */
export interface QualityStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * The page's localStorage, or null where it is missing or blocked (reading `localStorage`
 * itself throws where storage is disabled).
 */
export function pageStorage(win: Pick<Window, 'localStorage'>): QualityStorage | null {
  try {
    return win.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The stored choice, or null when there is none, it is not a choice, or storage fails. */
export function readStoredQuality(storage: QualityStorage | null): QualityChoice | null {
  try {
    const value = storage?.getItem(QUALITY_STORAGE_KEY) ?? null;
    return isQualityChoice(value) ? value : null;
  } catch {
    return null;
  }
}

/** Keep a choice for the next visit; a full or blocked storage just forgets it. */
export function storeQuality(storage: QualityStorage | null, choice: QualityChoice): void {
  try {
    storage?.setItem(QUALITY_STORAGE_KEY, choice);
  } catch {
    // Not kept: the choice still holds for this visit.
  }
}

/**
 * Auto's record of an earlier visit (PLAN §6, "Quality preset selection"): kept only for a
 * step decided on GPU timer samples (a step decided on frame intervals holds for its visit
 * only, but for one down from a kept preset above AUTO_PRESET, which it takes back), and
 * ignored after QUALITY_AUTO_RECORD_MAX_AGE_MS. A manual choice clears it.
 */
export interface AutoRecord {
  /** The preset auto settled on: the next visit's `auto` starts there. */
  readonly preset: QualityPreset;
  /** The preset auto last stepped down from: it never steps up to it or above; null for none. */
  readonly ceiling: QualityPreset | null;
  /**
   * When that step down was (ms since the epoch); null without a ceiling. A ceiling is
   * ignored after QUALITY_AUTO_RECORD_MAX_AGE_MS of its own: a later step up keeps it, and
   * does not make it newer.
   */
  readonly ceilingAt: number | null;
  /** When it was kept (ms since the epoch). */
  readonly at: number;
}

/**
 * Auto's record, or null when there is none, it is older than QUALITY_AUTO_RECORD_MAX_AGE_MS
 * (or dated in the future), it is not a record (an older format among them: the bare preset
 * an earlier build kept), its ceiling is not above its preset, or storage fails. A ceiling
 * older than QUALITY_AUTO_RECORD_MAX_AGE_MS is dropped (null) from a record that is not.
 */
export function readAutoRecord(storage: QualityStorage | null, now: number): AutoRecord | null {
  try {
    const text = storage?.getItem(QUALITY_AUTO_STORAGE_KEY) ?? null;
    if (text === null) return null;
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null) return null;
    const { preset, ceiling, ceilingAt, at } = value as Record<string, unknown>;
    if (!isQualityPreset(preset) || !(ceiling === null || isQualityPreset(ceiling))) return null;
    if (!recent(at, now)) return null;
    if (ceiling === null) return ceilingAt === null ? { preset, ceiling, ceilingAt, at } : null;
    // A ceiling's step down comes before (or with) the record it is kept in.
    if (typeof ceilingAt !== 'number' || !(ceilingAt <= at)) return null;
    if (AUTO_LADDER.indexOf(ceiling) <= AUTO_LADDER.indexOf(preset)) return null;
    return recent(ceilingAt, now) ? { preset, ceiling, ceilingAt, at } : { preset, ceiling: null, ceilingAt: null, at };
  } catch {
    return null;
  }
}

/** Whether `at` (ms since the epoch) is a time at most QUALITY_AUTO_RECORD_MAX_AGE_MS before `now`. */
function recent(at: unknown, now: number): at is number {
  return typeof at === 'number' && now - at >= 0 && now - at <= QUALITY_AUTO_RECORD_MAX_AGE_MS;
}

/** Keep auto's record for the next visit; a full or blocked storage just forgets it. */
export function storeAutoRecord(storage: QualityStorage | null, record: AutoRecord): void {
  try {
    storage?.setItem(QUALITY_AUTO_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Not kept: the next visit's auto starts on AUTO_PRESET.
  }
}

/** Forget auto's record (a manual choice). */
export function clearAutoRecord(storage: QualityStorage | null): void {
  try {
    storage?.removeItem(QUALITY_AUTO_STORAGE_KEY);
  } catch {
    // Blocked storage: nothing was kept either.
  }
}

/** The preset the engine starts on for a choice: for `auto`, its record's, else AUTO_PRESET. */
export function startPreset(choice: QualityChoice, storage: QualityStorage | null, now: number = Date.now()): QualityPreset {
  return presetFor(choice, readAutoRecord(storage, now)?.preset ?? AUTO_PRESET);
}

export interface QualityOptions {
  /** The choice at load (see {@link resolveQuality}); the engine already draws its preset ({@link startPreset}). */
  readonly choice: QualityChoice;
  /** Put a preset in force (Engine.setQuality); called only when the preset changes, never from the frame callback. */
  readonly apply: (preset: QualityPreset) => void;
  /** Where a manual choice, and auto's record, persist; null keeps them for this visit only. */
  readonly storage?: QualityStorage | null;
  /** The wall clock (ms since the epoch) auto's record is dated by; Date.now by default. */
  readonly now?: () => number;
  /**
   * Turn frame-time measurement on for auto (Engine.measureFrames): called with the sink to
   * feed while the choice is `auto`, and with null when it is not. Omitted, auto stays on its
   * starting preset.
   */
  readonly measure?: (sink: FrameTimeSink | null) => void;
  /**
   * Run a switch auto decided in the frame callback, later and outside it; by default in a
   * task of its own (`setTimeout(run, 0)`).
   */
  readonly schedule?: (run: () => void) => void;
}

/**
 * The rider's quality choice and the preset it puts in force. A choice comes from input (the
 * settings menu, the Q key) and is stored for the next visit. On `auto`, the frame times the
 * engine feeds it ({@link frameTime}) move the preset: a switch is decided in the frame
 * callback but put in force later, outside it (see {@link QualityOptions.schedule}); a step
 * decided on GPU timer samples is recorded for the next visit (AutoRecord). Any other choice
 * turns auto off and clears that record, and choosing `auto` again starts it afresh on
 * AUTO_PRESET.
 */
export class Quality implements FrameTimeSink {
  private current: QualityChoice;
  private readonly options: QualityOptions;
  private readonly storage: QualityStorage | null;
  private policy: AutoQualityPolicy;
  /** When auto stepped down from its policy's ceiling (ms since the epoch); null without one. */
  private ceilingAt: number | null;
  private readonly now: () => number;
  private readonly listeners = new Set<() => void>();
  private scheduled = false;

  constructor(options: QualityOptions) {
    this.options = options;
    this.current = options.choice;
    this.storage = options.storage ?? null;
    this.now = options.now ?? Date.now;
    // Auto starts on its record's preset, under its ceiling (startPreset), else AUTO_PRESET.
    const record = readAutoRecord(this.storage, this.now());
    this.policy = new AutoQualityPolicy(record?.preset ?? AUTO_PRESET, { ceiling: record?.ceiling ?? null });
    this.ceilingAt = record?.ceilingAt ?? null;
    if (this.current === 'auto') options.measure?.(this);
  }

  get choice(): QualityChoice {
    return this.current;
  }

  /** The preset in force. */
  get preset(): QualityPreset {
    return presetFor(this.current, this.policy.preset);
  }

  /** Auto's state (allocates: for the debug handle), whether or not auto is the choice. */
  get auto(): AutoQualityStatus & { readonly on: boolean } {
    return { on: this.current === 'auto', ...this.policy.status() };
  }

  /** Choose, store the choice, and put its preset in force if that changes it. */
  set(choice: QualityChoice): void {
    const before = this.preset;
    const wasAuto = this.current === 'auto';
    this.current = choice;
    storeQuality(this.storage, choice);
    if (choice !== 'auto') {
      // A manual choice clears auto's record, turns auto off and drops a switch it had decided.
      clearAutoRecord(this.storage);
      if (wasAuto) {
        this.options.measure?.(null);
        if (this.policy.pending !== null) this.policy.cancel();
      }
    } else if (!wasAuto) {
      // Back on auto: afresh, from AUTO_PRESET, with no history and no ceiling.
      this.policy = new AutoQualityPolicy(AUTO_PRESET);
      this.ceilingAt = null;
    }
    if (this.preset !== before) this.options.apply(this.preset);
    if (!wasAuto && choice === 'auto') this.options.measure?.(this);
    this.changed();
  }

  /** Move to the next choice in the cycle ({@link nextQuality}). */
  cycle(): void {
    this.set(nextQuality(this.current));
  }

  /** Call `listener` whenever the choice or the preset in force changes (auto included); returns the unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** One frame time, from the frame callback (FrameTimeSink): auto reads it. Allocates nothing. */
  frameTime(ms: number, source: FrameSampleSource, now: number, refreshMs: number): void {
    if (this.current !== 'auto') return;
    if (this.policy.sample(ms, source, now, refreshMs) === null || this.scheduled) return;
    this.scheduled = true;
    (this.options.schedule ?? defaultSchedule)(this.applyAuto);
  }

  /** The interval between drawn frames beside their GPU time (FrameTimeSink). Allocates nothing. */
  interval(ms: number, now: number, refreshMs: number, dueMs = 0): void {
    if (this.current === 'auto') this.policy.interval(ms, now, refreshMs, dueMs);
  }

  /** Whether auto needs the display's refresh to judge by, on GPU time (FrameTimeSink). */
  get asksRefresh(): boolean {
    return this.current === 'auto' && this.policy.asksRefresh;
  }

  /** The loop restarted (FrameTimeSink): auto warms up again. */
  restart(): void {
    if (this.policy.pending === null) this.policy.restart();
  }

  /** Put auto's decided switch in force, outside the frame callback. Bound once. */
  private readonly applyAuto = (): void => {
    this.scheduled = false;
    const target = this.policy.pending;
    if (target === null) return;
    if (this.current !== 'auto') {
      this.policy.cancel();
      return;
    }
    const from = this.policy.preset;
    const source = this.policy.pendingSource;
    this.options.apply(target);
    // Commit after the switch, so the warm-up starts with the new preset's first frame.
    this.policy.commit();
    // Only GPU time tells this device's cost apart from the display's pacing or a throttle,
    // so only its steps outlive the visit. A step down sets the ceiling, dated now; a step up
    // keeps the ceiling it started under, with that ceiling's own date. But a step down from a preset the
    // record holds as reached by a step up takes that back, whatever it was decided on: timer queries that
    // starve there would else have every visit start on it and stutter.
    const down = AUTO_LADDER.indexOf(target) < AUTO_LADDER.indexOf(from);
    const undone = down && AUTO_LADDER.indexOf(from) > AUTO_LADDER.indexOf(AUTO_PRESET) && readAutoRecord(this.storage, this.now())?.preset === from;
    if (source === 'gpu' || undone) {
      const at = this.now();
      if (down) {
        storeAutoRecord(this.storage, { preset: target, ceiling: from, ceilingAt: at, at });
      } else {
        storeAutoRecord(this.storage, { preset: target, ceiling: this.policy.ceiling, ceilingAt: this.ceilingAt, at });
      }
    }
    this.changed();
  };

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}

function defaultSchedule(run: () => void): void {
  setTimeout(run, 0);
}
