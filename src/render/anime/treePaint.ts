// SPIKE (anime look): whole trees painted at startup, a tile of an atlas each, for one flat card a
// tree. The window never turns, so a tree may be a painting: clumps of leaves dabbed from back to
// front, dark in their depths and light on their heads, ragged at the edge, a few leaves loose.
// R, G: the clump's normal (x right, y up); B: under 0.15 wood, else how light it is painted;
// A: coverage. Nothing is lit yet: the shader sets light against shade by the sun it has.

export const TREE_TILE = 512;
export const TREE_ATLAS = { columns: 4, rows: 5 } as const;
export type TreeStyle = 'round' | 'tall' | 'wide' | 'sugi' | 'hinoki' | 'bamboo' | 'bush' | 'fruit' | 'tuft' | 'reeds';
/** What stands in each tile, and its width over its height. */
export const TREE_TILES: readonly { readonly style: TreeStyle; readonly aspect: number }[] = [
  { style: 'round', aspect: 1 },
  { style: 'round', aspect: 1 },
  { style: 'wide', aspect: 1.15 },
  { style: 'wide', aspect: 1.15 },
  { style: 'tall', aspect: 0.8 },
  { style: 'tall', aspect: 0.8 },
  { style: 'round', aspect: 1 },
  { style: 'fruit', aspect: 1.1 },
  { style: 'sugi', aspect: 0.42 },
  { style: 'sugi', aspect: 0.42 },
  { style: 'hinoki', aspect: 0.5 },
  { style: 'hinoki', aspect: 0.5 },
  { style: 'bamboo', aspect: 0.75 },
  { style: 'bamboo', aspect: 0.75 },
  { style: 'bush', aspect: 1.7 },
  { style: 'bush', aspect: 1.7 },
  { style: 'tuft', aspect: 2.6 },
  { style: 'tuft', aspect: 2.6 },
  { style: 'tuft', aspect: 2.6 },
  { style: 'reeds', aspect: 1.7 },
];

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (x: number, a = 0, b = 1): number => Math.min(Math.max(x, a), b);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

interface Clump { x: number; y: number; z: number; rx: number; ry: number }

class Tile {
  readonly S = TREE_TILE;
  readonly rgb: Float32Array;
  readonly a: Float32Array;
  readonly aspect: number;
  constructor(aspect: number) {
    this.aspect = aspect;
    this.rgb = new Float32Array(this.S * this.S * 3);
    this.a = new Float32Array(this.S * this.S);
  }

  /** A pointed dab, `hl` half as long and `hw` half as wide (tree heights), lying along `turn`. */
  dab(x: number, y: number, hl: number, hw: number, turn: number, r: number, g: number, b: number): void {
    const { S, aspect } = this;
    const kx = S / aspect;
    const cx = (x / aspect + 0.5) * S;
    const cy = y * S;
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const ex = (Math.abs(c) * hl + Math.abs(s) * hw) * kx + 1;
    const ey = (Math.abs(s) * hl + Math.abs(c) * hw) * S + 1;
    const x0 = Math.max(Math.floor(cx - ex), 0);
    const x1 = Math.min(Math.ceil(cx + ex), S - 1);
    const y0 = Math.max(Math.floor(cy - ey), 0);
    const y1 = Math.min(Math.ceil(cy + ey), S - 1);
    for (let py = y0; py <= y1; py++) {
      const dy = (py + 0.5 - cy) / S;
      for (let px = x0; px <= x1; px++) {
        const dx = (px + 0.5 - cx) / kx;
        const u = (dx * c + dy * s) / hl;
        const v = (-dx * s + dy * c) / hw;
        const e = 1 - u * u - Math.abs(v);
        const cover = clamp(e * hw * S + 0.5);
        if (cover <= 0 || Math.abs(u) > 1.05) continue;
        const i = py * S + px;
        this.rgb[i * 3] = mix(this.rgb[i * 3]!, r, cover);
        this.rgb[i * 3 + 1] = mix(this.rgb[i * 3 + 1]!, g, cover);
        this.rgb[i * 3 + 2] = mix(this.rgb[i * 3 + 2]!, b, cover);
        this.a[i] = Math.max(this.a[i]!, cover);
      }
    }
  }

