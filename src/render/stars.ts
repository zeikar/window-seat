/**
 * `vec3 stars(vec3 dir)`: the stars in a direction (unit), for the sky (render/Sky.ts) and the still water under it (render/water/waterShading.ts),
 * and `vec3 milkyWay(vec3 dir)`, the sky's alone.
 */
export const STARS_GLSL = /* glsl */ `
// One cell's star of a lattice round the eye (p the direction in it, wide its step a pixel): x its brightness, y its hue, z how much of it this pixel holds.
// A point about a pixel wide whatever the canvas.
vec3 starIn(vec3 dir, vec3 p, float wide, float held, float night) {
  vec3 cell = floor(p);
  vec3 h = vec3(fract(sin(vec2(dot(cell, vec3(12.99, 78.23, 37.72)), dot(cell, vec3(39.35, 11.14, 83.16)))) * 43758.55), held); // palette-guard: not a colour
  vec3 off = p - cell - 0.25 - 0.5 * h;
  // Measured across the line of sight, in pixels.
  float r = length(off - dir * dot(off, dir)) / max(wide, 1e-4);
  float six = h.x * h.x * h.x * h.x * h.x * h.x;
  float bright = mix(six, six * six, night);
  float size = mix(0.5, 0.55, night) + mix(0.6, 0.75, night) * bright;
  return vec3(mix(0.1, 0.045 + 0.2 * h.x * h.x, night) + mix(1.4, 2.0, night) * bright, h.y, 1.0 - smoothstep(0.35 * size, size, r));
}
float starHeld(vec3 cell) { return fract(sin(dot(cell, vec3(73.16, 52.24, 9.15))) * 43758.55); } // palette-guard: not a colour
vec3 starHue(float y) { return mix(vec3(0.72, 0.84, 1.0), vec3(1.0, 0.9, 0.76), y); } // palette-guard: not a colour

// The stars (#139, #305): one at most in each cell, many of them faint and a few bright, here thick and
// there thin, and thinning out into the air over the horizon. The first of them, at dusk, are scattered evenly.
vec3 stars(vec3 dir) {
  vec3 p = dir * 90.0;
  float wide = length(fwidth(p));
  float held = starHeld(floor(p));
  // Most cells hold none, and nothing more is worked out for them.
  if (held < 0.6 || dir.y < 0.015) return vec3(0.0);
  float night = smoothstep(0.12, 0.6, uStars);
  float thick = 0.5 + 0.5 * sin(dot(dir, vec3(13.1, 21.7, 5.3)) + 2.0 * sin(dot(dir, vec3(-9.2, 16.4, 7.7)))); // palette-guard: not a colour
  if (held < mix(0.72, mix(0.86, 0.6, thick), night)) return vec3(0.0);
  vec3 s = starIn(dir, p, wide, held, night);
  return starHue(s.y) * (s.x * s.z * smoothstep(0.015, 0.16, dir.y));
}

float skyHash(vec2 p) { return fract(sin(dot(p, vec2(41.37, 289.13))) * 43758.55); } // palette-guard: not a colour
float skyNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f *= f * (3.0 - 2.0 * f);
  return mix(mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), f.x), mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), f.x), f.y);
}

// The Milky Way (#305): a faint band slanting through what the window shows of the sky, its edges and the dark rift
// along it torn, a dust of the faintest stars in it. Seen well away from the moon and lost in the air over the
// hills. All of it is soft but the dust, whose points are the stars' own, so nothing in it is finer than a pixel.
// Where the sky is drawn straight to the canvas (Low), it has neither its finer tears nor the dust.
vec3 milkyWay(vec3 dir) {
#ifndef OUTPUT_DITHER
  vec3 p = dir * 210.0;
  // Before any way out: a derivative is not defined after one.
  float wide = length(fwidth(p));
#endif
  float across = dot(dir, vec3(-0.4838, 0.8654, 0.1306)); // palette-guard: not a colour
  if (abs(across) > 0.13 || dir.y < 0.03) return vec3(0.0);
  float along = dot(dir, vec3(0.8737, 0.4862, 0.0152)); // palette-guard: not a colour
  float broad = skyNoise(vec2(along * 11.0, across * 17.0) + 3.7);
#ifdef OUTPUT_DITHER
  float fine = 0.5;
#else
  float fine = skyNoise(vec2(along * 31.0 - 40.0 * across, across * 58.0) + 11.3);
#endif
  float torn = 0.62 * broad + 0.38 * fine;
  float off = abs(across + 0.06 * (broad - 0.5)) * ${(1 / 0.1).toFixed(4)};
  float band = max(1.0 - off * off, 0.0);
  band *= band * smoothstep(0.25, 0.75, torn + 0.25 * band);
  float rift = 1.0 - smoothstep(0.0, 0.034, abs(across - 0.014 + 0.05 * (fine - 0.5)));
  band *= 1.0 - 0.4 * rift * smoothstep(0.3, 0.6, broad);
  band *= smoothstep(0.03, 0.2, dir.y) * smoothstep(0.98, 0.9, dot(dir, uSunDir));
  vec3 light = mix(vec3(0.05, 0.075, 0.15), vec3(0.24, 0.23, 0.3), band * torn) * band; // palette-guard: not a colour
#ifndef OUTPUT_DITHER
  float held = starHeld(floor(p));
  if (held > 1.0 - 0.5 * band) {
    vec3 s = starIn(dir, p, wide, held, 1.0);
    light += starHue(s.y) * (min(s.x, 0.35) * s.z);
  }
#endif
  return light;
}
`;
