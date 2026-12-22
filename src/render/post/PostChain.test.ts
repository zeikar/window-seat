import {
  AgXToneMapping,
  Color,
  DataTexture,
  type Texture,
  DepthTexture,
  HalfFloatType,
  LinearToneMapping,
  NeutralToneMapping,
  NearestFilter,
  PerspectiveCamera,
  RepeatWrapping,
  Vector3,
  Scene,
  type ToneMapping,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { describe, expect, it } from 'vitest';
import { QUALITY_PRESETS } from '../../config';
import type { AoSettings } from './gtao';
import { NO_LENS } from './FinalPass';
import { inkLens } from './edges';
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
    uploaded: [] as Texture[],
    initTexture(texture: Texture) {
      renderer.uploaded.push(texture);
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
    // And the passes' own textures are uploaded there: the AO's two noises and the final pass's dither.
    expect(renderer.uploaded).toEqual([ao.gtao.gtaoNoiseTexture, ao.gtao.pdNoiseTexture, chain.finalPass.material.uniforms.uDither!.value]);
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

/** A chain at a preset's post: AO, shafts (towards `sun`), bloom and lens, as Engine.applyQuality puts them. */
function presetChain(preset: 'medium' | 'high' | 'ultra', sun = new Vector3(0.85, 0.2, -0.49).normalize()) {
  const stub = stubRenderer();
  const scene = new Scene();
  const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 8000);
  const p = QUALITY_PRESETS[preset];
  const chain = new PostChain(stub.asRenderer, scene, camera, 640, 360, 1, {
    samples: p.msaaSamples,
    dither: dither(),
    ao: p.gtao,
    aoLook: AO_LOOK,
    bloom: p.bloom,
    bloomStrength: 0.25,
    shafts: p.shafts,
    shaftLook: { strength: 0.8, sunDirection: sun },
    lens: p.grade,
  });
  return { ...stub, scene, camera, chain, sun };
}

describe('PostChain depth edges (#56)', () => {
  const tint = new Color(0x8080c0);
  const edged = (options: { ao?: AoSettings | null; edgeShadowTint?: Color } = {}) => {
    const stub = stubRenderer();
    const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 8000);
    const chain = new PostChain(stub.asRenderer, new Scene(), camera, 640, 360, 1.5, {
      samples: 4,
      dither: dither(),
      ao: options.ao ?? null,
      aoLook: AO_LOOK,
      edges: true,
      edgeShadowTint: 'edgeShadowTint' in options ? options.edgeShadowTint : tint,
    });
    return { ...stub, camera, chain };
  };

  it('inks them in the final pass, from the scene’s own depth and alpha: no pass, draw or target more', () => {
    const { chain, draws, camera } = edged();
    chain.render();
    expect(draws.map((d) => d.target)).toEqual([chain.sceneTarget, null]);
    expect(chain.composer.passes).toHaveLength(2);
    const final = chain.finalPass.material;
    expect(chain.finalPass.edgesOn).toBe(true);
    expect(final.defines).toHaveProperty('USE_EDGES');
    expect(final.uniforms.tDepth?.value).toBe(chain.sceneTarget.depthTexture);
    expect([final.uniforms.cameraNear?.value, final.uniforms.cameraFar?.value]).toEqual([0.1, 8000]);
    // By reference, so a palette change reaches the ink.
    expect(final.uniforms.uInkShadowTint?.value).toBe(tint);
    expect((final.uniforms.uInkLens?.value as Vector3).toArray()).toEqual(inkLens(camera, 960, 540));
  });

  it('goes under the shafts and the bloom, and over the AO', () => {
    const { fragmentShader } = edged().chain.finalPass.material;
    const main = fragmentShader.slice(fragmentShader.lastIndexOf('void main()'));
    const order = ['#ifdef USE_AO', '#ifdef USE_EDGES', '#ifdef USE_SHAFTS', '#ifdef USE_BLOOM'].map((s) => main.indexOf(s));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('turns on and off and back outside the frame, rebuilding the shader only on a change, and nothing per frame', () => {
    const { chain } = edged({ ao: QUALITY_PRESETS.medium.gtao });
    const material = chain.finalPass.material;
    chain.render();
    const version = material.version;
    const lens = material.uniforms.uInkLens?.value;
    chain.setEdges(true);
    for (let i = 0; i < 20; i++) chain.render();
    expect(material.version).toBe(version);
    expect(material.uniforms.uInkLens?.value).toBe(lens);

    chain.setEdges(false);
    expect(chain.finalPass.edgesOn).toBe(false);
    expect(material.defines).not.toHaveProperty('USE_EDGES');
    expect(material.version).toBe(version + 1);
    chain.setEdges(false);
    expect(material.version).toBe(version + 1);
    // The AO still reads the depth; without either, the pass lets go of it.
    chain.render();
    expect(material.uniforms.tDepth?.value).toBe(chain.sceneTarget.depthTexture);
    chain.setAo(null);
    chain.render();
    expect(material.uniforms.tDepth?.value).toBeNull();
    // Edges without AO read it again.
    chain.setEdges(true);
    chain.render();
    expect(material.uniforms.tDepth?.value).toBe(chain.sceneTarget.depthTexture);
    chain.setEdges(false);
    expect(material.uniforms.tDepth?.value).toBeNull();
  });

  it('has none without the look’s shadow tint (`?edges=0`)', () => {
    const { chain } = edged({ edgeShadowTint: undefined });
    expect(chain.finalPass.edgesOn).toBe(false);
    expect(chain.finalPass.material.defines).not.toHaveProperty('USE_EDGES');
  });
});

describe('PostChain bloom, sun shafts and lens (#58)', () => {
  it('draws the scene, the AO, the shafts and the bloom, then the final pass, which adds them', () => {
    const { chain, draws, scene } = presetChain('high');
    const bloom = chain.bloom!;
    const shafts = chain.shafts!;
    const passes = chain.composer.passes;
    expect(passes.map((pass) => passes.indexOf(pass))).toEqual([0, 1, 2, 3, 4]);
    expect([passes[1], passes[2], passes[3], passes[4]]).toEqual([chain.ao, shafts, bloom, chain.finalPass]);
    chain.render();
    expect(draws.filter((d) => d.object === scene)).toHaveLength(1);
    expect(draws.map((d) => d.target)).toEqual([
      chain.sceneTarget,
      ...chain.ao!.targets,
      ...shafts.targets,
      ...bloom.targets,
      ...[...bloom.targets].reverse().slice(1, -1),
      null,
    ]);
    const final = chain.finalPass.material;
    expect(final.defines).toHaveProperty('USE_BLOOM');
    expect(final.defines).toHaveProperty('USE_SHAFTS');
    expect(final.uniforms.tBloom?.value).toBe(bloom.texture);
    expect(final.uniforms.tShafts?.value).toBe(shafts.texture);
    // The palette's strength over the levels level 1 sums (all but level 0); the shafts' at this frame's weight.
    expect(final.uniforms.uBloomStrength?.value).toBeCloseTo(0.25 / 4);
    expect(final.uniforms.uShaftStrength?.value).toBeCloseTo(0.8 * shafts.weight);
    expect(shafts.weight).toBeGreaterThan(0);
  });

  it('skips the shafts’ passes with the sun below the horizon, adding nothing of them, with no shader rebuild', () => {
    const { chain, draws, sun } = presetChain('high');
    chain.render();
    const final = chain.finalPass.material;
    const version = final.version;
    const all = draws.length;
    sun.set(0.85, -0.09, -0.49).normalize();
    draws.length = 0;
    chain.render();
    expect(draws).toHaveLength(all - 2);
    expect(draws.map((d) => d.target)).not.toContain(chain.shafts!.targets[0]);
    expect(final.uniforms.uShaftStrength?.value).toBe(0);
    expect(final.version).toBe(version);
  });

  it('puts each preset’s lens and bloom levels in force, Medium without shafts, Ultra with chromatic aberration', () => {
    const medium = presetChain('medium').chain;
    expect(medium.shafts).toBeNull();
    expect(medium.bloom?.targets).toHaveLength(4);
    expect(medium.finalPass.lens).toEqual({ vignette: true, grain: false, chromaticAberration: false });
    expect(medium.finalPass.material.defines).toHaveProperty('VIGNETTE');
    expect(medium.finalPass.material.defines).not.toHaveProperty('GRAIN');
    expect(medium.finalPass.material.defines).not.toHaveProperty('USE_SHAFTS');
    const ultra = presetChain('ultra').chain;
    expect(ultra.finalPass.material.defines).toHaveProperty('CHROMATIC_ABERRATION');
    expect(ultra.finalPass.material.defines).toHaveProperty('GRAIN');
    // None by default (a bare chain, as Low's forced `?pipeline=hdr`).
    expect(setup().chain.finalPass.lens).toEqual(NO_LENS);
  });

  it('reconfigures in place from High to Ultra, and frees bloom and the shafts when a preset has none', () => {
    const { chain } = presetChain('high');
    const bloom = chain.bloom!;
    const shafts = chain.shafts!;
    const level0 = bloom.targets[0];
    chain.setBloom(QUALITY_PRESETS.ultra.bloom);
    chain.setShafts(QUALITY_PRESETS.ultra.shafts);
    expect(chain.bloom).toBe(bloom);
    expect(chain.shafts).toBe(shafts);
    expect(bloom.targets).toHaveLength(6);
    expect(bloom.targets[0]).toBe(level0);
    expect(chain.finalPass.material.uniforms.tBloom?.value).toBe(bloom.targets[1]!.texture);
    expect(chain.finalPass.material.uniforms.uBloomStrength?.value).toBeCloseTo(0.25 / 5);
    const freed: string[] = [];
    for (const target of [...bloom.targets, ...shafts.targets]) target.addEventListener('dispose', () => freed.push(target.texture.name));
    chain.setShafts(QUALITY_PRESETS.medium.shafts);
    chain.setBloom(null);
    expect(chain.shafts).toBeNull();
    expect(chain.bloom).toBeNull();
    expect(chain.composer.passes).not.toContain(bloom);
    expect(chain.composer.passes).not.toContain(shafts);
    expect(freed.sort()).toEqual(['bloom-0', 'bloom-1', 'bloom-2', 'bloom-3', 'bloom-4', 'bloom-5', 'shafts', 'shafts-mask']);
    expect(chain.finalPass.material.defines).not.toHaveProperty('USE_BLOOM');
    expect(chain.finalPass.material.defines).not.toHaveProperty('USE_SHAFTS');
  });

  it('compiles the shafts’ and bloom’s programs for their targets with the AO’s, before the final pass', () => {
    const { chain, renderer } = presetChain('high');
    chain.compile();
    expect(renderer.compiled.map(({ object }) => (object as { name?: string }).name ?? 'scene')).toEqual([
      '',
      'gtao',
      'gtao-denoise',
      'shafts-mask',
      'shafts-blur',
      'bloom-down',
      'bloom-up',
      '',
    ]);
  });

  it('moves the grain on by dt only: frozen (dt 0) it holds, and every load starts from the same frame', () => {
    const { chain } = presetChain('high');
    const start = chain.finalPass.grainFrame;
    expect(presetChain('high').chain.finalPass.grainFrame).toBe(start);
    for (let i = 0; i < 10; i++) chain.advance(0);
    expect(chain.finalPass.grainFrame).toBe(start);
    chain.advance(1 / 60);
    chain.advance(1 / 60);
    chain.advance(1 / 60);
    expect(chain.finalPass.grainFrame).not.toBe(start);
    chain.render();
    expect(chain.finalPass.material.uniforms.uGrainFrame?.value).toBe(chain.finalPass.grainFrame);
  });

  it('frees bloom and the shafts with the chain', () => {
    const { chain } = presetChain('high');
    const freed: string[] = [];
    for (const target of [...chain.bloom!.targets, ...chain.shafts!.targets]) target.addEventListener('dispose', () => freed.push('target'));
    chain.dispose();
    expect(freed).toHaveLength(7);
    expect(chain.bloom).toBeNull();
    expect(chain.shafts).toBeNull();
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
