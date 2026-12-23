// SPIKE (anime look): the painted panorama, over the dome and mirrored in the water.
import { DataTexture, type IUniform, LinearFilter } from 'three';
import { ANIME, glsl } from './look';
import { paintSky, SKY_SPAN } from './skyPaint';

let uniforms: Record<string, IUniform> | null = null;
export function panoramaUniforms(): Record<string, IUniform> {
  if (!ANIME) return {};
  if (!uniforms) {
    const { width, height, data } = paintSky(ANIME.scene, 4096, 1024);
    const t = new DataTexture(data, width, height);
    t.magFilter = LinearFilter;
    t.minFilter = LinearFilter;
    t.needsUpdate = true;
    uniforms = { uPanorama: { value: t }, uPanoramaTurn: { value: 0 } };
  }
  return uniforms;
}

export const paintedCloudsGlsl = (): string => (ANIME ? `
uniform sampler2D uPanorama;
uniform float uPanoramaTurn;
vec3 paintedClouds(vec3 sky, vec3 d) {
  vec2 at = vec2(degrees(atan(d.x, -d.z)) + uPanoramaTurn, degrees(atan(d.y, length(d.xz))));
  vec2 uv = vec2(at.x / ${(2 * SKY_SPAN.azimuth).toFixed(1)} + 0.5, (at.y - ${SKY_SPAN.bottom.toFixed(1)}) / ${(SKY_SPAN.top - SKY_SPAN.bottom).toFixed(1)});
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return sky;
  vec4 t = textureLod(uPanorama, uv, 0.0);
  float sunward = max(dot(normalize(d.xz), uSunFlat), 0.0);
  vec3 shade = mix(${glsl(ANIME.cloud.shadeHigh)}, ${glsl(ANIME.cloud.shadeLow)}, smoothstep(0.15, 0.95, t.g));
  // Towards the sun its light soaks further in and its edges burn.
  vec3 edge = ${glsl(ANIME.cloud.edge)};
  vec3 lit = mix(${glsl(ANIME.cloud.lit)}, ${glsl(ANIME.cloud.top)}, smoothstep(0.66, 1.0, t.r) * smoothstep(0.2, 0.7, t.g));
  vec3 light = mix(edge, lit, smoothstep(0.3, 0.72, t.r));
  vec3 c = mix(shade, light, smoothstep(0.05, 0.42, t.r));
  c += uSunGlow * ${ANIME.glow[1].toFixed(3)} * 0.5 * sunward * sunward * sunward * sunward * t.b;
  float haze = 0.75 * (1.0 - smoothstep(1.0, 8.5, at.y));
  c = mix(c, mix(sky, ${glsl(ANIME.cloud.haze)}, 0.4), haze);
  // Blended as paint is, and what is thin takes the sky's own hue, never a violet.
  c = mix(c, c * mix(vec3(1.0), sqrt(sky / max(max(sky.r, sky.g), sky.b)), 0.8), (1.0 - t.a) * smoothstep(4.0, 9.0, at.y));
  vec3 p = mix(sqrt(sky), sqrt(c), t.a);
  return p * p;
}` : '');
