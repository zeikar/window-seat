import { POSTER } from '../../palette';
import { SHEET_FOLD, SHEET_HEIGHT, SHEET_WIDTH, type Print } from './print';

/*
 * The advertisements in the carriage: one summer of a small railway's country, and nobody's in particular. Every
 * name, place and thing for sale is made up; no person is drawn, and no telephone number or address given.
 * Each is a drawing on a Print, in its inks (palette.ts, POSTER). A new character in a line needs the
 * faces' subsets built again (scripts/subset-font.ts; a test holds the two together).
 *
 * In the row over the window an ordinary view shows a sheet from SHEET_FOLD down. So what it is and who
 * sells it stands below that line, whole; above it goes the rest of the picture and what is read from near.
 */

/** What two sheets beside each other must not share: the kind of thing, and the ground's tone. */
export interface Sheet {
  readonly kind: 'railway' | 'outing' | 'food' | 'town' | 'learning' | 'reading' | 'house';
  readonly tone: 'white' | 'cream' | 'yellow' | 'green' | 'blue' | 'dark';
  /** Crowded enough to hang beside the window, where a sheet is seen whole. */
  readonly whole?: true;
  readonly draw: (p: Print) => void;
}

const W = SHEET_WIDTH;
const H = SHEET_HEIGHT;
const TAU = Math.PI * 2;

// ---- Shared pieces ----

/** A search box with its button, as at the foot of any advertisement: its right end at `x`. */
function searchBox(p: Print, words: string, x: number, y: number, size: number, ink: number): void {
  const w = size * (words.length + 3.9);
  const h = size * 1.7;
  const left = x - w;
  p.rounded(left, y - h / 2, w, h, 3).fill(POSTER.print.white);
  p.rounded(left, y - h / 2, w, h, 3).stroke(POSTER.print.box, 1.5);
  p.line(words, left + size * 0.6, y + size * 0.37, { face: 'gothic', size, weight: 600, ink: POSTER.print.black });
  p.rounded(x - size * 2.7, y - h / 2, size * 2.7, h, 3).fill(ink);
  p.line('検索', x - size * 1.35, y + size * 0.37, { face: 'gothic', size, weight: 700, ink: POSTER.print.white, align: 'centre' });
}

/** A burst of fireworks: rays of dots from a pale core, thinning outward. */
function burst(p: Print, x: number, y: number, r: number, colour: number, core: number, rays: number): void {
  const { c, random } = p;
  p.oval(x, y, r * 1.5).fill(p.round(x, y, r * 1.5, [colour, 0, 0.34], [colour, 0.5, 0.1], [colour, 1, 0]));
  for (let ring = 0; ring < 2; ring++) {
    c.beginPath();
    for (let i = 0; i < rays; i++) {
      const turn = ((i + ring * 0.5) / rays) * TAU + (random.next() - 0.5) * 0.08;
      const [from, to] = ring === 0 ? [0.34, 0.97] : [0.2, 0.62];
      const reach = r * (0.94 + random.next() * 0.1);
      c.moveTo(x + Math.cos(turn) * reach * from, y + Math.sin(turn) * reach * from);
      c.quadraticCurveTo(
        x + Math.cos(turn) * reach * (from + to) * 0.5,
        y + Math.sin(turn) * reach * (from + to) * 0.5 - r * 0.02,
        x + Math.cos(turn) * reach * to,
        y + Math.sin(turn) * reach * to + r * 0.05,
      );
    }
    p.stroke(ring === 0 ? colour : core, r * (ring === 0 ? 0.03 : 0.022), ring === 0 ? 0.85 : 0.7);
  }
  // A bead of light at the end of every ray, and a smaller one farther in.
  c.beginPath();
  for (let i = 0; i < rays; i++) {
    const turn = (i / rays) * TAU;
    for (const [at, bead] of [[1.02, 0.036], [0.8, 0.026]] as const) {
      const [bx, by] = [x + Math.cos(turn) * r * at, y + Math.sin(turn) * r * at + r * 0.05 * at];
      c.moveTo(bx + r * bead, by);
      c.arc(bx, by, r * bead, 0, TAU);
    }
  }
  p.fill(core, 0.95);
  p.oval(x, y, r * 0.16).fill(p.round(x, y, r * 0.16, [core, 0, 1], [core, 1, 0]));
}

/** A cloud heaped up from round lumps on a flat foot: white, its undersides shaded. */
function heapedCloud(p: Print, x: number, foot: number, w: number, h: number, body: number, shade: number): void {
  const lumps = [[-0.42, 0.14, 0.13], [-0.26, 0.3, 0.17], [-0.08, 0.56, 0.2], [0.06, 0.8, 0.17], [0.2, 0.52, 0.2], [0.36, 0.24, 0.15], [0, 0.26, 0.24], [0.46, 0.1, 0.09], [-0.16, 0.12, 0.16], [0.2, 0.14, 0.17]] as const;
  p.inside(
    () => {
      const { c } = p;
      c.beginPath();
      for (const [dx, dy, r] of lumps) {
        c.moveTo(x + dx * w + r * w, foot - dy * h);
        c.ellipse(x + dx * w, foot - dy * h, r * w, Math.min(r * w, h * 0.26), 0, 0, TAU);
      }
      c.rect(x - w * 0.52, foot - h * 0.1, w * 1.06, h * 0.1);
    },
    () => {
      p.box(x - w, foot - h * 1.3, w * 2, h * 1.3, body);
      for (const [dx, dy, r] of lumps) p.oval(x + dx * w + r * w * 0.34, foot - dy * h + h * 0.13, r * w * 0.95, h * 0.16).fill(shade, 0.34);
      for (const [dx, dy, r] of lumps) p.oval(x + dx * w - r * w * 0.16, foot - dy * h - h * 0.03, r * w * 0.8, h * 0.17).fill(body, 0.75);
      p.box(x - w, foot - h * 0.4, w * 2, h * 0.42, p.down(foot - h * 0.4, foot, [shade, 0, 0], [shade, 1, 0.75]));
    },
  );
}

// ---- The sheets ----

function fireworks(p: Print): void {
  const k = POSTER.fireworks;
  const { c, random } = p;
  const bank = 226;
  p.ground(p.down(0, bank, k.top, k.low));
  c.beginPath();
  for (let i = 0; i < 60; i++) {
    const [x, y] = [random.next() * W, random.next() * bank * 0.8];
    // None among the characters of the two columns, where it would be read as a stroke.
    if (x > 500 && x < 592) continue;
    c.moveTo(x + 1, y);
    c.arc(x, y, 0.8 + random.next() * 0.6, 0, TAU);
  }
  p.fill(k.type, 0.6);
  const shells = [[176, 104, 96, k.gold, 30], [354, 78, 62, k.coral, 24], [44, 60, 42, k.blue, 18], [424, 158, 34, k.blue, 16]] as const;
  for (const [x, y, r, colour, rays] of shells) burst(p, x, y, r, colour, k.core, rays);
  // The far bank, a low bridge at its end, and the lamps along it.
  p.ridge([[-20, 204], [60, 192], [150, 206], [250, 199], [360, 210], [470, 196], [620, 205]], bank + 6, k.hill);
  p.box(392, 205, 228, 6, k.low);
  for (let i = 0; i < 5; i++) p.box(402 + i * 46, 208, 6, 20, k.low);
  for (let i = 0; i < 13; i++) p.oval(16 + i * 30 + random.next() * 12, 222, 1.9).fill(k.gold, 0.9);
  // The river: the bursts again, broken into dashes, brightest right under them.
  p.box(-20, bank, W + 40, H - bank + 20, p.down(bank, H, k.low, k.river, k.top));
  for (const [x, , r, colour] of shells) {
    p.box(x - r * 1.3, bank, r * 2.6, H - bank, p.across(x - r * 1.3, x + r * 1.3, [colour, 0, 0], [colour, 0.5, 0.42], [colour, 1, 0]));
    for (let i = 0; i < r * 0.85; i++) {
      const down = random.next() ** 1.3;
      const [y, half] = [bank + 4 + down * (H - bank), (5 + random.next() * 17) * (0.6 + down)];
      const px = x + (random.next() + random.next() - 1) * r * (0.75 + down * 0.4);
      p.box(px - half, y, half * 2, 1.6 + down * 2.6, i % 4 === 0 ? k.core : colour, 0.75 - down * 0.35);
    }
  }
  // A deeper water behind the type.
  p.box(-20, 256, W + 40, 164, p.down(256, 400, [k.top, 0, 0], [k.top, 0.35, 0.5], [k.top, 1, 0.72]));
  p.box(-24, bank, 200, 110, p.round(76, 250, 98, [k.top, 0, 0.85], [k.top, 0.5, 0.7], [k.top, 1, 0]));
  p.column('川面にひらく', 566, 14, { face: 'mincho', size: 28, ink: k.type, tight: 0.4, track: 0.03 });
  p.column('夏の大輪', 526, 44, { face: 'mincho', size: 28, ink: k.type, tight: 0.4, track: 0.14 });
  p.line('霧瀬川花火大会', 30, 330, { face: 'mincho', size: 74, ink: k.type, track: 0.03, fit: 540 });
  p.line([['8', 1.75], ['月', 1], ['8', 1.75], ['日(土)', 1]], 32, 380, { face: 'gothic', size: 26, weight: 800, ink: k.gold, track: 0.02 });
  p.line('午後7時30分から', 214, 379, { face: 'gothic', size: 22, weight: 700, ink: k.type });
  p.line('第46回', 32, 257, { face: 'mincho', size: 24, ink: k.gold, track: 0.05 });
  p.line('約5,000発・雨のときは9日(日)', 570, 255, { face: 'gothic', size: 14, weight: 600, ink: k.type, align: 'right' });
  p.line('会場 霧瀬駅から歩いて8分', 570, 379, { face: 'gothic', size: 14, weight: 600, ink: k.type, align: 'right', fit: 168 });
}

function dayTicket(p: Print): void {
  const k = POSTER.dayTicket;
  const { c } = p;
  p.ground(k.ground);
  p.dabs(0, 0, W, H, 22, 420, 34, k.deep, 0.18);
  p.line('霧瀬鉄道 全線', 34, 52, { face: 'round', size: 31, ink: k.type, tight: 0.3, track: 0.03 });
  p.line('一日 乗り降り自由！', 33, 118, { face: 'round', size: 58, ink: k.type, tight: 0.45, fit: 534 });
  p.line('どの駅で降りても、何度乗っても同じ値段です', 36, 151, { face: 'gothic', size: 17, weight: 700, ink: k.type });
  p.line('7月18日(土)〜8月31日(月) 駅の窓口と車内で発売中', 36, 175, { face: 'gothic', size: 14, weight: 500, ink: k.type });
  // The line, from side to side behind the ticket, a dot for every station.
  const track = [[-20, 236], [70, 214], [190, 200], [330, 206], [450, 196], [620, 226]] as const;
  p.curve(track, true).stroke(k.rail, 13);
  p.curve(track, true).stroke(k.type, 7);
  for (const [x, y] of [[28, 224], [100, 208], [174, 201], [256, 202], [338, 206], [420, 198], [500, 199], [574, 213]] as const) {
    p.oval(x, y, 8.5).fill(k.type);
    p.oval(x, y, 5).fill(k.band);
  }
  p.at(300, 306, -0.022, 1, () => {
    const [w, h] = [532, 158];
    const card = () => {
      // Its corners cut round, and the ticket collector's notch in its lower edge, clear of the fares.
      const [l, t, r, b] = [-w / 2, -h / 2, w / 2, h / 2];
      c.beginPath();
      c.moveTo(l + 9, t);
      c.lineTo(r - 9, t);
      c.quadraticCurveTo(r, t, r, t + 9);
      c.lineTo(r, b - 9);
      c.quadraticCurveTo(r, b, r - 9, b);
      c.lineTo(l + 60, b);
      c.lineTo(l + 54, b - 20);
      c.lineTo(l + 38, b - 20);
      c.lineTo(l + 32, b);
      c.lineTo(l + 9, b);
      c.quadraticCurveTo(l, b, l, b - 9);
      c.lineTo(l, t + 9);
      c.quadraticCurveTo(l, t, l + 9, t);
      c.closePath();
    };
    c.save();
    c.translate(5, 8);
    card();
    p.fill(k.rail, 0.55);
    c.restore();
    card();
    p.fill(k.cardEdge);
    p.inside(
      () => {
        c.translate(0, -2.5);
        card();
      },
      () => {
        p.box(-w / 2, -h / 2, w, h, k.card);
        // The fine waves of a ticket's ground.
        c.beginPath();
        for (let row = 0; row < 15; row++) {
          const y = -h / 2 + 6 + row * 11.5;
          c.moveTo(-w / 2, y);
          for (let x = -w / 2; x < w / 2; x += 23) c.quadraticCurveTo(x + 5.75, y - 7, x + 11.5, y);
          for (let x = -w / 2; x < w / 2; x += 23) {
            c.moveTo(x + 11.5, y);
            c.quadraticCurveTo(x + 17.25, y + 7, x + 23, y);
          }
        }
        p.stroke(k.wave, 1.4, 0.9);
        p.box(-w / 2, 14, w, 11, k.band);
      },
    );
    p.line('夏のいちにち切符', -238, -8, { face: 'gothic', size: 53, weight: 800, ink: k.ink, tight: 0.5, track: 0.02, fit: 390 });
    p.line([['おとな', 0.62], ['1,200', 1.12], ['円', 0.62]], -150, 64, { face: 'gothic', size: 36, weight: 900, ink: k.ink, track: 0.01 });
    p.line([['こども', 0.62], ['600', 1.12], ['円', 0.62]], 246, 64, { face: 'gothic', size: 36, weight: 900, ink: k.ink, track: 0.01, align: 'right' });
    p.rounded(172, -62, 72, 60, 6).stroke(k.band, 2.5);
    p.line('霧瀬', 208, -36, { face: 'gothic', size: 23, weight: 700, ink: k.band, align: 'centre', track: 0.08 });
    p.line('鉄道', 208, -11, { face: 'gothic', size: 23, weight: 700, ink: k.band, align: 'centre', track: 0.08 });
  });
}

