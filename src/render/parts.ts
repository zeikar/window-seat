import { BoxGeometry, BufferAttribute, BufferGeometry, Color } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/*
 * Small parts for the near band's furniture (poles, fittings, fence, crossings), which passes by
 * the hundred: solids with only the faces the window can show, merged into one geometry a kind.
 */

/** One vertex of a turned part's profile: radius and height (m). */
export type ProfilePoint = readonly [radius: number, height: number];

/**
 * A solid turned about the y axis: a profile from its foot up, round `sides` sides, each band
 * between two profile points with its own normals (so a bevel stays crisp). Its top is closed
 * with `cap`; its foot is always open. UVs: once round, and once up the profile.
 *
 * With an `arc` (degrees), only that much of the turn, centred on +z: what a part that shows no
 * outline and casts no shadow needs, as the train only ever sees the near band from +z.
 */
export function turned(profile: readonly ProfilePoint[], sides: number, cap = false, arc = 360): BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const foot = profile[0]![1];
  const top = profile[profile.length - 1]!;
  const height = top[1] - foot || 1;
  for (let b = 0; b + 1 < profile.length; b++) {
    const [r0, y0] = profile[b]!;
    const [r1, y1] = profile[b + 1]!;
    const len = Math.hypot(r0 - r1, y1 - y0) || 1;
    const v = position.length / 3;
    for (let s = 0; s <= sides; s++) {
      const a = ((s / sides - 0.5) * arc * Math.PI) / 180;
      const [sin, cos] = [Math.sin(a), Math.cos(a)];
      for (const [r, y] of [[r0, y0], [r1, y1]] as const) {
        position.push(r * sin, y, r * cos);
        normal.push((sin * (y1 - y0)) / len, (r0 - r1) / len, (cos * (y1 - y0)) / len);
        uv.push(s / sides, (y - foot) / height);
      }
      if (s < sides) index.push(v + s * 2, v + s * 2 + 2, v + s * 2 + 3, v + s * 2, v + s * 2 + 3, v + s * 2 + 1);
    }
  }
  if (cap) {
    const v = position.length / 3;
    for (let s = 0; s < sides; s++) {
      const a = ((s / sides - 0.5) * arc * Math.PI) / 180;
      position.push(top[0] * Math.sin(a), top[1], top[0] * Math.cos(a));
      normal.push(0, 1, 0);
      uv.push(0.5 + 0.5 * Math.sin(a), 0.5 + 0.5 * Math.cos(a));
      if (s >= 2) index.push(v, v + s - 1, v + s);
    }
  }
  return solid(position, normal, uv, index);
}

/** An indexed geometry from plain arrays. */
export function solid(position: number[], normal: number[], uv: number[], index: number[]): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(index);
  return g;
}

/** A box's faces, in BoxGeometry's order. */
const BOX_FACES = ['+x', '-x', '+y', '-y', '+z', '-z'] as const;
export type BoxFace = (typeof BOX_FACES)[number];

/** A box centred at (x, y, z), without the faces named in `hidden` (those against another part). */
export function box(size: readonly [number, number, number], at: readonly [number, number, number], hidden: readonly BoxFace[] = []): BufferGeometry {
  const g = new BoxGeometry(...size);
  g.translate(...at);
  if (hidden.length > 0) {
    const index = Array.from(g.index!.array);
    g.setIndex(BOX_FACES.flatMap((face, i) => (hidden.includes(face) ? [] : index.slice(i * 6, i * 6 + 6))));
  }
  g.clearGroups();
  return g;
}

/** Fill a geometry's `color` attribute with one palette colour (linear), for a vertex-coloured merge. */
export function paint(g: BufferGeometry, hex: number): BufferGeometry {
  const c = new Color(hex);
  const n = g.getAttribute('position').count;
  const data = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) data.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new BufferAttribute(data, 3));
  return g;
}

/** Merge parts into one geometry, and free them. */
export function merge(parts: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}
