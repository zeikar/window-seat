import { POSTER_FIGURES } from '../../../palette';
import type { PrintContext } from '../print';
import { cssInks, dice, points, type At, type Drawing, type Fill, type Kit } from './kit';

/*
 * The inn's open-air bath as the sun goes down behind the hills: its dark water, the stones round it, the inn with its
 * lamps lit, and a bucket and a cloth on the near stone.
 *
 * The tones of stone, leaves, cloud and water are written as steps: a line's first knot, and from each knot the way to the next ({@link walk}).
 */

const C = cssInks(POSTER_FIGURES.onsen);

/** Banks of evening cloud. */
const CLOUD =
  '1023,167 5,0 5,8 24,0 -1,3 -10,0 -10,7 -11,-3 -23,6 -26,-1 40,-13;872,171 2,5 -8,12 65,-7 4,6 -6,4 -43,4 -1,4 13,3 -38,7 -14,-1 5,-3 -2,-3 -37,8 -14,-3 21,-11 -9,0 ' +
  '2,-5 33,-3 15,-7 -7,-3 2,-4;713,215 11,1 -22,10 15,6 -39,5 -3,7 -25,-1 -20,4 -7,-4 -17,7 -19,-2 -24,7 -2,2 6,4 -13,5 -21,-2 -20,7 -9,0 -1,-5 -19,0 -11,8 -45,2 -6,4 ' +
  '3,5 -15,5 -24,0 50,-20 -28,-4 24,-10 14,2 0,-4 -13,-1 6,-4 14,2 18,-4 16,6 17,-4 0,-5 8,-5 16,-3 3,0 -3,10 47,-9 5,0 3,7 29,0 14,-7 14,1 23,-6 6,-4 -2,-3 -14,1 ' +
  '11,-6 16,-3 12,4;54,236 19,2 2,2 -10,2 8,6 41,1 -1,-6 8,-1 8,5 19,-2 21,10 11,-3 -17,-3 1,-5 14,2 7,6 15,-4 -9,-6 26,-2 5,5 -22,3 -4,8 62,6 -37,4 -29,-4 -22,5 ' +
  '-12,-4 -22,2 -23,-4 -4,5 -24,-3 -11,3 -4,-2 7,-5 -3,-3 -31,-3 -8,4 -12,-1 -12,-7 -11,1 0,-8 17,0 2,-4 37,4;390,261 13,7 -24,6 -31,-6 -12,4 -4,-6 48,0;300,272 6,1 ' +
  '-2,5 40,2 13,-4 3,4 31,1 -29,10 -66,6 14,6 -33,5 18,3 30,-3 -1,3 -28,6 -46,-1 -5,4 -50,-6 41,-6 5,-4 10,3 4,-6 14,-1 -1,-5 4,-3 12,2 4,-4 12,-1 0,-3 -10,-1 -45,0 ' +
  '-12,-5 16,0 6,-4 20,2;113,318 29,2 -15,4 -2,2 6,2 103,0 21,3 6,5 29,3 -63,0 0,-5 -27,2 -4,-3 -11,3 -35,-8 -53,1 -18,-6 7,-3 11,4 15,-1;934,325 7,4 15,-4 -9,9 -35,-1 ' +
  '0,-3;810,344 5,3 -7,5 14,7 -19,7 -29,-14 17,-4 13,4;1055,346 40,9 -20,2 -3,-4 -14,0 -13,7 -14,1 13,-5;1515,347 20,0 0,16 -10,0 -10,13 -17,-1 -18,6 -24,-1 -21,6 ' +
  '-235,14 -125,1 155,-10 19,3 53,-9 32,0 40,-8 22,-11 18,-2 3,-3 -6,1 -1,-3 12,3 9,-9 18,5 52,0;869,350 22,0 -7,6 4,2 34,-1 -18,3 -7,6 -16,-5 -15,8 -43,4 -3,-2 14,-3 ' +
  '7,-6 32,2 3,-3 -8,-7 -16,-1;0,358 19,5 30,-2 -5,4 5,4 34,1 4,-2 -2,-4 13,6 25,-1 8,5 11,-4 0,4 12,1 5,5 -53,-1 -11,-6 -51,3 -17,-10 -27,-3;734,362 43,0 2,3 -7,3 ' +
  '-16,-2 -12,3 -4,7 -55,2 7,-7 25,-1;538,375 9,0 -3,6 14,2 93,-1 -9,7 -20,-2 -17,4 -51,1 -7,-4 -56,-1 -35,5 18,7 -97,-2 -11,4 11,4 -26,0 0,-7 14,3 8,-7 61,1 6,-1 3,-7 ' +
  '29,-4 20,3 13,-2 10,-7;482,396 68,7 106,-1 10,-3 8,3 45,-2 18,4 -178,4 -4,5 -35,0 -44,8 -6,-5 -16,-3 51,-2 -5,-5 -23,-7';

/** The path of the sun on the water. */
const SUN = {
  gold: 
    '240,650 7,2 -16,-1;241,657 70,1 -32,1 -10,3 17,1 8,6 26,0 -9,1 2,3 -4,1 -26,2 0,2 29,2 -17,1 -1,3 25,1 -4,0 -3,2 2,2 -7,2 -31,2 -2,3 22,3 -28,3 4,1 0,3 12,0 19,4 ' +
    '-21,2 -2,3 24,-1 0,2 -33,6 -14,0 -41,-6 28,-3 -23,-6 18,-4 -4,-5 -11,-1 19,-2 -3,-3 -11,-1 -13,-5 6,1 4,-3 0,-3 -5,-3 -8,2 -3,-3 24,-2 0,-2 -14,-1 6,0 1,-1 -4,-2 ' +
    '10,-1 0,-2 -14,-1 17,0 3,-3 -21,-3;245,730 39,1 -24,4 -26,0 1,-3;243,739 43,0 4,2 -11,1 -2,3 -8,0 0,2 7,1 -10,1 -3,3 -25,0 -12,-3 8,-1 1,-2 17,0 1,-4;255,765 10,0 ' +
    '4,2 -17,1;240,777 39,2 -10,0 -2,3 -25,0 -8,-1 9,0;252,810 18,1 -6,2 -15,0 -3,-1',
  hot: 
    '241,658 36,0 -17,5 16,1 -14,1 -1,1 3,2 23,2 -11,2 0,2 6,1 -7,0 -10,3 11,2 1,2 -5,2 12,2 -5,3 4,1 -19,4 -10,0 -19,-4 36,-2 -38,-2 1,-1 -2,-1 10,-3 -7,-5 11,-2 -11,-2 ' +
    '-3,-3 25,-3 -17,-3 1,-2 -5,-2;239,697 39,1 -22,3 -14,-2;259,703 2,1 -6,1 2,2 25,2 -9,3 -21,0 -17,-4 4,-3;232,715 60,1 -35,5 -30,-5;248,731 25,0 -13,3 -21,0 -3,-1;' +
    '249,740 29,1 -10,3;242,748 22,0 -3,3 -21,0 -3,-2;242,778 23,1 -18,1',
};

/** Lines written as steps, in the kit's own writing. */
const walk = (steps: string): string =>
  steps.split(';').map((line) => {
    let [x, y] = [0, 0];
    return line.split(' ').map((step) => {
      const [dx = 0, dy = 0] = step.split(',').map(Number);
      return `${(x += dx)},${(y += dy)}`;
    }).join(' ');
  }).join(';');

/** One material's tones, one over the other. */
function tones(k: Kit, ...laid: readonly (readonly [steps: string, fill: Fill])[]): void {
  for (const [steps, fill] of laid) k.wash(walk(steps), fill);
}

/**
 * Slivers of cloud, of light or of shade, strewn n to a line about knots "x,y,spread ...": to its sides for one that runs down the
 * water, over and under it, and leaning as it does, for one across the sky (`over`).
 */
function strew(g: PrintContext, s: string, colour: Fill, n: number, long: number, fat: number, seed: number, over = false): void {
  const rnd = dice(seed);
  g.fillStyle = colour;
  g.beginPath();
  for (const line of s.split(';')) {
    const at = points(line);
    for (let i = 0; i < n; i++) {
      const t = rnd() * (at.length - 1);
      const [[x0, y0, r0], [x1, y1, r1]] = [at[Math.floor(t)]!, at[Math.floor(t) + 1]!];
      const f = t % 1;
      const off = (rnd() + rnd() - 1) * (r0 + (r1 - r0) * f);
      const [x, y] = [x0 + (x1 - x0) * f + (over ? 0 : off), y0 + (y1 - y0) * f + (over ? off : 0)];
      const l = long * (0.35 + rnd() * 0.9);
      const rise = over ? (l * (y1 - y0)) / (x1 - x0) : 0;
      const h = fat * (0.5 + rnd() * 0.8);
      const b = (rnd() - 0.5) * l;
      g.moveTo(x - l, y - rise);
      g.bezierCurveTo(x - l * 0.4 + b, y - h - rise * 0.4, x + l * 0.3 + b, y - h * 0.7 + rise * 0.3, x + l, y + h * 0.1 + rise);
      g.bezierCurveTo(x + l * 0.4 - b, y + h * 0.9 + rise * 0.4, x - l * 0.3 - b, y + h * 0.7 - rise * 0.3, x - l, y - rise);
    }
  }
  g.fill();
}

