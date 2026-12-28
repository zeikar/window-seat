import { DepthTexture, Mesh, PerspectiveCamera, Scene, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import { GTAOShader } from 'three/addons/shaders/GTAOShader.js';
import { PoissonDenoiseShader } from 'three/addons/shaders/PoissonDenoiseShader.js';
import { describe, expect, it, vi } from 'vitest';
import { AO_MAX_DISTANCE_M, GTAO, QUALITY_PRESETS } from '../../config';
import { fullScreenTriangle } from './FinalPass';
import { aoParam, aoSize, type AoSettings, GtaoPass, hasAo, adaptGtaoShader } from './gtao';

/** A renderer stand-in that records every draw: what it drew, with which material, into which target. */
function stubRenderer() {
  const draws: { object: unknown; material: unknown; target: WebGLRenderTarget | null }[] = [];
  let target: WebGLRenderTarget | null = null;
  const renderer = {
    autoClear: true,
    compiled: [] as { name: string; target: WebGLRenderTarget | null }[],
    getRenderTarget: () => target,
    setRenderTarget: (t: WebGLRenderTarget | null) => {
      target = t;
    },
    initTexture: () => undefined,
    getClearColor: (color: unknown) => color,
    setClearColor: () => undefined,
    getClearAlpha: () => 1,
    setClearAlpha: () => undefined,
    clear: () => undefined,
    compile(object: Mesh) {
      renderer.compiled.push({ name: object.name, target });
    },
    render(object: unknown) {
      draws.push({ object, material: (object as Mesh).material, target });
    },
  };
  return { renderer, draws, asRenderer: renderer as unknown as WebGLRenderer };
}

function setup(settings: AoSettings = QUALITY_PRESETS.medium.gtao) {
  const depth = new DepthTexture(1280, 720);
  const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 8000);
  const pass = new GtaoPass(camera, depth, settings, fullScreenTriangle());
  pass.setSize(1280, 720);
  return { depth, camera, pass, ...stubRenderer() };
}

