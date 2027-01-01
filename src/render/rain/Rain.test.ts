import type { ShaderMaterial, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_ACROSS_AISLE, LOOP_TRACK_SPACING_M, RAIN } from '../../config';
import { RAIN_STREAK, SNOW_FLAKE } from '../../materials';
import { GOLDEN_HOUR, NIGHT } from '../../palette';
import { nextFeature, nextStop } from '../../world/line';
import { PRESETS, QUALITY_PRESET_NAMES } from '../quality';
import { createLook, type Look } from '../toon';
import { GLASS_DROPS_ORDER } from './glassDrops';
import { Rain } from './Rain';
import { STREAKS_ORDER } from './streaks';

const SEED = 7;
const SIZE = { domElement: { width: 640, height: 360 } as HTMLCanvasElement };
const OPEN = { distance: 500, speed: 60 / 3.6 };

function rainAt(over: { rain: number; wet: number }, look: Look = createLook(GOLDEN_HOUR)) {
  const weather = { overcast: over.rain, opening: 0, tear: 0, ...over };
  return { look, weather, rain: new Rain({ look, seed: SEED, weather, preset: 'low' }) };
}
const instances = (rain: Rain): number[] => [rain.drops.mesh, rain.streaks.mesh].map((m) => (m.geometry as unknown as { instanceCount: number }).instanceCount);
/** Drawn once, as the renderer does in the first frame. */
const drawn = (rain: Rain): void => {
  for (const mesh of [rain.drops.mesh, rain.streaks.mesh]) (mesh.onAfterRender as () => void)();
};