/** Blades of leaf "foot x,y tip x,y,half-width; ...": one half in the light, the other in its own shade, and the rib between if it has an ink. */
function blades(g: PrintContext, s: string, lit: string, shade: string, rib = '', bend = 0.12): void {
  const [light, dark, line] = [new Path2D(), new Path2D(), new Path2D()];
  for (const blade of s.split(';')) {
    const [x = 0, y = 0, u = 0, v = 0, w = 0] = blade.trim().split(/[\s,]+/).map(Number);
    const [dx, dy] = [u - x, v - y];
    const long = Math.hypot(dx, dy) || 1;
    const [nx, ny] = [(-dy / long) * w, (dx / long) * w];
    // The rib sags with the leaf's weight; each half bellies out from it.
    const [mx, my] = [x + dx * 0.5 + dy * bend, y + dy * 0.5 - Math.abs(dx) * bend];
    const up = ny < 0 ? 1 : -1;
    for (const [path, side] of [[light, up], [dark, -up]] as const) {
      path.moveTo(x, y);
      path.bezierCurveTo(mx - dx * 0.2 + nx * 1.7 * side, my - dy * 0.2 + ny * 1.7 * side, mx + dx * 0.16 + nx * 1.2 * side, my + dy * 0.16 + ny * 1.2 * side, u, v);
      path.quadraticCurveTo(mx, my, x, y);
    }
    line.moveTo(x, y);
    line.quadraticCurveTo(mx, my, u - dx * 0.12, v - dy * 0.12);
  }
  g.fillStyle = shade;
  g.fill(dark);
  g.fillStyle = lit;
  g.fill(light);
  if (!rib) return;
  g.strokeStyle = rib;
  g.lineWidth = 0.9;
  g.stroke(line);
}

// ---- The evening ----

const SUN_AT = [256, 407] as const;

function sky(k: Kit, g: PrintContext): void {
  const s = C.sky;
  g.fillStyle = k.linear(0, 0, 0, 470, s.top, s.high, s.rose, s.coral, s.low, s.low);
  g.fillRect(0, 0, 1536, 600);
  // Violet to the right, away from the sun, and the fire round it.
  g.fillStyle = k.linear(560, 0, 1536, 0, s.dusk + '00', s.dusk + '60', s.dusk + '88');
  g.fillRect(560, 0, 976, 600);
  k.glow(SUN_AT[0], SUN_AT[1] - 20, 560, s.fire + 'c0', 0.42);
  k.glow(SUN_AT[0], SUN_AT[1], 300, s.flame + 'ff', 0.6);
  k.glow(SUN_AT[0], SUN_AT[1], 130, s.gold + 'f0', 0.95);
}

function clouds(k: Kit, g: PrintContext): void {
  const s = C.cloud;
  strew(g, '690,386,8 860,356,10 960,342,10 1060,342,8 1230,340,7;0,366,9 110,374,9 210,384,7;0,300,18 140,308,16 240,322,12;420,384,10 620,380,10 760,372,7', s.lit + '88', 15, 34, 4.4, 5, true);
  tones(k, [CLOUD, k.linear(200, 0, 1200, 0, s.lit, s.lit, s.peach)]);
  strew(g, '190,316,8 320,288,20 440,262,24 560,240,20 740,214,12;0,240,12 120,252,16 260,262,8;760,212,12 860,190,20 960,174,20 1060,158,20 1200,130,18;890,223,5 960,215,4;1000,152,5 1060,140,5', s.bright + 'b0', 46, 19, 3.2, 7, true);
  strew(g, '200,314,3 330,284,8 450,258,9 600,232,8 740,216,5;0,238,5 110,250,6 220,260,4', s.gold + 'c0', 30, 15, 2.8, 11, true);
}

function sun(k: Kit): void {
  const [x, y] = SUN_AT;
  k.glow(x, y, 86, C.sky.rim + 'c8');
  k.glow(x, y, 44, C.sky.disc + 'f0');
  k.dots(`${x},${y},25.4`, C.sky.rim);
  k.dots(`${x},${y},24`, C.sky.disc);
}

// ---- The hills ----

/** Add a tree's crown r wide to either side: a heap of leaves with a scalloped top. */
function heap(path: Path2D, rnd: () => number, x: number, y: number, r: number, bumps: number): void {
  path.moveTo(x - r, y);
  for (let j = 0, [px, py] = [x - r, y]; j < bumps; j++) {
    const a = ((j + 1) / bumps) * Math.PI;
    const q = r * (0.86 + rnd() * 0.28);
    const [cx, cy] = j < bumps - 1 ? [x - Math.cos(a) * q, y - Math.sin(a) * q * 0.8] : [x + r, y];
    path.quadraticCurveTo((px + cx) / 2 - Math.cos(a - 1.5 / bumps) * r * 2.4 / bumps, (py + cy) / 2 - Math.sin(a - 1.5 / bumps) * r * 2.4 / bumps, cx, cy);
    [px, py] = [cx, cy];
  }
  path.quadraticCurveTo(x, y + r * 0.5, x - r, y);
}

/** Crowns of trees below a line "x,y ...", down to `deep` under it, and on each its cap in the light. */
function crowns(g: PrintContext, line: string, deep: number, n: number, size: number, dark: Fill, light: Fill, seed: number): void {
  const rnd = dice(seed);
  const at = points(line);
  const [first, last] = [at[0]![0], at.at(-1)![0]];
  // Row by row, each before the last.
  const rows = Math.ceil(deep / size / 1.6);
  for (let row = 0; row < rows; row++) {
    const [low, high] = [new Path2D(), new Path2D()];
    for (let i = 0; i < n / rows; i++) {
      const x = first + ((i + rnd()) * rows * (last - first)) / n;
      const s = Math.max(1, at.findIndex(([u]) => u >= x));
      const [[x0, y0], [x1, y1]] = [at[s - 1]!, at[s]!];
      const y = y0 + ((y1 - y0) * (x - x0)) / (x1 - x0) + ((row + rnd() * 0.8) / rows) * deep;
      const r = size * (0.6 + rnd() * 0.8);
      heap(low, rnd, x, y + r * 0.6, r * 1.2, 6);
      for (let j = 0; j < 3; j++) if (rnd() < 0.75) heap(high, rnd, x + (j - 1.15) * r * 0.62, y + r * (0.12 + Math.abs(j - 1) * 0.36), r * (0.3 + rnd() * 0.25), 3);
    }
    g.fillStyle = dark;
    g.fill(low);
    g.fillStyle = light;
    g.fill(high);
  }
}

/**
 * The trees along a hill's back "x,y ...": rows of [crown's size, how far below the back, how many], the crowns first in the light that
 * comes over the hill, then a little to the lower right in their own tone, so that a thin uneven rim is left of the light.
 */
function ridge(g: PrintContext, line: string, rows: readonly (readonly [size: number, down: number, dense: number])[], tone: (down: number) => Fill, rim: Fill, seed: number): void {
  const rnd = dice(seed);
  const at = points(line);
  for (const [size, down, dense] of rows) {
    const path = new Path2D();
    let s = 1;
    for (let x = at[0]![0]; x < at.at(-1)![0]; x += (size * (0.3 + rnd() ** 2 * 2.6)) / dense) {
      while (at[s]![0] < x) s++;
      const [[x0, y0], [x1, y1]] = [at[s - 1]!, at[s]!];
      const r = size * (0.4 + rnd() * 0.8);
      heap(path, rnd, x, y0 + ((y1 - y0) * (x - x0)) / (x1 - x0) + down * (0.6 + rnd() * 0.8) + r * (0.3 + rnd() * 0.5), r, 5);
    }
    g.fillStyle = rim;
    g.fill(path);
    g.translate(size * 0.12, size * 0.17);
    g.fillStyle = tone(down);
    g.fill(path);
    g.translate(size * -0.12, size * -0.17);
  }
}

function hills(k: Kit): void {
  const h = C.hill;
  // the farthest, melting in the sun's fire
  k.wash('180,475 225,455 268,442 300,442 345,452 400,475', k.linear(0, 440, 0, 470, h.burnt + 'c0', h.warm + 'c0'));
  k.wash('1262,480 1268,417! 1300,407 1330,406 1355,400 1385,392 1410,392 1430,388 1450,382 1490,380 1550,373 1550,480', k.linear(0, 380, 0, 470, h.farHaze, h.far));
  k.wash('880,480 886,441! 905,438 935,434 950,434 985,439 1000,438 1030,431 1060,426 1095,429 1130,440 1130,480', k.linear(0, 425, 0, 470, h.farHaze, h.far));
  k.wash('1270,470 1300,424 1330,418 1355,403 1386,393 1412,394 1450,402 1500,410 1550,420 1550,480', k.linear(0, 392, 0, 470, h.far, h.mid));
  k.cloud(
    '320,520 330,455 360,449 390,443 410,436 430,432 460,430 490,421 520,417 545,420 570,424 590,417 612,411 630,408 650,413 680,420 710,426 735,430 760,428 785,425 810,429 830,433 860,440 880,442 ' +
    '910,446 960,455 1000,462 1000,540 320,540',
    k.linear(330, 0, 900, 0, h.warm, h.main, h.main, h.mid), 5, 5);
  // the sun on the spurs that turn to it
  k.wash('545,421 575,424 606,413 628,409! 618,428 596,436 566,440 540,447 505,452 530,438;632,410! 650,424 676,436 700,440 674,424;400,442 440,433 490,424! 470,434 430,444 380,454 350,456', h.blush + '38');
  k.wash(
    '340,540 356,478 400,466 430,464 460,456 500,451 526,440 543,437 560,446 590,456 612,460 640,457 670,462 700,466 740,476 790,490 830,540;690,540 700,455 740,452 790,458 830,468 880,478 900,540',
    k.linear(0, 440, 0, 515, h.mid, h.main, h.mist));
  // the long back of the right range, and the fold before it
  k.cloud(
    '680,540 690,518 720,508 750,504 770,496 800,497 830,488 870,476 900,475 930,468 960,460 1000,458 1030,451 1060,440 1090,430 1125,418 1160,414 1200,406 1240,414 1290,421 1320,424 1380,432 1440,450 1440,560 820,560',
    k.linear(0, 410, 0, 530, h.near, h.near, h.deep), 6, 11);
  k.wash('1040,449 1090,432 1125,420 1160,415 1198,407! 1186,424 1150,430 1112,434 1080,446 1030,458;1204,408! 1216,424 1236,434 1226,417', h.blush + '48');
  k.wash('760,560 860,504 940,480 1000,468 1050,455 1085,441 1124,437 1150,450 1185,452 1230,441 1270,450 1330,465 1360,560', k.linear(0, 436, 0, 540, h.deep + 'd0', h.deep, h.mist));
}