describe('GTAO', () => {
  it('reads ?ao=0 as off, and nothing else', () => {
    expect(aoParam('?seed=7&ao=0')).toBe(false);
    expect(aoParam('?ao=off')).toBe(false);
    expect(aoParam('?ao=1')).toBeNull();
    expect(aoParam('')).toBeNull();
  });

  it('is on Medium and up only, at the preset’s share of the frame', () => {
    expect(hasAo(QUALITY_PRESETS.low.gtao)).toBe(false);
    for (const preset of ['medium', 'high', 'ultra'] as const) expect(hasAo(QUALITY_PRESETS[preset].gtao), preset).toBe(true);
    expect(aoSize(1281, 721, 0.5)).toEqual({ width: 641, height: 361 });
    expect(aoSize(1280, 720, 1)).toEqual({ width: 1280, height: 720 });
    expect(aoSize(1, 1, 0.5)).toEqual({ width: 1, height: 1 });
  });

  it('reads the HDR target’s depth: no normal pass, no scene re-render, only its two full-screen draws into its own targets', () => {
    const { pass, depth, draws, asRenderer } = setup();
    const gtao = pass.gtao;
    expect(gtao.depthTexture).toBe(depth);
    // No normal texture: normals are rebuilt from depth (NORMAL_VECTOR_TYPE 0), and GTAOPass
    // never made its G-buffer target (the override-material re-render's).
    expect(gtao.normalTexture).toBeUndefined();
    expect(gtao.gtaoMaterial.defines.NORMAL_VECTOR_TYPE).toBe(0);
    expect(gtao.pdMaterial.defines.NORMAL_VECTOR_TYPE).toBe(0);
    expect((gtao as unknown as { normalRenderTarget?: unknown }).normalRenderTarget).toBeUndefined();
    expect(gtao.scene.children).toEqual([]);
    expect(pass.needsSwap).toBe(false);

    const read = { texture: null } as unknown as WebGLRenderTarget;
    pass.render(asRenderer, read, read);
    expect(draws.map((d) => [d.material, d.target])).toEqual([
      [gtao.gtaoMaterial, gtao.gtaoRenderTarget],
      [gtao.pdMaterial, gtao.pdRenderTarget],
    ]);
    for (const draw of draws) expect(draw.object).not.toBeInstanceOf(Scene);
    expect(pass.texture).toBe(gtao.pdRenderTarget.texture);
    expect(pass.targets).toEqual([gtao.gtaoRenderTarget, gtao.pdRenderTarget]);
  });

  it('takes the preset’s settings and the config’s, and draws at its share of the frame', () => {
    const { pass } = setup();
    const gtao = pass.gtao;
    expect([gtao.width, gtao.height]).toEqual([640, 360]);
    expect([gtao.gtaoRenderTarget.width, gtao.pdRenderTarget.height]).toEqual([640, 360]);
    expect(gtao.gtaoMaterial.defines.SAMPLES).toBe(QUALITY_PRESETS.medium.gtao.directions);
    expect(gtao.gtaoMaterial.uniforms.radius?.value).toBe(GTAO.radiusM);
    expect(gtao.gtaoMaterial.uniforms.thickness?.value).toBe(GTAO.thicknessM);
    expect(gtao.pdMaterial.defines.SAMPLES).toBe(GTAO.denoise.samples);
    expect(gtao.pdMaterial.uniforms.radius?.value).toBe(GTAO.denoise.radius);
  });

  it('allocates nothing per frame: the same targets every frame, no shader rebuild, a fixed noise', () => {
    const { pass, draws, asRenderer } = setup();
    const read = { texture: null } as unknown as WebGLRenderTarget;
    pass.render(asRenderer, read, read);
    const gtao = pass.gtao;
    const versions = [gtao.gtaoMaterial.version, gtao.pdMaterial.version];
    const targets = [gtao.gtaoRenderTarget, gtao.pdRenderTarget];
    const noise = [gtao.gtaoMaterial.uniforms.tNoise?.value, gtao.pdMaterial.uniforms.tNoise?.value];
    draws.length = 0;
    for (let i = 0; i < 50; i++) pass.render(asRenderer, read, read);
    expect(draws).toHaveLength(100);
    expect([gtao.gtaoRenderTarget, gtao.pdRenderTarget]).toEqual(targets);
    expect([gtao.gtaoMaterial.version, gtao.pdMaterial.version]).toEqual(versions);
    expect([gtao.gtaoMaterial.uniforms.tNoise?.value, gtao.pdMaterial.uniforms.tNoise?.value]).toEqual(noise);
  });

  it('draws the same AO on every load: its denoise noise is seeded, not from Math.random', () => {
    const random = vi.spyOn(Math, 'random');
    const a = setup().pass.gtao.pdNoiseTexture;
    random.mockReturnValue(0.123);
    const b = setup().pass.gtao.pdNoiseTexture;
    random.mockRestore();
    expect(b.image.data).toEqual(a.image.data);
    expect(a.image.width).toBe(64);
    // Not a flat field: it rotates the denoise's samples pixel to pixel.
    expect(new Set(a.image.data as Uint8Array).size).toBeGreaterThan(64);
  });

  it('is reconfigured in place: a new resolution resizes its targets, new samples rebuild only the GTAO shader', () => {
    const { pass } = setup(QUALITY_PRESETS.high.gtao);
    const gtao = pass.gtao;
    const targets = [gtao.gtaoRenderTarget, gtao.pdRenderTarget];
    const version = gtao.gtaoMaterial.version;
    const pdVersion = gtao.pdMaterial.version;
    pass.configure(QUALITY_PRESETS.high.gtao);
    expect(gtao.gtaoMaterial.version).toBe(version);

    const full = { resolution: 1, directions: 16 };
    pass.configure(full);
    expect(pass.aoSettings).toEqual(full);
    expect([gtao.gtaoRenderTarget, gtao.pdRenderTarget]).toEqual(targets);
    expect([gtao.gtaoRenderTarget.width, gtao.gtaoRenderTarget.height]).toEqual([1280, 720]);
    expect(gtao.gtaoMaterial.defines.SAMPLES).toBe(full.directions);
    expect(gtao.gtaoMaterial.version).toBeGreaterThan(version);
    expect(gtao.pdMaterial.version).toBe(pdVersion);

    // A frame resize resizes the targets at the resolution in force, and only on a change.
    let disposals = 0;
    gtao.gtaoRenderTarget.addEventListener('dispose', () => disposals++);
    pass.setSize(1280, 720);
    expect(disposals).toBe(0);
    pass.setSize(800, 450);
    expect([gtao.gtaoRenderTarget.width, gtao.gtaoRenderTarget.height]).toEqual([800, 450]);
  });

  it('compiles its two programs for its targets, and allocates both targets there', () => {
    const { pass, renderer, asRenderer, camera } = setup();
    const bound: unknown[] = [];
    const setRenderTarget = renderer.setRenderTarget;
    renderer.setRenderTarget = (t) => {
      bound.push(t);
      setRenderTarget(t);
    };
    pass.compile(asRenderer, camera);
    expect(renderer.compiled).toEqual([
      { name: 'gtao', target: pass.gtao.gtaoRenderTarget },
      { name: 'gtao-denoise', target: pass.gtao.gtaoRenderTarget },
    ]);
    expect(bound).toContain(pass.gtao.gtaoRenderTarget);
    expect(bound).toContain(pass.gtao.pdRenderTarget);
    expect(renderer.getRenderTarget()).toBeNull();
  });

  it('frees its targets, noise textures and every material it draws with on dispose', () => {
    const { pass } = setup();
    const gtao = pass.gtao;
    const freed: string[] = [];
    const watch = (name: string, thing: { addEventListener(type: 'dispose', fn: () => void): void }) =>
      thing.addEventListener('dispose', () => freed.push(name));
    watch('gtao target', gtao.gtaoRenderTarget);
    watch('denoise target', gtao.pdRenderTarget);
    watch('gtao noise', gtao.gtaoNoiseTexture);
    watch('denoise noise', gtao.pdNoiseTexture);
    watch('gtao material', gtao.gtaoMaterial);
    watch('denoise material', gtao.pdMaterial);
    pass.dispose();
    expect(freed.sort()).toEqual(['denoise material', 'denoise noise', 'denoise target', 'gtao material', 'gtao noise', 'gtao target']);
  });
});

