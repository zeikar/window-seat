import { Vector4 } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_FOV_DEG, CLOUD_LANES } from '../../config';
import { CloudField, turned } from '../cloudField';
import { CLOUD_ATLAS_HEIGHT, CLOUD_ATLAS_WIDTH, CLOUD_TEXELS_PER_DEG } from '../cloudPaint';
import { cloudMirrorUniforms, mirrorClouds, MIRRORED_CLOUDS } from './cloudMirror';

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
        const cloud = mirror.uMirroredCloud.value[i]!;
        const tile = mirror.uMirroredTile.value[i]!;
        const want = towers[i]!;
        expect(Math.abs(turned(azimuth(cloud) - want.azimuth)), `${km} km`).toBeLessThan(1e-3);
        expect(1 / cloud.z / DEG, `${km} km`).toBeCloseTo(want.span, 3);
        expect(cloud.w / DEG, `${km} km`).toBeCloseTo(want.bottom, 3);
        // Its height, as the shader has it from the tile's shape.
        const height = (want.span * tile.w * CLOUD_ATLAS_HEIGHT) / (tile.z * CLOUD_ATLAS_WIDTH);
        expect(height, `${km} km`).toBeCloseTo(want.top - want.bottom, 3);
      }
    }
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
