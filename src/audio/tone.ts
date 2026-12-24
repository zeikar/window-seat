// What the train's sound is made of: the one place its voicing lives, as materials.ts is for
// surfaces. Frequencies in Hz, times in s, levels as amplitudes at the listener (1 is full scale)
// unless said otherwise. Heard from a seat, windows shut: everything comes up through the floor.

/** The trains to choose between: an inverter's song, or an older train's resistors and growl. */
export type DriveKind = 'inverter' | 'resistor';

/**
 * How the knocks and the rolling grow with speed: the bump's own gain (sim/sway.ts, 1 at a cruise)
 * to this power. Under 1, so that the ear is spared what the eye sees grow: a ride at full speed is
 * some 3 dB louder than a cruise, not more.
 */
export const GROWTH = 0.55;

/** One way a knock's floor and wheel ring: pitch, level, and how fast it dies away (to 1/e). */
export interface Mode {
  readonly hz: number;
  readonly level: number;
  readonly decay: number;
}

/**
 * The knock of an axle on a rail joint, as a handful of ringing modes, each entered softly: the
 * floor's thump, the body panels' wood, and a little of the wheel's steel.
 * - `attack`: how softly it is struck (s), at the near bogie and at the far one;
 * - `pitch`: the axles' pitches, front bogie first: "ga-tan", then "go-ton" lower and rounder;
 * - `spread`: how much each knock differs from the next, as shares, from a hash of its joint;
 * - `harden`: how much brighter it is struck at speed (the high modes' exponent on the speed gain);
 * - `scuff`: the rub of tread on rail in the first moments, as noise.
 */
export const KNOCK = {
  level: 0.155,
  modes: [
    { hz: 58, level: 0.9, decay: 0.075 },
    { hz: 93, level: 1, decay: 0.07 },
    { hz: 147, level: 0.85, decay: 0.055 },
    { hz: 226, level: 0.62, decay: 0.042 },
    { hz: 341, level: 0.58, decay: 0.034 },
    { hz: 497, level: 0.44, decay: 0.026 },
    { hz: 742, level: 0.23, decay: 0.019 },
    { hz: 1130, level: 0.075, decay: 0.013 },
    { hz: 1710, level: 0.018, decay: 0.016 },
  ] satisfies readonly Mode[],
  attack: [0.0035, 0.006],
  pitch: [1.06, 0.97, 0.88, 0.81],
  spread: { level: 0.3, mode: 0.55, pitch: 0.05, attack: 0.5 },
  harden: 0.7,
  scuff: { hz: 620, q: 0.8, level: 0.5, decay: 0.02 },
} as const;

/**
 * The rolling: noise through a few broad bands. Each band's level grows with the speed by its own
 * power, and drifts by `drift` (dB) along the line over about `wave` metres, as the track does.
 */
export const ROLLING = {
  bands: [
    { hz: 46, q: 0.9, level: 0.5, power: 0.8, drift: 2.5, wave: 47 },
    { hz: 92, q: 0.9, level: 0.42, power: 0.9, drift: 3, wave: 31 },
    { hz: 178, q: 0.8, level: 0.25, power: 1, drift: 3, wave: 23 },
    { hz: 340, q: 0.7, level: 0.11, power: 1.3, drift: 2.5, wave: 37 },
    { hz: 700, q: 0.6, level: 0.026, power: 1.7, drift: 2, wave: 61 },
  ],
  /** Softened above this (Hz), so that an hour of it never hisses. */
  soft: 520,
  /** The two ears' share of noise of their own, against what both hear. */
  width: 0.45,
  /** The standing train's own breath: the fans, far off. */
  still: { hz: 150, q: 0.5, level: 0.014 },
} as const;

/**
 * The inverter train (our own, no real type's). Its motors are fed a sine cut into pulses. The
 * pulses' pitch is a carrier: free and fixed at first, then locked at `pulses` a turn of the
 * motor's field, so that it climbs with the speed and falls back at each change to fewer.
 */
