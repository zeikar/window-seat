import { describe, expect, it } from 'vitest';
import { DPR_CAP, QUALITY_PRESETS, QUALITY_STORAGE_KEY } from '../config';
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
  readStoredQuality,
  resolveQuality,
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
    expect(row((n) => PRESETS[n].envSpecular)).toEqual([false, true, true, true]);
    expect(row((n) => PRESETS[n].normalMaps)).toEqual([false, true, true, true]);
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
  it('acts as Medium on auto, until auto-selection (#49)', () => {
    expect(AUTO_PRESET).toBe('medium');
    expect(presetFor('auto')).toBe('medium');
    for (const name of QUALITY_PRESET_NAMES) expect(presetFor(name)).toBe(name);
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
