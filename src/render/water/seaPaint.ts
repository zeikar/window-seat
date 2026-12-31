import { CAMERA_ACROSS_AISLE, SEA_GLITTER, SEA_STROKES } from '../../config';

// The sea's own hand (#301), over the water all waters share (waterShading.ts): its waves as strokes of a brush and the
// light on it as sparks, each a shape of its own with a clean edge, worked out from the place and the time with no texture.
//
// Both lie in rows along the line that keep their height on screen as a painter's do: broad close by, fine far off, and
// never under a few pixels up to the horizon. A row's lateral distance never changes, and a stroke lies at a place of the line, so they stay on the
// water as the train runs by. Where a screen has too few pixels for them they pale into their mean, and never crawl.
// Each comes, runs a little way in to the shore and goes, in its own time, another in its place.

// Five places: enough for a length or a share, not for one part in thousands. What comes round every wrapM is divided by it there (#334).
const f = (x: number): string => x.toFixed(5);
const { nearM, wrapM, layers, lifeS, light: strokeLight, dark: strokeDark } = SEA_STROKES;
const { aside, wide, denser, cell, near, lifeS: sparkS, level, shade, under } = SEA_GLITTER;

/**
 * Needs `cellHash` (relief.ts), `uSunFlat` and `uTime`; `uSeaAt` is the train's place along the line, within SEA_STROKES.wrapM. `p` is a place across from
 * the eye along the line and out from the line (m), `at` its row for one to a doubling (`seaRows`), and `px` how much of that a pixel is.
 * - `seaStrokes(p, at, px)`: the strokes over a place: how light (above 0) or dark (below) it is, −1…1;
 * - `seaGlitter(p, at, px, dir)`: the sparks there on the way to the light, seen along `dir`: 0–1, before the light's own strength; and how much of that way it is (0–1).
 */