const CREST = '-20,434 0,430 20,433 35,431 60,425 80,430 110,434 130,437 160,441 200,443 230,453 260,458 290,459 320,469 350,473 380,480 410,480 440,485 480,491 505,499 540,512 580,528 620,548 640,600';
const BROW = '-20,455 0,457 20,460 60,466 90,468 115,479 150,474 165,483 200,480 240,493 270,500 310,505 350,514 400,522 440,527 480,527 520,535 560,543 600,548 640,552 670,558 700,574';

function mist(k: Kit, g: PrintContext): void {
  const h = C.hill;
  for (const [x, y, r, q] of [[670, 512, 90, 0.2], [760, 540, 120, 0.22], [860, 524, 110, 0.16], [600, 505, 90, 0.16]] as const) k.glow(x, y, r, h.fog + 'c0', q);
  // the hills on the left, darker the nearer
  k.cloud('500,560 512,496 540,493 570,500 600,503 640,510 662,512 690,523 720,528 760,534 780,560', k.linear(0, 495, 0, 560, h.near, h.mist), 7, 17);
  k.billows('700,546,26 735,546,28 768,540,22 800,542,18 850,526,20 880,527,18 675,552,22', h.fogLit + '60', 3);
  for (const [x, y, r] of [[690, 552, 60], [770, 546, 70], [856, 530, 64], [905, 520, 40]] as const) k.glow(x, y, r, h.fogLit + 'c0', 0.3, -0.12);
  // Each hill's own tone is on its trees too, so that only their lit rims show; and the sun's fire over its shoulder.
  const left = k.linear(0, 0, 640, 0, h.left, h.left, h.warm, h.mid, h.near, h.near);
  k.wash(`-20,600! ${CREST}`, left);
  ridge(g, CREST.slice(8, -8), [[7, 0, 1]], () => left, k.linear(40, 0, 520, 0, h.ember + '20', h.ember + 'c0', h.rust, h.ember + '50', h.ember + '00'), 27);
  k.glow(262, 446, 190, h.burnt + 'e0', 0.34, 0.2);
}

function slope(k: Kit, g: PrintContext): void {
  const h = C.hill;
  k.wash(`-20,610! ${BROW} 700,610!`, h.wood);
  // crown before crown down the slope, dark at its foot; where the sun comes over the hill the first ones burn
  const step = (y: number): CanvasGradient => k.linear(300, 494 + y, 295, 532 + y, h.woodLit, h.wood, h.woodDeep);
  ridge(g, BROW.slice(8), [[14, 2, 1.1]], step, k.linear(90, 0, 600, 0, h.woodLit, h.rust, h.rust, h.ember, h.woodLit, h.woodHaze), 33);
  ridge(g, BROW.slice(8), [[15, 20, 0.8], [17, 42, 0.8]], step, k.linear(90, 0, 600, 0, h.woodLow, h.ember + '80', h.woodLit, h.woodHaze), 36);
  k.glow(250, 492, 150, h.rust + '58', 0.3, 0.14);
  k.glow(420, 590, 330, h.fog + '90', 0.2);
}

/** The wood on the right, from the bath's far corner to the top of the sheet's right side. */
const WOOD =
  '590,586 620,576 640,572 670,564 700,555 720,551 750,553 770,545 785,534 800,529 830,534 850,541 870,535 890,522 910,519 930,523 945,514 960,504 990,505 1010,502 1035,500 1070,508 1110,500 1130,496 1165,490 1190,487 1205,476 1240,473 ' +
  '1262,480 1300,472 1322,458 1345,460 1362,447 1385,440 1396,430 1405,421 1430,425 1446,416 1480,405 1490,384 1502,378 1512,386 1525,366 1550,360';

function wood(k: Kit, g: PrintContext): void {
  const w = C.wood;
  k.cloud(`${WOOD} 1550,610 590,610`, k.linear(900, 420, 960, 600, w.body, w.body, w.deep), 7, 29);
  crowns(g, WOOD, 26, 70, 10, w.deep, w.dim, 37);
}

function thicket(_: Kit, g: PrintContext): void {
  const w = C.wood;
  crowns(g, '640,590 800,556 960,530 1110,522 1230,500 1300,492 1420,440 1550,392', 62, 46, 16, w.deep, w.dim, 39);
  // the nearer trees, greener, and what the last light finds of them
  crowns(g, '980,560 1010,548 1050,528 1090,540 1130,570', 40, 20, 12, w.deep, w.mid, 43);
  crowns(g, '1160,550 1176,532 1200,526 1240,536', 58, 26, 12, w.deep, w.lit, 45);
  crowns(g, '1390,452 1440,436 1490,410 1550,390', 84, 26, 15, w.deep, w.mid, 47);
  crowns(g, '790,532 830,536 900,526 960,508 1035,504', 8, 12, 6, w.body, w.lit, 50);
  crowns(g, '1180,530 1200,526 1230,532', 14, 7, 7, w.dim, w.sun, 51);
}

// ---- The inn ----

function inn(k: Kit, g: PrintContext): void {
  const h = C.house;
  // the walls of both floors, their boards and posts
  k.wash('1247,505! 1400,505! 1400,546! 1247,546!', k.linear(1247, 0, 1400, 0, h.wall, h.wall, h.wallDim));
  k.wash('1238,560! 1330,560! 1330,600! 1238,600!', h.wallDim);
  k.wash('1251,514! 1268,514! 1268,536! 1251,536!;1313,514! 1328,514! 1328,536! 1313,536!;1242,566! 1258,566! 1258,600! 1242,600!', k.linear(0, 510, 0, 600, h.board, h.boardLow));
  // paper windows with a lamp behind
  const panes = (x0: number, x1: number, y0: number, y1: number, bright: number): void => {
    g.fillStyle = k.linear(x0, y0, x1, y1, h.paper, h.lamp, h.paper);
    g.fillRect(x0, y0, x1 - x0, y1 - y0);
    k.glow((x0 + x1) / 2 + 3, (y0 + y1) / 2 + 2, 13, h.lampHot + (bright ? 'ff' : '60'), 0.9);
  };
  panes(1272, 1310, 515, 536, 1);
  panes(1330.5, 1368, 515, 536, 1);
  panes(1261, 1290, 572, 591, 0);
  k.wash('1261,572! 1269.5,572! 1269.5,591! 1261,591!;1282,572! 1290,572! 1290,591! 1282,591!', h.board + '70');
  k.ink(
    '1278.5,515 1278.5,536; 1284.5,515 1284.5,536; 1297,515 1297,536; 1303.5,515 1303.5,536; 1338.5,515 1338.5,536; 1355.5,515 1355.5,536; 1272,522 1310,522; 1272,529 1310,529; 1330,522 1368,522; ' +
    '1330,529 1368,529; 1276,572 1276,591; 1261,578 1290,578; 1261,585 1290,585', h.lattice, 1.2);
  g.fillStyle = h.beam;
  g.beginPath();
  for (const [x, y, w, t] of [
    [1246, 505, 4, 41], [1268.5, 511, 3, 27], [1289.5, 512, 3, 26], [1310, 511, 3, 26], [1327.5, 511, 3, 26], [1346.5, 512, 3, 26], [1368, 511, 3, 30], [1247, 536, 150, 2.4], [1247, 511.5, 150, 2.6],
    [1237, 560, 3.4, 40], [1258, 563, 3, 40], [1269.5, 570, 1.8, 24], [1280.6, 570, 1.8, 24], [1290, 563, 3, 40], [1256, 569, 36, 2.4],
  ] as const) g.rect(x, y, w, t);
  g.fill();
  k.ink('1250,540 1300,539.5 1390,540', h.rail, 2);
  // shade under the eaves
  k.wash('1225,505! 1420,503! 1420,509 1300,510 1247,510!', h.night + 'c0');
  k.wash('1214,561! 1350,560! 1340,566 1238,567!', h.night + 'c0');
  k.ink('1240,508 1243,515 1249,518; 1228,563 1232,568 1239,569', h.night, 2.4);
  roof(k, g, '1277,477! 1262,487 1241,495 1219,501! 1220,505.5! 1300,505 1386,505! 1440,503! 1424,484 1411,473!', [1278, 1412, 479], [1229, 1398, 504], 27);
  roof(k, g, '1250,543! 1231,552 1208,557.5! 1209,562! 1290,561.5 1356,561! 1366,543!', [1251, 1366, 545], [1217, 1348, 560], 23);
  // the ridge: a pale line over dark tiles, a knob at each end
  k.wash('1274,470! 1413,469! 1418,478! 1277,479!', h.night);
  k.ink('1278,470.5 1340,471 1411,470; 1280,475.5 1340,476.5 1410,475.5', h.tileLit, 1.7);
  k.wash('1273,480! 1274.5,471 1279,467.6 1283,470.5 1283,480!;1408,471! 1411.5,467 1415,471 1424,481 1418,482 1410,477!', h.night);
  k.ink('1274,479 1275,471 1279,468 1283,470.6; 1409,470.6 1412,467.6 1416,472 1424,481', h.edge, 1.3);
  k.ink('1276,480 1262,488 1241,496 1218,501.5; 1249,543.5 1231,552.5 1207,558; 1219,501 1219,505.5 1230,506', h.edge, 2);
}