function mannersCicada(p: Print): void {
  const k = POSTER.manners;
  const { c } = p;
  p.ground(k.paper);
  p.box(-20, 372, W + 40, 48, k.rule);
  // The telephone, upright as a trunk, switched off.
  p.rounded(470, 66, 92, 330, 15).fill(k.phoneEdge);
  p.rounded(466, 62, 92, 330, 15).fill(k.phone);
  p.rounded(473, 74, 78, 330, 8).fill(p.down(74, 400, k.screen, k.phoneEdge));
  p.corners([[473, 74], [530, 74], [473, 240]]).fill(k.wing, 0.09);
  p.rounded(500, 66.5, 24, 3.6, 2).fill(k.phoneEdge);
  p.rounded(561, 118, 4, 30, 2).fill(k.phoneEdge);
  p.box(-20, 372, W + 40, 48, k.rule);
  // The cicada on its edge, head up.
  p.at(464, 262, 0.07, 1.3, () => {
    c.beginPath();
    for (const [y, out, tip] of [[-20, 24, -32], [-8, 27, -10], [6, 25, 16]] as const) {
      for (const side of [-1, 1]) {
        c.moveTo(side * 8, y);
        c.lineTo(side * (out - 5), (y + tip) / 2 - 3);
        c.lineTo(side * out, tip);
      }
    }
    p.stroke(k.body, 2.4);
    // Broad in the shoulders, the eyes far apart, the wings closed over its back like a roof.
    p.curve([[-15, -26], [0, -30], [15, -26], [16, -6], [12, 22], [0, 40], [-12, 22], [-16, -6]]).fill(k.body);
    p.curve([[-17, -32], [-8, -39], [0, -41], [8, -39], [17, -32], [13, -25], [0, -23], [-13, -25]]).fill(k.body);
    for (const side of [-1, 1]) {
      p.oval(side * 17.5, -33, 4).fill(k.back);
      p.curve([[side * 9, -18], [side * 18, -10], [side * 22, 16], [side * 17, 50], [side * 8, 62], [side * 1, 44], [side * 1, 8]]).fill(k.wing, 0.95);
      p.curve([[side * 9, -18], [side * 18, -10], [side * 22, 16], [side * 17, 50], [side * 8, 62]], true).stroke(k.back, 2.2);
      c.beginPath();
      c.moveTo(side * 9, -14);
      c.quadraticCurveTo(side * 9, 22, side * 9, 58);
      c.moveTo(side * 9, 2);
      c.quadraticCurveTo(side * 15, 18, side * 20, 26);
      c.moveTo(side * 9, 18);
      c.quadraticCurveTo(side * 14, 32, side * 18, 42);
      c.moveTo(side * 9, 12);
      c.lineTo(side * 2, 30);
      p.stroke(k.vein, 1.3);
    }
    p.curve([[-10, -22], [0, -26], [10, -22], [7, -11], [0, -7], [-7, -11]]).fill(k.back);
    p.corners([[-4, -21], [0, -13], [4, -21]], true).stroke(k.body, 1.8);
  });
  p.line('蝉だけで、', 38, 246, { face: 'gothic', size: 48, weight: 700, ink: k.ink, tight: 0.55 });
  p.line('じゅうぶんです。', 38, 302, { face: 'gothic', size: 48, weight: 700, ink: k.ink, tight: 0.55 });
  p.line('車内での通話は、ご遠慮ください。', 39, 345, { face: 'gothic', size: 23, weight: 500, ink: k.ink, tight: 0.3 });
  p.line('霧瀬鉄道からのお願い', 39, 392, { face: 'gothic', size: 15, weight: 700, ink: k.paper, track: 0.06 });
}

function onsenInn(p: Print): void {
  const k = POSTER.onsen;
  const { random } = p;
  p.ground(p.down(0, 190, k.high, k.low));
  p.dabs(0, 10, W, 130, 14, 260, 13, k.disc, 0.16);
  p.oval(196, 122, 120).fill(p.round(196, 122, 120, [k.disc, 0, 0.8], [k.disc, 0.3, 0.35], [k.disc, 1, 0]));
  p.oval(196, 122, 27).fill(k.disc);
  p.ridge([[-20, 150], [70, 120], [150, 146], [260, 118], [390, 150], [500, 122], [620, 150]], 230, k.far);
  p.ridge([[-20, 178], [90, 158], [210, 176], [330, 152], [450, 178], [620, 150]], 240, k.near);
  p.ridge([[-20, 196], [60, 184], [160, 196], [300, 186], [430, 198], [540, 180], [620, 186]], 240, k.wood);
  // The bath: the sky in its water, its far stones along the rim.
  p.box(-20, 206, W + 40, 214, p.down(206, 400, k.waterPale, [k.water, 0.4], [k.waterDeep, 1]));
  p.oval(196, 226, 96, 34).fill(p.round(196, 226, 96, [k.disc, 0, 0.5], [k.disc, 1, 0]));
  p.dabs(20, 222, W - 40, 150, 26, 120, 3, k.disc, 0.32);
  p.dabs(0, 270, W, 120, 16, 170, 7, k.waterDeep, 0.35);
  const stone = (x: number, y: number, w: number, h: number): void => {
    p.curve([[x - w, y + h * 0.5], [x - w * 0.86, y - h * 0.4], [x - w * 0.3, y - h], [x + w * 0.42, y - h * 0.86], [x + w * 0.95, y - h * 0.16], [x + w, y + h * 0.5]]).fill(k.rock);
    p.curve([[x - w * 0.78, y - h * 0.34], [x - w * 0.28, y - h * 0.9], [x + w * 0.4, y - h * 0.76], [x + w * 0.1, y - h * 0.36], [x - w * 0.4, y - h * 0.2]]).fill(k.rockTop);
    p.oval(x, y + h * 0.52, w * 0.98, h * 0.16).fill(k.rockFoot, 0.85);
  };
  for (let x = -10; x < 620; ) {
    const w = 22 + random.next() * 24;
    stone(x + w, 208 + random.next() * 5, w * 1.12, 12 + random.next() * 11);
    x += w * 1.75;
  }
  stone(8, 398, 76, 40);
  stone(596, 300, 40, 38);
  stone(566, 392, 88, 44);
  // The bucket on the near stone, a cloth folded over its edge.
  p.at(68, 338, -0.05, 1, () => {
    p.corners([[-30, -30], [30, -30], [25, 24], [-25, 24]]).fill(p.across(-30, 30, k.bucket, [k.bucket, 0.55], [k.bucketDark, 1]));
    for (const x of [-18, -6, 6, 18]) p.corners([[x, -30], [x * 0.84, 24]], true).stroke(k.bucketDark, 1.2, 0.7);
    p.oval(0, -30, 30, 7).fill(k.bucketDark);
    p.oval(0, -30, 30, 7).stroke(k.bucket, 3);
    p.box(-28.5, -14, 57, 4.5, k.hoop);
    p.box(-26.5, 9, 53, 4.5, k.hoop);
    p.curve([[4, -36], [26, -37], [28, -30], [27, -8], [9, -8], [8, -29]]).fill(k.type);
  });
  for (let i = 0; i < 7; i++) {
    const [x, y] = [90 + i * 74 + random.next() * 30, 262 + random.next() * 50];
    p.oval(x, y, 90, 34).fill(p.round(x, y, 90, [k.steam, 0, 0.26], [k.steam, 1, 0]));
  }
  // Dusk gathers over the water where the type stands.
  p.box(-20, 222, W + 40, 200, p.down(222, 300, [k.waterDeep, 0, 0], [k.waterDeep, 1, 0.42]));
  p.column('湯あがりに、', 548, 196, { face: 'mincho', size: 33, ink: k.type, tight: 0.7, track: 0.02 });
  p.column('まだ日がある。', 503, 196, { face: 'mincho', size: 33, ink: k.type, tight: 0.7, fit: 198 });
  p.line('霧瀬温泉', 126, 266, { face: 'mincho', size: 28, ink: k.type, track: 0.16 });
  p.line('蛍江楼', 122, 340, { face: 'mincho', size: 82, ink: k.type, track: 0.08 });
  p.line([['一泊二食つき ', 0.8], ['14,800', 1.2], ['円から', 0.8]], 126, 379, { face: 'mincho', size: 23, ink: k.type, track: 0.02 });
  p.line('霧瀬駅から送迎バス15分', 30, 36, { face: 'gothic', size: 15, weight: 600, ink: k.ink });
  searchBox(p, '蛍江楼', 574, 32, 15, k.ink);
}

