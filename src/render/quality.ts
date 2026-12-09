import { QUALITY_PARAM, QUALITY_PRESETS, QUALITY_STORAGE_KEY } from '../config';
import type { RenderPath } from './post/PostChain';

// Quality presets (PLAN §6, "Quality presets and budgets"; #47). Four presets scale the look;
// their table is config.ts's QUALITY_PRESETS, and each feature reads only its own entry. The
// rider picks one with `?quality=`, the controls' quality button or the Q key, or leaves it on
// `auto`; the choice persists in localStorage. Auto-selection by measured frame time is #49:
// until then `auto` acts as AUTO_PRESET.

/** The presets, lowest first. */
export const QUALITY_PRESET_NAMES = ['low', 'medium', 'high', 'ultra'] as const;
export type QualityPreset = (typeof QUALITY_PRESET_NAMES)[number];

/** What the rider can choose: a preset, or `auto`. The order is the control's cycle. */
export const QUALITY_CHOICES = ['auto', ...QUALITY_PRESET_NAMES] as const;
export type QualityChoice = (typeof QUALITY_CHOICES)[number];

/** The preset `auto` acts as until auto-selection (#49) measures the device. */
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
  readonly bloom: boolean;
  readonly shafts: number;
  readonly grade: {
    readonly lut: boolean;
    readonly vignette: boolean;
    readonly grain: boolean;
    readonly chromaticAberration: boolean;
  };
  readonly clouds: { readonly layers: number; readonly raymarched: boolean; readonly highRes: boolean };
  readonly water: { readonly reflection: number; readonly reflects: 'none' | 'far' | 'middle' | 'vegetation' };
  readonly grass: { readonly rangeM: number; readonly dense: boolean };
  readonly trees: { readonly cards: boolean; readonly denseFoliage: boolean };
}

/** The preset table, typed: config.ts's QUALITY_PRESETS must fit {@link QualitySettings}. */
export const PRESETS: Readonly<Record<QualityPreset, QualitySettings>> = QUALITY_PRESETS;

export function isQualityChoice(value: unknown): value is QualityChoice {
  return (QUALITY_CHOICES as readonly unknown[]).includes(value);
}

/** The preset a choice puts in force: itself, or {@link AUTO_PRESET} for `auto`. */
export function presetFor(choice: QualityChoice): QualityPreset {
  return choice === 'auto' ? AUTO_PRESET : choice;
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

export interface QualityOptions {
  /** The choice at load (see {@link resolveQuality}); the engine already draws its preset. */
  readonly choice: QualityChoice;
  /** Put a preset in force (Engine.setQuality); called only when the preset changes. */
  readonly apply: (preset: QualityPreset) => void;
  /** Where a manual choice persists; null keeps it for this visit only. */
  readonly storage?: QualityStorage | null;
}

/**
 * The rider's quality choice and the preset it puts in force. A change comes from input (the
 * controls, the Q key), never from the frame callback, and is stored for the next visit.
 */
export class Quality {
  private current: QualityChoice;
  private readonly options: QualityOptions;

  constructor(options: QualityOptions) {
    this.options = options;
    this.current = options.choice;
  }

  get choice(): QualityChoice {
    return this.current;
  }

  /** The preset in force. */
  get preset(): QualityPreset {
    return presetFor(this.current);
  }

  /** Choose, store the choice, and put its preset in force if that changes it. */
  set(choice: QualityChoice): void {
    const before = this.preset;
    this.current = choice;
    storeQuality(this.options.storage ?? null, choice);
    if (this.preset !== before) this.options.apply(this.preset);
  }

  /** Move to the next choice in the cycle ({@link nextQuality}). */
  cycle(): void {
    this.set(nextQuality(this.current));
  }
}
