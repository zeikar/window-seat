import {
  BoxGeometry,
  Color,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  ShaderMaterial,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CARRIAGE_WALL_LATERAL } from '../../config';
import type { Carriage } from '../Carriage';
import { createToonMaterial, type Look } from '../toon';
import { hifiParam } from './flag';
import { INTERIOR_UNIFORMS } from './materials';

// SPIKE: the commuter car's lighting in the hifi look. A floor and a ceiling the base model
// does not have, two continuous ceiling light covers (emissive, so they bloom; the light they
// give is the line-light term in the interior materials), and window glass with a faint
// Fresnel reflection of the lit car.

const HALF_LENGTH = 6;
const W = CARRIAGE_WALL_LATERAL;

export function addInteriorLighting(carriage: Carriage, look: Look): void {
  const lit = { light: carriage.light, lightColors: carriage.lightColors };
  const y = INTERIOR_UNIFORMS.uStripY.value;
  const zs = [INTERIOR_UNIFORMS.uStripZ.value.x, INTERIOR_UNIFORMS.uStripZ.value.y];

  // Floor: speckled vinyl, warm grey, a little glossy (it shows the strips).
  const floor = new Mesh(new PlaneGeometry(HALF_LENGTH * 2, W * 2), createToonMaterial(look, { ...lit, color: 0xb9b2a6, surface: 'floor' }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.001;
  floor.name = 'carriage-floor';

  // Ceiling: white panels, a shallow cove down to the wall tops, the light covers' housings.
  const flat = new PlaneGeometry(HALF_LENGTH * 2, W * 2 - 0.5);
  flat.rotateX(Math.PI / 2);
  flat.translate(0, 2.62, 0);
  const coves = [-1, 1].map((side) => {
    const g = new PlaneGeometry(HALF_LENGTH * 2, Math.hypot(0.25, 0.08));
    g.rotateX(Math.PI / 2 + side * Math.atan2(0.08, 0.25));
    g.translate(0, 2.58, side * (W - 0.125));
    return g;
  });
  const housings = zs.map((z) => {
    const g = new BoxGeometry(HALF_LENGTH * 2, 0.1, 0.26);
    g.translate(0, y + 0.07, z);
    return g;
  });
  const ceiling = new Mesh(
    mergeGeometries([flat, ...coves, ...housings].map((g) => (g.index ? g.toNonIndexed() : g))),
    createToonMaterial(look, { ...lit, color: 0xf0f0ed, surface: 'ceiling' }),
  );
  ceiling.name = 'carriage-ceiling';

  // The light covers: opal acrylic, emissive well above 1 so bloom picks them up softly.
  const strips = mergeGeometries(
    zs.flatMap((z) => {
      const parts = [];
      // Segments with thin joints, as real covers are.
      for (let x = -HALF_LENGTH; x < HALF_LENGTH; x += 1.25) {
        const g = new BoxGeometry(1.2, 0.03, 0.17);
        g.translate(x + 0.625, y, z);
        parts.push(g.toNonIndexed());
      }
      return parts;
    }),
  );
  const stripMaterial = new MeshBasicMaterial({
    color: new Color(0.93, 0.97, 1.0).multiplyScalar(hifiParam('hifiStripGlow', 5)),
  });
  stripMaterial.name = 'hifi-strip';
  const stripMesh = new Mesh(strips, stripMaterial);
  stripMesh.name = 'carriage-light-strips';

  carriage.interior.add(floor, ceiling, stripMesh);

  carriage.glass.material = createGlassMaterial();
}

const GLASS_VERTEX = /* glsl */ `
varying vec3 vRig;
varying vec3 vCamRig;
void main() {
  vRig = position;
  vCamRig = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const GLASS_FRAGMENT = /* glsl */ `
uniform float uStripY;
uniform vec2 uStripZ;
uniform vec3 uStripColor;
uniform vec3 uTint;
uniform float uTintOpacity;
uniform float uReflect;
varying vec3 vRig;
varying vec3 vCamRig;
void main() {
  // The window faces +z (into the car). Reflect the view off it and see what of the lit car
  // the reflected ray meets: the ceiling strips, the lit ceiling, the car's far side.
  vec3 v = normalize(vRig - vCamRig);
  vec3 r = reflect(v, vec3(0.0, 0.0, 1.0));
  float cosT = abs(v.z);
  float F = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);
  vec3 refl = vec3(0.06, 0.06, 0.055);
  if (r.y > 0.0) {
    float s = (uStripY - vRig.y) / r.y;
    vec3 h = vRig + r * s;
    float ceilingLit = smoothstep(2.9, 0.4, abs(h.z));
    refl = mix(refl, vec3(0.3, 0.3, 0.3), ceilingLit * step(0.0, s));
    float strip = 0.0;
    for (int i = 0; i < 2; i++) {
      float zc = i == 0 ? uStripZ.x : uStripZ.y;
      float w = 0.09 + 0.002 * s;
      strip = max(strip, 1.0 - smoothstep(w * 0.6, w, abs(h.z - zc)));
    }
    refl += uStripColor * 2.5 * strip * step(0.0, s);
  }
  float a = clamp(uTintOpacity + F * uReflect, 0.0, 1.0);
  vec3 col = mix(uTint, refl, F * uReflect / max(a, 1e-3));
  gl_FragColor = vec4(col, a);
}
`;

function createGlassMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    name: 'hifi-glass',
    uniforms: {
      uStripY: INTERIOR_UNIFORMS.uStripY,
      uStripZ: INTERIOR_UNIFORMS.uStripZ,
      uStripColor: INTERIOR_UNIFORMS.uStripColor,
      uTint: { value: new Color(0x9fc4d0) },
      uTintOpacity: { value: hifiParam('hifiGlassTint', 0.02) },
      uReflect: { value: hifiParam('hifiGlassReflect', 0.8) },
    },
    vertexShader: GLASS_VERTEX,
    fragmentShader: GLASS_FRAGMENT,
    transparent: true,
    depthWrite: false,
  });
}
