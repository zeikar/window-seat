import { CHUNK_LENGTH, FAR_CHUNK_SPAN, LEAF_STANDS, RIDGE_LAYERS } from '../../config';

/*
 * The leaves of a season (#361): which a crown has, and how they are painted over the hour's greens. Woods turn by the stand, a patch
 * of some crowns, never tree by tree; and the same patch wherever one hill is drawn: by its cards (treeCards.ts), by the slope
 * between them, in the paddies' water (water/landMirror.ts) and by a tunnel's hill (worldMaterials.ts, TREETOPS_GLSL), whose cards are told theirs on the CPU (seasonPlants.ts) by
 * the twin below. In summer none of it is asked: `uLeafTurn`'s share is 0 (seasonLook.ts).
 */

/** What becomes of a tree's leaves: 0 as the hour's greens have them; 1 to 3 turned, by stand; 4 in blossom; 5 an evergreen's among those that turn. By the order of the season's paints (palette.ts, SeasonColours.leaves). */
export type Leaf = 0 | 1 | 2 | 3 | 4 | 5;
export const BLOSSOM: Leaf = 4;
export const EVERGREEN: Leaf = 5;
/** An instance has its leaf as this share of 1 over its outline's number (treeCards.ts, putCard). */
export const LEAF_SHARE = 1 / 8;

/** How long a far chunk's strip of a ridge is: the stands come round in it, so that they run on over its edge (m). */
export const STRIP_M = CHUNK_LENGTH * FAR_CHUNK_SPAN;
const ALONG = Math.round(STRIP_M / LEAF_STANDS.alongM);
const TUFTS = Math.round(STRIP_M / LEAF_STANDS.blossomM[0]);
/** Past this (m out) is the farther of the two wooded ridges, with stands of its own. */
const FARTHER_M = (RIDGE_LAYERS[0]!.depth + RIDGE_LAYERS[1]!.depth) / 2;
const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