describe('Rain (#190)', () => {
  it('is in the first frame with nothing to draw, and from then on not in a dry one at all', () => {
    const { rain, look } = rainAt({ rain: 0, wet: 0 });
    rain.update(1 / 60, OPEN, false, SIZE);
    expect(instances(rain)).toEqual([0, 0]);
    expect([rain.drops.mesh.visible, rain.streaks.mesh.visible]).toEqual([true, true]);
    drawn(rain);
    rain.update(1 / 60, OPEN, false, SIZE);
    expect([rain.drops.mesh.visible, rain.streaks.mesh.visible]).toEqual([false, false]);
    expect([look.uniforms.uWet.value, look.uniforms.uRain.value]).toEqual([0, 0]);
    rain.dispose();
  });

  it('is there at once in weather that is: a frozen frame, whose time stands still', () => {
    const { rain, look } = rainAt({ rain: 0.85, wet: 1 });
    rain.update(0, OPEN, false, SIZE);
    const [drops, streaks] = instances(rain) as [number, number];
    expect(drops).toBeGreaterThan(40);
    expect(streaks).toBe(Math.ceil(0.85 * RAIN.streaks.low));
    const before = [...rain.glass.beads.x];
    rain.update(0, OPEN, false, SIZE);
    expect([...rain.glass.beads.x]).toEqual(before);
    expect(look.uniforms.uWet.value).toBe(1);
    rain.dispose();
  });

  it('wets nothing in winter, and tells the snow in all weathers where a roof or a tunnel keeps it off (#368)', () => {
    for (const weather of [{ rain: 0, wet: 0 }, { rain: 0.85, wet: 1 }]) {
      const { rain, look } = rainAt(weather);
      look.uniforms.uSnow.value = 1;
      const t = nextFeature(SEED, 'tunnel', 0)!;
      rain.update(1 / 60, { distance: (t.start + t.end) / 2, speed: 0 }, false, SIZE);
      expect([look.uniforms.uWet.value, look.uniforms.uRain.value]).toEqual([0, 0]);
      const inside = look.uniforms.uShelter.value;
      expect([inside.x < -20, inside.y > 20, look.uniforms.uShelterTop.value > 20]).toEqual([true, true, true]);
      const { doors, stop } = nextStop(SEED, 0);
      rain.update(1 / 60, { distance: stop, speed: 0 }, false, SIZE);
      expect(look.uniforms.uDeckAt.value).toBe(doors === 'left' ? LOOP_TRACK_SPACING_M : 0);
      // Before the seat, over the platform, lies the roof.
      const roof = look.uniforms.uShelter.value;
      expect([roof.x < 0, roof.y > 0, roof.w < 0]).toEqual([true, true, true]);
      rain.update(1 / 60, OPEN, false, SIZE);
      expect(look.uniforms.uShelter.value.x).toBe(look.uniforms.uShelter.value.y);
      rain.dispose();
    }
  });

  it('falls no more in a tunnel: no streaks, no new drops, and those there dry', () => {
    const { rain } = rainAt({ rain: 1, wet: 1 });
    const t = nextFeature(SEED, 'tunnel', 0)!;
    rain.update(1 / 60, OPEN, false, SIZE);
    expect(rain.glass.dry).toBe(false);
    const inside = { distance: (t.start + t.end) / 2, speed: OPEN.speed };
    for (let i = 0; i < 40 * 60; i++) rain.update(1 / 60, inside, false, SIZE);
    expect(instances(rain)).toEqual([0, 0]);
    expect(rain.glass.dry).toBe(true);
    rain.update(1 / 60, OPEN, false, SIZE);
    expect(instances(rain)[1]).toBeGreaterThan(0);
    rain.dispose();
  });

  it('tells the shaders where a station’s roof keeps it off, in the view’s own space', () => {
    const { rain, look } = rainAt({ rain: 1, wet: 1 });
    const { stop } = nextStop(SEED, 0);
    rain.update(1 / 60, { distance: stop, speed: 0 }, false, SIZE);
    const { x, y, z, w } = look.uniforms.uShelter.value;
    expect(x).toBeLessThan(0);
    expect(y).toBeGreaterThan(0);
    expect(z).toBeLessThan(w);
    expect(w).toBeLessThan(-CAMERA_ACROSS_AISLE);
    // Over the seat's eye, and a little way on the box has moved to frame right with the platform.
    expect(look.uniforms.uShelterTop.value).toBeGreaterThan(0.5);
    rain.update(1 / 60, { distance: stop + 3, speed: 0 }, false, SIZE);
    expect(look.uniforms.uShelter.value.x).toBeCloseTo(x + 3, 6);
    rain.dispose();
  });

  it('is calmer with less motion: fewer streaks', () => {
    const { rain } = rainAt({ rain: 1, wet: 1 });
    rain.update(1 / 60, OPEN, true, SIZE);
    expect(instances(rain)[1]).toBeLessThan(0.5 * RAIN.streaks.low);
    rain.dispose();
  });

  it('has no more streaks on a lower preset, and room for its own', () => {
    const { rain } = rainAt({ rain: 1, wet: 1 });
    let before = 0;
    for (const preset of QUALITY_PRESET_NAMES) {
      rain.setQuality(preset);
      rain.update(1 / 60, OPEN, false, SIZE);
      const streaks = instances(rain)[1]!;
      expect(streaks, preset).toBeGreaterThan(before);
      before = streaks;
    }
    expect(Object.keys(RAIN.streaks)).toEqual(Object.keys(PRESETS));
    expect(before).toBeLessThanOrEqual(rain.streaks.mesh.geometry.getAttribute('aDrop').count);
    rain.dispose();
  });

  it('lies behind the glass’s own tint and reflection, the drops over the streaks, and writes no depth', () => {
    const { rain } = rainAt({ rain: 1, wet: 1 });
    expect(STREAKS_ORDER).toBeLessThan(GLASS_DROPS_ORDER);
    expect(GLASS_DROPS_ORDER).toBeLessThan(0);
    for (const mesh of [rain.drops.mesh, rain.streaks.mesh]) {
      const material = mesh.material as ShaderMaterial;
      expect([material.transparent, material.depthTest, material.depthWrite]).toEqual([true, true, false]);
    }
    rain.dispose();
  });

  it('catches the carriage’s light by night: a warmer drop than by day', () => {
    const warmth = (look: Look): number => {
      const { rain } = rainAt({ rain: 1, wet: 1 }, look);
      rain.update(1 / 60, OPEN, false, SIZE);
      const { r, b } = rain.drops.uniforms.uGleam.value;
      rain.dispose();
      return r - b;
    };
    expect(warmth(createLook(NIGHT))).toBeGreaterThan(0.1);
  });

  it('falls as snow in winter, in the same two draws: slowly at a stop and driven back at speed, and takes the washing in (#369)', () => {
    const kind = (rain: Rain): Record<string, { value: Vector3 }> => (rain.streaks.mesh.material as ShaderMaterial).uniforms as never;
    const { rain, look } = rainAt({ rain: 1, wet: 0.7 });
    rain.update(1 / 60, OPEN, false, SIZE);
    const drops = instances(rain)[1];
    expect([kind(rain).uKind!.value.toArray(), look.uniforms.uTakenIn.value]).toEqual([[RAIN_STREAK.skyward, 0, 0], 0.7]);
    look.uniforms.uSnow.value = 1;
    rain.update(1 / 60, { ...OPEN, speed: 0 }, false, SIZE);
    expect(instances(rain)[1]).toBe(drops);
    expect([look.uniforms.uWet.value, look.uniforms.uTakenIn.value]).toEqual([0, 0.7]);
    expect(kind(rain).uKind!.value.toArray()).toEqual([SNOW_FLAKE.skyward, SNOW_FLAKE.half, SNOW_FLAKE.sway]);
    const fall = (): { x: number; y: number } => ({ x: kind(rain).uFall!.value.x, y: -kind(rain).uFall!.value.y });
    const still = fall();
    expect(still.x).toBe(0);
    expect(still.y / SNOW_FLAKE.shutter).toBeCloseTo(SNOW_FLAKE.fall, 6);
    // So slowly that one is drawn out by less than half its own width.
    expect(still.y).toBeLessThan(SNOW_FLAKE.half);
    rain.update(1 / 60, OPEN, false, SIZE);
    expect(fall().x).toBeGreaterThan(2 * fall().y);
    expect(fall().y).toBeGreaterThan(still.y);
    // Nothing runs down the glass.
    expect(rain.glass.count.runners).toBe(0);
    expect(rain.glass.count.beads).toBeLessThan(40);
    // And the rain is the rain again, its drops its own.
    look.uniforms.uSnow.value = 0;
    rain.update(1 / 60, OPEN, false, SIZE);
    expect(rain.glass.count.beads).toBeGreaterThan(40);
    expect([...rain.glass.beads.ice].every((ice) => ice === 0)).toBe(true);
    rain.dispose();
  });
});
