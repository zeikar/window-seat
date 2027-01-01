import { kit, type Drawing } from '../figures/kit';
import type { PrintContext } from '../print';

/*
 * Another season's colours on a part of a summer drawing (figures/): the same fields turned gold, the same shirt in wool. What is
 * between two hues of the wheel takes the place of its lightness in a ramp of inks, dark to light; what lies between no two stays.
 * So the light and the folds are the drawing's own, and its lines stand in one place.
 */

/** From one hue to another (degrees, round past 360), and the inks from dark to light, evenly. */
export type Dip = readonly [from: number, to: number, ...ramp: number[]];
export type Dye = readonly Dip[];
type Part = Drawing[string];

/** A colour as the drawings write it, "#rrggbb" or "#rrggbbaa", in the dye; `known` holds those asked for before. */
export function dipped(colour: string, dye: Dye, known: Map<string, string> = new Map()): string {
  const found = known.get(colour);
  if (found !== undefined) return found;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16)) as [number, number, number];
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  const span = high - low || 1;
  const sixth = high === r ? (g - b) / span : high === g ? 2 + (b - r) / span : 4 + (r - g) / span;
  const hue = (sixth * 60 + 360) % 360;
  const dip = dye.find(([from, to]) => (from <= to ? hue >= from && hue <= to : hue >= from || hue <= to));
  let out = colour;
  if (dip) {
    const ramp = dip.slice(2);
    const at = ((0.3 * r + 0.59 * g + 0.11 * b) / 255) * (ramp.length - 1);
    const i = Math.min(Math.floor(at), ramp.length - 2);
    const [a, z] = [ramp[i]!, ramp[i + 1]!];
    const mix = (shift: number): number => Math.round(((a >> shift) & 255) + (((z >> shift) & 255) - ((a >> shift) & 255)) * (at - i));
    out = `#${((mix(16) << 16) | (mix(8) << 8) | mix(0)).toString(16).padStart(6, '0')}${colour.slice(7)}`;
  }
  known.set(colour, out);
  return out;
}

/** The context with every colour that is set on it, and every gradient's, in the dye. */
export function dyeing(g: PrintContext, dye: Dye): PrintContext {
  const known = new Map<string, string>();
  const dip = (colour: string): string => (colour.startsWith('#') ? dipped(colour, dye, known) : colour);
  const gradient = (made: CanvasGradient): CanvasGradient => {
    const add = made.addColorStop.bind(made);
    made.addColorStop = (at, colour) => add(at, dip(colour));
    return made;
  };
  const own = {
    createLinearGradient: (...at: Parameters<PrintContext['createLinearGradient']>) => gradient(g.createLinearGradient(...at)),
    createRadialGradient: (...at: Parameters<PrintContext['createRadialGradient']>) => gradient(g.createRadialGradient(...at)),
  };
  const calls = new Map<PropertyKey, unknown>(Object.entries(own));
  return new Proxy(g, {
    get(target, name) {
      const call = calls.get(name);
      if (call) return call;
      const value: unknown = Reflect.get(target, name, target);
      if (typeof value !== 'function') return value;
      // A canvas's own calls want the canvas.
      const bound: unknown = value.bind(target);
      calls.set(name, bound);
      return bound;
    },
    set: (target, name, value: unknown) => Reflect.set(target, name, typeof value === 'string' && (name === 'fillStyle' || name === 'strokeStyle') ? dip(value) : value, target),
  });
}

/** A part of a drawing in a dye: it is given a kit of its own, whose every colour passes through it. */
export const dyed =
  (part: Part, dye: Dye): Part =>
  (_, g) => {
    const through = dyeing(g, dye);
    part(kit(through), through);
  };
