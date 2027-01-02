import { GLASS_RAIN as G } from '../config';
import { createRandom, hash, type Random } from './random';

/*
 * The rain on the outside of the window (#190): drops land, sit, grow and dry; now and then a big one lets go and
 * runs, taking up those it meets and leaving a wake. Standing it runs down, wandering; the faster the train, the
 * more its wind bends the way back along the glass (+x: frame right, as the train runs towards frame left).
 *
 * In metres on the glass, `x` to the right and `y` up. It steps at its own fixed rate, so 30 and 60 frames a second
 * show the same rain, and the same seed on the same ride has the same. No Three.js; it allocates nothing once made.
 */

/** How many points a runner's wake has. */
export const WAKE_POINTS = 22;

const SALT_GLASS = 0x9001;

export interface GlassPane {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
}

/** What the glass goes through in a frame. */
export interface GlassWeather {
  /** How hard it rains on the glass (0–1): none in a tunnel. */
  rain: number;
  /** The ride's speed (m/s). */
  speed: number;
  /** The knock of a rail joint (sim/sway.ts, railJointBump), 0 for none. */
  bump: number;
  /** Less motion: fewer runners, and slower. */
  calm: boolean;
  /** It is snow that falls: a few flakes, which melt where they stick. */
  snow?: boolean;
}

export class GlassRain {
  /** The drops that sit: place, radius now and the radius it grows to, and how much of a flake it still is (0 for a drop). A radius of 0 is no drop. */
  readonly beads: { readonly x: Float32Array; readonly y: Float32Array; readonly r: Float32Array; readonly full: Float32Array; readonly ice: Float32Array };
  /** The drops that run: place, radius, velocity and, once over, 1. A radius of 0 is none. */
  readonly runners: { readonly x: Float32Array; readonly y: Float32Array; readonly r: Float32Array; readonly vx: Float32Array; readonly vy: Float32Array };
  /** Each runner's wake, `WAKE_POINTS` a runner, the newest first: place, age (s) and half its width. An age of -1 is no point. */
  readonly wake: { readonly x: Float32Array; readonly y: Float32Array; readonly age: Float32Array; readonly w: Float32Array };
  /** The way a drop is drawn along the glass now: unit, its lean from straight down (rad), and how near level (0–1). */
  lean = 0;
  /** Time past the last whole step (s): what is drawn runs on by it. */
  left = 0;
  private readonly pane: GlassPane;
  private readonly seed: number;
  private random: Random;
  private readonly runs: { readonly path: Float32Array; readonly next: Float32Array; readonly seed: Float32Array; readonly live: Uint8Array };
  private landing = 0;
  private starting = 0;
  private clock = 0;
  private wet = 0;
  private nearX = 0;
  private nearY = 0;

  constructor(seed: number, pane: GlassPane, beads: number, runners: number) {
    this.pane = pane;
    this.seed = hash(seed, 0, SALT_GLASS);
    this.random = createRandom(this.seed);
    const floats = (n: number): Float32Array => new Float32Array(n);
    this.beads = { x: floats(beads), y: floats(beads), r: floats(beads), full: floats(beads), ice: floats(beads) };
    this.runners = { x: floats(runners), y: floats(runners), r: floats(runners), vx: floats(runners), vy: floats(runners) };
    this.runs = { path: floats(runners), next: floats(runners), seed: floats(runners), live: new Uint8Array(runners) };
    const points = runners * WAKE_POINTS;
    this.wake = { x: floats(points), y: floats(points), age: floats(points).fill(-1), w: floats(points) };
  }

  /** Whether the glass is dry: nothing to draw. */
  get dry(): boolean {
    return this.wet === 0;
  }

  /** How many drops sit and run. */
  get count(): { readonly beads: number; readonly runners: number } {
    const some = (list: Float32Array): number => list.reduce((n, r) => n + (r > 0 ? 1 : 0), 0);
    return { beads: some(this.beads.r), runners: some(this.runners.r) };
  }