export const SEA_PAINT_GLSL = /* glsl */ `
uniform float uSeaAt;
float seaRows(float out_) {
  return log2(1.0 + ${f(nearM)} / max(out_, 1.0));
}
// The cell of a row about a place: where in it that is (from its middle, along and across, in rows), and its number.
vec4 seaCell(vec2 p, float at, float perDoubling, float aspect) {
  float row = floor(at);
  // How far out the row's middle is, and how high it stands on screen there, in metres seen square.
  float out_ = ${f(nearM)} / (exp2((row + 0.5) / perDoubling) - 1.0);
  float high = 0.6931 / perDoubling * (1.0 + out_ * ${f(1 / nearM)}) * ${f(SEA_STROKES.eyeM)};
  float count = max(floor(${f(wrapM)} / (aspect * high) + 0.5), 1.0);
  // It is drawn at its row's own distance by half: lying flat it would slant off to the sides as the land does, and wholly upright it would stand like a sign.
  float x = uSeaAt - p.x * mix(1.0, (out_ + ${f(CAMERA_ACROSS_AISLE)}) / (p.y + ${f(CAMERA_ACROSS_AISLE)}), ${f(SEA_STROKES.upright)});
  float u = x * count / ${f(wrapM)} + 0.37 * row;
  float cell = floor(u);
  return vec4((u - cell - 0.5) * aspect, at - row - 0.5, mod(cell, count), row);
}
float seaStroke(vec2 p, float at, float px, float perDoubling, float aspect, float salt) {
  vec4 c = seaCell(p, at * perDoubling + salt, perDoubling, aspect);
  vec2 h = cellHash(c.zw + salt);
  float life = uTime * ${f(1 / lifeS)} * (0.7 + 0.6 * h.x) + 7.0 * h.y;
  vec2 g = cellHash(c.wz + 31.7 * floor(mod(life, 64.0)) + salt);
  life = fract(life);
  // A stroke: a long lens, bent a little, its ends drawn out thin; and in to the shore as it lives.
  float along = (c.x - (g.x - 0.5) * 0.3 * aspect) / (aspect * (0.16 + 0.2 * g.y));
  if (abs(along) >= 1.0) return 0.0;
  float across = c.y + 0.2 - 0.4 * life + (0.24 * h.x - 0.06) * (along * along - 0.5) + 0.05 * sin(4.0 * along + 9.0 * h.y) - (g.x - 0.5) * 0.24;
  float thick = (0.1 + 0.16 * h.y) * max(1.0 - along * along, 0.0);
  float soft = clamp(px * perDoubling, 0.02, 0.5);
  float body = (1.0 - smoothstep(thick - 0.5 * soft, thick + 0.5 * soft, abs(across))) * min(thick / soft * 2.0, 1.0);
  return (g.y > 0.45 ? 1.0 : -0.8) * body * smoothstep(0.0, 0.25, life) * (1.0 - smoothstep(0.65, 1.0, life));
}
float seaStrokes(vec2 p, float at, float px) {
  return ${layers.map(([perDoubling, aspect, share], i) => `${f(share)} * seaStroke(p, at, px, ${f(perDoubling)}, ${f(aspect)}, ${f(17.3 * i + 0.41 * i)})`).join('\n    + ')};
}
vec2 seaGlitter(vec2 p, float at, float px, vec2 dir) {
  // The painter's path: below the sun or the moon, brought in to where the window has it, on the side the light is on, though it be behind the train.
  vec2 to = vec2(clamp(uSunFlat.x / max(length(uSunFlat), 0.01), ${f(-Math.sin((aside * Math.PI) / 180))}, ${f(Math.sin((aside * Math.PI) / 180))}), 0.0);
  to.y = -sqrt(1.0 - to.x * to.x);
  float off = dir.x * to.y - dir.y * to.x;
  float close = clamp(at * ${f(1 / Math.log2(1 + nearM / 55))}, 0.0, 1.0);
  // Broader towards the eye, and ragged: each row as wide as its own.
  float path = off / mix(${f(wide[0])}, ${f(wide[1])}, close);
  path = exp(-path * path);
  if (path < 0.02) return vec2(0.0);
  float sum = 0.0;
  // Close by the broad ones give way to fine ones.
  float fine = smoothstep(${f(near.from)}, ${f(near.to)}, close);
  for (int i = 0; i < 3; i++) {
    float share = i == 0 ? 1.0 - 0.45 * fine : i == 1 ? 1.0 - fine : fine;
    if (share <= 0.0) continue;
    float per = i == 0 ? ${f(cell[0]!.rows)} : i == 1 ? ${f(cell[1]!.rows)} : ${f(near.rows)};
    float aspect = i < 2 ? ${f(cell[0]!.aspect)} : ${f(near.aspect)};
    vec4 c = seaCell(p, at * per + 5.3 * float(i), per, aspect);
    vec2 h = cellHash(c.zw + 91.0 + 13.0 * float(i));
    vec2 g = cellHash(c.wz + 57.0);
    float dense = share * path * mix(${f(denser[0])}, ${f(denser[1])}, close) * (0.55 + 0.9 * fract(g.x * 7.0 + 0.618 * c.w));
    // It comes and goes, each in its own time, and most of that time it is away.
    float t = 0.5 + 0.5 * sin(uTime * ${f((2 * Math.PI) / sparkS)} * (0.7 + 0.6 * h.x) + 6.2832 * h.y);
    float lit = smoothstep(1.0 - dense, 1.45 - dense, 0.55 * t + 0.45 * g.y);
    if (lit <= 0.0) continue;
    vec2 q = vec2(c.x - (h.y - 0.5) * 0.35 * aspect, c.y - (g.x - 0.5) * 0.4);
    // A dash bent this way or that, thicker to one side, its ends drawn out thin.
    float u = q.x / (aspect * (0.14 + 0.24 * h.x) * (0.6 + 0.4 * lit));
    float thick = (0.09 + 0.13 * g.y) * (i == 0 ? 1.0 - 0.4 * fine : 1.0) * max(1.0 - u * u, 0.0) * (1.0 + (h.y - 0.5) * u) * (0.5 + 0.5 * lit);
    float soft = clamp(px * per, 0.03, 0.6);
    sum += lit * step(abs(u), 1.0) * (1.0 - smoothstep(thick - 0.5 * soft, thick + 0.5 * soft, abs(q.y + (g.x - 0.5) * 0.34 * u + 0.05 * sin(3.0 * u + 6.0 * h.y)))) * min(2.0 * thick / soft, 1.0);
  }
  return vec2(sum, path);
}
`;

export const SEA_PAINT = { light: strokeLight, dark: strokeDark, level, shade, under } as const;
