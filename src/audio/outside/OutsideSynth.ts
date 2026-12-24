import { BLOCK } from '../TrainSynth';
import { CrossingBell } from './bell';
import { Bridge } from './bridge';
import { Chorus, type Loop } from './chorus';
import { LOOP_RATE } from './loops';
import { Platform } from './platform';
import { NOWHERE, type Crossing, type Scenery } from './scenery';
import { CICADAS, CRICKETS, FROGS, SEA } from './tone';
import { Tunnel } from './tunnel';

/** The ride at the end of a block: where the seat is (m), how fast (m/s), and the ride's time (s), which the crossings' lamps keep. */
export interface Moment {
  distance: number;
  speed: number;
  time: number;
  /** 1 while time passes, 0 while the ride is paused. */
  run: number;
}

/** How much each kind of singer sings at this hour (0–1). */
export interface HourSongs {
  frogs: number;
  cicadas: number;
  crickets: number;
}

export interface OutsideOptions {
  readonly sampleRate: number;
  readonly seed: number;
  readonly frogs?: readonly Loop[];
  readonly cicadas?: readonly Loop[];
  readonly crickets?: readonly Loop[];
  readonly surf?: readonly Loop[];
}

/** Crossings whose bells can be heard at once. */
const BELLS = 2;

/**
 * What passes outside the train's windows, from the line itself and where the train is on it: a crossing's bell,
 * what a tunnel, a bridge and a platform do to the train's own sound, and what sings and breaks along
 * the way. Pure, as TrainSynth is, and allocation-free once made. It joins the train's sound before the
 * carriage closes round both (graph.ts).
 */
export class OutsideSynth {
  private scenery: Scenery = NOWHERE;
  private readonly bells: readonly CrossingBell[];
  private readonly ringing: (Crossing | null)[] = Array.from({ length: BELLS }, () => null);
  private readonly tunnel: Tunnel;
  private readonly bridge: Bridge;
  private readonly platform: Platform;
  private readonly frogs: Chorus;
  private readonly cicadas: Chorus;
  private readonly crickets: Chorus;
  private readonly sea: Chorus;
  private shore = 0;

  constructor({ sampleRate, seed, frogs = [], cicadas = [], crickets = [], surf = [] }: OutsideOptions) {
    this.bells = this.ringing.map(() => new CrossingBell(sampleRate, BLOCK));
    this.tunnel = new Tunnel(sampleRate, BLOCK, seed);
    this.bridge = new Bridge(sampleRate, BLOCK, seed);
    this.platform = new Platform(sampleRate, BLOCK, seed);
    this.frogs = new Chorus(sampleRate, BLOCK, seed ^ 0x11, FROGS, frogs, LOOP_RATE);
    this.cicadas = new Chorus(sampleRate, BLOCK, seed ^ 0x22, CICADAS, cicadas, LOOP_RATE);
    this.crickets = new Chorus(sampleRate, BLOCK, seed ^ 0x44, CRICKETS, crickets, LOOP_RATE);
    this.sea = new Chorus(sampleRate, BLOCK, seed ^ 0x33, SEA, surf, LOOP_RATE);
  }

  /** What stands along the line from here on. A crossing keeps its bell as long as it is told of. */
  tell(scenery: Scenery): void {
    this.scenery = scenery;
  }

  /**
   * Adds the next BLOCK samples to both ears. `shore` is how far off the sea breaks here (m), null where there is none; `trainLeft` and `trainRight` are the train's
   * own.
   */
  render(moment: Moment, shore: number | null, songs: HourSongs, trainLeft: Float32Array, trainRight: Float32Array, left: Float32Array, right: Float32Array): void {
    const { scenery, ringing } = this;
    this.assignBells(moment.distance);
    for (let b = 0; b < BELLS; b++) this.bells[b]!.add(left, right, ringing[b]!, moment);
    this.bridge.add(left, right, trainLeft, trainRight, scenery.bridges, moment);
    this.platform.add(left, right, trainLeft, trainRight, scenery.platforms, moment);
    this.tunnel.add(left, right, trainLeft, trainRight, scenery.tunnels, moment);
    this.frogs.add(left, right, songs.frogs, scenery.frogs, moment);
    this.cicadas.add(left, right, songs.cicadas, scenery.cicadas, moment);
    this.crickets.add(left, right, songs.crickets, scenery.crickets, moment);
    if (shore !== null) this.shore = shore;
    this.sea.add(left, right, shore === null ? 0 : 1, this.shore, moment);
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