/** A tiled roof: its outline, and rows of round tiles from ridge to eaves, each with its light and its gap. */
function roof(k: Kit, g: PrintContext, s: string, [a, b, top]: readonly [number, number, number], [u, v, foot]: readonly [number, number, number], n: number): void {
  const h = C.house;
  k.wash(s, k.linear(0, top - 6, 0, foot, h.tile, h.tileLow));
  k.within(s, () => {
    for (const [colour, d, w, every] of [[h.night, 2.6, 1.5, 1], [h.tileLit, 0, 1.3, 1], [h.edge + 'b0', 0.4, 1.1, 5]] as const) {
      g.fillStyle = colour;
      g.beginPath();
      for (let i = every >> 1; i < n * (every > 1 ? 0.6 : 1); i += every) {
        const [x0, x1] = [a + ((b - a) * i) / (n - 1) + d, u + ((v - u) * i) / (n - 1) + d];
        const [mx, my] = [x0 * 0.45 + x1 * 0.55, top * 0.5 + foot * 0.5];
        g.moveTo(x0, top);
        g.quadraticCurveTo(mx, my, x1, foot);
        g.lineTo(x1 + w, foot);
        g.quadraticCurveTo(mx + w, my, x0 + w * 0.7, top);
      }
      g.fill();
    }
    // the laps of the tiles
    g.fillStyle = h.night + '60';
    for (let y = top + 5; y < foot; y += 5) g.fillRect(u - 12, y, v - u + 80, 1.1);
  });
  k.ink(`${u - 8},${foot + 1} ${(u + v) / 2},${foot + 1.4} ${v},${foot + 1}`, h.night, 2.2);
}

// ---- Leaves ----

/** Leaves strewn over a bush, "x,y,r ..." its lobes: feet towards the middle of each, tips out and hanging, the first in the shade. */
function foliage(g: PrintContext, lobes: string, n: number, long: number, inks: readonly (readonly [lit: string, shade: string])[], seed: number): void {
  const rnd = dice(seed);
  const all = points(lobes);
  inks.forEach(([lit, shade], layer) => {
    const out: string[] = [];
    for (const [x, y, r] of all) for (let i = n * (0.3 * (inks.length - 1 - layer)); i < n; i++) {
      const a = rnd() * 6.3;
      const d = Math.sqrt(rnd()) * r * (1 - layer * 0.14);
      const [px, py] = [x + Math.cos(a) * d, y + Math.sin(a) * d * 0.85 - layer * r * 0.16];
      const turn = Math.atan2(Math.sin(a) * 0.7 + 0.55, Math.cos(a)) + (rnd() - 0.5) * 0.7;
      const l = long * (0.65 + rnd() * 0.6);
      out.push(`${px},${py} ${px + Math.cos(turn) * l},${py + Math.sin(turn) * l},${l * (0.2 + rnd() * 0.08)}`);
    }
    blades(g, out.join(';'), lit, shade);
  });
}

function bush(k: Kit, g: PrintContext): void {
  const l = C.leaf;
  // the low shrubs under the inn's wall
  k.wash('1296,600 1306,580 1324,568 1340,552 1372,540 1400,552 1420,540 1440,520 1460,500 1500,505 1550,480 1550,660 1484,660 1420,604', l.wood);
  foliage(g, '1318,588,16 1345,572,22 1372,560,24 1385,588,24 1410,572,22', 7, 19, [[l.dim, l.wood], [l.mid, l.wood]], 81);
  foliage(g, '1424,530,22 1450,510,24 1484,510,24 1520,500,24 1500,540,26 1530,545,24 1506,584,26 1532,610,28 1500,625,18 1440,548,22 1470,545,20', 7, 24, [[l.body, l.deep], [l.dim, l.dark], [l.mid, l.body]], 83);
}

function shoots(k: Kit, g: PrintContext): void {
  const l = C.leaf;
  // the young shoots over the roof and by the lantern, in the light
  k.ink('1467,520 1461,500 1456,480 1455,466; 1424,545 1412,536 1405,526 1396,515; 1520,575 1512,558 1503,540 1498,522 1492,512', l.twig, 2.6);
  blades(g,
    '1372,548 1358,556,3.6;1376,556 1362,566,4;1390,560 1374,558,4;1400,560 1386,568,4.4;1398,574 1384,586,4.2;1380,574 1360,576,4;1384,582 1362,588,3.6;1345,556 1336,550,4;1350,552 1340,562,3.6;1330,574 1316,578,4;' +
    '1400,545 1378,552,4;1412,548 1394,541,4.6;1430,505 1414,512,4;1436,512 1424,520,4;1530,560 1514,546,5;1536,525 1518,528,4.6;1530,540 1512,545,5;1480,540 1466,538,4;1500,498 1488,496,3',
    l.lit, l.mid, l.body);
  blades(g,
    '1455,468 1459,453,3.5;1455,470 1434,464,3.4;1455,478 1422,482,4;1456,474 1487,470,3.6;1458,484 1488,484,3;1459,490 1450,489,4.5;1396,512 1388,494,3.4;1396,514 1364,512,3.6;1394,512 1371,500,3;1400,512 1411,506,3.6;' +
    '1405,526 1390,530,3.5;1500,520 1476,517,3.4;1498,514 1488,503,3;1500,520 1512,510,3;1505,538 1488,543,5;1511,552 1500,548,2.6;1513,560 1467,562,7;1516,572 1487,570,6;1520,578 1503,583,5;' +
    '1520,592 1478,594,6;1522,600 1482,612,5;1524,598 1536,586,4;1521,560 1540,552,5',
    l.sun, l.lit, l.body);
  k.glow(1482, 620, 60, C.lantern.pane + '50', 0.9);
}

function plants(k: Kit, g: PrintContext): void {
  const l = C.leaf;
  k.wash('-12,600 -12,490 10,484 30,500 50,508 66,520 100,528 150,545 186,560 210,570 216,592', l.dark);
  k.wash('310,592 330,576 360,568 400,566 440,574 450,592;985,596 1010,582 1050,576 1080,586 1090,596', l.deep);
  foliage(g, '12,512,22 36,535,24 10,560,24 48,566,24 82,574,22 60,540,16 112,562,18 118,582,16 150,575,18 178,582,16 200,574,14', 6, 29, [[l.body, l.deep], [l.dim, l.deep]], 85);
  foliage(g, '330,580,14 360,574,16 390,572,16 420,574,16 442,582,8 1010,584,12 1040,580,14 1070,584,12', 9, 12, [[l.mid, l.deep], [l.lit, l.mid]], 87);
}

function garden(k: Kit, g: PrintContext): void {
  const l = C.leaf;
  k.ink('17,538 28,515 36,492 42,472; 198,592 201,565 202,547; 405,585 411,560 415,543; 367,585 361,562 357,552; 1047,592 1047,570 1047,552', l.twig, 2.6);
  // broad leaves in front, folded along the rib
  blades(g,
    '82,560 84,584,10;64,552 30,560,8;28,535 26,554,6;108,540 90,543,8;150,558 173,582,8;120,572 95,574,8;146,564 138,584,7;18,512 -2,508,8;30,506 52,512,7;60,532 38,540,6;20,535 2,540,9;' +
    '60,524 42,520,5;16,556 -6,562,8;108,592 92,580,6;52,580 44,562,6;196,590 178,574,6', l.mid, l.body, l.deep);
  blades(g, '126,552 106,556,7;30,528 56,542,4;10,492 30,500,5;4,478 14,492,5;36,498 54,506,5;52,504 72,505,5;74,506 86,500,3;78,508 92,511,3;42,520 58,532,4;62,518 72,514,3;14,488 20,478,4;136,524 146,521,4;172,582 160,566,4', l.sun, l.lit, l.mid);
  blades(g,
    '42,474 30,459,4;41,481 31,468,3.6;43,473 71,473,5.4;44,477 63,486,4;38,487 25,485,3.4;203,550 194,533,4;202,550 184,546,3;204,549 228,541,4.4;204,552 222,556,4;200,562 180,556,3.4;201,568 223,568,4.2;' +
    '200,575 215,578,3.4;203,582 214,587,3;215,586 236,578,3;357,556 349,542,3;358,556 361,541,3;356,558 343,554,2.6;359,558 374,553,3;414,553 402,539,3.4;415,549 429,536,3.6;414,556 400,548,2.8;415,554 430,549,3;1047,556 1052,540,3.4;' +
    '1047,560 1029,557,3.2;1048,562 1071,558,3.6;1047,568 1036,573,2.6;1048,570 1066,568,2.6;318,580 308,572,2.4;324,576 324,566,2.4;330,576 340,568,2.4;436,580 444,570,2.4;440,584 454,577,2.4;1004,584 994,576,2.6;1008,582 1008,570,2.4',
    l.sun, l.lit, l.body);
}

