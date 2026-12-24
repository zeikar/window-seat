import { decibels, type Samples } from './sound';
import { VOICE_RATE } from './voice';

/** How far the ride goes down while somebody speaks (dB), and how quickly it goes and comes back (time constants, s). */
export const DUCK = { db: -4, down: 0.12, up: 0.5 } as const;

/** How loud the lines are where full scale is 1 (dB): measured, some 6 to 8 dB(A) over #161's train at cruise while it is held down. */
export const SPOKEN_DB = -8;

/** The time constant a line that is cut short dies with (s): soon, but without a click of ours. */
const CUT = 0.02;

/**
 * The carriage's loudspeakers in a Web Audio graph: one line at a time into `into`, while `ride`, the gain
 * of everything else, is held down a little. `into` takes full scale as 1.
 */
export class CarriageSpeakers {
  private readonly volume: GainNode;
  private playing: { readonly source: AudioBufferSourceNode; readonly cut: GainNode } | null = null;

  constructor(
    private readonly context: BaseAudioContext,
    into: AudioNode,
    private readonly ride: AudioParam,
    volume = decibels(SPOKEN_DB),
  ) {
    this.volume = new GainNode(context, { gain: volume });
    this.volume.connect(into);
  }

  /** Plays a line from its start, in place of any other. */
  play(sound: Samples): void {
    this.hush();
    const { context, ride } = this;
    const buffer = new AudioBuffer({ length: sound.length, sampleRate: VOICE_RATE });
    buffer.copyToChannel(sound, 0);
    const source = new AudioBufferSourceNode(context, { buffer });
    const cut = new GainNode(context);
    source.connect(cut).connect(this.volume);
    const playing = { source, cut };
    this.playing = playing;
    source.onended = () => {
      source.disconnect();
      cut.disconnect();
      if (this.playing === playing) this.playing = null;
    };
    const now = context.currentTime;
    ride.cancelScheduledValues(now);
    ride.setTargetAtTime(decibels(DUCK.db), now, DUCK.down);
    ride.setTargetAtTime(1, now + buffer.duration, DUCK.up);
    source.start(now);
  }

  /** Cuts off what is being said. */
  hush(): void {
    if (!this.playing) return;
    const { source, cut } = this.playing;
    this.playing = null;
    const now = this.context.currentTime;
    cut.gain.setTargetAtTime(0, now, CUT);
    source.stop(now + 8 * CUT);
    this.ride.cancelScheduledValues(now);
    this.ride.setTargetAtTime(1, now, DUCK.up);
  }

  /** Falls silent for good; its nodes go with the context. */
  close(): void {
    this.hush();
  }
}
