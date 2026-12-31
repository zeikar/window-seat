import { describe, expect, it } from 'vitest';
import { DPR_CAP, QUALITY_AUTO_RECORD_MAX_AGE_MS, QUALITY_AUTO_STORAGE_KEY, QUALITY_PRESETS, QUALITY_STORAGE_KEY } from '../config';
import type { FrameSampleSource, FrameTimeSink } from './gpuTimer';
import {
  AUTO_PRESET,
  PRESETS,
  QUALITY_CHOICES,
  QUALITY_PRESET_NAMES,
  Quality,
  defaultQuality,
  nextQuality,
  pageStorage,
  presetFor,
  qualityParam,
  clearAutoRecord,
  readAutoRecord,
  readStoredQuality,
  resolveQuality,
  startPreset,
  storeAutoRecord,
  storeQuality,
  type QualityPreset,
  type QualityStorage,
} from './quality';

function memoryStorage(initial: Record<string, string> = {}): QualityStorage & { items: Record<string, string> } {
  const items = { ...initial };
  return {
    items,
    getItem: (key) => items[key] ?? null,
    setItem: (key, value) => {
      items[key] = value;
    },
    removeItem: (key) => {
      delete items[key];
    },
  };
}

const failingStorage: QualityStorage = {
  getItem: () => {
    throw new Error('SecurityError');
  },
  setItem: () => {
    throw new Error('QuotaExceededError');
  },
  removeItem: () => {
    throw new Error('SecurityError');
  },
};

/** A day, in ms. */
const DAY = 24 * 60 * 60 * 1000;

describe('the preset table', () => {
  it('has the four presets, lowest first, and nothing else', () => {
    expect(Object.keys(QUALITY_PRESETS)).toEqual([...QUALITY_PRESET_NAMES]);
    expect(QUALITY_CHOICES).toEqual(['auto', 'low', 'medium', 'high', 'ultra']);
  });

  it('follows PLAN §6: Low draws direct, Medium and up through the HDR target, each at its render scale', () => {
    const row = (pick: (name: QualityPreset) => unknown) => QUALITY_PRESET_NAMES.map(pick);
    expect(row((n) => PRESETS[n].renderPath)).toEqual(['direct', 'hdr', 'hdr', 'hdr']);
    expect(row((n) => PRESETS[n].dprCap)).toEqual([1, 1.25, 1.5, 2]);
    expect(row((n) => PRESETS[n].msaaSamples)).toEqual([4, 2, 4, 4]);
    expect(row((n) => PRESETS[n].shadows.cascades)).toEqual([0, 1, 2, 2]);
    expect(row((n) => PRESETS[n].pmremSize)).toEqual([0, 64, 128, 256]);
    expect(row((n) => PRESETS[n].envSpecular)).toEqual([false, true, true, true]);
    expect(row((n) => PRESETS[n].normalMaps)).toEqual([false, true, true, true]);
    expect(row((n) => PRESETS[n].gtao.resolution)).toEqual([0, 0.5, 0.5, 0.5]);
    expect(row((n) => PRESETS[n].gtao.directions)).toEqual([0, 8, 12, 16]);
    expect(row((n) => PRESETS[n].bloom.levels)).toEqual([0, 4, 5, 6]);
    expect(row((n) => PRESETS[n].shafts)).toEqual([
      { resolution: 0, taps: 0 },
      { resolution: 0, taps: 0 },
      { resolution: 0.25, taps: 32 },
      { resolution: 0.25, taps: 48 },
    ]);
    expect(row((n) => PRESETS[n].water.reflection)).toEqual([0, 0.25, 0.5, 0.5]);
    expect(row((n) => PRESETS[n].grass.rangeM)).toEqual([0, 50, 100, 150]);
  });

  it('scales up preset by preset and never past the global pixel ratio cap', () => {
    for (let i = 1; i < QUALITY_PRESET_NAMES.length; i++) {
      const lower = PRESETS[QUALITY_PRESET_NAMES[i - 1] as QualityPreset];
      const higher = PRESETS[QUALITY_PRESET_NAMES[i] as QualityPreset];
      expect(higher.dprCap).toBeGreaterThan(lower.dprCap);
      expect(higher.shadows.cascades).toBeGreaterThanOrEqual(lower.shadows.cascades);
      expect(higher.pmremSize).toBeGreaterThan(lower.pmremSize);
      expect(higher.gtao.directions).toBeGreaterThanOrEqual(lower.gtao.directions);
      expect(higher.bloom.levels).toBeGreaterThanOrEqual(lower.bloom.levels);
      expect(higher.shafts.resolution).toBeGreaterThanOrEqual(lower.shafts.resolution);
      expect(higher.shafts.taps).toBeGreaterThanOrEqual(lower.shafts.taps);
    }
    for (const name of QUALITY_PRESET_NAMES) expect(PRESETS[name].dprCap).toBeLessThanOrEqual(DPR_CAP);
  });
});