  /** A limb from one point to another, tapering. */
  limb(x0: number, y0: number, w0: number, x1: number, y1: number, w1: number, bow: number): void {
    const n = 26;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = mix(x0, x1, t) + bow * Math.sin(t * Math.PI);
      const y = mix(y0, y1, t);
      const w = mix(w0, w1, t);
      this.dab(x, y, Math.max(Math.hypot(x1 - x0, y1 - y0) / n * 2.2, w), w, Math.atan2(y1 - y0, x1 - x0), 0.5, 0.5, 0.05 + 0.05 * (i % 3) / 3);
      // Its lit side.
      this.dab(x + w * 0.45, y, Math.hypot(x1 - x0, y1 - y0) / n * 1.6, w * 0.35, Math.atan2(y1 - y0, x1 - x0), 0.95, 0.5, 0.13);
    }
  }
}

/** Dab one clump: its dark body, then its leaves from its foot to its head. */
function clumpOf(t: Tile, c: Clump, crown: { x: number; y: number; rx: number; ry: number }, rng: () => number, leaf: number, deep: number, hang = 0): void {
  const area = c.rx * c.ry;
  const n = Math.round((area / (leaf * leaf)) * 2.3);
  const dabs: { x: number; y: number; nx: number; ny: number; h: number; e: number }[] = [];
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng());
    // The edge is ragged: here and there a sprig stands out.
    const out = 1 + 0.16 * Math.sin(a * 5 + c.x * 40) + (rng() < 0.07 ? 0.14 * rng() : 0);
    const nx = Math.cos(a) * r;
    const ny = Math.sin(a) * r;
    dabs.push({ x: c.x + nx * c.rx * out, y: c.y + ny * c.ry * out, nx, ny, h: ny - 0.35 * r * r, e: r });
  }
  // The body behind, closed and dark.
  for (let i = 0; i < n * 0.35; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * 0.86;
    t.dab(c.x + Math.cos(a) * r * c.rx, c.y + Math.sin(a) * r * c.ry, leaf * 2.1, leaf * 1.1, rng() * 3.14, 0.5 + 0.2 * Math.cos(a) * r, 0.4 + 0.2 * Math.sin(a) * r, 0.24 + 0.08 * rng() - deep * 0.06);
  }
  dabs.sort((p, q) => p.h - q.h);
  for (const d of dabs) {
    const cx = clamp((d.x - crown.x) / crown.rx, -1, 1);
    const cy = clamp((d.y - crown.y) / crown.ry, -1, 1);
    const nx = clamp(0.62 * d.nx + 0.42 * cx + (rng() - 0.5) * 0.22, -1, 1);
    const ny = clamp(0.62 * d.ny + 0.42 * cy + (rng() - 0.5) * 0.22, -1, 1);
    const tone = 0.52 + 0.24 * d.ny + 0.1 * cy + (rng() - 0.5) * 0.18 - deep * 0.16;
    const size = leaf * mix(0.75, 1.25, rng()) * (d.e > 0.85 ? 0.8 : 1.1);
    const turn = hang > 0 ? -Math.PI / 2 + d.nx * 0.7 + (rng() - 0.5) * 0.5 : Math.atan2(d.ny * 0.6 - 0.25, d.nx) + (rng() - 0.5) * 1.5;
    t.dab(d.x, d.y, size * (1.35 + hang), size * (0.62 - 0.18 * hang), turn, 0.5 + 0.5 * nx, 0.5 + 0.5 * ny, clamp(tone, 0.2, 1));
  }
  // A few leaves gone loose.
  for (let i = 0; i < 5; i++) {
    const a = rng() * Math.PI * 1.3 - 0.4;
    const r = 1.12 + rng() * 0.22;
    t.dab(c.x + Math.cos(a) * c.rx * r, c.y + Math.sin(a) * c.ry * r, leaf * 0.9, leaf * 0.42, rng() * 3.14, 0.5 + 0.4 * Math.cos(a), 0.5 + 0.4 * Math.sin(a), 0.6);
  }
}

