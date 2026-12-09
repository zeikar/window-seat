import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, REDUCED_MOTION_SPEED, SPEED_MAX, SPEED_MIN, SPEED_STEP } from '../config';
import { uiCssVariables } from '../palette';
import {
  CONTROLS_CSS,
  IdleTimer,
  fullscreenControl,
  formatSpeed,
  keyAction,
  qualityLabel,
  qualityText,
  stepSpeed,
  type IdleTimerOptions,
} from './controls';

describe('keyAction', () => {
  it('maps Space, F and the arrows', () => {
    expect(keyAction({ key: ' ', code: 'Space' })).toBe('pause');
    expect(keyAction({ key: 'Spacebar', code: 'Space' })).toBe('pause');
    expect(keyAction({ key: 'f', code: 'KeyF' })).toBe('fullscreen');
    expect(keyAction({ key: 'F', code: 'KeyF' })).toBe('fullscreen');
    expect(keyAction({ key: 'ArrowUp' })).toBe('faster');
    expect(keyAction({ key: 'ArrowDown' })).toBe('slower');
  });

  it('matches F by the physical key on other layouts, but not while an IME composes', () => {
    // Russian layout: the F key types 'а'; Japanese kana input types 'は'.
    expect(keyAction({ key: 'а', code: 'KeyF' })).toBe('fullscreen');
    expect(keyAction({ key: 'は', code: 'KeyF' })).toBe('fullscreen');
    expect(keyAction({ key: 'Process', code: 'KeyF', isComposing: true })).toBeNull();
    expect(keyAction({ key: 'а', code: 'KeyF', ctrlKey: true })).toBeNull();
    expect(keyAction({ key: 'а', code: 'KeyF', repeat: true })).toBeNull();
    // Dvorak: the key at F's place types 'u', and its 'f' sits at KeyY.
    expect(keyAction({ key: 'u', code: 'KeyF' })).toBeNull();
    expect(keyAction({ key: 'U', code: 'KeyF' })).toBeNull();
    expect(keyAction({ key: 'f', code: 'KeyY' })).toBe('fullscreen');
  });

  it('ignores other keys, browser shortcuts and held Space / F', () => {
    expect(keyAction({ key: 'a' })).toBeNull();
    expect(keyAction({ key: 't' })).toBeNull();
    expect(keyAction({ key: 'Enter' })).toBeNull();
    expect(keyAction({ key: 'f', metaKey: true })).toBeNull();
    expect(keyAction({ key: 'f', ctrlKey: true })).toBeNull();
    expect(keyAction({ key: 'ArrowUp', altKey: true })).toBeNull();
    expect(keyAction({ key: ' ', repeat: true })).toBeNull();
    expect(keyAction({ key: 'f', repeat: true })).toBeNull();
    // Holding an arrow keeps stepping.
    expect(keyAction({ key: 'ArrowUp', repeat: true })).toBe('faster');
  });
});

describe('keyAction: Q for quality', () => {
  it('maps Q, either case, and not when held', () => {
    expect(keyAction({ key: 'q', code: 'KeyQ' })).toBe('quality');
    expect(keyAction({ key: 'Q', code: 'KeyQ' })).toBe('quality');
    expect(keyAction({ key: 'q', code: 'KeyQ', repeat: true })).toBeNull();
  });

  it('leaves browser shortcuts alone (Cmd+Q quits)', () => {
    expect(keyAction({ key: 'q', metaKey: true })).toBeNull();
    expect(keyAction({ key: 'q', ctrlKey: true })).toBeNull();
    expect(keyAction({ key: 'q', altKey: true })).toBeNull();
  });

  it('matches Q by the physical key only where the layout types a letter of another script', () => {
    // Russian: the Q key types 'й'; Japanese kana input types 'た'.
    expect(keyAction({ key: 'й', code: 'KeyQ' })).toBe('quality');
    expect(keyAction({ key: 'た', code: 'KeyQ' })).toBe('quality');
    expect(keyAction({ key: 'Process', code: 'KeyQ', isComposing: true })).toBeNull();
    // AZERTY: the Q key types 'a', and 'q' sits at KeyA. Dvorak: the Q key types an apostrophe.
    expect(keyAction({ key: 'a', code: 'KeyQ' })).toBeNull();
    expect(keyAction({ key: 'q', code: 'KeyA' })).toBe('quality');
    expect(keyAction({ key: "'", code: 'KeyQ' })).toBeNull();
  });
});

