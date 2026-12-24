// What the train's sound is made of: the one place its voicing lives, as materials.ts is for
// surfaces. Frequencies in Hz, times in s, levels as amplitudes at the listener (1 is full scale)
// unless said otherwise. Heard from a seat, windows shut: everything comes up through the floor.

/**
 * How the knocks and the rolling grow with speed: the bump's own gain (sim/sway.ts, 1 at a cruise)
 * to this power. Under 1, so that the ear is spared what the eye sees grow: a ride at full speed is
 * some 3 dB louder than a cruise, not more.
 */
export const GROWTH = 0.55;

/**
 * The two ears (place.ts):
 * - `apart`: the longest one ear waits for what the other has heard (s), for notes up to `waitsBelow`
 *   (Hz): above it an ear goes by loudness, and a wait would only comb the two when summed. Less than a
 *   head's 0.6 ms, for the same reason;
 * - `lean`: how far a sound from square on one side leans to that ear, 1 being that ear alone;
 * - `clear`, `shaded`: what an ear hears up to (Hz), and what the ear behind the head does;
 * - `middleBelow`: notes under this (Hz) come from no side;
 * - `nearM`: a sound in the open is at its full level this near (m);
 * - `floorM`: a bogie under the floor is heard as if this far in front (m): the floor carries it to
 *   both ears, the nearer the bogie the more.
 */
export const EARS = { apart: 0.0003, waitsBelow: 700, lean: 0.72, clear: 16000, shaded: 1700, middleBelow: 170, nearM: 4, floorM: 8 } as const;

/**
 * What a wheel's sound loses on its way to the seat (dB), by bogie from the train's front to its rear
 * (BOGIES in train.ts), against our own front one, the nearest. The leading car's near bogie is hardly
 * softer, along the open gangway. The train's end bogies stand clear of the rolling too: at each joint a
 * two-car train knocks two, then four at the coupling, then two.
 */
export const LOSS = [6, 2.9, 0, 4.7] as const;

/** One way a knock rings: pitch, level, and how fast it dies away (to 1/e). */
export interface Mode {
  readonly hz: number;
  readonly level: number;
  readonly decay: number;
}

/**
 * The knock of an axle on a rail joint, as it comes up through the bogie, the floor and the seats: a
 * thud with a grain, not a click and not a note. The numbers are ours, chosen after measuring real
 * trains on jointed track: a knock swells in some 10 ms and is gone in 60 to 90.
 * - `modes`: the body, whose pitches lie too close to be told apart;
 * - `bursts`: the grain, noise in bands;
 * - `soft`: softened above this (Hz), as by the floor;
 * - `attack`: how it swells (s): the springs and the floor soften the blow;
 * - `second`: a bogie's second axle, against its first;
 * - `dulls`: what the way to the seat takes of the brightest part, for each dB it takes of all;
 * - `spread`: how much a knock differs from the next. A joint is good or bad for every wheel (`joint`,
 *   dB from the best to the worst), each blow falls a little differently (`blow`, dB), and rings with
 *   other shares of its parts (`part`) and a little higher or lower (`pitch`);
 * - `harden`: how much brighter it is struck at speed (the brightest part's exponent on the speed's gain);
 * - `faintest`: axles that lose more than this (dB) are not heard.
 */
export const KNOCK = {
  level: 0.0531,
  modes: [
    { hz: 122, level: 0.35, decay: 0.055 },
    { hz: 171, level: 0.7, decay: 0.05 },
    { hz: 224, level: 1.15, decay: 0.03 },
    { hz: 287, level: 1, decay: 0.03 },
    { hz: 338, level: 1, decay: 0.03 },
    { hz: 431, level: 1.1, decay: 0.036 },
    { hz: 548, level: 1.1, decay: 0.036 },
    { hz: 652, level: 0.95, decay: 0.036 },
    { hz: 745, level: 0.5, decay: 0.038 },
    { hz: 918, level: 0.35, decay: 0.038 },
  ] satisfies readonly Mode[],
  bursts: [
    { hz: 230, level: 68, decay: 0.029 },
    { hz: 480, level: 60, decay: 0.038 },
    { hz: 900, level: 17, decay: 0.048 },
  ] satisfies readonly Mode[],
  soft: 1000,
  attack: 0.0028,
  second: { louder: 1.05, brighter: 1.1 },
  dulls: 0.9,
  spread: { joint: 9, blow: 4, part: 0.7, pitch: 0.05 },
  harden: 0.9,
  faintest: 60,
} as const;

/** What a wheel strikes, against a rail joint: how much louder (dB), how much brighter, and how far one is from another (dB). */
export interface Blow {
  readonly db: number;
  readonly brighter: number;
  readonly spread: number;
}

