import { VOLUMES, type Volume } from '../audio/SoundSetting';
import { SPEED_MAX, SPEED_MIN, SPEED_STEP, UI_FIRST_SHOWING_MS, UI_HIDE_DELAY_MS, UI_SAID_MS } from '../config';
import type { Saved } from '../picture';
import { uiCssVariables } from '../palette';
import { QUALITY_CHOICES, type QualityChoice, type QualityPreset } from '../render/quality';
import { TIME_CHOICES, type TimeChoice } from '../render/timeOfDay';
import type { SeasonChoice } from '../sim/season';
import { WEATHER_CHOICES, type WeatherChoice } from '../sim/Weather';

// The on-screen controls: plain DOM and CSS, no framework. Pause / Resume, Speed, Sound, Settings and
// Fullscreen buttons plus the keyboard (Space, Up / Down, M, Q, T, W, F). Settings opens a menu above
// the bar, in sections (Time of day, Weather, Season, Sound, Quality). The controls and the cursor
// show on mouse move, touch or key press and hide after UI_HIDE_DELAY_MS without input, but
// never while the menu is open; the first showing lasts UI_FIRST_SHOWING_MS from the first picture. The UI calls only the small ride and quality APIs below; the
// engine knows nothing about it.

/** The engine API the controls drive. Speeds are in m/s. */
export interface RideControl {
  pause(): void;
  resume(): void;
  setSpeed(mps: number): void;
  readonly paused: boolean;
  readonly targetSpeed: number;
}

/** The quality choice the settings menu sets and Q cycles (render/quality.ts, Quality). */
export interface QualityControl {
  /** The rider's choice: a preset, or `auto`. */
  readonly choice: QualityChoice;
  /** The preset in force. */
  readonly preset: QualityPreset;
  /** Choose, putting its preset in force and keeping the choice for the next visit. */
  set(choice: QualityChoice): void;
  /** Move to the next choice, the same way. */
  cycle(): void;
  /**
   * Call `listener` whenever the choice or the preset in force changes, `auto` moving to
   * another preset included; returns the unsubscribe.
   */
  subscribe?(listener: () => void): () => void;
}

/** The time of day the settings menu sets and T cycles (render/timeOfDay.ts, TimeOfDay). */
export interface TimeControl {
  /** The rider's choice: an hour held, or `auto`, the passing day. */
  readonly choice: TimeChoice;
  /** Choose, putting it in force and keeping it for the next visit. */
  set(choice: TimeChoice): void;
  /** Move to the next choice, the same way. */
  cycle(): void;
}

/** The weather the settings menu sets and W cycles (render/weatherSetting.ts, WeatherSetting). */
export interface WeatherControl {
  /** The rider's choice: a weather held, or `auto`, the line's own. */
  readonly choice: WeatherChoice;
  /** Choose, putting it in force and keeping it for the next visit. */
  set(choice: WeatherChoice): void;
  /** Move to the next choice, the same way. */
  cycle(): void;
}

/** The season the settings menu sets (render/seasonSetting.ts, SeasonSetting). */
export interface SeasonControl {
  readonly choice: SeasonChoice;
  /** What there is to choose from. With one alone there is no choice, and the menu has no section for it. */
  readonly offered: readonly SeasonChoice[];
  /** Choose, putting it in force and keeping it for the next visit. */
  set(choice: SeasonChoice): void;
}

/** The ride's sound, which the sound button and M turn on and off, and its volume (audio/SoundSetting.ts). */
export interface SoundControl {
  /** The sound is on, or on its way. */
  readonly on: boolean;
  readonly volume: Volume;
  /** The rider has turned it on or off before: no word about it at the first showing. */
  readonly chosen?: boolean;
  /** It could not be fetched, and a reload may bring it: said at its button. */
  readonly missing?: boolean;
  /** Turn it on or off, keeping the choice for the next visit. Called within a gesture. */
  toggle(): void;
  /** While it is on, bring back a sound that has fallen silent by itself, in a gesture; false if it hasn't. */
  revive(): boolean;
  /** Choose a volume, keeping it for the next visit. */
  setVolume(volume: Volume): void;
  /** A gesture that was not the sound's own: a sound left on last time may come back with it. */
  wake(): void;
  /** Call `listener` when the sound comes on or goes off, by itself included; returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
}

// ---------------------------------------------------------------------------------------
// Pure logic

export type KeyAction = 'pause' | 'fullscreen' | 'faster' | 'slower' | 'quality' | 'time' | 'weather' | 'sound';

/** The parts of a `KeyboardEvent` the key map reads. */
export interface KeyLike {
  readonly key: string;
  readonly code?: string;
  readonly repeat?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
  readonly isComposing?: boolean;
}

/** The letter keys, by the letter they type and the physical key for non-Latin layouts. */
const LETTER_ACTIONS: readonly (readonly [letter: string, code: string, action: KeyAction])[] = [
  ['f', 'KeyF', 'fullscreen'],
  ['m', 'KeyM', 'sound'],
  ['q', 'KeyQ', 'quality'],
  ['t', 'KeyT', 'time'],
  ['w', 'KeyW', 'weather'],
];

/**
 * The control a key press triggers, or null. Shortcuts with Ctrl, Cmd or Alt are left to the
 * browser (Cmd+F is find), and a held Space, F, M, Q, T or W does not repeat; Up / Down do.
 * On non-Latin layouts the letters are matched by the physical key, except while an IME is composing.
 */
export function keyAction(event: KeyLike): KeyAction | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (event.key === 'ArrowUp') return 'faster';
  if (event.key === 'ArrowDown') return 'slower';
  if (event.repeat) return null;
  if (isSpace(event)) return 'pause';
  for (const [letter, code, action] of LETTER_ACTIONS) {
    if (event.key.toLowerCase() === letter) return action;
    // Only where the layout types a letter of another script there (Cyrillic, kana): on Dvorak
    // the F key types 'u' and the Q key an apostrophe, and on AZERTY the Q key types 'a'.
    if (event.code === code && !event.isComposing && isNonLatinLetter(event.key)) return action;
  }
  return null;
}

function isNonLatinLetter(key: string): boolean {
  return /^\p{L}$/u.test(key) && !/^[a-z]$/i.test(key);
}

function isSpace(event: KeyLike): boolean {
  return event.key === ' ' || event.code === 'Space';
}

export interface SpeedLimits {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

export const SPEED_LIMITS: SpeedLimits = { min: SPEED_MIN, max: SPEED_MAX, step: SPEED_STEP };

/**
 * The target speed one step faster (`direction` 1) or slower (-1), on the grid of whole
 * steps and within the limits. A speed off the grid moves to the next grid point that way.
 */
export function stepSpeed(current: number, direction: 1 | -1, limits: SpeedLimits = SPEED_LIMITS): number {
  const { min, max, step } = limits;
  // Grid index, with a little tolerance so float error never skips or repeats a step.
  const index = current / step;
  const near = Math.round(index);
  const base = Math.abs(index - near) < 1e-6 ? near : direction > 0 ? Math.floor(index) : Math.ceil(index);
  const next = (base + direction) * step;
  return Math.min(max, Math.max(min, next));
}

/** Speed in m/s as the label shows it. */
export function formatSpeed(mps: number): string {
  return `${Math.round(mps * 3.6)} km/h`;
}

export interface IdleTimerOptions {
  /** Hide after this long without activity (ms). */
  readonly delayMs: number;
  /** Called with the new visibility whenever it changes. */
  readonly onChange: (visible: boolean) => void;
  readonly now: () => number;
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
  /** While this returns true the UI stays shown: a hide that falls due waits a full delay more. */
  readonly hold?: () => boolean;
}

/**
 * Show-on-activity, hide-when-idle state machine. Starts visible with the countdown running.
 * Activity only stamps the time (it fires on every mouse move); the single timer checks the
 * stamp when it fires and re-arms for whatever is left.
 */
export class IdleTimer {
  private readonly options: IdleTimerOptions;
  private shown = true;
  private last: number;
  private handle: unknown = null;