function weeklyMagazine(p: Print): void {
  const k = POSTER.weekly;
  const { c } = p;
  p.ground(k.paper);
  // The upper deck: every column its own size, ink and ground, thin rules between.
  p.box(-20, -20, 104, SHEET_FOLD + 16, k.red);
  p.column('帰省の車内を', 60, 12, { face: 'gothic', size: 27, weight: 900, ink: k.white, fit: 164, tight: 0.5 });
  p.column('静かにする7つの手', 24, 12, { face: 'gothic', size: 22, weight: 900, ink: k.yellow, fit: 164, tight: 0.5 });
  p.column('蚊に刺される人、', 160, 10, { face: 'gothic', size: 25, weight: 800, ink: k.ink, fit: 168, tight: 0.6 });
  p.column('刺されない人', 116, 10, { face: 'mincho', size: 33, ink: k.red, fit: 168, tight: 0.5 });
  p.box(188, -20, 92, SHEET_FOLD + 16, k.sky);
  p.column('実家の片づけ', 250, 10, { face: 'gothic', size: 38, weight: 900, ink: k.blue, fit: 168, tight: 0.5 });
  p.column('言ってはいけないひと言', 208, 10, { face: 'gothic', size: 17, weight: 800, ink: k.ink, fit: 168, tight: 0.5 });
  p.column('そうめんに飽きた日の、', 354, 10, { face: 'gothic', size: 19, weight: 800, ink: k.ink, fit: 168, tight: 0.5 });
  p.column('つゆ七つ', 312, 10, { face: 'mincho', size: 40, ink: k.blue, fit: 168, tight: 0.5 });
  p.box(380, -20, 90, SHEET_FOLD + 16, k.ink);
  p.column('無人駅で、一日', 444, 12, { face: 'gothic', size: 25, weight: 900, ink: k.white, fit: 164, tight: 0.6 });
  p.column('なにもしない', 404, 12, { face: 'mincho', size: 31, ink: k.yellow, fit: 164, tight: 0.5 });
  p.column('100人に聞いた、', 566, 10, { face: 'gothic', size: 25, weight: 900, ink: k.red, fit: 168, tight: 0.6 });
  p.column('家庭の大問題', 511, 10, { face: 'gothic', size: 42, weight: 900, ink: k.ink, fit: 168, tight: 0.4 });
  for (const x of [138, 332, 540]) p.box(x, 8, 1.2, 168, k.rule);
  p.box(-20, SHEET_FOLD - 3, W + 40, 3, k.ink);
  // The lower deck: the issue's great question, its supplement and, solid, its name.
  p.box(-20, SHEET_FOLD, 222, H, k.white);
  p.column('麦茶は煮出すか、', 156, 194, { face: 'gothic', size: 44, weight: 900, ink: k.blue, fit: 200, tight: 0.7 });
  p.column('水出しか', 100, 194, { face: 'gothic', size: 47, weight: 900, ink: k.red, fit: 200, tight: 0.4 });
  p.at(38, 236, 0, 1, () => {
    p.inside(
      () => p.corners([[-21, -26], [21, -26], [16, 28], [-16, 28]]),
      () => {
        p.box(-24, -28, 48, 60, k.sky);
        p.box(-24, -8, 48, 40, POSTER.barleyTea.tea);
        p.at(-6, -4, 0.3, 1, () => p.box(-7, -7, 14, 14, k.white, 0.6));
        p.at(8, 4, -0.2, 1, () => p.box(-6, -6, 12, 12, k.white, 0.5));
      },
    );
    p.corners([[-21, -26], [21, -26], [16, 28], [-16, 28]]).stroke(k.ink, 2.4);
  });
  p.column('100人に聞いた', 38, 276, { face: 'gothic', size: 16, weight: 800, ink: k.ink, fit: 116, tight: 0.4 });
  p.box(202, SHEET_FOLD, 420, 100, k.yellow);
  p.line('夏の特大号', 218, 239, { face: 'gothic', size: 47, weight: 900, ink: k.red, tight: 0.3, slant: 0.1 });
  p.line([['発売中 ', 0.86], ['480', 1.34], ['円', 0.86]], 219, 273, { face: 'gothic', size: 23, weight: 900, ink: k.ink, fit: 142 });
  p.line('8月13日・20日合併号', 478, 271, { face: 'gothic', size: 12, weight: 700, ink: k.ink, fit: 104, align: 'right' });
  p.box(486, 190, 104, 88, k.white);
  p.at(536, 236, 0.5, 0.6, () => {
    c.beginPath();
    for (const [y, out, tip] of [[-9, 25, -20], [2, 28, 4], [13, 25, 27]] as const) {
      for (const side of [-1, 1]) {
        c.moveTo(side * 12, y);
        c.lineTo(side * (out - 4), y + (tip - y) * 0.35);
        c.lineTo(side * out, tip);
      }
    }
    p.stroke(k.beetle, 3);
    p.curve([[0, -8], [16, -2], [18, 14], [10, 30], [0, 34], [-10, 30], [-18, 14], [-16, -2]]).fill(k.beetle);
    p.oval(0, -12, 13, 9).fill(k.beetle);
    // The horn, forked twice.
    c.beginPath();
    c.moveTo(0, -18);
    c.lineTo(0, -42);
    c.moveTo(0, -40);
    c.lineTo(-9, -50);
    c.moveTo(0, -40);
    c.lineTo(9, -50);
    p.stroke(k.beetle, 4.4);
    p.curve([[-12, 2], [-4, -2], [-4, 24], [-9, 20]]).fill(k.beetleTop, 0.8);
  });
  p.line('とじこみ付録', 538, 205, { face: 'gothic', size: 12, weight: 800, ink: k.red, align: 'centre' });
  p.line('実物大カブトムシ', 538, 272, { face: 'gothic', size: 13, weight: 900, ink: k.ink, align: 'centre', fit: 96, tight: 0.5 });
  p.box(202, SHEET_FOLD + 100, 420, 140, k.red);
  p.line('週刊', 214, 336, { face: 'gothic', size: 35, weight: 900, ink: k.white, tight: 0.4 });
  p.line('えんがわ', 290, 384, { face: 'gothic', size: 93, weight: 900, ink: k.white, tight: 0.85, fit: 298 });
  p.box(216, 350, 60, 2.5, k.white);
  p.line('毎週木曜', 214, 376, { face: 'gothic', size: 15, weight: 700, ink: k.white });
}

function cramSchool(p: Print): void {
  const k = POSTER.cramSchool;
  const { c } = p;
  p.ground(k.ground);
  // The steps, from the lower left up out of the sheet.
  const tread = 66;
  for (let i = 0; i < 10; i++) {
    const [x, y] = [150 + i * tread, 252 - i * 27];
    p.box(x, y, W, 27, k.riser);
    p.box(x, y, W, 11, k.step);
    p.box(x, y, 3, 27, k.riser);
  }
  // The leaf of the calendar that waits at their top.
  p.at(396, 86, 0.06, 1.42, () => {
    p.box(-41, -47, 88, 100, k.riser, 0.7);
    p.box(-46, -52, 88, 100, k.leaf);
    p.box(-46, -52, 88, 24, k.leafTop);
    p.line('8月', -2, -34, { face: 'gothic', size: 18, weight: 800, ink: k.leaf, align: 'centre' });
    p.line('31', -2, 34, { face: 'gothic', size: 62, weight: 900, ink: k.leafTop, align: 'centre' });
    c.beginPath();
    p.corners([[42, 48], [18, 48], [42, 26]]).fill(k.wood);
  });
  // A pencil leaning on the lowest step.
  p.at(86, 168, 0.42, 1.34, () => {
    p.box(-9, -100, 18, 132, k.shaft);
    p.box(3, -100, 6, 132, k.shaftDark);
    p.box(-9, -112, 18, 13, k.leafTop);
    p.corners([[-9, 32], [9, 32], [0, 62]]).fill(k.wood);
    p.corners([[-3.2, 51.5], [3.2, 51.5], [0, 62]]).fill(k.lead);
  });
  // The band.
  p.box(-20, 258, W + 40, 162, k.band);
  p.line([['8', 1.05], ['月', 0.8], ['31', 1.3], ['日までに苦手をなくす！', 1]], 586, 243, {
    face: 'gothic', size: 34, weight: 900, ink: k.band, tight: 0.7, slant: 0.06, align: 'right', edge: [k.ground, 4.5], fit: 486,
  });
  p.line('夏期講習', 24, 336, { face: 'gothic', size: 75, weight: 900, ink: k.white, tight: 0.3, slant: 0.08, fit: 296 });
  p.line('受付中', 330, 335, { face: 'gothic', size: 42, weight: 900, ink: k.ground, slant: 0.08 });
  p.corners([[34, 354], [178, 354], [168, 390], [24, 390]]).fill(k.ground);
  p.line('小4〜高3', 101, 381, { face: 'gothic', size: 25, weight: 900, ink: k.band, align: 'centre', tight: 0.4 });
  p.line('8月3日(月)〜28日(金)', 194, 380, { face: 'gothic', size: 20, weight: 700, ink: k.white, tight: 0.3 });
  p.box(470, 270, 108, 76, k.white);
  p.line('進学', 524, 292, { face: 'gothic', size: 15, weight: 700, ink: k.band, align: 'centre', track: 0.4 });
  p.line('石段塾', 524, 331, { face: 'gothic', size: 34, weight: 900, ink: k.band, align: 'centre', fit: 100 });
  searchBox(p, '石段塾', 578, 371, 14, k.leafTop);
}

function barleyTea(p: Print): void {
  const k = POSTER.barleyTea;
  const { c, random } = p;
  p.ground(p.down(0, H, k.ground, [k.ground, 0.7], [k.ripple, 1]));
  for (const r of [90, 130, 172]) p.oval(134, 372, r * 1.35, r * 0.2).stroke(k.glassEdge, 2, 0.28);
  // The glass, out of the sheet's top.
  const side = (y: number): number => 82 - (y / H) * 16;
  const glass = (inset: number): void => {
    c.beginPath();
    c.moveTo(134 - side(-20) + inset, -20);
    c.lineTo(134 - side(372) + inset, 366 - inset);
    c.quadraticCurveTo(134 - side(372) + inset + 3, 382 - inset, 134 - side(372) + 18, 382 - inset);
    c.lineTo(134 + side(372) - 18, 382 - inset);
    c.quadraticCurveTo(134 + side(372) - inset - 3, 382 - inset, 134 + side(372) - inset, 366 - inset);
    c.lineTo(134 + side(-20) - inset, -20);
    c.closePath();
  };
  glass(0);
  p.fill(k.glass, 0.75);
  p.inside(
    () => glass(8),
    () => {
      p.box(0, 92, 260, 300, p.down(92, 380, k.teaPale, [k.tea, 0.3], [k.teaDeep, 1]));
      p.oval(134, 92, 74, 8).fill(k.teaPale);
      for (const [x, y, turn, s] of [[104, 128, 0.32, 1], [166, 150, -0.24, 0.92], [116, 212, 0.62, 0.96]] as const) {
        p.at(x, y, turn, s, () => {
          p.rounded(-32, -32, 64, 64, 11).fill(k.ice, 0.34);
          p.rounded(-32, -32, 64, 64, 11).stroke(k.ice, 3, 0.75);
          p.corners([[-20, 14], [-20, -20], [14, -20]], true).stroke(k.ice, 5, 0.7);
          p.corners([[22, -8], [22, 22], [-8, 22]], true).stroke(k.teaDeep, 4, 0.2);
        });
      }
      p.box(74, 92, 12, 290, k.ice, 0.22);
    },
  );
  glass(0);
  p.stroke(k.glassEdge, 3, 0.8);
  p.corners([[70, 0], [77, 330]], true).stroke(k.glass, 6, 0.8);
  // Drops on the cold outside, one of them run down.
  for (let i = 0; i < 30; i++) {
    const [x, y, r] = [66 + random.next() * 136, 110 + random.next() * 250, 1.8 + random.next() * 2.8];
    p.oval(x, y, r, r * 1.2).fill(k.glass, 0.75);
    p.oval(x + r * 0.25, y + r * 0.4, r * 0.55).fill(k.teaDeep, 0.25);
  }
  p.corners([[182, 236], [181, 300]], true).stroke(k.glass, 3, 0.6);
  p.oval(181, 303, 4, 5.5).fill(k.glass, 0.9);
  // The bottle.
  const bottle = (): void => {
    c.beginPath();
    c.moveTo(521, 158);
    c.lineTo(521, 182);
    c.bezierCurveTo(521, 200, 500, 204, 500, 228);
    c.lineTo(500, 374);
    c.quadraticCurveTo(500, 383, 510, 383);
    c.lineTo(566, 383);
    c.quadraticCurveTo(576, 383, 576, 374);
    c.lineTo(576, 228);
    c.bezierCurveTo(576, 204, 555, 200, 555, 182);
    c.lineTo(555, 158);
    c.closePath();
  };
  p.oval(538, 384, 50, 6).fill(k.glassEdge, 0.5);
  bottle();
  p.fill(p.across(500, 576, k.teaDeep, [k.tea, 0.28], [k.tea, 0.7], [k.teaDeep, 1]));
  p.inside(bottle, () => {
    p.box(496, 236, 84, 112, k.label);
    c.beginPath();
    for (let i = 0; i < 26; i++) {
      const [x, y] = [496 + ((i * 37) % 92), 238 + ((i * 23) % 104)];
      c.moveTo(x, y);
      c.lineTo(x - 5, y + 15);
    }
    p.stroke(k.white, 1.3, 0.45);
    p.box(500, 158, 8, 230, k.white, 0.25);
    p.box(516, 243, 44, 98, k.white);
  });
  p.column('夕立麦茶', 538, 248, { face: 'mincho', size: 25, ink: k.label, fit: 90 });
  p.rounded(517, 138, 42, 21, 4).fill(k.cap);
  p.box(517, 154, 42, 3, k.white, 0.4);
  p.line('からん、ごくり。', 252, 118, { face: 'gothic', size: 30, weight: 600, ink: k.ink, tight: 0.3, track: 0.1 });
  p.line('麦茶は、', 234, 256, { face: 'gothic', size: 56, weight: 900, ink: k.ink, tight: 0.55 });
  p.line('音で飲む。', 234, 319, { face: 'gothic', size: 56, weight: 900, ink: k.ink, tight: 0.65, fit: 244 });
  p.line('夕立麦茶', 238, 368, { face: 'mincho', size: 32, ink: k.label, track: 0.05 });
  p.line('大麦100%・600ml', 382, 366, { face: 'gothic', size: 13, weight: 600, ink: k.ink, fit: 104 });
}