describe('choosing the preset', () => {
  it("starts auto on its record's preset for 7 days, else Medium", () => {
    expect(AUTO_PRESET).toBe('medium');
    expect(presetFor('auto')).toBe('medium');
    expect(presetFor('auto', 'low')).toBe('low');
    for (const name of QUALITY_PRESET_NAMES) expect(presetFor(name, 'low')).toBe(name);
    expect(QUALITY_AUTO_RECORD_MAX_AGE_MS).toBe(7 * DAY);
    const now = 100 * DAY;
    const storage = memoryStorage();
    expect(startPreset('auto', storage, now)).toBe('medium');
    const record = { preset: 'low', ceiling: 'medium', ceilingAt: now - 2 * DAY, at: now - DAY } as const;
    storeAutoRecord(storage, record);
    expect(JSON.parse(storage.items[QUALITY_AUTO_STORAGE_KEY] ?? '')).toEqual(record);
    expect(readAutoRecord(storage, now)).toEqual(record);
    expect(startPreset('auto', storage, now)).toBe('low');
    // A preset choice is itself, whatever auto's record says.
    expect(startPreset('high', storage, now)).toBe('high');
    // Its ceiling older than 7 days: dropped, the rest kept. Older than 7 days: ignored.
    expect(readAutoRecord(storage, now + 5 * DAY)).toEqual(record);
    expect(readAutoRecord(storage, now + 6 * DAY)).toEqual({ preset: 'low', ceiling: null, ceilingAt: null, at: now - DAY });
    expect(startPreset('auto', storage, now + 6 * DAY)).toBe('low');
    expect(startPreset('auto', storage, now + 7 * DAY)).toBe('medium');
    clearAutoRecord(storage);
    expect(storage.items).toEqual({});
    expect(() => clearAutoRecord(failingStorage)).not.toThrow();
    expect(() => storeAutoRecord(failingStorage, { preset: 'low', ceiling: null, ceilingAt: null, at: now })).not.toThrow();
    expect(readAutoRecord(failingStorage, now)).toBeNull();
    expect(startPreset('auto', null, now)).toBe('medium');
  });

  it("never reads a record of the rule that went by the GPU timer alone (#317)", () => {
    const now = 100 * DAY;
    const old = JSON.stringify({ preset: 'low', ceiling: 'medium', ceilingAt: now - DAY, at: now - DAY });
    const storage = memoryStorage({ 'window-seat.quality.auto': old });
    expect(readAutoRecord(storage, now)).toBeNull();
    expect(startPreset('auto', storage, now)).toBe('medium');
    const quality = new Quality({ choice: 'auto', storage, apply: () => undefined, now: () => now });
    expect(quality.auto).toMatchObject({ preset: 'medium', ceiling: null });
  });

  it("treats an old or invalid record as none", () => {
    const now = 100 * DAY;
    const read = (value: string) => readAutoRecord(memoryStorage({ [QUALITY_AUTO_STORAGE_KEY]: value }), now);
    // What an earlier build kept: the bare preset.
    expect(read('low')).toBeNull();
    expect(read('"low"')).toBeNull();
    expect(read('null')).toBeNull();
    expect(read('{')).toBeNull();
    expect(read(JSON.stringify({ preset: 'extreme', ceiling: null, ceilingAt: null, at: now }))).toBeNull();
    expect(read(JSON.stringify({ preset: 'low', ceiling: 'auto', ceilingAt: now, at: now }))).toBeNull();
    expect(read(JSON.stringify({ preset: 'low', ceilingAt: null, at: now }))).toBeNull();
    expect(read(JSON.stringify({ preset: 'low', ceiling: null, ceilingAt: null, at: 'yesterday' }))).toBeNull();
    // A ceiling without its date, or a date without a ceiling (the format before ceilings had one).
    expect(read(JSON.stringify({ preset: 'low', ceiling: 'medium', at: now }))).toBeNull();
    expect(read(JSON.stringify({ preset: 'low', ceiling: 'medium', ceilingAt: 'yesterday', at: now }))).toBeNull();
    expect(read(JSON.stringify({ preset: 'low', ceiling: null, ceilingAt: now, at: now }))).toBeNull();
    expect(read(JSON.stringify({ preset: 'low', ceiling: null, at: now }))).toBeNull();
    // Dated in the future (the clock went back), a ceiling dated after its record, or a
    // ceiling not above the preset.
    expect(read(JSON.stringify({ preset: 'low', ceiling: null, ceilingAt: null, at: now + DAY }))).toBeNull();
    expect(read(JSON.stringify({ preset: 'low', ceiling: 'medium', ceilingAt: now, at: now - DAY }))).toBeNull();
    expect(read(JSON.stringify({ preset: 'high', ceiling: 'medium', ceilingAt: now, at: now }))).toBeNull();
    expect(read(JSON.stringify({ preset: 'high', ceiling: 'high', ceilingAt: now, at: now }))).toBeNull();
    expect(read(JSON.stringify({ preset: 'high', ceiling: null, ceilingAt: null, at: now }))).toEqual({ preset: 'high', ceiling: null, ceilingAt: null, at: now });
  });

  it('reads every ?quality= value, and falls back to auto for an unknown one', () => {
    for (const choice of QUALITY_CHOICES) expect(qualityParam(`?seed=7&quality=${choice}`)).toBe(choice);
    expect(qualityParam('?quality=HIGH')).toBe('high');
    expect(qualityParam('?quality=extreme')).toBe('auto');
    expect(qualityParam('?quality=')).toBe('auto');
    expect(qualityParam('?seed=7')).toBeNull();
    expect(qualityParam('')).toBeNull();
  });

  it('takes the URL first, then the stored choice, then the build default: low in e2e, else auto', () => {
    expect(defaultQuality('e2e')).toBe('low');
    expect(defaultQuality('production')).toBe('auto');
    expect(defaultQuality('development')).toBe('auto');
    expect(resolveQuality('?quality=ultra', 'high', 'low')).toBe('ultra');
    expect(resolveQuality('?quality=nope', 'high', 'low')).toBe('auto');
    expect(resolveQuality('?seed=7', 'high', 'low')).toBe('high');
    expect(resolveQuality('?seed=7', null, 'low')).toBe('low');
    expect(resolveQuality('', null, 'auto')).toBe('auto');
  });

  it('cycles auto, low, medium, high, ultra and back to auto', () => {
    const seen = ['auto'];
    let choice = nextQuality('auto');
    while (choice !== 'auto') {
      seen.push(choice);
      choice = nextQuality(choice);
    }
    expect(seen).toEqual([...QUALITY_CHOICES]);
  });
});