  constructor(options: IdleTimerOptions) {
    this.options = options;
    this.last = options.now();
    this.arm(options.delayMs);
  }

  get visible(): boolean {
    return this.shown;
  }

  /** Input happened: show now and restart the countdown. */
  activity(): void {
    this.show(this.options.now());
  }

  /** Show now, and for at least `ms`, whatever the usual delay; input after it counts as ever. */
  stay(ms: number): void {
    this.show(this.options.now() + ms - this.options.delayMs);
  }

  /** Show, with the countdown from `since`, or from later where it runs from later already. */
  private show(since: number): void {
    this.last = Math.max(this.last, since);
    if (!this.shown) {
      this.shown = true;
      this.options.onChange(true);
    }
    if (this.handle === null) this.arm(this.options.delayMs);
  }

  dispose(): void {
    if (this.handle !== null) this.options.clearTimeout(this.handle);
    this.handle = null;
  }

  private arm(ms: number): void {
    this.handle = this.options.setTimeout(this.fire, ms);
  }

  private readonly fire = (): void => {
    this.handle = null;
    const left = this.options.delayMs - (this.options.now() - this.last);
    if (left > 0) {
      this.arm(left);
    } else if (this.options.hold?.()) {
      this.last = this.options.now();
      this.arm(this.options.delayMs);
    } else if (this.shown) {
      this.shown = false;
      this.options.onChange(false);
    }
  };
}

// ---------------------------------------------------------------------------------------
// Fullscreen

export interface FullscreenControl {
  readonly active: boolean;
  /** Enter or leave fullscreen. */
  toggle(): Promise<void>;
}

/** Fullscreen on the whole page, or null where the Fullscreen API is missing or disabled. */
export function fullscreenControl(doc: Document): FullscreenControl | null {
  const root = doc.documentElement as Partial<Pick<HTMLElement, 'requestFullscreen'>>;
  const api = doc as Partial<Pick<Document, 'exitFullscreen' | 'fullscreenEnabled'>>;
  if (typeof root.requestFullscreen !== 'function' || typeof api.exitFullscreen !== 'function') return null;
  if (api.fullscreenEnabled === false) return null;
  return {
    get active() {
      return doc.fullscreenElement != null;
    },
    toggle() {
      return doc.fullscreenElement != null ? doc.exitFullscreen() : doc.documentElement.requestFullscreen();
    },
  };
}

// ---------------------------------------------------------------------------------------
// DOM

const SVG_OPEN = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"';
const STROKE = ' fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';

/** Inline icons, drawn here on a 24-unit grid. */
export const ICONS = {
  pause: `${SVG_OPEN} fill="currentColor"><rect x="6.5" y="5" width="3.6" height="14" rx="1.2"/><rect x="13.9" y="5" width="3.6" height="14" rx="1.2"/></svg>`,
  play: `${SVG_OPEN} fill="currentColor"><path d="M8 5.7v12.6a1.2 1.2 0 0 0 1.8 1l10-6.3a1.2 1.2 0 0 0 0-2L9.8 4.7A1.2 1.2 0 0 0 8 5.7z"/></svg>`,
  enterFullscreen: `${SVG_OPEN}${STROKE}><path d="M4.5 9V5.5a1 1 0 0 1 1-1H9M15 4.5h3.5a1 1 0 0 1 1 1V9M19.5 15v3.5a1 1 0 0 1-1 1H15M9 19.5H5.5a1 1 0 0 1-1-1V15"/></svg>`,
  exitFullscreen: `${SVG_OPEN}${STROKE}><path d="M9 4.5V8a1 1 0 0 1-1 1H4.5M15 4.5V8a1 1 0 0 0 1 1h3.5M19.5 15H16a1 1 0 0 0-1 1v3.5M4.5 15H8a1 1 0 0 1 1 1v3.5"/></svg>`,
  slower: `${SVG_OPEN}${STROKE}><path d="M6.5 12h11"/></svg>`,
  faster: `${SVG_OPEN}${STROKE}><path d="M12 6.5v11M6.5 12h11"/></svg>`,
  soundOn: `${SVG_OPEN}${STROKE}><path d="M4 9.6v4.8h3.2L11.5 18V6L7.2 9.6zM15 9.3a4 4 0 0 1 0 5.4M17.6 6.8a7.6 7.6 0 0 1 0 10.4"/></svg>`,
  soundOff: `${SVG_OPEN}${STROKE}><path d="M4 9.6v4.8h3.2L11.5 18V6L7.2 9.6zM15.4 9.7l4.6 4.6M20 9.7l-4.6 4.6"/></svg>`,
  settings: `${SVG_OPEN}${STROKE}><path d="M18.8 12.8L20.8 14.1L19.7 16.7L17.3 16.2L16.2 17.3L16.7 19.7L14.1 20.8L12.8 18.8L11.2 18.8L9.9 20.8L7.3 19.7L7.8 17.3L6.7 16.2L4.3 16.7L3.2 14.1L5.2 12.8L5.2 11.2L3.2 9.9L4.3 7.3L6.7 7.8L7.8 6.7L7.3 4.3L9.9 3.2L11.2 5.2L12.8 5.2L14.1 3.2L16.7 4.3L16.2 6.7L17.3 7.8L19.7 7.3L20.8 9.9L18.8 11.2z"/><circle cx="12" cy="12" r="2.6"/></svg>`,
} as const;

const QUALITY_NAMES: Readonly<Record<QualityChoice, string>> = {
  auto: 'Auto',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  ultra: 'Ultra',
};

/**
 * A quality option's text in the settings menu: its name, and for `auto` while it is the
 * choice, the preset it is on ("Auto (Medium)").
 */
export function qualityOptionText(option: QualityChoice, choice: QualityChoice, preset: QualityPreset): string {
  return option === 'auto' && choice === 'auto' ? `Auto (${QUALITY_NAMES[preset]})` : QUALITY_NAMES[option];
}

/** What the quality in force reads as, for the settings button's tooltip and screen readers. */
export function qualityStatus(choice: QualityChoice, preset: QualityPreset): string {
  return `Quality: ${qualityOptionText(choice, choice, preset)}`;
}

const TIME_NAMES: Readonly<Record<TimeChoice, string>> = { auto: 'Auto', day: 'Day', golden: 'Evening', dusk: 'Dusk', night: 'Night' };

/** What the time of day reads as, for the settings button's tooltip and screen readers. */
export function timeStatus(choice: TimeChoice): string {
  return `Time: ${TIME_NAMES[choice]}`;
}

const WEATHER_NAMES: Readonly<Record<WeatherChoice, string>> = { auto: 'Auto', clear: 'Clear', rain: 'Rain' };

/** A weather's name: in winter (`snows`) what falls is snow. The choice and the address keep theirs. */
const weatherName = (choice: WeatherChoice, snows: boolean): string => (snows && choice === 'rain' ? 'Snow' : WEATHER_NAMES[choice]);

/** What the weather reads as, for the settings button's tooltip and screen readers. */
export function weatherStatus(choice: WeatherChoice, snows = false): string {
  return `Weather: ${weatherName(choice, snows)}`;
}

const SEASON_NAMES: Readonly<Record<SeasonChoice, string>> = { summer: 'Summer', autumn: 'Autumn', winter: 'Winter', spring: 'Spring', passing: 'Passing' };

/** What the season reads as, for the settings button's tooltip. */
export function seasonStatus(choice: SeasonChoice): string {
  return `Season: ${SEASON_NAMES[choice]}`;
}

/** What the sound reads as, for screen readers when M turns it on or off. */
export function soundStatus(on: boolean): string {
  return `Sound: ${on ? 'on' : 'off'}`;
}

/** The menu's two acts, by what has become of them. */
export const SHARE_TEXT = { idle: 'Copy a link to here', copied: 'Link copied', shown: 'Link in the address bar' } as const;
export const SAVE_TEXT = { idle: 'Save a picture', busy: 'Saving…', saved: 'Picture saved', failed: 'Could not save it' } as const;
/** The words above the sound button: at the first showing, and where a reload may bring the sound. */
export const SOUND_NOTES = { first: 'Turn on sound', missing: 'Reload for sound' } as const;

/** The menu's choices of sound: none, or how loud. */
export type SoundChoice = 'off' | Volume;
const SOUND_CHOICES: readonly SoundChoice[] = ['off', ...VOLUMES];
const SOUND_NAMES: Readonly<Record<SoundChoice, string>> = { off: 'Off', quiet: 'Quiet', medium: 'Medium', full: 'Full' };

/**
 * Where focus moves among a menu's `count` items from item `index` (-1 for none) on a key:
 * Down and Right / Up and Left to the next / previous (wrapping), Home / End to the first / last. Null for
 * any other key. Down does not skip to the row below: a screen reader's user steps by it, and would never hear of the
 * options beside.
 */
export function menuFocusTarget(key: string, index: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowDown':
    case 'ArrowRight':
      return index < 0 ? 0 : (index + 1) % count;
    case 'ArrowUp':
    case 'ArrowLeft':
      return index < 0 ? count - 1 : (index - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/**
 * One section of the settings menu: a heading over radio options in rows, or the menu would be too
 * tall for many a screen, one of them the current.
 */
export interface SettingsSection<T extends string = string> {
  /** Unique within the menu; ids are derived from it. */
  readonly id: string;
  readonly heading: string;
  readonly options: readonly T[];
  /** The option chosen now. */
  current(): T;
  /** An option's text (it may depend on the current choice). */
  text(option: T): string;
  /** Choose an option. */
  select(option: T): void;
  /** How many options lie side by side; a small screen may have fewer. */
  readonly across: 3 | 4;
}

/** The settings menu's quality section, over a quality control. */
export function qualitySection(quality: QualityControl): SettingsSection<QualityChoice> {
  return {
    id: 'quality',
    heading: 'Quality',
    options: QUALITY_CHOICES,
    current: () => quality.choice,
    text: (option) => qualityOptionText(option, quality.choice, quality.preset),
    select: (option) => quality.set(option),
    across: 3,
  };
}

/** The settings menu's time section, over a time control. */
export function timeSection(time: TimeControl): SettingsSection<TimeChoice> {
  return {
    id: 'time',
    heading: 'Time of day',
    options: TIME_CHOICES,
    current: () => time.choice,
    text: (option) => TIME_NAMES[option],
    select: (option) => time.set(option),
    across: 3,
  };
}

/** The settings menu's weather section, over a weather control; `snows` says whether it is winter. */
export function weatherSection(weather: WeatherControl, snows: () => boolean = () => false): SettingsSection<WeatherChoice> {
  return {
    id: 'weather',
    heading: 'Weather',
    options: WEATHER_CHOICES,
    current: () => weather.choice,
    text: (option) => weatherName(option, snows()),
    select: (option) => weather.set(option),
    across: 3,
  };
}

/** The settings menu's season section, over a season control. */
export function seasonSection(season: SeasonControl): SettingsSection<SeasonChoice> {
  return {
    id: 'season',
    heading: 'Season',
    options: season.offered,
    current: () => season.choice,
    text: (option) => SEASON_NAMES[option],
    select: (option) => season.set(option),
    across: 3,
  };
}

/** The settings menu's sound section, over a sound control: off, or on and how loud. */
export function soundSection(sound: SoundControl): SettingsSection<SoundChoice> {
  return {
    id: 'sound',
    heading: 'Sound',
    options: SOUND_CHOICES,
    current: () => (sound.on ? sound.volume : 'off'),
    text: (option) => SOUND_NAMES[option],
    select: (option) => {
      if (option !== 'off') sound.setVolume(option);
      if (sound.on !== (option !== 'off')) sound.toggle();
      else if (sound.on) sound.revive();
    },
    across: 4,
  };
}

/** Class on `<html>` while the UI is hidden: it hides the controls and the cursor. */
export const IDLE_CLASS = 'ws-idle';

// Colours come only from the `--ws-ui-*` custom properties, set from the palette.
export const CONTROLS_CSS = `
#controls {
  position: fixed;
  right: max(16px, env(safe-area-inset-right));
  bottom: max(16px, env(safe-area-inset-bottom));
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 8px;
  font: 500 13px/1 system-ui, -apple-system, "Segoe UI", "Hiragino Sans", Roboto, sans-serif;
  color: var(--ws-ui-ink);
  -webkit-user-select: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  transition: opacity 300ms ease, visibility 0s linear 0s;
}
html.${IDLE_CLASS} #controls {
  opacity: 0;
  visibility: hidden;
  transition: opacity 300ms ease, visibility 0s linear 300ms;
}
html.${IDLE_CLASS}, html.${IDLE_CLASS} * {
  cursor: none;
}
/* The credit of index.html: a quiet line in the corner across from the bar, level with its buttons. */
#credit {
  position: fixed;
  left: max(20px, env(safe-area-inset-left));
  bottom: calc(max(16px, env(safe-area-inset-bottom)) + 12px);
  z-index: 5;
  visibility: visible;
  margin: 0;
  font: 400 12px/16px system-ui, -apple-system, "Segoe UI", "Hiragino Sans", Roboto, sans-serif;
  color: var(--ws-ui-ink);
  text-shadow: 0 0 2px var(--ws-ui-shade), 0 0 4px var(--ws-ui-shade), 0 0 10px var(--ws-ui-shade);
  pointer-events: none;
  transition: opacity 300ms ease, visibility 0s linear 0s;
}
html.${IDLE_CLASS} #credit {
  opacity: 0;
  visibility: hidden;
  transition: opacity 300ms ease, visibility 0s linear 300ms;
}
#credit a {
  color: inherit;
  text-decoration-thickness: 1px;
  text-underline-offset: 3px;
  pointer-events: auto;
}
#credit a:focus-visible {
  outline: 2px solid var(--ws-ui-focus);
  outline-offset: 2px;
}
/* No room beside the bar: under it, as small print. */
@media (max-width: 639px) {
  #credit {
    left: 0;
    right: 0;
    bottom: max(1px, calc(env(safe-area-inset-bottom) - 16px));
    font-size: 10px;
    line-height: 14px;
    text-align: center;
  }
}
.ws-pill {
  display: inline-flex;
  align-items: center;
  height: 40px;
  box-sizing: border-box;
  border: 1px solid var(--ws-ui-edge);
  border-radius: 22px;
  background: var(--ws-ui-surface);
  -webkit-backdrop-filter: blur(10px) saturate(1.2);
  backdrop-filter: blur(10px) saturate(1.2);
}
.ws-button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  box-sizing: border-box;
  margin: 0;
  padding: 0;
  border: 1px solid var(--ws-ui-edge);
  border-radius: 22px;
  background: var(--ws-ui-surface);
  -webkit-backdrop-filter: blur(10px) saturate(1.2);
  backdrop-filter: blur(10px) saturate(1.2);
  color: inherit;
  cursor: pointer;
  transition: background-color 150ms ease;
}
.ws-button:hover {
  background: var(--ws-ui-surface-hover);
}
.ws-button:focus-visible {
  outline: 2px solid var(--ws-ui-focus);
  outline-offset: 2px;
}
/* A speed button at its limit: aria-disabled, not disabled, so it keeps keyboard focus. */
.ws-button[aria-disabled="true"] {
  opacity: 0.4;
  cursor: default;
}
.ws-button[hidden] {
  display: none;
}
.ws-button svg {
  display: block;
  width: 18px;
  height: 18px;
}
.ws-pill .ws-button {
  width: 36px;
  height: 38px;
  border: 0;
  background: transparent;
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}
.ws-pill .ws-button:first-child {
  border-radius: 21px 0 0 21px;
}
.ws-pill .ws-button:last-child {
  border-radius: 0 21px 21px 0;
}
.ws-pill .ws-button:hover {
  background: var(--ws-ui-highlight);
}
.ws-pill .ws-button[aria-disabled="true"]:hover {
  background: transparent;
}
/* The settings menu: a popover above the bar, right-aligned with it, never wider than the screen. */
.ws-menu {
  position: absolute;
  right: 0;
  bottom: calc(100% + 8px);
  display: flex;
  box-sizing: border-box;
  width: 276px;
  max-width: calc(100vw - 32px);
  /* From the bar to a little under the top of what is seen: on a phone 100vh reaches under the browser's own bars. */
  max-height: calc(100vh - 96px);
  max-height: calc(100dvh - 80px - max(16px, env(safe-area-inset-bottom)) - env(safe-area-inset-top));
  border: 1px solid var(--ws-ui-edge);
  border-radius: 16px;
  background: var(--ws-ui-menu-surface);
  -webkit-backdrop-filter: blur(10px) saturate(1.2);
  backdrop-filter: blur(10px) saturate(1.2);
}
.ws-menu[hidden] {
  display: none;
}
/* What scrolls in it, where it is too tall. Phones and macOS show no scrollbar: an edge with more beyond it fades, under
   a small arrow, and what the arrow keys come to stops short of it. */
.ws-menu-list {
  flex: 1;
  box-sizing: border-box;
  min-width: 0;
  padding: 6px;
  border-radius: inherit;
  overflow-y: auto;
  overscroll-behavior: contain;
  scroll-padding: 32px 0;
}
.ws-menu[data-more="below"] .ws-menu-list {
  mask-image: linear-gradient(to top, transparent 8px, currentColor 40px);
}
.ws-menu[data-more="above"] .ws-menu-list {
  mask-image: linear-gradient(to bottom, transparent 8px, currentColor 40px);
}
.ws-menu[data-more="both"] .ws-menu-list {
  mask-image: linear-gradient(to bottom, transparent 8px, currentColor 40px, currentColor calc(100% - 40px), transparent calc(100% - 8px));
}
.ws-menu::before, .ws-menu::after {
  content: none;
  position: absolute;
  z-index: 1;
  left: 50%;
  box-sizing: border-box;
  width: 9px;
  height: 9px;
  border: solid currentColor;
  border-width: 0 2px 2px 0;
  pointer-events: none;
}
.ws-menu::before {
  top: 9px;
  transform: translateX(-50%) rotate(-135deg);
}
.ws-menu::after {
  bottom: 9px;
  transform: translateX(-50%) rotate(45deg);
}
.ws-menu[data-more="above"]::before, .ws-menu[data-more="both"]::before,
.ws-menu[data-more="below"]::after, .ws-menu[data-more="both"]::after {
  content: "";
}
.ws-menu-section + .ws-menu-section, .ws-menu-half + .ws-menu-half, .ws-menu-half + .ws-menu-section {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--ws-ui-edge);
}
.ws-menu-heading {
  padding: 5px 10px 4px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  opacity: 0.7;
}
.ws-menu-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
}
/* Four are too many for even columns: each as wide as its word. */
.ws-menu-row[data-across="4"] {
  grid-template-columns: repeat(4, auto);
}
.ws-menu-row .ws-menu-item {
  gap: 6px;
  padding: 0 4px 0 10px;
}
/* The one with a word after its name, "Auto (Medium)", breaks before it and moves nothing beside it. */
#settings-quality-auto {
  padding-right: 0;
  line-height: 16px;
  white-space: normal;
}
.ws-menu-item {
  appearance: none;
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 40px;
  box-sizing: border-box;
  margin: 0;
  padding: 0 12px 0 10px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 150ms ease;
}
.ws-menu-item:hover {
  background: var(--ws-ui-highlight);
}
.ws-menu-item:focus-visible {
  outline: 2px solid var(--ws-ui-focus);
  outline-offset: -2px;
}
/* A radio mark: a ring, filled for the current option. */
.ws-menu-item::before {
  content: "";
  flex: none;
  width: 8px;
  height: 8px;
  border: 1.5px solid currentColor;
  border-radius: 50%;
  opacity: 0.6;
}
/* Filled by its edge, as forced colours paint over a background. */
.ws-menu-item[aria-checked="true"]::before {
  width: 0;
  height: 0;
  border-width: 5.5px;
  opacity: 1;
}
/* What does something, and is no choice, has no mark. */
.ws-menu-item[role="menuitem"]::before {
  content: none;
}
/* Two of them side by side, as the menu is tall already; a longer answer breaks, and moves neither the other nor the menu's edge. */
.ws-menu-acts {
  display: grid;
  grid-template-columns: 5fr 4fr;
  gap: 5px;
  width: min-content;
  min-width: 100%;
}
.ws-menu-acts .ws-menu-item {
  position: relative;
  padding: 0 4px 0 10px;
  line-height: 16px;
  white-space: normal;
  text-wrap: balance;
}
/* A short line between, or the two would read as one. */
.ws-menu-acts .ws-menu-item + .ws-menu-item::after {
  content: "";
  position: absolute;
  top: 12px;
  bottom: 12px;
  left: -3px;
  border-left: 1px solid var(--ws-ui-edge);
}
/* A word above the sound button, on a menu's more opaque fill so that it reads over any view. */
.ws-spot {
  position: relative;
  display: inline-flex;
}
.ws-spot[hidden], .ws-note[hidden] {
  display: none;
}
.ws-note {
  position: absolute;
  left: 50%;
  bottom: calc(100% + 8px);
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  box-sizing: border-box;
  min-height: 32px;
  margin: 0;
  padding: 0 14px;
  border: 1px solid var(--ws-ui-edge);
  border-radius: 16px;
  background: var(--ws-ui-menu-surface);
  -webkit-backdrop-filter: blur(10px) saturate(1.2);
  backdrop-filter: blur(10px) saturate(1.2);
  color: inherit;
  font: inherit;
  line-height: 30px;
  white-space: nowrap;
  transition: opacity 300ms ease, visibility 0s linear 0s;
}
.ws-spot .ws-note {
  cursor: pointer;
}
/* Its tail, to the button it speaks of: the lower half of a square stood on its corner, on the pill's own edge. */
.ws-spot .ws-note::after {
  content: "";
  position: absolute;
  top: 100%;
  left: 50%;
  box-sizing: border-box;
  width: 10px;
  height: 10px;
  margin: -5px 0 0 -5px;
  border: 1px solid var(--ws-ui-edge);
  border-width: 0 1px 1px 0;
  background: var(--ws-ui-menu-surface);
  clip-path: polygon(100% 0, 100% 100%, 0 100%);
  transform: rotate(45deg);
}
button.ws-note:focus-visible {
  outline: 2px solid var(--ws-ui-focus);
  outline-offset: 2px;
}
.ws-note[data-gone] {
  opacity: 0;
  visibility: hidden;
  /* A second press on its way out is not for the view, nor for the sound. */
  pointer-events: none;
  transition: opacity 300ms ease, visibility 0s linear 300ms;
}
/* What T, W or Q has just chosen: where the menu would say it, over a word about the sound that is there. */
#setting-said {
  left: auto;
  right: 0;
  transform: none;
  pointer-events: none;
}
#setting-said:not([data-gone]) {
  transition: none;
}
#setting-said[data-over] {
  bottom: calc(100% + 48px);
}
.ws-visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.ws-speed-value {
  min-width: 4.6em;
  text-align: center;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
}
/* A finger wants 44 px. */
@media (pointer: coarse) {
  .ws-button {
    width: 44px;
    height: 44px;
  }
  .ws-pill {
    height: 44px;
  }
  .ws-pill .ws-button {
    width: 44px;
    height: 42px;
  }
  .ws-menu-item, .ws-spot .ws-note {
    min-height: 44px;
  }
  #setting-said[data-over] {
    bottom: calc(100% + 60px);
  }
}
/* A phone held sideways, a page at twice its size: the menu lies in two halves, or most of it would be out of sight. */
@media (max-height: 559px) and (min-width: 600px) {
  .ws-menu {
    width: 548px;
  }
  .ws-menu-list {
    display: grid;
    grid-template-columns: 1fr 1fr;
    align-content: start;
  }
  .ws-menu-list > .ws-menu-section {
    grid-column: 1 / -1;
  }
  .ws-menu-half + .ws-menu-half {
    margin: 0 0 0 6px;
    padding: 0 0 0 6px;
    border-top: 0;
    border-left: 1px solid var(--ws-ui-edge);
  }
  /* The season lies under the hour and the weather. */
  .ws-menu-half + .ws-menu-season {
    grid-area: 2 / 1;
    margin: 6px 0 0;
    padding: 6px 0 0;
    border-top: 1px solid var(--ws-ui-edge);
    border-left: 0;
  }
  .ws-menu-season + .ws-menu-half {
    grid-area: 1 / 2 / span 2;
  }
}
/* And where there is room beside them, there: the menu is no higher for it. */
@media (max-height: 559px) and (min-width: 740px) {
  .ws-menu[data-season] {
    width: 720px;
  }
  .ws-menu[data-season] .ws-menu-list {
    grid-template-columns: 1fr 172px 1fr;
  }
  .ws-menu-half + .ws-menu-season {
    grid-area: 1 / 2;
    margin: 0 0 0 6px;
    padding: 0 0 0 6px;
    border-top: 0;
    border-left: 1px solid var(--ws-ui-edge);
  }
  .ws-menu-season .ws-menu-row {
    grid-template-columns: repeat(2, 1fr);
  }
  .ws-menu-season + .ws-menu-half {
    grid-area: 1 / 3;
  }
}
/* Small phones: the whole bar still fits. */
@media (pointer: coarse) and (max-width: 399px) {
  #controls {
    right: max(8px, env(safe-area-inset-right));
    gap: 4px;
  }
}
@media (max-width: 359px) {
  #controls {
    right: 8px;
    gap: 4px;
  }
}
@media (pointer: coarse) and (max-width: 359px) {
  #controls {
    right: 4px;
    gap: 2px;
  }
  .ws-pill .ws-button {
    width: 34px;
  }
}
/* A folded phone's cover, a sliver of a window: the speed stands over its unit, and then every button gives a little. */
@media (max-width: 319px) {
  #controls {
    right: 4px;
    gap: 2px;
  }
  .ws-pill .ws-button {
    width: 30px;
  }
  .ws-speed-value {
    width: 28px;
    min-width: 0;
    font-size: 11px;
    line-height: 13px;
    letter-spacing: 0;
  }
  .ws-menu-row, .ws-menu-row[data-across="4"] {
    grid-template-columns: repeat(2, 1fr);
  }
}
@media (max-width: 279px) {
  #controls {
    right: 2px;
    gap: 1px;
  }
  .ws-button {
    width: 38px;
  }
  .ws-pill .ws-button {
    width: 24px;
  }
}
@media (prefers-reduced-motion: reduce) {
  #controls, html.${IDLE_CLASS} #controls, #credit, html.${IDLE_CLASS} #credit, .ws-button, .ws-menu-item, .ws-note, .ws-note[data-gone] {
    transition: none;
  }
}
`;

export interface ControlsOptions {
  readonly ride: RideControl;
  readonly doc?: Document;
  /** Fullscreen control; detected from `doc` when omitted, null hides the button. */
  readonly fullscreen?: FullscreenControl | null;
  /** Called after the controls pause or resume the ride. */
  readonly onPausedChange?: (paused: boolean) => void;
  /**
   * The quality choice the settings menu sets and Q cycles; null or omitted leaves both out
   * (and the settings button with them, while the menu has no other section).
   */
  readonly quality?: QualityControl | null;
  /** The time of day the menu sets and T cycles; null or omitted leaves both out. */
  readonly time?: TimeControl | null;
  /** The weather the menu sets and W cycles; null or omitted leaves both out. */
  readonly weather?: WeatherControl | null;
  /** The season the menu sets, where more than one is offered; null or omitted leaves it out. */
  readonly season?: SeasonControl | null;
  /** Whether it is winter, when the weather's rain reads as snow. */
  readonly snows?: () => boolean;
  /** The sound the sound button and M turn on and off, and the menu with its volume; null or omitted leaves them out. */
  readonly sound?: SoundControl | null;
  /** Copies a link to the view as it is now, and says whether it is on the clipboard (else it is in the address bar); omitted leaves its item out of the menu. */
  readonly share?: () => Promise<boolean>;
  /** Saves a picture of the view as it is now, and says what became of it; omitted leaves its item out of the menu. */
  readonly save?: () => Promise<Saved>;
  /** The first picture of the ride: the controls stay until it is drawn, and for a while from then on. Omitted, it is there. */
  readonly firstPicture?: Promise<void>;
  /** Reloads the page for a sound that could not be fetched; the browser's own reload where omitted. */
  readonly reload?: () => void;
  readonly hideDelayMs?: number;
}

export interface Controls {
  readonly element: HTMLElement;
  /** The controls (and the cursor) are shown. */
  readonly visible: boolean;
  togglePause(): void;
  toggleFullscreen(): void;
  changeSpeed(direction: 1 | -1): void;
  /** Move to the next quality choice (a no-op without a quality control). */
  cycleQuality(): void;
  /** Move to the next time of day (a no-op without a time control). */
  cycleTime(): void;
  /** Move to the next weather (a no-op without a weather control). */
  cycleWeather(): void;
  /** Turn the sound on or off (a no-op without a sound control). */
  toggleSound(): void;
  /** The settings menu is open. */
  readonly settingsOpen: boolean;
  /** Open the settings menu, focusing its current option; or close it (focus back on the button). */
  toggleSettings(): void;
  dispose(): void;
}

function button(doc: Document, className: string, id: string): HTMLButtonElement {
  const el = doc.createElement('button');
  el.type = 'button';
  el.className = className;
  el.id = id;
  return el;
}

function setLabel(el: HTMLElement, label: string, shortcut: string): void {
  el.setAttribute('aria-label', label);
  el.title = `${label} (${shortcut})`;
}

/** Builds the controls into `doc.body` and wires the keyboard and the auto-hide. */
export function installControls(options: ControlsOptions): Controls {
  const doc = options.doc ?? document;
  const win = doc.defaultView ?? window;
  const ride = options.ride;
  const reload = options.reload ?? (() => win.location.reload());
  const fullscreen = options.fullscreen === undefined ? fullscreenControl(doc) : options.fullscreen;
  const root = doc.documentElement;

  for (const [name, value] of Object.entries(uiCssVariables())) root.style.setProperty(name, value);
  const style = doc.createElement('style');
  style.id = 'ws-controls-style';
  style.textContent = CONTROLS_CSS;
  doc.head.appendChild(style);

  const bar = doc.createElement('div');
  bar.id = 'controls';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Ride controls');

  const pauseButton = button(doc, 'ws-button', 'pause-button');

  const speed = doc.createElement('div');
  speed.className = 'ws-pill';
  speed.setAttribute('role', 'group');
  speed.setAttribute('aria-label', 'Speed');
  const slower = button(doc, 'ws-button', 'slower-button');
  slower.innerHTML = ICONS.slower;
  setLabel(slower, 'Slower', 'Down');
  const speedValue = doc.createElement('span');
  speedValue.className = 'ws-speed-value';
  speedValue.id = 'speed-value';
  speedValue.setAttribute('aria-live', 'polite');
  const faster = button(doc, 'ws-button', 'faster-button');
  faster.innerHTML = ICONS.faster;
  setLabel(faster, 'Faster', 'Up');
  speed.append(slower, speedValue, faster);

  const quality = options.quality ?? null;
  const time = options.time ?? null;
  const weather = options.weather ?? null;
  const season = options.season && options.season.offered.length > 1 ? options.season : null;
  const snows = options.snows ?? (() => false);
  const sound = options.sound ?? null;
  /** The sound was turned on once more after it could not be fetched. */
  let pressedAgain = false;
  const sections: SettingsSection[] = [];
  // What a rider comes for first: the hour, the weather and the season. The quality, which Auto sees to, last.
  if (time) sections.push(timeSection(time) as SettingsSection);
  if (weather) sections.push(weatherSection(weather, snows) as SettingsSection);
  if (season) sections.push(seasonSection(season) as SettingsSection);
  if (sound) sections.push(soundSection(sound) as SettingsSection);
  if (quality) sections.push(qualitySection(quality) as SettingsSection);
  const soundButton = button(doc, 'ws-button', 'sound-button');
  setLabel(soundButton, 'Sound', 'M');
  // Above it, a word that there is sound, for a rider who has never chosen, while the controls show for the
  // first time, which a press turns on as the button does; and the way to a sound that can't be fetched any more.
  // To screen readers the first would be the button said twice, and the status says the second.
  const soundSpot = doc.createElement('div');
  soundSpot.className = 'ws-spot';
  soundSpot.hidden = sound === null;
  const firstNote = doc.createElement('span');
  firstNote.className = 'ws-note';
  firstNote.id = 'sound-note';
  firstNote.textContent = SOUND_NOTES.first;
  firstNote.setAttribute('aria-hidden', 'true');
  firstNote.hidden = sound?.chosen !== false;
  const reloadNote = button(doc, 'ws-note', 'sound-reload');
  reloadNote.textContent = SOUND_NOTES.missing;
  soundSpot.append(soundButton, firstNote, reloadNote);
  const settingsButton = button(doc, 'ws-button', 'settings-button');
  settingsButton.innerHTML = ICONS.settings;
  settingsButton.hidden = sections.length === 0 && !options.share && !options.save;
  settingsButton.setAttribute('aria-haspopup', 'menu');
  settingsButton.setAttribute('aria-expanded', 'false');
  settingsButton.setAttribute('aria-controls', 'settings-menu');

  // The menu: one group of radio items per section, built once; render() marks the current. Its frame stands while it scrolls.
  const frame = doc.createElement('div');
  frame.className = 'ws-menu';
  frame.hidden = true;
  const menu = doc.createElement('div');
  menu.id = 'settings-menu';
  menu.className = 'ws-menu-list';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Settings');
  frame.append(menu);
  // What the ride looks like, and the rest: one under the other, or on a low screen side by side, the season between.
  frame.toggleAttribute('data-season', season !== null);
  const halves = ['', ' ws-menu-season', ''].map((name) => {
    const half = doc.createElement('div');
    half.className = `ws-menu-half${name}`;
    half.setAttribute('role', 'none');
    return half;
  });
  const items: { section: SettingsSection; option: string; el: HTMLButtonElement }[] = [];
  for (const section of sections) {
    const group = doc.createElement('div');
    group.className = 'ws-menu-section';
    group.setAttribute('role', 'group');
    const heading = doc.createElement('div');
    heading.className = 'ws-menu-heading';
    heading.id = `settings-${section.id}-heading`;
    heading.textContent = section.heading;
    group.setAttribute('aria-labelledby', heading.id);
    const list = doc.createElement('div');
    list.className = 'ws-menu-row';
    list.dataset.across = String(section.across);
    list.setAttribute('role', 'none');
    group.append(heading, list);
    for (const option of section.options) {
      const el = doc.createElement('button');
      el.type = 'button';
      el.className = 'ws-menu-item';
      el.id = `settings-${section.id}-${option}`;
      el.setAttribute('role', 'menuitemradio');
      el.tabIndex = -1;
      items.push({ section, option, el });
      list.append(el);
    }
    halves[section.id === 'time' || section.id === 'weather' ? 0 : section.id === 'season' ? 1 : 2]?.append(group);
  }
  menu.append(...halves.filter((half) => half.childElementCount > 0));

  // Below them, the way to this very view, and a picture of it: acts, not choices.
  const shareItem = button(doc, 'ws-menu-item', 'settings-share');
  shareItem.setAttribute('role', 'menuitem');
  shareItem.tabIndex = -1;
  shareItem.textContent = SHARE_TEXT.idle;
  const saveItem = button(doc, 'ws-menu-item', 'settings-save');
  saveItem.setAttribute('role', 'menuitem');
  saveItem.tabIndex = -1;
  const acts = [...(options.share ? [shareItem] : []), ...(options.save ? [saveItem] : [])];
  if (acts.length > 0) {
    const group = doc.createElement('div');
    group.className = 'ws-menu-section';
    group.setAttribute('role', 'none');
    const row = doc.createElement('div');
    row.className = 'ws-menu-acts';
    row.setAttribute('role', 'none');
    row.append(...acts);
    group.append(row);
    menu.append(group);
  }

  // M, Q, T and W change a setting without the menu: say so to screen readers, and what Q, T or W has chosen to the eye,
  // which may see no other sign of it: by day, T to Day changes nothing.
  const status = doc.createElement('span');
  status.className = 'ws-visually-hidden';
  status.id = 'settings-status';
  status.setAttribute('aria-live', 'polite');
  const said = doc.createElement('span');
  said.className = 'ws-note';
  said.id = 'setting-said';
  said.setAttribute('aria-hidden', 'true');
  said.dataset.gone = '';

  const fullscreenButton = button(doc, 'ws-button', 'fullscreen-button');
  fullscreenButton.hidden = fullscreen === null;

  bar.append(pauseButton, speed, soundSpot, settingsButton, fullscreenButton, said, frame, status);
  // The hidden bar is out of reach of assistive technology too. This stands in for it there, and leads into it:
  // it has no size to be tapped by chance, and Tab, which shows the bar itself, passes it by.
  const showButton = button(doc, 'ws-visually-hidden', 'show-controls');
  showButton.textContent = 'Show the ride controls';
  showButton.tabIndex = -1;
  showButton.hidden = true;
  doc.body.append(bar, showButton);
  // index.html's credit follows the bar, so that Tab comes to the ride's own controls first.
  const credit = doc.getElementById('credit');
  const creditLinks = [...(credit?.querySelectorAll('a') ?? [])];
  if (credit) bar.after(credit);

  const render = (): void => {
    const paused = ride.paused;
    pauseButton.innerHTML = paused ? ICONS.play : ICONS.pause;
    setLabel(pauseButton, paused ? 'Resume' : 'Pause', 'Space');
    const active = fullscreen?.active ?? false;
    fullscreenButton.innerHTML = active ? ICONS.exitFullscreen : ICONS.enterFullscreen;
    setLabel(fullscreenButton, active ? 'Exit fullscreen' : 'Fullscreen', 'F');
    const sounding = sound?.on ?? false;
    soundButton.innerHTML = sounding ? ICONS.soundOn : ICONS.soundOff;
    soundButton.setAttribute('aria-pressed', String(sounding));
    reloadNote.hidden = !sound?.missing;
    settingsButton.setAttribute('aria-label', 'Settings');
    settingsButton.title = [
      'Settings',
      ...(quality ? [`${qualityStatus(quality.choice, quality.preset)} (Q)`] : []),
      ...(time ? [`${timeStatus(time.choice)} (T)`] : []),
      ...(weather ? [`${weatherStatus(weather.choice, snows())} (W)`] : []),
      ...(season ? [seasonStatus(season.choice)] : []),
    ].join(' · ');
    for (const { section, option, el } of items) {
      el.textContent = section.text(option);
      el.setAttribute('aria-checked', String(section.current() === option));
    }
    const target = ride.targetSpeed;
    speedValue.textContent = formatSpeed(target);
    // aria-disabled, not disabled: a disabled button drops its focus, which would also let the
    // bar hide under a keyboard user. A press at the limit does nothing (stepSpeed clamps).
    slower.setAttribute('aria-disabled', String(target <= SPEED_LIMITS.min + 1e-9));
    faster.setAttribute('aria-disabled', String(target >= SPEED_LIMITS.max - 1e-9));
  };

  // The controls stay up while a mouse rests on them or a keyboard user has focus in them
  // (hiding would drop that focus). Keyboard navigation is tracked here, not read from
  // :focus-visible, which Chrome turns on for a clicked button as soon as any key is pressed:
  // Tab starts it and a pointer press ends it, so a button reached by Tab holds the bar
  // (shortcuts included) and a clicked one never does.
  let hovered = false;
  let keyboardNavigation = false;
  let menuOpen = false;
  let awaitingPicture = options.firstPicture !== undefined;
  // The touch that brought the controls back: its click is not for the button that came up under it.
  let revealing = false;
  const keyboardFocusInUi = (): boolean => {
    const active = doc.activeElement;
    return keyboardNavigation && active !== null && (bar.contains(active) || (credit?.contains(active) ?? false));
  };

  const idle = new IdleTimer({
    delayMs: options.hideDelayMs ?? UI_HIDE_DELAY_MS,
    onChange: (visible) => {
      root.classList.toggle(IDLE_CLASS, !visible);
      showButton.hidden = visible;
      if (!visible) endFirstShowing();
    },
    now: () => win.performance.now(),
    setTimeout: (callback, ms) => win.setTimeout(callback, ms),
    clearTimeout: (handle) => win.clearTimeout(handle as number),
    // An open settings menu holds the bar too; once it closes the countdown runs again.
    hold: () => awaitingPicture || hovered || keyboardFocusInUi() || menuOpen,
  });
  const endFirstShowing = (): void => {
    firstNote.dataset.gone = '';
  };
  void options.firstPicture?.then(() => {
    awaitingPicture = false;
    idle.stay(UI_FIRST_SHOWING_MS);
    // The word goes then, though a mouse keeps the bar.
    win.setTimeout(endFirstShowing, UI_FIRST_SHOWING_MS);
  });

  const menuItems = [...items.map((item) => item.el), ...acts];
  /** Mark which of the menu's edges has more beyond it. */
  const markMore = (): void => {
    if (!menuOpen) return;
    const above = menu.scrollTop > 1;
    const below = menu.scrollHeight - menu.clientHeight - menu.scrollTop > 1;
    if (above || below) frame.dataset.more = above && below ? 'both' : above ? 'above' : 'below';
    else delete frame.dataset.more;
  };
  let saidTimer = 0;
  const sayNothing = (): void => {
    said.dataset.gone = '';
  };
  /** Say a setting just chosen by its key; the open menu shows it itself. */
  const say = (words: string): void => {
    status.textContent = words;
    if (menuOpen) return;
    said.textContent = words;
    delete said.dataset.gone;
    said.toggleAttribute('data-over', !reloadNote.hidden || !(firstNote.hidden || 'gone' in firstNote.dataset));
    win.clearTimeout(saidTimer);
    saidTimer = win.setTimeout(sayNothing, UI_SAID_MS);
  };
  /** A picture is on its way to the rider. */
  let saving = false;
  const openSettings = (): void => {
    menuOpen = true;
    frame.hidden = false;
    shareItem.textContent = SHARE_TEXT.idle;
    saveItem.textContent = saving ? SAVE_TEXT.busy : SAVE_TEXT.idle;
    endFirstShowing();
    sayNothing();
    settingsButton.setAttribute('aria-expanded', 'true');
    render();
    const checked = menuItems.find((el) => el.getAttribute('aria-checked') === 'true') ?? menuItems[0];
    checked?.focus();
    markMore();
  };
  const closeSettings = (returnFocus: boolean): void => {
    if (!menuOpen) return;
    menuOpen = false;
    frame.hidden = true;
    settingsButton.setAttribute('aria-expanded', 'false');
    if (returnFocus) settingsButton.focus();
    if (idle.visible) idle.activity();
  };

  /**
   * Keys while the settings menu is open, wherever focus is (a click on its heading, or a
   * browser that does not focus a clicked button, leaves it outside the options): Esc closes
   * it (focus back on its button); the arrows, Home and End move between its options (into
   * them from outside); Space picks the focused option and is swallowed otherwise, so it never
   * pauses under the menu (Enter picks by the button's own click, once however long it is held);
   * Tab closes it and moves on from its button. True when the key was the menu's.
   */
  const menuKey = (event: KeyboardEvent): boolean => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSettings(true);
      return true;
    }
    const index = menuItems.indexOf(doc.activeElement as HTMLButtonElement);
    // With Alt or Cmd, Left is the browser's own way back a page.
    const target = event.ctrlKey || event.metaKey || event.altKey ? null : menuFocusTarget(event.key, index, menuItems.length);
    if (target !== null) {
      event.preventDefault();
      menuItems[target]?.focus();
      return true;
    }
    if (event.key === 'Tab') {
      closeSettings(true);
      return true;
    }
    if (isSpace(event)) {
      // The bar's key-up handler stops Space's own click, so press the option here.
      event.preventDefault();
      if (index >= 0 && !event.repeat) menuItems[index]?.click();
      return true;
    }
    if (event.key !== 'Enter') return false;
    // Held, it would click again and again: a picture each time.
    if (event.repeat) event.preventDefault();
    return true;
  };

  const controls: Controls = {
    element: bar,
    get visible() {
      return idle.visible;
    },
    togglePause() {
      if (ride.paused) ride.resume();
      else ride.pause();
      render();
      options.onPausedChange?.(ride.paused);
    },
    toggleFullscreen() {
      if (!fullscreen) return;
      fullscreen.toggle().catch((error: unknown) => console.warn('Fullscreen change failed:', error));
    },
    changeSpeed(direction) {
      ride.setSpeed(stepSpeed(ride.targetSpeed, direction));
      render();
    },
    cycleQuality() {
      if (!quality) return;
      quality.cycle();
      render();
      say(qualityStatus(quality.choice, quality.preset));
    },
    cycleTime() {
      if (!time) return;
      time.cycle();
      render();
      say(timeStatus(time.choice));
    },
    cycleWeather() {
      if (!weather) return;
      weather.cycle();
      render();
      say(weatherStatus(weather.choice, snows()));
    },
    toggleSound() {
      if (!sound) return;
      pressedAgain = sound.missing === true;
      // Silent though it says on, it is the sound that is asked for.
      if (!sound.revive()) sound.toggle();
      endFirstShowing();
      render();
      status.textContent = soundStatus(sound.on);
    },
    get settingsOpen() {
      return menuOpen;
    },
    toggleSettings() {
      if (menuOpen) closeSettings(true);
      else openSettings();
    },
    dispose() {
      idle.dispose();
      win.clearTimeout(saidTimer);
      win.removeEventListener('keydown', onKeyDown);
      win.removeEventListener('keyup', onKeyUp);
      win.removeEventListener('pointermove', onActivity);
      win.removeEventListener('pointerdown', onPointerDown);
      win.removeEventListener('pointerup', onPointerUp);
      win.removeEventListener('click', onClick, true);
      win.removeEventListener('resize', markMore);
      doc.removeEventListener('fullscreenchange', render);
      credit?.removeEventListener('focusout', onFocusOut);
      for (const link of creditLinks) {
        link.removeEventListener('pointerenter', onPointerEnter);
        link.removeEventListener('pointerleave', onPointerLeave);
      }
      unsubscribeQuality?.();
      unsubscribeSound?.();
      root.classList.remove(IDLE_CLASS);
      bar.remove();
      showButton.remove();
      style.remove();
    },
  };

  const onActivity = (): void => idle.activity();
  const onPointerDown = (event: PointerEvent): void => {
    keyboardNavigation = false;
    // A touch on hidden controls only shows them (PLAN §7). A mouse has shown them by moving there.
    revealing = event.pointerType === 'touch' && !idle.visible;
    idle.activity();
    // A press outside the menu (and its button, which toggles it) closes it.
    const target = event.target as Node | null;
    if (menuOpen && !(target && (frame.contains(target) || settingsButton.contains(target)))) closeSettings(false);
  };

  // The click that ends that touch lands on whatever has come up under the finger. One made by a key or by
  // assistive technology (`detail` 0) is aimed.
  const onClick = (event: MouseEvent): void => {
    if (!revealing || event.detail === 0) return;
    revealing = false;
    event.stopPropagation();
    event.preventDefault();
  };

  // The rider's first gesture brings back a sound left on last time; one on the sound's own button, or the words
  // over it, is theirs, which would otherwise turn it off again at once.
  const onPointerUp = (event: PointerEvent): void => {
    if (!soundSpot.contains(event.target as Node | null)) sound?.wake();
  };

  // Touch has no hover, so only a mouse or pen resting on the bar holds it.
  const onPointerEnter = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch') hovered = true;
  };
  // Leaving or blurring the bar restarts the countdown, but only while it is shown: hiding
  // drops focus from it, and that must not bring it straight back.
  const onPointerLeave = (): void => {
    hovered = false;
    if (idle.visible) idle.activity();
  };
  const onFocusOut = (): void => {
    if (idle.visible) idle.activity();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Tab') keyboardNavigation = true;
    idle.activity();
    if (menuOpen && menuKey(event)) return;
    const action = keyAction(event);
    // Not on Enter, which may be about to press the sound button.
    if (action !== null && action !== 'sound') sound?.wake();
    if (action === null) {
      // A held Space would otherwise press a focused button.
      if (event.repeat && isSpace(event)) event.preventDefault();
      return;
    }
    // Space and the arrows must not also press a focused button or scroll.
    event.preventDefault();
    if (action === 'pause') controls.togglePause();
    else if (action === 'fullscreen') controls.toggleFullscreen();
    else if (action === 'quality') controls.cycleQuality();
    else if (action === 'time') controls.cycleTime();
    else if (action === 'weather') controls.cycleWeather();
    else if (action === 'sound') controls.toggleSound();
    else controls.changeSpeed(action === 'faster' ? 1 : -1);
  };

