import { Color, Group, Vector3, type WebGLRenderer } from 'three';
import { CAMERA_ACROSS_AISLE, CAMERA_EYE_ABOVE_FLOOR, CAMERA_HEIGHT, CARRIAGE_WALL_LATERAL, GLASS_RAIN, RAIN } from '../../config';
import { GLASS_DROP, RAIN_STREAK, SNOW_FLAKE } from '../../materials';
import { LAMP_LIGHTS, SNOW, type LampLight } from '../../palette';
import { GlassRain, type GlassWeather } from '../../sim/GlassRain';
import { hash } from '../../sim/random';
import { railJointBump } from '../../sim/sway';
import type { Weather } from '../../sim/Weather';
import { createShelter, shelterAt } from '../../world/shelter';
import { tunnelDarkness, tunnelHidesView } from '../../world/tunnel';
import { WINDOW } from '../Carriage';
import type { QualityPreset } from '../quality';
import type { Look } from '../toon';
import { lampsSeen, type LampSeen } from '../lamps';
import { DROP_LIGHTS, GlassDrops } from './glassDrops';
import { Streaks } from './streaks';
import { trackRise } from '../../world/rise';

/*
 * The rain in the picture (#190): the drops on the window (glassDrops.ts over sim/GlassRain.ts), the streaks that fall outside
 * (streaks.ts), and what the ground and the water are told of it (wet.ts), all from the weather in force. In clear, dry weather it
 * draws nothing and writes nothing; its two programs are made with the page's others, so the first drop makes none.
 */

const LIGHTS = Object.fromEntries(Object.entries(LAMP_LIGHTS).map(([name, hex]) => [name, new Color(hex)])) as Record<LampLight, Color>;
const SALT_STREAKS = 0x9002;
const WHITE = new Color(SNOW);

/** What the rain follows, every frame. */
export interface RainRide {
  readonly distance: number;
  readonly speed: number;
}

export interface RainOptions {
  readonly look: Look;
  readonly seed: number;
  readonly weather: Weather;
  readonly preset: QualityPreset;
}

export class Rain {
  /** What falls outside: for the scene, whose origin is the eye at rest. */
  readonly outside = new Group();
  /** The drops on the glass: for the carriage's rig. */
  readonly glass: GlassRain;
  readonly drops: GlassDrops;
  readonly streaks: Streaks;
  private readonly look: Look;
  private readonly seed: number;
  private readonly weather: Weather;
  private readonly shelter = createShelter();
  private readonly onGlass: { -readonly [K in keyof GlassWeather]: GlassWeather[K] } = { rain: 0, speed: 0, bump: 0, calm: false, snow: false };
  private readonly lamp = new Color(LAMP_LIGHTS.train);
  private readonly lamps: LampSeen[] = Array.from({ length: DROP_LIGHTS }, () => ({ at: new Vector3(), light: 'street' as const, bright: 0 }));
  /** The rain on the glass at the last frame, to tell a weather that came at once. */
  private last = 0;
  private room: number;

  constructor({ look, seed, weather, preset }: RainOptions) {
    this.look = look;
    this.seed = seed;
    this.weather = weather;
    const w = WINDOW;
    this.glass = new GlassRain(seed, { x0: -w.halfWidth, x1: w.halfWidth, y0: w.bottom, y1: w.top }, RAIN.beads, RAIN.runners);
    this.drops = new GlassDrops(this.glass, look);
    const { uShelter, uShelterTop } = look.uniforms;
    this.streaks = new Streaks(look, hash(seed, 0, SALT_STREAKS), RAIN.streaks.ultra, { uShelter, uShelterTop });
    this.outside.name = 'rain';
    this.outside.add(this.streaks.mesh);
    this.room = RAIN.streaks[preset];
  }

  setQuality(preset: QualityPreset): void {
    this.room = RAIN.streaks[preset];
  }