describe('the stored choice', () => {
  it('reads back what was stored, and ignores anything that is not a choice', () => {
    const storage = memoryStorage();
    expect(readStoredQuality(storage)).toBeNull();
    storeQuality(storage, 'high');
    expect(storage.items[QUALITY_STORAGE_KEY]).toBe('high');
    expect(readStoredQuality(storage)).toBe('high');
    expect(readStoredQuality(memoryStorage({ [QUALITY_STORAGE_KEY]: 'extreme' }))).toBeNull();
    expect(readStoredQuality(null)).toBeNull();
  });

  it('survives storage that is missing, blocked or full', () => {
    expect(readStoredQuality(failingStorage)).toBeNull();
    expect(() => storeQuality(failingStorage, 'low')).not.toThrow();
    expect(() => storeQuality(null, 'low')).not.toThrow();
    const blocked = Object.defineProperty({}, 'localStorage', {
      get: () => {
        throw new Error('SecurityError');
      },
    }) as Window;
    expect(pageStorage(blocked)).toBeNull();
    const storage = memoryStorage();
    expect(pageStorage({ localStorage: storage } as unknown as Window)).toBe(storage);
  });
});

describe('Quality', () => {
  it('applies a preset only when it changes, and stores every choice', () => {
    const applied: QualityPreset[] = [];
    const storage = memoryStorage();
    const quality = new Quality({ choice: 'auto', storage, apply: (preset) => applied.push(preset) });
    expect([quality.choice, quality.preset]).toEqual(['auto', 'medium']);
    // The engine already draws the starting preset: nothing is applied or stored at load.
    expect(applied).toEqual([]);
    expect(storage.items).toEqual({});

    quality.set('medium');
    // Auto is on Medium already.
    expect(applied).toEqual([]);
    expect(storage.items[QUALITY_STORAGE_KEY]).toBe('medium');

    quality.cycle();
    expect([quality.choice, quality.preset]).toEqual(['high', 'high']);
    quality.cycle();
    quality.cycle();
    expect([quality.choice, quality.preset]).toEqual(['auto', 'medium']);
    quality.cycle();
    expect([quality.choice, quality.preset]).toEqual(['low', 'low']);
    expect(applied).toEqual(['high', 'ultra', 'medium', 'low']);
    expect(storage.items[QUALITY_STORAGE_KEY]).toBe('low');
  });

  it('still changes for this visit where storage fails', () => {
    const applied: QualityPreset[] = [];
    const quality = new Quality({ choice: 'low', storage: failingStorage, apply: (preset) => applied.push(preset) });
    quality.cycle();
    expect(quality.choice).toBe('medium');
    expect(applied).toEqual(['medium']);
  });
});

