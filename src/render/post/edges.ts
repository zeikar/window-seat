import { AddEquation, CustomBlending, OneFactor, OneMinusSrcAlphaFactor, SrcAlphaFactor, ZeroFactor, type PerspectiveCamera, type Vector3 } from 'three';
import {
  EDGE_CONCAVE,
  EDGE_CREASE_FROM_DEG,
  EDGE_CREASE_FULL_DEG,
  EDGE_FADE_FAR_M,
  EDGE_FADE_NEAR_M,
  EDGE_FOLIAGE,
  EDGE_JUMP_TAN,
  EDGE_LIGHT,
  EDGES_PARAM,
} from '../../config';

/*
 * The depth edges (#56): one-pixel ink lines on the silhouettes and creases of the world's drawn
 * shapes, found from the scene's depth. They are a variant of the final pass (USE_EDGES), not a
 * pass of their own: one draw call, one read of the image and one program fewer.
 *
 * What is inked is written by the surfaces themselves into the scene target's alpha, which
 * nothing else uses: a material with ink writes `1 - level × (1 + 1 / depth)`, all else the
 * usual 1. So the sky, clouds, ridges, ground, grass, water, wires and everything that keeps its
 * inverted hull can carry no line, and most of the screen costs no fetch beyond the image's own.
 * The mask is resolved over the MSAA samples, which the depth buffer is not: along a silhouette
 * it holds how much of the pixel the near surface covers, and that is what antialiases the lines
 * and keeps them still as the train moves.
 *
 * Everything works on inverse depth, which is linear over a flat face on screen whatever its
 * slant: a face seen edge-on is as straight as one seen from the front, so neither the far end
 * of a wall nor a roof at a low angle is mistaken for an edge.
 */

/** How a surface is drawn: solid shapes in silhouettes and creases, foliage in lighter silhouettes only. */
export type Ink = 'solid' | 'foliage';

/** What each writes into the mask, apart enough to tell in the half-float target. */
export const INK_LEVELS: Readonly<Record<Ink, number>> = { solid: 1, foliage: 1.2 };
/** How near its level a texel's mask must be to count as wholly inked, not a mix at an edge. */
const LEVEL_TOLERANCE = 0.03;

/** False when the URL turns the depth edges off (`?edges=0`, dev and e2e builds), else null. */
export function edgesParam(search: string): false | null {
  const value = new URLSearchParams(search).get(EDGES_PARAM);
  return value === '0' || value === 'off' || value === 'false' ? false : null;
}

/** Leaves the target's alpha as it is: the ink of what lies behind. */
const KEEP_INK = { blending: CustomBlending, blendEquation: AddEquation, blendSrc: SrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor } as const;
/** Three's normal blending for the window's glass, which covers the whole view, keeping the ink behind it. */
export const GLASS_BLENDING = { ...KEEP_INK, blendDst: OneMinusSrcAlphaFactor } as const;
/**
 * The reflection's in the glass, likewise: its colour, already times its opacity, is added, and its alpha is how
 * much of the glass's own tint it lays down with it (none, where the glass draws that itself).
 */
export const REFLECTION_BLENDING = { ...KEEP_INK, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor } as const;

/**
 * The lens of `camera` over an image `width` × `height` px, for `uInkLens`: its focal length and
 * the pixel its axis meets (off the middle, as the view is shifted).
 */
export function inkLens(camera: PerspectiveCamera, width: number, height: number): [number, number, number] {
  const e = camera.projectionMatrix.elements;
  return [0.5 * height * e[5]!, 0.5 * width * (1 - e[8]!), 0.5 * height * (1 - e[9]!)];
}

/**
 * Which way on the screen the light falls from, seen by `camera`, for `uInkSun`: along it and up it (each how far
 * an edge turned that way takes it, 0–1), a low sun's share of the sky's light on what looks up included.
 */
