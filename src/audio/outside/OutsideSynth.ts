import { CROSSING_BLINK_PERIOD_S } from '../../config';
import { otherSeed } from '../../sim/random';
import { approach } from '../dsp';
import type { JointFollower } from '../joints';
import { STOP_RATE } from '../stop/kit';
import { OUTSIDE } from '../stop/scene';
import { BLOCK } from '../TrainSynth';
import { CrossingBell } from './bell';
import { Bridge } from './bridge';
import { Chorus, SONGS, type Song, type Songs } from './chorus';
import { Platform } from './platform';
import type { Moment } from './moment';
import { CLEAR, Rain, type Air } from './rain';
import { coverAll, NOWHERE, shoreAt, type Crossing, type Scenery } from './scenery';
import { CICADAS, CRICKETS, FROGS, HIGURASHI, insectsUnder, KEEPS_UP, RAIN_FROGS, SEA, SHUT_IN_M, type HourSongs } from './tone';
import type { MetTrain } from './otherTrain';
import { Tunnel } from './tunnel';

/** The parts of the train on the audio thread (../joints.ts) that what stands outside is heard by. */
export type Follower = Pick<JointFollower, 'position' | 'speed' | 'rolling'>;

/** What the page tells the audio thread of the world outside, as it changes. */
export interface Word {
  /** What stands along the line from here on. */
  readonly scenery?: Scenery;
  /** Songs that have been made. */
  readonly songs?: Songs;
  /** Who sings at the hour, and in the season, that has come. */
  readonly hour?: HourSongs;
  /** The train met at the station ahead or at hand (otherTrain.ts); null for none. */
  readonly meeting?: MetTrain | null;
  /** Whether the audio thread is to count the time for the page (SoundGraph.count). */
  readonly count?: boolean;
}

export interface OutsideOptions {
  readonly sampleRate: number;
  readonly seed: number;
}

/** Crossings whose bells can be heard at once. */
const BELLS = 2;
const NOBODY_SINGS: HourSongs = { frogs: 0, cicadas: 0, higurashi: 0, crickets: 0 };

/**
 * What passes outside the train's windows, from the line itself and where the train is on it: a crossing's bell,
 * what a tunnel, a bridge and a platform do to the train's own sound, and what sings and breaks along
 * the way. Pure, as TrainSynth is, and allocation-free once made. It joins the train's sound before the
 * carriage closes round both (graph.ts).
 */
export class OutsideSynth {
  private readonly rate: number;
  private readonly moment: Moment = { distance: NaN, speed: 0, time: 0 };
  private readonly trainLeft = new Float32Array(BLOCK);
  private readonly trainRight = new Float32Array(BLOCK);
  private readonly bells: readonly CrossingBell[];
  private readonly ringing: (Crossing | null)[] = Array.from({ length: BELLS }, () => null);
  private readonly tunnel: Tunnel;
  private readonly bridge: Bridge;
  private readonly platform: Platform;
  private readonly rain: Rain;
  private readonly choruses: Readonly<Record<Song, Chorus>>;
  private scenery: Scenery = NOWHERE;
  private hour: HourSongs = NOBODY_SINGS;
  private shore = 0;
  /** The lamps' time as last told; the same again says nothing new. */
  private lamps = NaN;
  /** How far our own time is behind it (s). */
  private late = 0;
  /** How far the station's own singers have come up (0–1), as stop/ has them. */
  private station = NaN;
  private readonly stationComes: number;
  private readonly stationGoes: number;

  constructor({ sampleRate, seed }: OutsideOptions) {
    this.rate = sampleRate;
    this.stationComes = approach(BLOCK / sampleRate, OUTSIDE.up);
    this.stationGoes = approach(BLOCK / sampleRate, OUTSIDE.away);
    this.bells = this.ringing.map(() => new CrossingBell(sampleRate, BLOCK));
    this.tunnel = new Tunnel(sampleRate, BLOCK, seed);
    this.bridge = new Bridge(sampleRate, BLOCK, seed);
    this.platform = new Platform(sampleRate, BLOCK, seed);
    this.rain = new Rain(sampleRate, BLOCK, seed);
    this.choruses = {
      frogs: new Chorus(sampleRate, BLOCK, otherSeed(seed, 0x11), FROGS, STOP_RATE),
      cicadas: new Chorus(sampleRate, BLOCK, otherSeed(seed, 0x22), CICADAS, STOP_RATE),
      higurashi: new Chorus(sampleRate, BLOCK, otherSeed(seed, 0x55), HIGURASHI, STOP_RATE),
      crickets: new Chorus(sampleRate, BLOCK, otherSeed(seed, 0x44), CRICKETS, STOP_RATE),
      surf: new Chorus(sampleRate, BLOCK, otherSeed(seed, 0x33), SEA, STOP_RATE),
    };
  }

