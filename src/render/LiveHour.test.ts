import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Color, Vector2, Vector3, Vector4, type WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { DAY_LIGHT_STEP, DAY_RAMP_SOFT, DAY_STEP } from '../config';
import { DUSK, GOLDEN_HOUR, NIGHT, SUMMER_DAY, type Palette } from '../palette';
import { stripComments } from '../testing/source';
import { Atmosphere } from './atmosphere/luts';
import { CABIN_OPENING } from './Carriage';
import { Engine } from './Engine';
import { createHour, HOUR_FIELDS, mixHours } from './hours';
import { CabinLight } from './light/cabin';
import { SkyLight } from './light/ibl';
import { LiveHour } from './LiveHour';
import { createGradeUniforms } from './post/grade';
import { GradeLut } from './post/lut';
import type { Sky } from './Sky';
import { createLook, sunDirection } from './toon';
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
function ride(hour: Palette, looping = true) {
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
  const live = new LiveHour({ look, atmosphere, skyLight, engine, reflection: { renew: () => counts.renews++ } });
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
    expect(look.palette).toEqual(GOLDEN_HOUR);
    frame();
    expect(look.palette).toEqual(SUMMER_DAY);
    expect(engine.renderer.toneMappingExposure).toBe(SUMMER_DAY.exposure);
    let frames = 1;
    for (; live.busy; frames++) {
      if (skyLight.busy) expect(sh()).toEqual(old);
      if (engine.gradeBusy) expect(lut.bakes).toBe(1);
      expect(counts.renews).toBe(0);
      frame();
    }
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
    one.settle();
    expect(one.live.changes).toBe(2);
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
      const out = createHour(SUMMER_DAY);
      one.live.put(GOLDEN_HOUR);
      one.live.copyTo(out);
      expect(out).toEqual(GOLDEN_HOUR);
      one.settle();
      one.live.pass(GOLDEN_HOUR, SUMMER_DAY, 0.5, 0.2);
      one.frame();
      one.live.copyTo(out);
      expect(out).toEqual(one.look.palette);
      expect(out.sunAzimuthDeg).not.toBe(GOLDEN_HOUR.sunAzimuthDeg);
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
});