export const LEAF_GLSL = /* glsl */ `
uniform vec4 uLeafTurn[5];
uniform vec4 uLeafStands;

// In whole numbers, so that it is the same to the last bit on every GPU, and in the twin.
float leafHash(vec2 cell) {
  ivec2 c = ivec2(cell);
  uint h = uint(c.x) * 374761393u + uint(c.y) * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  return float((h ^ (h >> 16)) >> 8) / 16777216.0;
}

// Which leaves a stand has, by its own number (0 to 1) and the shares.
int leafOf(float own) {
  vec3 to = uLeafStands.xyz + vec3(0.0, uLeafStands.x, uLeafStands.x + uLeafStands.y);
  return own < to.x ? 1 : (own < to.y ? 2 : (own < to.z ? 3 : 5));
}

// The leaves of the crown at a place on a wooded hill: along its strip, up from the plain, and how far out it stands (m). leafStand() is the same.
int leafStand(vec3 at) {
  float round = 6.28319 * at.x / ${f(STRIP_M)};
  float hill = at.z > ${f(FARTHER_M)} ? 64.0 : 0.0;
  // In blossom, a crown or two together.
  vec2 tuft = at.xy * vec2(${f(TUFTS / STRIP_M)}, ${f(1 / LEAF_STANDS.blossomM[1])}) + vec2(0.3 * sin(37.0 * round) + 0.25 * sin(1.3 * at.y), 0.3 * sin(71.0 * round));
  tuft.x += 0.5 * mod(floor(tuft.y), 2.0);
  if (leafHash(vec2(mod(floor(tuft.x), ${f(TUFTS)}), floor(tuft.y) + hill + 31.0)) < uLeafStands.w) return 4;
  // A stand's edge wanders up and along, and goes in and out from one row of crowns to the next.
  vec2 stand = at.xy * vec2(${f(ALONG / STRIP_M)}, ${f(1 / LEAF_STANDS.upM)}) + vec2(0.3 * sin(0.37 * at.y + 11.0 * round) + 0.12 * sin(1.3 * at.y), 0.35 * sin(53.0 * round) + 0.2 * sin(23.0 * round));
  stand.x += 0.5 * mod(floor(stand.y), 2.0);
  return leafOf(leafHash(vec2(mod(floor(stand.x), ${f(ALONG)}), floor(stand.y) + hill + 7.0)));
}

// How far a wood's colour goes over to its ridge's blue (ridgeWood): under it a crown in blossom would be grey.
float hazedLeaf(vec3 color) {
  return uLeafStands.w > 0.0 ? 1.0 - 0.8 * smoothstep(0.02, 0.1, (min(color.r, color.b) - color.g) / max(color.r, 1e-4)) : 1.0;
}

// A green of the hour in those leaves' paint, in its light: as light against the other greens as it was, so a crown keeps its modelling,
// and the whole lighter or darker with the paint. A little of the green's own hue stays: the hour has chosen that for its shade and its sun.
vec3 leafTurned(vec3 green, int leaf) {
  if (leaf < 1) return green;
  const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722); // palette-guard: not a colour
  vec4 turn = uLeafTurn[leaf - 1];
  // Of the light's own colour it takes a part: under the moon's blue ochre would be green again, and in the evening sun a cherry brown.
  vec3 light = uSunColor + uAmbient;
  float level = dot(light, LUMA); // palette-guard: not a colour
  float own = dot(green, LUMA); // palette-guard: not a colour
  float tint = ${f(LEAF_STANDS.light)};
  if (leaf == 4) {
    // Petals are pale by being thin: brighter in any light, in their own shade far lighter than leaves are, and nearly white in the sun; rose out of it and in the rain.
    // In the dusk and by night they seem to have a light of their own, paler yet, and take the cool of the sky's in place of the last of the sun's, which would have them brown.
    float dim = 1.0 - smoothstep(0.15, 0.6, level);
    vec3 rose = mix(turn.rgb * turn.rgb, turn.rgb, 0.3 + 0.1 * dim); // palette-guard: not a colour
    vec3 pale = mix(turn.rgb, vec3(1.0), 0.3 * min(1.6 * level, 1.0) - 0.3 * max(uOvercast, dim)); // palette-guard: not a colour
    turn.rgb = mix(rose, pale, smoothstep(0.12, 0.7, own / max(level, 1e-4)));
    light = mix(light, uAmbient * level / max(dot(uAmbient, LUMA), 1e-4), dim); // palette-guard: not a colour
    tint *= 0.25;
    own = ${f(LEAF_STANDS.petals)} * (1.0 + ${f(LEAF_STANDS.aglow)} * dim * (1.0 + uOvercast)) * mix(own, sqrt(own * ${f(LEAF_STANDS.level)} * level), ${f(LEAF_STANDS.lifted)});
  }
  // Bare twigs are a haze with the light all through it: their shade is lifted so far towards their light as the paint's share is over 1.
  if (turn.w > 1.0) {
    own = mix(own, sqrt(own * level * 0.4), turn.w - 1.0); // palette-guard: not a colour
    // And they keep their grey: an evening's sun would have them brown, and the last of it in the dusk, where they are in the shade's blue.
    light = mix(uShadowTint * level / max(dot(uShadowTint, LUMA), 1e-4), light, min(2.2 * level, 0.45)); // palette-guard: not a colour
    tint = mix(1.0, 0.5 * tint, min(2.2 * level, 1.0)); // palette-guard: not a colour
  }
  vec3 paint = turn.rgb * mix(vec3(level), light, tint); // palette-guard: not a colour
  paint *= own * sqrt(dot(turn.rgb, LUMA) * ${f(1 / LEAF_STANDS.level)}) / max(dot(paint, LUMA), 1e-4);
  // Past white a screen would show white, and no pink.
  if (leaf == 4) paint *= min(0.97 / max(max(paint.r, paint.g), max(paint.b, 1e-4)), 1.0);
  return mix(green, paint, turn.w > 1.0 ? 1.0 : turn.w * (leaf == 4 ? 1.0 : ${f(LEAF_STANDS.takes)}));
}
`;

const mod = (v: number, n: number): number => v - n * Math.floor(v / n);
function leafHash(x: number, y: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 8) / 16777216;
}

/** LEAF_GLSL's own, for a place along, up and out (m) and the shares of the three stands that turn and of the crowns in blossom (config.ts, SEASON_LEAVES). */
export function leafStand(along: number, up: number, out: number, [first, second, third, blossom]: readonly [number, number, number, number]): Leaf {
  const x = mod(along, STRIP_M);
  const round = (6.28319 * x) / STRIP_M;
  const hill = out > FARTHER_M ? 64 : 0;
  const inOut = Math.sin(1.3 * up);
  const tuftUp = Math.floor(up / LEAF_STANDS.blossomM[1] + 0.3 * Math.sin(71 * round));
  const tuft = Math.floor((x * TUFTS) / STRIP_M + 0.3 * Math.sin(37 * round) + 0.25 * inOut + 0.5 * mod(tuftUp, 2));
  if (leafHash(mod(tuft, TUFTS), tuftUp + hill + 31) < blossom) return BLOSSOM;
  const row = Math.floor(up / LEAF_STANDS.upM + 0.35 * Math.sin(53 * round) + 0.2 * Math.sin(23 * round));
  const stand = Math.floor((x * ALONG) / STRIP_M + 0.3 * Math.sin(0.37 * up + 11 * round) + 0.12 * inOut + 0.5 * mod(row, 2));
  const own = leafHash(mod(stand, ALONG), row + hill + 7);
  return own < first ? 1 : own < first + second ? 2 : own < first + second + third ? 3 : EVERGREEN;
}
