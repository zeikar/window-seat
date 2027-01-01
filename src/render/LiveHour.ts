import { DAY_LIGHT_STEP, DAY_RAMP_SOFT, DAY_STEP, WEATHER_STEP } from '../config';
import type { Atmosphere } from './atmosphere/luts';
import type { Engine } from './Engine';
import { changesLight, clearOf, closeOverInto, createHour, createSkies, mixSkiesInto, rainyOf, type Hour, type HourBuffer, type SkiesBuffer } from './hours';
import type { SkyLight } from './light/ibl';
import { applyPalette, type Look } from './toon';
import type { GlassReflection } from './tunnelGlass';

/** What an hour reaches: everything that takes something from the palette, but for what only reads the look's uniforms. */
export interface HourParts {
  readonly look: Look;
  readonly atmosphere: Pick<Atmosphere, 'setPalette' | 'setSun'>;
  readonly skyLight: Pick<SkyLight, 'busy' | 'finish' | 'dear' | 'following' | 'renew'>;
  readonly engine: Pick<Engine, 'setHour' | 'startGrade' | 'gradeBusy' | 'renewGrade' | 'looping' | 'hidden' | 'redraw'>;
  readonly reflection: Pick<GlassReflection, 'renew'>;
}

/**
 * The hour in force while riding (#152): the one way in for another. {@link put} it and the whole
 * picture follows, in place, on every preset: no texture, program, geometry or target is made.
 *
 * What is cheap changes at once, in one frame: every uniform (toon.ts, applyPalette), the sun with
 * its shadows and the sky's table (Atmosphere.setPalette), the exposure, the post chain's looks and
 * Low's grade (Engine.setHour). What is dear follows, each frame doing a bounded part of it: the sky's
 * light, and its reflection from Medium up (SkyLight.update: a face of the cube a frame, then the
 * filter; on Low, an eighth of the CPU's), the grade's LUT (GradeLut.step), and the glass's
 * reflection, only when it is next seen. Each keeps its old one in force until the new one is whole.
 *
 * One hour is taken up at a time, and the next only when the last is whole, some eight frames on: so
 * nothing is ever made of two hours, however often another is asked for. Of those asked for
 * meanwhile the last one wins.
 *
 * While the day passes (#138) the hour comes by {@link pass} instead, every frame, and each thing moves as
 * often as it must and can afford: the sun with its shadows and all that is a uniform in steps too small to
 * see (DAY_STEP), the dear things seldom (DAY_LIGHT_STEP; where the light is cheap, on Low, with the colours). The
 * colours stand still while those are made, so each is of one hour still, a little behind the rest. The sun
 * alone goes on, as the clouds do: a shadow that stopped would be seen to. But from the sun to the moon (#139) the light
 * changes its place in the dark between them, with the colours that put it out (hours.ts, handOver).
 *
 * The sky closes and opens over the hour (#189): an hour comes as two, under a clear sky and under a closed one
 * (hours.ts, Skies), and the picture is as far between them as {@link overcast} says. So hour and
 * weather each go their own way, and either may move while the other does. It moves in steps as the
 * day does, and once it comes to rest the picture is exactly that sky's.
 *
 * Out of sight, where the ride goes on to be heard (#207), hour and weather are only told of, and nothing is put in force
 * or drawn (#334): a {@link settle} when the page is seen again does the whole of it once.
 */
export class LiveHour {
  private readonly parts: HourParts;
  /** The hour last asked for, and the one there now: written over, so an hour put is its asker's to change. */
  private readonly wanted: SkiesBuffer;
  private readonly skies: SkiesBuffer;
  /** What is in force: the hour there now, as far closed over as the sky is. */
  private readonly inForce: HourBuffer;
  private asked = false;
  private coming = false;
  /** How far the sky is closed over (0–1), as last told and a frame before, and what of it the colours and the light are made for. */
  private cover: number;
  private coverBefore: number;
  private coverInForce: number;
  private lightCover: number;
  /** The rider's choice of a sky is on its way: it comes within seconds. */
  private coverQuick = false;
  /** The day passing: the hours it is between, and how far the colours and the sun's bearing are from the one to the other. */
  private passing = false;
  private quick = false;
  private from: Hour;
  private to: Hour;
  private share = 0;
  private sun = 0;
  /** The share whose colours are in force, and the share and the bearing (degrees) the light was set out at. */
  private shareInForce = Number.NaN;
  private lightShare = Number.NaN;
  private lightSunDeg = Number.NaN;
  /** The share, and the sky's cover, the glass's picture of the carriage was last asked for at. */
  private glassShare = Number.NaN;
  private glassCover: number;
  private renewing = false;
  /** The day has passed on out of sight. */
  private behind = false;
  private count = 0;

  /** `hour` and `overcast` are what the look was made at: by itself, its palette is the same under any sky. */
  constructor(parts: HourParts, hour: Hour = parts.look.palette, overcast = 0) {
    this.parts = parts;
    this.wanted = createSkies(hour);
    this.skies = createSkies(hour);
    this.inForce = createHour(parts.look.palette);
    this.from = this.to = this.skies;
    this.cover = this.coverBefore = this.coverInForce = this.lightCover = this.glassCover = overcast;
  }