function ramune(p: Print): void {
  const k = POSTER.ramune;
  const { c } = p;
  p.ground(k.ground);
  p.dabs(0, 60, W, 340, 14, 460, 30, k.deep, 0.16);
  // The bottle, over the sheet's full height: lip, pinched neck with its marble, shoulders and body.
  const x = 520;
  const bottle = (out: number): void => {
    c.beginPath();
    c.moveTo(x - 21 - out, 24);
    c.lineTo(x - 21 - out, 92);
    c.bezierCurveTo(x - 21 - out, 108, x - 33 - out, 112, x - 33 - out, 128);
    c.bezierCurveTo(x - 33 - out, 150, x - 15 - out, 150, x - 15 - out, 164);
    c.bezierCurveTo(x - 15 - out, 184, x - 47 - out, 192, x - 47 - out, 232);
    c.lineTo(x - 47 - out, 430);
    c.lineTo(x + 47 + out, 430);
    c.lineTo(x + 47 + out, 232);
    c.bezierCurveTo(x + 47 + out, 192, x + 15 + out, 184, x + 15 + out, 164);
    c.bezierCurveTo(x + 15 + out, 150, x + 33 + out, 150, x + 33 + out, 128);
    c.bezierCurveTo(x + 33 + out, 112, x + 21 + out, 108, x + 21 + out, 92);
    c.lineTo(x + 21 + out, 24);
    c.closePath();
  };
  bottle(0);
  p.fill(k.edge);
  p.inside(
    () => bottle(-5),
    () => {
      p.box(x - 60, 0, 120, 420, k.bottle);
      p.box(x + 18, 0, 40, 420, k.edge, 0.45);
      p.box(x - 60, 176, 120, 3, k.edge, 0.8);
      for (const [bx, by, r] of [[-22, 352, 4], [10, 366, 3], [24, 340, 3.5], [-8, 380, 5], [-30, 384, 3], [4, 214, 3.4], [-14, 200, 2.6]] as const) p.oval(x + bx, by, r).stroke(k.marble, 1.8, 0.9);
    },
  );
  p.oval(x, 133, 17).fill(k.marble);
  p.oval(x + 2, 136, 14).fill(k.ground, 0.22);
  p.oval(x - 6, 126, 4.5).fill(k.white);
  p.rounded(x - 26, 10, 52, 22, 5).fill(k.cap);
  p.rounded(x - 42, 236, 84, 92, 3).fill(k.label);
  p.inside(
    () => p.rounded(x - 42, 236, 84, 92, 3),
    () => heapedCloud(p, x + 2, 332, 104, 92, k.white, k.bottle),
  );
  p.corners([[x - 36, 226], [x - 36, 400]], true).stroke(k.white, 5, 0.65);
  p.corners([[x - 14, 38], [x - 14, 88]], true).stroke(k.white, 4, 0.7);
  p.line('びん入り 200ml 150円', 36, 56, { face: 'gothic', size: 18, weight: 700, ink: k.white });
  p.line('びんは売店へお返しください', 36, 82, { face: 'gothic', size: 14, weight: 500, ink: k.white });
  p.line('ビー玉は、', 28, 256, { face: 'gothic', size: 66, weight: 900, ink: k.white, tight: 0.6 });
  p.line('出せません。', 28, 328, { face: 'gothic', size: 66, weight: 900, ink: k.white, tight: 0.6 });
  p.line('でも、いい音がします。', 32, 374, { face: 'gothic', size: 24, weight: 700, ink: k.white, tight: 0.4 });
  p.column('入道ラムネ', 443, 206, { face: 'round', size: 33, ink: k.white, fit: 176 });
}

function clinic(p: Print): void {
  const k = POSTER.clinic;
  const { c } = p;
  p.ground(k.paper);
  p.box(-20, -20, 32, H + 40, k.green);
  p.rounded(38, 36, 44, 44, 6).fill(k.green);
  // A stethoscope.
  p.curve([[47, 43], [46, 51], [49, 58], [54.5, 60.5], [60, 58], [63, 51], [62, 43]], true).stroke(k.white, 3.4);
  p.curve([[54.5, 60.5], [55, 68], [61, 73], [68, 72], [71.5, 65], [71.5, 60]], true).stroke(k.white, 3.4);
  p.oval(71.5, 55, 4.6).stroke(k.white, 3.2);
  p.line('がまんせず、', 96, 54, { face: 'round', size: 23, ink: k.ink, tight: 0.3 });
  p.line('早めにお越しください。', 96, 84, { face: 'round', size: 23, ink: k.ink, tight: 0.3, fit: 226 });
  p.line('木曜・日曜・祝日は休み', 38, 154, { face: 'gothic', size: 17, weight: 600, ink: k.ink, tight: 0.2 });
  p.line('受付は終了の30分前まで', 38, 126, { face: 'gothic', size: 17, weight: 600, ink: k.ink, tight: 0.2 });
  // The week's hours.
  const [tx, ty, name, cell, row] = [338, 34, 86, 25, 40];
  p.box(tx, ty, name + cell * 6, 30, k.green);
  '月火水木金土'.split('').forEach((day, i) => p.line(day, tx + name + cell * (i + 0.5), ty + 22, { face: 'gothic', size: 17, weight: 700, ink: k.white, align: 'centre' }));
  const hours = [['午前9:00〜12:00', '○○○休○○'], ['午後3:30〜6:30', '○○○休○休']] as const;
  hours.forEach(([when, days], r) => {
    const y = ty + 30 + r * row;
    if (r === 0) p.box(tx, y, name + cell * 6, row, k.pale);
    p.line(when.slice(0, 2), tx + 6, y + 17, { face: 'gothic', size: 13, weight: 700, ink: k.ink });
    p.line(when.slice(2), tx + 6, y + 33, { face: 'gothic', size: 13, weight: 600, ink: k.ink, fit: name - 10 });
    days.split('').forEach((day, i) => p.line(day, tx + name + cell * (i + 0.5), y + 27, { face: 'gothic', size: day === '休' ? 15 : 18, weight: 700, ink: day === '休' ? k.soft : k.green, align: 'centre' }));
  });
  c.beginPath();
  c.rect(tx, ty, name + cell * 6, 30 + row * 2);
  for (let i = 0; i < 6; i++) {
    c.moveTo(tx + name + cell * i, ty);
    c.lineTo(tx + name + cell * i, ty + 30 + row * 2);
  }
  p.stroke(k.green, 1.4);
  p.line('熱中症・夏かぜのご相談', 36, 243, { face: 'round', size: 46, ink: k.ink, tight: 0.55, fit: 476 });
  // The band, a slope across it, the swallow over the slope.
  p.box(12, 268, W, 152, k.pale);
  p.corners([[12, 408], [620, 338], [620, 420], [12, 420]]).fill(k.slope);
  p.rounded(36, 284, 160, 34, 17).fill(k.green);
  p.line('内科・小児科', 116, 309, { face: 'round', size: 23, ink: k.white, align: 'centre', tight: 0.4 });
  p.line('霧瀬駅から歩いて3分', 210, 309, { face: 'gothic', size: 21, weight: 700, ink: k.ink, tight: 0.3 });
  p.line('つばめ坂医院', 34, 379, { face: 'round', size: 64, ink: k.ink, tight: 0.3, fit: 372 });
  p.at(520, 318, -0.32, 1.12, () => {
    p.curve([[-6, 4], [-26, -18], [-52, -34], [-62, -34], [-44, -18], [-24, 6], [-8, 14]]).fill(k.bird);
    p.curve([[4, 2], [16, -28], [36, -54], [44, -58], [36, -34], [26, -10], [14, 8]]).fill(k.bird);
    p.curve([[-16, 14], [2, 0], [24, -4], [36, 0], [40, 5], [26, 11], [6, 16], [-14, 18]]).fill(k.bird);
    p.corners([[-10, 12], [-46, 16], [-60, 10], [-44, 21], [-62, 30], [-38, 24], [-8, 18]]).fill(k.bird);
    p.curve([[-6, 15], [10, 9], [28, 8], [22, 12], [8, 17]]).fill(k.breast);
    p.oval(33, 6, 5, 3.4, 0.2).fill(k.throat);
    p.corners([[38, 1], [47, 5], [38, 6]]).fill(k.bird);
  });
}

function creditBank(p: Print): void {
  const k = POSTER.creditBank;
  const { c, random } = p;
  p.ground(k.ground);
  p.box(-20, 344, W + 40, 80, k.table);
  p.box(-20, 344, W + 40, 2, k.goldDark, 0.35);
  p.line('中学生までのお子さまの、はじめての口座に', 218, 84, { face: 'gothic', size: 18, weight: 600, ink: k.ink, tight: 0.3 });
  p.line('8月31日(月)まで 窓口は午後3時まで', 218, 112, { face: 'gothic', size: 18, weight: 600, ink: k.ink, tight: 0.3 });
  p.box(218, 130, 336, 1.4, k.goldDark, 0.6);
  // The tin, full, and one coin that will not go in.
  p.oval(118, 366, 88, 12).fill(k.goldDark, 0.35);
  p.at(118, 176, 0.12, 1, () => {
    p.oval(0, 0, 25).fill(k.goldDark);
    p.oval(-1.5, -1, 23).fill(k.gold);
    p.oval(-1.5, -1, 17).stroke(k.goldDark, 2, 0.8);
    p.corners([[-10, -12], [-13, 2]], true).stroke(k.ground, 4, 0.7);
  });
  p.box(44, 196, 148, 166, p.across(44, 192, k.tinPale, [k.tin, 0.3], [k.tin, 0.62], [k.tinDark, 1]));
  p.oval(118, 362, 74, 13).fill(p.across(44, 192, k.tinPale, [k.tin, 0.3], [k.tin, 0.62], [k.tinDark, 1]));
  p.oval(118, 196, 74, 14).fill(k.tinDark);
  p.oval(118, 194, 72, 12.5).fill(k.tinPale);
  p.box(92, 190.5, 52, 6.5, k.tinDark);
  p.inside(
    () => p.box(90, 150, 60, 43.5, k.gold, 0),
    () => undefined,
  );
  p.box(44, 246, 148, 62, p.across(44, 192, k.band, [k.band, 0.6], [k.table, 1]));
  p.line('ちょきん', 118, 289, { face: 'round', size: 31, ink: k.tinDark, align: 'centre' });
  for (const y of [208, 350]) p.box(44, y, 148, 3, k.tinDark, 0.5);
  const coin = (x: number, y: number, r: number, face: number, edge: number, hole = false): void => {
    p.oval(x, y + 4, r, r * 0.36).fill(edge);
    p.oval(x, y, r, r * 0.36).fill(face);
    p.oval(x, y, r * 0.74, r * 0.26).stroke(edge, 1.6);
    if (hole) p.oval(x, y, r * 0.24, r * 0.09).fill(edge);
  };
  for (const [x, y, r, s] of [[214, 372, 22, 1], [28, 384, 21, 0], [72, 392, 19, 1], [168, 390, 22, 0]] as const) coin(x, y, r, s ? k.silver : k.gold, s ? k.silverDark : k.goldDark, r < 21.5);
  for (let i = 0; i < 2; i++) coin(214 + (random.next() - 0.5) * 5, 364 - i * 8, 22, k.gold, k.goldDark);
  c.save();
  p.at(292, 384, -0.03, 1, () => {
    p.box(-44, -6, 96, 12, k.pencil);
    p.box(-44, 1, 96, 5, k.pencilDark);
    p.box(-56, -6, 12, 12, k.tin);
    p.corners([[52, -6], [52, 6], [74, 0]]).fill(k.wood);
    p.corners([[67, -2], [67, 2], [74, 0]]).fill(k.lead);
  });
  c.restore();
  p.line('夏のこども口座', 216, 236, { face: 'gothic', size: 55, weight: 900, ink: k.ink, tight: 0.55, fit: 354 });
  p.line('キャンペーン', 216, 298, { face: 'gothic', size: 55, weight: 900, ink: k.ink, tight: 0.55, fit: 354 });
  p.line([['500', 1.25], ['円から えんぴつ', 0.9], ['1', 1.25], ['本プレゼント！', 0.9]], 218, 333, { face: 'gothic', size: 23, weight: 800, ink: k.tinDark, tight: 0.4, fit: 354 });
  p.line('霧瀬信用金庫', 574, 389, { face: 'mincho', size: 28, ink: k.ink, align: 'right', track: 0.02 });
}

