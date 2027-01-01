import { WOODED_HILLS } from '../config';
import { hash01, valueNoise1D } from '../sim/random';
import { freezeAll, memoBySegment } from './memo';

/*
 * The wooded hills behind the fields (#353): the shape of the two nearer ridges. Each has round backs, some with a shoulder, one
 * to a cell of the line at most, grown together where they meet and with a thin line of trees between; over longer stretches
 * they come and go. Before a hill's back lies a spur of it (`spurAt`), lower and off to a side, over which the woods show
 * in a step of light. Pure in the seed and the place; no Three.js.
 */

/** A hill's back: its middle along the line (world m), its height (m), and how far it reaches to either side (m; up the line and on). */
interface Back {
  readonly at: number;
  readonly heightM: number;
  readonly reachM: readonly [before: number, after: number];
}
interface Hill {
  readonly backs: readonly Back[];
  readonly spurs: readonly Back[];
}

const SALT_HILL = 0x35301;
const SALT_OPEN = 0x35381;
const SALT_BELT = 0x35391;
const SALT_COPSE = 0x353a1;
const NONE: Hill = Object.freeze({ backs: Object.freeze([]), spurs: Object.freeze([]) });
const between = ([a, b]: readonly [number, number], t: number): number => a + (b - a) * t;

/** How far (0–1) the land is shut in by hills there: long stretches have them, and about a third of the way lies open. */
function shutIn(seed: number, distance: number): number {
  const { lengthM, from, to } = WOODED_HILLS.open;
  const n = 0.72 * valueNoise1D(seed, SALT_OPEN, distance / lengthM) + 0.28 * valueNoise1D(seed, SALT_OPEN + 1, (2.7 * distance) / lengthM);
  const t = Math.min(Math.max((n - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
}

const hillIn = WOODED_HILLS.layers.map((spec, layer) =>
  memoBySegment(8, (seed, cell): Hill => {
    const r = (k: number): number => hash01(seed, cell * 32 + k, SALT_HILL + layer);
    const at = (cell + 0.5 + (r(0) - 0.5) * spec.stray) * spec.cellM;
    const shut = shutIn(seed, at);
    if (r(1) >= shut * spec.share) return NONE;
    const size = r(2);
    const heightM = between(spec.heightM, size) * (0.7 + 0.3 * shut);
    const reach = (k: number): number => between(spec.reachM, 0.65 * size + 0.35 * r(k));
    const top: Back = { at, heightM, reachM: [reach(3), reach(4)] };
    const backs = [top];
    const side = r(5) < 0.5 ? -1 : 1;
    if (r(6) < spec.shoulder) {
      const off = side * (0.62 + 0.3 * r(7)) * top.reachM[side < 0 ? 0 : 1];
      backs.push({ at: at + off, heightM: heightM * (0.5 + 0.24 * r(8)), reachM: [0.72 * reach(9), 0.72 * reach(10)] });
    }
    const aside = (r(11) < 0.3 ? side : -side) * (0.2 + 0.5 * r(12)) * top.reachM[0];
    const spurs: Back[] = [{ at: at + aside, heightM: heightM * (0.48 + 0.26 * r(13)), reachM: [0.75 * reach(14), 0.75 * reach(15)] }];
    return Object.freeze({ backs: freezeAll(backs), spurs: freezeAll(spurs) });
  }),
);

/** How high (m) a back stands at a place: round on top, and running out level at its foot. */
function back({ at, heightM, reachM }: Back, distance: number): number {
  const u = distance < at ? (at - distance) / reachM[0] : (distance - at) / reachM[1];
  if (u >= 1) return 0;
  const v = 1 - u * u;
  return heightM * v * Math.sqrt(v);
}

/** The backs of the cells about a place, grown together: where two meet, a little higher than either. */
function grown(seed: number, layer: number, distance: number, of: keyof Hill): number {
  const spec = WOODED_HILLS.layers[layer]!;
  const cell = Math.floor(distance / spec.cellM);
  let sum = 0;
  for (let k = cell - 1; k <= cell + 1; k++) {
    for (const b of hillIn[layer]!(seed, k)[of]) {
      const h = back(b, distance);
      sum += h * h * h;
    }
  }
  return Math.cbrt(sum);
}

/** The height (m) of the wooded hills of ridge `layer` at a world distance; 0 where only the line of trees at their foot stands. Continuous. */
export const hillsAt = (seed: number, layer: number, distance: number): number => Math.min(grown(seed, layer, distance, 'backs'), WOODED_HILLS.layers[layer]!.heightM[1]);

/** How high (m) the line of trees between the hills stands there, where there is one: in copses, now lower, now higher. */
export function lineAt(seed: number, layer: number, distance: number): number {
  const { lineM, copseM } = WOODED_HILLS.layers[layer]!;
  const n = Math.min(Math.max((valueNoise1D(seed, SALT_COPSE + layer, distance / 70) - 0.35) * 2, 0), 1);
  return lineM + copseM * n * n * (3 - 2 * n);
}

/**
 * The height (m) of what stands before ridge `layer` there, `crest` high itself: a hill's spur, and the belt of trees at the nearer hills' foot.
 * Its crest is where a wood's light begins anew over the dark of the slope behind it (render/worldMaterials.ts).
 */
export function spurAt(seed: number, layer: number, distance: number, crest: number): number {
  const { beltM } = WOODED_HILLS.layers[layer]!;
  const belt = between(beltM, valueNoise1D(seed, SALT_BELT + layer, distance / 55));
  return Math.min(Math.max(grown(seed, layer, distance, 'spurs'), belt), WOODED_HILLS.spur * crest);
}
