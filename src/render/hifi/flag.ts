// SPIKE: the high-fidelity look, behind `?look=hifi`. Features can be switched off one by one
// with `?hifiOff=shadow,ao,bloom,...` to measure what each costs.

const search = typeof location === 'undefined' ? '' : location.search;
const params = new URLSearchParams(search);

/** The hifi look is on (`?look=hifi`). */
export const HIFI = params.get('look') === 'hifi';

const off = new Set((params.get('hifiOff') ?? '').split(',').filter(Boolean));

/** A hifi feature is on: the look is hifi and `?hifiOff=` does not name it. */
export function hifiOn(feature: string): boolean {
  return HIFI && !off.has(feature);
}

/** A numeric URL parameter for tuning (`?hifiExposure=1.2`). */
export function hifiParam(name: string, fallback: number): number {
  const v = params.get(name);
  if (v === null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** `?view=sky`: hide the carriage and look up at the sky (both looks), for a sky-heavy shot. */
export const VIEW = params.get('view');