function museumGlass(p: Print): void {
  const k = POSTER.museum;
  const { c } = p;
  p.ground(k.paper);
  // A faint shadow on the wall behind.
  p.oval(168, 246, 52).fill(p.round(168, 246, 52, [k.veil, 0, 0.9], [k.veil, 0.8, 0.6], [k.veil, 1, 0]));
  p.corners([[136, -20], [136, 184]], true).stroke(k.thread, 1.8);
  // The bell: a thin globe open below, two strokes of a brush in it and a goldfish's red.
  const from = Math.PI * 0.62;
  const to = Math.PI * 2.38;
  p.oval(136, 234, 50, 48).fill(p.round(120, 214, 74, [k.glass, 0, 0.04], [k.glass, 0.7, 0.16], [k.glass, 1, 0.5]));
  p.curve([[98, 246], [112, 236], [128, 244], [146, 238], [160, 246], [174, 240]], true).stroke(k.stroke, 7, 0.85);
  p.curve([[104, 262], [122, 254], [140, 262], [160, 257]], true).stroke(k.stroke, 4, 0.55);
  p.curve([[126, 214], [140, 207], [152, 212], [142, 219]]).fill(k.fish);
  p.corners([[128, 214], [115, 206], [118, 215], [114, 222]]).fill(k.fish, 0.85);
  p.oval(136, 234, 50, 48, 0, from, to).stroke(k.glass, 3.6);
  p.oval(136, 234, 41, 39, 0, Math.PI * 1.08, Math.PI * 1.42).stroke(POSTER.print.white, 4.5, 0.95);
  p.oval(136, 185, 6, 4).fill(k.stroke);
  p.corners([[136, 188], [137, 300]], true).stroke(k.thread, 1.5);
  p.oval(136.6, 272, 5, 6).fill(k.glass);
  // Its slip of paper, turned a little by a wind.
  c.beginPath();
  c.moveTo(123, 300);
  c.lineTo(150, 298);
  c.bezierCurveTo(153, 326, 160, 344, 158, 378);
  c.lineTo(131, 381);
  c.bezierCurveTo(133, 350, 124, 330, 123, 300);
  c.closePath();
  p.fill(k.tag);
  p.stroke(k.tagEdge, 1.4);
  p.curve([[134, 316], [139, 336], [143, 362]], true).stroke(k.stroke, 3, 0.6);
  p.line('音のする硝子', 218, 268, { face: 'mincho', size: 56, weight: 300, ink: k.ink, track: 0.09, fit: 352 });
  p.line('風鈴 百二十点', 222, 316, { face: 'mincho', size: 25, weight: 500, ink: k.stroke, track: 0.14 });
  p.line('7月18日(土)〜9月6日(日)', 222, 348, { face: 'mincho', size: 22, weight: 600, ink: k.ink, track: 0.03 });
  p.line('霧瀬市立美術館', 222, 381, { face: 'mincho', size: 20, weight: 700, ink: k.ink, track: 0.12 });
  p.column('月曜休館(7月20日は開館)', 566, 26, { face: 'gothic', size: 12, weight: 400, ink: k.ink, track: 0.04 });
  p.column('おとな800円・高校生以下無料', 544, 26, { face: 'gothic', size: 12, weight: 400, ink: k.ink, track: 0.04, fit: 172 });
}

// The farm shop's vegetables, each about its own middle, some 60 units tall.

function maize(p: Print): void {
  const k = POSTER.farmShop;
  const { c } = p;
  p.at(0, 0, 0.5, 1, () => {
    p.curve([[-13, 26], [-15, -6], [-8, -34], [0, -40], [8, -34], [15, -6], [13, 26]]).fill(k.maize);
    c.beginPath();
    for (let row = 0; row < 9; row++) {
      for (let i = -2; i <= 2; i++) {
        const [x, y] = [i * 5.4 * (1 - Math.max(0, 3 - row) * 0.16), -31 + row * 6.4];
        c.moveTo(x + 2.4, y);
        c.ellipse(x, y, 2.2, 2.6, 0, 0, TAU);
      }
    }
    p.fill(k.maizeDark, 0.55);
    p.curve([[-15, -8], [-22, 14], [-10, 40], [0, 44], [-4, 18]]).fill(k.leaf);
    p.curve([[15, -2], [23, 16], [10, 40], [-2, 44], [4, 20]]).fill(k.green);
  });
}

function tomatoes(p: Print): void {
  const k = POSTER.farmShop;
  for (const [x, y, r] of [[18, -6, 20], [-19, 0, 23], [10, 18, 21]] as const) {
    p.oval(x, y, r, r * 0.9).fill(k.tomatoDark);
    p.oval(x - 1.5, y - 1.5, r * 0.93, r * 0.82).fill(k.tomato);
    p.oval(x - r * 0.4, y - r * 0.36, r * 0.24, r * 0.15, -0.6).fill(k.box, 0.75);
    for (let i = 0; i < 5; i++) {
      p.at(x + 2, y - r * 0.62, (i / 5) * TAU, r / 20, () => p.corners([[0, 0], [3, -5], [0, -13], [-3, -5]]).fill(k.green));
    }
  }
}

function melon(p: Print): void {
  const k = POSTER.farmShop;
  const { c } = p;
  p.inside(
    () => p.oval(-8, -6, 36, 33),
    () => {
      p.box(-60, -60, 110, 110, k.melon);
      c.beginPath();
      for (let i = -2; i <= 2; i++) {
        c.moveTo(-8 + i * 5, -42);
        for (let s = 1; s <= 6; s++) c.lineTo(-8 + i * 17 * Math.sin((s / 6) * Math.PI * 0.94 + 0.09) + (s % 2 ? 3 : -3), -42 + s * 12);
      }
      p.stroke(k.melonDark, 5.5);
      p.oval(-20, -20, 9, 5, -0.6).fill(k.box, 0.4);
    },
  );
  p.at(22, 20, 0.16, 1, () => {
    p.oval(0, 0, 29, 27, 0, 0, Math.PI).fill(k.melonDark);
    p.oval(0, 0, 25, 23, 0, 0, Math.PI).fill(k.rind);
    p.oval(0, 0, 22, 19.5, 0, 0, Math.PI).fill(k.melonFlesh);
    for (const [x, y] of [[-12, 5], [-4, 11], [5, 6], [13, 5], [2, 2]] as const) p.oval(x, y, 1.6, 2.6).fill(k.seed);
  });
}

function cucumbers(p: Print): void {
  const k = POSTER.farmShop;
  for (let i = 0; i < 3; i++) {
    p.at(-13 + i * 14, (i - 1) * 4, 0.42 + i * 0.05, 1, () => {
      p.curve([[-6, -26], [0, -30], [6, -26], [7, 6], [5, 28], [0, 31], [-5, 28], [-7, 6]]).fill(k.deep);
      p.corners([[-2.5, -24], [-2.5, 24]], true).stroke(k.leaf, 2.4, 0.8);
      p.oval(0, 30, 3, 2.4).fill(k.maize);
    });
  }
}

function aubergines(p: Print): void {
  const k = POSTER.farmShop;
  for (const [x, turn] of [[-14, 0.35], [13, 0.1]] as const) {
    p.at(x, 0, turn, 1, () => {
      p.curve([[-6, -16], [6, -16], [13, 6], [10, 24], [0, 30], [-10, 24], [-13, 6]]).fill(k.plum);
      p.curve([[4, -14], [13, 6], [10, 24], [2, 29], [7, 8]]).fill(k.plumDark);
      p.oval(-6, 8, 2.4, 9, 0.15).fill(k.box, 0.45);
      p.corners([[-9, -16], [-4, -8], [0, -15], [5, -8], [9, -16], [3, -22], [2, -31], [-2, -31], [-3, -22]]).fill(k.deep);
    });
  }
}

function soya(p: Print): void {
  const k = POSTER.farmShop;
  p.curve([[2, 32], [-2, 8], [2, -32]], true).stroke(k.deep, 3);
  for (const [x, y, turn] of [[-13, -14, -0.9], [12, -20, 0.8], [-13, 12, -1.1], [13, 6, 1], [2, -30, 0.1]] as const) {
    p.at(x, y, turn, 1, () => {
      p.curve([[-5, -15], [4, -17], [7, -4], [6, 11], [0, 18], [-6, 10], [-6, -4]]).fill(k.leaf);
      for (const by of [-9, 0, 9]) p.oval(0, by, 4.2, 4).fill(k.green, 0.75);
    });
  }
}

function peaches(p: Print): void {
  const k = POSTER.farmShop;
  for (const [x, y, r] of [[15, -5, 19], [-14, 7, 22]] as const) {
    p.at(x, y - r * 0.86, 0.8, r / 20, () => p.curve([[0, 2], [6, -9], [1, -20], [-5, -9]]).fill(k.leaf));
    p.oval(x, y, r, r * 0.93).fill(k.peachDark);
    p.oval(x - r * 0.1, y - r * 0.06, r * 0.9, r * 0.86).fill(k.peach);
    p.oval(x + r * 0.26, y + r * 0.1, r * 0.62, r * 0.7).fill(k.peachDark, 0.3);
    p.curve([[x + r * 0.04, y - r * 0.9], [x + r * 0.34, y - r * 0.2], [x + r * 0.12, y + r * 0.62]], true).stroke(k.peachDark, 2.2);
  }
}

function farmShop(p: Print): void {
  const k = POSTER.farmShop;
  p.ground(k.yellow);
  const price = (sizes: readonly (readonly [string, number])[], x: number, y: number, size: number, fit: number): void => {
    p.line(sizes, x, y, { face: 'gothic', size, weight: 900, ink: k.red, align: 'right', edge: [k.box, 3], fit });
  };
  // The upper deck.
  p.line('けさの畑から', 28, 40, { face: 'gothic', size: 30, weight: 900, ink: k.green, tight: 0.4 });
  p.line('木曜休み', 572, 38, { face: 'gothic', size: 18, weight: 800, ink: k.green, align: 'right' });
  const small = [['きゅうり', '5本', '150', cucumbers], ['なす', '4本', '180', aubergines], ['えだまめ', '1束', '300', soya], ['桃', '3個', '600', peaches]] as const;
  small.forEach(([name, count, yen, picture], i) => {
    const x = 24 + i * 139;
    p.box(x, 54, 134, 124, k.box);
    p.at(x + 42, 124, 0, 0.98, () => picture(p));
    p.line(name, x + 8, 78, { face: 'gothic', size: 20, weight: 900, ink: k.deep, tight: 0.4 });
    p.line(count, x + 126, 100, { face: 'gothic', size: 16, weight: 800, ink: k.ink, align: 'right' });
    price([[yen, 1], ['円', 0.45]], x + 128, 170, 40, 74);
  });
  // The lower: three that sell themselves, each with its price on a jagged star.
  const big = [['とうもろこし', '1本', '150', maize], ['トマト', '1袋', '200', tomatoes], ['すいか', '1玉', '1,800', melon]] as const;
  big.forEach(([name, count, yen, picture], i) => {
    const x = 24 + i * 139;
    p.box(x, 190, 134, 170, k.box);
    p.box(x, 190, 134, 34, k.green);
    p.line(name, x + 67, 216, { face: 'gothic', size: 25, weight: 900, ink: k.box, align: 'centre', tight: 0.5, fit: 128 });
    p.at(x + 46, 268, 0, 1.02, () => picture(p));
    p.at(x + 88, 330, 0, 0.86, () => {
      const star = Array.from({ length: 32 }, (_, n) => {
        const [r, turn] = [n % 2 ? 0.86 : 1, (n / 32) * TAU];
        return [Math.cos(turn) * 52 * r - 7, Math.sin(turn) * 33 * r] as const;
      });
      p.corners(star).fill(k.yellow);
    });
    p.line(count, x + 127, 252, { face: 'gothic', size: 20, weight: 900, ink: k.ink, align: 'right' });
    price([[yen, 1], ['円', 0.42]], x + 130, 349, 48, i === 2 ? 108 : 98);
  });
  p.box(441, 190, 134, 170, k.green);
  p.line('直売所', 508, 220, { face: 'gothic', size: 21, weight: 800, ink: k.yellow, align: 'centre', track: 0.25 });
  p.line('かかし', 508, 270, { face: 'round', size: 50, ink: k.box, align: 'centre', tight: 0.4, fit: 118 });
  p.line('市場', 508, 322, { face: 'round', size: 50, ink: k.box, align: 'centre', track: 0.1 });
  p.line('朝7時から', 508, 351, { face: 'gothic', size: 20, weight: 900, ink: k.yellow, align: 'centre' });
  p.line('毎朝とれたて！ 売り切れしだい終了', 300, 389, { face: 'gothic', size: 23, weight: 900, ink: k.red, align: 'centre', tight: 0.3, track: 0.08 });
}

