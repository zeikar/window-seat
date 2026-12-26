import { CLOUD_SHADOW } from '../../config';

// The clouds' shadows on the land (#250): soft-edged patches some hundred metres long that go by with the land and,
// a little faster, with the wind. They are a pattern of their own, not the shapes in the sky: those are painted
// round the horizon, at no distance. A few slow waves over the place, bent by each other, so that no
// texture is read for it; none falls on the train or the ground beside it, as the sun lies in the carriage; along the line they come round every CLOUD_SHADOW.wrapM, which keeps the numbers small.

const glsl = (x: number): string => x.toFixed(5);
/** Whole waves in the wrap along the line, so that it closes. */
const wave = (waves: number): string => glsl((2 * Math.PI * waves) / CLOUD_SHADOW.wrapM);

/**
 * `cloudLight(world)`: how much of the sun the clouds leave at a point of the world, 1 for all of it. `uCloudAt` is the
 * land's place along the line at the eye, blown on by the wind, and how deep the shadows are (0 for none).
 */
export const CLOUD_SHADOW_GLSL = /* glsl */ `
uniform vec2 uCloudAt;
float cloudLight(vec2 world) {
  float z = -world.y;
  float deep = uCloudAt.y * smoothstep(${CLOUD_SHADOW.outFromM.map(glsl).join(', ')}, z);
  if (deep <= 0.0) return 1.0;
  float x = uCloudAt.x - world.x;
  float bent = sin(${wave(5)} * x + ${glsl(1 / 70)} * z);
  float field = sin(${wave(7)} * x + ${glsl(1 / 90)} * z + bent)
    + sin(${wave(4)} * x - ${glsl(1 / 52)} * z + 1.2 * sin(${wave(9)} * x - ${glsl(1 / 80)} * z))
    + 0.2 * sin(${wave(31)} * x + 2.0 * bent - ${glsl(1 / 14)} * z);
  return 1.0 - deep * smoothstep(${glsl(CLOUD_SHADOW.from - CLOUD_SHADOW.soft)}, ${glsl(CLOUD_SHADOW.from + CLOUD_SHADOW.soft)}, field);
}
`;