function broadleaf(t: Tile, style: TreeStyle, rng: () => number): void {
  const half = t.aspect / 2;
  // Its limbs' clouds of leaves: [across, up (tree heights), half width], each its own shape against the sky.
  const plans: Record<string, readonly (readonly [number, number, number])[]> = {
    round: [[0, 0.8, 0.2], [-0.24, 0.66, 0.19], [0.25, 0.62, 0.2], [-0.36, 0.46, 0.14], [0.37, 0.42, 0.13], [0.03, 0.55, 0.22], [-0.14, 0.4, 0.17], [0.17, 0.36, 0.15]],
    tall: [[0.02, 0.86, 0.13], [-0.12, 0.73, 0.15], [0.13, 0.67, 0.16], [-0.2, 0.55, 0.15], [0.23, 0.48, 0.14], [0, 0.54, 0.18], [-0.13, 0.37, 0.15], [0.1, 0.33, 0.14], [-0.27, 0.4, 0.09]],
    wide: [[0.06, 0.84, 0.2], [-0.27, 0.74, 0.18], [0.34, 0.7, 0.17], [-0.45, 0.58, 0.12], [0.47, 0.54, 0.11], [0.02, 0.63, 0.22], [-0.23, 0.52, 0.15], [0.24, 0.49, 0.15]],
    fruit: [[0, 0.78, 0.22], [-0.27, 0.64, 0.2], [0.28, 0.62, 0.2], [-0.38, 0.45, 0.14], [0.4, 0.42, 0.14], [0, 0.5, 0.24]],
  };
  const flip = rng() < 0.5 ? -1 : 1;
  const crown = { x: 0, y: 0.6, rx: half * 0.95, ry: 0.4 };
  const clumps: Clump[] = [];
  const put = (x: number, y: number, r: number, z: number): void => {
    const rx = r;
    const ry = r * (style === 'wide' ? 0.6 : style === 'tall' ? 0.72 : 0.68) * mix(0.92, 1.1, rng());
    clumps.push({ x: clamp(x, -half + rx * 1.18, half - rx * 1.18), y: Math.min(y, 0.985 - ry * 1.18), z, rx, ry });
  };
  for (const [x, y, r] of plans[style]!) {
    const px = flip * x + (rng() - 0.5) * 0.05;
    const py = y + (rng() - 0.5) * 0.05;
    const front = 1 - y;
    put(px, py, r * mix(0.9, 1.06, rng()), front);
    // Smaller ones break its outline and stand before it.
    for (let k = 0; k < 3; k++) {
      const a = rng() * Math.PI * 2;
      put(px + Math.cos(a) * r * 0.8, py + Math.sin(a) * r * 0.5, r * mix(0.34, 0.55, rng()), front + (rng() - 0.3) * 0.25);
    }
  }
  // The trunk and its boughs show under and between.
  const w = 0.024 + 0.007 * rng();
  const forkY = style === 'fruit' ? 0.24 : 0.3;
  const bend = (rng() - 0.5) * 0.05;
  t.limb(0, -0.02, w * 1.25, crown.x * 0.6 + bend, forkY, w * 0.85, bend * 0.5);
  for (const c of [0, 4, 8, 12, 16].map((k) => clumps[k]!)) t.limb(crown.x * 0.6 + bend, forkY - 0.03, w * 0.7, c.x, c.y, w * 0.22, (rng() - 0.5) * 0.04);
  clumps.sort((p, q) => p.z - q.z);
  for (const c of clumps) clumpOf(t, c, crown, rng, 0.0135, clamp(0.75 - c.z));
}

function conifer(t: Tile, full: boolean, rng: () => number): void {
  const half = t.aspect / 2;
  t.limb(0, -0.02, 0.014, 0, 0.7, 0.006, 0);
  const tiers = full ? 11 : 13;
  const crown = { x: 0, y: 0.5, rx: half * 0.9, ry: 0.55 };
  let sway = 1;
  for (let i = 0; i < tiers; i++) {
    const f = i / (tiers - 1);
    const y = mix(0.13, 0.93, f);
    const wide = half * 0.8 * (1 - f ** (full ? 1.7 : 1.15) * 0.9) * mix(0.8, 1.05, rng());
    sway = -sway;
    const parts = f > 0.75 ? 1 : f > 0.4 ? 2 : 3;
    for (let k = 0; k < parts; k++) {
      const u = parts === 1 ? 0 : (k / (parts - 1)) * 2 - 1;
      const rx = clamp((wide / parts) * 1.5, 0.018, half * 0.6);
      const x = clamp(u * (wide - rx * 0.7) + sway * 0.12 * wide + (rng() - 0.5) * 0.02, -half + rx * 1.25, half - rx * 1.25);
      clumpOf(t, { x, y: y - Math.abs(u) * 0.045 + (rng() - 0.5) * 0.02, z: 0, rx, ry: mix(0.055, 0.04, f) }, crown, rng, 0.0085, k === 1 && parts === 3 ? 0.1 : 0.35, 0.9);
    }
  }
}

