import { Color, Vector3, type IUniform } from 'three';
import { CAMERA_HEIGHT } from '../../config';
import { hifiParam } from './flag';
import { ACTIVE_PALETTE } from '../../palette';

// SPIKE: shared uniforms and GLSL of the hifi look: a physically based sky (Preetham single
// scattering, adapted from three/examples Sky), a 2.5D cumulus layer lit by the sun with
// self-shadowing, and height-fog aerial perspective whose in-scatter is the sky itself, so far
// land dissolves into exactly the sky behind it.

export interface HifiUniforms {
  [name: string]: IUniform;
  uHSunDir: IUniform<Vector3>;
  uHSunColor: IUniform<Color>;
  uHSkyGain: IUniform<number>;
  uHTurbidity: IUniform<number>;
  uHRayleigh: IUniform<number>;
  uHMie: IUniform<number>;
  uHMieG: IUniform<number>;
  uHFogDensity: IUniform<number>;
  uHFogFalloff: IUniform<number>;
  uHFogBase: IUniform<number>;
  uHCloudCover: IUniform<number>;
  uHTime: IUniform<number>;
  uHGround: IUniform<Color>;
  uHSkyTint: IUniform<Color>;
  uHPaint: IUniform<number>;
  uHPHorizon: IUniform<Color>;
  uHPHorizonAway: IUniform<Color>;
  uHPSkyLow: IUniform<Color>;
  uHPSkyUpper: IUniform<Color>;
  uHPSkyTop: IUniform<Color>;
}

export const HIFI_UNIFORMS: HifiUniforms = {
  uHSunDir: { value: new Vector3(0, 0.2, -1).normalize() },
  uHSunColor: { value: new Color(1, 0.8, 0.6) },
  uHSkyGain: { value: hifiParam('hifiSkyGain', 1.0) },
  uHTurbidity: { value: hifiParam('hifiTurbidity', 3.2) },
  uHRayleigh: { value: hifiParam('hifiRayleigh', 1.6) },
  uHMie: { value: hifiParam('hifiMie', 0.006) },
  uHMieG: { value: 0.8 },
  uHFogDensity: { value: hifiParam('hifiFog', 0.0004) },
  uHFogFalloff: { value: hifiParam('hifiFogFalloff', 0.012) },
  uHFogBase: { value: -CAMERA_HEIGHT },
  uHCloudCover: { value: hifiParam('hifiClouds', 0.36) },
  uHTime: { value: 0 },
  uHGround: { value: new Color(0x5f6b4a) },
  uHSkyTint: { value: new Color(1, 1, 1) },
  // How far the physical sky's hue is pulled to the art-directed palette (luminance stays physical).
  uHPaint: { value: hifiParam('hifiPaint', 0.65) },
  uHPHorizon: { value: new Color(ACTIVE_PALETTE.horizon) },
  uHPHorizonAway: { value: new Color(ACTIVE_PALETTE.horizonAway) },
  uHPSkyLow: { value: new Color(ACTIVE_PALETTE.skyLow) },
  uHPSkyUpper: { value: new Color(ACTIVE_PALETTE.skyUpper) },
  uHPSkyTop: { value: new Color(ACTIVE_PALETTE.skyTop) },
};

export const HIFI_UNIFORMS_GLSL = /* glsl */ `
uniform vec3 uHSunDir;
uniform vec3 uHSunColor;
uniform float uHSkyGain;
uniform float uHTurbidity;
uniform float uHRayleigh;
uniform float uHMie;
uniform float uHMieG;
uniform float uHFogDensity;
uniform float uHFogFalloff;
uniform float uHFogBase;
uniform float uHCloudCover;
uniform float uHTime;
uniform vec3 uHGround;
uniform vec3 uHSkyTint;
uniform float uHPaint;
uniform vec3 uHPHorizon;
uniform vec3 uHPHorizonAway;
uniform vec3 uHPSkyLow;
uniform vec3 uHPSkyUpper;
uniform vec3 uHPSkyTop;
`;