  /** Wipe the glass dry. */
  clear(): void {
    for (const lists of [this.beads, this.runners, this.wake]) for (const list of Object.values(lists)) list.fill(0);
    this.runs.live.fill(0);
    this.wake.age.fill(-1);
    this.landing = this.starting = this.left = this.wet = 0;
  }

  /** The glass as it is after a while of this weather, whatever was on it: for a frame that stays on screen, and at the start. */
  settle(weather: GlassWeather, seconds = 40): void {
    this.clear();
    // The same drops each time.
    this.random = createRandom(this.seed);
    this.clock = 0;
    this.lean = leanAt(weather.speed);
    if (!(weather.rain > 0)) return;
    const still = { ...weather, bump: 0 };
    for (let t = 0; t < seconds; t += 3 * G.stepS) this.step(still, 3 * G.stepS);
  }

  /** Let `dt` seconds pass. */
  update(dt: number, weather: GlassWeather): void {
    if (!(dt > 0)) return;
    if (this.dry && !(weather.rain > 0)) {
      this.lean = leanAt(weather.speed);
      return;
    }
    this.left += dt;
    while (this.left >= G.stepS - 1e-6) {
      this.left = Math.max(this.left - G.stepS, 0);
      this.step(weather, G.stepS);
    }
  }

  private step(weather: GlassWeather, h: number): void {
    const { rain, speed, calm } = weather;
    this.clock += h;
    this.lean += (leanAt(speed) - this.lean) * Math.min(h / G.turnS, 1);
    const snow = weather.snow === true;
    this.landing += rain * (snow ? G.flakes.perS : G.perS) * h;
    while (this.landing >= 1) {
      this.landing--;
      if (snow) this.stick();
      else this.land();
    }
    const { r, full, ice } = this.beads;
    const dry = G.dryMS * h * (1 + speed / G.dryWind) * (snow ? G.flakes.dry : rain > 0 ? 1 : G.dryAfter);
    let any = 0;
    for (let i = 0; i < r.length; i++) {
      if (full[i]! <= 0) continue;
      if (ice[i]! > 0) {
        // A flake: it draws together as it melts, and only then dries.
        const gone = Math.min(h / G.flakes.meltS, ice[i]!);
        full[i] = full[i]! * (1 - (1 - G.flakes.drop) * gone);
        ice[i] = ice[i]! - gone;
      } else full[i] = Math.max(full[i]! - dry, 0);
      // A drop spreads as it lands, and shrinks with what is left of it.
      r[i] = full[i]! < 0.0026 ? 0 : r[i]! + (full[i]! - r[i]!) * Math.min(h * 14, 1);
      if (r[i] === 0) full[i] = 0;
      else any++;
    }
    const { start } = G;
    const moving = Math.min(speed / start.atSpeed, 1);
    this.starting += (snow ? 0 : rain) * h * (start.standing + (start.moving - start.standing) * moving) * (calm ? G.calm.runners : 1);
    if (this.starting >= 1) {
      this.starting--;
      this.letGo(moving, calm);
    }
    for (let i = 0; i < this.runs.live.length; i++) any += this.run(i, weather, h, moving);
    this.wet = any;
  }

  /** A drop falls on the glass: beside others, or into one. */
  private land(): void {
    const { x0, x1, y0, y1 } = this.pane;
    const u = this.random.next();
    // Some come in clusters, about where the last one of its own fell.
    if (this.random.next() >= G.cluster.share) {
      this.nearX = this.random.range(x0, x1);
      this.nearY = this.random.range(y0, y1);
    }
    const x = this.nearX + this.random.range(-1, 1) * G.cluster.m;
    const y = this.nearY + this.random.range(-1, 1) * G.cluster.m;
    this.put(x, y, G.radius[0] + (G.radius[1] - G.radius[0]) * u ** 4);
  }

