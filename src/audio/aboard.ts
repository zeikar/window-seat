import { STATION_DWELL_S } from '../config';
import type { Season } from '../sim/season';
import { LIFE } from '../sim/seasonLife';
import type { Weather } from '../sim/Weather';
import type { Meeting, MeetingWatch } from '../world/meetings';
import { HeardFireworks, type HeardFireworksOptions } from './fireworks';
import type { SoundGraph } from './graph';
import { Lookout } from './outside/Lookout';
import type { SoundingCrew } from './RideSound';
import type { Hour } from './stop/insects';
import { Stops, type HeardRide, type HeardStation } from './stop/Stops';
import { StopSound } from './stop/StopSound';
import { Workshop } from './stop/Workshop';
import { Booth } from './voice/Booth';
import { CarriageSpeakers } from './voice/CarriageSpeakers';
import { Crew } from './voice/Crew';
import type { CrewedRide, CrewedStation } from './voice/timetable';

/** How far the loudspeaker muffles the voice, 0–1: a station's name is made out by someone who knows it. */
const MUFFLE = 0.6;

export interface AboardOptions {
  readonly ride: CrewedRide & HeardRide;
  readonly seed: number;
  /** The first station whose stop lies strictly beyond a distance (m). */
  readonly stationAfter: (distance: number) => HeardStation & CrewedStation;
  /** The station the ride opens at, if it does at any. */
  readonly opensAt: number | null;
  /** How long it stands there (s). */
  readonly openingDwell: number;
  /** The hour outside. */
  readonly hour: () => Hour;
  /** The season outside; summer unless given. */
  readonly season?: () => Season;
  /** The train met at the station ahead or at hand (world/meetings.ts), if any is watched for. */
  readonly meeting?: Pick<MeetingWatch, 'meeting' | 'stop'>;
  /** The weather outside as it is heard ({@link heardWeather}); clear unless given. */
  readonly weather?: Weather;
  /** The fireworks of the night outside; none are heard unless given. */
  readonly fireworks?: Omit<HeardFireworksOptions, 'seed' | 'season'>;
}

/** The weather as it is heard: what falls in winter is snow, which patters on nothing and drips from nothing (sim/seasonLife.ts, #365). The sky is closed over all the same. */
export function heardWeather(weather: Weather, season: () => Season): Weather {
  return {
    get overcast() {
      return weather.overcast;
    },
    get rain() {
      return weather.rain * LIFE.rain[season()];
    },
    get wet() {
      return weather.wet * LIFE.rain[season()];
    },
    get opening() {
      return weather.opening;
    },
    get tear() {
      return weather.tear;
    },
  };
}

/** Brings the guard's voice, the stations' own sounds and what passes outside into a sound that has just been made. */
export function aboard(graph: SoundGraph, { ride, seed, stationAfter, opensAt, openingDwell, hour, season = () => 'summer', meeting, weather, fireworks }: AboardOptions): SoundingCrew {
  const { context, beside, ride: bus } = graph;
  const line = { seed, stationAfter, opensAt };
  const crew = new Crew({ ...line, booth: new Booth(seed, MUFFLE), speakers: new CarriageSpeakers(context, beside, bus.gain) });
  const sound = new StopSound(context, beside, weather);
  const stops = new Stops({
    ...line, hour, season, dwell: STATION_DWELL_S, openingDwell, maker: new Workshop(), sound,
    runsThrough: () => meeting?.meeting?.kind === 'through',
  });
  const lookout = new Lookout({ seed, hour, season, rains: () => weather !== undefined && weather.rain > 0, tell: (word, transfer) => graph.pass(word, transfer) });
  const show = fireworks ? new HeardFireworks(context, beside, { ...fireworks, seed, season }) : null;
  let met: Meeting | null = null;
  return {
    frame(dt) {
      if (meeting && meeting.meeting !== met) {
        met = meeting.meeting;
        graph.pass({ meeting: met && { ...met, stop: meeting.stop } });
      }
      crew.frame(ride, dt);
      stops.frame(ride);
      graph.doors = sound.doors;
      lookout.frame(ride.distance);
      show?.frame(ride.distance);
    },
    hush() {
      crew.hush();
      stops.hold();
      show?.hush();
    },
    close() {
      crew.close();
      stops.close();
      show?.hush();
      lookout.close();
    },
  };
}