export function inkSun(camera: PerspectiveCamera, sun: Readonly<Vector3>, target: Vector3): Vector3 {
  const e = camera.matrixWorldInverse.elements;
  const x = e[0]! * sun.x + e[4]! * sun.y + e[8]! * sun.z;
  const y = e[1]! * sun.x + e[5]! * sun.y + e[9]! * sun.z;
  return target.set(Math.min(Math.max(x * EDGE_LIGHT.side, -1), 1), Math.min(Math.max(y * EDGE_LIGHT.top, -1), 1), target.z);
}

const glslFloat = (value: number): string => (Number.isInteger(value) ? value.toFixed(1) : String(value));
const glslCos = (deg: number): string => glslFloat(Math.cos((deg * Math.PI) / 180));

/**
 * `inkLine(coverage)`: how much ink (0–1) this pixel takes, given its mask (1 − the image's
 * alpha), and how much of it a low sun turns to light (Palette.edgeLight). Reads the image as `tDiffuse` and the scene's depth as `tDepth`, `cameraNear` and
 * `cameraFar`, the final pass's names.
 */
export const EDGES_GLSL = /* glsl */ `
#ifdef USE_EDGES
  uniform vec3 uInkShadowTint;
  // Focal length and principal point (px).
  uniform vec3 uInkLens;
  // Which way on the screen the light comes from, and how strongly it lights an edge: 0 for none.
  uniform vec3 uInkSun;

  float inkInverseDepth(const in ivec2 texel) {
    float d = texelFetch(tDepth, texel, 0).r;
    return (1.0 - d) / cameraNear + d / cameraFar;
  }

  bool inkIsSolid(const in float level) {
    return abs(level - ${glslFloat(INK_LEVELS.solid)}) < ${LEVEL_TOLERANCE};
  }

  bool inkIsFoliage(const in float level) {
    return abs(level - ${glslFloat(INK_LEVELS.foliage)}) < ${LEVEL_TOLERANCE};
  }

  // A silhouette along one axis, in one direction: this pixel is the third of five, and the line
  // lies on the near side of a drop in inverse depth (w0, w) beyond the face's own slope. The line's
  // strength is the step of the mask (t) from this pixel to the next, so over the edge's pixels
  // it adds up to one pixel however the edge falls between them.
  float inkSilhouette(const in float w0, const in vec4 w, const in vec4 t) {
    vec3 drop = w.xyz - w.yzw;
    float jump = max(drop.x, max(drop.y, drop.z));
    float next = max(w0 - w.x, max(min(drop.x, drop.y), min(max(drop.x, drop.y), drop.z)));
    float nearest = max(w.x, w.y);
    float edge = smoothstep(${glslFloat(EDGE_JUMP_TAN)}, ${glslFloat(EDGE_JUMP_TAN * 2)}, (jump - max(next, 0.0)) / nearest * uInkLens.x);
    if (edge <= 0.0) return 0.0;
    // The masks of the two sides, past the edge's mixed pixels.
    float near = drop.x >= jump || abs(drop.x) < 0.5 * jump ? t.x : t.y;
    float far = drop.z >= jump || abs(drop.z) < 0.5 * jump ? t.w : t.z;
    float level = near / (1.0 + nearest);
    bool foliage = inkIsFoliage(level);
    // Only a wholly inked near side takes a line: what shows between blades of grass does not.
    if (!(foliage || inkIsSolid(level)) || abs(near - far) < 0.5 * jump || drop.y < -0.5 * jump) return 0.0;
    return edge * clamp((t.y - t.z) / (near - far), 0.0, 1.0) * (foliage ? ${glslFloat(EDGE_FOLIAGE)} : 1.0);
  }

  // Where along one axis two faces meet. The pixels on either side (p - 2, p - 1 | p + 1, p + 2)
  // give each face's line; own is the slope of the face this pixel is on, other the one beyond.
  // Returns the line's share of this pixel by the distance to the crossing (px), negative for an
  // inner corner; 0 where the two do not meet here, as at a silhouette.
  float inkCrossing(const in vec4 w, const in float w0, const in vec4 t, out float own, out float other) {
    float before = w.y - w.x;
    float after = w.w - w.z;
    own = other = 0.5 * (w.z - w.y);
    vec4 level = t / (1.0 + w);
    if (!(inkIsSolid(level.x) && inkIsSolid(level.y) && inkIsSolid(level.z) && inkIsSolid(level.w))) return 0.0;
    float bend = before - after;
    if (abs(bend) < 1e-7) return 0.0;
    float at = (w.z - after - w.y - before) / bend;
    if (abs(at) >= 2.0) return 0.0;
    float expected = at > 0.0 ? w.y + before : w.z - after;
    if (abs(w0 - expected) > 0.25 * abs(bend)) return 0.0;
    own = at > 0.0 ? before : after;
    other = at > 0.0 ? after : before;
    return max(1.0 - abs(at), 0.0) * sign(bend);
  }

  // How open the space is past a silhouette: only far beyond it is the light's way to the edge free.
  float inkOpen(const in float beyond, const in float near) {
    return 1.0 - smoothstep(${glslFloat(EDGE_LIGHT.open[0])}, ${glslFloat(EDGE_LIGHT.open[1])}, beyond / near);
  }

  // The ink's share of this pixel, and how much of that is no ink but the light of a low sun, on the
  // side of a thing turned to it.
  vec2 inkLine(const in float coverage) {
    ivec2 last = textureSize(tDepth, 0) - 1;
    ivec2 p = ivec2(gl_FragCoord.xy);
    float w0 = inkInverseDepth(p);
    float nearest = w0;
    vec2 silhouette, crossing, own, other;
    float lit = 0.0;
    for (int axis = 0; axis < 2; axis++) {
      ivec2 s = axis == 0 ? ivec2(1, 0) : ivec2(0, 1);
      ivec2 a = max(p - 2 * s, ivec2(0)), b = max(p - s, ivec2(0)), c = min(p + s, last), d = min(p + 2 * s, last);
      vec4 w = vec4(inkInverseDepth(a), inkInverseDepth(b), inkInverseDepth(c), inkInverseDepth(d));
      vec4 t = 1.0 - vec4(texelFetch(tDiffuse, a, 0).a, texelFetch(tDiffuse, b, 0).a, texelFetch(tDiffuse, c, 0).a, texelFetch(tDiffuse, d, 0).a);
      nearest = max(nearest, max(w.y, w.z));
      float ahead = inkSilhouette(w.x, vec4(w.y, w0, w.z, w.w), vec4(t.y, coverage, t.z, t.w));
      float back = inkSilhouette(w.w, vec4(w.z, w0, w.y, w.x), vec4(t.z, coverage, t.y, t.x));
      silhouette[axis] = max(ahead, back);
      vec2 turned = max(vec2(uInkSun[axis], -uInkSun[axis]), 0.0) * uInkSun.z;
      lit = max(lit, max(turned.x * ahead * inkOpen(w.w, w0), turned.y * back * inkOpen(w.x, w0)));
      float ownSlope, otherSlope;
      crossing[axis] = inkCrossing(w, w0, t, ownSlope, otherSlope);
      own[axis] = ownSlope;
      other[axis] = otherSlope;
    }
    float line = min(length(silhouette), 1.0);
    lit = min(lit, line);

    float crease = abs(crossing.x) > abs(crossing.y) ? crossing.x : crossing.y;
    if (crease != 0.0) {
      // The faces' normals, from their inverse depth's slopes over the image.
      vec2 ray = gl_FragCoord.xy - uInkLens.yz;
      vec3 here = normalize(vec3(own * uInkLens.x, w0 - dot(own, ray)));
      vec3 beyond = normalize(vec3(other * uInkLens.x, w0 - dot(other, ray)));
      float fold = 1.0 - smoothstep(${glslCos(EDGE_CREASE_FULL_DEG)}, ${glslCos(EDGE_CREASE_FROM_DEG)}, dot(here, beyond));
      line = max(line, fold * (crease > 0.0 ? crease : -crease * ${glslFloat(EDGE_CONCAVE)}));
    }
    return vec2(line, lit) * (1.0 - smoothstep(${glslFloat(EDGE_FADE_NEAR_M)}, ${glslFloat(EDGE_FADE_FAR_M)}, 1.0 / nearest));
  }
#endif
`;
