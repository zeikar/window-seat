import { CHUNK_LENGTH, FAR_CHUNK_SPAN, LEAF_STANDS, RIDGE_LAYERS } from '../../config';

/*
 * The leaves of a season (#361): which a crown has, and how they are painted over the hour's greens. Woods turn by the stand, a patch
 * of some crowns, never tree by tree; and the same patch wherever one hill is drawn: by its cards (treeCards.ts), by the slope
 * between them and by a tunnel's hill (worldMaterials.ts, TREETOPS_GLSL), whose cards are told theirs on the CPU (seasonPlants.ts) by
 * the twin below. In summer none of it is asked: `uLeafTurn`'s share is 0 (seasonLook.ts).
 */

/** What becomes of a tree's leaves: 0 as the hour's greens have them, an evergreen's; 1 to 3 turned, by stand; 4 in blossom. By the order of the season's paints (palette.ts, SeasonColours.leaves). */
export type Leaf = 0 | 1 | 2 | 3 | 4;
export const BLOSSOM: Leaf = 4;
/** An instance has its leaf as this share of 1 over its outline's number (treeCards.ts, putCard). */
export const LEAF_SHARE = 1 / 8;

/** How long a far chunk's strip of a ridge is: the stands come round in it, so that they run on over its edge (m). */
const STRIP_M = CHUNK_LENGTH * FAR_CHUNK_SPAN;
const ALONG = Math.round(STRIP_M / LEAF_STANDS.alongM);
const TUFTS = Math.round(STRIP_M / LEAF_STANDS.blossomM[0]);
/** Past this (m out) is the farther of the two wooded ridges, with stands of its own. */
const FARTHER_M = (RIDGE_LAYERS[0]!.depth + RIDGE_LAYERS[1]!.depth) / 2;
const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

export const LEAF_GLSL = /* glsl */ `
uniform vec4 uLeafTurn[4];
uniform vec4 uLeafStands;

float leafHash(vec2 cell) {
  vec2 h = fract(cell * vec2(0.1031, 0.1037) + 0.071);
  h += dot(h, h.yx + 33.33);
  return fract((h.x + h.y) * h.y);
}

// Which leaves a stand has, by its own number (0 to 1) and the shares.
int leafOf(float own) {
  vec3 to = uLeafStands.xyz + vec3(0.0, uLeafStands.x, uLeafStands.x + uLeafStands.y);
  return own < to.x ? 1 : (own < to.y ? 2 : (own < to.z ? 3 : 0));
}

// The leaves of the crown at a place on a wooded hill: along its strip, up from the plain, and how far out it stands (m). leafStand() is the same.
int leafStand(vec3 at) {
  float round = 6.28319 * at.x / ${f(STRIP_M)};
  float hill = at.z > ${f(FARTHER_M)} ? 64.0 : 0.0;
  // In blossom, a crown or two together.
  vec2 tuft = at.xy * vec2(${f(TUFTS / STRIP_M)}, ${f(1 / LEAF_STANDS.blossomM[1])}) + vec2(0.3 * sin(37.0 * round), 0.0);
  tuft.x += 0.5 * mod(floor(tuft.y), 2.0);
  if (leafHash(vec2(mod(floor(tuft.x), ${f(TUFTS)}), floor(tuft.y) + hill + 31.0)) < uLeafStands.w) return 4;
  // A stand's edge wanders up and along.
  vec2 stand = at.xy * vec2(${f(ALONG / STRIP_M)}, ${f(1 / LEAF_STANDS.upM)}) + vec2(0.3 * sin(0.37 * at.y + 11.0 * round), 0.35 * sin(53.0 * round) + 0.2 * sin(23.0 * round));
  stand.x += 0.5 * mod(floor(stand.y), 2.0);
  return leafOf(leafHash(vec2(mod(floor(stand.x), ${f(ALONG)}), floor(stand.y) + hill + 7.0)));
}

// A green of the hour in those leaves' paint, in its light: as light against the other greens as it was, so a crown keeps its modelling,
// and the whole lighter or darker with the paint. A little of the green's own hue stays: the hour has chosen that for its shade and its sun.
vec3 leafTurned(vec3 green, int leaf) {
  if (leaf < 1) return green;
  const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722); // palette-guard: not a colour
  vec4 turn = uLeafTurn[leaf - 1];
  vec3 light = uSunColor + uAmbient;
  // Petals are pale by being thin: brighter in any light, and only half as much its colour, or a cherry would be brown in the evening sun.
  if (leaf == 4) light = mix(vec3(dot(light, LUMA)), light, 0.5); // palette-guard: not a colour
  vec3 paint = turn.rgb * light;
  paint *= (leaf == 4 ? ${f(LEAF_STANDS.petals)} : 1.0) * dot(green, LUMA) * sqrt(dot(turn.rgb, LUMA) * ${f(1 / LEAF_STANDS.level)}) / max(dot(paint, LUMA), 1e-4);
  return mix(green, paint, turn.w * ${f(LEAF_STANDS.takes)});
}
`;

const fract = (v: number): number => v - Math.floor(v);
const mod = (v: number, n: number): number => v - n * Math.floor(v / n);
function leafHash(x: number, y: number): number {
  const a = fract(x * 0.1031 + 0.071);
  const b = fract(y * 0.1037 + 0.071);
  const more = a * (b + 33.33) + b * (a + 33.33);
  return fract((a + b + 2 * more) * (b + more));
}

/** LEAF_GLSL's own, for a place along, up and out (m) and the shares of the three stands that turn and of the crowns in blossom (config.ts, SEASON_LEAVES). */
export function leafStand(along: number, up: number, out: number, [first, second, third, blossom]: readonly [number, number, number, number]): Leaf {
  const x = mod(along, STRIP_M);
  const round = (6.28319 * x) / STRIP_M;
  const hill = out > FARTHER_M ? 64 : 0;
  const tuftUp = Math.floor(up / LEAF_STANDS.blossomM[1]);
  const tuft = Math.floor((x * TUFTS) / STRIP_M + 0.3 * Math.sin(37 * round) + 0.5 * mod(tuftUp, 2));
  if (leafHash(mod(tuft, TUFTS), tuftUp + hill + 31) < blossom) return BLOSSOM;
  const row = Math.floor(up / LEAF_STANDS.upM + 0.35 * Math.sin(53 * round) + 0.2 * Math.sin(23 * round));
  const stand = Math.floor((x * ALONG) / STRIP_M + 0.3 * Math.sin(0.37 * up + 11 * round) + 0.5 * mod(row, 2));
  const own = leafHash(mod(stand, ALONG), row + hill + 7);
  return own < first ? 1 : own < first + second ? 2 : own < first + second + third ? 3 : 0;
}