export const INVERTER = {
  level: 0.22,
  /** The rolling takes over: from the first speed to the second (m/s) the song falls to `far` of itself. */
  fades: { from: 4, to: 15, far: 0.2 },
  /**
   * The cars whose inverters are heard: this one's, and the next one's, further off. No two run in
   * step: `tune` shifts a car's frequencies and changes of mode by a share, so that together they shimmer.
   */
  cars: [
    { level: 1, tune: 1 },
    { level: 0.4, tune: 1.007 },
  ],
  /** Slow swells in what comes through the floor (dB), over about `wanderS` seconds. */
  wander: 2.5,
  wanderS: 0.7,
  /** The field's frequency for a speed: the motor's pole pairs × gear ratio over the wheel (Hz per m/s). */
  fieldPerSpeed: 4.45,
  /** What the field runs ahead of the rotor by when pulling (Hz). */
  slip: 0.9,
  /** The free carrier (Hz). */
  carrier: 318,
  /** From each field frequency (Hz) up, this many pulses a turn. The first follows the free carrier. */
  modes: [
    { from: 15.1, pulses: 21 },
    { from: 22.5, pulses: 15 },
    { from: 33, pulses: 9 },
    { from: 50, pulses: 5 },
    { from: 63, pulses: 3 },
    { from: 71, pulses: 1 },
  ],
  /** Braking, each change comes this much lower (a share). */
  hysteresis: 0.05,
  /** How long one mode takes to give way to the next (s). */
  change: 0.018,
  /** Full voltage is reached at this field frequency (Hz); at rest it is `boost` of it. */
  base: 69,
  boost: 0.16,
  /** Braking by the motors ends between these speeds (m/s); the shoes take the train the rest. */
  regenEnds: [1.3, 2.2],
  /** The motor case's resonances: they sing where the pulses pass them. */
  case: [
    { hz: 410, width: 90, gain: 1.1 },
    { hz: 655, width: 130, gain: 1.4 },
    { hz: 1010, width: 220, gain: 0.8 },
  ],
  /** Below the first a case hardly sounds; above the second the floor lets little through. */
  passes: [260, 760],
  /** The field's own hum, at twice its frequency. */
  hum: 0.16,
  /** The gears: teeth meeting a metre, their level, the share left when the motors rest,
   *  and how far the pitch wavers (a share), so that a steady cruise holds no steady tone. */
  gear: { perMetre: 37, level: 0.014, idle: 0.1, waver: 0.012 },
} as const;

/**
 * The older train: the motor hangs on the axle, its coarse gears growl through the floor, and
 * resistors are cut out one after another as it gathers speed, each a small surge.
 */
export const RESISTOR = {
  level: 0.058,
  /** As the inverter's: the rolling takes over with speed. */
  fades: { from: 5, to: 16, far: 0.4 },
  /** Teeth meeting a metre: the growl's pitch, and how many meet in a turn of the motor. */
  meshPerMetre: 22.6,
  teeth: 15,
  harmonics: 10,
  /** The surges: speeds (m/s) at which a resistor goes, and how far the pull sags before the next. */
  steps: [0, 0.8, 1.6, 2.4, 3.2, 4, 4.8, 6, 7, 8, 9, 10.2, 12.4],
  sag: 0.5,
  /** Swing of the growl with each turn of the motor: of its loudness, and of its phase (rad). */
  growl: 0.42,
  wobble: 0.5,
  /** The gears are always in mesh: the share left with the motors at rest. */
  idle: 0.1,
  /** How far the pitch wavers (a share), so that a steady cruise holds no steady tone. */
  waver: 0.01,
  case: [
    { hz: 165, width: 60, gain: 1 },
    { hz: 295, width: 90, gain: 1.2 },
    { hz: 520, width: 160, gain: 0.7 },
  ],
  passes: [80, 620],
} as const;

/**
 * The brakes: the shoes' rub, which grows as the train slows for the last metres, and the sigh of
 * air let go once it stands.
 */
export const BRAKE = {
  rub: { hz: [290, 640], q: 1.1, level: 0.02, below: { inverter: 2.6, resistor: 9 } },
  sigh: { after: 0.7, hz: 1050, q: 0.55, level: 0.085, attack: 0.09, decay: 0.42 },
} as const;

/**
 * The whole mix: `level` brings it to about −20 LUFS on a ride; `knee` is how high (of full scale)
 * the limiter lets it through untouched, and `ceiling` what no sample passes (about −1 dB).
 */
export const MIX = { level: 1.85, knee: 0.65, ceiling: 0.88 } as const;

/** The carriage around the listener: a short, soft echo, and shut windows. */
export const CABIN = {
  /** Above this (Hz) the windows and the seats take the sound away. */
  closed: 2400,
  echo: { seconds: 0.32, decay: 0.075, level: 0.32, darkest: 1500 },
} as const;
