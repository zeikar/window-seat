import {
  AgXToneMapping,
  ACESFilmicToneMapping,
  Box3,
  Color,
  DirectionalLight,
  HalfFloatType,
  HemisphereLight,
  Matrix4,
  Mesh,
  NeutralToneMapping,
  PCFShadowMap,
  PMREMGenerator,
  Scene,
  ShaderChunk,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type Object3D,
  type PerspectiveCamera,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { CAMERA_HEIGHT } from '../../config';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { PlaneGeometry, MeshBasicMaterial, DataTexture } from 'three';
import { REFLECTION_UNIFORMS } from './materials';
import { hifiOn, hifiParam } from './flag';
import { createHifiSkyMaterial, setLightsChunk } from './materials';
import { HIFI_CLOUDS_GLSL, HIFI_UNIFORMS } from './shaderlib';

// SPIKE: lights, shadows, environment and post for the hifi look.

const DEG = Math.PI / 180;

export interface HifiPipeline {
  render(): void;
  setSize(width: number, height: number, pixelRatio: number): void;
  readonly composer: EffectComposer | null;
  readonly sun: DirectionalLight;
}

/** Sun direction of the hifi look (world, towards the sun). */
export function hifiSunDirection(target: Vector3): Vector3 {
  const el = hifiParam('hifiSunEl', 12) * DEG;
  const az = hifiParam('hifiSunAz', 60) * DEG;
  return target.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
}

/** Call before any hifi material compiles. */
export function prepareHifi(): void {
  setLightsChunk(ShaderChunk.lights_physical_pars_fragment);
  hifiSunDirection(HIFI_UNIFORMS.uHSunDir.value);
  // Radiance scale of the sun as the sky model sees it (multiplied by the extinction there).
  HIFI_UNIFORMS.uHSunColor.value.setRGB(1.0, 0.97, 0.92).multiplyScalar(hifiParam('hifiSunSky', 1.4));
}

/** Colour grade + vignette, in display space after tone mapping. */
const GradeShader = {
  name: 'HifiGrade',
  uniforms: {
    tDiffuse: { value: null as Texture | null },
    uVignette: { value: hifiParam('hifiVignette', 0.28) },
    uSaturation: { value: hifiParam('hifiSat', 1.12) },
    uLift: { value: new Color(0.012, 0.008, 0.03) },
    uGain: { value: new Color(1.02, 1.0, 0.97) },
    uResolution: { value: new Vector2(1, 1) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uSaturation;
    uniform vec3 uLift;
    uniform vec3 uGain;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec3 col = c.rgb;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSaturation);
      // Split tone: cool lifted shadows, warm highlights.
      col = col * uGain + uLift * (1.0 - l);
      vec2 q = vUv - 0.5;
      float v = 1.0 - uVignette * smoothstep(0.25, 0.85, dot(q, q) * 2.2);
      col *= v;
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a);
    }`,
};

export function createHifiPipeline(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: PerspectiveCamera,
): HifiPipeline {
  const toneMap = hifiParam('hifiTone', 2);
  renderer.toneMapping = toneMap === 0 ? ACESFilmicToneMapping : toneMap === 1 ? AgXToneMapping : NeutralToneMapping;
  renderer.toneMappingExposure = hifiParam('hifiExposure', 0.4);

  // The sun.
  const sunDir = HIFI_UNIFORMS.uHSunDir.value;
  const sun = new DirectionalLight(new Color(1.0, 0.78, 0.55), hifiParam('hifiSun', 3.8));
  sun.name = 'hifi-sun';
  if (hifiOn('shadow')) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    sun.castShadow = true;
    const size = hifiParam('hifiShadowSize', 4096);
    sun.shadow.mapSize.set(size, size);
    sun.shadow.radius = hifiParam('hifiShadowRadius', 2.5);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    // Fit the shadow camera to the near and middle bands in view (and what stands beyond them
    // casting long low-sun shadows into them).
    const groundY = -CAMERA_HEIGHT;
    const box = new Box3(new Vector3(-150, groundY - 2, -260), new Vector3(150, groundY + 30, 4));
    const centre = box.getCenter(new Vector3());
    sun.position.copy(centre).addScaledVector(sunDir, 600);
    sun.target.position.copy(centre);
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();
    const view = new Matrix4().lookAt(sun.position, centre, new Vector3(0, 1, 0));
    view.setPosition(sun.position);
    const inv = view.clone().invert();
    const lsBox = new Box3();
    const p = new Vector3();
    for (let i = 0; i < 8; i++) {
      p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(inv);
      lsBox.expandByPoint(p);
    }
    const cam = sun.shadow.camera;
    cam.left = lsBox.min.x;
    cam.right = lsBox.max.x;
    cam.bottom = lsBox.min.y;
    cam.top = lsBox.max.y;
    cam.near = Math.max(1, -lsBox.max.z - 50);
    cam.far = -lsBox.min.z + 50;
    cam.updateProjectionMatrix();
  } else {
    sun.position.copy(sunDir).multiplyScalar(600);
  }
  scene.add(sun, sun.target);

  // Layers: 0 everything, 1 shadow-only casters (shadow camera only), 2 seen by the eye but
  // not by the mirror (ground, carriage).
  sun.shadow.camera.layers.enable(1);
  camera.layers.enable(2);

  // Planar reflection of the ground plane, for the paddy water.
  if (hifiOn('reflect')) {
    const size = renderer.getDrawingBufferSize(new Vector2());
    const scale = hifiParam('hifiReflScale', 0.5);
    const reflector = new Reflector(new PlaneGeometry(6000, 6000), {
      textureWidth: Math.round(size.x * scale),
      textureHeight: Math.round(size.y * scale),
      clipBias: 0.003,
      multisample: 0,
    });
    reflector.rotation.x = -Math.PI / 2;
    reflector.position.y = -CAMERA_HEIGHT + 0.02;
    reflector.renderOrder = -1000;
    reflector.frustumCulled = false;
    reflector.layers.set(2);
    const own = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    own.name = 'hifi-reflector';
    const update = reflector.onBeforeRender;
    const tm = (reflector.material as unknown as { uniforms: { textureMatrix: { value: Matrix4 } } }).uniforms.textureMatrix.value;
    const inv = new Matrix4();
    const dummy = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    dummy.needsUpdate = true;
    reflector.onBeforeRender = (r, s, c, g, m, gr) => {
      // Only for the eye's pass (not GTAO's normal pass: it would swap materials).
      if (c !== camera || s.overrideMaterial) return;
      // Anything still sampling the mirror while it is drawn gets a stand-in (no feedback loop).
      REFLECTION_UNIFORMS.uRefl.value = dummy;
      REFLECTION_UNIFORMS.uReflOn.value = 0;
      update.call(reflector, r, s, c, g, m, gr);
      REFLECTION_UNIFORMS.uRefl.value = reflector.getRenderTarget().texture;
      REFLECTION_UNIFORMS.uReflOn.value = 1;
      const rc = reflector.getReflectionCamera(c);
      rc.layers.set(0);
      inv.copy(reflector.matrixWorld).invert();
      REFLECTION_UNIFORMS.uReflMat.value.multiplyMatrices(tm, inv);
    };
    REFLECTION_UNIFORMS.uRefl.value = reflector.getRenderTarget().texture;
    REFLECTION_UNIFORMS.uReflOn.value = 1;
    reflector.material = own;
    scene.add(reflector);
  }

  // Sky fill: a little hemisphere light on top of the PMREM sky (which does the real work).
  const hemi = new HemisphereLight(0x8fa6ff, 0x6b5a3a, hifiParam('hifiHemi', 0.25));
  scene.add(hemi);

  // Environment: the sky (with its clouds) baked to a PMREM once.
  if (hifiOn('env')) {
    const envScene = new Scene();
    const envSky = new Mesh(new SphereGeometry(50, 64, 32), createHifiSkyMaterial(HIFI_CLOUDS_GLSL, true));
    envScene.add(envSky);
    const pmrem = new PMREMGenerator(renderer);
    const env = pmrem.fromScene(envScene, 0, 0.1, 100).texture;
    scene.environment = env;
    scene.environmentIntensity = hifiParam('hifiEnv', 1.0);
    pmrem.dispose();
  }

  // Post.
  let composer: EffectComposer | null = null;
  let gtao: GTAOPass | null = null;
  let bloom: UnrealBloomPass | null = null;
  let grade: ShaderPass | null = null;
  let smaa: SMAAPass | null = null;
  if (hifiOn('post')) {
    const size = renderer.getDrawingBufferSize(new Vector2());
    const target = new WebGLRenderTarget(size.x, size.y, {
      type: HalfFloatType,
      samples: hifiOn('msaa') ? 4 : 0,
    });
    composer = new EffectComposer(renderer, target);
    composer.addPass(new RenderPass(scene, camera));
    if (hifiOn('ao')) {
      gtao = new GTAOPass(scene, camera, size.x, size.y);
      gtao.updateGtaoMaterial({
        radius: hifiParam('hifiAoRadius', 0.9),
        distanceExponent: 2,
        thickness: hifiParam('hifiAoThickness', 2.0),
        scale: hifiParam('hifiAoScale', 1.0),
        samples: 12,
        distanceFallOff: 1,
      });
      gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 8 });
      gtao.blendIntensity = hifiParam('hifiAo', 0.85);
      composer.addPass(gtao);
    }
    if (hifiOn('bloom')) {
      bloom = new UnrealBloomPass(
        new Vector2(size.x, size.y),
        hifiParam('hifiBloom', 0.18),
        hifiParam('hifiBloomRadius', 0.6),
        hifiParam('hifiBloomThreshold', 5.0),
      );
      composer.addPass(bloom);
    }
    composer.addPass(new OutputPass());
    if (hifiOn('grade')) {
      grade = new ShaderPass(GradeShader);
      composer.addPass(grade);
    }
    if (hifiOn('smaa')) {
      smaa = new SMAAPass();
      composer.addPass(smaa);
    }
  }

  return {
    composer,
    sun,
    render() {
      if (composer) composer.render();
      else renderer.render(scene, camera);
    },
    setSize(width: number, height: number, pixelRatio: number) {
      if (!composer) return;
      composer.setPixelRatio(pixelRatio);
      composer.setSize(width, height);
      gtao?.setSize(width * pixelRatio, height * pixelRatio);
    },
  };
}

/**
 * Cast and receive shadows on every lit mesh under `root` (not outlines, the sky or glass).
 * Pools are fixed-size and made up front, so once is enough.
 */
export function enableShadows(root: Object3D, cast: boolean): void {
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const name = (Array.isArray(mesh.material) ? mesh.material[0]?.name : mesh.material.name) ?? '';
    if (name.startsWith('toon-outline') || name.startsWith('sky') || name.startsWith('hifi-sky') || name.includes('glass')) return;
    if (name === 'hifi-ridge') return;
    mesh.receiveShadow = true;
    mesh.castShadow = cast && !/ground|embankment|plain|paddies/.test(mesh.name);
  });
}
