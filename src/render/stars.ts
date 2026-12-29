/** `vec3 stars(vec3 dir)`: the stars in a direction (unit), for the sky (render/Sky.ts) and the still water under it (render/water/waterShading.ts). */
export const STARS_GLSL = /* glsl */ `
// The stars (#139): one at most in each cell of a lattice round the eye, few of them bright, a point
// about a pixel wide whatever the canvas, thinning out into the air over the horizon.
vec3 stars(vec3 dir) {
  vec3 p = dir * 90.0;
  vec3 wide = fwidth(p);
  vec3 cell = floor(p);
  // Most cells hold none, and nothing more is worked out for them.
  float held = fract(sin(dot(cell, vec3(73.16, 52.24, 9.15))) * 43758.55); // palette-guard: not a colour
  if (held < 0.72 || dir.y < 0.015) return vec3(0.0);
  vec3 h = vec3(fract(sin(vec2(dot(cell, vec3(12.99, 78.23, 37.72)), dot(cell, vec3(39.35, 11.14, 83.16)))) * 43758.55), held); // palette-guard: not a colour
  vec3 off = p - cell - 0.25 - 0.5 * h;
  // Measured across the line of sight, in pixels.
  float r = length(off - dir * dot(off, dir)) / max(length(wide), 1e-4);
  float bright = h.x * h.x * h.x * h.x * h.x * h.x;
  float size = 0.5 + 0.6 * bright;
  return mix(vec3(0.72, 0.84, 1.0), vec3(1.0, 0.9, 0.76), h.y) // palette-guard: not a colour
    * ((0.1 + 1.4 * bright) * (1.0 - smoothstep(0.35 * size, size, r)) * smoothstep(0.015, 0.16, dir.y));
}
`;
