// SPIKE (anime look): the painted cloud panorama. Pure arithmetic, no Three.js, so it can be
// drawn to a PNG by a script as well as baked at startup.
//
// Clouds are heaps of billows (spheres on spheres on spheres) in a wide azimuth × elevation
// picture. From their front surface come a light mass and a shade mass, painted, not lit:
// R: how much sun a point takes (0 shade … 1 light), edges already drawn crisp;
// G: tone inside each mass (a billow's own turn, the sky's light from above);
// B: how thin it is there (glow and lost edges near the sun);
// A: coverage.

export interface SkyPicture {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** The azimuths (deg, from the view's middle) and elevations (deg) the picture spans. */
export const SKY_SPAN = { azimuth: 55, bottom: -1, top: 26.5 } as const;

type Rng = () => number;
function mulberry(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Tileable-enough value noise with a hashed lattice. */
export function noiseField(w: number, h: number, cell: number, octaves: number, seed: number, stretch = 1): Float32Array {
  const out = new Float32Array(w * h);
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const c = cell / 2 ** o;
    const cx = c * stretch;
    const gw = Math.ceil(w / cx) + 3;
    const gh = Math.ceil(h / c) + 3;
    const rng = mulberry(seed + o * 101);
    const g = new Float32Array(gw * gh);
    for (let i = 0; i < g.length; i++) g[i] = rng();
    for (let y = 0; y < h; y++) {
      const v = y / c;
      const j = v | 0;
      const fy = v - j;
      const sy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < w; x++) {
        const u = x / cx;
        const i = u | 0;
        const fx = u - i;
        const sx = fx * fx * (3 - 2 * fx);
        const k = j * gw + i;
        const a = g[k]! + (g[k + 1]! - g[k]!) * sx;
        const b = g[k + gw]! + (g[k + gw + 1]! - g[k + gw]!) * sx;
        out[y * w + x]! += amp * (a + (b - a) * sy);
      }
    }
    total += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i]! /= total;
  return out;
}

/** Box blur, `passes` times, of radius r. */
export function blur(src: Float32Array, w: number, h: number, r: number, passes = 2): Float32Array {
  let a = src.slice();
  let b = new Float32Array(src.length);
  const R = Math.max(1, Math.round(r));
  const k = 1 / (2 * R + 1);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const o = y * w;
      let s = 0;
      for (let x = -R; x <= R; x++) s += a[o + Math.min(Math.max(x, 0), w - 1)]!;
      for (let x = 0; x < w; x++) {
        b[o + x] = s * k;
        s += a[o + Math.min(x + R + 1, w - 1)]! - a[o + Math.max(x - R, 0)]!;
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -R; y <= R; y++) s += b[Math.min(Math.max(y, 0), h - 1) * w + x]!;
      for (let y = 0; y < h; y++) {
        a[y * w + x] = s * k;
        s += b[Math.min(y + R + 1, h - 1) * w + x]! - b[Math.max(y - R, 0) * w + x]!;
      }
    }
  }
  return a;
}

interface Ball { x: number; y: number; z: number; r: number }

/** One heap: where it stands, in degrees, and how it is built. */
export interface Heap {
  /** Middle azimuth, base elevation, full width and height (deg). */
  readonly az: number;
  readonly base: number;
  readonly w: number;
  readonly h: number;
  readonly seed: number;
  /** The outline's towers: place across (−1…1), height (0…1), half-width (0…1). */
  readonly towers: readonly (readonly [number, number, number])[];
  /** Size of the first billows (share of the height). */
  readonly lump?: number;
  /** Levels of smaller billows on them. */
  readonly levels?: number;
  /** How far down the shade creeps (0…1). */
  readonly shade?: number;
  /** Gathers its light into one mass on the sun's side (0…1). */
  readonly gather?: number;
  /** Softness of its foot (deg). */
  readonly foot?: number;
  readonly opacity?: number;
}

/** A torn wisp: middle, size (deg), slant. */
export interface Wisp { readonly az: number; readonly el: number; readonly w: number; readonly h: number; readonly slant?: number; readonly seed: number; readonly strength?: number }