  /** Whether an hour is still waiting, or something of the one in force still to be renewed. */
  get busy(): boolean {
    return this.asked || this.renewing || this.behind || this.cover !== this.coverInForce || this.coverInForce !== this.lightCover;
  }

  /** Whether an hour that was {@link put} is still to be whole, whatever the weather does meanwhile. */
  get arriving(): boolean {
    return this.coming;
  }

  /** How many hours have been put in force since the start. */
  get changes(): number {
    return this.count;
  }

  /** How far the stars are out at the hour there now, seen or not: for what is heard by them. */
  get starsNow(): number {
    if (this.asked) return this.starsOf(this.wanted);
    if (!this.passing) return this.starsOf(this.skies);
    const from = this.starsOf(this.from);
    return from + (this.starsOf(this.to) - from) * this.share;
  }

  private starsOf(hour: Hour): number {
    const { stars } = clearOf(hour);
    return stars + (rainyOf(hour).stars - stars) * this.cover;
  }

  /**
   * Put an hour in force. It is copied, so the caller may write over it. While the loop runs it starts
   * at the next frame that can take it up; a stopped one (paused) gets the whole of it now and
   * is drawn again. Allocates nothing.
   */
  put(hour: Hour): void {
    mixSkiesInto(hour, hour, 0, this.wanted);
    this.asked = this.coming = true;
    this.passing = false;
    if (!this.parts.engine.looping) this.settle();
  }

  /**
   * The day passes: be at the hour `share` (0–1) of the way between two hours, the sun's bearing at the share
   * `sun` of its own. Asked every frame, by steps too small to see; it ends with a {@link put} of the
   * hour it comes to. The hours are kept, not copied. Allocates nothing.
   *
   * `quick` is for a rider's choice, a whole passage in a second or two: the colours move in every frame then, and
   * the light is made again as soon as it is made, the faces of one capture some frames of the way apart. The put at the end
   * makes all of it for its hour.
   */
  pass(from: Hour, to: Hour, share: number, sun: number, quick = false): void {
    if (!this.passing || from !== this.from || to !== this.to) {
      this.passing = true;
      this.shareInForce = this.lightShare = this.lightSunDeg = this.glassShare = Number.NaN;
      this.from = from;
      this.to = to;
    }
    this.share = share;
    this.sun = sun;
    this.quick = quick;
  }

  /** How far the sky is closed over (0–1): tell it every frame, before {@link update}. Where the loop is stopped the picture is there at once, as for {@link put}. `quick` is for a sky the rider chose, on its way. */
  overcast(amount: number, quick = false): void {
    this.cover = amount;
    this.coverQuick = quick;
    if (!this.parts.engine.looping) this.settle();
  }

  /** Write the hour there now, or the one waiting to be, over `out`, under both skies. */
  copyTo(out: SkiesBuffer): void {
    const hour = this.asked ? this.wanted : this.skies;
    mixSkiesInto(hour, hour, 0, out);
  }

  /** The frame's part of a change: call once a frame, before the sky's light and the carriage follow. Allocates nothing. */
  update(): void {
    const { engine, skyLight } = this.parts;
    if (engine.hidden) {
      this.behind ||= this.passing;
      this.coverBefore = this.cover;
      return;
    }
    if (this.asked) {
      if (!this.renewing && !skyLight.busy) this.begin();
    } else if (this.passing || this.cover !== this.coverInForce || this.coverInForce !== this.lightCover) this.step();
    this.coverBefore = this.cover;
    if (!this.renewing) return;
    engine.renewGrade();
    if (!engine.gradeBusy && !skyLight.busy) this.end();
  }

  /** The whole of a change under way or asked for, now, drawn again where the loop is stopped; out of sight, nothing yet. Never from the frame callback. */
  settle(): void {
    const { engine, skyLight } = this.parts;
    if (!this.busy || engine.hidden) return;
    for (;;) {
      while (engine.gradeBusy) engine.renewGrade();
      skyLight.finish();
      if (this.renewing) this.end();
      if (this.asked) this.begin();
      else if (this.behind) {
        // As the next frame would, however far the day has come; at an hour of its own it is there already.
        this.behind = false;
        if (this.passing) this.step();
      } else if (this.busy) this.enforce(this.skies);
      else break;
    }
    engine.redraw();
  }

  private begin(): void {
    this.asked = false;
    this.count++;
    this.enforce(this.wanted);
  }

  /** Put both skies of an hour in force, all of what they reach started. */
  private enforce(hour: SkiesBuffer): void {
    const { look, atmosphere, engine, skyLight } = this.parts;
    this.renewing = true;
    skyLight.following = true;
    mixSkiesInto(hour, hour, 0, this.skies);
    this.closeOver();
    this.lightCover = this.coverInForce;
    applyPalette(look, this.inForce);
    atmosphere.setPalette(this.inForce);
    engine.setHour(this.inForce);
  }