/** Preetham sky radiance (HDR, linear) in a direction, without the sun disc or clouds. */
export const HIFI_SKY_GLSL = /* glsl */ `
#ifndef HIFI_PI
#define HIFI_PI 3.141592653589793
#endif
const vec3 hTotalRayleigh = vec3(5.804542996261093E-6, 1.3562911419845635E-5, 3.0265902468824876E-5);
const vec3 hMieConst = vec3(1.8399918514433978E14, 2.7798023919660528E14, 4.0790479543861094E14);

float hSunIntensity(float zenithAngleCos) {
  zenithAngleCos = clamp(zenithAngleCos, -1.0, 1.0);
  return 1000.0 * max(0.0, 1.0 - exp(-((1.6110731556870734 - acos(zenithAngleCos)) / 1.5)));
}

float hHgPhase(float cosTheta, float g) {
  float g2 = g * g;
  return 0.07957747154594767 * ((1.0 - g2) / pow(1.0 - 2.0 * g * cosTheta + g2, 1.5));
}

// The sky's extinction along a view direction (for the sun disc and the clouds' sunlight).
vec3 hifiSkyFex(vec3 d) {
  float sunfade = 1.0 - clamp(1.0 - exp(uHSunDir.y * 0.0), 0.0, 1.0);
  vec3 betaR = hTotalRayleigh * (uHRayleigh - (1.0 - sunfade));
  vec3 betaM = 0.434 * (0.2 * uHTurbidity * 10E-18) * hMieConst * uHMie;
  float zenithAngle = acos(max(0.0, d.y));
  float inv = 1.0 / (cos(zenithAngle) + 0.15 * pow(93.885 - ((zenithAngle * 180.0) / HIFI_PI), -1.253));
  return exp(-(betaR * 8.4E3 * inv + betaM * 1.25E3 * inv));
}

vec3 hifiSkyBase(vec3 d) {
  vec3 dir = d;
  dir.y = max(dir.y, 0.0);
  dir = normalize(dir + vec3(0.0, 0.0001, 0.0));
  float sunE = hSunIntensity(uHSunDir.y);
  vec3 betaR = hTotalRayleigh * (uHRayleigh - 0.0);
  vec3 betaM = 0.434 * (0.2 * uHTurbidity * 10E-18) * hMieConst * uHMie;
  float zenithAngle = acos(max(0.0, dir.y));
  float inv = 1.0 / (cos(zenithAngle) + 0.15 * pow(93.885 - ((zenithAngle * 180.0) / HIFI_PI), -1.253));
  vec3 Fex = exp(-(betaR * 8.4E3 * inv + betaM * 1.25E3 * inv));
  float cosTheta = dot(dir, uHSunDir);
  float rPhase = 0.05968310365946075 * (1.0 + pow(cosTheta * 0.5 + 0.5, 2.0));
  vec3 betaRTheta = betaR * rPhase;
  vec3 betaMTheta = betaM * hHgPhase(cosTheta, uHMieG);
  vec3 scatter = sunE * ((betaRTheta + betaMTheta) / (betaR + betaM));
  vec3 Lin = pow(scatter * (1.0 - Fex), vec3(1.5));
  Lin *= mix(vec3(1.0), pow(scatter * Fex, vec3(0.5)), clamp(pow(1.0 - uHSunDir.y, 5.0), 0.0, 1.0));
  vec3 L0 = vec3(0.1) * Fex;
  vec3 sky = ((Lin + L0) * 0.04 + vec3(0.0, 0.0003, 0.00075)) * uHSkyGain * uHSkyTint;
  // Art direction: the palette's painted gradient sets the hue, the physical model the light.
  {
    vec2 flatDir = dir.xz / max(length(dir.xz), 1e-4);
    vec2 flatSun = uHSunDir.xz / max(length(uHSunDir.xz), 1e-4);
    float sunward = dot(flatDir, flatSun) * 0.5 + 0.5;
    sunward *= sunward;
    vec3 horizon = sqrt(mix(uHPHorizonAway, uHPHorizon, sunward));
    float e = dir.y;
    float low = mix(0.07, 0.12, sunward);
    vec3 c = mix(horizon, sqrt(uHPSkyLow), smoothstep(0.0, low, e));
    c = mix(c, sqrt(uHPSkyUpper), smoothstep(low * 0.8, 0.26, e));
    c = mix(c, sqrt(uHPSkyTop), smoothstep(0.18, 0.6, e));
    c *= c;
    float lp = dot(sky, vec3(0.2126, 0.7152, 0.0722));
    // Flatten the physical range a little: the away-from-sun sky stays luminous, as painted.
    float lpf = pow(lp, 0.72) * 0.62;
    sky *= lpf / max(lp, 1e-5);
    lp = lpf;
    float lc = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
    sky = mix(sky, c * (lp / lc), uHPaint);
  }
  // Below the horizon (seen only in reflections and the env map): hazy ground.
  float below = clamp(-d.y * 6.0, 0.0, 1.0);
  vec3 ground = uHGround * (0.35 + 0.65 * max(uHSunDir.y, 0.0)) * 0.6;
  return mix(sky, mix(sky, ground, 0.85), below);
}
`;

