import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Color, Vector2, Vector3, Vector4, type WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { DAY_LIGHT_STEP, DAY_RAMP_SOFT, DAY_STEP, WEATHER_STEP } from '../config';
import { DUSK, GOLDEN_HOUR, NIGHT, RAINY_DAY, RAINY_GOLDEN, SUMMER_DAY, type Palette } from '../palette';
import { stripComments } from '../testing/source';
import { Atmosphere } from './atmosphere/luts';
import { CABIN_OPENING } from './Carriage';
import { Engine } from './Engine';
import { createHour, createSkies, HOUR_FIELDS, mixHours, type Hour } from './hours';
import { CabinLight } from './light/cabin';
import { SkyLight } from './light/ibl';
import { LiveHour } from './LiveHour';
import { createGradeUniforms } from './post/grade';
import { GradeLut } from './post/lut';
import type { Sky } from './Sky';
import { createLook, sunDirection } from './toon';
import { shownUnder } from '../world/fireworks';
import { TunnelView, type GlassReflection } from './tunnelGlass';

const SRC = fileURLToPath(new URL('..', import.meta.url));

/** The files that take fields of an hour, each with all it does on a change. */
const FOLLOWERS = [
  // The look's uniforms and ramp (applyPalette).
  'render/toon.ts',
  // The sky's table, the haze's light and the sun (Atmosphere.setPalette).
  'render/atmosphere/luts.ts',
  'render/atmosphere/skyRadiance.ts',
  // The sky's light (told by the atmosphere), and the sun's shadows, which only start from the palette's sun.
  'render/light/ibl.ts',
  'render/light/Sun.ts',
  // The carriage's light, every frame.
  'render/light/cabin.ts',
  // The sun's bearing on its own way as the day passes.
  'render/LiveHour.ts',
  // The exposure, the post chain's looks and the grade (Engine.setHour).
  'render/Engine.ts',
  'render/post/grade.ts',
  // How dark it is behind the glass, every frame.
  'render/tunnelGlass.ts',
];

/** Files that may read one without following it: tools of the tests, and the CPU's mirror of a shader. */
const READERS = ['debug.ts', 'render/surface.ts', 'render/hours.ts'];

/** All that follows an hour, set out at `hour`, on nothing that draws: the CPU's sky light and an engine with a chain that only takes numbers. */
function ride(hour: Palette, looping = true, skies: Hour = hour, overcast = 0) {
  const look = createLook(hour);
  const atmosphere = new Atmosphere(look);
  const skyLight = new SkyLight(look, null as unknown as Sky, atmosphere);
  skyLight.attach({ extensions: { has: () => false } } as unknown as WebGLRenderer, 'low');
  const cabin = new CabinLight(look, CABIN_OPENING);
  const clear = new Color();
  const chain = { bloom: 0, setBloomStrength: (n: number) => (chain.bloom = n) };
  const gradeUniforms = createGradeUniforms();
  const renderer = { toneMappingExposure: 0, setClearColor: (c: number) => clear.set(c) };
  const engine = Object.create(Engine.prototype) as Engine;
  const looks = { aoLook: { tint: 0, strength: 0 }, shaftLook: { strength: 0 } };
  Object.assign(engine, { renderer, ...looks, bloomStrength: 0, graded: true, gradeUniforms, chain, lut: null, started: true, rafId: looping ? 1 : 0, draw: () => counts.draws++ });
  engine.setHour(hour);
  const lut = new GradeLut(gradeUniforms);
  Object.assign(engine, { lut });
  const counts = { renews: 0, draws: 0 };
  const live = new LiveHour({ look, atmosphere, skyLight, engine, reflection: { renew: () => counts.renews++ } }, skies, overcast);
  /** How dark the glass takes it to be outside, in the open. */
  let glass = 0;
  const tunnels = new TunnelView(7, { update: (_: number, hour = 0) => (glass = hour) } as unknown as GlassReflection, [], undefined, look);
  /** A frame of the loop, as main.ts runs it. */
  const frame = (): void => {
    live.update();
    tunnels.update(0);
    skyLight.update();
    cabin.update(1);
  };
  const numbers = (value: unknown): unknown => {
    if (value instanceof Color || value instanceof Vector2 || value instanceof Vector3 || value instanceof Vector4) return value.toArray();
    return Array.isArray(value) ? value.map(numbers) : typeof value === 'number' ? value : null;
  };
  const uniforms = (of: object): unknown => Object.entries(of).map(([name, u]) => [name, numbers((u as { value: unknown }).value)]);
  /** Every number a picture is drawn with that an hour has a say in. */
  const drawn = () =>
    JSON.stringify([
      uniforms(look.uniforms),
      [...(look.ramp.image as { data: Uint8Array }).data],
      uniforms(cabin.uniforms),
      uniforms(cabin.lamps),
      [clear.toArray(), renderer.toneMappingExposure, looks, chain.bloom],
      uniforms(gradeUniforms),
      glass,
      [...(lut.texture.image as { data: Uint16Array }).data.subarray(0, 4000)],
    ]);
  const settle = (): void => {
    do frame();
    while (live.busy);
  };
  return { look, live, skyLight, engine, lut, counts, frame, settle, drawn };
}

