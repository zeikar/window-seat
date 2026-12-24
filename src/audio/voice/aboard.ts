import type { SoundGraph } from '../graph';
import type { SoundingCrew } from '../RideSound';
import { Booth } from './Booth';
import { CarriageSpeakers } from './CarriageSpeakers';
import { Crew, type CrewOptions } from './Crew';
import type { CrewedRide } from './timetable';

/** How far the loudspeaker muffles the voice, 0–1: a station's name is made out by someone who knows it. */
const MUFFLE = 0.6;

export interface AboardOptions extends Pick<CrewOptions, 'seed' | 'stationAfter' | 'opensAt'> {
  readonly ride: CrewedRide;
}

/** Puts the crew on the carriage's loudspeakers, in a sound that has just been made. */
export function aboard({ context, announcer, ride: bus }: SoundGraph, { ride, seed, ...line }: AboardOptions): SoundingCrew {
  const crew = new Crew({ seed, ...line, booth: new Booth(seed, MUFFLE), speakers: new CarriageSpeakers(context, announcer, bus.gain) });
  return {
    frame: (dt) => crew.frame(ride, dt),
    hush: () => crew.hush(),
    close: () => crew.close(),
  };
}
