import { DAY_LIGHT_STEP, DAY_RAMP_SOFT, DAY_STEP } from '../config';
import type { Palette } from '../palette';
import type { Atmosphere } from './atmosphere/luts';
import type { Engine } from './Engine';
import { changesLight, copyHour, createHour, mixHoursInto, type HourBuffer } from './hours';
import type { SkyLight } from './light/ibl';
import { applyPalette, type Look } from './toon';
import type { GlassReflection } from './tunnelGlass';

/** What an hour reaches: everything that takes something from the palette, but for what only reads the look's uniforms. */
export interface HourParts {
  readonly look: Look;
  readonly atmosphere: Pick<Atmosphere, 'setPalette' | 'setSun'>;
  readonly skyLight: Pick<SkyLight, 'busy' | 'finish' | 'dear' | 'following' | 'renew'>;
  readonly engine: Pick<Engine, 'setHour' | 'startGrade' | 'gradeBusy' | 'renewGrade' | 'looping' | 'redraw'>;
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
 */
export class LiveHour {
  private readonly parts: HourParts;
  /** The hour last asked for, and the one in force: written over, so an hour put is its asker's to change. */
  private readonly wanted: HourBuffer;
  private readonly inForce: HourBuffer;
  private asked = false;
  /** The day passing: the hours it is between, and how far the colours and the sun's bearing are from the one to the other. */
  private passing = false;
  private quick = false;
  private from: Palette;
  private to: Palette;
  private share = 0;
  private sun = 0;
  /** The share whose colours are in force, and the share and the bearing (degrees) the light was set out at. */
  private shareInForce = Number.NaN;
  private lightShare = Number.NaN;
  private lightSunDeg = Number.NaN;
  /** The share the glass's picture of the carriage was last asked for at. */
  private glassShare = Number.NaN;
  private renewing = false;
  private count = 0;

  constructor(parts: HourParts) {
    this.parts = parts;
    this.wanted = createHour(parts.look.palette);
    this.inForce = createHour(parts.look.palette);
    this.from = this.to = this.inForce;
  }

  /** Whether an hour is still waiting, or something of the one in force still to be renewed. */
  get busy(): boolean {
    return this.asked || this.renewing;
  }

  /** How many hours have been put in force since the start. */
  get changes(): number {
    return this.count;
  }

  /**
   * Put an hour in force. It is copied, so the caller may write over it. While the loop runs it starts
   * at the next frame that can take it up; a stopped one (paused, hidden) gets the whole of it now and
   * is drawn again. Allocates nothing.
   */
  put(hour: Palette): void {
    copyHour(hour, this.wanted);
    this.asked = true;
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
  pass(from: Palette, to: Palette, share: number, sun: number, quick = false): void {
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

  /** Write the hour in force, or the one waiting to be, over `out`. */
  copyTo(out: HourBuffer): void {
    copyHour(this.asked ? this.wanted : this.inForce, out);
  }

  /** The frame's part of a change: call once a frame, before the sky's light and the carriage follow. Allocates nothing. */
  update(): void {
    const { engine, skyLight } = this.parts;
    if (this.asked) {
      if (!this.renewing && !skyLight.busy) this.begin();
    } else if (this.passing) this.step();
    if (!this.renewing) return;
    engine.renewGrade();
    if (!engine.gradeBusy && !skyLight.busy) this.end();
  }

  /** The whole of a change under way or asked for, now, drawn again where the loop is stopped. Never from the frame callback. */
  settle(): void {
    if (!this.busy) return;
    const { engine, skyLight } = this.parts;
    for (;;) {
      while (engine.gradeBusy) engine.renewGrade();
      skyLight.finish();
      if (this.renewing) this.end();
      if (!this.asked) break;
      this.begin();
    }
    engine.redraw();
  }

  private begin(): void {
    const { look, atmosphere, engine } = this.parts;
    this.asked = false;
    this.renewing = true;
    this.count++;
    this.parts.skyLight.following = true;
    copyHour(this.wanted, this.inForce);
    applyPalette(look, this.inForce);
    atmosphere.setPalette(this.inForce);
    engine.setHour(this.inForce);
  }

  /** The day's next step, if it has gone far enough for one. */
  private step(): void {
    const { atmosphere, skyLight, engine } = this.parts;
    const { inForce, share } = this;
    skyLight.following = false;
    const handOver = changesLight(this.from, this.to);
    const sunDeg = handOver ? inForce.sunAzimuthDeg : this.from.sunAzimuthDeg + (this.to.sunAzimuthDeg - this.from.sunAzimuthDeg) * this.sun;
    const moved = !(Math.abs(sunDeg - inForce.sunAzimuthDeg) < DAY_STEP.sunDeg);
    if (this.quick) {
      // The table reads the grade as it bakes: whole before that moves on.
      while (engine.gradeBusy) engine.renewGrade();
      this.colour(sunDeg, handOver);
      if (!this.renewing) this.renewLight(inForce.sunAzimuthDeg);
      return;
    }
    // The clouds' drift may have set the light out by itself: the table goes with it.
    if (skyLight.busy) {
      if (!this.renewing) this.renewLight(inForce.sunAzimuthDeg);
    } else if (!this.renewing && !(Math.abs(share - this.shareInForce) < DAY_STEP.share)) {
      this.colour(sunDeg, handOver);
      if (!skyLight.dear || this.lightBehind(inForce.sunAzimuthDeg)) this.renewLight(inForce.sunAzimuthDeg);
      return;
    }
    if (!moved) return;
    inForce.sunAzimuthDeg = sunDeg;
    atmosphere.setSun(sunDeg, inForce.sunElevationDeg);
    if (!this.renewing && this.lightBehind(sunDeg)) this.renewLight(sunDeg);
  }

  /** The colours and the sun of the share now, in force at the next draw; its bearing the mix's `own`, where the light changes. */
  private colour(sunDeg: number, own: boolean): void {
    const { look, atmosphere, engine } = this.parts;
    const { inForce, share } = this;
    mixHoursInto(this.from, this.to, share, inForce);
    if (!own) inForce.sunAzimuthDeg = sunDeg;
    // Between two hours, and only there, the ramp's bands blend.
    const t = Math.min(Math.min(share, 1 - share) / DAY_RAMP_SOFT.over, 1);
    inForce.rampSoft = Math.max(inForce.rampSoft, DAY_RAMP_SOFT.width * t * t * (3 - 2 * t));
    this.shareInForce = share;
    applyPalette(look, inForce);
    atmosphere.setPalette(inForce);
    engine.setHour(inForce, false);
  }

  private lightBehind(sunDeg: number): boolean {
    const { share, sunDeg: turn } = DAY_LIGHT_STEP;
    return !(Math.abs(this.shareInForce - this.lightShare) < share && Math.abs(sunDeg - this.lightSunDeg) < turn);
  }

  /** The dear things for the colours in force, over the next frames. */
  private renewLight(sunDeg: number): void {
    this.renewing = true;
    this.lightShare = this.shareInForce;
    this.lightSunDeg = sunDeg;
    this.parts.skyLight.renew();
    this.parts.engine.startGrade();
  }

  private end(): void {
    this.renewing = false;
    // By night the glass is seen in the open too, and Low's light is made ten times a second.
    if (this.passing && !this.asked && Math.abs(this.shareInForce - this.glassShare) < DAY_LIGHT_STEP.share) return;
    this.glassShare = this.shareInForce;
    this.parts.reflection.renew();
  }
}