  /** A flake sticks to the glass, where there is none yet. */
  private stick(): void {
    const { x0, x1, y0, y1 } = this.pane;
    const { full, ice } = this.beads;
    const free = full.findIndex(empty);
    this.put(this.random.range(x0, x1), this.random.range(y0, y1), this.random.range(G.flakes.radius[0], G.flakes.radius[1]));
    if (free >= 0 && full[free]! > 0) ice[free] = 1;
  }

  private put(x: number, y: number, radius: number): void {
    const b = this.beads;
    let free = -1;
    for (let i = 0; i < b.r.length; i++) {
      const full = b.full[i]!;
      if (full <= 0) {
        if (free < 0) free = i;
        continue;
      }
      const reach = (full + radius) * 1.1;
      const [dx, dy] = [b.x[i]! - x, b.y[i]! - y];
      if (dx * dx + dy * dy < reach * reach) {
        b.full[i] = Math.min(Math.cbrt(full * full * full + radius * radius * radius), G.run.most);
        return;
      }
    }
    if (free < 0) return;
    b.x[free] = x;
    b.y[free] = y;
    b.full[free] = radius;
    b.r[free] = radius * 0.4;
    b.ice[free] = 0;
  }

  /** One of the bigger drops lets go: high up when they run down, forward when they run back. */
  private letGo(moving: number, calm: boolean): void {
    const { x0, x1, y0, y1 } = this.pane;
    const { x, y, r, full } = this.beads;
    const run = this.runs.live.indexOf(0);
    if (run < 0 || (calm && run >= this.runs.live.length * G.calm.runners)) return;
    let best = -1;
    let most = 0;
    for (let k = 0; k < 14; k++) {
      const i = this.random.int(0, r.length);
      if (full[i]! < G.start.radius) continue;
      const upstream = moving * (1 - (x[i]! - x0) / (x1 - x0)) + ((1 - moving) * (y[i]! - y0)) / (y1 - y0);
      const score = full[i]! * (0.35 + upstream);
      if (score > most) [best, most] = [i, score];
    }
    if (best < 0) return;
    this.runs.live[run] = 1;
    this.runs.path[run] = 0;
    this.runs.next[run] = 0.05;
    this.runs.seed[run] = this.random.next() * 1000;
    this.runners.x[run] = x[best]!;
    this.runners.y[run] = y[best]!;
    this.runners.r[run] = full[best]!;
    this.runners.vx[run] = this.runners.vy[run] = 0;
    this.wake.age.fill(-1, run * WAKE_POINTS, (run + 1) * WAKE_POINTS);
    this.mark(run);
    r[best] = full[best] = 0;
  }

  /** One runner's step; 0 when there is none left of it or its wake. */
  private run(i: number, { speed, bump, calm }: GlassWeather, h: number, moving: number): number {
    if (this.runs.live[i] === 0) return 0;
    const { x, y, r, vx, vy } = this.runners;
    const { path, next, seed } = this.runs;
    const { age } = this.wake;
    let seen = 0;
    for (let k = i * WAKE_POINTS; k < (i + 1) * WAKE_POINTS; k++) {
      if (age[k]! < 0) continue;
      age[k]! += h;
      if (age[k]! < G.trail.s) seen = 1;
    }
    if (r[i]! <= 0) {
      if (seen === 0) this.runs.live[i] = 0;
      return seen;
    }
    const { run, wander, jolt } = G;
    // It halts and darts, more so standing; big ones go faster.
    const gust = 0.5 + 0.5 * wave(seed[i]! + this.clock * (0.9 + 0.8 * moving));
    const pace = (0.12 + 0.55 * moving) + (1.6 - 0.75 * moving) * gust * gust;
    const v = (run.standing + run.perSpeed * speed) * pace * Math.sqrt(r[i]! / 0.015) * (1 + jolt.faster * bump) * (calm ? G.calm.speed : 1);
    const stray = (wander.standing + (wander.moving - wander.standing) * moving) * wave(seed[i]! * 1.7 + path[i]! / (wander.standingM + (wander.movingM - wander.standingM) * moving));
    const way = this.lean + stray - jolt.dip * Math.min(bump, 1) * moving;
    const ease = Math.min(h * 12, 1);
    vx[i]! += (Math.sin(way) * v - vx[i]!) * ease;
    vy[i]! += (-Math.cos(way) * v - vy[i]!) * ease;
    const [dx, dy] = [vx[i]! * h, vy[i]! * h];
    x[i]! += dx;
    y[i]! += dy;
    const gone = Math.hypot(dx, dy);
    path[i]! += gone;
    r[i]! -= run.loss * gone;
    this.follow(i);
    this.takeUp(i);
    next[i]! -= gone;
    if (next[i]! <= 0) {
      const { everyM, radius } = G.trail;
      next[i] = this.random.range(everyM[0], everyM[1]);
      const back = (r[i]! * 2.6) / Math.max(Math.hypot(vx[i]!, vy[i]!), 1e-4);
      this.put(x[i]! - vx[i]! * back, y[i]! - vy[i]! * back, this.random.range(radius[0], radius[1]));
    }
    const { x0, x1, y0, y1 } = this.pane;
    const out = r[i]! * 3;
    if (x[i]! > x1 + out || x[i]! < x0 - out || y[i]! < y0 - out || y[i]! > y1 + out) r[i] = 0;
    else if (r[i]! < run.least) {
      // Spent: what is left of it sits.
      this.put(x[i]!, y[i]!, r[i]!);
      r[i] = 0;
    }
    return 1;
  }