/** A hydrangea's head: florets of four petals packed in a dome, blue in its shade and rose where the sun falls on it. */
function hydrangea(_: Kit, g: PrintContext): void {
  const f = C.flower;
  const rnd = dice(41);
  const [deep, blue, violet, pale, sunny, eyes] = [0, 0, 0, 0, 0, 0].map(() => new Path2D()) as [Path2D, Path2D, Path2D, Path2D, Path2D, Path2D];
  for (const [x, y, rx, ry, light] of [[79, 523, 19, 14, 0.4], [103, 511, 11, 11, 0.45], [122, 512, 16, 15, 0.75], [143, 541, 15.5, 16, 0.55], [167, 541, 17, 18, 0.8], [128, 568, 12, 12, 0.05], [190, 569, 10, 9, 0.35], [79, 549, 6, 6, 0.3], [104, 534, 6, 4, 0.7]] as const) {
    deep.moveTo(x + rx, y);
    deep.ellipse(x, y, rx, ry, 0, 0, 7);
    const n = Math.round((rx * ry) / 6.4);
    for (let i = 0; i < n; i++) {
      // Evenly over the disc, by the golden angle.
      const r = Math.sqrt((i + 0.5) / n);
      const [a, b] = [Math.cos(i * 2.4) * r, Math.sin(i * 2.4) * r];
      const sun = a * 0.45 - b * 0.95 + (rnd() - 0.5) * 0.7 + light - 0.45;
      const path = sun > 0.85 ? sunny : sun > 0.4 ? pale : sun > -0.15 ? violet : blue;
      const [cx, cy, q, turn] = [x + a * rx, y + b * ry, 1.95 + rnd() * 0.6, rnd() * 1.6];
      for (let j = 0; j < 4; j++) {
        const [px, py] = [cx + Math.cos(turn + j * 1.57) * q, cy + Math.sin(turn + j * 1.57) * q * 0.85];
        path.moveTo(px + q, py);
        path.lineTo(px, py + q);
        path.lineTo(px - q, py);
        path.lineTo(px, py - q);
      }
      eyes.rect(cx - 0.5, cy - 0.5, 1, 1);
    }
  }
  for (const [path, colour] of [[deep, f.deep], [blue, f.blue], [violet, f.violet], [pale, f.pale], [sunny, f.sun], [eyes, f.eye]] as const) {
    g.fillStyle = colour;
    g.fill(path);
  }
}

// ---- The bath ----

function water(k: Kit, g: PrintContext): void {
  const w = C.water;
  k.wash('-10,624! 1474,624! 1490,664! 1546,664! 1546,1034! -10,1034!', k.linear(0, 620, 0, 1024, w.far, w.back, w.mid, w.body, w.low, w.low));
  k.glow(330, 690, 420, w.warm + 'b0', 0.3);
  // the stones' feet in it, then its long ripples
  g.fillStyle = k.linear(0, 626, 0, 668, w.dark + 'd0', w.dark + '00');
  g.fillRect(130, 626, 1190, 42);
  strew(g, '900,644,640 960,760,560', w.dark + '60', 44, 64, 2.6, 3);
  strew(g, '960,644,560 1000,780,500', w.light + '40', 40, 60, 1.8, 5);
  strew(g, '880,770,620 860,1000,620', w.light + '20', 34, 120, 3.4, 8);
  strew(g, '880,770,620 860,1000,620', w.dark + '30', 34, 130, 4, 12);
}

function sunset(k: Kit, g: PrintContext): void {
  const w = C.water;
  k.glow(320, 706, 230, w.rose + 'd0', 0.3);
  // They fade towards the words.
  const fade = (ink: string): Fill => k.linear(400, 0, 530, 0, ink, ink.slice(0, 7) + '00');
  strew(g, '300,650,130 330,690,210 350,730,240 350,770,230 340,830,190', fade(w.rose + 'b8'), 100, 54, 3.4, 91);
  strew(g, '280,655,90 300,690,170 330,735,200 310,780,150', fade(w.coral + 'd8'), 84, 44, 3, 92);
  strew(g, '300,660,150 330,700,220 350,750,240 340,810,190', w.shadow + '80', 40, 44, 2.6, 93);
  k.glow(256, 690, 78, w.coral + 'e0', 0.9);
  strew(g, '256,655,56 256,700,74 256,750,68 256,815,44', w.amber, 90, 26, 2.4, 94);
  // the sun's own path, bar after bar
  tones(k, [SUN.gold, w.gold], [SUN.hot, w.hot]);
}

function gleams(k: Kit, g: PrintContext): void {
  const w = C.water;
  // the lantern's, and the lit stones'
  k.glow(1446, 730, 80, w.coral + '50', 1);
  strew(g, '1446,704,20 1446,724,22 1446,744,24 1446,780,16 1446,826,12', w.amber, 74, 21, 2.7, 95);
  strew(g, '1446,706,14 1446,722,18 1446,742,18 1446,766,12', w.gold, 50, 17, 2.2, 94);
  strew(g, '1446,712,10 1446,732,13 1446,748,10', w.hot, 20, 13, 1.8, 96);
  strew(g, '1374,684,14 1376,710,14 1378,780,12', w.amber + 'c0', 26, 12, 1.7, 97);
  strew(g, '1310,656,14 1316,690,14', w.amber + '90', 14, 11, 1.5, 98);
  for (const [x, y] of [[420, 640], [628, 640], [760, 641], [878, 642], [1062, 646], [1160, 652]] as const) {
    strew(g, `${x},${y},16 ${x + 4},${y + 22},16`, w.rose + 'a0', 12, 14, 1.6, x);
    strew(g, `${x + 60},${y - 6},60 ${x + 60},${y + 14},60`, w.shadow + '70', 12, 34, 2, x + 1);
  }
  strew(g, '1230,690,60 1280,700,60', w.amber + '50', 14, 22, 1.4, 99);
}

// ---- Stones ----

/** The stones round the bath, the far ones first. */
const ROUND = [
  '222,589 245,583 265,581 285,584 302,592 292,601 282,613 262,608 246,597',
  '150,592 175,589 210,588 235,592 250,598 262,606 280,620 278,630! 213,631! 200,606',
  '84,598 100,592 125,589 150,592 175,598 195,606 206,616 212,628 215,637! 195,641 160,644 122,645 100,640',
  '-12,570 10,571 35,575 60,583 78,595 92,608 101,617! 112,625 121,641 126,657 129,669! 110,674 75,679 40,682 -12,688',
  '-12,642 3,647 12,656 19,670 23,684! -12,688',
  '284,616 290,604 300,594 318,587 340,585 365,587 385,594 398,604 406,616 407,627 380,630 340,631 300,630 287,627',
  '404,607 412,600 430,592 448,585 475,581 510,581 545,583 580,586 595,592 606,601 613,611 612,622 600,626 560,628 500,629 440,628 415,624',
  '614,612 620,603 634,594 650,588 676,586 700,587 720,593 732,601 739,610 736,622 728,627 690,628 650,628 616,625',
  '739,608 752,601 775,595 795,591 812,594 828,599 843,608 854,616 852,625 810,626 770,627 748,625',
  '854,622 861,611 870,603 885,597 905,591 925,590 945,593 962,599 974,608 970,627 920,628 880,627 860,626',
  '972,604 985,598 1008,595 1030,598 1046,606 1044,622 1038,630 1005,629 975,626',
  '1043,627 1048,614 1058,603 1072,592 1095,586 1115,583 1145,584 1162,587 1174,594 1184,602 1172,612 1146,635 1100,633 1060,631',
  '1145,634 1150,622 1158,612 1175,604 1190,599 1215,592 1245,589 1275,590 1303,594 1322,602 1326,612 1310,628 1303,643 1260,642 1200,639 1160,636',
  '1303,646 1308,632 1318,617 1335,605 1355,597 1380,593 1415,594 1500,620 1508,640 1420,655 1370,655 1330,651',
  '1360,673 1367,662 1378,650 1395,644 1430,642 1480,642 1500,650 1480,683 1420,681 1385,677',
  '1442,690 1450,676 1463,662 1480,650 1500,642 1525,637 1550,636 1550,706 1520,703 1480,698 1460,695',
];

function wall(k: Kit): void {
  const s = C.stone;
  // the plank behind, sunlit along its edge
  k.wash('120,590! 1440,592! 1440,632! 120,632!', C.water.dark);
  k.wash('120,589! 700,590 1440,593! 1440,604! 120,601!', k.linear(200, 0, 1300, 0, s.plank, s.plank, s.plankDim, s.plankDim));
  k.ink('120,590 400,590.5 760,591 1100,593; 460,596 620,597 790,597', s.amber + 'a0', 2);
}

/** A stone's crest: its outline from the left foot over the top, till it has come down half way. */
function crest(stone: string): readonly [x: number, y: number, w: number][] {
  const at = points(stone.replaceAll('!', ''));
  const ys = at.map(([, y]) => y);
  const half = Math.min(...ys) * 0.45 + Math.max(...ys) * 0.55;
  // One that is cut by the sheet's side has no right half.
  const end = at.findIndex(([x, y], i) => i > 2 && y > half && y > at[i - 1]![1] && x > at[i - 1]![0]);
  return at.slice(0, end < 0 ? at.findIndex(([x], i) => i > 2 && x <= at[i - 1]![0]) : end + 1);
}

/**
 * Stones with the low sun behind their left shoulder. Each turns from a warm top over a cool middle to a dark foot; its grain lies the way
 * the crest above it does, small and close where the light rakes it, broad and faint in the shade; and the light breaks up into streaks.
 */
