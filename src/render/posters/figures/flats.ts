import { POSTER_FIGURES } from '../../../palette';
import type { PrintContext } from '../print';
import { cssInks, dice, points, type At, type Drawing, type Fill, type Kit } from './kit';

/*
 * The block of flats at the blue hour, a minute from its station: lamplight behind its curtains and in its entrance, the
 * covered way that comes to its door, the last pink cloud, a train that leaves, all of it again in the wet pavement.
 */

const C = cssInks(POSTER_FIGURES.flats);

/*
 * The camera, measured on the draft. The block's near corner is the origin: x runs along its front, a storey's
 * height the unit of all three axes, y up from the highest balcony's floor, z along its end wall. Every line of the front
 * goes to (136, 866), every line of the end wall to (2651, 866), and the uprights lean by a hair, as she who looks up sees them.
 */
const HORIZON = 866;
const at = (x: number, y: number, z: number): At => {
  const far = 1 + 0.1955 * x + 0.0469 * z + 0.0135 * y;
  return [(1323.9 + 26.65 * x + 124.3 * z + 15.8 * y) / far, (134 - 136.8 * y + 169.3 * x + 40.6 * z) / far];
};
/** A piece of a plane beside the front, at the depth `z`; and of one beside the end wall, at `x`. */
const front = (x0: number, x1: number, y0: number, y1: number, z: number): At[] => [at(x0, y0, z), at(x1, y0, z), at(x1, y1, z), at(x0, y1, z)];
const side = (z0: number, z1: number, y0: number, y1: number, x: number): At[] => [at(x, y0, z0), at(x, y0, z1), at(x, y1, z1), at(x, y1, z0)];

/** The height at `x` of the line from a vanishing point on the horizon through a point. The covered way bends from the front's own by a little. */
const line = (vanishing: number, x0: number, y0: number) => (x: number): number => HORIZON + ((y0 - HORIZON) * (x - vanishing)) / (x0 - vanishing);
const WAY = -60;
const FRONT = 136;
const END = 2651;

const STOREYS = [0, 1, 2, 3, 4];
/** The front's length, how far its balconies stand out, where the end wall is, the ground. */
const LONG = 2.56;
const OUT = 0.506;
const END_WALL = -0.144;
const DEEP = 0.68;
const GROUND = -5.34;
/** Points on the planes that recur: the balconies' fronts, the front beside them, the wall behind them, the end wall. */
const fore = (x: number, y: number): At => at(x, y, 0);
const out = (x: number, y: number): At => at(x, y, OUT);
const deep = (x: number, y: number): At => at(x, y, DEEP);
const gable = (y: number, z: number): At => at(END_WALL, y, z);
/** A shape, or several, on each storey. */
const each = (one: (storey: number) => At[]): At[][] => STOREYS.map(one);
const every = (some: (storey: number) => At[][]): At[][] => STOREYS.flatMap(some);
const ceiling = (storey: number): number => (storey ? -storey + 0.88 : 0.907);