/**
 * A turnout's strikes (world/loop.ts), each the knock of KNOCK struck otherwise. The blades' tips are only
 * brushed. The frog is a gap with a hard edge: a little louder than a good joint, and brighter. Measured under a
 * train leaving Paris over many turnouts, some four to six blows come a second, the hard ones some 6 dB over
 * the middle ones, each gone in 60 to 100 ms.
 */
export const TURNOUT: Readonly<Record<'blades' | 'frog', Blow>> = {
  blades: { db: -4.5, brighter: 1.05, spread: 2 },
  frog: { db: 2, brighter: 1.35, spread: 3 },
};

/**
 * The rolling: noise through a few broad bands. Each band's level grows with the speed by its own
 * power, and drifts by `drift` (dB) along the line over about `wave` metres, as the track does.
 */
export const ROLLING = {
  bands: [
    { hz: 63, q: 1.1, level: 0.165, power: 0.8, drift: 2.5, wave: 47 },
    { hz: 125, q: 1.1, level: 0.0783, power: 0.9, drift: 3, wave: 31 },
    { hz: 250, q: 1.1, level: 0.0482, power: 1, drift: 3, wave: 23 },
    { hz: 500, q: 1.1, level: 0.18, power: 1.1, drift: 2.5, wave: 37 },
    { hz: 950, q: 1.1, level: 0.0972, power: 1.3, drift: 2.5, wave: 53 },
  ],
  /** Softened above this (Hz), twice over, so that an hour of it never hisses. */
  soft: 1600,
  /** What is left of the wind and the wheels' hiss, up above. */
  air: { hz: 6500, q: 0.7, level: 0.00476, power: 1.5 },
  /**
   * The ears' share of noise of their own, against what both hear: none for the bands under `from`
   * (Hz). No wider, or a phone's one speaker would lose it.
   */
  width: { share: 0.48, from: 150 },
  /** The standing train's own breath: the fans, far off. */
  still: { hz: 150, q: 0.5, level: 0.011 },
} as const;

/**
 * The car's body (body.ts), now and then, at places the seed picks. A `level` of 0 leaves a part out.
 * - `thump`: a low note some time (`after`, s) after our front bogie's knock, at a `share` of the
 *   `strongest` joints (shares of all): about one joint in seven, every twenty-odd seconds at a cruise;
 * - `rattle`, `creak`: a loose fitting, a panel that gives. Each is a run of a few `ticks`, scraps of noise
 *   `dry` seconds long, through several damped modes at `hz` times a `pitch`, softened above `soft`. The
 *   `gaps` between them (s) go by chance from the shortest to the longest, and the last tick is `falls` of
 *   the first. Even ticks, clear modes and a swell make a horn of it, so keep `q` low and the gaps wide
 *   apart. Every run has its own number and pitch, up to `spread` dB apart. They grow with the speed, from
 *   `least` up, and lie `along` the car ahead of the seat and `out` from it (m), a creak at one of its `spots`;
 * - where: at most one in each stretch of `every` metres, at a `share` of them. A panel also creaks `after`
 *   (s) some knocks, at a `share` of the `strongest` joints; and under `strain`, as the train pulls away or
 *   brakes: at a `share` of the speeds `step` m/s apart, and more often (`firstShare`) as it begins to move
 *   or comes to rest (at `moves` m/s). In all a creak every 30 to 40 s at a cruise, and some two in a
 *   departure or a stop;
 * - `jumpM`, `jumpSpeed`: a step along the line (m) or of the speed (m/s) longer than this passes nothing.
 */
export const BODY = {
  thump: { level: 0.07, hz: 60, pitch: 0.16, decay: 0.085, attack: 0.012, after: [0.42, 0.58], strongest: 0.3, share: 0.45 },
  rattle: {
    level: 0.5, hz: [1150, 1650, 2300], q: 1.8, soft: 2600, pitch: [0.85, 1.2], ticks: [6, 14], gaps: [0.018, 0.075], dry: 0.002, falls: 0.4,
    spread: 4, least: 0, along: 2.2, out: 1.4, every: 310, share: 0.6,
  },
  creak: {
    level: 0.5, hz: [380, 560, 830, 1230], q: 1.3, soft: 1500, pitch: [0.75, 1.3], ticks: [3, 14], gaps: [0.011, 0.075], dry: 0.003, falls: 0.25,
    spread: 6, least: 0.35, spots: [[-2.6, 1.2], [3.4, 1.6], [-6.5, 2.2], [0.8, 0.9]], every: 460, share: 0.5,
    joints: { strongest: 0.3, share: 0.14, after: [0.03, 0.4] },
    strain: { moves: 0.25, step: 1.7, share: 0.2, firstShare: 0.45 },
  },
  jumpM: 5,
  jumpSpeed: 0.5,
} as const;

/** A wet rail and damp panels are a little softer: what is left of a knock's level, and of a creak's, where all is wet through. */
export const WET = { knocks: 0.82, creak: 0.75 } as const;