function boulders(k: Kit, g: PrintContext, stones: readonly string[], size: number, seed: number): void {
  const s = C.stone;
  const rnd = dice(seed);
  const [sides, shoulders]: [string[], string[]] = [[], []];
  const [shade, pale, amber, gold] = [0, 0, 0, 0].map(() => new Path2D()) as [Path2D, Path2D, Path2D, Path2D];
  const crests = stones.map(crest);
  stones.forEach((stone, nth) => {
    const at = crests[nth]!;
    const [left, right] = [at[0]![0], at.at(-1)![0]];
    const top = Math.min(...at.map(([, y]) => y));
    const foot = Math.max(...points(stone.replaceAll('!', '')).map(([, y]) => y));
    const deep = foot - top;
    const middle = (left + right) / 2;
    k.wash(stone, k.linear(middle - deep * 0.35, top - deep * 0.05, middle + deep * 0.35, foot, s.warm, s.stone, s.steel, s.dark, s.night), s.ink, size * 0.18);
    /** The place under the crest at t, 0 to 1 along it, d of the way to the foot; and how the stone lies there. */
    const on = (t: number, d: number): readonly [x: number, y: number, turn: number] => {
      const i = Math.min(at.length - 2, Math.floor(t * (at.length - 1)));
      const f = t * (at.length - 1) - i;
      const [[x0, y0], [x1, y1]] = [at[i]!, at[i + 1]!];
      const x = x0 + (x1 - x0) * f;
      const y = y0 + (y1 - y0) * f;
      // The water's line rises to the left foot, where the sheet's side does not cut it off.
      const low = left < 0 ? foot : at[0]![1] + (foot - at[0]![1]) * Math.min(1, t * 1.5);
      return [x + (middle - x) * d * 0.3, y + (low - y) * d, Math.atan2(y1 - y0, x1 - x0) * (1 - d * 0.5)];
    };
    /** How much a place that lies so looks to the sun. */
    const facing = (turn: number): number => 0.75 * Math.cos(turn) - 0.7 * Math.sin(turn);
    // the side that has turned from the sky, and the shoulder the sun rakes, their edges broken in steps
    let [side, shoulder] = ['', ''];
    for (let t = 0.02; t < 1; t += (size / (right - left)) * (0.7 + rnd() * 1.8)) {
      const [x, y, turn] = on(t, 0.34 + rnd() * 0.24);
      side += `${x},${y}! `;
      const [u, v] = on(t, 0.05 + Math.max(0, facing(turn)) * (0.4 + rnd() * 0.6) * 0.22);
      shoulder = `${u},${v}! ${shoulder}`;
    }
    sides.push(`${side}${on(1, 0.95).slice(0, 2)}! ${middle},${foot - 1}! ${on(0, 0.95).slice(0, 2)}!`);
    shoulders.push(at.map(([x, y]) => `${x},${y} `).join('') + shoulder.trim());
    for (let n = ((right - left) * (deep * 0.7 + size * 0.8)) / size ** 2; n > 0; n--) {
      const d = 0.03 + rnd() ** 2.2 * 0.85;
      const [x, y, turn] = on(0.02 + rnd() * 0.96, d);
      const sun = facing(turn) * (1 - d * 1.15) + (rnd() - 0.5) * 0.7;
      const lit = sun > 0.58;
      const path = sun > 0.78 ? gold : lit ? amber : sun > 0.18 ? pale : shade;
      const l = size * (lit ? 0.25 + rnd() * 0.6 : 0.3 + d * 0.8 + rnd() * 0.5);
      // What would not show at the size it hangs is left out.
      if (l < 5) continue;
      const w = l * (lit ? 0.18 + rnd() * 0.2 : 0.3 + rnd() * 0.3);
      const a = turn + (rnd() - 0.5) * (lit ? 0.6 : 1);
      const [c, e] = [Math.cos(a), Math.sin(a)];
      const [p, q] = [(rnd() - 0.5) * l * 1.3, (rnd() - 0.5) * l * 1.3];
      const v = w * rnd();
      path.moveTo(x - l * c, y - l * e);
      path.lineTo(x - p * c + w * e, y - p * e - w * c);
      path.lineTo(x + l * c, y + l * e);
      path.lineTo(x + q * c - v * e, y + q * e + v * c);
    }
  });
  k.wash(sides.join(';'), s.night + '78');
  k.wash(shoulders.join(';'), s.rust + 'b0');
  for (const [path, ink] of [[shade, s.night + '80'], [pale, s.pale + '58'], [amber, s.amber], [gold, s.gold]] as const) {
    g.fillStyle = ink;
    g.fill(path);
  }
  // the edge the sun burns along the crests, dying away on their right
  const edges = crests.map((at) => at.slice(0, Math.ceil(at.length * 0.86)).map(([x, y]) => `${x},${y}`).join(' '));
  k.ink(edges.join(';'), s.gold + 'e8', size * 0.24);
}

const rim = (k: Kit, g: PrintContext): void => boulders(k, g, ROUND.slice(0, 9), 12, 101);
const rimRight = (k: Kit, g: PrintContext): void => boulders(k, g, ROUND.slice(9), 12, 102);

function edge(k: Kit): void {
  // the lantern's light on the stones by it
  k.glow(1440, 625, 90, C.lantern.pane + '58', 0.7);
  // where the water touches them
  k.ink(
    '0,688 60,682 108,675 130,669; 122,645 170,644 198,641 216,637; 213,631 250,631 280,631 340,632 407,627; 413,625 440,628 500,629 560,629 612,624; 616,626 650,629 700,629 735,625; 748,626 800,627 852,626; ' +
    '855,626 880,629 930,629 972,627 1005,630 1040,631; 1043,628 1062,632 1100,634 1146,636; 1143,635 1200,640 1260,643 1304,643; 1303,646 1330,652 1372,656; 1359,673 1385,678 1420,682 1446,683; 1441,690 1462,697 1500,702 1540,707',
    C.water.edge + 'c0', 1.8);
}

function lantern(k: Kit, g: PrintContext): void {
  const l = C.lantern;
  k.wash('1406,646 1440,650 1486,646 1500,650 1460,658 1412,654', C.stone.ink + 'a0');
  // feet and foot board
  k.wash('1409,642! 1421,643! 1419,649! 1410,649!;1443,645! 1457,645! 1455,652.5! 1444,652.5!;1470,644! 1484,642! 1484,648! 1472,649!', l.dark, l.ink, 0.9);
  k.wash('1410,637.5! 1452,641! 1483,636! 1484,643! 1452,648! 1409,644!', k.linear(1410, 0, 1484, 0, l.wood, l.lit, l.wood, l.dark), l.ink, 1);
  k.ink('1411,638.5 1430,640.5 1452,642.5 1470,640 1483,637.5', l.edge, 1.4);
  // the body, its paper glowing
  k.wash('1416.5,574! 1479,574! 1479,637! 1452,640! 1416.5,637!', l.wood, l.ink, 1.1);
  const PAPER = '1420.6,581! 1450,581.6! 1450,634.6! 1420.6,632.6!;1453.6,581.6! 1473.8,581! 1473.8,632! 1453.6,634.4!';
  k.wash(PAPER, k.linear(0, 580, 0, 634, l.paneTop, l.pane, l.paneHot, l.pane, l.paneLow));
  k.within(PAPER, () => {
    k.glow(1444, 609, 24, l.hot, 1.1);
    k.glow(1457, 608, 13, l.hot + 'c0', 1.3);
    k.ink('1426,582 1426,632; 1430.6,582 1430.6,632; 1440,582 1440,633; 1457,582 1457,632; 1468,582 1468,632', l.paneTop + '60', 1.6);
  });
  // bars and posts
  k.wash('1431.6,580! 1434.8,580! 1434.8,636! 1431.6,636!;1461.2,580! 1463.8,580! 1463.8,634! 1461.2,634!', l.dark);
  k.ink('1419,597.4 1436,598.6 1451,599.4; 1453,599.4 1464,598.6 1475,597.8; 1419,616.8 1436,618 1451,619; 1453,619 1464,617.8 1475,616.8', l.bar, 2.6);
  k.wash('1449.2,576! 1454.2,576! 1454.2,640! 1449.2,640!', k.linear(1449, 0, 1454, 0, l.lit, l.wood, l.dark), l.ink, 0.7);
  k.wash('1416.6,575! 1420.8,575! 1420.8,637! 1416.6,637!', k.linear(1416, 0, 1421, 0, l.edge, l.lit, l.dark));
  k.wash('1474.4,575! 1479,575! 1479,636! 1474.4,637!', k.linear(1474, 0, 1479, 0, l.dark, l.wood));
  // the roof: two slopes, the bright one to the sunset, and its cap
  k.wash('1404,570! 1436,562.6 1457,562.6 1490,571! 1490,574! 1455,575.6 1404.6,573.6!', l.dark, l.ink, 1);
  k.wash('1405,570! 1436,562.8! 1447,562.8! 1454,572.4! 1405,571.6!', k.linear(1405, 0, 1452, 0, l.roofLit, l.roof, l.roof));
  k.wash('1447,562.8! 1457,563! 1489,571! 1454,572.4!', k.linear(1450, 0, 1488, 0, l.roof, l.roofDim));
  k.ink('1447,563 1451,567 1454.4,572.6; 1405,571.4 1430,572.6 1453,573', l.edge, 1.6);
  k.wash('1435.6,563! 1439,558.4 1456,557.8 1458.4,560.4 1455,563.4!', k.linear(0, 557, 0, 564, l.roofLit, l.dark), l.ink, 0.8);
  k.glow(1447, 608, 62, l.pane + '48');
  g.fillStyle = l.ink + '60';
  g.fillRect(1417, 574, 62, 2.4);
}

