import {
  CustomBlending,
  type Mesh,
  NoBlending,
  NormalBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PerspectiveCamera,
  type ShaderMaterial,
  SrcAlphaFactor,
  ZeroFactor,
} from 'three';
import { describe, expect, it } from 'vitest';
import {
  CAMERA_FOV_DEG,
  CAMERA_NEAR_M,
  POLE_HEIGHT,
  POLE_INSULATOR_HEIGHT,
  WIRE_ATTACH_HEIGHTS,
  WIRE_OFFSETS,
  WIRE_RADII,
  WIRE_SEGMENTS,
} from '../config';
import { GOLDEN_HOUR } from '../palette';
import { generateChunk } from '../world/generate';
import { POLE_FITTING_KINDS } from '../world/poles';
import { keptWireSpans, poleKept } from '../world/wires';
import { inwardTriangles } from '../testing/winding';
import { getBakedTextures } from './bake';
import { Carriage } from './Carriage';
import { createChunkKit, NearSlot } from './ChunkBuilder';
import { Sky } from './Sky';
import { setOutlineViewport, wireCoverage } from './surface';
import { createLook } from './toon';
import { DEFAULT_REFLECTION_MODE, GlassReflection, type ReflectionRenderer } from './tunnelGlass';

const look = createLook(GOLDEN_HOUR);
const kit = createChunkKit(look, getBakedTextures());

/** A renderer that draws nothing, for the glass's reflection to be made with. */
const idle = {
  compile: () => undefined,
  render: () => undefined,
  setRenderTarget: () => undefined,
  getRenderTarget: () => null,
  getClearColor: (c: unknown) => c,
  setClearColor: () => undefined,
  getClearAlpha: () => 1,
} as unknown as ReflectionRenderer;

describe('pole fittings', () => {
  it('are one mesh a kind, on the poles that carry them, thinned with the poles', () => {
    const slot = new NearSlot(kit);
    for (let index = 0; index < 20; index++) {
      const chunk = generateChunk(7, index);
      for (const density of [1, 0.5]) {
        slot.build(chunk, density);
        for (const kind of POLE_FITTING_KINDS) {
          const mesh = slot.fittings.meshes[kind];
          const wanted = chunk.near.poleFittings.filter((f) => f.kind === kind && poleKept(f.pole, density));
          expect(mesh.visible ? mesh.count : 0, `${kind} of chunk ${index} at ${density}`).toBe(wanted.length);
          wanted.forEach((f, i) => {
            const m = mesh.instanceMatrix.array;
            expect([m[i * 16 + 12], m[i * 16 + 14], m[i * 16]]).toEqual([Math.fround(f.x), -f.lateral, 1]);
          });
        }
        expect(slot.fittings.meshes.hardware.count).toBe(slot.poles.count);
      }
    }
    slot.dispose();
  });

  it('face out, and hold every wire where it is attached: on an insulator, or clamped to the shaft', () => {
    for (const g of [kit.poleGeometry, kit.fenceGeometry, ...Object.values(kit.fittingGeometries)]) {
      expect(inwardTriangles(g)).toBe(0);
    }
    const near = (g: typeof kit.poleGeometry, height: number, z: number, within: number): boolean => {
      const pos = g.getAttribute('position');
      for (let i = 0; i < pos.count; i++) if (Math.hypot(pos.getY(i) - height, pos.getZ(i) - z) < within) return true;
      return false;
    };
    WIRE_ATTACH_HEIGHTS.forEach((height, w) => {
      const z = -(WIRE_OFFSETS[w] ?? 0);
      expect(height).toBeLessThan(POLE_HEIGHT);
      if (w === WIRE_ATTACH_HEIGHTS.length - 1) return expect(near(kit.fittingGeometries['cable-box'], height, z, 0.1)).toBe(true);
      // The insulator's head under the wire, and its foot on the crossarm's top.
      expect(near(kit.fittingGeometries.hardware, height, z, 0.04), `wire ${w}`).toBe(true);
      const pos = kit.poleGeometry.getAttribute('position');
      let reach = 0;
      for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getY(i) - (height - POLE_INSULATOR_HEIGHT)) < 1e-6) reach = Math.max(reach, Math.abs(pos.getZ(i)));
      expect(reach, `crossarm under wire ${w}`).toBeGreaterThan(Math.abs(z));
    });
  });
});