export interface SkyScene {
  readonly heaps: readonly Heap[];
  readonly wisps: readonly Wisp[];
  /** High streaks: elevation (deg), strength, seed. */
  readonly streaks?: { readonly from: number; readonly to: number; readonly strength: number; readonly seed: number; readonly slant: number };
  /** Towards the sun as painted: right, up, towards the eye. */
  readonly light: readonly [number, number, number];
}

function contour(towers: Heap['towers'], u: number): number {
  let c = 0;
  for (const [at, high, half] of towers) {
    const d = (u - at) / half;
    if (Math.abs(d) < 1) c = Math.max(c, high * Math.sqrt(1 - d * d * d * d));
  }
  return c;
}

function balls(heap: Heap, W: number, H: number, px: number): Ball[] {
  const rng = mulberry(heap.seed);
  const out: Ball[] = [];
  const cx = heap.az * px;
  const w = heap.w * px;
  const h = heap.h * px;
  const lump = (heap.lump ?? 0.26) * h;
  void W;
  void H;
  const grow = (b: Ball, level: number): void => {
    out.push(b);
    if (level <= 0 || b.r < 3) return;
    const n = level >= 3 ? 9 : level === 2 ? 8 : 5;
    for (let i = 0; i < n; i++) {
      // Billows stand on the head and shoulders and the front, few below.
      const a = rng() * Math.PI * 2;
      const zz = rng() * 1.1 - 0.12;
      const s = Math.sqrt(Math.max(1 - zz * zz, 0));
      const dx = Math.cos(a) * s;
      let dy = Math.sin(a) * s;
      if (dy < -0.25 && rng() < 0.7) dy = -dy;
      const r = b.r * mix(0.3, 0.62, rng() ** 1.2);
      const at = b.r * mix(0.7, 0.92, rng());
      grow({ x: b.x + dx * at, y: b.y + dy * at, z: b.z + zz * at, r }, level - 1);
    }
  };
  // The body: big billows that fill the towers' outline from the foot up.
  const n = Math.round((w * h) / (lump * lump) * 2.2);
  for (let i = 0; i < n; i++) {
    const u = rng() * 2 - 1;
    const c = contour(heap.towers, u);
    if (c < 0.06) continue;
    const top = c * h;
    const r = lump * mix(0.55, 1.05, rng()) * mix(0.5, 1, Math.min(c * 1.3, 1));
    const y = Math.max(top - r, 0) * Math.sqrt(rng());
    grow({ x: cx + (u * w) / 2, y, z: (rng() - 0.55) * lump * 1.1 - Math.abs(u) * lump * 0.6 + (1 - y / h) * lump * 0.7, r }, heap.levels ?? 3);
  }
  return out;
}

