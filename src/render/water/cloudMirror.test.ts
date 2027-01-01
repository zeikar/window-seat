import { Vector4 } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_FOV_DEG, CLOUD_LANES, STREAK_FAN } from '../../config';
import { CLOUD_PLACE_SIZE, CloudField, turned } from '../cloudField';
import { CLOUD_ATLAS_HEIGHT, CLOUD_ATLAS_WIDTH, CLOUD_TEXELS_PER_DEG, CLOUD_TILES } from '../cloudPaint';
import { CLOUD_MIRROR_GLSL, cloudMirrorUniforms, mirrorClouds, MIRRORED_CLOUDS, MIRRORED_THIN } from './cloudMirror';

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

  /** What the field has for a season without heaps, as the sky sets it (render/Sky.ts). */
  const AUTUMN = { heaps: false, streaks: true, many: 1, soft: 0.3, slant: 0.25, lift: 1, wisps: 0, torn: 0 };
  const SPRING = { heaps: false, streaks: true, many: 0.4, soft: 1, slant: 0.1, lift: 0, wisps: 0.8, torn: 1 };
  /** The thin clouds in the water: each with its tile, its middle, its span and its bottom (deg), and how much of it is there. */
  const thinOnes = (): { tile: (typeof CLOUD_TILES)[number]; azimuth: number; span: number; bottom: number; slant: number; there: number }[] =>
    mirror.uMirroredCloud.value.flatMap((c, i) => {
      if (c.z === 0) return [];
      const t = mirror.uMirroredTile.value[i]!;
      const [there, , slant, over] = mirror.uMirroredThin.value[i]!.toArray() as [number, number, number, number];
      const tile = CLOUD_TILES.find((x) => Math.abs(x.x / CLOUD_ATLAS_WIDTH - t.x) < 1e-6 && Math.abs(x.y / CLOUD_ATLAS_HEIGHT - t.y) < 1e-6)!;
      return [{ tile, azimuth: azimuth(c), span: 1 / (c.z * over * DEG), bottom: c.w / DEG, slant: slant * over, there }];
    });

  it('are none of them there where a season has no heaps, but the thin ones in their place, where the sky has them; and back with them (#363)', () => {
    field.move(5000, 300);
    point();
    const there = mirror.uMirroredCloud.value.map((c) => c.clone());
    for (const seed of [7, 11, 4914]) for (const season of [AUTUMN, SPRING]) {
      const own = Object.assign(new CloudField(seed), season);
      for (let km = 0; km <= 60; km++) {
        own.move(km * 1000, km * 60);
        mirrorClouds(mirror, own, TOWERS, CLOUD_TEXELS_PER_DEG, 0, SUN.azimuth, SUN.elevation);
        const shown = thinOnes();
        expect(shown, `seed ${seed}, ${km} km`).toHaveLength(MIRRORED_THIN);
        const sky = own.clouds(SUN);
        for (const c of shown) {
          expect(season.wisps === 0 ? ['streak'] : ['wisp', 'streak']).toContain(c.tile.kind);
          const same = sky.find((s) => s.kind === c.tile.kind && Math.abs(turned(s.azimuth - c.azimuth)) < 1e-3 && Math.abs(s.span - c.span) < 1e-3);
          expect(same?.bottom, `seed ${seed}, ${km} km`).toBeCloseTo(c.bottom, 3);
          expect(Math.abs(c.slant - (c.tile.kind === 'streak' ? season.slant : 0))).toBeLessThanOrEqual(STREAK_FAN * season.slant + 1e-9);
          expect(c.there).toBeGreaterThanOrEqual(0);
          expect(c.there).toBeLessThanOrEqual(1);
        }
        // Enough of them to see: a flooded field is not one blue.
        expect(shown.reduce((sum, c) => sum + c.there, 0), `seed ${seed}, ${km} km`).toBeGreaterThan(0.5);
      }
    }
    field.move(5000, 300);
    point();
    expect(mirror.uMirroredCloud.value).toEqual(there);
    // The heaps fade in the water as in the sky.
    expect(CLOUD_MIRROR_GLSL).toContain('t.a *= uCloudHeaps;');
  });

  it('do not come or go in one step where they are thin: one makes room for another while neither shows (#363)', () => {
    for (const season of [AUTUMN, SPRING]) {
      const own = Object.assign(new CloudField(7), season);
      let before = new Map<string, number>();
      let changes = 0;
      // Twenty kilometres, four steps a second.
      for (let s = 0; s <= 1200; s += 0.25) {
        own.move((s * 1000) / 60, s);
        mirrorClouds(mirror, own, TOWERS, CLOUD_TEXELS_PER_DEG, 0, SUN.azimuth, SUN.elevation);
        // By what stays of one as it slides: its tile, its span and its height.
        const now = new Map(thinOnes().map((c) => [`${c.tile.x} ${c.span.toFixed(4)} ${c.bottom.toFixed(4)}`, c.there]));
        if (s > 0) for (const key of new Set([...before.keys(), ...now.keys()])) {
          expect(Math.abs((now.get(key) ?? 0) - (before.get(key) ?? 0)), `${key} at ${s} s`).toBeLessThan(0.03);
          if (!now.has(key)) changes++;
        }
        before = now;
      }
      expect(changes).toBeGreaterThan(2);
    }
  });

  it('lie one over another as the sky draws them, where two overlap', () => {
    let overlaps = 0;
    for (let km = 0; km <= 400; km += 2) {
      field.move(km * 1000, km * 60);
      point();
      // The sky draws the field's instances in their order, a later one over an earlier one.
      const value = mirror.uMirroredCloud.value.slice(0, MIRRORED_CLOUDS);
      for (const none of mirror.uMirroredCloud.value.slice(MIRRORED_CLOUDS)) expect(none.z).toBe(0);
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