function bamboo(t: Tile, rng: () => number): void {
  const half = t.aspect / 2;
  const crown = { x: 0, y: 0.6, rx: half * 0.9, ry: 0.42 };
  const n = 9;
  const culms: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const u = (i / (n - 1)) * 2 - 1 + (rng() - 0.5) * 0.15;
    culms.push([u * half * 0.7, mix(0.78, 0.95, rng()) - 0.16 * u * u]);
  }
  for (const [x, y] of culms) t.limb(x * 0.35, -0.02, 0.006, x, y - 0.05, 0.003, -x * 0.12);
  for (const pass of [0, 1, 2]) {
    for (const [x, y] of culms) {
      if (pass < 2 && rng() < 0.25) continue;
      const at = y - (2 - pass) * 0.2 + (rng() - 0.5) * 0.06;
      const rx = half * mix(0.24, 0.36, rng());
      clumpOf(t, { x: clamp(x * (0.8 + 0.1 * pass), -half + rx * 1.2, half - rx * 1.2), y: Math.min(at, 0.9), z: 0, rx, ry: 0.075 }, crown, rng, 0.0095, 0.7 - 0.35 * pass, 0.7);
    }
  }
}

function bush(t: Tile, rng: () => number): void {
  const half = t.aspect / 2;
  const crown = { x: 0, y: 0.35, rx: half * 0.95, ry: 0.62 };
  for (const [u, v, k, z] of [[-0.45, 0.34, 1, 1], [0.4, 0.4, 1, 1], [0, 0.56, 1.1, 0.8], [-0.66, 0.24, 0.8, 0.4], [0.68, 0.26, 0.8, 0.4], [-0.2, 0.3, 1, 0.2], [0.24, 0.26, 1, 0], [0.5, 0.16, 0.7, 0], [-0.5, 0.15, 0.7, 0]] as const) {
    const rx = 0.32 * k;
    clumpOf(t, { x: clamp((u + (rng() - 0.5) * 0.12) * half, -half + rx * 1.2, half - rx * 1.2), y: v, z: 0, rx, ry: 0.27 * k }, crown, rng, 0.036, z);
  }
}

/** A brushy clump of grass: blades fanned from its foot, dark below, their tips catching the light. */
function tuft(t: Tile, rng: () => number, reeds: boolean): void {
  const half = t.aspect / 2;
  const n = reeds ? 230 : 620;
  for (let i = 0; i < n; i++) {
    const back = 1 - i / n;
    const u = (rng() + rng() + rng()) / 1.5 - 1;
    const x = u * half * 0.86;
    const tall = (reeds ? mix(0.5, 0.96, rng()) : mix(0.32, 0.95, rng() ** 1.5)) * (1 - 0.65 * u * u) * mix(0.6, 1, back);
    const lean = u * 0.35 + (rng() - 0.45) * 0.5;
    const steps = 7;
    let px = x;
    let py = -0.03;
    for (let k = 1; k <= steps; k++) {
      const f = k / steps;
      const nx = x + lean * tall * f * f;
      const ny = tall * f * (1 - 0.25 * lean * lean * f);
      t.dab((px + nx) / 2, (py + ny) / 2, Math.hypot(nx - px, ny - py) * 0.75, (reeds ? 0.011 : 0.017) * (1.15 - f), Math.atan2(ny - py, nx - px), 0.5 + 0.35 * clamp(lean + u * 0.6, -1, 1), 0.5 + 0.4 * f, clamp(0.24 + 0.62 * f * mix(0.75, 1, rng()) - 0.12 * back, 0.2, 1));
      px = nx;
      py = ny;
    }
  }
}

export const HILL = { width: 1024, height: 256 } as const;
/**
 * A wooded hillside seen from the plain, repeating along the ridge: rows of crowns, the far ones
 * first, their top row the crest itself (A below 0.5 is sky). Channels as the trees'.
 */
