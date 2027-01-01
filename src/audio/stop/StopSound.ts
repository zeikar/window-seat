import type { RideState } from '../../sim/Ride';
import type { Weather } from '../../sim/Weather';
import { insectsUnder } from '../outside/tone';
import { STOP_RATE } from './kit';
import { doorsAt, OUTSIDE, sceneOf, type Scene, type Stop } from './scene';
import type { StopSounds } from './stage';

/** The parts of the ride (sim/Ride.ts) a stop is heard by. */
export interface StoppingRide {
  readonly state: RideState;
  readonly dwellRemaining: number;
  readonly paused: boolean;
}

/** What shut doors leave of the outside: its level, and little above (Hz). Not silence: the car's walls are thin. */
export const SHUT_OUT = { level: 0.28, hz: 3000 } as const;
const OPEN_HZ = 14000;
/** A sound joined in the middle, or cut off, is faded over this long (s, a time constant). */
const CUT = 0.012;
/** The sky closes over: the insects outside fall silent this smoothly (a time constant, s). */
const HUSH = 0.1;
/** Another hour comes while the train stands: its insects come up, and the last one's go, this smoothly (a time constant, s). */
const TURN = 0.4;
/** The sound may be this far from the ride (s) before it is put right. */
const APART = 0.15;

/**
 * A stop's sounds in a Web Audio graph, kept to the ride. What is played depends only on how long the
 * train has stood and will still stand, so a sound that comes on in the middle, or a ride that goes on after a pause,
 * joins the stop where it is. Once the train moves, or is put elsewhere, every door is silent.
 */
export class StopSound {
  /** Whether a melody the station has is played: set before the train stands there, or as it comes to. */
  melody = true;
  private readonly out: GainNode;
  private readonly outside: GainNode;
  private readonly doorway: BiquadFilterNode;
  /** What goes on outside under an open sky, and under a closed one. */
  private readonly fair: GainNode;
  private readonly grey: GainNode;
  private hush = 0;
  private playing: { readonly source: AudioBufferSourceNode; readonly fade: GainNode }[] = [];
  private readonly buffers = new Map<keyof StopSounds, AudioBuffer>();
  private scene: Scene | null = null;
  private dwell = 0;
  private standsOpen = 0;
  /** The moment on the audio clock the train came to stand; NaN while nothing is laid out. */
  private stood = NaN;

  constructor(
    private readonly context: BaseAudioContext,
    into: AudioNode,
    private readonly weather?: Pick<Weather, 'overcast'>,
  ) {
    this.out = new GainNode(context);
    this.outside = new GainNode(context, { gain: 0 });
    this.doorway = new BiquadFilterNode(context, { type: 'lowpass', frequency: SHUT_OUT.hz, Q: 0.5 });
    this.fair = new GainNode(context);
    this.grey = new GainNode(context, { gain: 0 });
    this.fair.connect(this.doorway);
    this.grey.connect(this.doorway);
    this.doorway.connect(this.outside).connect(this.out).connect(into);
  }

  /**
   * What the station the train comes to, or stands at, sounds like; null while it is not made yet. Given again while that
   * station is heard, it is the same in another hour: what goes on outside changes over, and all else is left as it is.
   */
  station(stop: Stop | null, sounds: StopSounds | null): void {
    const again = stop !== null && sounds !== null && !Number.isNaN(this.stood);
    if (!again) this.leave();
    this.buffers.clear();
    this.scene = null;
    if (stop === null || sounds === null) return;
    this.scene = sceneOf(stop);
    this.dwell = stop.dwell;
    for (const [part, [left, right]] of Object.entries(sounds) as [keyof StopSounds, StopSounds['outside']][]) {
      const buffer = new AudioBuffer({ length: left.length, numberOfChannels: 2, sampleRate: STOP_RATE });
      buffer.copyToChannel(left, 0);
      buffer.copyToChannel(right, 1);
      this.buffers.set(part, buffer);
    }
    if (again) this.turn();
  }

  /** A frame of the ride. Allocates nothing but as the train comes to stand. */
  frame(ride: StoppingRide): void {
    if (ride.state !== 'STOPPED') {
      this.standsOpen = 0;
      if (!Number.isNaN(this.stood)) this.leave();
      return;
    }
    if (this.scene === null) return;
    if (ride.paused) {
      if (!Number.isNaN(this.stood)) this.hold();
      return;
    }
    const gone = this.dwell - ride.dwellRemaining;
    const now = this.context.currentTime;
    this.heed(now);
    this.standsOpen = doorsAt(this.scene, gone);
    if (Math.abs(now - this.stood - gone) <= APART) return;
    this.cut();
    this.lay(this.scene, now, gone);
  }

  /** How far the doors stand open (0–1): shut unless the train stands. */
  get doors(): number {
    return this.standsOpen;
  }