type Shapes = Iterable<readonly At[]>;
/** One path of many straight-sided shapes. */
function trace(shapes: Shapes, open = false): Path2D {
  const path = new Path2D();
  for (const shape of shapes) {
    shape.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
    if (!open) path.closePath();
  }
  return path;
}
function fill(g: PrintContext, tone: Fill, path: Path2D): void {
  g.fillStyle = tone;
  g.fill(path);
}
function lay(g: PrintContext, tone: Fill, shapes: Shapes): void {
  fill(g, tone, trace(shapes));
}
function clip(g: PrintContext, shapes: Shapes): void {
  g.save();
  g.clip(trace(shapes));
}
function rule(g: PrintContext, colour: Fill, width: number, all: Shapes): void {
  g.strokeStyle = colour;
  g.lineWidth = width;
  g.stroke(trace(all, true));
}
/** Shapes written "x,y x,y ...; ...", with straight sides. */
const sides = (s: string): At[][] => s.split(';').map((part) => points(part).map(([x, y]) => [x, y]));
const flat = (g: PrintContext, s: string, fill: Fill): void => lay(g, fill, sides(s));
const lines = (g: PrintContext, colour: Fill, width: number, s: string): void => rule(g, colour, width, sides(s));
/** Numbers in groups, "x,y,w,h ...". */
const numbers = (s: string): (readonly [number, number, number, number])[] => s.split(' ').map((one) => one.split(',').map(Number) as [number, number, number, number]);
const box = (x: number, y: number, w: number, h: number): At[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

/** A flat streak, pointed at both ends, `w` to either side: a ripple, a thread of cloud. */
function dash(path: Path2D, x: number, y: number, w: number, h: number): void {
  path.moveTo(x - w, y);
  path.quadraticCurveTo(x, y - h, x + w, y);
  path.quadraticCurveTo(x, y + h, x - w, y);
}

/** A leaf from (x, y), `l` long towards `a`: round, on a thin stalk. */
function leaf(path: Path2D, x: number, y: number, l: number, a: number, fat = 0.8): void {
  const [c, d] = [Math.cos(a) * l, Math.sin(a) * l * 0.9];
  path.moveTo(x, y);
  path.quadraticCurveTo(x + c * 0.6 - d * fat, y + d * 0.6 + c * fat, x + c, y + d);
  path.quadraticCurveTo(x + c * 0.6 + d * fat, y + d * 0.6 - c * fat, x, y);
}

/** Leaves from the dark of the hedge to those beside a lamp. */
const LEAVES = [C.leaf.deep, C.leaf.dark, C.leaf.mid, C.leaf.olive, C.leaf.gold, C.leaf.lit];

/** Foliage filled from the back to the front: `count` leaves thrown by `place`, which also gives each its light, 0 to 1. */
function foliage(g: PrintContext, count: number, size: number, seed: number, place: (rnd: () => number, i: number) => readonly [x: number, y: number, light: number], fat = 0.55): void {
  const rnd = dice(seed);
  const paths = LEAVES.map(() => new Path2D());
  for (let i = 0; i < count; i++) {
    const [x, y, light] = place(rnd, i);
    const tone = Math.min(5, Math.max(0, Math.floor((light + (rnd() - 0.5) * 0.34) * 6)));
    leaf(paths[tone]!, x, y, size * (0.75 + rnd() * 0.6), rnd() * 6.3, fat);
  }
  paths.forEach((path, i) => {
    fill(g, LEAVES[i]!, path);
  });
}

// ---- The evening ----

const PUFFS_LIT =
  '787,650 786,657 794,666 791,673 783,671 770,676 764,671 757,685 742,686 732,693 719,693 712,682 701,693 684,693 679,700 688,700 685,707 673,707 666,716 659,717 654,712 ' +
  '648,717 645,712 636,711 625,717 617,716 612,724 626,728 613,735 602,732 600,736 583,739 571,735 565,740 543,739 538,743 527,740 516,743 515,748 504,749 492,749 493,745 ' +
  '482,743 503,737 527,740 535,735 529,730 531,728 549,730 555,722 590,719 588,710 611,694 618,697 629,694 633,697 634,709 642,710 660,697 659,685 680,669 691,670 700,661 ' +
  '705,662 708,671 718,673 715,679 725,682 732,671 765,665 770,656 784,654;517,700 502,713 495,711 483,720 492,719 496,722 494,725 484,725 475,733 461,734 459,740 478,742 ' +
  '475,745 444,747 456,742 450,737 430,740 423,733 408,733 402,738 392,738 388,736 390,730 375,730 390,722 406,724 414,717 428,715 431,710 440,712 443,716 439,720 441,723 ' +
  '454,724 476,719 480,712 469,710 477,705 491,706 498,701';
const PUFFS_SHADE =
  '410,732 456,714 514,704 576,686 626,672 666,650 706,640 752,636 806,638 866,644 920,636 976,648 976,676 916,684 876,698 816,708 776,724 716,738 656,750 576,756 486,752 424,746;' +
  '806,620 836,602 878,592 848,614 826,624;900,600 940,590 930,602';
const PUFFS_INNER =
  '676,700 700,694 716,684 738,680 752,686 734,694 712,700 694,708;612,732 636,726 650,718 668,716 660,726 640,732 624,738;766,674 786,668 800,658 812,662 796,674 780,680;486,712 506,708 520,702 516,712 498,718';

function sky(k: Kit, g: PrintContext): void {
  g.fillStyle = k.linear(0, 0, 0, 780, C.sky.top, C.sky.high, C.sky.upper, C.sky.mid, C.sky.blue, C.sky.violet, C.sky.mauve);
  g.fillRect(0, 0, 1536, 900);
  // The glow over where it set, down at the left.
  k.glow(170, 800, 545, C.sky.pink + 'e0', 0.3);
  k.glow(150, 800, 330, C.sky.rose + 'c0', 0.24);
  // Threads of cloud too low to catch it.
  const rnd = dice(14);
  const threads = new Path2D();
  for (const [x, y, w, h] of numbers('140,612,130,14 200,642,70,10 60,628,70,8 210,710,50,6 256,741,90,9 110,744,56,6 370,766,64,6 250,768,40,5')) for (let i = 0; i < w / 7; i++) {
    const u = rnd() + rnd() - 1;
    dash(threads, x + u * w, y + (rnd() - 0.5) * h * 2 * (1 - Math.abs(u) * 0.8), w * (0.12 + rnd() * 0.26), 1.6 + rnd() * 3.4);
  }
  fill(g, C.sky.streak + '70', threads);
  k.dots('1006,96,2.2 812,212,1.5 1130,40,1.4 92,332,1.2 706,356,1.3 470,388,1.1 846,470,1.1', C.sky.star);
  k.glow(1006, 96, 9, C.sky.star + '80');
}

function cloud(k: Kit, g: PrintContext): void {
  k.cloud(PUFFS_SHADE, k.linear(400, 0, 980, 0, C.cloud.pale + '50', C.cloud.shade + 'e8', C.cloud.shade + 'd0', C.cloud.shade + '00'), 8, 5);
  // Its own shape once more, lower and duller, for the side away from the light.
  g.save();
  g.translate(7, 9);
  k.cloud(PUFFS_LIT, [C.cloud.dusk + 'd0', C.cloud.pale], 6, 3, 3);
  g.restore();
  k.cloud(PUFFS_LIT, [C.cloud.rose, k.linear(0, 650, 0, 745, C.cloud.lit, C.cloud.peach)], 5, 6, 2);
  k.cloud(PUFFS_INNER, [C.cloud.rose + 'b0', C.cloud.pale + 'c0'], 5, 9, 2);
  // It crumbles all through, and frays along its foot.
  const rnd = dice(19);
  const [dusk, crumbs] = [new Path2D(), new Path2D()];
  for (let i = 0; i < 130; i++) {
    const x = 400 + rnd() * 430;
    const low = i % 3;
    const y = 754 - (x - 400) * 0.17 + (low ? 2 - rnd() * 24 : (rnd() - 0.15) * 20);
    leaf(low ? dusk : crumbs, x, y, low ? 5 + rnd() * 9 : 5 + rnd() * 14, -0.2 - rnd() * 0.5, low ? 0.35 : 0.14);
  }
  fill(g, C.cloud.rose + '78', dusk);
  fill(g, C.cloud.lit + 'b0', crumbs);
}

const HILL_FAR = '-20,900 -20,756 60,752 118,744 150,758 198,756 262,772 300,762 360,746 392,757 426,764 460,900';
const HILL_NEAR =
  '-20,900 -20,800 60,796 130,790 190,786 240,790 300,782 352,776 400,768 430,759 455,750 474,747 486,735 503,735 533,741 550,731 587,728 604,723 645,731 671,738 690,747 730,752 790,744 850,732 900,730 960,742 960,900';

function hills(k: Kit, g: PrintContext): void {
  k.cloud(HILL_FAR, k.linear(0, 745, 0, 830, C.hill.far, C.hill.haze), 5, 3);
  k.cloud(HILL_NEAR, k.linear(0, 725, 0, 870, C.hill.near, C.hill.near, C.hill.wood, C.hill.foot), 7, 4);
  // Its woods: a nearer row of crowns.
  k.cloud('-20,900 -20,822 80,816 200,806 300,800 380,790 440,776 500,762 540,766 600,748 640,758 700,772 780,770 860,758 960,768 960,900', C.hill.pale + '58', 7, 9);
  const rnd = dice(24);
  const crowns = new Path2D();
  for (let i = 0; i < 100; i++) {
    const x = 300 + rnd() * 590;
    leaf(crowns, x, 748 + Math.abs(x - 580) * 0.13 + rnd() ** 1.5 * 80, 6 + rnd() * 7, -2 + rnd(), 0.75);
  }
  fill(g, C.hill.pale + '70', crowns);
  // The fields at their foot.
  g.fillStyle = k.linear(0, 862, 0, 900, C.hill.dark, C.field.far, C.field.near, C.field.dark);
  g.fillRect(-20, 862, 980, 60);
  lines(g, C.field.pale + '90', 1.6, '180,872 900,872;180,879 640,880;180,886 560,888');
}

/** Houses of the village: where the eaves are, how wide, its lit windows. */
const HOUSES = [[172, 811, 26, 2], [206, 809, 26, 2], [212, 850, 34, 2], [281, 852, 20, 1], [341, 849, 32, 2], [396, 851, 28, 2], [440, 843, 40, 2], [544, 840, 42, 2], [601, 815, 24, 1], [672, 838, 56, 2], [777, 843, 38, 2]] as const;

/** A clump of growth about (x, y), its rim all leaves. */
function clump(path: Path2D, x: number, y: number, r: number, rnd: () => number): void {
  path.moveTo(x + r * 0.8, y);
  path.ellipse(x, y, r * 0.8, r * 0.7, 0, 0, 7);
  for (let i = 0; i < 8; i++) {
    const a = i * 0.785 + rnd() * 0.6;
    leaf(path, x + Math.cos(a) * r * 0.45, y + Math.sin(a) * r * 0.4, r * (0.5 + rnd() * 0.35), a, 0.6);
  }
}

function village(k: Kit, g: PrintContext): void {
  const [walls, sides, roofs, lit] = [[], [], [], []] as At[][][];
  const [behind, trees, tops] = [new Path2D(), new Path2D(), new Path2D()];
  const rnd = dice(3);
  const grow = (path: Path2D, x: number, y: number, r: number): void => {
    clump(path, x, y, r, rnd);
    for (let i = 0; i < 3; i++) leaf(tops, x - r * 0.5 + rnd() * r * 0.7, y - r * rnd() * 0.5, r * 0.45, -2 + rnd(), 0.8);
  };
  for (const [x, y, w, windows] of HOUSES) {
    const foot = y + w * 0.34;
    walls!.push(box(x - w * 0.42, y, w * 0.84, w * 0.36));
    sides!.push(box(x + w * 0.2, y, w * 0.22, w * 0.36));
    roofs!.push([[x - w * 0.54, y + 1.5], [x - w * 0.3, y - w * 0.22], [x + w * 0.24, y - w * 0.24], [x + w * 0.54, y + 1.5]]);
    for (let i = 0; i < windows; i++) lit!.push(box(x - w * 0.28 + i * w * 0.26, y + w * 0.08, w * 0.15, w * 0.14));
    // Trees at its back; before those up on the slope a grove, and the rest have the row along the fields at their feet.
    grow(behind, x - w * 0.58, y + w * 0.14, w * 0.25);
    grow(behind, x + w * 0.62, y + w * 0.1, w * 0.29);
    if (y < 820) for (const [at, r] of [[-0.7, 0.26], [-0.36, 0.22], [-0.04, 0.17], [0.3, 0.2], [0.66, 0.27]] as const) grow(trees, x + w * at, foot + 3, w * r);
    else for (const at of [-0.5, -0.24, 0.12, 0.5]) grow(trees, x + w * at, 860, 3 + rnd() * 5);
  }
  for (let i = 0; i < 22; i++) grow(trees, 180 + rnd() * 740, 861 + rnd() * 2, 4 + rnd() ** 2 * 8);
  fill(g, C.hill.dark, behind);
  lay(g, C.village.wall, walls!);
  lay(g, C.village.side, sides!);
  lay(g, C.village.roof, roofs!);
  rule(g, C.village.pole, 1.6, roofs!.map((roof) => [roof[0]!, roof[3]!]));
  rule(g, C.village.ridge, 1.3, roofs!.map((roof) => [roof[1]!, roof[2]!]));
  fill(g, C.hill.dark, trees);
  k.cloud('170,869 170,859 300,860 420,858 560,857 700,858 820,857 920,858 920,869', C.hill.dark, 7, 12);
  fill(g, C.hill.pale + '48', tops);
  lay(g, C.lamp.window, lit!);
  for (const [x, y] of lit!.map((window) => window[0]!)) k.glow(x + 2, y + 2, 9, C.lamp.amber + '50');
  // Poles and their wires.
  lines(g, C.village.pole, 3, '189,800 189,860;294,782 294,882');
  lines(g, C.village.pole, 1.3, '283,792 305,790;285,797 303,796');
  k.ink('100,792 200,800 294,791;294,791 420,806 560,796', C.village.pole + 'c0', 1.3);
}

// ---- The station ----

function train(k: Kit, g: PrintContext): void {
  const body = '30,836 60,832 120,826 134,823 150,822 170,823 180,828 182,838 183,868 181,880 134,882 30,870';
  // Its shadow on the ballast, its gear, two wheels to a bogie.
  k.wash('28,884 134,893 190,890 194,896 134,901 28,890', C.train.line);
  flat(g, '30,868 134,880 181,879 179,890 134,891 30,880', C.train.under);
  flat(g, '66,884 76,885 76,889 66,888;84,885 97,886 97,891 84,890;139,889 145,889 145,897 139,897;169,888 175,888 175,896 169,896', C.train.under);
  k.dots('38,884,3.6 48,885,3.8 104,889,4.6 119,891,5', C.train.under);
  rule(g, C.train.shade, 1.4, [[[33, 882], [53, 884]], [[98, 887], [126, 890]], [[136, 889], [179, 888]]]);
  k.dots('38,884,1.3 48,885,1.4 104,889,1.7 119,891,1.8', C.train.body);
  k.wash(body, k.linear(0, 822, 0, 890, C.train.pale, C.train.body, C.train.shade));
  flat(g, '30,833 60,828 122,822 138,819 170,820 180,826 134,826 60,835 30,839', C.train.roof);
  flat(g, '30,868 126,869 126,878 30,873', C.train.band);
  flat(g, '127,828 134,825 134,882 127,881', C.train.body);
  flat(g, '52,843 58,842 58,880 52,879;111,838 126,837 126,884 111,882', C.train.door);
  // Its people have gone in: every window is lit.
  lay(g, C.lamp.window, numbers('30,847,8,14 40,846,10,15 59,845,4,16 66,844,9,17 79,843,9,18 91,842,9,19 102,842,7,19 113,841,5,20 120,841,5,20 139,843,17,15 161,843,17,15').map(([x, y, w, h]) => box(x, y, w, h)));
  lines(g, C.train.door, 2, '137,838 158,838 158,860 137,860 137,838;159,838 180,838 180,860 159,860 159,838');
  lines(g, C.train.shade, 1.4, '159,862 159,886;44,848 44,861;70,846 70,861;95,844 95,861');
  flat(g, '152,829 166,829 166,833 152,833', C.lamp.pale);
  lines(g, C.train.line, 1.6, '134,826 134,888 181,887;30,838 134,826');
  k.dots('142,873,3.4 176,873,3.4', C.train.red);
  k.glows('142,873,13 176,873,13', C.train.red + '90');
  k.dots('142,872.5,1.6 176,872.5,1.6', C.lamp.pale);
  lines(g, C.train.roof, 2, '62,826 84,823;88,824 112,820;60,830 60,826');
}

function station(k: Kit, g: PrintContext): void {
  g.save();
  // Drawn at the draft's size, set a little further off, for the words over it.
  g.translate(12, 177);
  g.scale(0.8, 0.8);
  const under = sides('-20,664 128,704 143,706 98,803 40,803 40,808 -20,836');
  lay(g, C.roof.under, under);
  // Boards of its ceiling between the beams, the nearer to a lamp the lighter.
  flat(g, '-20,684 40,690 118,712 104,742 -20,744;-20,760 96,762 88,780 34,782 -20,790;30,790 84,786 80,800 34,802', C.roof.board);
  clip(g, under);
  k.glows('83,730,58 83,780,42 79,806,28', C.lamp.amber + 'b0');
  g.restore();
  lines(g, C.roof.beam, 7, '-20,708 126,716;-20,756 112,760');
  lines(g, C.roof.beam, 4, '32,684 44,704;80,700 86,718;-10,722 20,746;46,722 54,752;110,722 108,756;30,786 98,784');
  lines(g, C.lamp.bronze, 2, '-20,713 124,720;-20,761 110,764;40,790 96,787;4,726 -20,750');
  flat(g, '-20,642 137,695 139,705 126,712 -20,668', C.roof.metal);
  lines(g, C.roof.line, 2.4, '-20,656 134,704');
  lines(g, C.roof.rim, 2.2, '-20,642 138,695;-20,668 124,711');
  flat(g, '134,706 144,707 102,801 97,804', C.roof.gutter);
  lines(g, C.post.lit, 1.8, '134,710 98,802');
  // Its posts and their braces.
  lines(g, C.roof.brace, 6, '40,718 -4,750;58,764 28,790;58,782 38,798');
  lines(g, C.lamp.bronze, 1.8, '41,721 0,752;60,767 30,794;60,785 40,801');
  flat(g, '-20,760 9,760 9,905 -20,908;27,764 38,764 38,898 27,898', C.roof.wall);
  flat(g, '11,762 26,762 26,935 11,935', C.post.dark);
  flat(g, '11,762 13.5,762 13.5,935 11,935;35,770 38,770 38,898 35,898', C.post.lit);
  flat(g, '18,762 21,762 21,935 18,935', C.post.pale);
  flat(g, '75,722 92,722 91,745 77,745;78,773 88,773 87,784 79,784;75,802 83,802 82,809 76,809', C.lamp.white);
  lines(g, C.roof.line, 2, '73,721 94,721 92,746 76,746 73,721;78,772 89,772');
  g.restore();
}

// ---- The covered way ----

/** Its posts, near to far: evenly spaced on the ground, so by the harmonic row on the sheet. */
const POSTS = Array.from({ length: 7 }, (_, i) => 1 / (0.00128 + i * 0.000372) + WAY);
const nearFoot = line(WAY, 721, 964);
const nearTop = line(WAY, 721, 758);
const farFoot = line(WAY, 585, 942);
const farTop = line(WAY, 590, 800);
const eaves = line(WAY, 755, 742);
/** Where its roof turns the corner, and where it comes under the canopy's: from there on it is one roof to the door. */
const [CORNER, JOIN] = [768, 910];
/** The post across the way from one at `x`. */
const across = (x: number): number => {
  const y = nearFoot(x);
  const slope = (HORIZON - y) / (END - x);
  return (farFoot(0) - y + slope * x) / (slope - (farFoot(1) - farFoot(0)));
};
/** The lamps under its roof, each between two posts. */
const LAMPS = POSTS.map((_, i) => 1 / (0.00137 + i * 0.000372) + WAY + 8);

function field(k: Kit, g: PrintContext): void {
  // A fence and a low hedge between the way and the fields.
  const [foot, top] = [line(WAY, 590, 936), line(WAY, 590, 886)];
  lay(g, C.leaf.dark, [[[180, top(180) + 2], [600, top(600)], [600, foot(600)], [180, foot(180)]]]);
  foliage(g, 330, 5.4, 8, (rnd) => {
    const x = 240 + rnd() ** 0.8 * 356;
    const v = rnd();
    const near = Math.max(0, 1 - Math.abs(x - 407) / 60, 1 - Math.abs(x - 306) / 40);
    return [x, top(x) + v * (foot(x) - top(x) - 5), 0.18 + near * 0.6 + (1 - v) * 0.12];
  });
  const rails: At[][] = [[[182, top(182) - 1], [600, top(600) - 1]]];
  for (let i = 0; i < 19; i++) {
    const x = 1 / (0.00154 + i * 0.000145) + WAY;
    rails.push([[x, top(x) - 5], [x, foot(x) + 1]]);
  }
  rule(g, C.post.dark, 2.6, rails);
  lay(g, C.stone.curb, [[[180, foot(180) - 2], [600, foot(600) - 5], [600, foot(600) + 2], [180, foot(180) + 1]]]);
  k.glows('407,896,44 306,890,30', C.lamp.amber + 'a0');
}

function post(k: Kit, g: PrintContext, x: number, y0: number, y1: number, w: number): void {
  lay(g, C.post.dark, [box(x - w / 2, y0, w, y1 - y0)]);
  lay(g, C.post.pale, [box(x - w * 0.08, y0, w * 0.2, y1 - y0)]);
  lay(g, k.linear(0, y0, 0, y1, C.lamp.bronze, C.post.lit, C.post.warm), [box(x + (w > 9 ? -w / 2 : w * 0.32), y0, w * 0.18, y1 - y0)]);
}

function way(k: Kit, g: PrintContext): void {
  const tip = 218;
  const [mid, low] = [line(WAY, 755, 746), line(WAY, 755, 756)];
  /** Its edge from the tip round the corner to the canopy's, `y` and `end` units down at the two ends. */
  const edge = (y: (x: number) => number, end: number): At[] => [[tip, y(tip)], [CORNER, y(CORNER)], [JOIN, end]];
  const ceil: At[] = [...edge(low, 779), [JOIN, 800], [850, 797], [CORNER, farTop(CORNER)], [tip + 14, farTop(tip)]];
  lay(g, k.linear(218, 0, 860, 0, C.way.soffitFar, C.way.soffit, C.way.soffitLit, C.way.soffit), [ceil]);
  clip(g, [ceil]);
  LAMPS.forEach((x, i) => k.glow(x, (low(x) + farTop(x)) / 2, 104 / (1 + i * 0.45), C.lamp.amber + '88', 0.4));
  rule(g, C.way.line + 'a0', 1.8, POSTS.map((x) => [[x + 6, low(x)], [across(x), farTop(across(x))]]));
  rule(g, C.way.line + '80', 1.4, [[[218, line(WAY, 700, 774)(218)], [CORNER, line(WAY, 700, 774)(CORNER)], [JOIN, 789]], [[CORNER, low(CORNER)], [806, 792]], [[836, 770], [850, 800]]]);
  g.restore();
  // Posts, those across first, each lit on the side of the lamps.
  for (const x of POSTS.slice(1).reverse()) {
    const b = across(x);
    post(k, g, b, farTop(b) - 1, farFoot(b), 9 * (b - WAY) / 650);
    post(k, g, x, nearTop(x) + 4, nearFoot(x), 12.4 * (x - WAY) / 780);
  }
  // The roof's edge, a pale line of sky on it.
  lay(g, k.linear(218, 0, 860, 0, C.way.edgeFar, C.way.edge, C.canopy.edge), [[...edge(eaves, 763), ...edge(low, 778).reverse()]]);
  rule(g, C.roof.line, 2.2, [edge(mid, 768)]);
  rule(g, C.way.rim, 2.2, [edge(eaves, 763)]);
  rule(g, C.lamp.bronze + 'a0', 1.5, [edge(low, 778)]);
  LAMPS.forEach((x, i) => {
    const s = 1 / (1 + i * 0.36);
    const y = (low(x) + farTop(x)) / 2 + 3 * s;
    k.glow(x, y, 26 * s + 7, C.lamp.glow + 'e0', 0.8);
    lay(g, C.lamp.white, [box(x - 9 * s - 1, y - 5 * s, 18 * s + 2, 9 * s + 1)]);
  });
}

// ---- The pavement ----

/** Its joints: one row goes to the way's vanishing point, one to the end wall's, both evenly spaced at the sheet's foot. */
const FOOT = 1034;
const slabAt = (a: number, b: number): At => {
  const [p, q] = [1 / (a - WAY), 1 / (END - b)];
  const x = (END * q + WAY * p) / (p + q);
  return [x, HORIZON + (FOOT - HORIZON) * p * (x - WAY)];
};
const PAVED = '-20,1050 -20,905 40,888 130,897 185,893 600,937 640,900 1560,900 1560,1050';
/** What shines in the wet: x, from, to, how wide the light above it is, how strong. */
const POOLS = [
  [407, 928, 1026, 8, 1], [306, 916, 1000, 5.5, 0.8], [685, 960, 1034, 11, 1], [970, 956, 1034, 10, 1],
  [LAMPS[1]!, 940, 1030, 13, 0.9], [LAMPS[2]!, 926, 1016, 10, 0.8], [LAMPS[3]!, 916, 1000, 9, 0.8], [LAMPS[4]!, 909, 980, 8, 0.75], [LAMPS[0]!, 972, 1034, 15, 0.6], [830, 968, 1030, 9, 0.6],
  [1080, 921, 1006, 7, 0.75], [1137, 924, 1026, 8.5, 1], [1193, 928, 1030, 7.5, 0.95], [1219, 928, 1034, 11, 1], [1273, 930, 1012, 7, 0.9], [1331, 944, 1012, 8, 0.4],
  [1493, 1004, 1034, 10, 1], [148, 901, 944, 6, 0.55], [171, 901, 936, 5, 0.45],
] as const;

/** The paving's joints, and which of its slabs are a little darker or lighter than their neighbours. */
function slabs(): [joints: At[][], dark: At[][], pale: At[][]] {
  const rnd = dice(21);
  const [dark, pale] = [[], []] as [At[][], At[][]];
  const joints: At[][] = Array.from({ length: 13 }, (_, i) => [slabAt(360 + i * 190, 1440), slabAt(360 + i * 190, i < 3 ? -900 : -2600)]);
  for (let i = 0; i < 14; i++) for (let j = 0; j < 22; j++) {
    // Each row of slabs starts half a slab after the last.
    const [a, b] = [170 + i * 190, 1700 - j * 210 - (i % 2) * 105];
    const slab = [slabAt(a, b), slabAt(a + 190, b), slabAt(a + 190, b - 210), slabAt(a, b - 210)];
    const [x, y] = slab[0]!;
    const chance = rnd();
    if (x < 60 || x > 1640 || y > 1060 || y < 893) continue;
    if (chance < 0.3) dark.push(slab);
    else if (chance > 0.76) pale.push(slab);
    joints.push([slab[0]!, slab[1]!]);
  }
  return [joints, dark, pale];
}

/** Lights standing on their heads in the wet: each a soft column as wide as it, in thin level rows, the brightest at the top, that break and fade as they come. */
function glints(k: Kit, g: PrintContext, pools: readonly (readonly [x: number, from: number, to: number, w: number, strong: number])[], seed: number): void {
  const rnd = dice(seed);
  const [side, low, body, core] = [0, 1, 2, 3].map(() => new Path2D()) as [Path2D, Path2D, Path2D, Path2D];
  const row = (path: Path2D, x: number, y: number, w: number, h: number): void => {
    path.moveTo(x - w, y);
    path.lineTo(x - w * 0.7, y - h);
    path.lineTo(x + w * 0.76, y - h);
    path.lineTo(x + w, y);
    path.lineTo(x + w * 0.7, y + h);
    path.lineTo(x - w * 0.74, y + h);
  };
  for (const [x, from, to, w, strong] of pools) {
    const long = to - from;
    k.glow(x, from + long * 0.36, w * 2.1, C.lamp.amber + (strong > 0.7 ? 'c0' : '70'), (long * 0.66) / (w * 2.1));
    for (let y = from + 1; y < to; y += 2.6) {
      const t = (y - from) / long;
      const u = x + (rnd() - 0.5) * w * 0.2;
      if (rnd() < 0.22) row(side, x + (rnd() - 0.5) * w * 4, y, w * (0.3 + rnd() * 0.8), 0.9);
      // A dark gap, the wider the nearer.
      if (rnd() < 0.05 + t * 0.2) {
        y += 1 + rnd() * 5 * t;
        continue;
      }
      if (rnd() > strong * 1.5 - t * 0.8) continue;
      row(t > 0.5 ? low : body, u, y, w * (0.86 + rnd() * 0.36), 1.5);
      if (rnd() < strong * 1.2 - t * 0.9) row(core, u, y, w * (0.5 + rnd() * 0.26), 1.4);
    }
  }
  for (const [tone, path] of [[C.wet.gleam + '70', side], [C.wet.gleam + '80', low], [C.wet.gleam + 'c8', body], [C.wet.bright + 'e0', core]] as const) fill(g, tone, path);
}

/** The wet ground, and what stands on its head in it. What stands on it, the hedge, the block, is drawn after it and trims it. */
function pavement(k: Kit, g: PrintContext): void {
  flat(g, PAVED, k.linear(0, 890, 0, 1030, C.wet.far, C.wet.sky, C.wet.blue, C.wet.deep));
  flat(g, '560,938 640,900 1560,900 1560,1050 560,1050', k.linear(560, 0, 1300, 0, C.wet.warm + '00', C.wet.warm + 'a0', C.wet.warm + 'e0'));
  k.glow(1180, 950, 230, C.wet.door + 'f8', 0.4);
  const [, deep, light] = slabs();
  lay(g, C.wet.deep + '50', deep);
  lay(g, C.wet.pale + '2c', light);
  /** What is dark stands on its head too: x, from, how wide, how far down. */
  const dark = (x: number, y: number, w: number, deep: number, tone: string = C.wet.line): void => lay(g, k.linear(0, y, 0, y + deep, tone + 'b0', tone + '70', tone + '00'), [box(x - w / 2, y, w, deep)]);
  for (const x of POSTS) dark(x, nearFoot(x), (12 * (x - WAY)) / 780, 96);
  for (const x of POSTS.slice(1).map(across)) dark(x, farFoot(x), (9 * (x - WAY)) / 650, 60);
  // The hall's glass doors, pane by pane, between their uprights.
  for (const [x0, x1] of [[1074, 1121], [1128, 1160], [1165, 1201], [1207, 1252], [1260, 1290]] as const) {
    const y = 914 + (x0 - 1067) * 0.045;
    lay(g, k.linear(0, y, 0, 1022, C.hall.wall + 'f0', C.hall.wall + 'b8', C.wet.gleam + '60', C.wet.gleam + '00'), [[[x0, y], [x1, y + 2], [x1 + 1, 1022], [x0 - 1, 1022]]]);
  }
  for (const [x, w] of [[1068, 8], [1093, 11], [1124.5, 7], [1163, 4.5], [1204, 5], [1256, 7], [1295, 6]] as const) dark(x, 916 + (x - 1067) * 0.045, w, 84, C.canopy.line);
  flat(g, '596,944 835,966 1051,952 1051,968 835,986 640,966', C.wet.line + '40');
  const rnd = dice(33);
  const [pale, warm] = [new Path2D(), new Path2D()];
  for (let i = 0; i < 80; i++) dash(pale, 120 + rnd() * 900, 903 + rnd() ** 0.7 * 118, 6 + rnd() * 24, 1.8);
  for (let i = 0; i < 60; i++) dash(warm, 1050 + rnd() * 300, 930 + rnd() * 92, 3 + rnd() * 15, 1.6);
  fill(g, C.wet.pale + '60', pale);
  fill(g, C.wet.gleam + '58', warm);
}

function gleams(k: Kit, g: PrintContext): void {
  glints(k, g, POOLS, 34);
  // The joints cut it, the clearer the nearer.
  rule(g, k.linear(0, 908, 0, 1016, C.wet.line + '18', C.wet.line + '70', C.wet.line + 'b0'), 1.4, slabs()[0]);
}

/** The guiding strip along the way, its ribs running with it. */
function guide(k: Kit, g: PrintContext): void {
  const faded = (tone: string): CanvasGradient => k.linear(190, 0, 700, 0, tone + '00', tone + 'a0', tone);
  const strip = (y: number) => line(WAY, 600, y);
  lay(g, k.linear(190, 0, 900, 0, C.guide.far + '00', C.guide.far, C.guide.near, C.guide.shade, C.guide.shade), [[[190, strip(966)(190)], [960, strip(966)(960)], [960, strip(983)(960)], [190, strip(983)(190)]]]);
  rule(g, faded(C.guide.line), 1.5, [966, 971.5, 977, 983].map((y) => [[190, strip(y)(190)], [960, strip(y)(960)]]));
  rule(g, faded(C.guide.lit), 1.3, [969, 974.5, 980].map((y) => [[190, strip(y)(190)], [960, strip(y)(960)]]));
}

/** The platform the train stands at, its guiding strip bending away; beyond the strip the same wet slabs run on to a thin edge. */
function platform(k: Kit, g: PrintContext): void {
  k.wash('82,888! 120,900 160,925 200,958 240,996 282,1050! 204,1050! 176,1004 140,952 112,918 84,896', C.wet.line + '48');
  k.wash('-20,1050! -20,900! 40,887! 70,889! 84,896 106,918 128,952 152,1000 172,1050!', k.linear(0, 890, 0, 1030, C.platform.far, C.platform.mid, C.platform.near));
  k.ink('-20,934 40,930 104,936;-20,962 50,958 116,962;-20,992 60,990 128,992;40,900 30,930 18,962 -10,1010;84,897 88,930 90,960 92,1010', C.wet.line + 'a0', 1.7);
  glints(k, g, [[66, 906, 1034, 9, 1]], 36);
  k.ink('-20,946 50,944 110,948;-20,976 50,974 120,977;-20,1008 60,1007 130,1010', C.wet.line + 'a0', 1.6);
  k.wash('62,889! 78,890 98,900 128,925 160,962 190,1000 218,1050! 134,1050! 122,1004 106,950 92,914 76,896', k.linear(0, 890, 0, 1030, C.guide.far, C.guide.near, C.guide.shade));
  k.ink('70,890 92,902 112,928 136,968 158,1004 178,1050;74,892 88,906 104,934 120,972 134,1010 146,1050;72,892 86,908 100,940 112,980 124,1050;72,891 90,906 108,934 126,972 146,1012 160,1050', C.guide.line, 1.9);
  // Across it, slab by slab.
  k.ink('88,908 106,906;97,926 128,924;107,952 153,952;116,984 179,984;124,1016 202,1016', C.guide.line + 'b0', 1.6);
  k.ink('62,889 78,896 94,914 108,950 122,1000 134,1050;64,888 98,900 128,925 160,962 190,1000 218,1050', C.wet.line, 2.4);
  k.ink('82,888 122,900 162,925 202,958 242,996 284,1050', C.wet.line + 'c0', 2);
  k.ink('84,887 124,899 164,924 204,957 244,995 286,1050', C.wet.pale + '80', 1.2);
  // Quiet where the small line is set.
  k.glow(200, 1014, 230, C.wet.deep + 'c0', 0.12);
}

// ---- The block ----

function walls(k: Kit, g: PrintContext): void {
  // The roof runs on behind the wall that hides its end.
  lay(g, C.soffit.near, [[fore(0.091, 0.907), at(0.091, 0.907, 0.9), at(0.5, 0.907, 0.9), fore(0.5, 0.907)]]);
  lay(g, C.wall.back, [front(0.13, 0, 0, 0.907, OUT + 0.03), front(0.14, 0, -4.3, -3.9, OUT + 0.03)]);
  lay(g, C.slab.roofEnd, [side(0, 0.9, 0.907, 1.03, 0.091)]);
  // The end wall, the last blue light on it, and the lamps' warmth at its foot.
  const end = side(OUT, 4.2, GROUND - 0.1, 0.86, END_WALL);
  lay(g, k.linear(0, 20, 0, 930, C.wall.endHigh, C.wall.end, C.wall.end, C.wall.endLow, C.wall.endWarm), [end]);
  const seams: At[][] = each((s) => [gable(-s - 0.06, 1.05), gable(-s - 0.06, 4)]);
  for (const z of [1.05, 1.8, 2.62]) seams.push([gable(0.84, z), gable(-4.2, z)]);
  rule(g, C.wall.seam, 1.7, seams);
  // Its windows: set in, so that the head and the far jamb show.
  const rnd = dice(17);
  const [heads, jambs, frames, panes, folds, shades] = [[], [], [], [], [], []] as At[][][];
  STOREYS.forEach((s) => {
    const [y0, y1] = [-s + 0.2, -s + 0.62];
    heads!.push(side(1.8, 2.62, y1 - 0.05, y1 + 0.02, END_WALL));
    jambs!.push(side(2.53, 2.62, y0, y1 - 0.03, END_WALL));
    frames!.push(side(1.8, 2.54, y0 - 0.03, y1 - 0.05, END_WALL));
    for (const [z0, z1] of [[1.85, 2.13], [2.2, 2.48]] as const) {
      panes!.push(side(z0, z1, y0 + 0.02, y1 - 0.09, END_WALL));
      for (let i = 0; i < 4; i++) {
        const z = z0 + 0.03 + i * 0.062 + rnd() * 0.02;
        const lean = (rnd() - 0.5) * 0.05;
        (rnd() < 0.55 ? folds : shades)!.push([gable(y0 + 0.02, z + lean), gable(y1 - 0.09, z)]);
      }
    }
  });
  lay(g, C.window.head, heads!);
  lay(g, C.wall.jamb, jambs!);
  lay(g, C.window.frame, frames!);
  lay(g, C.window.lit, panes!);
  rule(g, C.window.pale + 'c0', 4, folds!);
  rule(g, C.window.fold + 'a0', 2.4, shades!);
  rule(g, C.window.frame, 2, each((s) => [gable(-s + 0.17, 1.78), gable(-s + 0.17, 2.62)]));
  // The front beside the balconies, faced with stone from the first floor down.
  lay(g, k.linear(0, 20, 0, 900, C.wall.lit, C.wall.lit, C.wall.pale), [front(0.02, END_WALL, GROUND, 0.86, OUT)]);
  const [stones, dark, light, joints, darkJoints] = [[], [], [], [], []] as At[][][];
  const [step, tall] = [0.152, -0.054];
  for (let row = 0; row < 28; row++) {
    const [y1, y0] = [tall - row * step, tall - (row + 1) * step];
    joints!.push([out(0, y0), out(END_WALL, y0)]);
    darkJoints!.push([out(END_WALL, y0), gable(y0, 1.05)]);
    const cut = row % 2 ? 0.045 + rnd() * 0.02 : 0.085 + rnd() * 0.03;
    const cutZ = OUT + (row % 2 ? 0.17 : 0.36) + rnd() * 0.04;
    joints!.push([out(-cut, y0), out(-cut, y1)]);
    darkJoints!.push([gable(y0, cutZ), gable(y1, cutZ)]);
    const pick = rnd();
    (pick < 0.4 ? light : stones)!.push(front(0, -cut, y0, y1, OUT));
    if (pick > 0.6) light!.push(front(-cut, END_WALL, y0, y1, OUT));
    if (rnd() < 0.45) dark!.push(side(rnd() < 0.5 ? OUT : cutZ, 1.05, y0, y1, END_WALL));
  }
  const faced: At[] = [out(0, tall), out(END_WALL, tall), out(END_WALL, -4.3), out(0, -4.3)];
  lay(g, C.stone.body, [faced]);
  lay(g, C.stone.shade, stones!);
  lay(g, C.stone.light, light!);
  lay(g, C.stone.end, [side(OUT, 1.05, -4.3, tall, END_WALL)]);
  lay(g, C.stone.endDark, dark!);
  rule(g, C.stone.joint + 'b0', 1.5, joints!);
  rule(g, C.stone.endJoint + 'b0', 1.5, darkJoints!);
  rule(g, C.wall.edge, 1.8, [[out(0, 0.8), out(0, -4.2)], [gable(tall, 1.05), gable(-4.2, 1.05)]]);
  rule(g, C.wall.glint, 1.6, [[out(END_WALL, 0.8), out(END_WALL, -4.2)]]);
  // The roof's edge, a bright line and a dark one.
  const [top, under] = [0.87, 0.835];
  rule(g, C.wall.glint, 4, [[out(0.03, top), out(END_WALL, top)]]);
  rule(g, C.wall.capEnd, 4, [[out(END_WALL, top), gable(top, 4.2)]]);
  rule(g, C.wall.line, 2.6, [[out(0.02, under), out(END_WALL, under), gable(under, 4.2)]]);
}

/** A storey's windows, from the near end: where, and how light each pane is, 0 a drawn curtain in the dark to 3 the brightest. */
const BAYS: readonly (readonly [near: number, far: number, light: readonly string[]])[] = [
  [0.145, 0.81, ['3301', '3221', '2321', '3110', '3221']],
  [1.27, 1.84, ['321', '310', '230', '321', '331']],
  [2.03, 2.5, ['21', '21', '31', '30', '20']],
];

/** What lies behind the balconies' fronts: wall, ceiling, windows, the screens between two flats. */
function recesses(k: Kit, g: PrintContext): void {
  lay(g, k.linear(945, 0, 1355, 0, C.wall.backFar, C.wall.back, C.wall.backLit), each((s) => front(0.1, LONG, -s, ceiling(s), DEEP)));
  lay(g, C.wall.shadow + '80', each((s) => front(0.1, LONG, ceiling(s) - 0.05, ceiling(s), DEEP)));
  // The wall's two ends, which come forward; the near one has the rain pipe.
  lay(g, k.linear(0, 300, 0, 730, C.wall.pale, C.wall.lit, C.wall.pale), [front(LONG + 0.09, LONG - 0.03, -4.05, 0.86, OUT)]);
  lay(g, C.wall.backFar, [side(OUT, DEEP, -4.05, 0.86, LONG - 0.03)]);
  lay(g, C.wall.jut, each((s) => front(0.1, 0, -s, s ? ceiling(s) : 0.83, OUT)));
  lay(g, C.wall.lit, each((s) => front(0.05, 0.025, -s, s ? ceiling(s) : 0.76, OUT)));
  rule(g, C.wall.edge, 1.7, every((s) => [[out(0.1, -s), out(0.1, ceiling(s) - 0.05)], [out(0.022, -s), out(0.022, ceiling(s) - 0.05)], [out(LONG - 0.03, -s), out(LONG - 0.03, ceiling(s))]]));
  // The windows and their curtains.
  const rnd = dice(29);
  const [frames, panes, folds, shades] = [[], [[], [], [], []], [], []] as [At[][], At[][][], At[][], At[][]];
  for (const [near, far, light] of BAYS) for (const s of STOREYS) {
    const [foot, head] = [-s + 0.02, -s + 0.79];
    frames.push(front(near - 0.02, far + 0.02, foot, head + 0.025, DEEP));
    const count = light[s]!.length;
    const step = (far - near) / count;
    for (let i = 0; i < count; i++) {
      const tone = Number(light[s]![i]);
      const [a, b] = [near + i * step + 0.012, near + (i + 1) * step - 0.012];
      panes[tone]!.push(front(a, b, foot, head - 0.02, DEEP));
      for (let f = 0; f < 4; f++) {
        const x = a + ((f + 0.2 + rnd() * 0.6) * (b - a)) / 4;
        (tone > 1 && rnd() < 0.55 ? folds : shades).push([at(x + (rnd() - 0.5) * 0.012, foot, DEEP), deep(x, head - 0.02)]);
      }
    }
  }
  lay(g, C.window.frame, frames);
  [C.window.dark, C.window.dim, C.window.lit, C.window.bright].forEach((tone, i) => lay(g, tone, panes[i]!));
  rule(g, C.window.pale + 'b0', 4, folds);
  rule(g, C.window.fold + '80', 2.2, shades);
  // Screens.
  const screens = [1.0, 1.955];
  lay(g, C.wall.screen, every((s) => screens.map((x) => side(0.26, DEEP, -s, ceiling(s), x))));
  lay(g, C.wall.screenBlue, every((s) => screens.map((x) => side(0.29, DEEP - 0.05, -s, -s + 0.66, x))));
  lay(g, C.wall.lit, every((s) => screens.map((x) => front(x, x + 0.035, -s, ceiling(s), 0.26))));
  rule(g, C.wall.edge, 1.8, every((s) => screens.flatMap((x) => [[at(x, -s, 0.26), at(x, ceiling(s), 0.26)], [deep(x, -s), deep(x, ceiling(s))], [at(x, -s + 0.66, 0.29), deep(x, -s + 0.66)]])));
}

/** Where each storey's ceiling has its lamps. */
const DOWNLIGHTS = [0.3, 1.42, 2.3];

function ceilings(k: Kit, g: PrintContext): void {
  const all = each((s) => {
    const [y, x] = [ceiling(s), s ? 0 : 0.091];
    return [fore(x, y), fore(LONG, y), out(LONG, y), deep(LONG - 0.06, y), deep(0.13, y), out(x, y)];
  });
  lay(g, k.linear(930, 0, 1350, 0, C.soffit.far, C.soffit.mid, C.soffit.near), all);
  clip(g, all);
  for (const s of STOREYS) DOWNLIGHTS.forEach((x, i) => {
    const [u, v] = at(x, ceiling(s), 0.36);
    k.glow(u, v, 78 - i * 16, C.lamp.orange + 'a8', 0.55, -0.35 + s * 0.06);
  });
  g.restore();
  rule(g, C.wall.line + 'c0', 1.6, each((s) => [deep(LONG - 0.06, ceiling(s)), deep(0.13, ceiling(s))]));
  // A lamp's ring and its white heart, flat against the ceiling.
  const discs = (r: number): Path2D => {
    const path = new Path2D();
    for (const s of STOREYS) for (const x of DOWNLIGHTS) {
      const [u, v] = at(x, ceiling(s), 0.36);
      const w = r / (1 + 0.1955 * x);
      path.moveTo(u + w, v);
      path.ellipse(u, v, w, w * (0.52 - s * 0.05), 0, 0, 7);
    }
    return path;
  };
  fill(g, C.lamp.orange, discs(8.4));
  fill(g, C.lamp.white, discs(6.4));
}

/** What people keep on their balconies: plants, and which of them each leaf belongs to, the larger the oftener. */
const PLANTS = numbers('1300,84,30,24 1118,334,18,9 950,326,9,6 1310,364,34,14 964,417,13,7 1058,470,24,17 1050,594,28,11 985,706,17,14 1234,674,24,13 1132,700,15,8');
const POTS = [0, 0, 0, 3, 5, 0, 1, 6, 3, 7, 0, 8, 5, 2, 0, 3, 9, 8, 6, 4, 0, 5, 3, 7];
function balconyThings(k: Kit, g: PrintContext): void {
  lines(g, C.wood.dark, 3.4, '1302,112 1298,84;1306,112 1316,82;1300,104 1284,86');
  // Leaning against the light of the rooms behind.
  foliage(g, 680, 7.7, 40, (rnd, i) => {
    const [x, y, w, h] = PLANTS[POTS[i % POTS.length]!]!;
    const [a, r] = [rnd() * 6.3, rnd() ** 0.6];
    const v = Math.sin(a) * r;
    return [x + Math.cos(a) * r * w, y + v * h - Math.cos(a) * r * w * 0.25, 0.26 + v * 0.2 + (rnd() < 0.24 ? 0.4 : 0)];
  });
  // The wash hung out under the ceiling, on the fourth.
  const pole = line(FRONT, 1318, 481);
  rule(g, C.linen.pole, 3, [[[1200, pole(1200)], [1324, pole(1324)]]]);
  const shirt = (x: number, w: number, h: number, tone: string, shade: string): void => {
    const y = pole(x) + 6;
    k.wash(`${x - w * 0.24},${y}! ${x},${y + 4} ${x + w * 0.24},${y - 2}! ${x + w * 0.62},${y + 4}! ${x + w * 0.55},${y + 15}! ${x + w * 0.42},${y + 12}! ${x + w * 0.42},${y + h}! ${x - w * 0.42},${y + h + 3}! ${x - w * 0.42},${y + 14}! ${x - w * 0.6},${y + 18}! ${x - w * 0.62},${y + 7}!`, tone);
    k.ink(`${x + w * 0.24},${y + 14} ${x + w * 0.18},${y + h * 0.6} ${x + w * 0.28},${y + h};${x - w * 0.16},${y + 18} ${x - w * 0.1},${y + h}`, shade, 2.6);
    k.ink(`${x - 6},${y} ${x},${y - 5} ${x + 6},${y - 2}`, C.linen.pole, 1.6);
  };
  shirt(1220, 17, 40, C.linen.blue, C.linen.blueShade);
  shirt(1239, 17, 42, C.linen.white, C.linen.whiteShade);
  shirt(1256, 17, 36, C.linen.navy, C.linen.navyShade);
  shirt(1283, 17, 40, C.linen.white, C.linen.whiteShade);
  shirt(1302, 17, 40, C.linen.navy, C.linen.navyShade);
}

function balconies(k: Kit, g: PrintContext): void {
  const RAIL = 0.326;
  const panes = 13;
  const glass = each((s) => front(0, LONG, -s + 0.02, -s + RAIL - 0.02, 0));
  // Glass: the room through it, and the blue evening on it.
  lay(g, k.linear(925, 0, 1325, 0, C.glass.far + 'a8', C.glass.body + '94', C.glass.body + '80'), glass);
  clip(g, glass);
  // Where a room is lit its warmth comes through.
  lay(g, C.window.lit + '4c', BAYS.flatMap(([near, far, light]) => every((s) => [...light[s]!].flatMap((tone, i, all) => (tone > '1' ? [front(near + (i * (far - near)) / all.length, near + ((i + 1) * (far - near)) / all.length, -s, -s + 0.6, DEEP)] : [])))));
  const [pale, dark] = [[], []] as [At[][], At[][]];
  const rnd = dice(5);
  for (const s of STOREYS) for (let i = 0; i < panes; i++) {
    const [a, b] = [(i * LONG) / panes, ((i + 1) * LONG) / panes];
    const chance = rnd();
    if (chance < 0.4) pale.push([fore(a + (b - a) * 0.2, -s + RAIL), fore(a + (b - a) * 0.75, -s + RAIL), fore(a + (b - a) * 0.98, -s), fore(a + (b - a) * 0.5, -s)]);
    else if (chance > 0.72) dark.push(front(a, b, -s, -s + RAIL, 0));
  }
  lay(g, C.glass.pale + '34', pale);
  lay(g, C.glass.deep + '58', dark);
  // The pink cloud once more, over the way it lies in the sky.
  k.cloud('1002,424 1016,408 1030,396 1046,386 1060,388 1050,402 1030,414 1016,426;928,556 940,544 956,538 976,540 960,552 944,560;1000,300 1012,290 1024,292 1012,302;1196,452 1214,440 1232,436 1222,448', C.cloud.lit + '88', 5, 4);
  g.restore();
  lay(g, k.linear(0, 90, 0, 700, C.glass.end, C.glass.end, C.glass.endLow), each((s) => side(0, OUT - 0.05, -s + 0.02, -s + RAIL - 0.02, 0)));
  // The floors' edges: pale to the front, blue round the corner, where the canopy is not in their place.
  const floors = STOREYS.slice(0, 4);
  lay(g, k.linear(925, 0, 1330, 0, C.slab.far, C.slab.body, C.slab.near), floors.map((s) => front(0, LONG, -s - 0.12, -s, 0)));
  lay(g, C.slab.end, floors.map((s) => side(0, OUT, -s - 0.12, -s, 0)));
  rule(g, C.slab.glint, 1.7, floors.flatMap((s) => [[fore(LONG, -s - 0.115), fore(0, -s - 0.115)], [fore(0, -s), fore(0, -s - 0.12)]]));
  // Posts and rails.
  const round = (y: number): At[][] => each((s) => [fore(LONG, y - s), fore(0, y - s), at(0, y - s, OUT - 0.04)]);
  const posts: At[][] = [];
  for (const s of STOREYS) {
    for (let i = 0; i <= panes; i++) posts.push([fore((i * LONG) / panes, -s + 0.02), fore((i * LONG) / panes, -s + RAIL)]);
    posts.push([at(0, -s + 0.02, OUT - 0.06), at(0, -s + RAIL, OUT - 0.06)]);
  }
  rule(g, C.rail.dark, 3, posts);
  rule(g, C.rail.warm, 1.2, posts.map(([a, b]) => [[a![0] + 1.6, a![1]], [b![0] + 1.6, b![1]]]));
  rule(g, C.wall.line, 2.4, round(0.012));
  rule(g, C.rail.dark, 4.4, round(RAIL - 0.012));
  rule(g, C.rail.pale, 2.4, round(RAIL));
  // The roof stands out as far as they do.
  lay(g, k.linear(925, 0, 1300, 0, C.slab.far, C.slab.body), [front(0.091, LONG + 0.05, 0.907, 1.03, 0)]);
  lay(g, C.slab.roofEnd, [side(0, OUT + 0.02, 0.907, 1.03, 0.091)]);
  rule(g, C.wall.line, 2.8, [[fore(LONG + 0.05, 1.03), fore(0.091, 1.03), at(0.091, 1.03, 0.78)]]);
  rule(g, C.wall.glint, 3, [[fore(LONG + 0.05, 1.05), fore(0.091, 1.05)]]);
  rule(g, C.wall.capEnd, 3, [[fore(0.091, 1.05), at(0.091, 1.05, 0.78)]]);
  rule(g, C.slab.glint, 1.6, [[fore(LONG + 0.05, 0.912), fore(0.091, 0.912), fore(0.091, 1.02)]]);
}

// ---- The entrance ----

/** The top of the hall's glass. */
const LINTEL = -4.21;
const HALL: At[] = [deep(1.652, GROUND), deep(0.377, GROUND), deep(0.377, LINTEL), deep(1.652, LINTEL)];

function hall(k: Kit, g: PrintContext): void {
  clip(g, [HALL]);
  g.fillStyle = k.linear(1060, 0, 1295, 0, C.hall.amber, C.hall.wall, C.hall.lit, C.hall.lit, C.hall.wall, C.hall.amber);
  g.fillRect(1050, 740, 260, 200);
  flat(g, '1050,800 1300,790 1300,740 1050,760', C.hall.ceiling);
  lines(g, C.hall.line + 'a0', 1.6, '1060,802 1300,788;1080,786 1200,798;1180,770 1290,792;1130,776 1130,800');
  // The back of it: a niche with shelves, the letter boxes, the way to the lift; then the floor.
  flat(g, '1076,794 1098,794 1098,850 1076,850', C.hall.niche + 'b0');
  flat(g, '1128,822 1160,820 1160,908 1128,910', C.hall.niche);
  flat(g, '1131,826 1148,825 1148,846 1131,847;1131,853 1148,852 1148,876 1131,877;1131,883 1148,882 1148,902 1131,903', C.hall.wall);
  flat(g, '1186,812 1202,811 1202,906 1186,907;1229,835 1252,834 1252,904 1229,905;1262,816 1292,815 1292,900 1262,902', C.hall.niche);
  flat(g, '1206,818 1228,817 1228,905 1206,906', C.hall.white);
  lines(g, C.hall.line, 1.5, '1186,870 1202,870;1229,856 1252,855;1229,878 1252,878;1262,860 1292,858;1277,816 1277,900;1212,826 1212,900');
  flat(g, '1050,912 1160,908 1300,902 1300,950 1050,950', C.hall.floor);
  k.glow(1200, 916, 80, C.lamp.white + 'c0', 0.2);
  lines(g, C.lamp.white, 3, '1136,786 1146,785;1184,793 1194,792;1210,780 1222,779;1262,786 1274,785;1150,797 1158,796');
  // Two plants in pots.
  k.wash('1082,890! 1109,890! 1106,914! 1086,914!', C.hall.pot);
  flat(g, '1097,890 1109,890 1106,914 1097,914', C.hall.potLit);
  k.ink('1096,890 1094,868 1090,850;1097,890 1100,866 1106,846;1096,888 1098,860 1098,840', C.wood.dark, 2.6);
  foliage(g, 170, 7, 71, (rnd) => {
    const [a, r] = [rnd() * 6.3, Math.sqrt(rnd())];
    return [1097 + Math.cos(a) * r * 19, 846 + Math.sin(a) * r * 27, 0.55 - Math.sin(a) * r * 0.25 + rnd() * 0.25];
  });
  flat(g, '1262,886 1292,885 1292,902 1262,904', C.hall.wall);
  foliage(g, 90, 6.6, 72, (rnd) => [1262 + rnd() * 28, 836 + rnd() * 50, 0.5 + rnd() * 0.3]);
  foliage(g, 60, 5.4, 73, (rnd) => [1234 + rnd() * 16, 858 + rnd() * 26, 0.55 + rnd() * 0.25]);
  g.restore();
}

function entrance(k: Kit, g: PrintContext): void {
  // Stone to either side: cool out by the way, warm under the lamps.
  const [left, right] = [front(3.52, 1.72, GROUND, -4.1, OUT), front(0.36, END_WALL, GROUND, -4.15, OUT)];
  lay(g, k.linear(862, 0, 1060, 0, C.stone.cool, C.stone.cool, C.stone.dusk, C.stone.warm), [left]);
  lay(g, k.linear(1285, 0, 1400, 0, C.stone.warm, C.stone.warm, C.stone.dusk), [right]);
  lay(g, C.stone.return, [side(OUT, DEEP, GROUND, -4.1, 1.72), front(1.74, 1.64, GROUND, -4.1, DEEP)]);
  lay(g, k.linear(1060, 0, 1330, 0, C.canopy.soffit, C.canopy.soffitLit, C.canopy.soffit), [front(1.74, 0.34, LINTEL, -4.1, DEEP)]);
  lay(g, k.linear(1400, 0, 1550, 0, C.stone.cool, C.stone.foot, C.stone.warm), [side(OUT, 3.6, GROUND, -4.3, END_WALL)]);
  const joints: At[][] = [];
  const [dull, light] = [[], []] as [At[][], At[][]];
  const rnd = dice(23);
  const course = 0.103;
  for (let i = 1; i < 12; i++) {
    const [y0, y1] = [GROUND + (i - 1) * course, GROUND + i * course];
    const shift = (i % 2) * 0.09;
    const stone = (corners: At[]): void => void (rnd() < 0.4 && (rnd() < 0.5 ? dull : light).push(corners));
    joints.push([out(3.52, y1), out(3.12, y1)], [out(2.2, y1), out(1.72, y1)], [out(1.72, y1), deep(1.72, y1)], [out(0.36, y1), out(END_WALL, y1), gable(y1, 3.4)]);
    for (const [x, w] of [[3.52, 0.2], [3.32, 0.2], [2.2, 0.17], [2.03, 0.17], [1.89, 0.16], [0.35, 0.17], [0.18, 0.17], [0.01, 0.15]] as const) {
      const [a, b] = [x - shift, Math.max(x - w - shift, x > 0.4 ? 1.72 : END_WALL)];
      joints.push([out(a, y0), out(a, y1)]);
      stone(front(a, b, y0, y1, OUT));
    }
    for (let z = 0.75; z < 3.3; z += 0.42) {
      joints.push([gable(y0, z + shift * 2), gable(y1, z + shift * 2)]);
      stone(side(z + shift * 2, z + 0.42 + shift * 2, y0, y1, END_WALL));
    }
  }
  lay(g, C.stone.return + '48', dull);
  lay(g, C.stone.light + '58', light);
  // Their lamps' light runs down it and is lost.
  for (const [x, y, r] of [[1022, 814, 46], [1328, 796, 52], [1375, 766, 46]] as const) {
    k.glow(x, y + 24, r, C.lamp.sconce + 'd8', 1.2);
    k.glow(x, y + 14, r * 0.42, C.lamp.pale + 'e0', 1.5);
  }
  rule(g, C.stone.line + '70', 1.1, joints);
  flat(g, '1018,808 1027,808 1028,814 1017,814;1323,789 1333,789 1334,796 1322,796;1370,760 1380,760 1381,766 1369,766', C.post.dark);
  flat(g, '1018,813 1027,813 1027,816.5 1018,816.5;1323,795 1333,795 1333,799 1323,799;1370,765 1380,765 1380,769 1370,769', C.lamp.white);
  // The caretaker's window, its curtain drawn.
  const window = front(3.1, 2.24, -5.2, -4.3, OUT);
  lay(g, C.window.frame, [window]);
  const [folds, shades] = [[], []] as [At[][], At[][]];
  lay(g, k.linear(900, 0, 985, 0, C.window.dim, C.window.lit, C.window.bright, C.window.lit), [[3.02, 2.8], [2.78, 2.56], [2.52, 2.28]].map(([a, b]) => front(a!, b!, -5.2, -4.36, OUT)));
  for (let i = 0; i < 16; i++) {
    const x = 2.99 - i * 0.045 - rnd() * 0.02;
    (rnd() < 0.5 ? folds : shades).push([out(x + rnd() * 0.02, -5.2), out(x, -4.36)]);
  }
  rule(g, C.window.pale + 'a0', 3.4, folds);
  rule(g, C.window.fold + '90', 2.2, shades);
  // The hall's glass: uprights, the rail over its doors, the doors.
  const [frame, thin] = [[], []] as [At[][], At[][]];
  for (const x of [1.652, 1.278, 0.566, 0.377]) frame.push([deep(x, GROUND), deep(x, LINTEL)]);
  frame.push([deep(1.652, LINTEL), deep(0.377, LINTEL)], [deep(1.278, -4.5), deep(0.566, -4.5)], [deep(1.652, GROUND + 0.02), deep(1.278, GROUND + 0.02)], [deep(0.566, GROUND + 0.02), deep(0.377, GROUND + 0.02)]);
  for (const x of [1.03, 0.806]) thin.push([deep(x, GROUND + 0.02), deep(x, -4.5)]);
  thin.push([deep(0.92, -4.5), deep(0.92, LINTEL)], [deep(1.25, GROUND + 0.02), deep(0.59, GROUND + 0.02)]);
  rule(g, C.window.frame, 5.4, frame);
  rule(g, C.window.frame, 3.4, thin);
  rule(g, C.lamp.bronze, 1.3, [...frame.slice(0, 4), ...thin.slice(0, 2)].map(([a, b]) => [[a![0] + 2.4, a![1]], [b![0] + 2.4, b![1]]]));
  lines(g, C.window.frame, 2, '1194,862 1194,880;1211,860 1211,878');
}

function canopy(k: Kit, g: PrintContext): void {
  const [near, far, z, high, low] = [0.14, 2.78, -0.1, -3.97, -4.13];
  const soffit: At[] = [at(near, low, z), at(far, low, z), deep(far, low), deep(0, low), at(near, low, OUT + 0.1)];
  lay(g, k.linear(910, 0, 1340, 0, C.canopy.soffitFar, C.canopy.soffit, C.canopy.soffitLit, C.canopy.soffit), [soffit]);
  clip(g, [soffit]);
  const lamps = [0.66, 1.14, 1.8].map((x) => at(x, low, 0.3));
  for (const [x, y] of lamps) k.glow(x, y, 70, C.lamp.orange + 'c0', 0.36);
  rule(g, C.canopy.line + '90', 1.5, [0.7, 1.3, 1.9].map((x) => [at(x, low, z), deep(x - 0.1, low)]).concat([[at(far, low, 0.3), at(near, low, 0.3)]]));
  g.restore();
  g.fillStyle = C.lamp.white;
  for (const [x, y] of lamps) k.wash(`${x - 8},${y} ${x},${y - 3} ${x + 8},${y - 0.6} ${x},${y + 2.6}`, C.lamp.white, C.lamp.orange, 1.6);
  // A column under its far end.
  const [head, foot] = [fore(2.5, low), fore(2.5, GROUND)];
  lay(g, k.linear(head[0] - 6, 0, head[0] + 7, 0, C.post.dark, C.post.pale, C.post.dark, C.post.warm), [[[head[0] - 6, head[1]], [head[0] + 7, head[1] - 1], [foot[0] + 7, foot[1]], [foot[0] - 6, foot[1]]]]);
  lay(g, k.linear(900, 0, 1320, 0, C.canopy.far, C.canopy.edge, C.canopy.near), [front(near, far, low, high, z)]);
  lay(g, C.canopy.end, [side(z, OUT, low, high, near)]);
  rule(g, C.canopy.line, 3, [[at(far, high - 0.05, z), at(near, high - 0.05, z), out(near, high - 0.05)]]);
  rule(g, C.canopy.rim, 2, [[at(far, high, z), at(near, high, z), out(near, high)]]);
  rule(g, C.lamp.bronze, 1.7, [[at(far, low, z), at(near, low, z), out(near, low)]]);
}

// ---- What grows and stands before it ----

/**
 * A young tree lit from under: its crown, clump by clump, first a dark mass, before that its thin limbs, before them the leaves, lit
 * in the lower third alone, the more so the nearer to its stem at `x0`; the light comes up as far as `high` and is full at `full`.
 */
function crown(k: Kit, g: PrintContext, clumps: string, limbs: string, [x0, high, full]: readonly [number, number, number], size: number, seed: number, wood: readonly string[]): void {
  const rnd = dice(seed);
  const all = points(clumps);
  // A path for each tone on each side: many small ones are filled sooner than a few vast ones.
  const layers = [0, 1, 2].map(() => LEAVES.map(() => new Path2D()));
  const mass = [0, 1, 2].map(() => new Path2D());
  const third = (x: number): number => (x < x0 - 36 ? 0 : x < x0 + 36 ? 1 : 2);
  for (const [x, y, r] of all) {
    clump(mass[third(x)]!, x, y, r * 1.12, rnd);
    for (let i = 0; i < r; i++) {
      const [a, d] = [rnd() * 6.3, Math.sqrt(rnd()) * r * 1.1];
      const [u, v] = [x + Math.cos(a) * d, y + Math.sin(a) * d * 0.9];
      const up = Math.min(1, Math.max(0, (v - high) / (full - high)));
      // Of each clump the side to the lamp is lit; the evening is on the tops of the others.
      const light = up * (1.02 - Math.abs(u - x0) / 210) * (0.34 + rnd() * 0.72) + Math.sin(a) * (up * 1.6 - 1) * 0.1 + 0.13 + rnd() ** 2 * 0.36;
      const path = layers[third(x)]![light < 0.21 ? 1 : light < 0.4 ? 2 : light < 0.64 ? 3 : light < 0.86 ? 4 : 5]!;
      for (let n = 0; n < 2; n++) leaf(path, u, v, size * (0.75 + rnd() * 0.5), a + n * 1.8 + rnd(), 0.62);
    }
  }
  for (const path of mass) fill(g, C.leaf.shade, path);
  k.locks(limbs, wood, '', 1, '', 0);
  for (const paths of layers) paths.forEach((path, i) => fill(g, LEAVES[i]!, path));
}

/** A square stake frame tied round a young trunk, standing at `y`. */
function stakes(k: Kit, x: number, y: number, s: number): void {
  const post = (x0: number, y0: number, x1: number, y1: number, w: number): void => {
    k.wash(`${x0 - w},${y0}! ${x0 + w},${y0}! ${x1 + w},${y1}! ${x1 - w},${y1}!`, C.wood.body, C.wood.dark, 1.5);
    k.ink(`${x0 - w * 0.3},${y0 + 2} ${(x0 + x1) / 2 - w * 0.3},${(y0 + y1) / 2} ${x1 - w * 0.3},${y1}`, C.wood.lit, w * 0.8);
  };
  post(x - 13 * s, y - 76 * s, x - 24 * s, y, 2.8 * s);
  post(x + 14 * s, y - 76 * s, x + 25 * s, y, 2.8 * s);
  k.wash(`${x - 21 * s},${y - 69 * s}! ${x + 21 * s},${y - 70 * s}! ${x + 21 * s},${y - 63 * s}! ${x - 21 * s},${y - 62 * s}!`, C.wood.body, C.wood.dark, 1.5);
  k.ink(`${x - 19 * s},${y - 66.5 * s} ${x},${y - 67.5 * s} ${x + 19 * s},${y - 67.5 * s}`, C.wood.lit, 2.4 * s);
}

/** A lamp on a short post. */
function bollard(k: Kit, g: PrintContext, x: number, top: number, foot: number, w: number): void {
  const glass = top + (foot - top) * 0.33;
  k.glow(x, (top + glass) / 2, w * 6.5, C.lamp.glow + 'd8');
  lay(g, k.linear(x - w, 0, x + w, 0, C.post.dark, C.post.pale, C.post.dark), [box(x - w, glass, 2 * w, foot - glass), box(x - w, top - w * 0.35, 2 * w, w * 0.6)]);
  lay(g, C.lamp.white, [box(x - w * 0.88, top, w * 1.76, glass - top)]);
  rule(g, C.lamp.gold, 1.6, [[[x + w * 0.5, top], [x + w * 0.5, glass]]]);
}

/** A bed's stone rim along a line of corners, block by block. */
function rim(g: PrintContext, top: readonly At[], tall: number, blocks: readonly number[]): void {
  lay(g, C.stone.curb, [[...top, ...[...top].reverse().map(([x, y]): At => [x, y + tall])]]);
  rule(g, C.stone.curbLit, 2, [top]);
  const cuts: At[][] = [];
  top.slice(1).forEach(([x1, y1], i) => {
    const [x0, y0] = top[i]!;
    for (let n = 1; n < blocks[i]!; n++) {
      const t = n / blocks[i]!;
      const [x, y] = [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
      cuts.push([[x, y + 1], [x, y + tall]]);
    }
  });
  rule(g, C.stone.line, 1.8, cuts);
  rule(g, C.wet.line, 2, [top.map(([x, y]): At => [x, y + tall])]);
}

const HYDRANGEAS = '770,882,9.5 754,892,9 768,891,7 791,888,9 742,906,8.5 758,910,9 783,903,8 801,901,7';
function hydrangeas(g: PrintContext): void {
  const rnd = dice(61);
  const [round, body, lit] = [new Path2D(), new Path2D(), new Path2D()];
  for (const [x, y, r] of points(HYDRANGEAS)) {
    round.moveTo(x + r, y);
    round.arc(x, y, r, 0, 7);
    for (let i = 0; i < 20; i++) {
      const [a, d] = [rnd() * 6.3, Math.sqrt(rnd()) * r * 0.95];
      const [u, v] = [Math.cos(a) * d, Math.sin(a) * d];
      const path = u + v < r * (rnd() * 1.2 - 0.7) ? lit : body;
      path.moveTo(x + u + 1.9, y + v);
      path.arc(x + u, y + v, 1.9, 0, 7);
    }
  }
  for (const [tone, path] of [[C.bloom.shade, round], [C.bloom.body, body], [C.bloom.lit, lit]] as const) {
    fill(g, tone, path);
  }
}

/**
 * A clipped hedge within an outline: a dark hollow, over it a close green mass, and before that small leaves, thickest along the top and
 * about the lamps "x,y,r", whose light they catch in clumps.
 */
function hedge(k: Kit, g: PrintContext, outline: string, [x0, x1, count, seed]: readonly [number, number, number, number], top: (x: number) => number, foot: (x: number) => number, lamps: string, dim: (x: number, y: number) => number = () => 0): void {
  k.wash(outline, C.leaf.dark);
  const near = points(lamps);
  const glow = (x: number, y: number): number => Math.max(0, ...near.map(([u, v, r]) => 1 - Math.hypot(x - u, (y - v) * 1.15) / r));
  const tuft = (x: number, y: number): number => Math.sin(x * 0.31 + y * 0.12) * Math.sin(y * 0.33 - x * 0.09) * 0.17;
  foliage(g, count * 0.42, 8.4, seed, (rnd) => {
    const x = x0 + rnd() * (x1 - x0);
    const v = rnd();
    const y = top(x) + 3 + v * (foot(x) - top(x) - 4);
    return [x, y, 0.32 + tuft(x, y) * 1.4 - v * 0.12 + glow(x, y) * 0.28 + dim(x, y)];
  }, 0.62);
  foliage(g, count, 5.2, seed + 1, (rnd, i) => {
    // A third of them along the clipped top, a third about the lamps, the others anywhere.
    const by = near[i % near.length]!;
    const [a, d] = [rnd() * 6.3, rnd() ** 0.7 * by[2] * 0.8];
    const x = i % 3 === 1 ? Math.min(x1, Math.max(x0, by[0] + Math.cos(a) * d)) : x0 + rnd() * (x1 - x0);
    const [high, low] = [top(x), foot(x) - 2];
    const edge = i % 3 === 0;
    const y = edge ? high + rnd() ** 2 * 9 - 1 : i % 3 === 1 ? Math.min(low, Math.max(high, by[1] + Math.sin(a) * d)) : high + rnd() * (low - high);
    return [x, y, 0.36 + tuft(x, y) + glow(x, y) * 0.5 + (edge ? 0.1 + rnd() * 0.28 : 0) + dim(x, y)];
  }, 0.55);
}

function bed(k: Kit, g: PrintContext): void {
  const [left, right] = [line(WAY, 835, 952), line(END, 835, 952)];
  hedge(k, g, '594,932! 597,888 604,880 700,879 800,877 900,879 1010,878 1024,884 1029,900 1026,942! 835,956!', [598, 1026, 930, 51], (x) => 878 + Math.max(0, 604 - x), (x) => (x < 835 ? left(x) : right(x)) - 2,
    '676,906,70 964,908,56 830,944,50', (x, y) => (x > 736 && x < 806 && y < 916 ? -0.16 : 0));
}

function flowers(k: Kit, g: PrintContext): void {
  hydrangeas(g);
  const [left, right] = [line(WAY, 835, 952), line(END, 835, 952)];
  rim(g, [[590, left(590)], [835, 952], [1051, right(1051)]], 12, [9, 10]);
  k.glow(828, 940, 44, C.lamp.glow + '90', 0.6);
  // The way's nearest post stands before the bed.
  post(k, g, POSTS[0]!, nearTop(721) + 2, nearFoot(721), 13);
}

const CROWN_LEFT =
  '699,716,6 715,720,7 719,679,6 726,770,6 731,684,6 732,720,11 733,697,6 735,676,6 738,780,12 742,732,8 749,693,7 749,708,12 750,768,12 753,790,7 754,652,6 755,725,10 757,799,6 762,742,8 764,647,7 766,783,12 767,697,6 770,721,12 772,751,7 773,623,6 773,678,7 774,769,10 776,737,12 777,817,6 778,657,12 778,708,12 781,789,10 783,685,6 785,644,8 786,670,10 788,763,12 789,627,6 789,730,8 791,701,9 792,811,12 795,748,7 795,776,6 796,643,7 797,658,6 798,786,6 801,713,12 803,735,12 810,748,12 812,655,6 812,723,6 813,689,7 814,674,12 815,704,12 820,644,6 824,662,11 825,631,6 826,753,9 827,695,12 827,730,12 836,683,7 837,706,9 838,630,6 841,645,12 841,663,6 841,735,12 842,720,12 847,796,6 848,676,6 848,761,8 850,615,8 850,820,6 852,747,12 853,690,12 853,805,8 855,650,8 857,719,12 858,772,12 859,704,9 861,792,12 867,737,8 868,648,6 869,674,6 871,723,8 871,781,12 874,766,12 875,750,12 876,637,6 878,794,12 880,709,9 882,737,6 886,778,12 888,696,12 890,751,8 897,678,8 897,812,6 898,738,10 899,785,8 899,798,10 900,773,7 907,693,6 908,681,6 911,729,6 913,669,6';
function treeLeft(k: Kit, g: PrintContext): void {
  crown(k, g, CROWN_LEFT,
    '828,846,2 820,820,1.8 797,796,1.3 770,776,0.7;828,842,2.2 822,800,1.7 798,758,1.2 748,718,0.6;828.6,850,3 829,790,2.2 816,730,1.5 788,650,0.6;829,830,2 836,790,1.6 852,756,1.2 896,700,0.6;' +
      '829,848,2 838,822,1.7 860,802,1.1 896,790,0.6;829,800,1.6 838,740,1.3 848,620,0.6', [830, 722, 806], 5.2, 3, [C.wood.lit, C.wood.warm, C.wood.dark, C.wood.night]);
}

const TRUNK_LEFT = '823,948 824,900 825,868 826,850 828.6,836 831.4,850 832.4,868 833.4,900 836,948';
function trunkLeft(k: Kit, g: PrintContext): void {
  k.wash(TRUNK_LEFT, k.linear(823, 0, 836, 0, C.wood.lit, C.wood.lit, C.wood.body, C.wood.warm, C.wood.dark));
  k.ink('826,852 826.4,866 825.8,880;828.4,868 829,884;826.6,890 827.4,908;830.4,846 831,870 831.4,900;829,896 830,918;826.4,916 827,936;831,908 832.4,940', C.wood.dark, 1.5);
  k.ink('825.4,872 825,892;825,906 824.8,926;828.6,922 828.8,940', C.lamp.gold, 1.6);
  stakes(k, 830, 939, 1);
  foliage(g, 130, 8, 81, (rnd) => {
    const x = 796 + rnd() * 70;
    return [x, 934 + rnd() * 14, 1 - Math.abs(x - 830) / 70];
  }, 0.35);
}

function lamps(k: Kit, g: PrintContext): void {
  bollard(k, g, 407, 889, 926, 3.4);
  bollard(k, g, 306, 885, 914, 2.8);
  bollard(k, g, 685, 893, 957, 6);
  bollard(k, g, 970, 899, 953, 5.4);
}

function bicycle(k: Kit, g: PrintContext): void {
  const wheels = new Path2D();
  const spokes: At[][] = [];
  for (const [x, y] of [[1287, 911], [1340, 912]] as const) {
    wheels.moveTo(x + 14, y);
    wheels.ellipse(x, y, 14, 20, 0, 0, 7);
    for (let i = 0; i < 8; i++) {
      const a = i * 0.785 + 0.2;
      spokes.push([[x, y], [x + Math.cos(a) * 13, y + Math.sin(a) * 19]]);
    }
  }
  k.glow(1318, 934, 60, C.wet.line + 'a0', 0.12);
  rule(g, C.cycle.spoke + 'a0', 0.9, spokes);
  g.strokeStyle = C.cycle.tyre;
  g.lineWidth = 3.2;
  g.stroke(wheels);
  g.strokeStyle = C.cycle.spoke;
  g.lineWidth = 1;
  g.stroke(wheels);
  const frame = '1299,872 1297,884 1287,911;1299,884 1306,900 1319,908 1322,914;1298,880 1310,896 1322,902;1330,884 1322,914;1326,896 1340,912;1322,914 1340,912';
  k.ink(frame, C.cycle.tyre, 4.4);
  k.ink(frame, C.cycle.frame, 2.2);
  k.ink('1298,868 1308,866 1316,863 1324,866;1296,870 1300,867 1304,868', C.cycle.tyre, 3);
  k.wash('1321,880 1330,878 1338,880 1333,884 1324,884', C.cycle.tyre);
  k.ink('1332,890 1344,888 1352,892 1356,900', C.cycle.frame, 2.4);
  k.wash('1279,872! 1299,873! 1296,889! 1282,888!', C.cycle.basket, C.cycle.tyre, 1.6);
  lines(g, C.cycle.spoke, 0.9, '1280,877 1298,878;1281,882 1297,883;1286,872 1287,888;1292,873 1292,889');
  k.dots('1322,914,3.6', C.cycle.tyre);
}

function shrubs(k: Kit, g: PrintContext): void {
  hedge(k, g, '1354,976! 1356,944 1354,916 1362,900 1378,888 1396,884 1420,888 1440,900 1466,904 1478,888 1500,876 1530,870 1560,872 1560,1000! 1450,986!', [1356, 1552, 600, 52],
    (x) => (x < 1440 ? 884 + Math.abs(x - 1396) * 0.38 : x < 1476 ? 902 : 871 + Math.abs(x - 1520) * 0.32), (x) => 972 + (x - 1350) * 0.085, '1470,948,74 1512,926,60');
}

const CROWN_RIGHT =
  '1298,727,9 1299,711,12 1315,710,9 1317,733,11 1331,700,8 1333,721,9 1343,668,10 1350,618,9 1354,738,11 1357,706,9 1360,683,11 1367,655,9 1371,737,12 1375,639,10 1375,720,8 1378,679,7 1381,624,7 1381,658,9 1384,797,7 1386,694,11 1395,786,11 1397,665,7 1397,761,7 1398,740,11 1399,651,9 1400,581,7 1401,601,10 1405,694,9 1405,715,11 1410,780,7 1412,612,10 1412,733,7 1413,754,10 1418,566,7 1418,580,10 1420,594,8 1420,631,8 1421,667,12 1422,718,12 1422,797,7 1426,702,10 1428,611,12 1429,748,9 1431,681,7 1432,764,7 1433,630,7 1436,652,12 1439,695,7 1440,578,8 1442,602,9 1443,637,7 1444,679,7 1444,733,8 1446,567,7 1450,752,10 1452,654,8 1457,620,8 1459,688,12 1462,638,12 1462,777,11 1463,733,9 1464,760,12 1465,664,10 1476,693,10 1476,725,11 1477,600,8 1477,750,10 1480,640,12 1491,623,12 1492,790,8 1493,698,12 1494,724,7 1503,643,10 1504,580,9 1504,686,12 1504,787,7 1505,602,11 1508,734,12 1511,718,7 1514,665,8 1515,755,12 1517,564,7 1519,625,8 1522,590,10 1528,659,8 1528,711,11 1529,676,9 1531,726,9 1531,759,8';
function treeRight(k: Kit, g: PrintContext): void {
  crown(k, g, CROWN_RIGHT,
    '1446,842,2.2 1435,812,2 1406,780,1.5 1340,736,0.7;1446,832,2.4 1431,790,1.9 1400,740,1.4 1330,668,0.6;1447.4,850,3.4 1445,780,2.4 1432,690,1.6 1414,570,0.6;1448,826,2.6 1457,780,2 1474,730,1.5 1514,580,0.6;' +
      '1448,846,2.2 1462,812,1.9 1490,780,1.3 1532,742,0.6;1445,786,1.8 1456,700,1.3 1466,600,0.6;1436,740,1.4 1404,676,1 1368,630,0.6', [1448, 700, 800], 5.8, 6, [C.wood.warm, C.wood.dark, C.wood.night, C.wood.night]);
}

const TRUNK_RIGHT = '1441,944 1442,900 1443,870 1444,850 1447.6,834 1451,850 1452,870 1453,900 1455.6,944';
function trunkRight(k: Kit): void {
  k.wash(TRUNK_RIGHT, k.linear(1441, 0, 1455, 0, C.wood.night, C.wood.dark, C.wood.warm, C.wood.lit));
  k.ink('1444,858 1444.6,880 1443.6,924;1447,850 1447.6,874;1448,884 1448.6,908;1450.4,862 1450.8,886;1446,912 1446.4,938;1450.6,904 1451.6,930', C.wood.night, 1.5);
  k.ink('1452,872 1452.4,896;1453,908 1454,934', C.lamp.gold, 1.5);
  stakes(k, 1446, 941, 1.04);
}

function rightBed(k: Kit, g: PrintContext): void {
  foliage(g, 210, 9.4, 82, (rnd) => {
    const x = 1390 + rnd() * 100;
    return [x, 940 + rnd() * 34, 1.05 - Math.abs(x - 1470) / 80 - rnd() * 0.2];
  }, 0.4);
  const edge = line(WAY, 1348, 972);
  rim(g, [[1348, 972], [1560, edge(1560)]], 16, [8]);
  bollard(k, g, 1493, 910, 1002, 9);
}

export const FLATS: Drawing = {
  sky, cloud, hills, village, train, pavement, gleams, platform, guide, field, way, station, walls, recesses, ceilings, balconyThings, balconies, hall, entrance, canopy, bed, flowers, treeLeft, trunkLeft, lamps, bicycle, shrubs, treeRight, trunkRight, rightBed,
};