describe('the quality button', () => {
  it('shows the choice, and labels auto with the preset it is on', () => {
    expect(qualityText('auto')).toBe('Auto');
    expect(qualityText('medium')).toBe('Medium');
    expect(qualityLabel('auto', 'medium')).toBe('Quality: Auto (Medium)');
    expect(qualityLabel('ultra', 'ultra')).toBe('Quality: Ultra');
    expect(qualityLabel('low', 'low')).toBe('Quality: Low');
  });
});

describe('stepSpeed', () => {
  it('moves one step on the grid', () => {
    expect(stepSpeed(CRUISE_SPEED, 1)).toBeCloseTo(CRUISE_SPEED + SPEED_STEP, 9);
    expect(stepSpeed(CRUISE_SPEED, -1)).toBeCloseTo(CRUISE_SPEED - SPEED_STEP, 9);
    expect(formatSpeed(stepSpeed(CRUISE_SPEED, 1))).toBe('70 km/h');
    expect(formatSpeed(stepSpeed(REDUCED_MOTION_SPEED, 1))).toBe('40 km/h');
  });

  it('never leaves the limits, and stepping back from a limit works', () => {
    let v = CRUISE_SPEED;
    for (let i = 0; i < 50; i++) v = stepSpeed(v, 1);
    expect(v).toBe(SPEED_MAX);
    expect(stepSpeed(v, -1)).toBeCloseTo(SPEED_MAX - SPEED_STEP, 9);
    for (let i = 0; i < 50; i++) v = stepSpeed(v, -1);
    expect(v).toBe(SPEED_MIN);
    expect(stepSpeed(v, 1)).toBeCloseTo(SPEED_MIN + SPEED_STEP, 9);
  });

  it('walks the whole range in whole steps without drift', () => {
    const seen: string[] = [];
    let v = SPEED_MIN;
    for (let i = 0; i < 20 && v < SPEED_MAX; i++) {
      seen.push(formatSpeed(v));
      v = stepSpeed(v, 1);
    }
    seen.push(formatSpeed(v));
    expect(seen).toEqual(['20 km/h', '30 km/h', '40 km/h', '50 km/h', '60 km/h', '70 km/h', '80 km/h', '90 km/h', '100 km/h']);
  });

  it('moves an off-grid speed to the next grid point that way', () => {
    const limits = { min: 0, max: 100, step: 10 };
    expect(stepSpeed(43, 1, limits)).toBe(50);
    expect(stepSpeed(43, -1, limits)).toBe(40);
    expect(stepSpeed(40, -1, limits)).toBe(30);
    expect(stepSpeed(-5, 1, limits)).toBe(0);
    expect(stepSpeed(250, -1, limits)).toBe(100);
  });
});

/** Fake time and one-shot timers, advanced by hand. */
function fakeTimers(): IdleTimerOptions & { advance(ms: number): void; changes: boolean[]; pending(): number } {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const changes: boolean[] = [];
  return {
    delayMs: 2500,
    changes,
    onChange: (visible) => changes.push(visible),
    now: () => now,
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (id) => timers.delete(id as number),
    pending: () => timers.size,
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = end;
    },
  };
}