function flats(p: Print): void {
  const k = POSTER.flats;
  const { c, random } = p;
  p.ground(p.down(0, 330, k.high, k.low));
  p.dabs(0, 60, 380, 240, 12, 260, 16, k.low, 0.2);
  // The block: seven floors, its long side in the last light, its end in the shade.
  const [x0, x1, top, floor] = [404, 566, 34, 44];
  p.corners([[x1, top], [620, top + 26], [620, 420], [x1, 420]]).fill(k.deep);
  p.box(x0, top, x1 - x0, 400, k.wall);
  p.box(x0 - 5, top - 7, x1 - x0 + 10, 8, k.roof);
  for (let f = 0; f < 7; f++) {
    const y = top + 9 + f * floor;
    for (let bay = 0; bay < 3; bay++) {
      const x = x0 + 8 + bay * 51.5;
      const lit = random.next() < 0.36;
      p.box(x, y, 45, 29, k.shade);
      p.box(x + 4, y + 3, 37, 26, lit ? k.lamp : k.pane);
      if (lit) p.box(x + 4, y + 3, 37, 26, p.down(y, y + 29, [k.wall, 0, 0], [k.wall, 1, 0.5]));
      p.box(x + 21.5, y + 3, 2, 26, k.shade);
      p.box(x - 3, y + 18, 51, 13, k.roof);
      p.box(x - 3, y + 29.5, 51, 2.5, k.shade);
    }
    p.box(x1 + 14, y + 12, 12, 17, f % 3 === 1 ? k.lamp : k.pane);
  }
  // The covered way from its door to the sheet's left edge, which is the station's side.
  p.box(-20, 384, W + 40, 40, k.floor);
  p.ridge([[-20, 372], [60, 366], [150, 374], [240, 367], [330, 374], [410, 368]], 386, k.hedge);
  c.beginPath();
  for (let x = 12; x < 440; x += 44) p.box(x, 350, 4, 36, k.shade);
  p.corners([[-20, 344], [470, 340], [476, 352], [-20, 356]]).fill(k.roof);
  p.box(-20, 355, 496, 3, k.lamp, 0.85);
  p.box(446, 318, 58, 68, k.shade);
  p.box(451, 323, 48, 63, k.lamp);
  p.box(474, 323, 2, 63, k.shade);
  p.at(491, 366, 0.16, 1, () => {
    p.corners([[-4, -15], [4, -15], [0.8, 17], [-0.8, 17]]).fill(k.umbrella);
    p.corners([[0, -15], [0, -24], [5, -24]], true).stroke(k.umbrella, 2);
  });
  p.line('改札まで屋根つき通路 雨の日も傘いらず', 32, 60, { face: 'gothic', size: 18, weight: 600, ink: k.type });
  p.line('モデルルーム公開中(土・日・祝)', 32, 88, { face: 'gothic', size: 15, weight: 500, ink: k.type });
  p.line('絵は完成予想図です', 32, 392, { face: 'gothic', size: 9, weight: 500, ink: k.type });
  p.line([['霧瀬駅 徒歩', 1], ['1', 1.7], ['分', 1]], 31, 236, { face: 'mincho', size: 43, weight: 700, ink: k.type, tight: 0.3, fit: 356 });
  p.box(32, 251, 356, 1.6, k.gold);
  p.line('ヒヨリテ霧瀬', 31, 299, { face: 'mincho', size: 45, weight: 900, ink: k.gold, tight: 0.25, track: 0.06, fit: 356 });
  p.line([['全', 1], ['42', 1.3], ['戸 1LDK〜3LDK', 1]], 32, 330, { face: 'gothic', size: 20, weight: 700, ink: k.type });
}

function drivingSchool(p: Print): void {
  const k = POSTER.drivingSchool;
  const { c } = p;
  p.ground(p.down(0, 200, k.high, k.low));
  heapedCloud(p, 120, 172, 190, 120, k.white, k.low);
  heapedCloud(p, 470, 170, 120, 58, k.white, k.low);
  p.box(-20, 170, W + 40, 40, k.sea);
  p.box(-20, 178, W + 40, 2, k.white, 0.5);
  p.box(120, 188, 260, 2, k.white, 0.4);
  p.ridge([[-20, 206], [120, 200], [300, 205], [460, 192], [620, 200]], 430, k.grass);
  p.dabs(0, 220, W, 180, 26, 130, 9, k.grassDark, 0.35);
  // The road, from the near left up to the right.
  p.corners([[-20, 330], [330, 262], [560, 190], [582, 190], [470, 300], [200, 430], [-20, 430]]).fill(k.road);
  c.beginPath();
  for (const [ax, ay, bx, by] of [[-20, 384, 60, 364], [104, 352, 180, 330], [222, 316, 290, 292]] as const) {
    c.moveTo(ax, ay);
    c.lineTo(bx, by);
  }
  p.stroke(k.dash, 6);
  for (const [x, y, s] of [[246, 390, 1], [284, 380, 0.88]] as const) {
    p.at(x, y, 0, s, () => {
      p.box(-17, 0, 34, 5, k.cone);
      p.corners([[-12, 0], [12, 0], [3.5, -36], [-3.5, -36]]).fill(k.cone);
      p.corners([[-8.6, -10], [8.6, -10], [6.3, -20], [-6.3, -20]]).fill(k.white);
    });
  }
  // The school's car, nobody to be seen in it.
  p.at(116, 352, -0.13, 1.06, () => {
    p.oval(2, 27, 92, 8).fill(k.tyre, 0.35);
    p.curve([[-87, 18], [-89, 2], [-86, -14], [-72, -20], [-50, -22], [-32, -46], [8, -50], [38, -46], [58, -20], [80, -15], [89, -3], [88, 18]]).fill(k.car);
    p.corners([[-88, 6], [89, 6], [88, 19], [-88, 19]]).fill(k.carShade);
    p.box(-88, -4, 176, 7, k.stripe);
    p.corners([[-46, -21], [-28, -41], [-3, -43], [-3, -21]]).fill(p.down(-43, -21, k.paneTop, k.pane));
    p.corners([[3, -21], [3, -43], [34, -40], [49, -21]]).fill(p.down(-43, -21, k.paneTop, k.pane));
    p.box(-7, -61, 26, 12, k.tag);
    for (const x of [-52, 52]) {
      p.oval(x, 18, 17).fill(k.tyre);
      p.oval(x, 18, 9).fill(k.carShade);
      p.oval(x, 18, 3).fill(k.tyre);
    }
    p.oval(82, -4, 5, 4).fill(k.tag);
  });
  p.line('普通車 AT・MT', 30, 40, { face: 'gothic', size: 22, weight: 800, ink: k.edge });
  p.line('学割あり・送迎バス無料', 30, 68, { face: 'gothic', size: 18, weight: 700, ink: k.edge });
  p.line('夏休みに', 26, 258, { face: 'gothic', size: 50, weight: 900, ink: k.white, tight: 0.55, slant: 0.18, edge: [k.edge, 7] });
  p.line('普通免許！', 236, 262, { face: 'gothic', size: 72, weight: 900, ink: k.white, tight: 0.45, slant: 0.18, edge: [k.edge, 7], fit: 350 });
  p.corners([[342, 288], [586, 288], [578, 328], [334, 328]]).fill(k.tag);
  p.line('夏の短期コース 受付中', 460, 318, { face: 'gothic', size: 28, weight: 900, ink: k.white, align: 'centre', tight: 0.4, fit: 224 });
  p.line('燕ヶ浜自動車学校', 580, 378, { face: 'gothic', size: 34, weight: 900, ink: k.edge, align: 'right', tight: 0.2, edge: [k.white, 5], fit: 262 });
}

function paperbacks(p: Print): void {
  const k = POSTER.paperbacks;
  const { c } = p;
  p.ground(p.down(0, 340, k.high, k.low));
  p.dabs(0, 120, W, 200, 14, 280, 15, k.page, 0.16);
  p.box(-20, 344, W + 40, 80, p.down(344, 400, k.ground, k.groundDark));
  // The lighthouse where the line ends.
  p.corners([[64, 345], [67, 316], [75, 316], [78, 345]]).fill(k.tower);
  p.box(66.5, 326, 9, 6, k.ribbon);
  p.box(66, 309, 10, 8, k.beam);
  p.corners([[64, 310], [71, 303], [78, 310]]).fill(k.ribbon);
  p.corners([[66, 311], [-20, 296], [-20, 318]]).fill(p.across(66, -20, [k.beam, 0, 0.7], [k.beam, 1, 0]));
  p.corners([[76, 311], [190, 298], [190, 322]]).fill(p.across(76, 190, [k.beam, 0, 0.7], [k.beam, 1, 0]));
  // The single rail line, out of the book and away.
  p.curve([[462, 372], [360, 374], [240, 362], [130, 351], [74, 346]], true).stroke(k.rail, 3.4);
  p.curve([[462, 384], [350, 387], [220, 370], [120, 353], [74, 346]], true).stroke(k.rail, 3.4);
  c.beginPath();
  for (let i = 0; i < 24; i++) {
    const at = (i / 24) ** 1.35;
    const [x, y, h] = [452 - at * 368, 380 - at * 33, 9 * (1 - at) + 1];
    c.moveTo(x + h * 0.4, y - h);
    c.lineTo(x - h * 0.4, y + h);
  }
  p.stroke(k.rail, 2.4, 0.6);
  // The book, face down like a roof, open at the last page read.
  p.oval(500, 386, 92, 7).fill(k.groundDark, 0.9);
  p.corners([[402, 382], [494, 212], [508, 212], [596, 382], [584, 384], [501, 230], [414, 384]]).fill(k.pageEdge);
  p.corners([[410, 380], [501, 226], [588, 380]]).fill(k.groundDark);
  p.corners([[410, 380], [501, 226], [501, 380]]).fill(k.beam, 0.32);
  for (let i = 0; i < 3; i++) p.corners([[407 + i * 5, 381], [499 + i, 216 + i * 5]], true).stroke(k.page, 2.6);
  for (let i = 0; i < 3; i++) p.corners([[592 - i * 5, 381], [503 - i, 216 + i * 5]], true).stroke(k.page, 2.6);
  p.corners([[392, 380], [402, 384], [501, 214], [501, 200]]).fill(k.coverPale);
  p.corners([[608, 380], [598, 384], [501, 214], [501, 200]]).fill(k.cover);
  p.corners([[493, 212], [501, 199], [509, 212], [501, 221]]).fill(k.spine);
  p.curve([[501, 218], [505, 250], [497, 276], [503, 302]], true).stroke(k.ribbon, 4.5);
  p.line('一冊に一枚、しおりつき。', 34, 48, { face: 'gothic', size: 17, weight: 500, ink: k.ink });
  p.line('お近くの書店で', 34, 74, { face: 'gothic', size: 17, weight: 500, ink: k.ink });
  p.line('読み終えたら、', 32, 238, { face: 'mincho', size: 45, weight: 700, ink: k.ink, tight: 0.35, track: 0.03 });
  p.line('終点だった。', 112, 292, { face: 'mincho', size: 45, weight: 700, ink: k.ink, tight: 0.35, track: 0.03 });
  p.line([['灯台文庫 ', 1.1], ['夏の48冊', 1]], 104, 332, { face: 'mincho', size: 26, weight: 800, ink: k.cover, track: 0.04 });
}

