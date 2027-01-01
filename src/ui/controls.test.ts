import { describe, expect, it } from 'vitest';
import type { QualityChoice } from '../render/quality';
import { CRUISE_SPEED, REDUCED_MOTION_SPEED, SPEED_MAX, SPEED_MIN, SPEED_STEP } from '../config';
import { UI_COLORS, uiCssVariables } from '../palette';
import {
  CONTROLS_CSS,
  IdleTimer,
  fullscreenControl,
  formatSpeed,
  keyAction,
  menuFocusTarget,
  qualityOptionText,
  qualitySection,
  qualityStatus,
  seasonSection,
  seasonStatus,
  stepSpeed,
  type IdleTimerOptions,
  timeSection,
  timeStatus,
  soundStatus,
  soundSection,
  weatherSection,
  weatherStatus,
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
    expect(keyAction({ key: 'b' })).toBeNull();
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

  it('maps T, either case, and not when held or a new tab is asked for', () => {
    expect(keyAction({ key: 't', code: 'KeyT' })).toBe('time');
    expect(keyAction({ key: 'T', code: 'KeyT' })).toBe('time');
    expect(keyAction({ key: 'е', code: 'KeyT' })).toBe('time');
    expect(keyAction({ key: 't', code: 'KeyT', repeat: true })).toBeNull();
    expect(keyAction({ key: 't', code: 'KeyT', metaKey: true })).toBeNull();
  });

  it('maps W, either case, and not when held or a tab is being closed', () => {
    expect(keyAction({ key: 'w', code: 'KeyW' })).toBe('weather');
    expect(keyAction({ key: 'W', code: 'KeyW' })).toBe('weather');
    expect(keyAction({ key: 'ц', code: 'KeyW' })).toBe('weather');
    // AZERTY types a Z there, which is nobody's.
    expect(keyAction({ key: 'z', code: 'KeyW' })).toBeNull();
    expect(keyAction({ key: 'w', code: 'KeyW', repeat: true })).toBeNull();
    expect(keyAction({ key: 'w', code: 'KeyW', ctrlKey: true })).toBeNull();
  });

  it('maps M, either case, and not when held or a window is being minimised', () => {
    expect(keyAction({ key: 'm', code: 'KeyM' })).toBe('sound');
    expect(keyAction({ key: 'M', code: 'KeyM' })).toBe('sound');
    expect(keyAction({ key: 'ь', code: 'KeyM' })).toBe('sound');
    expect(keyAction({ key: 'm', code: 'KeyM', repeat: true })).toBeNull();
    expect(keyAction({ key: 'm', code: 'KeyM', metaKey: true })).toBeNull();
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

describe('the settings menu', () => {
  it('names the quality options, showing the preset Auto is on while it is the choice', () => {
    expect(qualityOptionText('auto', 'auto', 'medium')).toBe('Auto (Medium)');
    expect(qualityOptionText('auto', 'high', 'high')).toBe('Auto');
    expect(qualityOptionText('medium', 'auto', 'medium')).toBe('Medium');
    expect(qualityOptionText('ultra', 'ultra', 'ultra')).toBe('Ultra');
    expect(qualityStatus('auto', 'medium')).toBe('Quality: Auto (Medium)');
    expect(qualityStatus('low', 'low')).toBe('Quality: Low');
  });

  it('builds the time section over the time control, and says the time in force', () => {
    const calls: string[] = [];
    const section = timeSection({ choice: 'golden', set: (next) => calls.push(next), cycle: () => {} });
    expect([section.id, section.heading, section.current()]).toEqual(['time', 'Time of day', 'golden']);
    expect(section.options.map((o) => [o, section.text(o)])).toEqual([
      ['auto', 'Auto'],
      ['day', 'Day'],
      ['golden', 'Evening'],
      ['dusk', 'Dusk'],
      ['night', 'Night'],
    ]);
    section.select('day');
    expect(calls).toEqual(['day']);
    expect(timeStatus('golden')).toBe('Time: Evening');
  });

  it('builds the weather section over the weather control, in one row, and says the weather chosen', () => {
    const calls: string[] = [];
    const section = weatherSection({ choice: 'rain', set: (next) => calls.push(next), cycle: () => {} });
    expect([section.id, section.heading, section.current(), section.across]).toEqual(['weather', 'Weather', 'rain', 3]);
    expect(section.options.map((o) => [o, section.text(o)])).toEqual([
      ['auto', 'Auto'],
      ['clear', 'Clear'],
      ['rain', 'Rain'],
    ]);
    section.select('clear');
    expect(calls).toEqual(['clear']);
    expect(weatherStatus('auto')).toBe('Weather: Auto');
  });

  it('calls the rain snow in winter, and the choice by its own name still (#364)', () => {
    let winter = false;
    const section = weatherSection({ choice: 'rain', set: () => {}, cycle: () => {} }, () => winter);
    const texts = () => section.options.map((o) => section.text(o));
    expect([texts(), section.options, weatherStatus('rain', winter)]).toEqual([['Auto', 'Clear', 'Rain'], ['auto', 'clear', 'rain'], 'Weather: Rain']);
    winter = true;
    expect([texts(), section.options, weatherStatus('rain', winter), weatherStatus('clear', winter)]).toEqual([['Auto', 'Clear', 'Snow'], ['auto', 'clear', 'rain'], 'Weather: Snow', 'Weather: Clear']);
  });

  it('builds the season section over the season control, of what is offered alone (#364)', () => {
    const calls: string[] = [];
    const section = seasonSection({ choice: 'autumn', offered: ['summer', 'autumn'], set: (next) => calls.push(next) });
    expect([section.id, section.heading, section.current(), section.across]).toEqual(['season', 'Season', 'autumn', 3]);
    expect(section.options.map((o) => [o, section.text(o)])).toEqual([['summer', 'Summer'], ['autumn', 'Autumn']]);
    section.select('summer');
    expect(calls).toEqual(['summer']);
    expect([seasonStatus('spring'), seasonStatus('passing')]).toEqual(['Season: Spring', 'Season: Passing']);
  });

  it('builds the sound section over the sound control, off and the volumes in one row, and says whether the sound is on', () => {
    const calls: string[] = [];
    let on = false;
    const nothing = (): void => {};
    const section = soundSection({
      get on() {
        return on;
      },
      volume: 'medium',
      toggle: () => {
        on = !on;
        calls.push(on ? 'on' : 'off');
      },
      wake: nothing,
      revive: () => calls.push('revived') > 0,
      subscribe: () => nothing,
      setVolume: (next) => calls.push(next),
    });
    expect([section.id, section.heading, section.current(), section.across]).toEqual(['sound', 'Sound', 'off', 4]);
    expect(section.across).toBe(section.options.length);
    expect(section.options.map((o) => section.text(o))).toEqual(['Off', 'Quiet', 'Medium', 'Full']);
    section.select('off');
    expect(calls).toEqual([]);
    section.select('full');
    section.select('quiet');
    expect(section.current()).toBe('medium');
    section.select('off');
    expect(calls).toEqual(['full', 'on', 'quiet', 'revived', 'off']);
    expect([soundStatus(true), soundStatus(false)]).toEqual(['Sound: on', 'Sound: off']);
  });

  it('builds the quality section over the quality control', () => {
    const calls: string[] = [];
    let choice: QualityChoice = 'auto';
    const section = qualitySection({
      get choice() {
        return choice;
      },
      get preset() {
        return choice === 'auto' ? 'medium' : choice;
      },
      set: (next) => {
        calls.push(next);
        choice = next;
      },
      cycle: () => calls.push('cycle'),
    });
    expect([section.id, section.heading]).toEqual(['quality', 'Quality']);
    expect(section.options).toEqual(['auto', 'low', 'medium', 'high', 'ultra']);
    expect(section.options.map((o) => section.text(o))).toEqual(['Auto (Medium)', 'Low', 'Medium', 'High', 'Ultra']);
    expect(section.current()).toBe('auto');
    section.select('high');
    expect(calls).toEqual(['high']);
    expect(section.current()).toBe('high');
    expect(section.text('auto')).toBe('Auto');
  });

  it('moves focus with the arrows (wrapping), Home and End, and ignores other keys', () => {
    expect(menuFocusTarget('ArrowDown', 0, 5)).toBe(1);
    expect(menuFocusTarget('ArrowDown', 4, 5)).toBe(0);
    expect(menuFocusTarget('ArrowUp', 0, 5)).toBe(4);
    expect(menuFocusTarget('ArrowUp', 3, 5)).toBe(2);
    expect(menuFocusTarget('ArrowDown', -1, 5)).toBe(0);
    expect(menuFocusTarget('ArrowUp', -1, 5)).toBe(4);
    // The options stand in rows: beside each other as under each other, and on from a row's end.
    for (const index of [-1, 0, 2, 4]) {
      expect(menuFocusTarget('ArrowRight', index, 5)).toBe(menuFocusTarget('ArrowDown', index, 5));
      expect(menuFocusTarget('ArrowLeft', index, 5)).toBe(menuFocusTarget('ArrowUp', index, 5));
    }
    expect(menuFocusTarget('Home', 3, 5)).toBe(0);
    expect(menuFocusTarget('End', 1, 5)).toBe(4);
    expect(menuFocusTarget('Enter', 1, 5)).toBeNull();
    expect(menuFocusTarget('q', 1, 5)).toBeNull();
    expect(menuFocusTarget('ArrowDown', 0, 0)).toBeNull();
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

  it('stays for a longer first showing, which input does not cut short', () => {
    const t = fakeTimers();
    const idle = new IdleTimer(t);
    t.advance(1000);
    idle.stay(6000);
    t.advance(100);
    idle.activity();
    t.advance(5899);
    expect(idle.visible).toBe(true);
    t.advance(1);
    expect(idle.visible).toBe(false);
    // Input late in it counts as ever.
    idle.stay(6000);
    expect(idle.visible).toBe(true);
    t.advance(5000);
    idle.activity();
    t.advance(2499);
    expect(idle.visible).toBe(true);
    t.advance(1);
    expect(idle.visible).toBe(false);
    expect(t.changes).toEqual([false, true, false]);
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

  it('backs the settings menu with its own surface, its text readable (4.5:1) even over a white view', () => {
    expect(CONTROLS_CSS).toMatch(/\.ws-menu \{[^}]*background: var\(--ws-ui-menu-surface\);/);
    const channels = (color: number) => [(color >> 16) & 255, (color >> 8) & 255, color & 255];
    const luminance = (rgb: number[]) => {
      const [r = 0, g = 0, b = 0] = rgb.map((c) => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const a = UI_COLORS.menuSurfaceOpacity;
    const over = (view: number) => channels(UI_COLORS.surface).map((c, i) => a * c + (1 - a) * (channels(view)[i] ?? 0));
    const ink = luminance(channels(UI_COLORS.ink));
    for (const view of [0xffffff, 0xfff4e4]) {
      expect((ink + 0.05) / (luminance(over(view)) + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('measures the menu by what is seen of the page, and by 100vh only where the browser can’t', () => {
    expect(CONTROLS_CSS).toMatch(/\.ws-menu \{[^}]*max-height: calc\(100vh[^;]*;\s*max-height: calc\(100dvh/);
  });

  it('keeps clear of a notch and gives a finger 44 px', () => {
    expect(CONTROLS_CSS).toMatch(/#controls \{[^}]*right: max\(16px, env\(safe-area-inset-right\)\);\s*bottom: max\(16px, env\(safe-area-inset-bottom\)\);/);
    expect(CONTROLS_CSS).toMatch(/@media \(pointer: coarse\) \{\s*\.ws-button \{\s*width: 44px;\s*height: 44px;/);
  });

  it('marks a choice by an edge, which forced colours keep, and not by a fill, which they paint over', () => {
    const checked = /\.ws-menu-item\[aria-checked="true"\]::before \{([^}]*)\}/.exec(CONTROLS_CSS)?.[1];
    expect(checked).toContain('border-width');
    expect(checked).not.toContain('background');
  });

  it('hides the cursor with the controls', () => {
    expect(CONTROLS_CSS).toMatch(/html\.ws-idle \*\s*\{\s*cursor: none;/);
  });
});
