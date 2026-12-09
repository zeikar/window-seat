import { describe, expect, it } from 'vitest';
import { DPR_CAP, QUALITY_AUTO_STORAGE_KEY, QUALITY_PRESETS, QUALITY_STORAGE_KEY } from '../config';
import type { FrameTimeSink } from './gpuTimer';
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
  readStoredAutoPreset,
  readStoredQuality,
  resolveQuality,
  startPreset,
  storeAutoPreset,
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
  };
}

const failingStorage: QualityStorage = {
  getItem: () => {
    throw new Error('SecurityError');
  },
  setItem: () => {
    throw new Error('QuotaExceededError');
  },
};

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
    expect(row((n) => PRESETS[n].gtao.resolution)).toEqual([0, 0.5, 0.5, 1]);
    expect(row((n) => PRESETS[n].bloom)).toEqual([false, true, true, true]);
    expect(row((n) => PRESETS[n].shafts)).toEqual([0, 0, 0.25, 0.5]);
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
    }
    for (const name of QUALITY_PRESET_NAMES) expect(PRESETS[name].dprCap).toBeLessThanOrEqual(DPR_CAP);
  });
});

describe('choosing the preset', () => {
  it('starts auto on the preset it settled on last visit, else Medium', () => {
    expect(AUTO_PRESET).toBe('medium');
    expect(presetFor('auto')).toBe('medium');
    expect(presetFor('auto', 'low')).toBe('low');
    for (const name of QUALITY_PRESET_NAMES) expect(presetFor(name, 'low')).toBe(name);
    const storage = memoryStorage();
    expect(startPreset('auto', storage)).toBe('medium');
    storeAutoPreset(storage, 'low');
    expect(storage.items[QUALITY_AUTO_STORAGE_KEY]).toBe('low');
    expect(startPreset('auto', storage)).toBe('low');
    // A preset choice is itself, whatever auto settled on.
    expect(startPreset('high', storage)).toBe('high');
    expect(startPreset('auto', memoryStorage({ [QUALITY_AUTO_STORAGE_KEY]: 'auto' }))).toBe('medium');
    expect(readStoredAutoPreset(failingStorage)).toBeNull();
    expect(() => storeAutoPreset(failingStorage, 'low')).not.toThrow();
    expect(startPreset('auto', null)).toBe('medium');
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
    });
    let now = 0;
    /** Frames of `ms` GPU time, 60 a second, for `seconds`. */
    const frames = (ms: number, seconds: number) => {
      for (const end = now + seconds * 1000; now < end; now += 1000 / 60) quality.frameTime(ms, 'gpu', now);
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
    // The choice stays auto; the preset it settled on is kept for the next visit.
    expect(storage.items[QUALITY_STORAGE_KEY]).toBeUndefined();
    expect(storage.items[QUALITY_AUTO_STORAGE_KEY]).toBe('low');
    const next = autoQuality({ storage });
    expect(next.quality.preset).toBe('low');
  });

  it('turns auto off on a manual choice, dropping a switch it had decided', () => {
    const { quality, applied, queued, frames, runQueued } = autoQuality();
    frames(14, 5);
    expect(queued.length).toBe(1);
    quality.set('high');
    runQueued();
    expect(applied).toEqual(['high']);
    expect(quality.auto).toMatchObject({ on: false, pending: null, preset: 'medium' });
    // Frames still arriving change nothing.
    frames(30, 20);
    runQueued();
    expect(applied).toEqual(['high']);
    expect(quality.preset).toBe('high');
    // Q cycles on to Ultra, then back to auto: on the preset auto was on, warming up again.
    quality.cycle();
    quality.cycle();
    expect([quality.choice, quality.preset, quality.auto.phase]).toEqual(['auto', 'medium', 'warmup']);
    expect(applied).toEqual(['high', 'ultra', 'medium']);
  });
});