export function paintHill(): { width: number; height: number; data: Uint8Array } {
  const { width: W, height: H } = HILL;
  const rng = mulberry(77);
  const nx = new Float32Array(W * H).fill(0.5);
  const ny = new Float32Array(W * H).fill(0.5);
  const tone = new Float32Array(W * H).fill(0.3);
  const cover = new Float32Array(W * H);
  const dab = (x: number, y: number, r: number, a: number, b: number, c: number): void => {
    for (let py = Math.max(Math.floor(y - r), 0); py <= Math.min(y + r, H - 1); py++) {
      for (let px = Math.floor(x - r * 1.2); px <= x + r * 1.2; px++) {
        const d = ((px - x) / (r * 1.2)) ** 2 + ((py - y) / r) ** 2;
        const k = clamp((1 - d) * r * 0.7);
        if (k <= 0) continue;
        const i = py * W + ((px % W) + W) % W;
        nx[i] = mix(nx[i]!, a, k);
        ny[i] = mix(ny[i]!, b, k);
        tone[i] = mix(tone[i]!, c, k);
        cover[i] = Math.max(cover[i]!, k);
      }
    }
  };
  const crowns: { x: number; y: number; r: number; tall: boolean }[] = [];
  const rows = 9;
  for (let k = 0; k < rows; k++) {
    const y = mix(H - 34, -4, k / (rows - 1));
    const n = k === 0 ? 74 : Math.round(mix(40, 26, k / (rows - 1)));
    for (let i = 0; i < n; i++) crowns.push({ x: ((i + rng() * 0.8) / n) * W, y: y + (rng() - 0.5) * 20, r: mix(13, 23, k / (rows - 1)) * mix(0.7, 1.25, rng()), tall: rng() < 0.22 });
  }
  crowns.sort((p, q) => q.y - p.y);
  for (const c of crowns) {
    const own = (rng() - 0.5) * 0.16;
    const m = 90;
    const leaves = Array.from({ length: m }, () => {
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng());
      return [Math.cos(a) * r, Math.sin(a) * r] as const;
    }).sort((p, q) => p[1] - q[1]);
    dab(c.x, c.y - c.r * 0.3, c.r * 1.02, 0.5, 0.35, Math.max(0.24 + own * 0.5, 0.2));
    for (const [u, v] of leaves) {
      const wide = c.tall ? 0.62 * (1 - 0.35 * v) : 1.1;
      const high = c.tall ? 1.25 : 0.85;
      dab(c.x + u * c.r * wide, c.y + v * c.r * high, c.r * mix(0.12, 0.24, rng()), 0.5 + 0.45 * u, 0.5 + 0.4 * v, clamp(0.5 + own + 0.26 * v + (rng() - 0.5) * 0.16, 0.2, 1));
    }
  }
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    data[i * 4] = clamp(nx[i]!) * 255;
    data[i * 4 + 1] = clamp(ny[i]!) * 255;
    data[i * 4 + 2] = clamp(tone[i]!) * 255;
  }
  // Solid from the first crown down.
  for (let x = 0; x < W; x++) {
    let solid = 0;
    for (let y = H - 1; y >= 0; y--) {
      solid = Math.max(solid, cover[y * W + x]!);
      data[(y * W + x) * 4 + 3] = solid * 255;
    }
  }
  return { width: W, height: H, data };
}

/** The atlas, tile by tile from the bottom left. */
export function paintTrees(): { width: number; height: number; data: Uint8Array } {
  const S = TREE_TILE;
  const width = S * TREE_ATLAS.columns;
  const height = S * TREE_ATLAS.rows;
  const data = new Uint8Array(width * height * 4);
  TREE_TILES.forEach(({ style, aspect }, i) => {
    const rng = mulberry(1000 + i * 37);
    const t = new Tile(aspect);
    if (style === 'sugi' || style === 'hinoki') conifer(t, style === 'hinoki', rng);
    else if (style === 'bamboo') bamboo(t, rng);
    else if (style === 'bush') bush(t, rng);
    else if (style === 'tuft' || style === 'reeds') tuft(t, rng, style === 'reeds');
    else broadleaf(t, style, rng);
    const ox = (i % TREE_ATLAS.columns) * S;
    const oy = Math.floor(i / TREE_ATLAS.columns) * S;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const k = y * S + x;
        const o = ((oy + y) * width + ox + x) * 4;
        const a = t.a[k]!;
        // Beyond the leaves: a leaf of middling tone, so mipmaps and filtering pull in no dark.
        const r = a > 0 ? t.rgb[k * 3]! / Math.max(a, 0.001) : x / S;
        data[o] = clamp(a > 0 ? Math.min(r, 1) : r) * 255;
        data[o + 1] = clamp(a > 0 ? t.rgb[k * 3 + 1]! / Math.max(a, 0.001) : y / S) * 255;
        data[o + 2] = clamp(a > 0 ? t.rgb[k * 3 + 2]! / Math.max(a, 0.001) : 0.45) * 255;
        data[o + 3] = a * 255;
      }
    }
  });
  return { width, height, data };
}
