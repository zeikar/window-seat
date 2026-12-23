import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Color, Vector2, Vector3, Vector4, type WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { GOLDEN_HOUR, SUMMER_DAY, type Palette } from '../palette';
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
import { createLook } from './toon';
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
});
