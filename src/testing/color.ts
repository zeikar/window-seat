import type { Rgb } from '../render/post/toneMapping';

// Colour difference, for tests: CIEDE2000 between two sRGB colours (0–1 channels), through CIELAB
// under D65 (Sharma, Wu and Dalal, "The CIEDE2000 Color-Difference Formula", 2005).

const RAD = Math.PI / 180;

export const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export const linearToSrgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

export const mapRgb = (c: Readonly<Rgb>, f: (x: number) => number): Rgb => ({ r: f(c.r), g: f(c.g), b: f(c.b) });

/** An sRGB `0xRRGGBB` as channels of 0–1. */
export const rgbOf = (hex: number): Rgb => ({ r: ((hex >> 16) & 255) / 255, g: ((hex >> 8) & 255) / 255, b: (hex & 255) / 255 });

/** CIELAB of an sRGB colour: L*, a*, b*. */
export function labOf(color: Readonly<Rgb>): [number, number, number] {
  const { r, g, b } = mapRgb(color, srgbToLinear);
  const f = (t: number): number => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** The CIELAB hue of an sRGB colour (degrees, 0–360): about 20 is pink, 70 amber, 130 green, 300 blue-violet. */
export function hueOf(color: Readonly<Rgb>): number {
  const [, a, b] = labOf(color);
  return (Math.atan2(b, a) / RAD + 360) % 360;
}

export const deltaE2000 = (one: Readonly<Rgb>, two: Readonly<Rgb>): number => labDifference(labOf(one), labOf(two));

/** CIEDE2000 between two CIELAB colours. */
export function labDifference([l1, a1, b1]: readonly [number, number, number], [l2, a2, b2]: readonly [number, number, number]): number {
  const mean7 = ((Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2) ** 7;
  const g = 1 + 0.5 * (1 - Math.sqrt(mean7 / (mean7 + 25 ** 7)));
  const c1 = Math.hypot(a1 * g, b1);
  const c2 = Math.hypot(a2 * g, b2);
  const h1 = (Math.atan2(b1, a1 * g) / RAD + 360) % 360;
  const h2 = (Math.atan2(b2, a2 * g) / RAD + 360) % 360;
  const grey = c1 * c2 === 0;
  let dh = grey ? 0 : h2 - h1;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  let h = h1 + h2;
  if (!grey) {
    if (Math.abs(h1 - h2) <= 180) h /= 2;
    else h = h < 360 ? (h + 360) / 2 : (h - 360) / 2;
  }
  const l = (l1 + l2) / 2;
  const c = (c1 + c2) / 2;
  const t =
    1 - 0.17 * Math.cos((h - 30) * RAD) + 0.24 * Math.cos(2 * h * RAD) + 0.32 * Math.cos((3 * h + 6) * RAD) - 0.2 * Math.cos((4 * h - 63) * RAD);
  const dL = (l2 - l1) / (1 + (0.015 * (l - 50) ** 2) / Math.sqrt(20 + (l - 50) ** 2));
  const dC = (c2 - c1) / (1 + 0.045 * c);
  const dH = (2 * Math.sqrt(c1 * c2) * Math.sin((dh / 2) * RAD)) / (1 + 0.015 * c * t);
  const rotation = -2 * Math.sqrt(c ** 7 / (c ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((h - 275) / 25) ** 2)) * RAD);
  return Math.sqrt(dL * dL + dC * dC + dH * dH + rotation * dC * dH);
}