/** Paint the scene. `perDeg` texels a degree. */
export function paintSky(scene: SkyScene, width: number, height: number): SkyPicture {
  const px = width / (2 * SKY_SPAN.azimuth);
  const W = width;
  const H = height;
  const N = W * H;
  const X = (az: number): number => (az + SKY_SPAN.azimuth) * px;
  // Rows run up from the bottom elevation.
  const Y = (el: number): number => (el - SKY_SPAN.bottom) * px;
  const lit = new Float32Array(N);
  const tone = new Float32Array(N);
  const thin = new Float32Array(N);
  const alpha = new Float32Array(N);
  const rag = noiseField(W, H, 1.3 * px, 5, 7);
  const rag2 = noiseField(W, H, 0.45 * px, 4, 91);
  const L = scene.light;
  const ln = Math.hypot(L[0], L[1], L[2]);
  const lx = L[0] / ln;
  const ly = L[1] / ln;
  const lz = L[2] / ln;

  for (const heap of scene.heaps) {
    const list = balls(heap, W, H, px);
    // Its own window of the picture.
    let x0 = W;
    let x1 = 0;
    let y1 = 0;
    for (const b of list) {
      x0 = Math.min(x0, b.x + SKY_SPAN.azimuth * px - b.r);
      x1 = Math.max(x1, b.x + SKY_SPAN.azimuth * px + b.r);
      y1 = Math.max(y1, b.y + b.r);
    }
    const margin = Math.ceil(0.6 * px);
    x0 = Math.max(Math.floor(x0) - margin, 0);
    x1 = Math.min(Math.ceil(x1) + margin, W);
    const footY = Y(heap.base);
    const y0 = Math.max(Math.floor(footY - 0.12 * heap.h * px), 0);
    const yTop = Math.min(Math.ceil(footY + y1) + margin, H);
    const w = x1 - x0;
    const h = yTop - y0;
    if (w <= 0 || h <= 0) continue;
    const z = new Float32Array(w * h).fill(-1e6);
    const cover = new Float32Array(w * h);
    for (const b of list) {
      const bx = b.x + SKY_SPAN.azimuth * px - x0;
      const by = b.y + footY - y0;
      const xa = Math.max(Math.floor(bx - b.r - 1), 0);
      const xb = Math.min(Math.ceil(bx + b.r + 1), w - 1);
      const ya = Math.max(Math.floor(by - b.r - 1), 0);
      const yb = Math.min(Math.ceil(by + b.r + 1), h - 1);
      for (let y = ya; y <= yb; y++) {
        for (let x = xa; x <= xb; x++) {
          const k = (y + y0) * W + x + x0;
          const i = y * w + x;
          // Its outline is a little ragged, more so where billows are small.
          const wob = (rag[k]! - 0.5) * 0.2 * b.r + (rag2[k]! - 0.5) * 0.22 * Math.min(b.r, 0.4 * px);
          const r = b.r + wob;
          if (r <= 0) continue;
          const dx = x + 0.5 - bx;
          const dy = y + 0.5 - by;
          const d2 = dx * dx + dy * dy;
          const e = r - Math.sqrt(d2) + 0.5;
          if (e <= 0) continue;
          if (e > cover[i]!) cover[i] = e;
          const zz = b.z + Math.sqrt(Math.max(r * r - d2, 0));
          if (zz > z[i]!) z[i] = zz;
        }
      }
    }
    // The surface, floored so the outline falls away.
    let zMin = 1e9;
    let zMax = -1e9;
    for (let i = 0; i < z.length; i++) if (cover[i]! > 0) { zMin = Math.min(zMin, z[i]!); zMax = Math.max(zMax, z[i]!); }
    const floor = zMin - 0.2 * px;
    for (let i = 0; i < z.length; i++) if (cover[i]! <= 0) z[i] = floor;
    const size = heap.h * px;
    const fine = blur(z, w, h, Math.max(0.05 * px, 1), 1);
    const mid = blur(z, w, h, Math.min(0.022 * size, 0.35 * px), 2);
    const broad = blur(z, w, h, 0.075 * size, 2);
    const mass = blur(z, w, h, 0.16 * size, 2);
    // The sun's own shadow of the heap on itself, along the light over the middle surface.
    const steps = 26;
    const reach = 0.55 * size;
    const flat = Math.hypot(lx, ly) || 1;
    const dirX = lx / flat;
    const dirY = ly / flat;
    const rise = lz / flat;
    const own = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (cover[i]! <= 0) continue;
        const from = mid[i]!;
        let o = 0;
        for (let s = 1; s <= steps; s++) {
          const t = (s / steps) ** 1.5 * reach;
          const xx = Math.round(x + dirX * t);
          const yy = Math.round(y + dirY * t);
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) break;
          const over = mid[yy * w + xx]! - (from + rise * t) - 0.03 * size;
          if (over > o) o = over;
        }
        own[i] = o / (0.09 * size);
      }
    }
    const shadeSoft = blur(own, w, h, 0.08 * px, 1);
    const nd = (f: Float32Array, i: number, x: number, y: number, step: number, k: number): number => {
      const xl = Math.max(x - step, 0) - x;
      const xr = Math.min(x + step, w - 1) - x;
      const yl = (Math.max(y - step, 0) - y) * w;
      const yr = (Math.min(y + step, h - 1) - y) * w;
      const gx = ((f[i + xr]! - f[i + xl]!) / (xr - xl)) * k;
      const gy = ((f[i + yr]! - f[i + yl]!) / ((yr - yl) / w)) * k;
      return (-gx * lx - gy * ly + lz) / Math.sqrt(gx * gx + gy * gy + 1);
    };
    const upOf = (f: Float32Array, i: number, y: number, step: number, k: number): number => {
      const yl = (Math.max(y - step, 0) - y) * w;
      const yr = (Math.min(y + step, h - 1) - y) * w;
      const gy = ((f[i + yr]! - f[i + yl]!) / ((yr - yl) / w)) * k;
      return -gy / Math.sqrt(gy * gy + 1);
    };
    const s1 = Math.max(1, Math.round(0.04 * px));
    const foot = (heap.foot ?? 1.2) * px;
    const g = heap.gather ?? 0;
    const suns = new Float32Array(w * h).fill(0.3);
    const creases = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (cover[i]! <= 0) continue;
        const k = (y + y0) * W + x + x0;
        const high = clamp01((y + y0 - footY) / size);
        const nf = nd(fine, i, x, y, s1, 0.8);
        const nm = nd(mid, i, x, y, s1 * 2, 0.9);
        const nb = nd(broad, i, x, y, s1 * 3, 1.1);
        const na = nd(mass, i, x, y, s1 * 4, 1.2);
        // The masses lead; the billows break their border; the small ones only nick it.
        // The creases between them: under the surface round about.
        const crease = clamp01((mid[i]! - z[i]!) / (0.1 * px) * 0.35 + (broad[i]! - mid[i]!) / (0.035 * size) * 0.5);
        const lead = (0.34 + 0.3 * g) * na + (0.4 + 0.16 * g) * nb + (0.5 - 0.1 * g) * nm + g * 0.32 * ((x / w) * 2 - 1) * Math.sign(lx) + 0.12 * nf + (rag[k]! - 0.5) * 0.14 - 0.34 * crease;
        const fall = (heap.shade ?? 0.45) * (1 - high) ** 1.5;
        suns[i] = lead - (0.6 - 0.36 * g) * Math.min(shadeSoft[i]!, 1) - fall;
        creases[i] = crease;
      }
    }
    // Small islands of light and shade melt into their mass; the outlines stay crisp.
    const broadSun = g > 0 ? blur(suns, w, h, 0.2 * px, 2) : suns;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (cover[i]! <= 0) continue;
        const k = (y + y0) * W + x + x0;
        const high = clamp01((y + y0 - footY) / size);
        const crease = creases[i]!;
        const sun = mix(suns[i]!, broadSun[i]!, 1.2 * g);
        const L1 = smooth(0.2, 0.3, sun);
        const L2 = smooth(0.42, 0.62, sun);
        const L3 = smooth(0.7 + 0.1 * g, 1.0 + 0.3 * g, sun);
        const lightOf = 0.42 * L1 + 0.33 * L2 + 0.25 * L3;
        const up = 0.5 * upOf(mid, i, y, s1 * 2, 0.9) + 0.35 * upOf(broad, i, y, s1 * 3, 1.1) + 0.15 * upOf(fine, i, y, s1, 0.8);
        const toneOf = clamp01(0.42 + 0.42 * up + 0.3 * (high - 0.4) + (rag[k]! - 0.5) * 0.2 - 0.3 * crease);
        // Its edge: crisp, but lost here and there.
        const edge = cover[i]!;
        const lost = smooth(0.58, 0.78, rag[k]!) * 0.5 * px + 1;
        let a = clamp01(edge / (edge < lost ? lost : 1));
        const down = y + y0 - footY;
        a *= smooth(-0.1 * foot, foot, down + (rag[k]! - 0.5) * foot * 1.4);
        a *= heap.opacity ?? 1;
        if (a <= 0) continue;
        const th = 1 - clamp01((edge / (0.55 * px)));
        lit[k] = mix(lit[k]!, lightOf, a);
        tone[k] = mix(tone[k]!, toneOf, a);
        thin[k] = mix(thin[k]!, th, a);
        alpha[k] = a + alpha[k]! * (1 - a);
      }
    }
  }

  // Torn wisps beside them, and high streaks: thin, all light.
  if (scene.wisps.length > 0 || scene.streaks) {
    const shred = noiseField(W, H, 1.6 * px, 6, 311, 2.4);
    const warp = noiseField(W, H, 3 * px, 3, 77);
    const over = (k: number, a: number, l: number): void => {
      if (a <= 0.004) return;
      lit[k] = mix(lit[k]!, l, a);
      tone[k] = mix(tone[k]!, 0.75, a);
      thin[k] = mix(thin[k]!, 0.8, a);
      alpha[k] = a + alpha[k]! * (1 - a);
    };
    for (const s of scene.wisps) {
      const shift = Math.floor(mulberry(s.seed)() * W);
      const cx = X(s.az);
      const cy = Y(s.el);
      const hw = (s.w * px) / 2;
      const hh = (s.h * px) / 2;
      for (let y = Math.max(Math.floor(cy - hh * 2), 0); y < Math.min(cy + hh * 2, H); y++) {
        for (let x = Math.max(Math.floor(cx - hw * 1.1), 0); x < Math.min(cx + hw * 1.1, W); x++) {
          const k = y * W + x;
          const q = y * W + ((x + shift) % W);
          const u = (x - cx) / hw;
          const v = (y - cy - (s.slant ?? 0) * (x - cx) - (warp[q]! - 0.5) * hh * 2.2) / hh;
          // Flat below, heaped a little above; torn into tufts, trailing off downwind.
          const vv = v > 0 ? v : v * 2.2;
          const trail = u < 0 ? u * u * 0.75 : u * u;
          const body = 1 - Math.sqrt(trail + vv * vv);
          const torn = 0.62 * shred[q]! + 0.38 * rag[q]!;
          const a = smooth(0, 0.16, torn - 0.62 + 0.3 * body) * smooth(0, 0.35, body) * mix(1, 0.35, smooth(0.1, -0.8, u));
          over(k, a * (s.strength ?? 0.9), 0.55 + 0.45 * smooth(-0.5, 0.5, v + (shred[q]! - 0.5) * 2));
        }
      }
    }
    const st = scene.streaks;
    if (st) {
      const fib = noiseField(W, H, 0.32 * px, 3, st.seed, 34);
      const patch = noiseField(W, H, 5 * px, 3, st.seed + 5, 2);
      for (let y = 0; y < H; y++) {
        const el = y / px + SKY_SPAN.bottom;
        const band = smooth(st.from, st.from + 2, el) * (1 - smooth(st.to - 3, st.to, el));
        if (band <= 0) continue;
        for (let x = 0; x < W; x++) {
          const k = y * W + x;
          if (alpha[k]! > 0.98) continue;
          const yy = Math.min(Math.max(Math.round(y + st.slant * (x - W / 2) + (warp[k]! - 0.5) * 1.2 * px), 0), H - 1);
          const a = band * st.strength * smooth(0.45, 0.85, fib[yy * W + x]!) * smooth(0.48, 0.72, patch[k]!);
          // Behind the heaps.
          const free = a * (1 - alpha[k]!);
          if (free <= 0.004) continue;
          const total = alpha[k]! + free;
          lit[k] = (lit[k]! * alpha[k]! + 0.9 * free) / total;
          tone[k] = (tone[k]! * alpha[k]! + 0.8 * free) / total;
          thin[k] = (thin[k]! * alpha[k]! + 1 * free) / total;
          alpha[k] = total;
        }
      }
    }
  }
  // Colours bleed a little past the outline, so filtering never pulls black in.
  const data = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    const a = alpha[i]!;
    data[i * 4] = a > 0 ? clamp01(lit[i]!) * 255 + 0.5 : 200;
    data[i * 4 + 1] = a > 0 ? clamp01(tone[i]!) * 255 + 0.5 : 150;
    data[i * 4 + 2] = a > 0 ? clamp01(thin[i]!) * 255 + 0.5 : 255;
    data[i * 4 + 3] = clamp01(a) * 255 + 0.5;
  }
  return { width, height, data };
}