  const reloadIfThere = async (): Promise<void> => {
    const there = await win.fetch(win.location.href, { method: 'HEAD', cache: 'no-store' }).then(({ ok }) => ok, () => false);
    if (there) reload();
  };
  // A focused button is pressed by Space on key up; the key down already toggled the pause.
  const onKeyUp = (event: KeyboardEvent): void => {
    if (isSpace(event) && !(event.ctrlKey || event.metaKey || event.altKey)) event.preventDefault();
  };

  pauseButton.addEventListener('click', () => controls.togglePause());
  fullscreenButton.addEventListener('click', () => controls.toggleFullscreen());
  soundButton.addEventListener('click', () => controls.toggleSound());
  firstNote.addEventListener('click', () => controls.toggleSound());
  settingsButton.addEventListener('click', () => controls.toggleSettings());
  reloadNote.addEventListener('click', reload);
  showButton.addEventListener('click', () => {
    // As by Tab: the bar stays while focus is in it.
    keyboardNavigation = true;
    idle.activity();
    pauseButton.focus();
  });
  // A press on the menu's heading or padding keeps focus where it is (on an option), instead of
  // dropping it to the page. Cancelling mousedown is what stops the focus change: a cancelled
  // pointerdown does not in Chrome, and touch fires mousedown too.
  frame.addEventListener('mousedown', (event) => {
    if (!(event.target instanceof Element && event.target.closest('.ws-menu-item'))) event.preventDefault();
  });
  menu.addEventListener('scroll', markMore, { passive: true });
  for (const { section, option, el } of items) {
    el.addEventListener('click', () => {
      section.select(option);
      render();
    });
  }
  shareItem.addEventListener('click', () => {
    void options.share?.().then((copied) => {
      shareItem.textContent = copied ? SHARE_TEXT.copied : SHARE_TEXT.shown;
      status.textContent = shareItem.textContent;
    });
  });
  saveItem.addEventListener('click', () => {
    if (saving || !options.save) return;
    saving = true;
    saveItem.textContent = SAVE_TEXT.busy;
    // Else a second picture's answer, the same as the first's, would not be read out.
    status.textContent = '';
    void options.save().catch((): Saved => 'failed').then((saved) => {
      saving = false;
      saveItem.textContent = SAVE_TEXT[saved === 'left' ? 'idle' : saved];
      if (saved !== 'left') status.textContent = saveItem.textContent;
    });
  });
  slower.addEventListener('click', () => controls.changeSpeed(-1));
  faster.addEventListener('click', () => controls.changeSpeed(1));
  win.addEventListener('keydown', onKeyDown);
  win.addEventListener('keyup', onKeyUp);
  win.addEventListener('pointermove', onActivity, { passive: true });
  win.addEventListener('pointerdown', onPointerDown, { passive: true });
  win.addEventListener('pointerup', onPointerUp, { passive: true });
  win.addEventListener('click', onClick, true);
  win.addEventListener('resize', markMore);
  bar.addEventListener('pointerenter', onPointerEnter);
  bar.addEventListener('pointerleave', onPointerLeave);
  bar.addEventListener('focusout', onFocusOut);
  credit?.addEventListener('focusout', onFocusOut);
  // The line lets the pointer through but for its links.
  for (const link of creditLinks) {
    link.addEventListener('pointerenter', onPointerEnter);
    link.addEventListener('pointerleave', onPointerLeave);
  }
  doc.addEventListener('fullscreenchange', render);
  // Auto moves the preset on its own: the menu ("Auto (Low)") and the tooltip follow it.
  const unsubscribeQuality = quality?.subscribe?.(render);
  // The sound may come back with a gesture of another control's, or turn out not to be there.
  const unsubscribeSound = sound?.subscribe(() => {
    render();
    if (!sound.missing) return;
    // Pressed again under those words, and missing still: it does as they say, if there is a page to be had.
    if (pressedAgain) void reloadIfThere();
    pressedAgain = false;
    status.textContent = SOUND_NOTES.missing;
    idle.stay(UI_FIRST_SHOWING_MS);
  });

  render();
  return controls;
}