describe('IdleTimer', () => {
  it('starts visible and hides after the delay without input', () => {
    const t = fakeTimers();
    const idle = new IdleTimer(t);
    expect(idle.visible).toBe(true);
    t.advance(2499);
    expect(idle.visible).toBe(true);
    t.advance(1);
    expect(idle.visible).toBe(false);
    expect(t.changes).toEqual([false]);
    expect(t.pending()).toBe(0);
  });

  it('shows on activity and restarts the countdown from the last input', () => {
    const t = fakeTimers();
    const idle = new IdleTimer(t);
    t.advance(2000);
    idle.activity();
    t.advance(2000);
    expect(idle.visible).toBe(true);
    t.advance(499);
    expect(idle.visible).toBe(true);
    t.advance(1);
    expect(idle.visible).toBe(false);
    idle.activity();
    expect(idle.visible).toBe(true);
    t.advance(2500);
    expect(idle.visible).toBe(false);
    expect(t.changes).toEqual([false, true, false]);
  });

  it('keeps one timer however often input arrives', () => {
    const t = fakeTimers();
    const idle = new IdleTimer(t);
    for (let i = 0; i < 100; i++) {
      t.advance(16);
      idle.activity();
      expect(t.pending()).toBe(1);
    }
    expect(idle.visible).toBe(true);
    expect(t.changes).toEqual([]);
  });

  it('stays shown while held, and hides a full delay after the hold ends', () => {
    const t = fakeTimers();
    let held = true;
    const idle = new IdleTimer({ ...t, hold: () => held });
    t.advance(10_000);
    expect(idle.visible).toBe(true);
    expect(t.pending()).toBe(1);
    held = false;
    idle.activity();
    t.advance(2499);
    expect(idle.visible).toBe(true);
    t.advance(1);
    expect(idle.visible).toBe(false);
    expect(t.changes).toEqual([false]);
  });

  it('stops on dispose', () => {
    const t = fakeTimers();
    const idle = new IdleTimer(t);
    idle.dispose();
    t.advance(10_000);
    expect(idle.visible).toBe(true);
    expect(t.changes).toEqual([]);
  });
});

describe('fullscreenControl', () => {
  const fakeDoc = (api: Record<string, unknown>, root: Record<string, unknown>): Document =>
    ({ documentElement: root, fullscreenElement: null, ...api }) as unknown as Document;

  it('is null where the Fullscreen API is missing or disabled', () => {
    const request = async () => {};
    expect(fullscreenControl(fakeDoc({}, {}))).toBeNull();
    expect(fullscreenControl(fakeDoc({ exitFullscreen: request }, {}))).toBeNull();
    expect(fullscreenControl(fakeDoc({}, { requestFullscreen: request }))).toBeNull();
    expect(
      fullscreenControl(fakeDoc({ exitFullscreen: request, fullscreenEnabled: false }, { requestFullscreen: request })),
    ).toBeNull();
  });

  it('requests fullscreen when not in it, and exits when in it', async () => {
    const calls: string[] = [];
    const root = {
      requestFullscreen: async () => {
        calls.push('request');
        doc.fullscreenElement = root;
      },
    };
    const doc = {
      documentElement: root,
      fullscreenEnabled: true,
      fullscreenElement: null as unknown,
      exitFullscreen: async () => {
        calls.push('exit');
        doc.fullscreenElement = null;
      },
    };
    const control = fullscreenControl(doc as unknown as Document);
    expect(control?.active).toBe(false);
    await control?.toggle();
    expect(control?.active).toBe(true);
    await control?.toggle();
    expect(control?.active).toBe(false);
    expect(calls).toEqual(['request', 'exit']);
  });
});

describe('controls stylesheet', () => {
  it('dims a speed button at its limit by aria-disabled, never :disabled (which drops focus)', () => {
    expect(CONTROLS_CSS).toContain('.ws-button[aria-disabled="true"]');
    expect(CONTROLS_CSS).not.toContain(':disabled');
  });

  it('uses only the UI colour variables the palette defines', () => {
    const defined = Object.keys(uiCssVariables());
    const used = [...CONTROLS_CSS.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(0);
    for (const name of used) expect(defined, name).toContain(name);
    for (const value of Object.values(uiCssVariables())) expect(value).toMatch(/^rgb\(\d+ \d+ \d+( \/ [\d.]+)?\)$/);
  });

  it('hides the cursor with the controls', () => {
    expect(CONTROLS_CSS).toMatch(/html\.ws-idle \*\s*\{\s*cursor: none;/);
  });
});