  /** A crossing keeps its bell as long as it is told of. */
  tell({ scenery, songs, hour }: Word): void {
    if (scenery) this.scenery = scenery;
    if (hour) this.hour = hour;
    if (songs) for (const song of SONGS) if (songs[song]) this.choruses[song].learn(songs[song]);
  }

  /**
   * Adds what is heard of the outside to the next BLOCK samples of the train's own sound, `left` and `right`.
   * `lamps` is the time the crossings' lamps keep (s), within their period, as last told, and `air` the weather and the doors.
   */
  render(train: Follower, lamps: number, left: Float32Array, right: Float32Array, air: Air = CLEAR): void {
    const { scenery, ringing, moment, hour, choruses, trainLeft, trainRight } = this;
    trainLeft.set(left);
    trainRight.set(right);
    this.follow(train, lamps);
    const { distance } = moment;
    this.assignBells(distance);
    // A tunnel shuts the rest of the world out.
    const open = 1 - coverAll(scenery.tunnels, distance, SHUT_IN_M);
    for (let b = 0; b < BELLS; b++) this.bells[b]!.add(left, right, ringing[b]!, open, moment);
    this.bridge.add(left, right, trainLeft, trainRight, scenery.bridges, moment);
    this.platform.add(left, right, trainLeft, trainRight, scenery.platforms, scenery.facing, moment);
    this.tunnel.add(left, right, trainLeft, trainRight, scenery.tunnels, moment);
    this.rain.add(left, right, scenery, moment, air);
    const beside = this.besideStation();
    const singing = open * beside;
    // The night's frogs, and those the rain has called out, whom no station has of its own.
    const nightly = hour.frogs * (1 + RAIN_FROGS.more * air.rain);
    const called = (1 - hour.frogs) * RAIN_FROGS.byDay * air.rain * (hour.called ?? 1);
    choruses.frogs.add(left, right, nightly + called, called > 0 ? (open * (nightly * beside + called)) / (nightly + called) : singing, scenery.frogs, moment);
    const dry = insectsUnder(air.overcast);
    choruses.cicadas.add(left, right, hour.cicadas * dry, singing, scenery.trees, moment);
    choruses.higurashi.add(left, right, hour.higurashi * dry, singing, scenery.trees, moment);
    choruses.crickets.add(left, right, hour.crickets * dry, singing, scenery.crickets, moment);
    const shore = shoreAt(scenery, distance);
    if (!Number.isNaN(shore)) this.shore = shore;
    choruses.surf.add(left, right, Number.isNaN(shore) ? 0 : 1, open, this.shore, moment);
  }

  /**
   * Moves on with the train and the lamps. What each frame puts right in them is taken up little by little: a bell
   * hears every hair's breadth of a step as a change of pitch.
   */
  private follow({ position, speed, rolling }: Follower, lamps: number): void {
    const { moment } = this;
    const dt = BLOCK / this.rate;
    moment.speed = speed;
    moment.distance += rolling ? speed * dt : 0;
    const off = position - moment.distance;
    if (Math.abs(off) < KEEPS_UP.jumpM) moment.distance += off * approach(dt, KEEPS_UP.withinS);
    else moment.distance = position;

    if (lamps !== this.lamps) {
      this.lamps = lamps;
      const turns = (lamps - moment.time) / CROSSING_BLINK_PERIOD_S;
      this.late = (turns - Math.round(turns)) * CROSSING_BLINK_PERIOD_S;
    }
    const most = KEEPS_UP.stretch * dt;
    const taken = Math.abs(this.late) > KEEPS_UP.jumpS ? this.late : Math.min(Math.max(this.late * approach(dt, KEEPS_UP.withinS), -most), most);
    this.late -= taken;
    moment.time += taken + dt;
  }

  /**
   * How much of the singers along the line is left beside a station's own (0–1). Those come up as the train comes to
   * stand and are left behind as it goes (stop/StopSound.ts); these make up for them, so that there is
   * always one chorus' worth.
   */
  private besideStation(): number {
    const stands = this.moment.speed === 0;
    if (Number.isNaN(this.station)) this.station = stands ? 1 : 0;
    this.station += ((stands ? 1 : 0) - this.station) * (stands ? this.stationComes : this.stationGoes);
    return Math.sqrt(1 - this.station ** 2);
  }

  /** The nearest crossings have the bells; one that is still among them keeps its own. */
  private assignBells(distance: number): void {
    const { ringing } = this;
    const { crossings } = this.scenery;
    let first: Crossing | null = null;
    let second: Crossing | null = null;
    for (const crossing of crossings) {
      if (first === null || Math.abs(crossing.post - distance) < Math.abs(first.post - distance)) {
        second = first;
        first = crossing;
      } else if (second === null || Math.abs(crossing.post - distance) < Math.abs(second.post - distance)) second = crossing;
    }
    if (ringing[0]?.centre === second?.centre || ringing[1]?.centre === first?.centre) {
      ringing[0] = second;
      ringing[1] = first;
    } else {
      ringing[0] = first;
      ringing[1] = second;
    }
  }
}