/** Steam rising from the water in curls "x,y,r ..." from the foot up: soft breaths drawn out the way the curl goes, denser below, and two faint strands that keep it together. */
function vapour(k: Kit): void {
  const rnd = dice(53);
  for (const line of [
    '40,694,20 62,664,32 50,634,32 76,604,26 108,586,22 118,560,12', '96,800,16 122,770,26 110,738,30 92,712,24 112,684,20 142,662,10',
    '462,648,20 498,616,34 488,584,36 516,554,30 556,534,24 566,504,12', '1084,644,14 1112,614,24 1104,584,26 1124,556,22 1152,538,18 1158,512,9',
    '1350,1004,18 1378,968,34 1362,930,34 1384,898,26 1420,878,20 1424,850,10', '1484,922,14 1516,884,26 1506,848,32 1526,816,24 1550,796,18 1554,770,9',
  ]) {
    const at = points(line);
    at.slice(1).forEach(([u, v, q], i) => {
      const [x, y, r] = at[i]!;
      const turn = Math.atan2(v - y, u - x);
      for (const t of [0.1, 0.6]) {
        const off = (rnd() - 0.5) * r;
        k.glow(x + (u - x) * t + off, y + (v - y) * t, (r + (q - r) * t) * (1.1 + rnd() * 0.7), C.steam + Math.round(84 - i * 9).toString(16), 0.5 + rnd() * 0.25, turn + (rnd() - 0.5) * 0.7);
      }
    });
    for (const [side, ink] of [[-0.45, '16'], [0.5, '14']] as const) {
      k.ink(at.map(([x, y, r], i) => `${x + side * r * (0.2 + i * 0.22)},${y - i * side * 5}`).join(' '), C.steam + ink, 12);
    }
  }
}

const FRONT = [
  '-12,700 5,706 30,716 50,731 68,752 82,775 92,793 95,805 95,840 -12,840',
  '686,1010 715,1010 740,1016 772,1036 690,1040',
  '451,986 470,973 495,965 530,963 565,962 600,965 630,975 660,990 680,1003 695,1020 708,1040 448,1040',
  '-12,908 10,910 30,915 240,890 290,889 330,899 370,913 400,930 425,952 443,980 455,1010 460,1040 -12,1040',
  '848,1040 885,1015 910,1008 945,1004 985,1007 1020,1007 1045,1014 1068,1024 1084,1040',
  '1184,1040 1200,1012 1215,1002 1240,995 1260,984 1280,975 1300,971 1322,970 1346,976 1354,1040',
  '1317,1040 1332,1005 1345,980 1360,955 1378,937 1400,925 1430,916 1455,912 1490,910 1520,913 1550,912 1550,1040',
];

const near = (k: Kit, g: PrintContext): void => boulders(k, g, FRONT.slice(0, 4), 14, 103);

function nearRight(k: Kit, g: PrintContext): void {
  boulders(k, g, FRONT.slice(4, 6), 14, 104);
  boulders(k, g, FRONT.slice(6), 14, 108);
}

function nearLight(k: Kit, g: PrintContext): void {
  const s = C.stone;
  // the bucket's shade; cracks, and moss in the hollows
  k.glow(110, 985, 210, s.night + 'd0', 0.24);
  k.glows('430,990,34 20,1010,40 1500,1000,46 1330,1010,16 60,780,24', s.moss + 'b0');
  k.ink(
    '300,986! 322,972! 352,954! 384,946! 412,962; 352,954! 346,984! 362,1004! 360,1032; 130,986! 168,994! 196,1012! 256,1008; 24,742! 42,756! 46,792; ' +
    '1424,1032 1432,1004! 1452,984! 1478,972! 1536,964; 1452,984! 1460,1006! 1452,1026; 1372,966! 1396,970! 1420,952! 1500,958',
    s.ink + 'c0', 2.4);
  // the pool of sun beside the cloth, and what sparkles in it
  k.glow(286, 928, 78, s.amber + '98', 0.55, 0.2);
  strew(g, '256,896,8 292,904,16 330,926,26 296,950,24 256,968,8', s.amber, 70, 9, 2.8, 105);
  strew(g, '256,896,6 290,902,14 326,918,20 290,942,20 256,960,8', s.gold, 60, 7, 2.4, 106);
  strew(g, '258,900,6 290,908,14 268,936,14', s.hot, 26, 5, 2, 107);
}

// ---- The bucket and the cloth ----

const MOUTH = '24,832 30,822 48,815 80,809 130,806.6 180,810 214,817 232,825 236,832 228,841 205,849 170,854.6 128,856.4 85,853.6 48,846 30,839';
const STAVES = '12,834! 24,846 50,855 85,861 130,863 175,861 212,855 238,845 246,834! 246,870 244,918 242,934! 226,948 196,959 160,965 125,967 90,965 58,958 32,949 17,938! 13,890';

function bucket(k: Kit): void {
  const b = C.bucket;
  k.wash('12,940 60,966 130,976 200,968 250,940 270,945 240,972 180,985 100,986 30,975 -6,955', C.stone.ink + 'b0');
  // inside: the far staves in warm shade
  k.wash('12,833 18,820 42,811 80,805 130,802.6 185,806 222,814 242,824 247,833 238,846 210,856 170,862 128,864 84,861 46,854 20,844', k.linear(12, 0, 246, 0, b.rim, b.rimLit, b.rimLit, b.rim), b.ink, 1.8);
  k.wash(MOUTH, k.linear(24, 0, 236, 0, b.inner, b.innerLit, b.inner, b.innerDeep), b.line, 1.3);
  k.within(MOUTH, () => {
    k.ink('40,812 39,850; 58,808 57,856; 72,806 72,858; 88,804 88,858; 106,804 106,858; 124,802 124,858; 142,802 142,858; 158,804 158,858; 184,806 184,858; 200,808 200,850; 214,812 214,850', b.line + '90', 1.4);
    k.ink('80,853 110,849 140,849 170,852', b.line, 1.6);
    k.wash('22,834 40,846 85,856 130,859 180,856 160,846 120,846 70,842 40,832', b.innerDeep + '70');
  });
  k.ink('24,832 30,822 48,814.6 80,808.6 130,806 180,809.4 214,816.6 233,825', b.line, 1.4);
}

function staves(k: Kit): void {
  const b = C.bucket;
  k.wash(STAVES, k.linear(12, 0, 246, 0, b.edge, b.lit, b.wood, b.wood, b.deep, b.deep, b.dark), b.ink, 1.8);
  k.within(STAVES, () => {
    // the grain, then the joints between the staves
    const rnd = dice(61);
    let [pale, dark] = ['', ''];
    for (let i = 0; i < 40; i++) {
      const x = 16 + rnd() * 226;
      const y = 862 + rnd() * 84;
      const l = 10 + rnd() * 26;
      const line = `;${x},${y} ${x + (rnd() - 0.5) * 1.4},${y + l}`;
      if (rnd() < 0.5) pale += line;
      else dark += line;
    }
    k.ink(pale.slice(1), b.lit + '90', 1.3);
    k.ink(dark.slice(1), b.deep + 'a0', 1.3);
    k.ink('41,852 42,900 44,956; 81,860 81,910 82,964; 123,863 123,910 123,968; 147,863 147,910 147,966', b.line, 1.7);
    k.ink('43,853 44,900 46,956; 83,861 83,910 84,964; 125,864 125,910 125,968', b.lit + 'c0', 1.3);
  });
  // the hoops, a gleam along each
  for (const [hoop, gleam] of [
    ['12,879! 30,892 60,902 100,908 140,909.6 175,908 210,903 245,892! 245,901! 210,912 175,917 140,919 100,917.6 60,911.6 30,902 12,889!', '16,884 40,898 75,906.5 115,911.5 150,912 180,910.6'],
    ['15,923! 32,935 60,945 100,952 135,953.6 175,951.6 210,944 243,929! 242,937.6! 210,952 175,960 135,962.4 100,961 60,954 32,944 16,933!', '19,929 40,941 75,950 115,955.5 150,956 185,952 225,940'],
  ] as const) {
    k.wash(hoop, k.linear(12, 0, 246, 0, b.hoop, b.hoopLit, b.hoop, b.hoop, b.hoopDark), b.ink, 1.5);
    k.ink(gleam, b.hoopGleam, 2);
  }
  k.ink('12.6,834 24,846.4 50,855.4 85,861.4 130,863.4 175,861.4', b.rimGleam, 1.7);
  k.ink('13,834 14,880; 15,892 17,924', b.rimGleam, 1.8);
}

const CLOTH =
  '134,855! 138,848 146,842 158,839.6 176,836.6 196,832 212,827.4 222,826.4 232,830 241,838 247,850 250,866 254,884 259,900 263,913 262.6,919 256,923.6 242,928.6 226,935 210,941 198,946 189,948.6 184,942 181.6,928 ' +
  '178,906 174,884 168,868 162,859.6 154,855 146,854.4';