  /** The insects outside sing, or not, as the sky is. */
  private heed(now: number): void {
    const hush = this.weather ? 1 - insectsUnder(this.weather.overcast) : 0;
    if (hush === this.hush) return;
    this.hush = hush;
    this.fair.gain.setTargetAtTime(1 - hush, now, HUSH);
    this.grey.gain.setTargetAtTime(hush, now, HUSH);
  }

  /** The ride is paused, or nobody hears it: a later frame takes the stop up again where it is then. */
  hold(): void {
    this.cut();
    this.stood = NaN;
  }

  /** Falls silent for good; its nodes go with the context. */
  close(): void {
    this.leave();
  }

  /** Lays out what is left of a stop, `gone` seconds of which have passed. */
  private lay(scene: Scene, now: number, gone: number): void {
    this.stood = now - gone;
    const { doorway, outside, buffers } = this;
    for (const { part, at } of scene.entries) {
      const sound = buffers.get(part);
      // The melody and the whistle are out there; the doors and their chime are in here.
      if (sound && (part !== 'melody' || this.melody)) this.play(sound, at - gone, part === 'melody' || part === 'whistle' ? doorway : this.out);
    }
    this.layOutside(gone);

    const level = (doors: number): number => SHUT_OUT.level * (1 / SHUT_OUT.level) ** doors;
    const hz = (doors: number): number => SHUT_OUT.hz * (OPEN_HZ / SHUT_OUT.hz) ** doors;
    const doors = doorsAt(scene, gone);
    doorway.frequency.cancelScheduledValues(now);
    doorway.frequency.setValueAtTime(hz(doors), now);
    outside.gain.cancelScheduledValues(now);
    // It comes up from nothing, then follows the doors.
    outside.gain.setTargetAtTime(level(doors), now, gone > 0.1 ? CUT : OUTSIDE.up);
    for (const span of [scene.opens, scene.shuts]) {
      if (span === null || span[1] <= gone) continue;
      const from = Math.max(span[0], gone);
      const [a, b] = [doorsAt(scene, from), doorsAt(scene, span[1])];
      const [start, end] = [now + from - gone + 4 * CUT, now + span[1] - gone + 4 * CUT];
      for (const [param, of] of [[doorway.frequency, hz], [outside.gain, level]] as const) {
        param.setValueAtTime(of(a), start);
        param.exponentialRampToValueAtTime(of(b), end);
      }
    }
  }

  /** What goes on and on outside, `gone` seconds into the stop; it comes up over `up` (a time constant, s), at once by default. */
  private layOutside(gone: number, up = 0): void {
    for (const [name, into] of [['outside', this.fair], ['overcast', this.grey]] as const) {
      const beyond = this.buffers.get(name);
      if (beyond) this.play(beyond, -(gone % beyond.duration), into, true, up);
    }
  }

  /** What goes on outside gives way to the new hour's. The doors' own course, and what is played once, go on. */
  private turn(): void {
    const now = this.context.currentTime;
    for (const { source, fade } of this.playing) {
      if (!source.loop) continue;
      fade.gain.setTargetAtTime(0, now, TURN);
      source.stop(now + TURN * 8);
    }
    this.layOutside(now - this.stood, TURN);
  }

  /** Plays a sound `ahead` seconds from now, or from the middle where that is past; it comes up over `up` (a time constant, s). */
  private play(buffer: AudioBuffer, ahead: number, into: AudioNode, loop = false, up = ahead < 0 && !loop ? CUT : 0): void {
    const { context } = this;
    if (!loop && ahead + buffer.duration <= 0) return;
    const source = new AudioBufferSourceNode(context, { buffer, loop });
    const now = context.currentTime;
    const fade = new GainNode(context, { gain: up > 0 ? 0 : 1 });
    if (up > 0) fade.gain.setTargetAtTime(1, now, up);
    source.connect(fade).connect(into);
    const playing = { source, fade };
    this.playing.push(playing);
    source.onended = () => {
      source.disconnect();
      fade.disconnect();
      this.playing = this.playing.filter((p) => p !== playing);
    };
    source.start(now + Math.max(0, ahead), Math.max(0, -ahead));
  }

  /** The train is away: its doors are heard no more, and the station falls behind. */
  private leave(): void {
    this.stood = NaN;
    const now = this.context.currentTime;
    this.outside.gain.cancelScheduledValues(now);
    this.outside.gain.setTargetAtTime(0, now, OUTSIDE.away);
    for (const { source, fade } of this.playing) {
      const { loop } = source;
      if (!loop) fade.gain.setTargetAtTime(0, now, CUT);
      source.stop(now + (loop ? OUTSIDE.away : CUT) * 8);
    }
    this.playing = [];
  }

  private cut(): void {
    const now = this.context.currentTime;
    for (const { source, fade } of this.playing) {
      fade.gain.cancelScheduledValues(now);
      fade.gain.setTargetAtTime(0, now, CUT);
      source.stop(now + CUT * 8);
    }
    this.playing = [];
  }
}
