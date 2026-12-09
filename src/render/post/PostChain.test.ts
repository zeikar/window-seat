import {
  AgXToneMapping,
  DataTexture,
  DepthTexture,
  HalfFloatType,
  LinearToneMapping,
  NeutralToneMapping,
  NearestFilter,
  PerspectiveCamera,
  RepeatWrapping,
  Scene,
  type ToneMapping,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { describe, expect, it } from 'vitest';
import { QUALITY_PRESETS } from '../../config';
import type { AoSettings } from './gtao';
import { PostChain, RENDER_PATHS, renderPathParam } from './PostChain';

/** A renderer stand-in that records what each draw renders into. */
function stubRenderer() {
  const draws: { object: unknown; target: WebGLRenderTarget | null; autoClear: boolean }[] = [];
  let target: WebGLRenderTarget | null = null;
  const renderer = {
    toneMapping: LinearToneMapping as ToneMapping,
    toneMappingExposure: 1,
    autoClear: true,
    getPixelRatio: () => 1,
    getClearColor: (color: unknown) => color,
    setClearColor: () => undefined,
    getClearAlpha: () => 1,
    setClearAlpha: () => undefined,
    clear: () => undefined,
    compiled: [] as { object: unknown; target: WebGLRenderTarget | null; toneMapping: ToneMapping }[],
    compile(object: unknown) {
      renderer.compiled.push({ object, target, toneMapping: renderer.toneMapping });
    },
    getRenderTarget: () => target,
    setRenderTarget: (t: WebGLRenderTarget | null) => {
      target = t;
    },
    render(object: unknown) {
      draws.push({ object, target, autoClear: renderer.autoClear });
    },
  };
  return { renderer, draws, asRenderer: renderer as unknown as WebGLRenderer };
}

function dither(): DataTexture {
  const texture = new DataTexture(new Uint8Array(64 * 64 * 4), 64, 64);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = texture.minFilter = NearestFilter;
  return texture;
}

function setup(samples = 4, ao: AoSettings | null = null) {
  const stub = stubRenderer();
  const scene = new Scene();
  const camera = new PerspectiveCamera();
  const chain = new PostChain(stub.asRenderer, scene, camera, 640, 360, 1.5, { samples, dither: dither(), ao, aoLook: AO_LOOK });
  return { ...stub, scene, camera, chain };
}

const AO_LOOK = { tint: 0x8080c0, strength: 0.9 };

describe('PostChain', () => {
  it('draws the scene into a half-float MSAA target with a depth texture, then the final pass to the screen', () => {
    const { chain, draws, scene, renderer } = setup();
    const target = chain.sceneTarget;
    expect(target.texture.type).toBe(HalfFloatType);
    expect(target.samples).toBe(4);
    expect(target.depthTexture).toBeInstanceOf(DepthTexture);
    expect([target.width, target.height]).toEqual([960, 540]);

    chain.render();
    expect(draws).toHaveLength(2);
    expect(draws[0]).toMatchObject({ object: scene, target });
    expect(draws[1]).toMatchObject({ object: chain.finalPass.mesh, target: null, autoClear: false });
    expect(chain.finalPass.material.uniforms.tDiffuse?.value).toBe(target.texture);
    // The renderer is left as it was found.
    expect(renderer.autoClear).toBe(true);
    expect(renderer.getRenderTarget()).toBeNull();
  });

  it('allocates nothing per frame: the same target every frame, no swap, no shader rebuild', () => {
    const { chain, draws } = setup();
    chain.render();
    const target = chain.sceneTarget;
    const { renderTarget1, renderTarget2 } = chain.composer;
    const material = chain.finalPass.material;
    const version = material.version;
    const defines = material.defines;
    draws.length = 0;
    for (let i = 0; i < 100; i++) chain.render();
    expect(draws).toHaveLength(200);
    for (let i = 0; i < 200; i += 2) {
      expect(draws[i]?.target).toBe(target);
      expect(draws[i + 1]?.target).toBeNull();
    }
    expect(chain.sceneTarget).toBe(target);
    expect(chain.composer.renderTarget1).toBe(renderTarget1);
    expect(chain.composer.renderTarget2).toBe(renderTarget2);
    expect(material.version).toBe(version);
    expect(material.defines).toBe(defines);
  });

  it('resizes its targets in place, and only when the size changes', () => {
    const { chain } = setup();
    const target = chain.sceneTarget;
    const depth = target.depthTexture;
    let disposals = 0;
    target.addEventListener('dispose', () => disposals++);

    chain.setSize(640, 360, 1.5);
    expect(disposals).toBe(0);

    chain.setSize(800, 450, 2);
    expect(chain.sceneTarget).toBe(target);
    expect(target.depthTexture).toBe(depth);
    expect([target.width, target.height]).toEqual([1600, 900]);
    // Its GPU memory is freed for the new size (reallocated when next drawn), not leaked.
    expect(disposals).toBeGreaterThan(0);
  });

  it('follows the renderer’s operator and exposure, rebuilding the shader only when the operator changes', () => {
    const { chain, renderer } = setup();
    const material = chain.finalPass.material;
    chain.render();
    expect(material.defines).toHaveProperty('LINEAR_TONE_MAPPING');
    const version = material.version;

    renderer.toneMappingExposure = 0.8;
    chain.render();
    expect(material.uniforms.toneMappingExposure?.value).toBe(0.8);
    expect(material.version).toBe(version);

    renderer.toneMapping = NeutralToneMapping;
    chain.render();
    expect(material.defines).toHaveProperty('NEUTRAL_TONE_MAPPING');
    expect(material.defines).not.toHaveProperty('LINEAR_TONE_MAPPING');
    expect(material.version).toBeGreaterThan(version);

    renderer.toneMapping = AgXToneMapping;
    chain.render();
    expect(material.defines).toHaveProperty('AGX_TONE_MAPPING');
    expect(material.defines).not.toHaveProperty('NEUTRAL_TONE_MAPPING');
    // The dither tile's size reaches the shader.
    expect(material.defines.DITHER_SIZE).toBe('64.0');
  });

  it('compiles the scene for the HDR target and the final pass, with its operator, for the screen', () => {
    const { chain, renderer, scene } = setup();
    renderer.toneMapping = NeutralToneMapping;
    chain.compile();
    expect(renderer.compiled).toEqual([
      { object: scene, target: chain.sceneTarget, toneMapping: NeutralToneMapping },
      { object: chain.finalPass.mesh, target: null, toneMapping: NeutralToneMapping },
    ]);
    // The final pass's shader already has the operator: the first frame rebuilds nothing.
    expect(chain.finalPass.material.defines).toHaveProperty('NEUTRAL_TONE_MAPPING');
    const version = chain.finalPass.material.version;
    chain.render();
    expect(chain.finalPass.material.version).toBe(version);
    expect(renderer.getRenderTarget()).toBeNull();
  });

  it('frees its targets and the final pass on dispose', () => {
    const { chain } = setup();
    const freed: string[] = [];
    chain.composer.renderTarget1.addEventListener('dispose', () => freed.push('rt1'));
    chain.composer.renderTarget2.addEventListener('dispose', () => freed.push('rt2'));
    chain.finalPass.material.addEventListener('dispose', () => freed.push('final'));
    chain.dispose();
    expect(freed.sort()).toEqual(['final', 'rt1', 'rt2']);
  });

  it('can draw without MSAA', () => {
    expect(setup(0).chain.sceneTarget.samples).toBe(0);
  });
});

describe('PostChain ambient occlusion (#57)', () => {
  it('draws the AO from the scene’s depth between the scene and the final pass, which composites it', () => {
    const { chain, draws, scene } = setup(2, QUALITY_PRESETS.medium.gtao);
    const ao = chain.ao!;
    expect(ao.gtao.depthTexture).toBe(chain.sceneTarget.depthTexture);
    // Its share of the frame: 960 × 540 at half resolution.
    expect([ao.gtao.width, ao.gtao.height]).toEqual([480, 270]);
    chain.render();
    expect(draws.map((d) => d.target)).toEqual([chain.sceneTarget, ao.gtao.gtaoRenderTarget, ao.gtao.pdRenderTarget, null]);
    // The scene is drawn once: the AO pass draws only its two full-screen triangles.
    expect(draws.filter((d) => d.object === scene)).toHaveLength(1);
    const final = chain.finalPass.material;
    expect(final.defines).toHaveProperty('USE_AO');
    expect(final.uniforms.tAo?.value).toBe(ao.texture);
    expect(final.uniforms.tDepth?.value).toBe(chain.sceneTarget.depthTexture);
    expect(final.uniforms.uAoStrength?.value).toBe(AO_LOOK.strength);
  });

  it('has none where the preset has none, or without the palette’s look', () => {
    for (const settings of [null, QUALITY_PRESETS.low.gtao]) {
      const { chain, draws } = setup(4, settings);
      expect(chain.ao).toBeNull();
      expect(chain.finalPass.material.defines).not.toHaveProperty('USE_AO');
      chain.render();
      expect(draws).toHaveLength(2);
    }
    const stub = stubRenderer();
    const bare = new PostChain(stub.asRenderer, new Scene(), new PerspectiveCamera(), 640, 360, 1, {
      samples: 4,
      dither: dither(),
      ao: QUALITY_PRESETS.high.gtao,
    });
    expect(bare.ao).toBeNull();
  });

  it('turns AO on and off and back outside the frame, freeing what it made, rebuilding the final shader only on a change', () => {
    const { chain, draws } = setup(4, QUALITY_PRESETS.high.gtao);
    const first = chain.ao!;
    const final = chain.finalPass.material;
    let version = final.version;

    // High to Ultra: the same pass, reconfigured (its targets resized in place).
    chain.setAo(QUALITY_PRESETS.ultra.gtao);
    expect(chain.ao).toBe(first);
    expect(final.version).toBe(version);

    const freed: string[] = [];
    for (const target of first.targets) target.addEventListener('dispose', () => freed.push('target'));
    first.gtao.gtaoMaterial.addEventListener('dispose', () => freed.push('gtao'));

    chain.setAo(null);
    expect(chain.ao).toBeNull();
    expect(chain.composer.passes).not.toContain(first);
    expect(freed.sort()).toEqual(['gtao', 'target', 'target']);
    expect(final.defines).not.toHaveProperty('USE_AO');
    expect(final.uniforms.tAo?.value).toBeNull();
    expect(final.version).toBeGreaterThan(version);
    version = final.version;
    draws.length = 0;
    chain.render();
    expect(draws).toHaveLength(2);

    chain.setAo(QUALITY_PRESETS.high.gtao);
    expect(chain.ao).not.toBe(first);
    expect(chain.composer.passes.indexOf(chain.ao!)).toBe(chain.composer.passes.indexOf(chain.finalPass) - 1);
    expect(final.defines).toHaveProperty('USE_AO');
    expect(final.version).toBeGreaterThan(version);
  });

  it('compiles the AO programs for its targets with the scene’s, before the final pass for the screen', () => {
    const { chain, renderer, scene } = setup(2, QUALITY_PRESETS.medium.gtao);
    chain.compile();
    const ao = chain.ao!;
    expect(renderer.compiled.map(({ object, target }) => [object === scene ? 'scene' : (object as { name: string }).name, target])).toEqual([
      ['scene', chain.sceneTarget],
      ['gtao', ao.gtao.gtaoRenderTarget],
      ['gtao-denoise', ao.gtao.gtaoRenderTarget],
      ['', null],
    ]);
    expect(renderer.compiled[3]?.object).toBe(chain.finalPass.mesh);
  });

  it('resizes the AO targets with the frame, at the preset’s share', () => {
    const { chain } = setup(2, QUALITY_PRESETS.medium.gtao);
    const ao = chain.ao!;
    chain.setSize(800, 450, 2);
    expect([ao.gtao.gtaoRenderTarget.width, ao.gtao.gtaoRenderTarget.height]).toEqual([800, 450]);
    chain.setAo(QUALITY_PRESETS.ultra.gtao);
    expect([ao.gtao.pdRenderTarget.width, ao.gtao.pdRenderTarget.height]).toEqual([1600, 900]);
  });

  it('frees the AO pass with the chain', () => {
    const { chain } = setup(2, QUALITY_PRESETS.medium.gtao);
    const freed: string[] = [];
    for (const target of chain.ao!.targets) target.addEventListener('dispose', () => freed.push('ao'));
    chain.dispose();
    expect(freed).toEqual(['ao', 'ao']);
    expect(chain.ao).toBeNull();
  });
});

describe('render paths', () => {
  it('reads ?pipeline= only for a path it offers', () => {
    expect(RENDER_PATHS).toEqual(['hdr', 'direct']);
    expect(renderPathParam('?seed=7&pipeline=direct')).toBe('direct');
    expect(renderPathParam('?pipeline=hdr')).toBe('hdr');
    expect(renderPathParam('?pipeline=fast')).toBeNull();
    expect(renderPathParam('')).toBeNull();
  });

  it('gives every preset a path on offer, with MSAA in the HDR target', () => {
    for (const settings of Object.values(QUALITY_PRESETS)) {
      expect(RENDER_PATHS).toContain(settings.renderPath);
      expect(settings.msaaSamples).toBeGreaterThan(0);
    }
  });
});
