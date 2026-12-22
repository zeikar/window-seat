import { DepthTexture, HalfFloatType, type Mesh, PerspectiveCamera, type ShaderMaterial, Vector2, Vector3, type WebGLRenderer, WebGLRenderTarget } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_FOV_DEG, CAMERA_VIEW_SHIFT, QUALITY_PRESETS, SHAFTS } from '../../config';
import { GOLDEN_HOUR } from '../../palette';
import { fullScreenTriangle } from './FinalPass';
import { hasShafts, type Projection, ShaftsPass, shaftSize, shaftsParam, sunOnScreen, type SunOnScreen } from './shafts';

const DEG = Math.PI / 180;

/** The direction towards the sun (Atmosphere's convention: azimuth from −z towards +x). */
function sunDirection(azimuthDeg: number, elevationDeg: number, out = new Vector3()): Vector3 {
  const az = azimuthDeg * DEG;
  const el = elevationDeg * DEG;
  return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}

/** The carriage's camera: its field of view and lens shift (Carriage.ts), level, at the origin. */
function carriageCamera(aspect = 16 / 9): PerspectiveCamera {
  const camera = new PerspectiveCamera(CAMERA_FOV_DEG, aspect, 0.1, 8000);
  camera.setViewOffset(1, 1, 0, CAMERA_VIEW_SHIFT, 1, 1);
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
}

function projectionOf(camera: PerspectiveCamera): Projection {
  const e = camera.projectionMatrix.elements;
  return { scaleX: e[0]!, scaleY: e[5]!, shiftX: e[8]!, shiftY: e[9]! };
}

function sunAt(azimuthDeg: number, elevationDeg: number, camera = carriageCamera()): SunOnScreen {
  return sunOnScreen(sunDirection(azimuthDeg, elevationDeg), elevationDeg, projectionOf(camera), { uv: new Vector2(), outsideDeg: 0, weight: 0 });
}

describe('sun shafts: the sun on screen', () => {
  it('projects the sun in frame exactly where the camera draws it, lens shift and all', () => {
    const camera = carriageCamera();
    const sun = sunAt(20, 12, camera);
    const point = sunDirection(20, 12).multiplyScalar(1000).project(camera);
    expect(sun.uv.x).toBeCloseTo(point.x * 0.5 + 0.5, 6);
    expect(sun.uv.y).toBeCloseTo(point.y * 0.5 + 0.5, 6);
    expect(sun.outsideDeg).toBe(0);
    // In frame, bloom spreads its glow: the shafts at their in-frame share.
    expect(sun.weight).toBeCloseTo(SHAFTS.inFrame, 6);
  });

  it('finds the default sun about 20° beyond the right edge (PLAN §6), its shafts drawn at part strength from off frame right', () => {
    const sun = sunAt(GOLDEN_HOUR.sunAzimuthDeg, GOLDEN_HOUR.sunElevationDeg);
    expect(sun.outsideDeg).toBeGreaterThan(18);
    expect(sun.outsideDeg).toBeLessThan(23);
    expect(sun.uv.x).toBeGreaterThan(1);
    expect(sun.uv.y).toBeGreaterThan(0);
    expect(sun.uv.y).toBeLessThan(1.1);
    expect(sun.weight).toBeGreaterThan(0.3);
    expect(sun.weight).toBeLessThan(0.7);
    // On the widest windows the plan streams for (3.7:1), the sun is just beyond the edge, where
    // the shafts rise from their in-frame share.
    const wide = sunAt(GOLDEN_HOUR.sunAzimuthDeg, GOLDEN_HOUR.sunElevationDeg, carriageCamera(3.7));
    expect(wide.outsideDeg).toBeLessThan(SHAFTS.fadeStartDeg);
    expect(wide.weight).toBeGreaterThan(SHAFTS.inFrame);
    expect(wide.weight).toBeLessThan(1);
  });

  it('rises from its in-frame share to full just beyond the edge, fades out over the margin, and draws nothing past it, behind the camera, or with the sun down', () => {
    // Turning the sun out of the frame to the right: up to full strength fadeStartDeg beyond
    // the edge, then down.
    let peak = 0;
    let last = sunAt(20, 12);
    for (let az = 21; az <= 90; az += 1) {
      const now = sunAt(az, 12);
      if (now.outsideDeg <= SHAFTS.fadeStartDeg) expect(now.weight, `${az}°`).toBeGreaterThanOrEqual(last.weight);
      if (last.outsideDeg >= SHAFTS.fadeStartDeg) expect(now.weight, `${az}°`).toBeLessThanOrEqual(last.weight);
      peak = Math.max(peak, now.weight);
      last = now;
    }
    expect(peak).toBeCloseTo(1, 2);
    const pastMargin = sunAt(80, 12);
    expect(pastMargin.outsideDeg).toBeGreaterThan(SHAFTS.marginDeg);
    expect(pastMargin.weight).toBe(0);
    expect(sunAt(120, 12).weight).toBe(0);
    expect(sunAt(-120, 30).weight).toBe(0);
    expect(sunAt(20, -5).weight).toBe(0);
    expect(sunAt(20, 0).weight).toBe(0);
    // It fades in over the sun's first degrees above the horizon.
    expect(sunAt(20, SHAFTS.horizonFadeDeg / 2).weight).toBeGreaterThan(0);
    expect(sunAt(20, SHAFTS.horizonFadeDeg / 2).weight).toBeLessThan(1);
  });
});