function stampRally(p: Print): void {
  const k = POSTER.stampRally;
  const { c, random } = p;
  p.ground(k.card);
  c.beginPath();
  for (let x = 12; x < W; x += 24) {
    c.moveTo(x, -20);
    c.lineTo(x, 420);
  }
  for (let y = 8; y < H; y += 24) {
    c.moveTo(-20, y);
    c.lineTo(620, y);
  }
  p.stroke(k.grid, 1, 0.55);
  // Twelve places, nine of them visited; each stamp a sign of its own, drawn within a radius of 40.
  const signs: readonly ((ink: number) => void)[] = [
    (ink) => {
      p.corners([[-26, 16], [-6, -18], [4, -4], [11, -12], [27, 16]]).fill(ink);
      p.corners([[-12, -8], [-6, -18], [1, -8], [-3, -11], [-6, -7], [-9, -11]]).fill(k.card);
    },
    (ink) => {
      for (const y of [-10, 2, 14]) p.curve([[-26, y], [-17, y - 7], [-8, y], [1, y - 7], [10, y], [19, y - 7], [27, y]], true).stroke(ink, 4.5);
    },
    (ink) => {
      p.curve([[-28, 10], [0, -12], [28, 10]], true).stroke(ink, 5);
      p.corners([[-28, -8], [28, -8]], true).stroke(ink, 3);
      for (const x of [-18, -9, 0, 9, 18]) p.corners([[x, -8], [x, 12 - (18 - Math.abs(x)) * 0.8]], true).stroke(ink, 2.6);
      p.corners([[-26, 19], [26, 19]], true).stroke(ink, 3);
    },
    (ink) => {
      for (let i = 0; i < 12; i++) p.at(0, -2, (i / 12) * TAU, 1, () => p.oval(0, -18, 4, 8).fill(ink));
      p.oval(0, -2, 9.5).fill(ink);
      p.oval(0, -2, 6).fill(k.card);
      p.corners([[0, 18], [0, 27]], true).stroke(ink, 4);
    },
    (ink) => {
      for (const [x, turn] of [[-1, 1.25], [1, -1.25]] as const) {
        p.at(x, -8, turn, 1, () => p.oval(0, -15, 4.6, 14).fill(ink));
        p.at(x, -1, turn * 1.28, 1, () => p.oval(0, -14, 4.2, 13).fill(ink));
      }
      p.corners([[0, -16], [0, 25]], true).stroke(ink, 5);
      p.oval(0, -19, 5.5).fill(ink);
    },
    (ink) => {
      p.corners([[-9, 24], [-5, -12], [5, -12], [9, 24]]).fill(ink);
      p.box(-7.4, 2, 15, 6, k.card);
      p.box(-7, -21, 14, 8, ink);
      p.corners([[-9, -21], [0, -29], [9, -21]]).fill(ink);
      p.corners([[-11, -17], [-28, -23], [-28, -11]]).fill(ink);
      p.corners([[11, -17], [28, -23], [28, -11]]).fill(ink);
    },
    (ink) => {
      p.oval(0, -6, 17, 16, 0, Math.PI * 0.8, Math.PI * 2.2).stroke(ink, 5);
      p.corners([[0, -8], [0, 12]], true).stroke(ink, 2.5);
      p.corners([[-6, 11], [6, 11], [8, 29], [-4, 29]]).fill(ink);
      p.corners([[0, -30], [0, -22]], true).stroke(ink, 3);
    },
    (ink) => {
      p.oval(0, 6, 25, 14, 0, -0.35, Math.PI + 0.35).stroke(ink, 5.5);
      for (const x of [-11, 0, 11]) p.curve([[x, 6], [x - 5, -4], [x + 4, -14], [x, -24]], true).stroke(ink, 4.5);
    },
    (ink) => {
      p.rounded(-20, -22, 40, 42, 8).fill(ink);
      p.box(-14, -14, 12, 14, k.card);
      p.box(2, -14, 12, 14, k.card);
      p.oval(-12, 11, 3.6).fill(k.card);
      p.oval(12, 11, 3.6).fill(k.card);
      p.corners([[-24, 26], [24, 26]], true).stroke(ink, 4);
    },
  ];
  const inks = [k.vermilion, k.indigo, k.green, k.vermilion, k.green, k.indigo, k.indigo, k.vermilion, k.green];
  for (let i = 0; i < 12; i++) {
    const [x, y] = [66 + (i % 6) * 93.6, i < 6 ? 132 : 236];
    const sign = signs[i];
    p.oval(x, y, 41).fill(k.card);
    if (!sign) {
      c.setLineDash([7, 7]);
      p.oval(x, y, 38).stroke(k.empty, 2.6);
      c.setLineDash([]);
      p.line(`${i + 1}`, x, y + 9, { face: 'round', size: 25, ink: k.empty, align: 'centre' });
      continue;
    }
    const ink = inks[i]!;
    p.at(x + (random.next() - 0.5) * 7, y + (random.next() - 0.5) * 6, (random.next() - 0.5) * 0.5, 1, () => {
      p.oval(0, 0, 38).stroke(ink, 4);
      sign(ink);
      // Where the pad left it thin.
      for (let n = 0; n < 11; n++) {
        const [turn, r] = [random.next() * TAU, random.next() * 38];
        p.oval(Math.cos(turn) * r, Math.sin(turn) * r, 2 + random.next() * 6, 1 + random.next() * 2.4, random.next() * 3).fill(k.card, 0.42);
      }
    });
  }
  p.line('スタンプを12個集めて応募しよう', 32, 56, { face: 'round', size: 21, weight: 700, ink: k.ink, tight: 0.2 });
  p.line('夏の県めぐり実行委員会', 568, 55, { face: 'gothic', size: 13, weight: 600, ink: k.ink, align: 'right' });
  // The prize, in the corner.
  p.at(560, 338, -0.3, 1, () => {
    const r = 82;
    const wedge = (reach: number): void => {
      c.beginPath();
      c.moveTo(0, -r * 0.62);
      c.arc(0, -r * 0.62, reach, Math.PI * 0.24, Math.PI * 0.8);
      c.closePath();
    };
    wedge(r * 1.5);
    p.fill(k.rind);
    wedge(r * 1.4);
    p.fill(k.rindPale);
    wedge(r * 1.31);
    p.fill(k.flesh);
    for (const [x, y] of [[-24, 8], [-4, 18], [16, 10], [-40, 30], [-14, 38], [10, 40], [34, 26], [-2, -8]] as const) p.oval(x, y, 2.6, 4.2, x * 0.012).fill(k.seed);
  });
  p.line('すいか一玉が当たる！', 30, 334, { face: 'round', size: 46, ink: k.vermilion, tight: 0.55, fit: 440 });
  p.line('夏の県めぐり スタンプラリー', 32, 362, { face: 'round', size: 21, ink: k.ink, tight: 0.35 });
  p.rounded(332, 344, 128, 24, 12).fill(k.vermilion);
  p.line('抽選で100名様', 396, 362, { face: 'gothic', size: 16, weight: 800, ink: k.card, align: 'centre', tight: 0.2 });
  p.line('県内12か所 8月31日(月)まで', 32, 387, { face: 'gothic', size: 17, weight: 700, ink: k.ink, tight: 0.2 });
}

function beach(p: Print): void {
  const k = POSTER.beach;
  const { c, random } = p;
  p.ground(p.down(0, 200, k.high, k.low));
  heapedCloud(p, 420, 196, 250, 172, k.cloud, k.cloudShade);
  p.box(-20, 194, W + 40, 110, p.down(194, 296, k.sea, [k.sea, 0.35], [k.shore, 1]));
  p.dabs(0, 200, W, 60, 26, 90, 2.4, k.surf, 0.45);
  const edge = [[-20, 290], [70, 298], [180, 286], [300, 297], [420, 288], [520, 296], [620, 286]] as const;
  p.ridge(edge.map(([x, y]) => [x, y - 9] as const), 420, k.surf);
  p.ridge(edge.map(([x, y]) => [x, y + 2] as const), 420, k.sandDark);
  p.ridge(edge.map(([x, y]) => [x, y + 9] as const), 420, k.sand);
  p.curve(edge.map(([x, y]) => [x, y - 24] as const), true).stroke(k.surf, 3, 0.7);
  c.beginPath();
  for (let i = 0; i < 50; i++) {
    const [x, y] = [random.next() * W, 312 + random.next() * 88];
    c.moveTo(x + 1.2, y);
    c.arc(x, y, 1.1, 0, TAU);
  }
  p.fill(k.sandDark, 0.8);
  // The last of the track, and the stop at its end.
  p.corners([[620, 352], [424, 336], [424, 341], [620, 360]]).fill(k.stop);
  p.corners([[620, 376], [424, 354], [424, 360], [620, 385]]).fill(k.stop);
  c.beginPath();
  for (let i = 0; i < 6; i++) {
    c.moveTo(444 + i * 33, 334 + i * 3);
    c.lineTo(436 + i * 33, 366 + i * 3.6);
  }
  p.stroke(k.stop, 5, 0.75);
  p.at(426, 340, 0, 1, () => {
    p.corners([[-10, 18], [0, -48], [8, -48], [10, 18]]).fill(k.stop);
    p.corners([[2, -44], [50, 8], [44, 13], [0, -30]]).fill(k.stop);
    p.box(-21, -64, 42, 19, k.stop);
    p.box(-17, -60, 34, 11, k.stopRed);
    p.box(-5, -60, 10, 11, k.white);
  });
  // A parasol and a swim ring.
  p.at(360, 312, 0.12, 0.8, () => {
    p.box(-1.7, -40, 3.4, 60, k.stop);
    p.inside(
      () => p.oval(0, -32, 40, 31, 0, Math.PI, TAU),
      () => {
        p.box(-50, -70, 100, 50, k.red);
        p.corners([[0, -66], [-27, -30], [-11, -30]]).fill(k.white);
        p.corners([[0, -66], [27, -30], [11, -30]]).fill(k.white);
      },
    );
  });
  p.oval(384, 334, 17, 9).stroke(k.red, 8);
  c.setLineDash([9, 9]);
  p.oval(384, 334, 17, 9).stroke(k.white, 8);
  c.setLineDash([]);
  p.line('終点から歩いて5分', 30, 40, { face: 'gothic', size: 18, weight: 700, ink: k.white });
  p.line('燕ヶ浜観光協会', 30, 66, { face: 'gothic', size: 15, weight: 600, ink: k.white });
  p.line([['海開き ', 1.32], ['7', 1.15], ['月', 0.8], ['18', 1.15], ['日(土)', 0.8]], 27, 249, { face: 'mincho', size: 42, weight: 900, ink: k.white, tight: 0.3, fit: 352 });
  p.line('燕ヶ浜海水浴場', 28, 357, { face: 'gothic', size: 41, weight: 900, ink: k.navy, fit: 290 });
  p.line('8月23日(日)まで 午前9時〜午後4時', 30, 387, { face: 'gothic', size: 21, weight: 700, ink: k.navy, tight: 0.2, fit: 288 });
}

function wagashi(p: Print): void {
  const k = POSTER.wagashi;
  p.ground(k.ground);
  p.ground(p.round(330, 290, 330, [k.groundPale, 0, 1], [k.groundPale, 0.4, 0.75], [k.groundPale, 1, 0]));
  // The long plate, its foot in shade.
  p.oval(330, 344, 168, 32).fill(k.plateEdge, 0.25);
  p.rounded(176, 288, 308, 62, 24).fill(k.plateEdge);
  p.rounded(176, 282, 308, 60, 24).fill(k.plate);
  p.rounded(188, 289, 284, 45, 18).stroke(k.plateEdge, 1.6, 0.7);
  // The leaf under the bar.
  p.curve([[190, 330], [236, 304], [320, 300], [402, 318], [330, 330], [240, 336]]).fill(k.leaf);
  p.curve([[192, 329], [280, 316], [400, 318]], true).stroke(k.leafPale, 1.8);
  // The bar, its slice laid down before it.
  const bar = (x: number, y: number, w: number, h: number): void => {
    p.corners([[x, y], [x + 22, y - 24], [x + w + 22, y - 24], [x + w, y]]).fill(k.jellyTop);
    p.corners([[x + w, y], [x + w + 22, y - 24], [x + w + 22, y + h - 24], [x + w, y + h]]).fill(k.jellySide);
    p.box(x, y, w, h, p.down(y, y + h, k.jelly, k.jellySide));
    p.corners([[x + 4, y + 2.5], [x + w - 3, y + 2.5]], true).stroke(k.wet, 2.4, 0.95);
    p.corners([[x + 28, y - 18], [x + w * 0.72, y - 18]], true).stroke(k.wet, 4, 0.55);
    p.box(x + 5, y + 8, 5, h - 15, k.wet, 0.3);
  };
  bar(212, 262, 150, 52);
  p.at(414, 304, 0, 1, () => {
    p.corners([[-30, 14], [-14, -30], [34, -30], [18, 14]]).fill(k.jellyTop);
    p.corners([[-30, 14], [18, 14], [18, 24], [-30, 24]]).fill(k.jelly);
    p.corners([[18, 14], [34, -30], [34, -20], [18, 24]]).fill(k.jellySide);
    p.corners([[-24, 9], [-10, -25]], true).stroke(k.wet, 3.4, 0.8);
    p.corners([[-26, 15.5], [15, 15.5]], true).stroke(k.wet, 2, 0.9);
  });
  p.column('涼を、', 560, 196, { face: 'mincho', size: 37, weight: 700, ink: k.type, tight: 0.4, track: 0.03 });
  p.column('切り分ける。', 513, 196, { face: 'mincho', size: 37, weight: 700, ink: k.type, tight: 0.5, fit: 196 });
  p.line('水ようかん', 26, 234, { face: 'mincho', size: 43, weight: 900, ink: k.type, tight: 0.4 });
  p.line([['一本', 0.8], ['980', 1.25], ['円', 0.8]], 28, 272, { face: 'mincho', size: 25, weight: 600, ink: k.wet });
  p.line('菓子処 霧瀬屋', 28, 380, { face: 'mincho', size: 24, weight: 700, ink: k.type, track: 0.08 });
  p.line('霧瀬駅前 8月31日まで', 232, 380, { face: 'gothic', size: 15, weight: 400, ink: k.type, track: 0.06 });
}

