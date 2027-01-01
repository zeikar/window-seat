import { Vector4 } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_FOV_DEG, CLOUD_LANES } from '../../config';
import { CLOUD_PLACE_SIZE, CloudField, turned } from '../cloudField';
import { CLOUD_ATLAS_HEIGHT, CLOUD_ATLAS_WIDTH, CLOUD_TEXELS_PER_DEG } from '../cloudPaint';
import { CLOUD_MIRROR_GLSL, cloudMirrorUniforms, mirrorClouds, MIRRORED_CLOUDS } from './cloudMirror';

const DEG = Math.PI / 180;
const TOWERS = CLOUD_LANES.findIndex((lane) => lane.kind === 'tower');
const SUN = { azimuth: 60, elevation: 12 };

/** How far its nearer edge stands from straight out (deg). */
const edge = (c: { readonly azimuth: number; readonly span: number }): number => Math.abs(c.azimuth) - c.span / 2;

describe('the clouds in the water', () => {
  const look = {};
  const mirror = cloudMirrorUniforms(look);
  const field = new CloudField(7);
  const point = (heading = 0): void => mirrorClouds(mirror, field, TOWERS, CLOUD_TEXELS_PER_DEG, heading, SUN.azimuth, SUN.elevation);
  const azimuth = (c: Vector4): number => Math.atan2(c.x, -c.y) / DEG;

  it('are shared by the sky and every water of a look', () => {
    expect(cloudMirrorUniforms(look)).toBe(mirror);
    expect(cloudMirrorUniforms({})).not.toBe(mirror);
  });

  it('are the towers nearest the view, wherever the ride is, where the sky draws them', () => {
    for (let km = 0; km <= 200; km += 5) {
      field.move(km * 1000, km * 60);
      point();
      const towers = field.clouds(SUN).filter((c) => c.kind === 'tower').sort((a, b) => edge(a) - edge(b));
      for (let i = 0; i < MIRRORED_CLOUDS; i++) {
        const want = towers[i]!;
        const at = mirror.uMirroredCloud.value.findIndex((c) => Math.abs(turned(azimuth(c) - want.azimuth)) < 1e-3);
        expect(at, `${km} km`).toBeGreaterThanOrEqual(0);
        const cloud = mirror.uMirroredCloud.value[at]!;
        const tile = mirror.uMirroredTile.value[at]!;
        expect(1 / cloud.z / DEG, `${km} km`).toBeCloseTo(want.span, 3);
        expect(cloud.w / DEG, `${km} km`).toBeCloseTo(want.bottom, 3);
        // Its height, as the shader has it from the tile's shape.
        const height = (want.span * tile.w * CLOUD_ATLAS_HEIGHT) / (tile.z * CLOUD_ATLAS_WIDTH);
        expect(height, `${km} km`).toBeCloseTo(want.top - want.bottom, 3);
      }
    }
  });

  it('are none of them there where a season has no heaps, and back with them (#363)', () => {
    field.move(5000, 300);
    point();
    const there = mirror.uMirroredCloud.value.map((c) => c.clone());
    field.heaps = false;
    for (let km = 0; km <= 60; km++) {
      field.move(km * 1000, km * 60);
      point();
      // A width of none, for which the water looks nothing up.
      for (const c of mirror.uMirroredCloud.value) expect(c.z, `${km} km`).toBe(0);
    }
    field.heaps = true;
    field.move(5000, 300);
    point();
    expect(mirror.uMirroredCloud.value).toEqual(there);
    // And faded with them, in every water.
    expect(CLOUD_MIRROR_GLSL).toMatch(/over\.a \*= uCloudHeaps;\s*return over;/);
  });

  it('lie one over another as the sky draws them, where two overlap', () => {
    let overlaps = 0;
    for (let km = 0; km <= 400; km += 2) {
      field.move(km * 1000, km * 60);
      point();
      // The sky draws the field's instances in their order, a later one over an earlier one.
      const { value } = mirror.uMirroredCloud;
      const drawn = value.map((c) => Array.from({ length: field.count }, (_, i) => i).findIndex((i) => {
        const o = i * CLOUD_PLACE_SIZE;
        return field.places[o + 3] === TOWERS && field.places[o + 2]! > 0 && Math.abs(turned(azimuth(c) - field.places[o]! - field.slid[TOWERS]!)) < 1e-3;
      }));
      expect(Math.min(...drawn), `${km} km`).toBeGreaterThanOrEqual(0);
      expect(drawn, `${km} km`).toEqual([...drawn].sort((a, b) => a - b));
      for (let i = 0; i < value.length; i++) for (let j = 0; j < i; j++) {
        const [a, b] = [value[i]!, value[j]!];
        if (Math.abs(turned(azimuth(a) - azimuth(b))) * DEG < (1 / a.z + 1 / b.z) / 2) overlaps++;
      }
    }
    expect(overlaps).toBeGreaterThan(0);
  });

  it('never change places in sight: any other stands clear of the window', () => {
    // Half the view's width at 16:9.
    const across = Math.atan((16 / 9) * Math.tan((CAMERA_FOV_DEG / 2) * DEG)) / DEG;
    for (let km = 0; km <= 400; km++) {
      field.move(km * 1000, km * 60);
      const towers = field.clouds(SUN).filter((c) => c.kind === 'tower').sort((a, b) => edge(a) - edge(b));
      const other = towers[MIRRORED_CLOUDS]!;
      expect(edge(other), `${km} km`).toBeGreaterThan(across);
    }
  });
});