  /** Take up the drops in the way. */
  private takeUp(i: number): void {
    const { x, y, r } = this.runners;
    const b = this.beads;
    for (let k = 0; k < b.r.length; k++) {
      const full = b.full[k]!;
      if (full <= 0) continue;
      const reach = r[i]! * G.run.wipes + full * 0.8;
      const [dx, dy] = [b.x[k]! - x[i]!, b.y[k]! - y[i]!];
      if (dx * dx + dy * dy > reach * reach || dx * this.runners.vx[i]! + dy * this.runners.vy[i]! < 0) continue;
      r[i] = Math.min(Math.sqrt(r[i]! * r[i]! + 0.35 * full * full), G.run.most);
      b.r[k] = b.full[k] = 0;
    }
  }

  /** The wake grows behind the runner, a point every so often. */
  private follow(i: number): void {
    const { x, y } = this.runners;
    const k = i * WAKE_POINTS;
    const { run, trail } = G;
    // As far apart as the whole wake needs at this pace, and no nearer than its bends ask.
    const pace = Math.hypot(this.runners.vx[i]!, this.runners.vy[i]!);
    const apart = Math.max((pace * trail.s) / (WAKE_POINTS - 3), run.least * 2.5);
    if (Math.hypot(x[i]! - this.wake.x[k]!, y[i]! - this.wake.y[k]!) >= apart) this.mark(i);
  }

  private mark(i: number): void {
    const { x, y, age, w } = this.wake;
    const k = i * WAKE_POINTS;
    x.copyWithin(k + 1, k, k + WAKE_POINTS - 1);
    y.copyWithin(k + 1, k, k + WAKE_POINTS - 1);
    age.copyWithin(k + 1, k, k + WAKE_POINTS - 1);
    w.copyWithin(k + 1, k, k + WAKE_POINTS - 1);
    x[k] = this.runners.x[i]!;
    y[k] = this.runners.y[i]!;
    age[k] = 0;
    w[k] = this.runners.r[i]!;
  }
}

const empty = (radius: number): boolean => radius <= 0;

/** The way drops run at a speed (m/s): the angle from straight down towards frame right (rad), under a quarter turn. */
export function leanAt(speed: number): number {
  return Math.atan((Math.max(speed, 0) / G.lean) ** 2);
}

/** A smooth, aimless wave within ±1. */
function wave(t: number): number {
  return 0.6 * Math.sin(t) + 0.4 * Math.sin(2.7 * t + 1.3 * Math.sin(0.31 * t));
}