/** `hour` with one number of one field moved on a little. */
function nudged(hour: Palette, key: keyof Palette, index: number): Palette {
  const out = createHour(hour) as unknown as Record<string, unknown>;
  const kind = HOUR_FIELDS[key];
  const move = (v: number): number => (kind === 'colour' ? v ^ 0x202020 : v * 0.9 + 0.013);
  const value = out[key];
  if (kind === 'ramp') {
    const stop = (value as { from: number; level: number }[])[index]!;
    stop.level = move(stop.level);
  } else if (typeof value === 'number') out[key] = move(value);
  else (value as number[])[index] = move((value as number[])[index]!);
  return out as unknown as Palette;
}

describe('the live hour', () => {
  it('has every field of the palette followed: each number changed alone changes the picture as it would from the start', () => {
    // An hour with nothing at nought, so that no field hides behind another's.
    const base = mixHours(GOLDEN_HOUR, SUMMER_DAY, 0.4);
    const one = ride(base);
    one.settle();
    const before = one.drawn();
    let checked = 0;
    for (const key of Object.keys(HOUR_FIELDS) as (keyof Palette)[]) {
      const value = base[key];
      const length = typeof value === 'number' ? 1 : value.length;
      for (let i = 0; i < length; i++) {
        const hour = nudged(base, key, i);
        one.live.put(hour);
        one.settle();
        const other = ride(hour);
        other.frame();
        const now = one.drawn();
        expect(now !== before, `${key} ${i} changes something`).toBe(true);
        expect(now === other.drawn(), `${key} ${i} is as from the start`).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(130);
    one.live.put(base);
    one.settle();
    expect(one.drawn() === before).toBe(true);
  });

  it('is read by its followers alone: a file that takes a field of the palette is on the list', () => {
    const field = new RegExp(`\\b(?:\\w*[pP]alette|hour|inForce)\\.(${Object.keys(HOUR_FIELDS).join('|')})\\b`);
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .map((f) => f.split(sep).join('/'))
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    const reading = files.filter((f) => field.test(stripComments(readFileSync(join(SRC, f), 'utf8'))));
    expect(reading.filter((f) => !FOLLOWERS.includes(f) && !READERS.includes(f))).toEqual([]);
    expect(reading.length).toBeGreaterThan(5);
  });

  it('is whole before the first frame of a page: nothing of the start is spread', () => {
    const one = ride(SUMMER_DAY);
    expect([one.live.busy, one.skyLight.busy, one.engine.gradeBusy, one.lut.bakes]).toEqual([false, false, false, 1]);
    one.frame();
    const first = one.drawn();
    for (let i = 0; i < 20; i++) one.frame();
    expect(one.drawn()).toBe(first);
  });

  it('changes what is cheap in one frame and renews the rest over the next few, the old in force till the new is whole', () => {
    const { live, look, skyLight, engine, lut, counts, frame } = ride(GOLDEN_HOUR);
    const sh = (): number[] => skyLight.uniforms.uSkySh.value.flatMap((v) => v.toArray());
    const old = sh();
    live.put(SUMMER_DAY);
    // Asked for, and nothing done outside the frame.
    expect([look.palette, live.arriving]).toEqual([GOLDEN_HOUR, true]);
    frame();
    expect(look.palette).toEqual(SUMMER_DAY);
    expect(engine.renderer.toneMappingExposure).toBe(SUMMER_DAY.exposure);
    let frames = 1;
    for (; live.busy; frames++) {
      expect(live.arriving).toBe(true);
      if (skyLight.busy) expect(sh()).toEqual(old);
      if (engine.gradeBusy) expect(lut.bakes).toBe(1);
      expect(counts.renews).toBe(0);
      frame();
    }
    expect(live.arriving).toBe(false);
    expect(frames).toBeLessThanOrEqual(9);
    expect(sh()).not.toEqual(old);
    expect([lut.bakes, counts.renews, live.changes]).toEqual([2, 1, 1]);
  });

  it('finishes an hour under way before the next, and takes the last of those asked for meanwhile', () => {
    const one = ride(GOLDEN_HOUR);
    one.live.put(SUMMER_DAY);
    one.frame();
    for (const t of [0.2, 0.9, 0.35]) {
      one.live.put(mixHours(GOLDEN_HOUR, SUMMER_DAY, t));
      one.frame();
      expect(one.look.palette).toEqual(SUMMER_DAY);
    }
    // And it has not arrived before the last of them has.
    for (let i = 0; i < 30 && one.live.changes < 2; i++) {
      expect(one.live.arriving).toBe(true);
      one.frame();
    }
    one.settle();
    expect([one.live.changes, one.live.arriving]).toEqual([2, false]);
    const loaded = ride(mixHours(GOLDEN_HOUR, SUMMER_DAY, 0.35));
    loaded.frame();
    expect(one.drawn()).toBe(loaded.drawn());
  });

  it('is asked for another every frame and still renews all of it, one hour at a time', () => {
    const one = ride(GOLDEN_HOUR);
    for (let i = 0; i < 90; i++) {
      one.live.put(mixHours(GOLDEN_HOUR, SUMMER_DAY, i / 89));
      one.frame();
    }
    expect(one.live.changes).toBeGreaterThanOrEqual(9);
    one.settle();
    const loaded = ride(SUMMER_DAY);
    loaded.frame();
    expect(one.drawn()).toBe(loaded.drawn());
  });

  it('copies what it is given: the asker may write over it at once', () => {
    const one = ride(GOLDEN_HOUR);
    const asked = createHour(SUMMER_DAY);
    one.live.put(asked);
    asked.sun = 0;
    (asked.skyAway as unknown as number[])[0] = 0;
    one.settle();
    expect(one.look.palette).toEqual(SUMMER_DAY);
  });

  it('puts the whole of it in force at once where the loop is stopped, and draws it, twice over too', () => {
    const one = ride(GOLDEN_HOUR, false);
    for (const [n, hour] of [mixHours(GOLDEN_HOUR, SUMMER_DAY, 0.5), SUMMER_DAY].entries()) {
      one.live.put(hour);
      expect(one.live.busy).toBe(false);
      expect(one.counts.draws).toBe(n + 1);
    }
    one.frame();
    const loaded = ride(SUMMER_DAY);
    loaded.frame();
    expect(one.drawn()).toBe(loaded.drawn());
  });

  it('puts nothing in force and draws nothing out of sight, through a passing hour and a weather that comes, and is all there as soon as it is seen (#334)', () => {
    const DAY = { clear: DUSK, rainy: RAINY_GOLDEN };
    const EVE = { clear: NIGHT, rainy: RAINY_DAY };
    /** Hidden, or seen with the loop stopped (paused) or running. */
    const show = (one: ReturnType<typeof ride>, hidden: boolean, looping: boolean) => Object.assign(one.engine, { isHidden: hidden, rafId: looping ? 1 : 0 });
    /** What an update out of sight does: the day's and the weather's clocks tell the hour, and no more. */
    const unseen = (one: ReturnType<typeof ride>, share: number, cover: number): void => {
      one.live.pass(DAY, EVE, share, share);
      one.live.overcast(cover);
      one.live.update();
    };
    for (const looping of [true, false]) {
      const one = ride(DUSK, true, DAY);
      one.live.pass(DAY, EVE, 0.1, 0.1);
      one.settle();
      const before = one.drawn();
      const { changes } = one.look;
      show(one, true, false);
      for (let i = 1; i <= 300; i++) unseen(one, 0.1 + i / 500, i / 750);
      // Pausing now asks for a whole hour too.
      one.live.settle();
      expect([one.counts.draws, one.look.changes, one.skyLight.busy, one.engine.gradeBusy]).toEqual([0, changes, false, false]);
      expect(one.drawn()).toBe(before);
      const stars = one.live.starsNow;
      show(one, false, looping);
      one.live.settle();
      expect([one.live.busy, one.counts.draws]).toEqual([false, looping ? 0 : 1]);
      expect(one.look.palette.stars).toBeCloseTo(stars, 9);
      one.frame();
      const loaded = ride(DUSK, true, DAY);
      loaded.live.pass(DAY, EVE, 0.7, 0.7);
      loaded.live.overcast(0.4);
      loaded.settle();
      expect(one.drawn() === loaded.drawn()).toBe(true);

      // And where it has come to the hour itself.
      show(one, true, false);
      unseen(one, 0.9, 0);
      one.live.put(NIGHT);
      expect(shownUnder(one.live.starsNow)).toBe(1);
      show(one, false, looping);
      one.live.settle();
      // At rest the sky's light goes by the sun and the palette again.
      expect(one.skyLight.following).toBe(true);
      one.frame();
      const night = ride(NIGHT);
      night.frame();
      expect(one.drawn() === night.drawn()).toBe(true);
    }
  });

  describe('as the day passes', () => {
    it('comes by small steps to the hour it goes to, whole: as one loaded at it', () => {
      const one = ride(SUMMER_DAY);
      for (let i = 0; i <= 600; i++) {
        one.live.pass(SUMMER_DAY, GOLDEN_HOUR, i / 600, Math.min(1, i / 300));
        one.frame();
      }
      one.live.put(GOLDEN_HOUR);
      one.settle();
      const loaded = ride(GOLDEN_HOUR);
      loaded.frame();
      expect(one.look.palette).toEqual(GOLDEN_HOUR);
      expect(one.drawn()).toBe(loaded.drawn());
    });

    it('keeps the colours still while the light is made for them, and lets the sun go on', () => {
      const one = ride(SUMMER_DAY);
      let held = 0;
      let turned = 0;
      let made = '';
      for (let i = 1; i <= 200; i++) {
        const { changes } = one.look;
        const busy = one.live.busy && one.skyLight.busy;
        const from = one.look.palette.sunAzimuthDeg;
        one.live.pass(SUMMER_DAY, GOLDEN_HOUR, i / 1000, i / 1000);
        one.frame();
        if (!busy) {
          made = JSON.stringify({ ...one.look.palette, sunAzimuthDeg: 0 });
          continue;
        }
        expect(one.look.changes).toBe(changes);
        expect(JSON.stringify({ ...one.look.palette, sunAzimuthDeg: 0 })).toBe(made);
        held++;
        if (one.look.palette.sunAzimuthDeg !== from) turned++;
      }
      expect(held).toBeGreaterThan(100);
      expect(turned).toBe(held);
    });

    /** A passage of a minute at 60 frames a second, on a light whose refresh takes seven frames and is told of here. */
    function pass(dear: boolean, share: (t: number) => number, sun: (t: number) => number) {
      const one = ride(SUMMER_DAY);
      let left = 0;
      const told = { lights: 0, colours: 0, suns: 0, changes: one.look.changes };
      const light = {
        dear,
        following: true,
        get busy() {
          return left > 0;
        },
        finish: () => void (left = 0),
        renew: () => {
          told.lights++;
          left = 7;
        },
      };
      const live = new LiveHour({
        look: one.look,
        atmosphere: { setPalette: () => told.colours++, setSun: () => told.suns++ },
        skyLight: light,
        engine: one.engine,
        reflection: { renew: () => {} },
      });
      for (let i = 0; i < 3600; i++) {
        live.pass(SUMMER_DAY, GOLDEN_HOUR, share(i / 3600), sun(i / 3600));
        live.update();
        left = Math.max(left - 1, 0);
      }
      return { told, live, light };
    }

    it('renews what is dear seldom, and on Low, where it is cheap, with the colours', () => {
      // A fifth of the way, as a passage of five minutes goes in one.
      const slow = pass(true, (t) => t * 0.2, () => 0);
      expect(slow.told.lights).toBe(1 + Math.floor(0.2 / DAY_LIGHT_STEP.share));
      expect(slow.told.colours).toBeGreaterThan(0.2 / DAY_STEP.share / 1.2);
      expect(slow.told.suns).toBe(0);
      const low = pass(false, (t) => t * 0.2, () => 0);
      expect(low.told.lights).toBe(low.told.colours);
      expect(low.told.colours).toBeGreaterThan(0.2 / DAY_STEP.share / 1.2);
    });

    it('moves the sun in every frame of its crossing, the light by DAY_LIGHT_STEP of it, and nothing once it stands', () => {
      const crossing = pass(true, () => 0.5, (t) => 0.2 + 0.6 * t);
      const degrees = 0.6 * (SUMMER_DAY.sunAzimuthDeg - GOLDEN_HOUR.sunAzimuthDeg);
      expect(degrees / 3600).toBeLessThan(DAY_STEP.sunDeg);
      expect(crossing.told.suns).toBeGreaterThan(1500);
      expect(crossing.told.lights).toBeLessThanOrEqual(1 + degrees / DAY_LIGHT_STEP.sunDeg);
      expect(crossing.told.colours).toBe(1);
      const { told, live } = crossing;
      const before = { ...told };
      for (let i = 0; i < 100; i++) {
        live.pass(SUMMER_DAY, GOLDEN_HOUR, 0.5, 0.2 + (0.6 * 3599) / 3600);
        live.update();
      }
      expect(told.colours).toBe(before.colours);
      expect(told.suns - before.suns).toBeLessThanOrEqual(1);
    });

    it('is quick for a chosen hour: the colours move in every frame, the grade’s table is of one hour, and it ends whole', () => {
      const one = ride(SUMMER_DAY);
      for (let i = 1; i < 120; i++) {
        const { changes } = one.look;
        one.live.pass(SUMMER_DAY, GOLDEN_HOUR, i / 120, i / 120, true);
        one.frame();
        expect(one.look.changes).toBe(changes + 1);
      }
      expect(one.lut.bakes).toBeGreaterThan(8);
      one.live.put(GOLDEN_HOUR);
      one.settle();
      const loaded = ride(GOLDEN_HOUR);
      loaded.frame();
      expect(one.drawn()).toBe(loaded.drawn());
    });

    it('blends the ramp’s bands between the hours alone', () => {
      const one = ride(SUMMER_DAY);
      const soft: number[] = [];
      for (const share of [0, 0.1, 0.5, 0.9, 1]) {
        one.live.pass(SUMMER_DAY, GOLDEN_HOUR, share, share);
        one.settle();
        soft.push(one.look.palette.rampSoft);
        expect(one.look.uniforms.uRampSoft.value).toBe(soft.at(-1));
      }
      expect(soft).toEqual([0, DAY_RAMP_SOFT.width / 2, DAY_RAMP_SOFT.width, DAY_RAMP_SOFT.width / 2, 0].map((v) => expect.closeTo(v, 9)));
    });

    it('changes the light’s place from the sun’s to the moon’s only while it is out, whatever bearing the day tells, and back at dawn', () => {
      for (const [from, to] of [[DUSK, NIGHT], [NIGHT, DUSK]] as const) for (const quick of [false, true]) {
        const one = ride(from);
        let moves = 0;
        for (let i = 0; i <= 600; i++) {
          const { sunAzimuthDeg, sunElevationDeg } = one.look.palette;
          one.live.pass(from, to, i / 600, i / 600, quick);
          one.frame();
          const { palette } = one.look;
          if (palette.sunAzimuthDeg === sunAzimuthDeg && palette.sunElevationDeg === sunElevationDeg) continue;
          moves++;
          // Out, or in the one step that brings the moon's first glimmer: this passage is of ten seconds.
          expect(Math.max(palette.discOut, palette.specularIntensity)).toBeLessThan(0.005);
          // Where the hour has the sun, the picture has it.
          expect(one.look.uniforms.uSunDir.value.distanceTo(sunDirection(palette, new Vector3()))).toBeLessThan(1e-6);
        }
        expect(moves).toBeGreaterThan(2);
        one.live.put(to);
        one.settle();
        const loaded = ride(to);
        loaded.frame();
        expect(one.look.palette).toEqual(to);
        expect(one.drawn()).toBe(loaded.drawn());
      }
    });

    it('asks for the carriage in the glass anew by DAY_LIGHT_STEP too, however often the light is made', () => {
      const one = ride(DUSK);
      let asked = 0;
      let left = 0;
      const live = new LiveHour({
        look: one.look,
        atmosphere: { setPalette: () => {}, setSun: () => {} },
        skyLight: {
          dear: false,
          following: true,
          get busy() {
            return left > 0;
          },
          finish: () => void (left = 0),
          renew: () => void (left = 7),
        },
        engine: one.engine,
        reflection: { renew: () => void asked++ },
      });
      for (let i = 0; i < 3600; i++) {
        live.pass(DUSK, NIGHT, i / 3600, i / 3600);
        live.update();
        left = Math.max(left - 1, 0);
      }
      expect(asked).toBeGreaterThan(0.8 / DAY_LIGHT_STEP.share);
      expect(asked).toBeLessThanOrEqual(1 + 1 / DAY_LIGHT_STEP.share);
      // The hour it comes to is whole.
      const before = asked;
      live.put(NIGHT);
      live.settle();
      expect(asked).toBeGreaterThan(before);
    });

    it('copies out the hour in force, or the one that waits to be', () => {
      const one = ride(SUMMER_DAY);
      const out = createSkies(SUMMER_DAY);
      one.live.put(GOLDEN_HOUR);
      one.live.copyTo(out);
      expect(out).toEqual({ clear: GOLDEN_HOUR, rainy: GOLDEN_HOUR });
      one.settle();
      one.live.pass(GOLDEN_HOUR, SUMMER_DAY, 0.5, 0.2);
      one.frame();
      one.live.copyTo(out);
      expect(out.clear).toEqual(one.look.palette);
      expect(out.clear.sunAzimuthDeg).not.toBe(GOLDEN_HOUR.sunAzimuthDeg);
    });

    it('lets the light follow by itself again once an hour is put', () => {
      const { live, light } = pass(true, (t) => t * 0.1, () => 0);
      expect(light.following).toBe(false);
      light.finish();
      live.put(SUMMER_DAY);
      live.settle();
      expect(light.following).toBe(true);
    });
  });

  describe('as the sky closes over', () => {
    const DAY = { clear: SUMMER_DAY, rainy: RAINY_DAY };
    const GOLDEN = { clear: GOLDEN_HOUR, rainy: RAINY_GOLDEN };
    const ease = (t: number): number => t * t * (3 - 2 * t);

    it('draws under a clear sky as an hour that knows no weather, told so in every frame', () => {
      const one = ride(SUMMER_DAY, true, DAY);
      const plain = ride(SUMMER_DAY);
      for (let i = 0; i < 12; i++) {
        one.live.overcast(0);
        one.frame();
        plain.frame();
      }
      expect(one.drawn()).toBe(plain.drawn());
      expect([one.live.busy, one.counts.renews]).toEqual([false, plain.counts.renews]);
    });

    it('comes by steps too small to see to the rain, whole, and back to the very clear hour', () => {
      const one = ride(SUMMER_DAY, true, DAY);
      const before = one.drawn();
      let last = 0;
      for (const way of [(t: number) => ease(t), (t: number) => ease(1 - t)]) {
        for (let i = 1; i <= 2000; i++) {
          one.live.overcast(way(i / 2000));
          one.frame();
          // The light holds the colours still for the few frames it is made in.
          expect(Math.abs(one.look.palette.cloudCover - last)).toBeLessThan(0.012);
          last = one.look.palette.cloudCover;
        }
        one.settle();
        const loaded = ride(way(1) ? RAINY_DAY : SUMMER_DAY);
        loaded.frame();
        expect(one.drawn()).toBe(loaded.drawn());
        expect(one.skyLight.following).toBe(true);
      }
      expect(one.drawn()).toBe(before);
    });

    it('changes nothing while it rests, and moves no oftener than by its step', () => {
      const one = ride(mixHours(SUMMER_DAY, RAINY_DAY, 0.4), true, DAY, 0.4);
      const { changes } = one.look;
      for (let i = 0; i < 20; i++) {
        one.live.overcast(0.4);
        one.frame();
      }
      expect(one.look.changes).toBe(changes);
      const frames = 400;
      for (let i = 1; i <= frames; i++) {
        one.live.overcast(0.4 + (i * WEATHER_STEP) / 8);
        one.frame();
      }
      expect(one.look.changes - changes).toBeLessThanOrEqual(frames / 8 + 1);
    });

    it('lights no lamp of the picture until about half the sky is gone, before a shower and after it (#347)', () => {
      const one = ride(SUMMER_DAY, true, DAY);
      const { uLampsOn, uLampPool } = one.look.uniforms;
      for (const way of [(k: number) => k, (k: number) => 1 - k]) {
        for (let i = 0; i <= 50; i++) {
          const cover = way(i / 50);
          one.live.overcast(cover);
          one.settle();
          const lamps = [uLampsOn.value, uLampPool.value];
          if (cover <= 0.4) expect(lamps).toEqual([0, 0]);
          else if (cover === 1) expect(lamps).toEqual([RAINY_DAY.lampsOn, RAINY_DAY.lampPool]);
          else if (cover > 0.5) expect(Math.min(...lamps)).toBeGreaterThan(0);
        }
      }
    });

    it('goes its own way while the day passes: between both hours and both skies, and no light turned but by the day', () => {
      const one = ride(SUMMER_DAY, true, DAY);
      for (let i = 1; i <= 900; i++) {
        one.live.overcast(ease(i / 900));
        one.live.pass(DAY, GOLDEN, (0.6 * i) / 900, (0.6 * i) / 900);
        one.frame();
      }
      for (let i = 0; i < 20; i++) {
        one.live.overcast(1);
        one.live.pass(DAY, GOLDEN, 0.6, 0.6);
        one.frame();
      }
      const due = mixHours(RAINY_DAY, RAINY_GOLDEN, 0.6);
      for (const key of ['shadowTint', 'fogDensity', 'cloudTop', 'cloudCover', 'exposure'] as const) expect(one.look.palette[key], key).toBeCloseTo(due[key], 1);
      one.live.put(GOLDEN);
      one.settle();
      const loaded = ride(RAINY_GOLDEN);
      loaded.frame();
      expect(one.drawn()).toBe(loaded.drawn());
    });

    it('comes at once where the loop is stopped, and within its seconds where the rider chose it', () => {
      const still = ride(SUMMER_DAY, false, DAY);
      still.live.overcast(1);
      expect([still.live.busy, still.counts.draws]).toEqual([false, 1]);
      expect(still.look.palette).toEqual(RAINY_DAY);
      const one = ride(SUMMER_DAY, true, DAY);
      for (let i = 1; i <= 360; i++) {
        one.live.overcast(i / 360, true);
        one.frame();
        expect(one.look.palette.cloudCover).toBeCloseTo(i / 360, 6);
      }
      one.live.overcast(1);
      one.settle();
      const loaded = ride(RAINY_DAY);
      loaded.frame();
      expect(one.drawn()).toBe(loaded.drawn());
    });
  });
});
