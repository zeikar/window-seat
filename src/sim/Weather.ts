import { RAIN_SPELL, RAIN_WET, WEATHER_SWITCH } from '../config';
import { hash01, valueNoise1D } from './random';

/*
 * The weather (#189): how far the sky is closed over, how hard it rains and how wet things are. Where it rains is a
 * pure function of the seed and the place on the line, so the same seed has the same showers; what the rider sees
 * of it is a WeatherClock's, which also passes smoothly to a weather the rider chooses. No Three.js.
 */

/** What everything that follows the weather reads, each 0–1. Clear and dry is all zeros, and then nothing may differ from a line without weather. */
export interface Weather {
  /** How far the sky is closed over: 1 is a whole grey sky and no sun. It leads the rain and outlasts it. */
  readonly overcast: number;
  /** How hard it rains: 0 is none, 1 the heaviest. Only under a sky more than half closed. */
  readonly rain: number;
  /** How wet the ground, the roofs and the glass outside are. It follows the rain, and dries slowly after it. */
  readonly wet: number;
}

/** `auto`: the line's own weather; or one held. */
export const WEATHER_CHOICES = ['auto', 'clear', 'rain'] as const;
export type WeatherChoice = (typeof WEATHER_CHOICES)[number];

/** Where a spell's rain begins and ends (m). */
export interface Spell {
  readonly from: number;
  readonly to: number;
}

const SALT_SPELL = 0x8901;
const SALT_LENGTH = 0x8902;
const SALT_PLACE = 0x8903;
const SALT_SWELL = 0x8904;
/** How hard it rains under a held `rain`: near the heaviest, and steady. */
const HELD_RAIN = 0.85;

/** The spell of a cell of the line, or null. Its closing sky, too, lies within the cell, so no two spells touch. */
export function spellIn(seed: number, cell: number): Spell | null {
  const { cellM, share, lengthM, closeM, clearM } = RAIN_SPELL;
  if (cell < 0 || hash01(seed, cell, SALT_SPELL) >= share) return null;
  const length = lengthM[0] + (lengthM[1] - lengthM[0]) * hash01(seed, cell, SALT_LENGTH);
  const first = Math.max(cell * cellM + closeM, clearM);
  const last = (cell + 1) * cellM - closeM - length;
  const from = first + (last - first) * hash01(seed, cell, SALT_PLACE);
  return { from, to: from + length };
}

/** How far the sky is closed over at a place (m). */
export function overcastAt(seed: number, distance: number): number {
  const spell = spellIn(seed, Math.floor(distance / RAIN_SPELL.cellM));
  return spell ? soft(Math.min(distance - spell.from, spell.to - distance) / RAIN_SPELL.closeM + 1) : 0;
}

/** How hard it rains at a place (m). */
export function rainAt(seed: number, distance: number): number {
  const spell = spellIn(seed, Math.floor(distance / RAIN_SPELL.cellM));
  if (!spell) return 0;
  const { edgeM, swellM, least } = RAIN_SPELL;
  const swell = least + (1 - least) * valueNoise1D(seed, SALT_SWELL, distance / swellM);
  return swell * soft(Math.min(distance - spell.from, spell.to - distance) / edgeM);
}

export interface WeatherClockOptions {
  readonly seed: number;
  readonly choice: WeatherChoice;
  /** Where the ride begins (m): the weather there is in force at once. */
  readonly distance?: number;
}

/**
 * The weather in force. It is fed the ride's dt and place once a frame, so it stands still with the ride, and it
 * allocates nothing. Another choice comes over WEATHER_SWITCH, or at once by {@link settle}.
 */
export class WeatherClock implements Weather {
  overcast = 0;
  rain = 0;
  wet = 0;
  private readonly seed: number;
  private chosen: WeatherChoice;
  private distance: number;
  /** Whether what was chosen is still on its way. */
  private coming = false;

  constructor({ seed, choice, distance = 0 }: WeatherClockOptions) {
    this.seed = seed;
    this.chosen = choice;
    this.distance = distance;
    this.settle();
  }

  get choice(): WeatherChoice {
    return this.chosen;
  }

  set choice(choice: WeatherChoice) {
    if (choice === this.chosen) return;
    this.chosen = choice;
    this.coming = true;
  }

  /** Whether a weather the rider chose is still on its way. */
  get switching(): boolean {
    return this.coming;
  }

  /** Be in the weather chosen now, wet through where it rains: for a frame that stays on screen, and at the start. */
  settle(): void {
    this.coming = false;
    this.overcast = this.skyDue();
    this.rain = this.rainDue();
    this.wet = this.rain > 0 ? 1 : 0;
  }

  /** Let `dt` seconds pass, the train at `distance` (m). A dt of 0 (paused, frozen) changes nothing. */
  update(dt: number, distance: number): void {
    if (!(dt > 0)) return;
    this.distance = distance;
    const sky = this.skyDue();
    const rain = this.rainDue();
    if (this.coming) {
      this.overcast = toward(this.overcast, sky, dt / WEATHER_SWITCH.skyS);
      // No rain out of an open sky, coming or going.
      const most = Math.max(2 * this.overcast - 1, 0);
      this.rain = Math.min(toward(this.rain, rain, dt / WEATHER_SWITCH.rainS), most);
      if (this.overcast === sky && this.rain === rain) this.coming = false;
    } else {
      this.overcast = sky;
      this.rain = rain;
    }
    // Rain wets towards how hard it falls, light rain not quite through; without it things dry.
    const damp = Math.min(this.rain * 2, 1);
    this.wet = damp > this.wet ? Math.min(this.wet + (this.rain * dt) / RAIN_WET.soakS, damp) : Math.max(this.wet - dt / RAIN_WET.dryS, damp);
  }

  private skyDue(): number {
    if (this.chosen === 'auto') return overcastAt(this.seed, this.distance);
    return this.chosen === 'rain' ? 1 : 0;
  }

  private rainDue(): number {
    if (this.chosen === 'auto') return rainAt(this.seed, this.distance);
    return this.chosen === 'rain' ? HELD_RAIN : 0;
  }
}

function toward(value: number, goal: number, step: number): number {
  return value < goal ? Math.min(value + step, goal) : Math.max(value - step, goal);
}

/** 0–1 with soft ends, held beyond them. */
function soft(t: number): number {
  const x = Math.min(Math.max(t, 0), 1);
  return x * x * (3 - 2 * x);
}