describe('three’s GTAO shaders, adapted', () => {
  it('rewrites three’s GTAO shader: the pixel, its horizon samples and their guard', () => {
    const source = adaptGtaoShader(GTAOShader.fragmentShader, 'gtao');
    expect(source).toContain('vec2 snapToDepthTexel(');
    const main = source.slice(source.indexOf('void main() {'));
    expect(main).toContain('vec2 aoUv = snapToDepthTexel(vUv);');
    // After that line, main reads only the snapped UV.
    expect(main.split('vec2 aoUv = snapToDepthTexel(vUv);')[1]).not.toMatch(/\bvUv\b/);
    expect(source).toContain('vec2 sampleUv = snapToDepthTexel(sampleClipPos.xy / sampleClipPos.w * 0.5 + 0.5);');
    // The pixel's own texel is known by its place: its distance is not exactly 0 where the GPU rounds one point two ways (#71).
    expect(source.match(/depthTexel\(sampleSceneUvDepth\.xy\) != depthTexel\(aoUv\)/g)).toHaveLength(2);
    expect(source).not.toMatch(/dot\(viewDelta, viewDelta\)/);
  });

  it('rewrites three’s denoise shader: the pixel and its neighbours, weighed by the pixel’s plane', () => {
    const source = adaptGtaoShader(PoissonDenoiseShader.fragmentShader, 'denoise');
    const main = source.slice(source.indexOf('void main() {'));
    expect(main).toContain('vec2 aoUv = snapToDepthTexel(vUv);');
    expect(main).toContain('vec2 sampleUv = snapToDepthTexel(aoUv + offset);');
    expect(source).toContain('vec3 sampleNormal = viewNormal;');
    expect(source).not.toContain('getViewNormal(sampleUv)');
    expect(main.split('vec2 aoUv = snapToDepthTexel(vUv);')[1]).not.toMatch(/\bvUv\b/);
  });

  it('ends both at once beyond the distance the final pass composites AO to', () => {
    for (const [shader, kind] of [
      [GTAOShader.fragmentShader, 'gtao'],
      [PoissonDenoiseShader.fragmentShader, 'denoise'],
    ] as const) {
      const main = adaptGtaoShader(shader, kind).split('void main() {').at(-1)!;
      const early = main.indexOf('if (-getViewPosition(aoUv, depth).z >= AO_MAX_DISTANCE) { gl_FragColor = vec4(1.0); return; }');
      // Right after the depth read, before any normal or sample.
      expect(early).toBeGreaterThan(main.indexOf('float depth = getDepth(aoUv.xy);'));
      expect(early).toBeLessThan(main.indexOf('getViewNormal('));
    }
  });

  it('refuses a shader it does not know, rather than draw it unsnapped', () => {
    expect(() => adaptGtaoShader('void main() { gl_FragColor = vec4(1.0); }', 'gtao')).toThrow(/review adaptGtaoShader/);
  });

  it('refuses a shader with one of its anchors missing, or found more times than it knows', () => {
    // The denoise's anchors are not the GTAO's: each kind misses some of the other's.
    expect(() => adaptGtaoShader(GTAOShader.fragmentShader, 'denoise')).toThrow(/denoise shader changed .*found 0 times, not 1/);
    expect(() => adaptGtaoShader(PoissonDenoiseShader.fragmentShader, 'gtao')).toThrow(/gtao shader changed .*found 0 times, not 1/);
    // A third horizon guard: two are known.
    const extra = GTAOShader.fragmentShader.replace('void main() {', 'void unused(vec3 viewDelta, float thickness) { if (abs(viewDelta.z) < thickness) {} }\nvoid main() {');
    expect(() => adaptGtaoShader(extra, 'gtao')).toThrow(/found 3 times, not 2/);
  });

  it('is what the pass draws with', () => {
    const { pass } = setup();
    expect(pass.gtao.gtaoMaterial.fragmentShader).toBe(adaptGtaoShader(GTAOShader.fragmentShader, 'gtao'));
    expect(pass.gtao.pdMaterial.fragmentShader).toBe(adaptGtaoShader(PoissonDenoiseShader.fragmentShader, 'denoise'));
    expect(pass.gtao.gtaoMaterial.defines.AO_MAX_DISTANCE).toBe(AO_MAX_DISTANCE_M.toFixed(1));
    expect(pass.gtao.pdMaterial.defines.AO_MAX_DISTANCE).toBe(AO_MAX_DISTANCE_M.toFixed(1));
  });
});