describe('wires', () => {
  it('are ribbons on the wires’ centrelines, their normals up and down with the wires’ radii', () => {
    const slot = new NearSlot(kit);
    const chunk = generateChunk(7, 2);
    slot.build(chunk, 1);
    const pos = slot.wires.geometry.getAttribute('position');
    const nor = slot.wires.geometry.getAttribute('normal');
    keptWireSpans(chunk, 1).forEach((span, s) => {
      // A piece's four corners: its near end's pair and its far end's, which the next piece's near end is.
      for (let c = 0; c < 2 * WIRE_SEGMENTS; c++) {
        const v = (s * 2 * WIRE_SEGMENTS + c) * 2;
        if (c % 2 === 1 && c < 2 * WIRE_SEGMENTS - 1) for (const get of ['getX', 'getY', 'getZ'] as const) expect(pos[get](v)).toBe(pos[get](v + 2));
        for (const get of ['getX', 'getY', 'getZ'] as const) expect(pos[get](v)).toBe(pos[get](v + 1));
        expect([nor.getX(v), nor.getY(v), nor.getZ(v)]).toEqual([0, Math.fround(WIRE_RADII[span.wire]!), 0]);
        expect(nor.getY(v + 1)).toBe(-nor.getY(v));
      }
      const v = s * 4 * WIRE_SEGMENTS;
      expect(pos.getY(v)).toBeCloseTo(span.from.height, 5);
      expect(-pos.getZ(v)).toBeCloseTo(span.from.lateral, 5);
    });
    slot.dispose();
  });

  it('draw after the opaque scene, over every cloud and under the window’s glass and its reflection, writing no depth and no alpha', () => {
    const slot = new NearSlot(kit);
    const wires = slot.wires.material as ShaderMaterial;
    expect([wires.transparent, wires.depthTest, wires.depthWrite]).toEqual([true, true, false]);
    expect(wires.blending).toBe(CustomBlending);
    expect([wires.blendSrc, wires.blendDst]).toEqual([SrcAlphaFactor, OneMinusSrcAlphaFactor]);
    expect([wires.blendSrcAlpha, wires.blendDstAlpha]).toEqual([ZeroFactor, OneFactor]);
    // Three draws the transparent list in renderOrder: each of the others stands clear of the wires'.
    const { clouds } = new Sky(look, getBakedTextures());
    const carriage = new Carriage(look, getBakedTextures(), new PerspectiveCamera(CAMERA_FOV_DEG, 16 / 9, CAMERA_NEAR_M, 8000));
    const glass = carriage.object.getObjectByName('carriage-glass') as Mesh;
    const reflection = new GlassReflection(idle, carriage, DEFAULT_REFLECTION_MODE).mesh;
    for (const mesh of [clouds, glass, reflection]) expect((mesh.material as ShaderMaterial).transparent, mesh.name).toBe(true);
    expect(clouds.renderOrder).toBeLessThan(slot.wires.renderOrder);
    for (const pane of [glass, reflection]) expect(pane.renderOrder, pane.name).toBeGreaterThan(slot.wires.renderOrder);
    slot.dispose();
  });

  it('compile no program of their own: the hulls’ shaders, side and output', () => {
    // What three keys a program by that these materials could differ in (WebGLPrograms).
    const key = (m: ShaderMaterial) => ({
      shaders: [m.vertexShader, m.fragmentShader],
      defines: m.defines,
      side: m.side,
      toneMapped: m.toneMapped,
      premultiplied: m.premultipliedAlpha,
      opaque: !m.transparent && m.blending === NormalBlending && !m.alphaToCoverage,
    });
    expect(key(kit.wireMaterial)).toEqual(key(kit.poleOutlineMaterial));
    // The hulls draw as solid as before: no blending at all.
    expect([kit.poleOutlineMaterial.blending, kit.poleOutlineMaterial.transparent, kit.poleOutlineMaterial.depthWrite]).toEqual([NoBlending, false, true]);
    expect(kit.poleOutlineMaterial.uniforms.uWirePixel!.value).toBe(0);
  });

  it('are at least a pixel wide, as pale as they are widened, and never lose their weight between two rows', () => {
    /** What the wire takes from the pixel rows it crosses, its centre `at` between two of them. */
    const weight = (half: number, at: number): number => {
      let sum = 0;
      for (let row = -20; row <= 20; row++) sum += wireCoverage(row - at, half);
      return sum;
    };
    for (const half of [0.02, 0.07, 0.3, 0.5, 0.8, 3]) {
      for (let at = 0; at < 1; at += 0.1) {
        expect(weight(half, at), `${half} px at ${at}`).toBeCloseTo(2 * half, 9);
        // Some row takes at least half of a pixel-wide line of its opacity.
        expect(Math.max(...[0, 1].map((row) => wireCoverage(row - at, half)))).toBeGreaterThanOrEqual(0.5 * Math.min(2 * half, 1) - 1e-9);
      }
    }
    // The shader does the same.
    for (const line of [
      'vWire.y = length(normal) * projectionMatrix[1][1] * uOutlineViewport.y * 0.5 / clip.w;',
      'width = max(vWire.y, 0.5 * uWirePixel) + 0.5 * uWirePixel;',
    ]) expect(kit.wireMaterial.vertexShader).toContain(line);
    for (const line of [
      'vec2 wire = vWire / max(length(vec2(dFdx(vWire.x), dFdy(vWire.x))), 1e-6);',
      'float drawn = max(wire.y, 0.5);',
      'alpha = clamp(drawn + 0.5 - abs(wire.x), 0.0, 1.0) * wire.y / drawn;',
    ]) expect(kit.wireMaterial.fragmentShader).toContain(line);
    // Its pixel is the target's, whatever the target's scale.
    for (const ratio of [2, 0.5, 1]) {
      setOutlineViewport(look, 1280, 720, ratio);
      expect(kit.wireMaterial.uniforms.uWirePixel!.value).toBe(1 / ratio);
    }
    // Past the ribbon's edge the wire takes nothing, so it need be no wider.
    for (const half of [0.02, 0.5, 3]) expect(wireCoverage(Math.max(half, 0.5) + 0.5, half)).toBe(0);
  });
});