/**
 * The motors, fed by an inverter (our own, no real type's): a sine cut into pulses. Measured in three real
 * trains, the ear follows not the pulses but the `tones` that climb with the speed, each a few seconds long
 * and none falling back: the motor's bars and slots, the gears' teeth. The pulses' carrier stands beside
 * them, faint and nearly still, until the field has the full volts and one pulse a turn (`onePulse`).
 */
export const DRIVE = {
  level: 0.125,
  /** The rolling takes over: from the first speed to the second (m/s) the song falls to `far` of itself. */
  fades: { from: 11, to: 16, far: 0.35 },
  /**
   * The motors heard, by bogie (of BOGIES in train.ts): our car's two and the leading car's near one,
   * each on an inverter of its own. No two wheels are worn alike: `tune` shifts a unit's frequencies,
   * `late` where its modes change, both as shares. So together they beat, and pass a change one after another.
   */
  units: [
    { bogie: 2, level: 1, tune: 1, late: 0 },
    { bogie: 3, level: 0.75, tune: 1.0043, late: 0.02 },
    { bogie: 1, level: 0.45, tune: 0.9964, late: -0.025 },
  ],
  /** The current's two stages of growing and falling (s each): about a second in all. */
  current: 0.3,
  /** The driver eases off before the speed is reached: from the first time left (s) to the second. */
  easesOff: [2.6, 0.7],
  /**
   * What keeps the tones from standing still: the pull's ripple as the rotor and the wheel turn (shares
   * of the level), its grain (noise up to `grainHz`), and the play in the gears (a share of the pitch).
   */
  rough: { rotor: 0.22, wheel: 0.12, grain: 0.34, grainHz: 26, play: 0.0024 },
  /** The field's frequency for a speed: the motor's pole pairs × gear ratio over the wheel (Hz per m/s). */
  fieldPerSpeed: 4.14,
  /** The wheel's turns a metre. */
  wheelPerMetre: 0.37,
  /** What the field runs ahead of the rotor by when pulling (Hz). */
  slip: 0.9,
  /** The carrier (Hz), and the level of the tones on either side of it. */
  carrier: 905,
  carried: 0.7,
  /**
   * From this field frequency (Hz) up there is one pulse a turn, and six times the field is heard at `level`.
   * Braking, the change comes lower by the share `hysteresis`. The sound dips by `dip` for `seconds`.
   */
  onePulse: { from: 47, level: 1.3, hysteresis: 0.05, dip: 0.5, seconds: 0.14 },
  /** Full voltage is reached at this field frequency (Hz); at rest it is `boost` of it. */
  base: 49,
  boost: 0.16,
  /** Braking by the motors ends between these speeds (m/s); the shoes take the train the rest. */
  regenEnds: [1.3, 2.6],
  /** What the motors' cases and the floor sing at: a tone comes and goes as it climbs through them, and another takes over. */
  sings: [
    { hz: 335, width: 38, gain: 0.6 },
    { hz: 560, width: 62, gain: 0.8 },
    { hz: 740, width: 85, gain: 1 },
    { hz: 2150, width: 230, gain: 0.75 },
  ],
  /** Between them, this share. */
  between: 0.03,
  /** Below the first (Hz) a case hardly sounds; above the second the floor lets little through. */
  passes: [240, 2600],
  /** The field's own hum, at twice its frequency. */
  hum: 0.05,
  /**
   * What the rotor's turning makes, `of` that many a turn: 14 teeth of the pinion, and twice; 40 slots with
   * four to either side for the field, 36 and 44, then twice as many, and three times. Numbers of our own.
   */
  tones: [
    { of: 14, level: 0.32 },
    { of: 28, level: 0.14 },
    { of: 36, level: 0.12 },
    { of: 44, level: 0.12 },
    { of: 76, level: 0.045 },
    { of: 84, level: 0.036 },
    { of: 116, level: 0.022 },
  ],
} as const;

/**
 * The brakes: the shoes' rub, which grows as the train slows for the last metres, and the sigh of
 * air let go once it stands.
 */
export const BRAKE = {
  rub: { hz: [290, 640], q: 1.1, level: 0.02, below: 2.8 },
  sigh: { after: 0.7, hz: 1050, q: 0.55, level: 0.085, attack: 0.09, decay: 0.42 },
} as const;

/**
 * The whole mix: `level` brings it to about −26 LUFS from one stop to the next, with room for the strongest knocks; `knee` is how high (of full scale)
 * the limiter lets it through untouched, and `ceiling` what no sample passes (about −1 dB).
 */
export const MIX = { level: 1.55, knee: 0.65, ceiling: 0.88 } as const;

/** The carriage around the listener: a short, soft echo, and shut windows. */
export const CABIN = {
  /** Above this (Hz) the windows and the seats take the sound away. */
  closed: 5200,
  echo: { seconds: 0.32, decay: 0.06, level: 0.32, darkest: 1500 },
} as const;