/** A 2.5D cumulus layer over the sky colour: returns rgb = radiance, a = coverage. */
export const HIFI_CLOUDS_GLSL = /* glsl */ `
float hHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float hNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hHash(i), hHash(i + vec2(1.0, 0.0)), u.x), mix(hHash(i + vec2(0.0, 1.0)), hHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float hFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  mat2 r = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) {
    s += a * hNoise(p);
    p = r * p;
    a *= 0.5;
  }
  return s;
}
// Cloud density at a point of the layer (km units).
float hCloudDensity(vec2 p) {
  vec2 q = p * 0.55 + vec2(uHTime * 0.002, 0.0);
  // Large shapes, warped, then billows.
  vec2 warp = vec2(hFbm(q * 0.6 + 3.1), hFbm(q * 0.6 + 7.7)) - 0.5;
  float base = hFbm(q + warp * 1.2);
  float billow = hFbm(q * 3.1 + warp * 2.0);
  float d = base * 0.75 + billow * 0.35;
  return d - (1.0 - uHCloudCover) * 0.95;
}

vec4 hifiClouds(vec3 d, vec3 skyColor) {
  if (d.y < 0.01) return vec4(0.0);
  // The layer's base at 1.6 km, seen from the ground.
  float t = 1.6 / d.y;
  vec2 p = d.xz * t;
  float dist = t;
  float dens = hCloudDensity(p);
  if (dens <= 0.0) return vec4(0.0);
  // Self-shadowing: optical depth towards the sun through the layer.
  vec2 toSun = normalize(uHSunDir.xz + 1e-4) * 0.09;
  float od = 0.0;
  for (int i = 1; i <= 4; i++) od += max(hCloudDensity(p + toSun * float(i)), 0.0);
  float sunVis = exp(-od * 3.2);
  float powder = 1.0 - exp(-dens * 6.0);
  float cosT = dot(d, uHSunDir);
  float phase = mix(hHgPhase(cosT, 0.6), hHgPhase(cosT, -0.25), 0.4) * 4.0 * HIFI_PI;
  vec3 sunLight = uHSunColor * hifiSkyFex(uHSunDir);
  vec3 ambient = mix(hifiSkyBase(vec3(0.0, 1.0, 0.0)), skyColor, 0.5) * 0.9;
  vec3 col = ambient * mix(0.55, 1.0, clamp(dens * 2.0, 0.0, 1.0)) + sunLight * sunVis * powder * phase * 0.9;
  // Silver lining where thin cloud is backlit near the sun.
  float edge = 1.0 - smoothstep(0.0, 0.18, dens);
  col += sunLight * edge * pow(max(cosT, 0.0), 12.0) * 2.5;
  float alpha = smoothstep(0.0, 0.16, dens);
  // Far clouds dissolve into the horizon haze.
  float haze = 1.0 - exp(-dist * 0.035);
  col = mix(col, skyColor, haze * 0.85);
  alpha *= 1.0 - smoothstep(0.02, 0.0, d.y - 0.01) ;
  alpha *= mix(1.0, 0.4, haze);
  return vec4(col, alpha);
}
`;

/**
 * Height-fog aerial perspective: extinction integrated along the view ray through fog whose
 * density falls off exponentially with height; the in-scatter is the sky at the horizon in
 * that direction plus forward Mie glow towards the sun.
 */
export const HIFI_AERIAL_GLSL = /* glsl */ `
vec3 hifiAerial(vec3 color, vec3 worldPos) {
  vec3 ray = worldPos - cameraPosition;
  float dist = length(ray);
  vec3 dir = ray / max(dist, 1e-4);
  float b = uHFogFalloff;
  float h0 = cameraPosition.y - uHFogBase;
  float k = b * dir.y * dist;
  float shape = abs(k) > 1e-4 ? (1.0 - exp(-k)) / k : 1.0;
  float od = uHFogDensity * exp(-b * h0) * dist * shape;
  float ext = exp(-od);
  vec3 hd = normalize(vec3(dir.x, max(dir.y, 0.0) * 0.3 + 0.02, dir.z));
  vec3 inscatter = hifiSkyBase(hd);
  // Away from the sun, distant land turns blue-violet (Rayleigh from the sky above).
  float away = 1.0 - smoothstep(-0.2, 0.8, dot(normalize(dir.xz + 1e-5), normalize(uHSunDir.xz + 1e-5)));
  vec3 upper = hifiSkyBase(normalize(vec3(dir.x, 0.35, dir.z)));
  inscatter = mix(inscatter, upper, 0.25 + 0.35 * away);
  float s = max(dot(dir, uHSunDir), 0.0);
  inscatter += uHSunColor * hifiSkyFex(uHSunDir) * (0.25 * pow(s, 6.0) + 0.5 * pow(s, 40.0));
  return color * ext + inscatter * (1.0 - ext);
}
`;