  /** Let `dt` seconds pass, over an image `width` × `height` px. `calm`: with less motion. Allocates nothing. */
  update(dt: number, ride: RainRide, calm: boolean, renderer: Pick<WebGLRenderer, 'domElement'>): void {
    const { weather, look, seed } = this;
    const u = look.uniforms;
    // What falls in winter lies white and wets nothing (#368).
    const snow = u.uSnow.value > 0;
    u.uWet.value = snow ? 0 : weather.wet;
    u.uRain.value = snow ? 0 : weather.rain;
    u.uTakenIn.value = weather.wet;
    const { distance, speed } = ride;
    const raining = weather.rain > 0;
    // The snow lies by it in all weathers.
    if (raining || weather.wet > 0 || snow) {
      const s = shelterAt(seed, distance, this.shelter);
      // On screen the line runs to the left (World.ts), and out from it is away from the eye.
      u.uShelter.value.set(distance - s.to, distance - s.from, -(s.lateral1 + CAMERA_ACROSS_AISLE), -(s.lateral0 + CAMERA_ACROSS_AISLE));
      u.uShelterTop.value = s.top - CAMERA_HEIGHT - trackRise(seed, distance);
      u.uDeckAt.value = s.deck;
      u.uRainAt.value = distance % RAIN.rings.wrapM;
      u.uRainTime.value = (u.uRainTime.value + dt) % RAIN.rings.wrapS;
    }
    this.onGlassNow(dt, distance, speed, calm, snow);
    if (raining || !this.glass.dry) this.paint(snow);
    const outside = raining && !tunnelHidesView(seed, distance);
    const calmed = calm ? RAIN.calm : 1;
    const { domElement } = renderer;
    const past = speed / (1 + speed / (snow ? SNOW_FLAKE : RAIN_STREAK).blown);
    this.streaks.update(dt, outside ? weather.rain * calmed : 0, this.room, past * calmed, (snow ? SNOW_FLAKE.fall + SNOW_FLAKE.stirred * past : RAIN_STREAK.fall) * (0.6 + 0.4 * calmed), domElement.width, domElement.height, snow);
  }

  private onGlassNow(dt: number, distance: number, speed: number, calm: boolean, snow: boolean): void {
    const { glass, onGlass, weather, seed } = this;
    if (weather.rain === 0 && glass.dry) {
      this.last = 0;
      if (this.drops.mesh.visible) this.drops.update();
      return;
    }
    onGlass.rain = weather.rain * (1 - tunnelDarkness(seed, distance));
    onGlass.speed = speed;
    onGlass.calm = calm;
    // Drops and flakes never share it: a season that comes brings its own.
    if (snow !== onGlass.snow) this.last = -1;
    onGlass.snow = snow;
    onGlass.bump = speed > 0 && !calm ? railJointBump(distance) * Math.min(speed / GLASS_RAIN.start.atSpeed, 1) : 0;
    // Weather that is there at once (a frozen view, the start, a paused frame's) has rained for a while.
    if (Math.abs(weather.rain - this.last) > Math.max(dt, 0.02)) glass.settle(onGlass);
    this.last = weather.rain;
    glass.update(dt, onGlass);
    this.drops.update();
  }

  /** The hour's colours for the drops and the streaks. */
  private paint(snow: boolean): void {
    const u = this.look.uniforms;
    const { uBright, uDark, uGleam } = this.drops.uniforms;
    const away = u.uSkyAway.value;
    const sunward = u.uSkySunward.value;
    uBright.value.copy(away[0]!).lerp(sunward[1]!, 0.4).lerp(away[1]!, 0.3);
    uDark.value.copy(u.uGrassMid.value).multiply(u.uShadowTint.value).lerp(u.uShadowTint.value, 0.22);
    uGleam.value.copy(uBright.value).multiplyScalar(1.35);
    // By night the carriage's own light catches in them.
    const lit = u.uLampsOn.value;
    const { cabin } = GLASS_DROP;
    this.warm(uBright.value, cabin.body * lit);
    this.warm(uGleam.value, cabin.gleam * lit);
    this.catchLamps();
    this.streaks.colour.copy(uBright.value).lerp(u.uGroundHaze.value, 0.15);
    if (snow) this.whiten(away[0]!);
    this.warm(this.streaks.colour, cabin.outside * lit);
  }

  /** Snow is whiter than the sky it falls from: by day all but white, by night as light as what lies on the land. */
  private whiten(sky: Color): void {
    const light = Math.min(0.2126 * sky.r + 0.7152 * sky.g + 0.0722 * sky.b, 1);
    const { colour } = this.streaks;
    colour.multiplyScalar(1.7 - 0.7 * light).lerp(WHITE, Math.min(0.14 + 1.5 * light, 0.95));
    this.drops.uniforms.uGleam.value.copy(colour);
  }

  private warm(colour: Color, by: number): void {
    colour.r += this.lamp.r * by;
    colour.g += this.lamp.g * by;
    colour.b += this.lamp.b * by;
  }

  /** The lamps outside the drops catch, each where it is seen through the glass. */
  private catchLamps(): void {
    lampsSeen(this.look, this.lamps);
    const { uLights, uLightColours } = this.drops.uniforms;
    const out = CARRIAGE_WALL_LATERAL + WINDOW.wallThickness + CAMERA_ACROSS_AISLE;
    for (let i = 0; i < this.lamps.length; i++) {
      const { at, light, bright } = this.lamps[i]!;
      const near = out / Math.max(-at.z, 0.1);
      uLights.value[i]!.set(at.x * near, CAMERA_EYE_ABOVE_FLOOR + at.y * near, bright * GLASS_DROP.lamp.bright * GLASS_DROP.lamp.near, GLASS_DROP.lamp.near);
      uLightColours.value[i]!.copy(LIGHTS[light]);
    }
  }

  dispose(): void {
    this.drops.dispose();
    this.streaks.dispose();
  }
}
