import type { Palette } from '../palette';
import type { Atmosphere } from './atmosphere/luts';
import type { Engine } from './Engine';
import { copyHour, createHour, type HourBuffer } from './hours';
import type { SkyLight } from './light/ibl';
import { applyPalette, type Look } from './toon';
import type { GlassReflection } from './tunnelGlass';

/** What an hour reaches: everything that takes something from the palette, but for what only reads the look's uniforms. */
export interface HourParts {
  readonly look: Look;
  readonly atmosphere: Pick<Atmosphere, 'setPalette'>;
  readonly skyLight: Pick<SkyLight, 'busy' | 'finish'>;
  readonly engine: Pick<Engine, 'setHour' | 'gradeBusy' | 'renewGrade' | 'looping' | 'redraw'>;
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
 * meanwhile the last one wins. A passing day (#138) may so ask every frame.
 */
export class LiveHour {
  private readonly parts: HourParts;
  /** The hour last asked for, and the one in force: written over, so an hour put is its asker's to change. */
  private readonly wanted: HourBuffer;
  private readonly inForce: HourBuffer;
  private asked = false;
  private renewing = false;
  private count = 0;

  constructor(parts: HourParts) {
    this.parts = parts;
    this.wanted = createHour(parts.look.palette);
    this.inForce = createHour(parts.look.palette);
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
    if (!this.parts.engine.looping) this.settle();
  }

  /** The frame's part of a change: call once a frame, before the sky's light and the carriage follow. Allocates nothing. */
  update(): void {
    const { engine, skyLight } = this.parts;
    if (this.asked && !this.renewing && !skyLight.busy) this.begin();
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
    copyHour(this.wanted, this.inForce);
    applyPalette(look, this.inForce);
    atmosphere.setPalette(this.inForce);
    engine.setHour(this.inForce);
  }

  private end(): void {
    this.renewing = false;
    this.parts.reflection.renew();
  }
}
