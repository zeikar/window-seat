/** Samples a second of the songs made ahead: the frogs' and the surf's. */
export const LOOP_RATE = 32000;

/** Closes a loop: its last `seconds` are laid under its first, and cut off. */
export function looped(sound: Float32Array, seconds: number): Float32Array {
  const lap = Math.round(seconds * LOOP_RATE);
  const length = sound.length - lap;
  const out = sound.slice(0, length);
  for (let n = 0; n < lap; n++) {
    const x = n / lap;
    out[n] = sound[n]! * Math.sqrt(x) + sound[length + n]! * Math.sqrt(1 - x);
  }
  return out;
}