describe('Quality on auto', () => {
  /** A Quality on `auto` whose scheduled switches run only when the test says. */
  /** The wall clock auto's records are dated by. */
  const NOW = 100 * DAY;

  function autoQuality(options: { choice?: 'auto' | QualityPreset; storage?: QualityStorage & { items: Record<string, string> } } = {}) {
    const applied: QualityPreset[] = [];
    const queued: (() => void)[] = [];
    const sinks: (FrameTimeSink | null)[] = [];
    const storage = options.storage ?? memoryStorage();
    const quality = new Quality({
      choice: options.choice ?? 'auto',
      storage,
      apply: (preset) => applied.push(preset),
      measure: (sink) => sinks.push(sink),
      schedule: (run) => queued.push(run),
      now: () => NOW,
    });
    let now = 0;
    /** Frames of `ms` GPU time, coming late where that is over 10 (or `ms` intervals on a 60 Hz display), for `seconds`. */
    const frames = (ms: number, seconds: number, source: FrameSampleSource = 'gpu') => {
      const step = source === 'gpu' && ms > 10 ? 1000 / 30 : 1000 / 60;
      for (const end = now + seconds * 1000; now < end; now += step) {
        if (source === 'gpu') quality.interval(step, now, 1000 / 60);
        quality.frameTime(ms, source, now, source === 'raf' ? 1000 / 60 : Number.NaN);
      }
    };
    const runQueued = () => {
      for (const run of queued.splice(0)) run();
    };
    return { quality, applied, queued, sinks, storage, frames, runQueued };
  }

  it('measures only while auto is the choice', () => {
    const { quality, sinks } = autoQuality();
    expect(sinks).toEqual([quality]);
    quality.set('low');
    expect(sinks).toEqual([quality, null]);
    quality.set('auto');
    expect(sinks).toEqual([quality, null, quality]);
    const manual = autoQuality({ choice: 'high' });
    expect(manual.sinks).toEqual([]);
  });

  it('puts a switch it decides in force outside the frame callback, and tells the controls', () => {
    const { quality, applied, queued, storage, frames, runQueued } = autoQuality();
    const seen: string[] = [];
    quality.subscribe(() => seen.push(`${quality.choice} ${quality.preset}`));
    frames(14, 5);
    // Decided inside a frame, but not applied there: one switch queued, nothing applied yet.
    expect(queued.length).toBe(1);
    expect(applied).toEqual([]);
    expect(quality.preset).toBe('medium');
    expect(quality.auto).toMatchObject({ on: true, phase: 'switching', pending: 'low' });
    frames(14, 1);
    expect(queued.length).toBe(1);
    runQueued();
    expect(applied).toEqual(['low']);
    expect([quality.choice, quality.preset]).toEqual(['auto', 'low']);
    expect(seen).toEqual(['auto low']);
    expect(quality.auto).toMatchObject({ on: true, preset: 'low', phase: 'warmup', steppedDown: true });
    // The choice stays auto. A step decided on GPU time is recorded for the next visit, with
    // the preset it stepped down from as the ceiling.
    expect(storage.items[QUALITY_STORAGE_KEY]).toBeUndefined();
    expect(readAutoRecord(storage, NOW)).toEqual({ preset: 'low', ceiling: 'medium', ceilingAt: NOW, at: NOW });
    const next = autoQuality({ storage });
    expect(next.quality.preset).toBe('low');
    expect(next.quality.auto).toMatchObject({ preset: 'low', ceiling: 'medium', steppedDown: false });
    // There, Low with all the headroom in the world never steps up to Medium again.
    next.frames(2, 60);
    next.runQueued();
    expect(next.applied).toEqual([]);
  });

  it('keeps a step decided on frame intervals for this visit only', () => {
    const { quality, applied, storage, frames, runQueued } = autoQuality();
    // 40 ms intervals on a 60 Hz display.
    frames(40, 5, 'raf');
    runQueued();
    expect(applied).toEqual(['low']);
    expect(quality.preset).toBe('low');
    expect(storage.items[QUALITY_AUTO_STORAGE_KEY]).toBeUndefined();
    expect(autoQuality({ storage }).quality.preset).toBe('medium');
  });

  it('records a GPU step up under the ceiling it started with, which keeps its own date', () => {
    const storage = memoryStorage();
    storeAutoRecord(storage, { preset: 'low', ceiling: 'high', ceilingAt: NOW - 6 * DAY, at: NOW - DAY });
    const { quality, applied, frames, runQueued } = autoQuality({ storage });
    frames(2, 15);
    runQueued();
    expect(applied).toEqual(['medium']);
    expect(quality.auto).toMatchObject({ preset: 'medium', steppedUp: true, ceiling: 'high' });
    expect(readAutoRecord(storage, NOW)).toEqual({ preset: 'medium', ceiling: 'high', ceilingAt: NOW - 6 * DAY, at: NOW });
    // The step up did not make the ceiling newer: a week after the step down it is gone.
    expect(readAutoRecord(storage, NOW + 2 * DAY)).toEqual({ preset: 'medium', ceiling: null, ceilingAt: null, at: NOW });
  });

  it('tries High once where its frames come late, and not again for a week (#326)', () => {
    const { applied, storage, frames, runQueued } = autoQuality();
    // Medium 9.9 ms in time; High 18 ms, late.
    frames(9.9, 13);
    runQueued();
    frames(18, 6);
    runQueued();
    expect(applied).toEqual(['high', 'medium']);
    expect(readAutoRecord(storage, NOW)).toEqual({ preset: 'medium', ceiling: 'high', ceilingAt: NOW, at: NOW });
    for (const visit of [autoQuality({ storage }), autoQuality({ storage })]) {
      visit.frames(9.9, 60);
      visit.runQueued();
      expect(visit.applied).toEqual([]);
    }
    expect(readAutoRecord(storage, NOW + 8 * DAY)).toBeNull();
  });

  it('takes a kept High back on frame intervals, where the timer queries starve there (#326)', () => {
    const { applied, storage, frames, runQueued } = autoQuality();
    frames(9, 13);
    runQueued();
    // On High no query comes back: 40 ms intervals tell.
    frames(40, 5, 'raf');
    runQueued();
    expect(applied).toEqual(['high', 'medium']);
    expect(readAutoRecord(storage, NOW)).toEqual({ preset: 'medium', ceiling: 'high', ceilingAt: NOW, at: NOW });
    const next = autoQuality({ storage });
    expect(next.quality.preset).toBe('medium');
    next.frames(9, 60);
    next.runQueued();
    expect(next.applied).toEqual([]);
    // Medium's own step down on them is still for the visit alone.
    next.frames(40, 5, 'raf');
    next.runQueued();
    expect(next.applied).toEqual(['low']);
    expect(autoQuality({ storage }).quality.preset).toBe('medium');
  });

  it('turns auto off on a manual choice, dropping a switch it had decided and clearing its record', () => {
    const storage = memoryStorage();
    storeAutoRecord(storage, { preset: 'medium', ceiling: 'high', ceilingAt: NOW - DAY, at: NOW - DAY });
    const { quality, applied, queued, frames, runQueued } = autoQuality({ storage });
    frames(14, 5);
    expect(queued.length).toBe(1);
    quality.set('high');
    runQueued();
    expect(applied).toEqual(['high']);
    expect(quality.auto).toMatchObject({ on: false, pending: null, preset: 'medium' });
    expect(storage.items[QUALITY_AUTO_STORAGE_KEY]).toBeUndefined();
    // Frames still arriving change nothing.
    frames(30, 20);
    runQueued();
    expect(applied).toEqual(['high']);
    expect(quality.preset).toBe('high');
    // Q cycles on to Ultra, then back to auto: afresh, from Medium, with no ceiling and no history.
    quality.cycle();
    quality.cycle();
    expect([quality.choice, quality.preset]).toEqual(['auto', 'medium']);
    expect(quality.auto).toMatchObject({ phase: 'warmup', ceiling: null, steppedDown: false, steppedUp: false });
    expect(applied).toEqual(['high', 'ultra', 'medium']);
  });

  it('starts afresh from Medium when auto is picked again after auto had stepped down', () => {
    const { quality, applied, storage, frames, runQueued } = autoQuality();
    frames(14, 5);
    runQueued();
    expect(quality.preset).toBe('low');
    quality.set('low');
    expect(storage.items[QUALITY_AUTO_STORAGE_KEY]).toBeUndefined();
    quality.set('auto');
    expect([quality.preset, quality.auto.steppedDown]).toEqual(['medium', false]);
    expect(applied).toEqual(['low', 'medium']);
  });
});
