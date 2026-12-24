import { MIX } from './tone';

/** The limiter: straight up to its knee, then bending to its ceiling, which no input passes. */
export function limit(x: number): number {
  const a = Math.abs(x);
  if (a <= MIX.knee) return x;
  const room = MIX.ceiling - MIX.knee;
  return Math.sign(x) * (MIX.knee + room * Math.tanh((a - MIX.knee) / room));
}
