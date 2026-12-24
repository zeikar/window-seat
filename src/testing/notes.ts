// Whether a dry sound has turned into a note: both 0 to 1, for sounds at 48 kHz.

const RATE = 48_000;

/** The most alike a sound is to itself a while later, 0 to 1, for delays from `from` to `to` samples. */
const alike = (x: Float32Array, from: number, to: number): number => {
  let most = 0;
  for (let delay = from; delay < to; delay++) {
    let [both, one, other] = [0, 0, 0];
    for (let i = 0; i + delay < x.length; i++) {
      both += x[i]! * x[i + delay]!;
      one += x[i]! ** 2;
      other += x[i + delay]! ** 2;
    }
    most = Math.max(most, both / Math.sqrt(one * other + 1e-30));
  }
  return most;
};

/** How evenly it ticks: its loudness by the millisecond against itself 7 to 60 ms later, over 150 ms, at the most even. */
export const beat = (x: Float32Array): number => {
  const step = RATE / 1000;
  const raw = Float32Array.from({ length: Math.floor(x.length / step) }, (_, t) => Math.hypot(...x.subarray(t * step, (t + 1) * step)));
  const loud = raw.map((_, t) => (raw[t - 1] ?? 0) / 2 + raw[t]! + (raw[t + 1] ?? 0) / 2);
  const spread = (y: Float32Array): number => {
    const mean = y.reduce((a, b) => a + b, 0) / y.length;
    y.forEach((v, i) => (y[i] = v - mean));
    return y.reduce((a, b) => a + b * b, 0);
  };
  const all = spread(loud.slice());
  let most = 0;
  for (let at = 0; at + 150 <= loud.length; at += 25) {
    const part = loud.slice(at, at + 150);
    if (spread(part) > 0.05 * all) most = Math.max(most, alike(part, 7, 60));
  }
  return most;
};

/** How clear a pitch it has, 60 to 900 Hz, taken over the whole of it at a quarter of the rate. */
export const pitch = (x: Float32Array): number => {
  const slow = Float32Array.from({ length: x.length / 4 }, (_, i) => x[4 * i]! + x[4 * i + 1]! + x[4 * i + 2]! + x[4 * i + 3]!);
  return alike(slow, Math.round(RATE / 4 / 900), Math.round(RATE / 4 / 60));
};