  /** The hour there now, its sky as far closed as it is. */
  private closeOver(): void {
    closeOverInto(this.skies, this.cover, this.inForce);
    this.coverInForce = this.cover;
  }

  /** The day's next step, or the sky's, if it has gone far enough for one. */
  private step(): void {
    const { atmosphere, skyLight, engine } = this.parts;
    const { inForce, skies, passing, share, cover } = this;
    skyLight.following = false;
    const from = clearOf(this.from);
    const to = clearOf(this.to);
    const own = !passing || changesLight(from, to);
    const sunDeg = own ? inForce.sunAzimuthDeg : from.sunAzimuthDeg + (to.sunAzimuthDeg - from.sunAzimuthDeg) * this.sun;
    const moved = !(Math.abs(sunDeg - inForce.sunAzimuthDeg) < DAY_STEP.sunDeg);
    if ((passing && this.quick) || this.coverQuick) {
      // The table reads the grade as it bakes: whole before that moves on.
      while (engine.gradeBusy) engine.renewGrade();
      this.colour(sunDeg, own);
      if (!this.renewing) this.renewLight(inForce.sunAzimuthDeg);
      return;
    }
    // Come to rest, the sky is exactly as far closed as it is.
    const resting = cover === this.coverBefore;
    const due = (passing && !(Math.abs(share - this.shareInForce) < DAY_STEP.share)) || (cover !== this.coverInForce && (resting || Math.abs(cover - this.coverInForce) >= WEATHER_STEP));
    // The clouds' drift may have set the light out by itself: the table goes with it.
    if (skyLight.busy) {
      if (!this.renewing) this.renewLight(inForce.sunAzimuthDeg);
    } else if (!this.renewing && due) {
      this.colour(sunDeg, own);
      if (!skyLight.dear || this.lightBehind(inForce.sunAzimuthDeg, resting)) this.renewLight(inForce.sunAzimuthDeg);
      return;
    }
    if (moved) {
      skies.clear.sunAzimuthDeg = skies.rainy.sunAzimuthDeg = inForce.sunAzimuthDeg = sunDeg;
      atmosphere.setSun(sunDeg, inForce.sunElevationDeg);
    }
    if (!this.renewing && this.lightBehind(sunDeg, resting)) this.renewLight(sunDeg);
  }

  /** The colours and the sun of the share now, in force at the next draw; its bearing the mix's `own`, where the light changes. */
  private colour(sunDeg: number, own: boolean): void {
    const { look, atmosphere, engine } = this.parts;
    const { inForce, skies, share } = this;
    if (this.passing) {
      mixSkiesInto(this.from, this.to, share, skies);
      // Between two hours, and only there, the ramp's bands blend.
      const t = Math.min(Math.min(share, 1 - share) / DAY_RAMP_SOFT.over, 1);
      const soft = DAY_RAMP_SOFT.width * t * t * (3 - 2 * t);
      skies.clear.rampSoft = Math.max(skies.clear.rampSoft, soft);
      skies.rainy.rampSoft = Math.max(skies.rainy.rampSoft, soft);
      if (!own) skies.clear.sunAzimuthDeg = skies.rainy.sunAzimuthDeg = sunDeg;
      this.shareInForce = share;
    }
    this.closeOver();
    applyPalette(look, inForce);
    atmosphere.setPalette(inForce);
    engine.setHour(inForce, false);
  }

  /** Whether the light in force is too far from the colours', the sky's cover `resting` or on its way. */
  private lightBehind(sunDeg: number, resting: boolean): boolean {
    const { share, sunDeg: turn } = DAY_LIGHT_STEP;
    if (this.passing && !(Math.abs(this.shareInForce - this.lightShare) < share && Math.abs(sunDeg - this.lightSunDeg) < turn)) return true;
    return resting && this.cover === this.coverInForce ? this.lightCover !== this.coverInForce : Math.abs(this.coverInForce - this.lightCover) >= share;
  }

  /** The dear things for the colours in force, over the next frames. */
  private renewLight(sunDeg: number): void {
    this.renewing = true;
    this.lightShare = this.shareInForce;
    this.lightSunDeg = sunDeg;
    this.lightCover = this.coverInForce;
    this.parts.skyLight.renew();
    this.parts.engine.startGrade();
  }

  private end(): void {
    this.renewing = false;
    this.coming = this.asked;
    const passing = this.passing && !this.asked;
    const moving = passing || this.cover !== this.coverInForce;
    if (!moving) this.parts.skyLight.following = true;
    // By night the glass is seen in the open too, and Low's light is made ten times a second.
    const { share } = DAY_LIGHT_STEP;
    if (moving && !(passing && !(Math.abs(this.shareInForce - this.glassShare) < share)) && Math.abs(this.coverInForce - this.glassCover) < share) return;
    this.glassShare = this.shareInForce;
    this.glassCover = this.coverInForce;
    this.parts.reflection.renew();
  }
}