function newspaper(p: Print): void {
  const k = POSTER.newspaper;
  const { c, random } = p;
  p.ground(k.clear);
  // The front page, lying a little askew, its fold at the foot.
  p.at(300, 96, -0.014, 1, () => {
    p.box(-292, -140, 596, 268, k.grey, 0.6);
    p.box(-300, -146, 600, 268, k.paper);
    const lines = (x: number, y: number, w: number, h: number): void => {
      c.beginPath();
      for (let i = 0; i * 7 < w; i++) {
        c.moveTo(x + i * 7, y);
        c.lineTo(x + i * 7, y + h * (i * 7 > w - 8 ? 0.4 + random.next() * 0.5 : 1));
      }
      // Broken into characters, as a page is read from across the aisle.
      c.lineCap = 'butt';
      c.setLineDash([4.4, 1.5, 3.8, 1.5, 4.8, 1.8]);
      p.stroke(k.grey, 4.4, 0.9);
      c.setLineDash([]);
      c.lineCap = 'round';
    };
    for (const [row, y] of [[0, -76], [1, 0], [2, 60]] as const) {
      if (row !== 1) lines(-284, y, 220, 50);
      else lines(-284, y - 14, 480, 60);
      p.box(-288, y + 53, 490, 1, k.grey);
    }
    lines(118, -76, 80, 48);
    lines(-40, 60, 240, 50);
    // The picture of the day: fireworks over roofs, in a coarse screen of dots.
    p.box(-46, -84, 150, 108, k.night);
    c.beginPath();
    for (let i = 0; i < 20; i++) {
      for (let r = 1; r < 6; r++) {
        const turn = (i / 20) * TAU;
        const [x, y] = [22 + Math.cos(turn) * r * 8.4, -42 + Math.sin(turn) * r * 7.4];
        c.moveTo(x + 2, y);
        c.arc(x, y, 2.5 - r * 0.24, 0, TAU);
      }
    }
    p.fill(k.white);
    p.corners([[-46, 24], [-46, 8], [-28, -4], [-8, 8], [-8, 12], [14, 12], [32, 2], [52, 12], [52, 6], [76, -6], [104, 8], [104, 24]]).fill(k.ink);
    p.box(212, -140, 74, 218, k.ink);
    p.column('霧瀬新報', 249, -82, { face: 'mincho', size: 50, weight: 900, ink: k.white, fit: 150 });
  });
  p.box(-20, 206, W + 40, 220, k.clear);
  p.box(-20, 206, W + 40, 9, p.down(206, 215, [k.ink, 0, 0.28], [k.ink, 1, 0]));
  p.line('まずは一週間', 30, 262, { face: 'mincho', size: 40, weight: 900, ink: k.ink, tight: 0.4 });
  p.line('無料試し読み', 29, 320, { face: 'mincho', size: 57, weight: 900, ink: k.red, tight: 0.3, fit: 334 });
  p.box(30, 336, 330, 42, k.red);
  p.line('お申し込みは お近くの販売店へ', 195, 365, { face: 'gothic', size: 22, weight: 800, ink: k.white, align: 'centre', tight: 0.4, fit: 312 });
  p.box(382, 306, 190, 72, k.ink);
  p.line('霧瀬新報', 477, 357, { face: 'mincho', size: 43, weight: 900, ink: k.white, align: 'centre', track: 0.02, fit: 176 });
  p.line([['ひと月', 0.8], ['2,900', 1.15], ['円', 0.8]], 572, 292, { face: 'gothic', size: 20, weight: 800, ink: k.ink, align: 'right' });
}

function mosquitoCoil(p: Print): void {
  const k = POSTER.mosquitoCoil;
  const { c } = p;
  p.ground(p.down(0, H, k.high, k.low));
  p.dabs(0, 60, W, 260, 16, 300, 18, k.low, 0.24);
  p.oval(486, 58, 60).fill(p.round(486, 58, 60, [k.smoke, 0, 0.5], [k.smoke, 1, 0]));
  p.oval(486, 58, 27).fill(k.smoke);
  // The coil, larger than the sheet has room for, on its little stand's shade.
  const [x, y] = [462, 344];
  p.oval(x + 4, y + 10, 148).fill(k.tray, 0.75);
  const spiral = (drop: number): void => {
    c.beginPath();
    for (let i = 0; i <= 260; i++) {
      const turn = (i / 260) * 3.62 * TAU + 0.6;
      const r = 13 + (i / 260) * 126;
      const [px, py] = [x + Math.cos(turn) * r, y + drop + Math.sin(turn) * r];
      if (i === 0) c.moveTo(px, py);
      else c.lineTo(px, py);
    }
  };
  c.lineCap = 'butt';
  spiral(5);
  p.stroke(k.coilDark, 23);
  spiral(0);
  p.stroke(k.coil, 22);
  spiral(-5);
  p.stroke(k.coilPale, 4, 0.8);
  c.lineCap = 'round';
  const end = 3.62 * TAU + 0.6;
  const [ex, ey] = [x + Math.cos(end) * 139, y + Math.sin(end) * 139];
  p.oval(ex, ey, 40).fill(p.round(ex, ey, 40, [k.ember, 0, 0.75], [k.ember, 1, 0]));
  p.oval(ex, ey, 11.5).fill(k.ash);
  p.oval(ex, ey + 2, 9).fill(k.ember);
  // Its smoke, straight up and then undecided.
  const smoke = [[ex, ey - 12], [ex + 5, ey - 50], [ex - 6, ey - 86], [ex + 14, ey - 122], [ex - 4, ey - 158], [ex + 22, ey - 200], [ex + 8, ey - 260]] as const;
  p.curve(smoke, true).stroke(k.smoke, 9, 0.22);
  p.curve(smoke, true).stroke(k.smoke, 3, 0.8);
  p.line('30巻入り 線香立てつき', 32, 48, { face: 'gothic', size: 18, weight: 600, ink: k.type });
  p.line('火のもとにご注意ください', 32, 74, { face: 'gothic', size: 13, weight: 500, ink: k.type });
  p.line([['1', 1.2], ['巻で約', 0.9], ['7', 1.35], ['時間', 0.9]], 30, 244, { face: 'gothic', size: 51, weight: 800, ink: k.type, tight: 0.55 });
  p.line('朝まで長持ち！', 30, 302, { face: 'gothic', size: 51, weight: 800, ink: k.type, tight: 0.55, fit: 278 });
  p.box(30, 322, 268, 58, k.type);
  p.box(35, 327, 258, 48, k.ink, 0.12);
  p.line('蚊とり', 44, 347, { face: 'gothic', size: 16, weight: 700, ink: k.ink });
  p.line('線香', 44, 368, { face: 'gothic', size: 16, weight: 700, ink: k.ink, track: 0.5 });
  p.line('宵待香', 104, 369, { face: 'mincho', size: 50, weight: 900, ink: k.ink, track: 0.08, fit: 182 });
}

function spaceForHire(p: Print): void {
  const k = POSTER.space;
  const { c } = p;
  p.ground(k.paper);
  c.setLineDash([13, 9]);
  c.lineCap = 'butt';
  p.corners([[24, 24], [576, 24], [576, 380], [24, 380]]).stroke(k.dash, 2.6);
  c.setLineDash([]);
  for (const x of [24, 576]) {
    p.oval(x + 2, 27, 9).fill(k.dash, 0.8);
    p.oval(x, 24, 9).fill(k.pinDark);
    p.oval(x - 1, 22.6, 6.4).fill(k.pin);
  }
  p.line('一枚、一週間から。', 300, 92, { face: 'gothic', size: 17, weight: 500, ink: k.soft, align: 'centre', track: 0.04 });
  p.line('お申し込みは霧瀬駅の窓口へ', 300, 118, { face: 'gothic', size: 17, weight: 500, ink: k.soft, align: 'centre', track: 0.04 });
  p.line('いま、読みましたね。', 300, 284, { face: 'gothic', size: 66, weight: 800, ink: k.ink, align: 'centre', tight: 0.5, fit: 500 });
  p.line('この場所に、広告を出しませんか。', 300, 330, { face: 'gothic', size: 25, weight: 500, ink: k.ink, align: 'centre', tight: 0.3 });
  p.line('霧瀬鉄道', 560, 366, { face: 'gothic', size: 19, weight: 800, ink: k.green, align: 'right', track: 0.08 });
}

function tatami(p: Print): void {
  const k = POSTER.tatami;
  const { c } = p;
  p.ground(k.old);
  p.box(300, -20, 340, 440, k.fresh);
  // The weave: rush over rush, the warp showing as faint upright rows.
  for (const [x, w, dark] of [[-20, 320, k.oldDark], [300, 320, k.freshDark]] as const) {
    c.beginPath();
    for (let y = -4; y < 352; y += 5) {
      c.moveTo(x, y);
      c.lineTo(x + w, y);
    }
    c.lineCap = 'butt';
    p.stroke(dark, 1.8, 0.65);
    c.beginPath();
    for (let i = 10; i < w; i += 20) {
      c.moveTo(x + i, -20);
      c.lineTo(x + i, 420);
    }
    p.stroke(dark, 3, 0.35);
  }
  // The old face turned back at its corner, to the green it hides.
  p.corners([[-20, -20], [128, -20], [-20, 120]]).fill(k.cloth);
  p.corners([[132, -14], [-10, 124], [92, 96]]).fill(k.cloth, 0.3);
  p.corners([[128, -20], [-20, 120], [84, 86]]).fill(k.fresh);
  p.corners([[128, -20], [-20, 120]], true).stroke(k.freshDark, 4);
  const cloth = (x: number, y: number, w: number, h: number): void => {
    p.box(x, y, w, h, k.cloth);
    p.inside(
      () => {
        c.beginPath();
        c.rect(x, y, w, h);
      },
      () => {
        c.beginPath();
        for (let i = 0; i * 13 < w + 13; i++) {
          for (let j = 0; j * 13 < h + 13; j++) {
            const [cx, cy] = [x + i * 13 + (j % 2) * 6.5, y + 4 + j * 13];
            c.moveTo(cx, cy - 4);
            c.lineTo(cx + 4, cy);
            c.lineTo(cx, cy + 4);
            c.lineTo(cx - 4, cy);
            c.closePath();
          }
        }
        p.fill(k.clothPale, 0.75);
      },
    );
  };
  p.box(298.5, -20, 3, 370, k.cloth, 0.55);
  cloth(-20, 346, 640, 74);
  p.box(-20, 343, 640, 3, k.cloth, 0.35);
  p.line('一畳4,500円から', 572, 60, { face: 'gothic', size: 23, weight: 700, ink: k.ink, align: 'right' });
  // The seam runs between two characters, and each half of the lower line lies on the mat it speaks of.
  p.line('畳、裏返', 291, 288, { face: 'mincho', size: 80, weight: 900, ink: k.ink, align: 'right', tight: 0.55, fit: 268 });
  p.line('せます。', 310, 288, { face: 'mincho', size: 80, weight: 900, ink: k.ink, tight: 0.55 });
  p.line('表が日に焼けても、', 296, 328, { face: 'gothic', size: 24, weight: 700, ink: k.ink, align: 'right', tight: 0.3 });
  p.line('裏は青いまま。', 311, 328, { face: 'gothic', size: 24, weight: 700, ink: k.ink, tight: 0.3 });
  p.box(384, 354, 190, 40, k.cloth);
  p.line('麦浦畳店', 574, 387, { face: 'mincho', size: 36, weight: 900, ink: k.type, align: 'right', track: 0.12 });
}

/** All there are, by name. */
export const SHEETS = {
  fireworks: { kind: 'outing', tone: 'dark', draw: fireworks },
  dayTicket: { kind: 'railway', tone: 'green', draw: dayTicket },
  mannersCicada: { kind: 'railway', tone: 'white', draw: mannersCicada },
  onsenInn: { kind: 'outing', tone: 'green', whole: true, draw: onsenInn },
  weeklyMagazine: { kind: 'reading', tone: 'white', whole: true, draw: weeklyMagazine },
  cramSchool: { kind: 'learning', tone: 'yellow', draw: cramSchool },
  barleyTea: { kind: 'food', tone: 'blue', draw: barleyTea },
  ramune: { kind: 'food', tone: 'blue', draw: ramune },
  clinic: { kind: 'town', tone: 'white', whole: true, draw: clinic },
  creditBank: { kind: 'town', tone: 'cream', draw: creditBank },
  museumGlass: { kind: 'outing', tone: 'white', draw: museumGlass },
  farmShop: { kind: 'food', tone: 'yellow', whole: true, draw: farmShop },
  flats: { kind: 'house', tone: 'blue', draw: flats },
  drivingSchool: { kind: 'learning', tone: 'green', draw: drivingSchool },
  paperbacks: { kind: 'reading', tone: 'cream', draw: paperbacks },
  stampRally: { kind: 'outing', tone: 'cream', whole: true, draw: stampRally },
  beach: { kind: 'outing', tone: 'blue', whole: true, draw: beach },
  wagashi: { kind: 'food', tone: 'dark', draw: wagashi },
  newspaper: { kind: 'reading', tone: 'white', draw: newspaper },
  mosquitoCoil: { kind: 'house', tone: 'dark', draw: mosquitoCoil },
  spaceForHire: { kind: 'railway', tone: 'white', draw: spaceForHire },
  tatami: { kind: 'house', tone: 'yellow', draw: tatami },
} as const satisfies Record<string, Sheet>;

export type SheetName = keyof typeof SHEETS;
export const SHEET_NAMES = Object.keys(SHEETS) as SheetName[];