/** A renderer stand-in that records every draw: its mesh's name and its target. */
function stubRenderer() {
  const draws: { name: string; target: WebGLRenderTarget | null }[] = [];
  let target: WebGLRenderTarget | null = null;
  const renderer = {
    autoClear: true,
    compiled: [] as { name: string; target: WebGLRenderTarget | null }[],
    getRenderTarget: () => target,
    setRenderTarget: (t: WebGLRenderTarget | null) => {
      target = t;
    },
    compile(object: Mesh) {
      renderer.compiled.push({ name: object.name, target });
    },
    render(object: Mesh) {
      draws.push({ name: object.name, target });
    },
  };
  return { renderer, draws, asRenderer: renderer as unknown as WebGLRenderer };
}

function setup(settings = QUALITY_PRESETS.high.shafts) {
  const camera = carriageCamera();
  const sun = sunDirection(GOLDEN_HOUR.sunAzimuthDeg, GOLDEN_HOUR.sunElevationDeg);
  const depth = new DepthTexture(1280, 720);
  const pass = new ShaftsPass(camera, depth, sun, settings, fullScreenTriangle());
  pass.setSize(1280, 720);
  const scene = new WebGLRenderTarget(1280, 720, { type: HalfFloatType });
  return { camera, sun, depth, pass, scene, ...stubRenderer() };
}

describe('sun shafts: the pass', () => {
  it('reads ?shafts=0 as off; is on High and up only, at a quarter and half the frame, 32 and 48 taps', () => {
    expect(shaftsParam('?shafts=0')).toBe(false);
    expect(shaftsParam('?shafts=1')).toBeNull();
    expect((['low', 'medium', 'high', 'ultra'] as const).map((p) => hasShafts(QUALITY_PRESETS[p].shafts))).toEqual([false, false, true, true]);
    expect(shaftSize(1280, 720, 0.25)).toEqual({ width: 320, height: 180 });
    expect(shaftSize(1281, 721, 0.5)).toEqual({ width: 641, height: 361 });
  });

  it('draws the mask then the blur into its own two targets at its share of the frame, reading the scene and its depth', () => {
    const { pass, scene, depth, draws, asRenderer, renderer } = setup();
    const [mask, blur] = pass.targets;
    expect([mask!.width, mask!.height]).toEqual([320, 180]);
    pass.render(asRenderer, scene, scene);
    expect(draws).toEqual([
      { name: 'shafts-mask', target: mask },
      { name: 'shafts-blur', target: blur },
    ]);
    const maskMaterial = (pass as unknown as { maskMaterial: ShaderMaterial }).maskMaterial;
    expect(maskMaterial.uniforms.tDiffuse?.value).toBe(scene.texture);
    expect(maskMaterial.uniforms.tDepth?.value).toBe(depth);
    expect(pass.texture).toBe(blur!.texture);
    expect(pass.drawn).toBe(true);
    expect(pass.weight).toBeGreaterThan(0.3);
    expect(pass.sunState.uv.x).toBeGreaterThan(1);
    expect(renderer.autoClear).toBe(true);
  });

  it('draws nothing, and weighs nothing, once the sun moves below the horizon; and draws again when it rises', () => {
    const { pass, scene, sun, draws, asRenderer } = setup();
    sunDirection(GOLDEN_HOUR.sunAzimuthDeg, -5, sun);
    pass.render(asRenderer, scene, scene);
    expect(draws).toEqual([]);
    expect(pass.drawn).toBe(false);
    expect(pass.weight).toBe(0);
    sunDirection(20, 12, sun);
    pass.render(asRenderer, scene, scene);
    expect(draws).toHaveLength(2);
    expect(pass.weight).toBeCloseTo(SHAFTS.inFrame, 6);
  });

  it('follows the camera’s sway: a roll moves the sun’s place', () => {
    const { pass, scene, camera, asRenderer } = setup();
    pass.render(asRenderer, scene, scene);
    const level = pass.sunState.uv.clone();
    camera.rotation.z = 0.01;
    camera.updateMatrixWorld();
    pass.render(asRenderer, scene, scene);
    expect(pass.sunState.uv.distanceTo(level)).toBeGreaterThan(0.005);
  });

  it('allocates nothing per frame, and is reconfigured in place: a new resolution resizes, new taps rebuild only the blur', () => {
    const { pass, scene, draws, asRenderer } = setup();
    const targets = [...pass.targets];
    const blur = (pass as unknown as { blurMaterial: ShaderMaterial }).blurMaterial;
    const version = blur.version;
    for (let i = 0; i < 50; i++) pass.render(asRenderer, scene, scene);
    expect(draws).toHaveLength(100);
    expect(pass.targets).toEqual(targets);
    expect(blur.version).toBe(version);
    pass.configure(QUALITY_PRESETS.ultra.shafts);
    expect(pass.targets).toEqual(targets);
    expect([targets[0]!.width, targets[0]!.height]).toEqual([640, 360]);
    expect(blur.defines.TAPS).toBe('48');
    expect(blur.version).toBeGreaterThan(version);
  });

  it('compiles both programs for its targets and allocates both there; frees them on dispose', () => {
    const { pass, renderer, asRenderer } = setup();
    pass.compile(asRenderer);
    expect(renderer.compiled.map((c) => c.name)).toEqual(['shafts-mask', 'shafts-blur']);
    expect(renderer.getRenderTarget()).toBeNull();
    const freed: string[] = [];
    for (const target of pass.targets) target.addEventListener('dispose', () => freed.push(target.texture.name));
    pass.dispose();
    expect(freed).toEqual(['shafts-mask', 'shafts']);
  });
});
