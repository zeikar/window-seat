import { CustomBlending, HalfFloatType, OneFactor, type Mesh, type ShaderMaterial, type WebGLRenderer, WebGLRenderTarget } from 'three';
import { describe, expect, it } from 'vitest';
import { BLOOM, QUALITY_PRESETS } from '../../config';
import { ACTIVE_PALETTE } from '../../palette';
import { BloomPass, bloomLevelSize, bloomParam, hasBloom } from './bloom';
import { fullScreenTriangle } from './FinalPass';

/** A renderer stand-in that records every draw: its material, its target and the uniforms it drew with. */
function stubRenderer() {
  const draws: { name: string; target: WebGLRenderTarget | null; source: unknown; prefilter: unknown }[] = [];
  let target: WebGLRenderTarget | null = null;
  const renderer = {
    autoClear: true,
    toneMappingExposure: 1,
    compiled: [] as { name: string; target: WebGLRenderTarget | null }[],
    getRenderTarget: () => target,
    setRenderTarget: (t: WebGLRenderTarget | null) => {
      target = t;
    },
    compile(object: Mesh) {
      renderer.compiled.push({ name: object.name, target });
    },
    render(object: Mesh) {
      const material = object.material as ShaderMaterial;
      draws.push({
        name: object.name,
        target,
        source: material.uniforms.tSource?.value,
        prefilter: material.uniforms.uPrefilter?.value,
      });
    },
  };
  return { renderer, draws, asRenderer: renderer as unknown as WebGLRenderer };
}

function setup(levels = 5) {
  const pass = new BloomPass({ levels }, fullScreenTriangle());
  pass.setSize(1280, 720);
  const scene = new WebGLRenderTarget(1280, 720, { type: HalfFloatType });
  return { pass, scene, ...stubRenderer() };
}

describe('bloom', () => {
  it('reads ?bloom=0 as off, and nothing else', () => {
    expect(bloomParam('?seed=7&bloom=0')).toBe(false);
    expect(bloomParam('?bloom=off')).toBe(false);
    expect(bloomParam('?bloom=1')).toBeNull();
    expect(bloomParam('')).toBeNull();
  });

  it('is on Medium and up, with 4, 5 and 6 levels, each half the one before from half the frame', () => {
    expect(hasBloom(QUALITY_PRESETS.low.bloom)).toBe(false);
    expect((['medium', 'high', 'ultra'] as const).map((p) => QUALITY_PRESETS[p].bloom.levels)).toEqual([4, 5, 6]);
    expect([0, 1, 4].map((level) => bloomLevelSize(1280, 720, level))).toEqual([
      { width: 640, height: 360 },
      { width: 320, height: 180 },
      { width: 40, height: 23 },
    ]);
    expect(bloomLevelSize(1, 1, 5)).toEqual({ width: 1, height: 1 });
  });

  it('keeps its threshold above the brightest lit albedo (about 1.18), its soft knee too, and its strength from the palette', () => {
    expect(BLOOM.threshold - BLOOM.knee).toBeGreaterThan(1.2);
    expect(BLOOM.clamp).toBeGreaterThan(BLOOM.threshold);
    expect(ACTIVE_PALETTE.bloomStrength).toBeGreaterThan(0);
    expect(ACTIVE_PALETTE.bloomStrength).toBeLessThan(1);
  });

  it('thresholds the scene into level 0, downsamples to the last level, then adds each upsample onto the level above, up to level 1', () => {
    const { pass, scene, draws, asRenderer, renderer } = setup(4);
    const [l0, l1, l2, l3] = pass.targets;
    pass.render(asRenderer, scene, scene);
    expect(draws.map((d) => [d.name, d.target])).toEqual([
      ['bloom-down', l0],
      ['bloom-down', l1],
      ['bloom-down', l2],
      ['bloom-down', l3],
      ['bloom-up', l2],
      ['bloom-up', l1],
    ]);
    // Only the first downsample thresholds, and it reads the scene; each next level reads the one before.
    expect(draws.map((d) => d.prefilter).slice(0, 4)).toEqual([1, 0, 0, 0]);
    expect(draws.map((d) => d.source)).toEqual([scene.texture, l0!.texture, l1!.texture, l2!.texture, l3!.texture, l2!.texture]);
    // Level 1 is what the final pass adds: the blur of the three levels from it down.
    expect(pass.texture).toBe(l1!.texture);
    expect(pass.blurLevels).toBe(3);
    // Upsamples add onto the level: one to one, no clear.
    const up = (pass as unknown as { upMaterial: ShaderMaterial }).upMaterial;
    expect([up.blending, up.blendSrc, up.blendDst]).toEqual([CustomBlending, OneFactor, OneFactor]);
    expect(renderer.autoClear).toBe(true);
  });

  it('allocates nothing per frame: the same targets every frame, no shader rebuild', () => {
    const { pass, scene, draws, asRenderer } = setup();
    const targets = [...pass.targets];
    const materials = [(pass as unknown as { downMaterial: ShaderMaterial }).downMaterial, (pass as unknown as { upMaterial: ShaderMaterial }).upMaterial];
    const versions = materials.map((m) => m.version);
    for (let i = 0; i < 50; i++) pass.render(asRenderer, scene, scene);
    expect(draws).toHaveLength(50 * 8);
    expect(pass.targets).toEqual(targets);
    expect(materials.map((m) => m.version)).toEqual(versions);
  });

  it('sizes its levels with the frame, in place, and adds or frees levels for a preset', () => {
    const { pass } = setup(5);
    const first = pass.targets[0]!;
    expect(pass.targets.map((t) => [t.width, t.height])).toEqual([
      [640, 360],
      [320, 180],
      [160, 90],
      [80, 45],
      [40, 23],
    ]);
    pass.setSize(1920, 1080);
    expect(pass.targets[0]).toBe(first);
    expect([first.width, first.height]).toEqual([960, 540]);
    const freed: string[] = [];
    const last = pass.targets[4]!;
    last.addEventListener('dispose', () => freed.push(last.texture.name));
    pass.configure({ levels: 6 });
    expect(pass.targets).toHaveLength(6);
    expect([pass.targets[5]!.width, pass.targets[5]!.height]).toEqual([30, 17]);
    pass.configure({ levels: 4 });
    expect(pass.targets).toHaveLength(4);
    expect(freed).toEqual(['bloom-4']);
    expect(pass.targets[0]).toBe(first);
  });

  it('compiles its two programs and allocates every level at compile', () => {
    const { pass, renderer, asRenderer } = setup(4);
    const bound: unknown[] = [];
    const setRenderTarget = renderer.setRenderTarget;
    renderer.setRenderTarget = (t) => {
      bound.push(t);
      setRenderTarget(t);
    };
    pass.compile(asRenderer);
    expect(renderer.compiled.map((c) => c.name)).toEqual(['bloom-down', 'bloom-up']);
    for (const target of pass.targets) expect(bound).toContain(target);
    expect(renderer.getRenderTarget()).toBeNull();
  });

  it('frees its targets and materials on dispose', () => {
    const { pass } = setup(4);
    const freed: string[] = [];
    for (const target of pass.targets) target.addEventListener('dispose', () => freed.push('target'));
    const down = (pass as unknown as { downMaterial: ShaderMaterial }).downMaterial;
    down.addEventListener('dispose', () => freed.push('down'));
    pass.dispose();
    expect(freed).toEqual(['target', 'target', 'target', 'target', 'down']);
  });
});