function cloth(k: Kit, g: PrintContext): void {
  const c = C.cloth;
  // the end that hangs behind
  k.wash('154,855! 160,861 165,874 168,896 171,918 174,934 180,941 187,940! 184,915 179,884 172,866 164,858', c.deep, c.line, 1.1);
  k.wash(CLOTH, k.linear(150, 830, 250, 940, c.warm, c.white, c.body, c.body, c.shade), c.line, 1.1);
  k.within(CLOTH, () => {
    k.wash('150,850 166,852 176,866 183,890 187,920 194,950 178,950 170,890 160,862', c.shade + 'a0');
    k.wash('236,832 250,850 266,915 240,934 246,900 238,866', c.shade + '70');
    k.wash('134,856 140,846 160,839 200,830 224,825 236,832 214,834 186,842 160,846 146,852', c.sun);
    k.wash('184,926 210,918 240,908 262,900 264,908 240,917 210,927 186,935', c.shade + '60');
    k.ink('184,925 210,917 240,907 260,899; 186,934 212,926 240,916 262,907', c.fold, 1.4);
    // the pile: short loops, in light and in shade
    const rnd = dice(67);
    for (const [colour, n] of [[c.fold + '58', 240], [c.white + 'c0', 260]] as const) {
      g.strokeStyle = colour;
      g.lineWidth = 1.3;
      g.beginPath();
      for (let i = 0; i < n; i++) {
        const [x, y] = [150 + rnd() * 114, 830 + rnd() * 118];
        const d = rnd() * 2 - 1;
        g.moveTo(x, y);
        g.quadraticCurveTo(x + 2.4, y + 1, x + 1.4 + d, y + 4.5);
      }
      g.stroke();
    }
  });
  // its fringe of loops along the hem and the fold
  const rnd = dice(71);
  let tufts = '';
  const hem = [[189, 948], [212, 940], [240, 929], [262, 919], [258, 897], [250, 864], [246, 848], [232, 829], [214, 827], [180, 836], [148, 842], [136, 853]] as const;
  for (let i = 1; i < hem.length; i++) {
    const [[x, y], [u, v]] = [hem[i - 1]!, hem[i]!];
    const n = Math.round(Math.hypot(u - x, v - y) / 3.4);
    for (let j = 0; j < n; j++) tufts += ` ${x + ((u - x) * j) / n + rnd() - 0.5},${y + ((v - y) * j) / n + rnd() - 0.5},${1.4 + rnd() * 0.8}`;
  }
  k.dots(tufts.trim(), c.white);
}

// ---- The maple ----

/**
 * Leaves as "heart x,y  tip x,y ...", a blade to each tip: the line first and the blades over it, so that it goes round the leaf and not
 * through it; then the half of each blade that is folded from the light, and its vein. Without a tone for the tips all are one dark mass.
 */
function maple(g: PrintContext, s: string, heart: string, tip = ''): void {
  const m = C.maple;
  let [whole, folds, veins] = [new Path2D(), new Path2D(), new Path2D()];
  const rib = (): void => {
    g.lineWidth = 1;
    g.strokeStyle = m.vein;
    g.stroke(veins);
  };
  for (const leaf of s.split(';')) {
    const [[x, y], ...tips] = points(leaf) as unknown as [At, ...At[]];
    const most = Math.max(...tips.map(([u, v]) => Math.hypot(u - x, v - y)));
    if (tip) [whole, folds, veins] = [new Path2D(), new Path2D(), new Path2D()];
    whole.moveTo(x + most * 0.15, y);
    whole.arc(x, y, most * 0.15, 0, 7);
    for (const [u, v] of tips) {
      const r = Math.hypot(u - x, v - y);
      const [ux, uy] = [(u - x) / r, (v - y) / r];
      const belly = Math.min(r * 0.19, most * 0.145);
      const side = (a: number, w: number): At => [x + ux * r * a - uy * w * belly, y + uy * r * a + ux * w * belly];
      whole.moveTo(x, y);
      whole.bezierCurveTo(...side(0.32, -1.35), ...side(0.66, -1.1), u, v);
      whole.bezierCurveTo(...side(0.66, 1.1), ...side(0.32, 1.35), x, y);
      const away = -uy - ux * 0.6 > 0 ? 1 : -1;
      folds.moveTo(x, y);
      folds.bezierCurveTo(...side(0.32, away * 1.25), ...side(0.6, away * 0.9), ...side(0.9, 0));
      folds.lineTo(x, y);
      veins.moveTo(x, y);
      veins.lineTo(...side(0.82, 0));
    }
    if (!tip) continue;
    g.lineWidth = 2.6;
    g.strokeStyle = m.ink;
    g.stroke(whole);
    // The low sun comes from the left through the tips.
    const [cx, cy] = [x + most * 0.25, y - most * 0.12];
    const fill = g.createRadialGradient(cx, cy, most * 0.2, cx, cy, most * 1.15);
    fill.addColorStop(0, heart);
    fill.addColorStop(0.45, heart);
    fill.addColorStop(1, tip);
    g.fillStyle = fill;
    g.fill(whole);
    g.fillStyle = m.night + '60';
    g.fill(folds);
    rib();
  }
  if (tip) return;
  g.fillStyle = heart;
  g.fill(whole);
  rib();
}

/** Small leaves "x,y,size,turn ...", hanging the way they are turned. */
const sprays = (s: string): string =>
  s.split(' ').map((leaf) => {
    const [x = 0, y = 0, r = 0, turn = 0] = leaf.split(',').map(Number);
    return [`${x},${y}`, ...[[-2.1, 0.5], [-1.3, 0.8], [-0.6, 0.95], [0.05, 1.05], [0.65, 0.9], [1.4, 0.75], [2.2, 0.45]].map(([a, l]) => `${x + Math.cos(turn + a!) * r * l!},${y + Math.sin(turn + a!) * r * l!}`)].join(' ');
  }).join(';');

function branch(k: Kit, g: PrintContext): void {
  const m = C.maple;
  k.ink('1540,148 1524,166 1500,188 1480,206 1458,224 1436,242 1412,255 1392,262 1374,265; 1426,102 1392,110 1368,119 1350,128 1338,142; 1540,-6 1500,10 1470,22 1446,36', m.twig, 3.4);
  k.ink('1480,196 1482,180 1481,120 1490,96; 1428,232 1428,205 1429,172; 1424,264 1421,254; 1397,286 1394,270 1396,262; 1505,206 1514,185', m.twig, 2);
  // those behind, in the shade, that fill the gaps
  maple(g, sprays('1234,168,26,2 1262,150,30,2.4 1284,128,28,2.7 1306,112,30,2.2 1330,120,32,1.9 1352,100,34,2.3 1338,66,34,2.6 1380,130,30,1.6 1410,66,36,2 1462,150,32,1.9 1462,92,34,1.4 1500,190,28,1.8 1420,214,24,2.2 1524,40,34,1.4 1476,10,34,1.8 1440,38,44,1.8 1400,16,46,1.4 1378,80,48,1.9 1520,110,46,1.6'), m.night);
  maple(g,
    '1535,15 1487,20 1478,46 1504,63 1530,54 1562,42 1556,-6 1505,-4;1502,76 1455,72 1458,111 1481,122 1505,138 1532,126 1554,112 1548,66 1520,56;1535,140 1500,133 1489,162 1508,176 1531,180 1560,170 1562,130;1290,148 1258,140 1262,172 1287,201 1311,192 1324,150 1300,132',
    m.dark, m.mid);
  maple(g, '1427,103 1385,96 1374,157 1402,175 1434,172 1455,158 1478,132 1458,86 1428,82;1343,10 1300,-2 1286,40 1308,61 1336,56 1362,30 1372,0;1483,167 1456,167 1446,198 1470,208 1488,196 1500,183 1508,163 1480,153;1475,222 1448,236 1432,256 1458,274 1493,279 1516,252 1500,226', m.dark, m.lit);
  k.ink('1195,198 1215,193 1240,181 1262,168 1285,151 1305,139 1324,130 1345,118; 1165,38 1180,24 1204,12 1226,4 1244,-8', m.twig, 3);
  k.ink('1218,175 1236,177 1252,172; 1212,211 1214,206 1222,198; 1268,128 1284,124 1300,116', m.twig, 1.8);
}

function leaves(_: Kit, g: PrintContext): void {
  const m = C.maple;
  maple(g,
    '1252,11 1222,22 1214,55 1243,70 1272,58 1293,31 1290,0 1254,-8;1185,-4 1135,14 1147,32 1176,22 1206,-4;1336,143 1307,138 1304,165 1320,196 1358,194 1380,164 1372,141 1354,131;1250,188 1222,202 1234,219 1262,235 1287,208 1278,190 1242,176;1443,216 1398,214 1406,236 1424,244 1449,241 1451,200 1430,196;1505,206 1482,203 1478,225 1500,235 1518,239 1538,233 1537,199;1424,265 1398,274 1408,290 1422,299 1450,294 1450,265 1436,255;1268,128 1240,105 1205,133 1215,157 1244,148 1276,108',
    m.body, m.sun);
  maple(g,
    '1199,28 1177,28 1166,86 1198,73 1219,41 1222,21 1200,15;1340,81 1318,68 1278,94 1293,120 1328,115 1353,87;1218,171 1186,163 1168,177 1187,190 1204,195 1207,156;1212,212 1178,236 1189,264 1217,259 1232,242 1243,225 1204,206;1402,240 1384,227 1358,240 1370,256 1388,262 1422,237;1398,286 1376,287 1366,305 1384,335 1418,320 1417,284',
    m.mid, m.gold);
  maple(g,
    '1163,37 1116,44 1104,78 1133,84 1157,66 1186,31;1388,23 1346,24 1332,54 1365,74 1411,50 1427,28 1422,2 1390,-6;1250,152 1240,140 1220,176 1238,174 1264,164;1186,199 1175,184 1138,202 1128,239 1160,245 1193,220 1199,204;1376,264 1362,246 1328,262 1313,296 1339,309 1368,295 1384,275',
    m.lit, m.gold);
}

export const ONSEN: Drawing = {
  sky, clouds, hills, mist, sun, slope, wood, thicket, inn, bush, shoots, plants, garden, hydrangea, water, sunset, gleams, wall, rim, rimRight, edge, lantern, vapour,
  near, nearRight, nearLight, bucket, staves, cloth, branch, leaves,
};
