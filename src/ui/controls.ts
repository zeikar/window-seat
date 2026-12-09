import { SPEED_MAX, SPEED_MIN, SPEED_STEP, UI_HIDE_DELAY_MS } from '../config';
import { uiCssVariables } from '../palette';
import type { QualityChoice, QualityPreset } from '../render/quality';

// The on-screen controls: plain DOM and CSS, no framework. Pause / Resume, Speed, Quality and
// Fullscreen buttons plus the keyboard (Space, Up / Down, Q, F). The controls and the cursor
// show on mouse move, touch or key press and hide after UI_HIDE_DELAY_MS without input. The UI
// calls only the small ride and quality APIs below; the engine knows nothing about it.

/** The engine API the controls drive. Speeds are in m/s. */
export interface RideControl {
  pause(): void;
  resume(): void;
  setSpeed(mps: number): void;
  readonly paused: boolean;
  readonly targetSpeed: number;
}

/** The quality choice the controls cycle (render/quality.ts, Quality). */
export interface QualityControl {
  /** The rider's choice: a preset, or `auto`. */
  readonly choice: QualityChoice;
  /** The preset in force. */
  readonly preset: QualityPreset;
  /** Move to the next choice, putting its preset in force. */
  cycle(): void;
}

// ---------------------------------------------------------------------------------------
// Pure logic

export type KeyAction = 'pause' | 'fullscreen' | 'faster' | 'slower' | 'quality';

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
  ['q', 'KeyQ', 'quality'],
];

/**
 * The control a key press triggers, or null. Shortcuts with Ctrl, Cmd or Alt are left to the
 * browser (Cmd+F is find), and a held Space, F or Q does not repeat; Up / Down do. On
 * non-Latin layouts F and Q are matched by the physical key, except while an IME is composing.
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
    this.last = this.options.now();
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
} as const;

const QUALITY_NAMES: Readonly<Record<QualityChoice, string>> = {
  auto: 'Auto',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  ultra: 'Ultra',
};

/** The quality button's text: the choice's name. */
export function qualityText(choice: QualityChoice): string {
  return QUALITY_NAMES[choice];
}

/** The quality button's label: the choice, and for `auto` the preset it is on. */
export function qualityLabel(choice: QualityChoice, preset: QualityPreset): string {
  return choice === 'auto' ? `Quality: Auto (${QUALITY_NAMES[preset]})` : `Quality: ${QUALITY_NAMES[choice]}`;
}

/** Class on `<html>` while the UI is hidden: it hides the controls and the cursor. */
export const IDLE_CLASS = 'ws-idle';

// Colours come only from the `--ws-ui-*` custom properties, set from the palette.
export const CONTROLS_CSS = `
#controls {
  position: fixed;
  right: 16px;
  bottom: 16px;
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
.ws-pill {
  display: inline-flex;
  align-items: center;
  height: 40px;
  box-sizing: border-box;
  border: 1px solid var(--ws-ui-edge);
  border-radius: 20px;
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
  border-radius: 20px;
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
  border-radius: 19px 0 0 19px;
}
.ws-pill .ws-button:last-child {
  border-radius: 0 19px 19px 0;
}
.ws-pill .ws-button:hover {
  background: var(--ws-ui-highlight);
}
.ws-pill .ws-button[aria-disabled="true"]:hover {
  background: transparent;
}
/* The quality button: a text pill, wide enough for its longest name so the bar holds still. */
.ws-button.ws-quality {
  width: auto;
  min-width: 6.2em;
  padding: 0 12px;
  font: inherit;
  letter-spacing: 0.02em;
}
.ws-speed-value {
  min-width: 4.6em;
  text-align: center;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
}
@media (prefers-reduced-motion: reduce) {
  #controls, html.${IDLE_CLASS} #controls, .ws-button {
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
  /** The quality choice the quality button and Q cycle; null or omitted hides the button. */
  readonly quality?: QualityControl | null;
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
  const qualityButton = button(doc, 'ws-button ws-quality', 'quality-button');
  qualityButton.hidden = quality === null;

  const fullscreenButton = button(doc, 'ws-button', 'fullscreen-button');
  fullscreenButton.hidden = fullscreen === null;

  bar.append(pauseButton, speed, qualityButton, fullscreenButton);
  doc.body.appendChild(bar);

  const render = (): void => {
    const paused = ride.paused;
    pauseButton.innerHTML = paused ? ICONS.play : ICONS.pause;
    setLabel(pauseButton, paused ? 'Resume' : 'Pause', 'Space');
    const active = fullscreen?.active ?? false;
    fullscreenButton.innerHTML = active ? ICONS.exitFullscreen : ICONS.enterFullscreen;
    setLabel(fullscreenButton, active ? 'Exit fullscreen' : 'Fullscreen', 'F');
    if (quality) {
      qualityButton.textContent = qualityText(quality.choice);
      setLabel(qualityButton, qualityLabel(quality.choice, quality.preset), 'Q');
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
  const keyboardFocusInBar = (): boolean => {
    const active = doc.activeElement;
    return keyboardNavigation && active !== null && bar.contains(active);
  };

  const idle = new IdleTimer({
    delayMs: options.hideDelayMs ?? UI_HIDE_DELAY_MS,
    onChange: (visible) => root.classList.toggle(IDLE_CLASS, !visible),
    now: () => win.performance.now(),
    setTimeout: (callback, ms) => win.setTimeout(callback, ms),
    clearTimeout: (handle) => win.clearTimeout(handle as number),
    hold: () => hovered || keyboardFocusInBar(),
  });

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
    },
    dispose() {
      idle.dispose();
      win.removeEventListener('keydown', onKeyDown);
      win.removeEventListener('keyup', onKeyUp);
      win.removeEventListener('pointermove', onActivity);
      win.removeEventListener('pointerdown', onPointerDown);
      doc.removeEventListener('fullscreenchange', render);
      root.classList.remove(IDLE_CLASS);
      bar.remove();
      style.remove();
    },
  };

  const onActivity = (): void => idle.activity();
  const onPointerDown = (): void => {
    keyboardNavigation = false;
    idle.activity();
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
    const action = keyAction(event);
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
    else controls.changeSpeed(action === 'faster' ? 1 : -1);
  };

  // A focused button is pressed by Space on key up; the key down already toggled the pause.
  const onKeyUp = (event: KeyboardEvent): void => {
    if (isSpace(event) && !(event.ctrlKey || event.metaKey || event.altKey)) event.preventDefault();
  };

  pauseButton.addEventListener('click', () => controls.togglePause());
  fullscreenButton.addEventListener('click', () => controls.toggleFullscreen());
  qualityButton.addEventListener('click', () => controls.cycleQuality());
  slower.addEventListener('click', () => controls.changeSpeed(-1));
  faster.addEventListener('click', () => controls.changeSpeed(1));
  win.addEventListener('keydown', onKeyDown);
  win.addEventListener('keyup', onKeyUp);
  win.addEventListener('pointermove', onActivity, { passive: true });
  win.addEventListener('pointerdown', onPointerDown, { passive: true });
  bar.addEventListener('pointerenter', onPointerEnter);
  bar.addEventListener('pointerleave', onPointerLeave);
  bar.addEventListener('focusout', onFocusOut);
  doc.addEventListener('fullscreenchange', render);

  render();
  return controls;
}
