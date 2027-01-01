import { POSTER } from '../../palette';
import { contour, drawn, ink, ring, shape, type Dot } from './pen';
import { SHEET_FOLD, SHEET_HEIGHT, SHEET_WIDTH, type Print, type Words } from './print';

/*
 * The advertisements in the carriage: one summer of a small railway's country, and nobody's in particular. Every
 * name, place and thing for sale is made up, and no telephone number or address given. Nine have a drawing of their own
 * (figures/), six of them with a figure, and here the type in the room it leaves; the others are drawn here with the pen (pen.ts): the form,
 * two flat tones with a crisp edge, one light, and a line in a dark version of the colour it bounds.
 * Each is a drawing on a Print, in its inks (palette.ts, POSTER). A new character in a line needs the
 * faces' subsets built again (scripts/subset-font.ts; a test holds the two together).
 *
 * In the row over the window an ordinary view shows a sheet from SHEET_FOLD down. So what it is and who
 * sells it stands below that line, whole; above it goes the rest of the picture and what is read from near.
 */

/** A part of a sheet, in its units. */
export type Box = readonly [left: number, top: number, right: number, bottom: number];

/**
 * A sheet's drawing (figures/), of a figure or of a place or thing without one: the colours of the ground under it, from the top down, which hang
 * alone until it has come; what no word may stand on, a figure's head with its hair and hat first, and her hands with what they
 * hold; and her face from the eyes to the chin.
 */
export interface Picture {
  readonly ground: readonly [high: number, middle: number, low: number];
  readonly clear: readonly Box[];
  readonly face?: Box;
}

/** What two sheets beside each other must not share: the kind of thing, and the ground's tone. */
export interface Sheet {
  readonly kind: 'railway' | 'outing' | 'food' | 'town' | 'learning' | 'reading' | 'house';
  readonly tone: 'white' | 'cream' | 'yellow' | 'green' | 'blue' | 'dark';
  /** Crowded enough to hang beside the window, where a sheet is seen whole. */
  readonly whole?: true;
  /** Of no season: the same one hangs all the year. Every other sheet has a version for each of the other three (seasons/table.ts). */
  readonly always?: true;
  /** Never two with a face on them side by side (hang.ts). */
  readonly picture?: Picture;
  readonly draw: (p: Print) => void;
}

const W = SHEET_WIDTH;
const H = SHEET_HEIGHT;
const TAU = Math.PI * 2;
/** The inks of a sheet, or another season's in their place. */
export type Inks<Name extends keyof typeof POSTER> = { readonly [Ink in keyof (typeof POSTER)[Name]]: number };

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

// ---- What is of the season ----

/**
 * What a season changes of the sheets here, as summer has it: their words, and the small pictures in them. Another season gives its own to the
 * same painter (seasons/table.ts), so that the layout stands in one place. A picture is drawn about the place the painter gives it.
 */
type Drawn = (p: Print) => void;
export const SUMMER = {
  fireworks: {
    aside: ['川面にひらく', '夏の大輪'],
    title: '花火大会' as Words,
    over: '霧瀬川',
    nth: '第46回',
    date: [['8', 1.65], ['月', 0.9], ['8', 1.65], ['日(土)', 0.9]] as Words,
    hour: '午後7時30分から',
  },
  dayTicket: { name: '夏のいちにち切符', dates: '7月18日(土)〜8月31日(月) 駅の窓口と車内で発売中' },
  manners: ['蝉だけで、', 'じゅうぶんです。'],
  onsen: ['湯あがりに、', 'まだ日がある。'],
  weekly: {
    left: ['帰省の車内を', '静かにする7つの手', '蚊に刺される人、', '刺されない人'],
    middle: ['実家の片づけ', '言ってはいけないひと言', 'そうめんに飽きた日の、', 'つゆ七つ'],
    right: ['無人駅で、一日', 'なにもしない'],
    question: ['麦茶は煮出すか、', '水出しか'],
    picture: barleyGlass as Drawn,
    issue: '夏の特大号',
    date: '8月13日・20日合併号',
    extra: '実物大カブトムシ',
    extraPicture: beetle as Drawn,
  },
  cramSchool: {
    month: '8月',
    day: '31',
    by: [['8', 1.05], ['月', 0.8], ['31', 1.3], ['日までに苦手をなくす！', 1]] as Words,
    course: '夏期講習',
    dates: '8月3日(月)〜28日(金)',
    /** What lies on the steps. */
    lies: (() => undefined) as Drawn,
  },
  barleyTea: { vessel: icedGlass as Drawn, over: 'からん、ごくり。', lines: ['麦茶は、', '音で飲む。'], name: '夕立麦茶', what: '大麦100%・600ml' },
  ramune: { name: '入道ラムネ', lines: ['ビー玉は、', '出せません。'], then: 'でも、いい音がします。', over: ['びん入り 200ml 150円', 'びんは売店へお返しください'] },
  clinic: '熱中症・夏かぜのご相談',
  creditBank: {
    over: ['中学生までのお子さまの、はじめての口座に', '8月31日(月)まで 窓口は午後3時まで'],
    title: ['夏のこども口座', 'キャンペーン'],
    gift: [['500', 1.25], ['円から えんぴつ', 0.9], ['1', 1.25], ['本プレゼント！', 0.9]] as Words,
    /** What lies before the tin. */
    lies: pencil as Drawn,
  },
  museum: {
    picture: windBell as Drawn,
    title: '音のする硝子',
    what: '風鈴 百二十点',
    dates: '7月18日(土)〜9月6日(日)',
    small: ['月曜休館(7月20日は開館)', 'おとな800円・高校生以下無料'],
  },
  farmShop: {
    small: [['きゅうり', '5本', '150', cucumbers], ['なす', '4本', '180', aubergines], ['えだまめ', '1束', '300', soya], ['桃', '3個', '600', peaches]],
    big: [['とうもろこし', '1本', '150', maize], ['トマト', '1袋', '200', tomatoes], ['すいか', '1玉', '1,800', melon]],
  } as { readonly small: readonly Ware[]; readonly big: readonly Ware[] },
  drivingSchool: { when: '夏休みに', course: '夏の短期コース 受付中' },
  paperbacks: { lines: ['読み終えたら、', '終点だった。'], count: '夏の48冊' },
  stampRally: {
    by: '夏の県めぐり実行委員会',
    prize: 'すいか一玉が当たる！',
    name: '夏の県めぐり スタンプラリー',
    until: '県内12か所 8月31日(月)まで',
    picture: wedge as Drawn,
    /** The signs on three of its stamps, in the place of these. */
    signs: {} as Readonly<Record<number, (p: Print, ink: number, card: number) => void>>,
  },
  beach: { title: '海開き', date: [['7', 1.3], ['月', 1], ['18', 1.3], ['日(土)', 1]] as Words, place: '燕ヶ浜海水浴場', until: '8月23日(日)まで 午前9時〜午後4時', edge: 2.4 },
  wagashi: { sweet: jellyBar as Drawn, says: ['涼を、', '切り分ける。'], name: '水ようかん', price: [['一本', 0.8], ['980', 1.25], ['円', 0.8]] as Words, until: '霧瀬駅前 8月31日まで' },
  newspaper: nightFireworks as Drawn,
  mosquitoCoil: {
    ware: coil as Drawn,
    over: ['30巻入り 線香立てつき', '火のもとにご注意ください'],
    says: [[['1', 1.2], ['巻で約', 0.9], ['7', 1.35], ['時間', 0.9]], '朝まで長持ち！'] as readonly [Words, Words],
    use: ['蚊とり', '線香'],
    name: '宵待香',
  },
};
export type Said = typeof SUMMER;
/** A thing at the farm shop: its name, how much of it, what it costs (yen) and its picture. */
export type Ware = readonly [name: string, count: string, yen: string, picture: Drawn];

// ---- The sheets ----

function fireworks(p: Print, s = SUMMER.fireworks, k: Inks<'fireworks'> = POSTER.fireworks): void {
  p.column(s.aside[0]!, 566, 14, { face: 'mincho', size: 21, ink: k.type, tight: 0.5 });
  p.column(s.aside[1]!, 536, 34, { face: 'mincho', size: 21, ink: k.type, tight: 0.4, track: 0.06 });
  // The river's name, the hour and the way there end where the title does.
  const wide = p.line(s.title, 22, 325, { face: 'mincho', size: 69, weight: 900, ink: k.type, track: 0.07, fit: 292 });
  p.line(s.over, 22 + wide, 254, { face: 'mincho', size: 55, weight: 900, ink: k.type, track: 0.04, align: 'right' });
  if (s.nth) p.line(s.nth, 50, 252, { face: 'mincho', size: 26, weight: 800, ink: k.type, track: 0.02 });
  p.line(s.date, 24, 377, { face: 'gothic', size: 23, weight: 800, ink: k.gold, track: 0.02, ...(s === SUMMER.fireworks ? {} : { fit: 128 }) });
  p.line(s.hour, 22 + wide, 355, { face: 'gothic', size: 18, weight: 700, ink: k.type, align: 'right', fit: 142 });
  p.line('霧瀬駅から歩いて8分', 22 + wide, 377, { face: 'gothic', size: 15.5, weight: 700, ink: k.type, align: 'right', tight: 0.4 });
}

function dayTicket(p: Print, s = SUMMER.dayTicket): void {
  const k = POSTER.dayTicket;
  p.line('霧瀬鉄道 全線', 32, 44, { face: 'round', size: 24, ink: k.type, tight: 0.3, track: 0.03 });
  p.line('一日 乗り降り自由！', 30, 107, { face: 'round', size: 65, ink: k.type, tight: 0.5, fit: 542 });
  p.line('どの駅で降りても、何度乗っても同じ値段です', 570, 140, { face: 'gothic', size: 18, weight: 800, ink: k.deep, align: 'right' });
  p.line(s.dates, 570, 164, { face: 'gothic', size: 14, weight: 600, ink: k.deep, align: 'right' });
  // Printed on the card she holds up, in its two fields.
  p.line('霧瀬鉄道', 234, 245, { face: 'gothic', size: 15, weight: 700, ink: k.ink, track: 0.16 });
  p.line(s.name, 399, 288, { face: 'gothic', size: 43, weight: 900, ink: k.ink, tight: 0.5, align: 'centre', fit: 334 });
  p.line([['おとな ', 0.62], ['1,200', 1.2], ['円', 0.62]], 234, 354, { face: 'gothic', size: 32, weight: 900, ink: k.ink, track: 0.01, fit: 168 });
  p.line([['こども ', 0.62], ['600', 1.2], ['円', 0.62]], 564, 354, { face: 'gothic', size: 32, weight: 900, ink: k.ink, track: 0.01, align: 'right', fit: 136 });
}

function mannersCicada(p: Print, s = SUMMER.manners): void {
  const k = POSTER.manners;
  p.line(s[0]!, 30, 241, { face: 'gothic', size: 44.5, weight: 700, ink: k.ink, tight: 0.55 });
  p.line(s[1]!, 30, 294, { face: 'gothic', size: 44.5, weight: 700, ink: k.ink, tight: 0.55 });
  p.line('車内での通話は、ご遠慮ください。', 31, 333, { face: 'gothic', size: 21, weight: 600, ink: k.ink, tight: 0.3 });
  p.rounded(31, 352, 186, 27, 5).fill(k.rule);
  p.line('霧瀬鉄道からのお願い', 124, 371.4, { face: 'gothic', size: 16, weight: 700, ink: k.type, track: 0.04, align: 'centre' });
}

function onsenInn(p: Print, s = SUMMER.onsen): void {
  const k = POSTER.onsen;
  // All that matters stands on the dark water, between the bucket's stone and the lantern's.
  p.line('霧瀬温泉', 160, 269, { face: 'mincho', size: 25, ink: k.type, track: 0.16 });
  p.line('蛍江楼', 154, 340, { face: 'mincho', size: 74, ink: k.type, track: 0.06 });
  p.line([['一泊二食つき ', 0.85], ['14,800', 1.2], ['円から', 0.85]], 188, 371.5, { face: 'mincho', size: 21.5, ink: k.type, track: 0.02 });
  p.column(s[0]!, 502, 250, { face: 'mincho', size: 22, ink: k.type, tight: 0.7, track: 0.02 });
  p.column(s[1]!, 469, 250, { face: 'mincho', size: 22, ink: k.type, tight: 0.7 });
  p.line('霧瀬駅から送迎バス15分', 30, 40, { face: 'gothic', size: 16, weight: 700, ink: k.type });
  searchBox(p, '蛍江楼', 136, 66, 15, k.ink);
}

/** A glass of barley tea, for the weekly's great question. */
function barleyGlass(p: Print): void {
  const k = POSTER.weekly;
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
}

/** The beetle of the weekly's supplement. */
function beetle(p: Print): void {
  const k = POSTER.weekly;
  const { c } = p;
  p.at(0, 0, 0.5, 0.6, () => {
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
}

function weeklyMagazine(p: Print, s = SUMMER.weekly): void {
  const k = POSTER.weekly;
  p.ground(k.paper);
  // The upper deck: every column its own size, ink and ground, thin rules between.
  p.box(-20, -20, 104, SHEET_FOLD + 16, k.red);
  p.column(s.left[0]!, 60, 12, { face: 'gothic', size: 27, weight: 900, ink: k.white, fit: 164, tight: 0.5 });
  p.column(s.left[1]!, 24, 12, { face: 'gothic', size: 22, weight: 900, ink: k.yellow, fit: 164, tight: 0.5 });
  p.column(s.left[2]!, 160, 10, { face: 'gothic', size: 25, weight: 800, ink: k.ink, fit: 168, tight: 0.6 });
  p.column(s.left[3]!, 116, 10, { face: 'mincho', size: 33, ink: k.red, fit: 168, tight: 0.5 });
  p.box(188, -20, 92, SHEET_FOLD + 16, k.sky);
  p.column(s.middle[0]!, 250, 10, { face: 'gothic', size: 38, weight: 900, ink: k.blue, fit: 168, tight: 0.5 });
  p.column(s.middle[1]!, 208, 10, { face: 'gothic', size: 17, weight: 800, ink: k.ink, fit: 168, tight: 0.5 });
  p.column(s.middle[2]!, 354, 10, { face: 'gothic', size: 19, weight: 800, ink: k.ink, fit: 168, tight: 0.5 });
  p.column(s.middle[3]!, 312, 10, { face: 'mincho', size: 40, ink: k.blue, fit: 168, tight: 0.5 });
  p.box(380, -20, 90, SHEET_FOLD + 16, k.ink);
  p.column(s.right[0]!, 444, 12, { face: 'gothic', size: 25, weight: 900, ink: k.white, fit: 164, tight: 0.6 });
  p.column(s.right[1]!, 404, 12, { face: 'mincho', size: 31, ink: k.yellow, fit: 164, tight: 0.5 });
  p.column('100人に聞いた、', 566, 10, { face: 'gothic', size: 25, weight: 900, ink: k.red, fit: 168, tight: 0.6 });
  p.column('家庭の大問題', 511, 10, { face: 'gothic', size: 42, weight: 900, ink: k.ink, fit: 168, tight: 0.4 });
  for (const x of [138, 332, 540]) p.box(x, 8, 1.2, 168, k.rule);
  p.box(-20, SHEET_FOLD - 3, W + 40, 3, k.ink);
  // The lower deck: the issue's great question, its supplement and, solid, its name.
  p.box(-20, SHEET_FOLD, 222, H, k.white);
  p.column(s.question[0]!, 156, 194, { face: 'gothic', size: 44, weight: 900, ink: k.blue, fit: 200, tight: 0.7 });
  p.column(s.question[1]!, 100, 194, { face: 'gothic', size: 47, weight: 900, ink: k.red, fit: 200, tight: 0.4 });
  p.at(38, 236, 0, 1, () => s.picture(p));
  p.column('100人に聞いた', 38, 276, { face: 'gothic', size: 16, weight: 800, ink: k.ink, fit: 116, tight: 0.4 });
  p.box(202, SHEET_FOLD, 420, 100, k.yellow);
  p.line(s.issue, 218, 239, { face: 'gothic', size: 47, weight: 900, ink: k.red, tight: 0.3, slant: 0.1 });
  p.line([['発売中 ', 0.86], ['480', 1.34], ['円', 0.86]], 219, 273, { face: 'gothic', size: 23, weight: 900, ink: k.ink, fit: 142 });
  p.line(s.date, 478, 271, { face: 'gothic', size: 12, weight: 700, ink: k.ink, fit: 104, align: 'right' });
  p.box(486, 190, 104, 88, k.white);
  p.at(536, 236, 0, 1, () => s.extraPicture(p));
  p.line('とじこみ付録', 538, 205, { face: 'gothic', size: 12, weight: 800, ink: k.red, align: 'centre' });
  p.line(s.extra, 538, 272, { face: 'gothic', size: 13, weight: 900, ink: k.ink, align: 'centre', fit: 96, tight: 0.5 });
  p.box(202, SHEET_FOLD + 100, 420, 140, k.red);
  p.line('週刊', 214, 336, { face: 'gothic', size: 35, weight: 900, ink: k.white, tight: 0.4 });
  p.line('えんがわ', 290, 384, { face: 'gothic', size: 93, weight: 900, ink: k.white, tight: 0.85, fit: 298 });
  p.box(216, 350, 60, 2.5, k.white);
  p.line('毎週木曜', 214, 376, { face: 'gothic', size: 15, weight: 700, ink: k.white });
}

function cramSchool(p: Print, s = SUMMER.cramSchool): void {
  const k = POSTER.cramSchool;
  p.ground(k.ground);
  // The steps, from the lower left up out of the sheet, the light on their treads.
  const tread = 66;
  for (let i = 0; i < 10; i++) {
    const [x, y] = [150 + i * tread, 252 - i * 27];
    p.box(x, y, W, 27, k.riser);
    p.box(x, y, W, 10, k.step);
    p.box(x, y, W, 2.6, k.stepLight);
    ink(p, k.line, [[[x, y + 27, 2.2], [x, y, 1.6]], [[x, y, 1.4], [x + tread, y, 0.8]], [[x, y + 11, 0.6], [x + tread + 40, y + 11, 1.2]]]);
  }
  s.lies(p);
  // The leaf of the calendar that waits at their top.
  p.at(396, 86, 0.06, 1.42, () => {
    p.box(-41, -47, 88, 100, k.line, 0.35);
    const leaf: Dot[] = [[-46, -52, 1], [42, -52, 1], [42, 28, 1], [19, 48, 1], [-46, 48, 1]];
    drawn(p, leaf, k.leaf, k.line, 1.5, () => {
      p.box(-46, -52, 88, 24, k.leafTop);
      p.box(-46, -30, 88, 2.4, k.leafDark);
      shape(p, [[-50, 40, 1], [-10, 43], [22, 40, 1], [22, 60, 1], [-50, 60, 1]]).fill(k.leafShade);
    });
    p.line(s.month, -2, -34, { face: 'gothic', size: 18, weight: 800, ink: k.leaf, align: 'centre' });
    p.line(s.day, -2, 34, { face: 'gothic', size: 62, weight: 900, ink: k.leafTop, align: 'centre' });
    // Its corner, curling.
    drawn(p, [[42, 28, 1], [32, 26], [18, 29, 1], [21, 40], [19, 48, 1]], k.leafShade, k.line, 1.2);
    for (const x of [-26, 22]) drawn(p, ring(x, -52, 3.4, 6), k.lead, k.line, 1);
  });
  // A pencil leaning on the lowest step, its three sides in three tones.
  p.at(86, 168, 0.42, 1.34, () => {
    drawn(p, [[-9, 32, 1], [9, 32, 1], [0, 62, 1]], k.wood, k.line, 1.2, () => {
      p.corners([[3, 28], [12, 28], [0, 64]]).fill(k.step);
      p.corners([[-4, 50], [4, 50], [0, 64]]).fill(k.lead);
    });
    drawn(p, [[-9, -99, 1], [9, -99, 1], [9, 32, 1], [6, 36], [3, 32, 1], [0, 37], [-3.4, 32, 1], [-6, 36], [-9, 32, 1]], k.shaft, k.shaftLine, 1.6, () => {
      p.box(-10, -100, 5.6, 140, k.shaftLight);
      p.box(3.4, -100, 7, 140, k.shaftDark);
      p.box(-3, -92, 1.8, 96, k.white, 0.7);
    });
    drawn(p, [[-9, -108, 1], [9, -108, 1], [9, -99, 1], [-9, -99, 1]], k.leafShade, k.line, 1.2, () => p.box(3, -110, 8, 14, k.lead, 0.35));
    drawn(p, [[-8.4, -108, 1], [-8, -118], [0, -122], [8, -118], [8.4, -108, 1]], k.leafTop, k.line, 1.3, () => shape(p, [[3, -126, 1], [4, -106, 1], [14, -106, 1], [14, -126, 1]]).fill(k.leafDark));
  });
  // The band.
  p.box(-20, 258, W + 40, 162, k.band);
  p.line(s.by, 586, 243, {
    face: 'gothic', size: 34, weight: 900, ink: k.band, tight: 0.7, slant: 0.06, align: 'right', edge: [k.ground, 4.5], fit: 486,
  });
  p.line(s.course, 24, 336, { face: 'gothic', size: 75, weight: 900, ink: k.white, tight: 0.3, slant: 0.08, fit: 296 });
  p.line('受付中', 330, 335, { face: 'gothic', size: 42, weight: 900, ink: k.ground, slant: 0.08 });
  p.corners([[34, 354], [178, 354], [168, 390], [24, 390]]).fill(k.ground);
  p.line('小4〜高3', 101, 381, { face: 'gothic', size: 25, weight: 900, ink: k.band, align: 'centre', tight: 0.4 });
  p.line(s.dates, 194, 380, { face: 'gothic', size: 20, weight: 700, ink: k.white, tight: 0.3 });
  p.box(470, 270, 108, 76, k.white);
  p.line('進学', 524, 292, { face: 'gothic', size: 15, weight: 700, ink: k.band, align: 'centre', track: 0.4 });
  p.line('石段塾', 524, 331, { face: 'gothic', size: 34, weight: 900, ink: k.band, align: 'centre', fit: 100 });
  searchBox(p, '石段塾', 578, 371, 14, k.leafTop);
}

/** The glass of barley tea, as tall as its sheet, with its ice. */
function icedGlass(p: Print): void {
  const k = POSTER.barleyTea;
  const { c, random } = p;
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
    () => glass(7),
    () => {
      p.box(0, 92, 260, 300, p.down(92, 380, k.teaPale, [k.tea, 0.3], [k.teaDeep, 1]));
      p.oval(134, 92, 74, 8).fill(k.teaPale);
      // The tea is darkest down its shaded side, with a crisp edge.
      shape(p, [[176, 90, 1], [168, 180], [174, 270], [158, 400, 1], [240, 400, 1], [240, 90, 1]]).fill(k.teaDeep, 0.42);
      for (const [x, y, turn, s] of [[104, 128, 0.32, 1], [166, 150, -0.24, 0.92], [116, 212, 0.62, 0.96]] as const) {
        p.at(x, y, turn, s, () => {
          // A cube of ice: the face to us, the bright one on top, the one turned from the light.
          drawn(p, [[-32, -22, 1], [-20, -34, 1], [33, -30, 1], [33, 20, 1], [22, 32, 1], [-30, 30, 1]], k.teaPale, k.iceLine, 1.5, () => {
            p.corners([[-32, -22], [-20, -34], [33, -30], [22, -19]]).fill(k.ice, 0.92);
            p.corners([[22, -19], [33, -30], [33, 20], [22, 32]]).fill(k.tea, 0.9);
            shape(p, [[-26, 24, 1], [-22, -8], [0, -14, 1], [-10, 4], [-14, 26, 1]]).fill(k.ice, 0.5);
          });
          ink(p, k.ice, [[[-31, -21, 1], [-4, -20, 2.2], [22, -18, 1.4]], [[22, -18, 1.4], [22, 4, 1.8], [22, 30, 0.6]]], 0.9);
        });
      }
      p.box(74, 92, 12, 290, k.ice, 0.22);
    },
  );
  // The glass's own line, thin to the light and heavy from it.
  ink(p, k.glassLine, [
    [[134 - side(-20), -20, 1.6], [134 - side(180), 180, 1.3], [134 - side(364), 364, 1.6], [84, 381, 2.4], [134, 383, 3], [184, 381, 3.4], [134 + side(364), 364, 3.2], [134 + side(180), 180, 2.6], [134 + side(-20), -20, 2.4]],
  ]);
  ink(p, k.glass, [[[64, 4, 2], [70, 140, 8], [74, 226, 6], [76, 250, 0.4]], [[76, 270, 0.4], [77, 296, 5], [79, 318, 0.4]], [[198, 10, 0.6], [194, 90, 3], [190, 200, 0.6]]], 0.95);
  // Drops on the cold outside, one of them run down.
  for (let i = 0; i < 30; i++) {
    const [x, y, r] = [66 + random.next() * 136, 110 + random.next() * 250, 1.8 + random.next() * 2.8];
    p.oval(x, y, r, r * 1.2).fill(k.glass, 0.75);
    p.oval(x + r * 0.25, y + r * 0.4, r * 0.55).fill(k.teaDeep, 0.25);
  }
  p.corners([[182, 236], [181, 300]], true).stroke(k.glass, 3, 0.6);
  p.oval(181, 303, 4, 5.5).fill(k.glass, 0.9);
}

function barleyTea(p: Print, s = SUMMER.barleyTea, k: Inks<'barleyTea'> = POSTER.barleyTea): void {
  const { c } = p;
  p.ground(p.down(0, H, k.ground, [k.ground, 0.7], [k.ripple, 1]));
  s.vessel(p);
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
  p.oval(546, 384, 52, 6).fill(k.glassEdge, 0.7);
  bottle();
  p.fill(k.tea);
  p.inside(bottle, () => {
    p.box(496, 236, 84, 112, k.label);
    c.beginPath();
    for (let i = 0; i < 26; i++) {
      const [x, y] = [496 + ((i * 37) % 92), 238 + ((i * 23) % 104)];
      c.moveTo(x, y);
      c.lineTo(x - 5, y + 15);
    }
    p.stroke(k.white, 1.3, 0.45);
    p.box(516, 243, 44, 98, k.white);
    shape(p, [[546, 150, 1], [548, 196], [566, 222], [562, 300], [564, 390, 1], [590, 390, 1], [590, 150, 1]]).fill(k.teaDeep, 0.55);
    ink(p, k.glass, [[[526, 164, 1], [527, 186, 4], [507, 214, 4.6], [506, 232, 2]], [[506, 354, 2], [506, 372, 4]]], 0.85);
  });
  p.column(s.name, 538, 248, { face: 'mincho', size: 25, ink: k.label, fit: 90 });
  contour(p, [[521, 158, 1], [521, 182], [512, 200], [501, 220], [500, 300], [500, 374], [510, 383], [538, 384], [566, 383], [576, 374], [576, 300], [575, 220], [564, 200], [555, 182], [555, 158, 1]], k.line, 2.2);
  drawn(p, [[517, 142, 1], [538, 137], [559, 142, 1], [559, 158, 1], [538, 160], [517, 158, 1]], k.cap, k.capLine, 1.9, () => {
    p.box(544, 130, 20, 40, k.capLine, 0.6);
    p.box(522, 130, 4, 40, k.white, 0.5);
  });
  p.line(s.over, 252, 118, { face: 'gothic', size: 30, weight: 600, ink: k.ink, tight: 0.3, track: 0.1 });
  p.line(s.lines[0]!, 234, 256, { face: 'gothic', size: 56, weight: 900, ink: k.ink, tight: 0.55, fit: 256 });
  p.line(s.lines[1]!, 234, 319, { face: 'gothic', size: 56, weight: 900, ink: k.ink, tight: 0.65, fit: 244 });
  p.line(s.name, 238, 368, { face: 'mincho', size: 32, ink: k.label, track: 0.05, fit: 138 });
  p.line(s.what, 382, 366, { face: 'gothic', size: 13, weight: 600, ink: k.ink, fit: 104 });
}

function ramune(p: Print, s = SUMMER.ramune, k: Inks<'ramune'> = POSTER.ramune): void {
  p.line(s.over[0]!, 30, 46, { face: 'gothic', size: 18, weight: 700, ink: k.type });
  p.line(s.over[1]!, 30, 70, { face: 'gothic', size: 14, weight: 500, ink: k.type });
  // The sky drawn a little over the cloud's foot, where the lines end on it.
  p.box(100, 218, 224, 202, p.round(212, 330, 112, [k.sky, 0, 0.62], [k.sky, 0.55, 0.5], [k.sky, 1, 0]));
  p.line(s.lines[0]!, 22, 243, { face: 'gothic', size: 56, weight: 900, ink: k.type, tight: 0.6 });
  p.line(s.lines[1]!, 22, 303, { face: 'gothic', size: 56, weight: 900, ink: k.type, tight: 0.6, fit: 280 });
  p.line(s.then, 25, 337, { face: 'gothic', size: 21, weight: 700, ink: k.type, tight: 0.4 });
  p.rounded(24, 350, 178, 38, 19).fill(k.type);
  p.line(s.name, 113, 380, { face: 'round', size: 30, ink: k.edge, align: 'centre', track: 0.04, fit: 156 });
}

function clinic(p: Print, s = SUMMER.clinic): void {
  const k = POSTER.clinic;
  const { c } = p;
  p.ground(k.paper);
  p.box(-20, -20, 32, H + 40, k.green);
  p.line('がまんせず、', 38, 54, { face: 'round', size: 24, ink: k.ink, tight: 0.3 });
  p.line('早めにお越しください。', 38, 86, { face: 'round', size: 24, ink: k.ink, tight: 0.3, fit: 270 });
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
  p.line(s, 36, 243, { face: 'round', size: 46, ink: k.ink, tight: 0.55, fit: 476 });
  // The band, and in it the slope the name speaks of: its lane, a few roofs, a pole, the swallow over them.
  p.box(12, 268, W, 152, k.pale);
  p.ridge([[12, 398], [150, 392], [300, 380], [420, 362], [520, 340], [620, 312]], 420, k.slope);
  p.inside(
    () => p.corners([[12, 398], [150, 392], [300, 380], [420, 362], [520, 340], [620, 312], [620, 420], [12, 420]]),
    () => {
      shape(p, [[640, 330, 1], [560, 352], [486, 376], [420, 420, 1], [640, 420, 1]]).fill(k.slopeShade);
      shape(p, [[640, 366, 1], [560, 378], [500, 396], [470, 420, 1], [546, 420, 1], [580, 402], [640, 388, 1]]).fill(k.paper);
    },
  );
  ink(p, k.slopeLine, [[[300, 380, 0.3], [420, 362, 1.4], [520, 340, 1.6], [620, 312, 1.6]]]);
  ink(p, k.slopeLine, [[[588, 246, 2.2], [589, 330, 3]], [[576, 256, 1.6], [600, 254, 1.6]], [[588, 254, 0.6], [604, 262, 0.8], [622, 262, 0.6]], [[577, 256, 0.6], [560, 286, 0.7], [548, 330, 0.5]]]);
  const house = (x: number, y: number, s: number): void => p.at(x, y, 0, s, () => {
    // A gable to us in the light, the long roof going back from it in the shade.
    drawn(p, [[-20, -14, 1], [0, -30, 1], [34, -34, 1], [48, -16, 1], [44, -14, 1], [44, 8, 1], [-16, 12, 1], [-16, -12, 1]], k.paper, k.slopeLine, 1.7, () => {
      p.corners([[16, -14], [50, -18], [50, 14], [16, 14]]).fill(k.slope);
      p.corners([[0, -30], [36, -36], [50, -16], [19, -12]]).fill(k.roof);
      p.corners([[-22, -12], [0, -31], [21, -12], [15, -10], [0, -23], [-16, -9]]).fill(k.roofShade);
      p.box(-7, -9, 11, 11, k.roofShade);
      p.box(26, -7, 11, 8, k.roofShade);
    });
    ink(p, k.slopeLine, [[[0, -30, 0.8], [19, -13, 1.3]], [[16, -13, 0.8], [16, 9, 1.2]]]);
  });
  house(566, 332, 0.7);
  house(524, 366, 0.92);
  p.rounded(36, 284, 160, 34, 17).fill(k.green);
  p.line('内科・小児科', 116, 309, { face: 'round', size: 23, ink: k.white, align: 'centre', tight: 0.4 });
  p.line('霧瀬駅から歩いて3分', 210, 309, { face: 'gothic', size: 21, weight: 700, ink: k.ink, tight: 0.3 });
  p.line('つばめ坂医院', 34, 379, { face: 'round', size: 64, ink: k.ink, tight: 0.3, fit: 372 });
  p.at(503, 311, -0.32, 0.9, () => {
    const far: Dot[] = [[-6, 4, 1], [-26, -18], [-52, -34], [-64, -35, 1], [-44, -18], [-24, 6], [-8, 14, 1]];
    const near: Dot[] = [[4, 2, 1], [16, -28], [36, -54], [47, -61, 1], [37, -34], [27, -10], [14, 8, 1]];
    for (const wing of [far, near]) {
      drawn(p, wing, k.bird, k.birdLine, 1.1, () => {
        // The light along each leading edge, and the long feathers under it.
        const [a, b, d, e] = [wing[0]!, wing[1]!, wing[2]!, wing[3]!];
        ink(p, k.birdLight, [[[a[0], a[1], 0.4], [b[0], b[1], 5], [d[0], d[1], 5], [e[0], e[1], 0.4]]]);
        const [f, g] = [wing[4]!, wing[5]!];
        ink(p, k.birdLine, [[[f[0], f[1], 0.3], [(a[0] + f[0]) / 2, (a[1] + f[1]) / 2, 1], [a[0], a[1], 0.3]], [[g[0], g[1], 0.3], [(a[0] + g[0]) / 2, (a[1] + g[1]) / 2, 1], [a[0], a[1], 0.3]]]);
      });
    }
    drawn(p, [[-10, 12, 1], [-46, 15], [-62, 9, 1], [-44, 21, 1], [-64, 31, 1], [-38, 25], [-8, 18, 1]], k.bird, k.birdLine, 1);
    drawn(p, [[-16, 14, 1], [2, 0], [24, -4], [36, 0], [41, 4, 1], [26, 11], [6, 16], [-14, 18, 1]], k.bird, k.birdLine, 1.1, () => {
      shape(p, [[-8, 17, 1], [10, 9], [30, 7], [26, 14], [6, 20, 1]]).fill(k.breast);
      p.oval(34, 6, 6, 4.4, 0.2).fill(k.throat);
      ink(p, k.birdLight, [[[-6, 7, 0.4], [10, 1, 3], [26, -1, 0.4]]]);
    });
    p.oval(32, 1.4, 1.2).fill(k.breast);
    shape(p, [[39, 1, 1], [49, 5, 1], [39, 6.4, 1]]).fill(k.birdLine);
  });
}

/** The bank's gift: a pencil. */
function pencil(p: Print): void {
  const k = POSTER.creditBank;
  p.at(0, 0, -0.03, 1, () => {
    p.oval(12, 9, 66, 3).fill(k.tableShade);
    drawn(p, [[52, -6, 1], [52, 6, 1], [74, 0, 1]], k.wood, k.goldLine, 1.2, () => p.corners([[66, -4], [66, 4], [76, 0]]).fill(k.lead));
    drawn(p, [[-44, -6, 1], [52, -6, 1], [55, -3], [52, 0, 1], [55, 3], [52, 6, 1], [-44, 6, 1]], k.pencil, k.goldLine, 1.4, () => {
      p.box(-44, 2, 104, 6, k.pencilDark);
      p.box(-40, -4, 80, 1.6, k.shine, 0.8);
    });
    drawn(p, [[-56, -6, 1], [-44, -6, 1], [-44, 6, 1], [-56, 6, 1], [-59, 0]], k.tin, k.line, 1.3);
  });
}

function creditBank(p: Print, s = SUMMER.creditBank): void {
  const k = POSTER.creditBank;
  const { c, random } = p;
  p.ground(k.ground);
  p.box(-20, 344, W + 40, 80, k.table);
  p.box(-20, 344, W + 40, 2, k.goldDark, 0.35);
  p.line(s.over[0]!, 218, 84, { face: 'gothic', size: 18, weight: 600, ink: k.ink, tight: 0.3 });
  p.line(s.over[1]!, 218, 112, { face: 'gothic', size: 18, weight: 600, ink: k.ink, tight: 0.3 });
  p.box(218, 130, 336, 1.4, k.goldDark, 0.6);
  // The tin, full, and one coin that will not go in.
  p.oval(128, 367, 92, 12).fill(k.tableShade);
  const wall: Dot[] = [[44, 194, 1], [44, 360, 1], [66, 370], [118, 375], [170, 370], [192, 360, 1], [192, 194, 1]];
  drawn(p, wall, k.tin, k.line, 2.6, () => {
    p.box(44, 246, 148, 80, k.band);
    shape(p, [[44, 242, 1], [118, 256], [192, 242, 1], [192, 236, 1], [44, 236, 1]], [[44, 310, 1], [118, 324], [192, 310, 1], [192, 330, 1], [44, 330, 1]]).fill(k.tin);
    // One shade down the side away from the light; one light down the other.
    shape(p, [[156, 180, 1], [158, 280], [150, 380, 1], [200, 380, 1], [200, 180, 1]]).fill(k.tinShade, 0.5);
    p.box(54, 190, 9, 190, k.shine, 0.5);
    p.box(66, 190, 3, 190, k.shine, 0.35);
    ink(p, k.line, [[[44, 243, 1], [118, 257, 1.6], [192, 243, 1.4]], [[44, 309, 1], [118, 323, 1.6], [192, 309, 1.4]], [[44, 354, 0.6], [118, 368, 1.2], [192, 354, 1]]], 0.75);
  });
  p.line('ちょきん', 116, 299, { face: 'round', size: 31, ink: k.line, align: 'centre' });
  drawn(p, ring(118, 194, 75, 13.5), k.tinPale, k.line, 2, () => {
    ink(p, k.shine, [[[52, 193, 0.6], [78, 184.6, 3], [110, 182.6, 0.6]]], 0.8);
  });
  drawn(p, [[91, 191, 1], [118, 189.6], [145, 191, 1], [145, 197, 1], [118, 198.4], [91, 197, 1]], k.line, k.line, 1);
  // The coin's lower part is in the slot, its upper before the lid.
  p.inside(
    () => {
      c.beginPath();
      c.rect(80, 150, 76, 43.5);
    },
    () => {
      p.at(118, 176, 0.12, 1, () => {
        drawn(p, ring(-1.5, -1, 23), k.gold, k.goldLine, 1.6, () => shape(p, [[12, -26, 1], [10, 0], [-6, 26, 1], [30, 26, 1], [30, -26, 1]]).fill(k.goldDark, 0.55));
        contour(p, ring(-1.5, -1, 17), k.goldDark, 1.8);
        ink(p, k.shine, [[[-9, -16, 0.4], [-15, -8, 4], [-17, 2, 0.4]]]);
      });
    },
  );
  const coin = (x: number, y: number, r: number, face: number, edge: number, line: number, hole = false): void => {
    drawn(p, [[x - r, y, 1], [x - r, y + 4], [x - r * 0.6, y + 4 + r * 0.3], [x, y + 4 + r * 0.36], [x + r * 0.6, y + 4 + r * 0.3], [x + r, y + 4], [x + r, y, 1]], edge, line, 1.3);
    drawn(p, ring(x, y, r, r * 0.36), face, line, 1.2, () => ink(p, k.shine, [[[x - r * 0.8, y, 0.4], [x - r * 0.5, y - r * 0.2, 2.2], [x, y - r * 0.28, 0.4]]], 0.9));
    contour(p, ring(x, y, r * 0.72, r * 0.25), edge, 1.3);
    if (hole) p.oval(x, y, r * 0.24, r * 0.09).fill(line);
  };
  for (const [x, y, r, s] of [[214, 372, 22, 1], [28, 384, 21, 0], [72, 392, 19, 1], [168, 390, 22, 0]] as const) coin(x, y, r, s ? k.silver : k.gold, s ? k.silverDark : k.goldDark, s ? k.silverLine : k.goldLine, r < 21.5);
  for (let i = 0; i < 2; i++) coin(214 + (random.next() - 0.5) * 5, 364 - i * 8, 22, k.gold, k.goldDark, k.goldLine);
  p.at(292, 384, 0, 1, () => s.lies(p));
  p.line(s.title[0]!, 216, 236, { face: 'gothic', size: 55, weight: 900, ink: k.ink, tight: 0.55, fit: 354 });
  p.line(s.title[1]!, 216, 298, { face: 'gothic', size: 55, weight: 900, ink: k.ink, tight: 0.55, fit: 354 });
  p.line(s.gift, 218, 333, { face: 'gothic', size: 23, weight: 800, ink: k.tinDark, tight: 0.4, fit: 354 });
  p.line('霧瀬信用金庫', 574, 389, { face: 'mincho', size: 28, ink: k.ink, align: 'right', track: 0.02 });
}

/** The bell on the museum's sheet. */
function windBell(p: Print): void {
  const k = POSTER.museum;
  const { c } = p;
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
}

function museumGlass(p: Print, s = SUMMER.museum): void {
  const k = POSTER.museum;
  p.ground(k.paper);
  s.picture(p);
  p.line(s.title, 218, 268, { face: 'mincho', size: 56, weight: 300, ink: k.ink, track: 0.09, fit: 352 });
  p.line(s.what, 222, 316, { face: 'mincho', size: 25, weight: 500, ink: k.stroke, track: 0.14 });
  p.line(s.dates, 222, 348, { face: 'mincho', size: 22, weight: 600, ink: k.ink, track: 0.03 });
  p.line('霧瀬市立美術館', 222, 381, { face: 'mincho', size: 20, weight: 700, ink: k.ink, track: 0.12 });
  p.column(s.small[0]!, 566, 26, { face: 'gothic', size: 12, weight: 400, ink: k.ink, track: 0.04 });
  p.column(s.small[1]!, 544, 26, { face: 'gothic', size: 12, weight: 400, ink: k.ink, track: 0.04, fit: 172 });
}

// The farm shop's vegetables, each about its own middle, some 60 units tall.

function maize(p: Print): void {
  const k = POSTER.farmShop;
  const { c } = p;
  p.at(0, 0, 0.5, 1, () => {
    drawn(p, [[-13, 26], [-15, -6], [-8, -34], [0, -40], [8, -34], [15, -6], [13, 26]], k.maize, k.maizeLine, 1.6, () => {
      shape(p, [[5, -44, 1], [7, -10], [3, 30, 1], [24, 30, 1], [24, -44, 1]]).fill(k.maizeDark, 0.6);
      c.beginPath();
      for (let row = 0; row < 9; row++) {
        const narrow = 1 - Math.max(0, 3 - row) * 0.16;
        c.moveTo(-15 * narrow, -34 + row * 6.4);
        c.quadraticCurveTo(0, -30 + row * 6.4, 15 * narrow, -34 + row * 6.4);
      }
      for (const x of [-8, -2.8, 2.8, 8]) {
        c.moveTo(x * 0.4, -40);
        c.quadraticCurveTo(x, -20, x, 28);
      }
      p.stroke(k.maizeLine, 0.9, 0.55);
      ink(p, k.box, [[[-8, -26, 0.4], [-10.5, -12, 3], [-10.5, 0, 0.4]]], 0.85);
    });
    drawn(p, [[-15, -8, 1], [-22, 14], [-10, 40], [0, 44, 1], [-3, 18]], k.leaf, k.line, 1.6, () => shape(p, [[-14, -10, 1], [-12, 14], [-2, 46, 1], [6, 40, 1], [2, 10]]).fill(k.green));
    drawn(p, [[15, -2, 1], [23, 16], [10, 40], [-2, 44, 1], [4, 20]], k.green, k.line, 1.7, () => shape(p, [[13, -4, 1], [10, 18], [-4, 46, 1], [-2, 14]]).fill(k.leaf));
  });
}

function tomatoes(p: Print): void {
  const k = POSTER.farmShop;
  for (const [x, y, r] of [[18, -6, 20], [-19, 0, 23], [10, 18, 21]] as const) {
    drawn(p, ring(x, y, r, r * 0.88), k.tomato, k.tomatoLine, 1.7, () => {
      shape(p, [[x + r * 0.5, y - r, 1], [x + r * 0.56, y - r * 0.1], [x + r * 0.1, y + r * 0.5], [x - r * 0.7, y + r * 0.62], [x - r, y + r, 1], [x + r, y + r, 1], [x + r, y - r, 1]]).fill(k.tomatoDark);
      p.oval(x - r * 0.46, y - r * 0.3, r * 0.24, r * 0.14, -0.7).fill(k.box, 0.95);
    });
    for (let i = 0; i < 5; i++) {
      p.at(x + 2, y - r * 0.62, (i / 5) * TAU + 0.3, r / 20, () => drawn(p, [[0, 0, 1], [3.4, -5], [0, -13, 1], [-3.4, -5]], k.green, k.line, 1));
    }
  }
}

function melon(p: Print): void {
  const k = POSTER.farmShop;
  drawn(p, ring(-8, -6, 36, 33), k.melon, k.line, 2, () => {
    for (let i = -2; i <= 2; i++) {
      ink(p, k.melonDark, [Array.from({ length: 8 }, (_, s) => [-8 + i * 17 * Math.sin((s / 7) * Math.PI * 0.96 + 0.06) + (s % 2 ? 2.4 : -2.4), -42 + s * 10.4, s % 2 ? 4 : 7] as const)]);
    }
    shape(p, [[16, -44, 1], [16, -8], [-6, 14], [-40, 20, 1], [-40, 40, 1], [40, 40, 1], [40, -44, 1]]).fill(k.melonDark, 0.4);
    p.oval(-24, -20, 8, 4.4, -0.8).fill(k.box, 0.8);
  });
  p.at(22, 20, 0.16, 1, () => {
    const half = (rx: number, ry: number): Dot[] => [[-rx, 0, 1], [rx, 0, 1], [rx * 0.86, ry * 0.52], [rx * 0.5, ry * 0.87], [0, ry], [-rx * 0.5, ry * 0.87], [-rx * 0.86, ry * 0.52]];
    drawn(p, half(29, 27), k.melonDark, k.line, 1.7);
    shape(p, half(25.4, 23.6)).fill(k.rind);
    shape(p, half(22.6, 20)).fill(k.melonFlesh);
    p.inside(() => shape(p, half(22.6, 20)), () => shape(p, [[8, -4, 1], [6, 8], [-10, 16], [-20, 24, 1], [30, 24, 1], [30, -4, 1]]).fill(k.tomatoDark, 0.45));
    for (const [x, y] of [[-12, 5], [-4, 11], [5, 6], [13, 5], [2, 2]] as const) p.oval(x, y, 1.6, 2.6).fill(k.seed);
    ink(p, k.box, [[[-20, 2, 0.4], [-8, 1.8, 2], [6, 2, 0.4]]], 0.8);
  });
}

function cucumbers(p: Print): void {
  const k = POSTER.farmShop;
  for (let i = 0; i < 3; i++) {
    p.at(-13 + i * 14, (i - 1) * 4, 0.42 + i * 0.05, 1, () => {
      drawn(p, [[-6, -26], [0, -30], [6, -26], [7, 6], [5, 28], [0, 31], [-5, 28], [-7, 6]], k.green, k.line, 1.6, () => {
        shape(p, [[1, -34, 1], [2.4, 0], [0, 34, 1], [12, 34, 1], [12, -34, 1]]).fill(k.deep);
        ink(p, k.leaf, [[[-3, -25, 0.5], [-3.6, -8, 2.6], [-3.4, 8, 0.6]], [[-3.2, 13, 0.4], [-3, 20, 2], [-2.6, 25, 0.4]]]);
      });
      p.oval(0, 31, 3, 2.4).fill(k.maize);
    });
  }
}

function aubergines(p: Print): void {
  const k = POSTER.farmShop;
  for (const [x, turn] of [[-14, 0.35], [13, 0.1]] as const) {
    p.at(x, 0, turn, 1, () => {
      drawn(p, [[-6, -16], [6, -16], [13, 6], [10, 24], [0, 30], [-10, 24], [-13, 6]], k.plum, k.plumLine, 1.6, () => {
        shape(p, [[3, -20, 1], [6, 6], [-2, 22], [-12, 28], [-10, 36, 1], [20, 36, 1], [20, -20, 1]]).fill(k.plumDark);
        ink(p, k.box, [[[-6.4, -4, 0.4], [-8, 6, 3.4], [-7, 17, 0.4]]], 0.85);
      });
      drawn(p, [[-9, -16, 1], [-4, -7, 1], [0, -14, 1], [5, -7, 1], [9, -16, 1], [3, -22], [2.4, -31, 1], [-2.4, -31, 1], [-3, -22]], k.deep, k.line, 1.2, () => p.box(-6, -34, 5, 24, k.green));
    });
  }
}

function soya(p: Print): void {
  const k = POSTER.farmShop;
  ink(p, k.deep, [[[2, 33, 3.4], [-2, 8, 3], [2, -32, 1.6]]]);
  for (const [x, y, turn] of [[-13, -14, -0.9], [12, -20, 0.8], [-13, 12, -1.1], [13, 6, 1], [2, -30, 0.1]] as const) {
    p.at(x, y, turn, 1, () => {
      drawn(p, [[-5, -15], [4, -17], [7, -4], [6, 11], [0, 18], [-6, 10], [-6, -4]], k.leaf, k.line, 1.4, () => {
        shape(p, [[3, -20, 1], [4, 0], [0, 20, 1], [10, 20, 1], [10, -20, 1]]).fill(k.green);
        for (const by of [-9, 0, 9]) p.oval(-1.4, by, 2.6, 2.6).fill(k.rind, 0.55);
      });
    });
  }
}

function peaches(p: Print): void {
  const k = POSTER.farmShop;
  for (const [x, y, r] of [[15, -5, 19], [-14, 7, 22]] as const) {
    p.at(x, y - r * 0.86, 0.8, r / 20, () => drawn(p, [[0, 2, 1], [6, -9], [1, -20, 1], [-5, -9]], k.leaf, k.line, 1.2, () => p.corners([[0, 4], [1, -22], [10, -20], [10, 4]]).fill(k.green)));
    drawn(p, [[x, y - r * 0.82, 1], [x + r * 0.6, y - r * 0.84], [x + r, y - r * 0.1], [x + r * 0.62, y + r * 0.72], [x, y + r * 0.96], [x - r * 0.66, y + r * 0.7], [x - r, y - r * 0.1], [x - r * 0.6, y - r * 0.84]], k.peach, k.peachLine, 1.6, () => {
      shape(p, [[x + r * 0.62, y - r, 1], [x + r * 0.62, y - r * 0.1], [x + r * 0.2, y + r * 0.5], [x - r * 0.7, y + r * 0.6], [x - r, y + r, 1], [x + r, y + r, 1], [x + r, y - r, 1]]).fill(k.peachDark, 0.8);
      p.oval(x - r * 0.52, y - r * 0.34, r * 0.24, r * 0.15, -0.7).fill(k.box, 0.85);
    });
    ink(p, k.peachLine, [[[x, y - r * 0.82, 1.6], [x + r * 0.3, y - r * 0.24, 1.2], [x + r * 0.22, y + r * 0.42, 0.3]]]);
  }
}

function farmShop(p: Print, { small, big } = SUMMER.farmShop): void {
  const k = POSTER.farmShop;
  p.ground(k.yellow);
  const price = (sizes: readonly (readonly [string, number])[], x: number, y: number, size: number, fit: number): void => {
    p.line(sizes, x, y, { face: 'gothic', size, weight: 900, ink: k.red, align: 'right', edge: [k.box, 3], fit });
  };
  // The upper deck.
  p.line('けさの畑から', 28, 40, { face: 'gothic', size: 30, weight: 900, ink: k.green, tight: 0.4 });
  p.line('木曜休み', 572, 38, { face: 'gothic', size: 18, weight: 800, ink: k.green, align: 'right' });
  small.forEach(([name, count, yen, picture], i) => {
    const x = 24 + i * 139;
    p.box(x, 54, 134, 124, k.box);
    p.at(x + 42, 124, 0, 0.98, () => picture(p));
    p.line(name, x + 8, 78, { face: 'gothic', size: 20, weight: 900, ink: k.deep, tight: 0.4 });
    p.line(count, x + 126, 100, { face: 'gothic', size: 16, weight: 800, ink: k.ink, align: 'right' });
    price([[yen, 1], ['円', 0.45]], x + 128, 170, 40, 74);
  });
  // The lower: three that sell themselves, each with its price on a jagged star.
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
  p.line('改札まで屋根つき通路 雨の日も傘いらず', 32, 48, { face: 'gothic', size: 18, weight: 600, ink: k.type });
  p.line([['全', 1], ['42', 1.3], ['戸 1LDK〜3LDK', 1]], 32, 79, { face: 'gothic', size: 18, weight: 700, ink: k.type });
  p.line('モデルルーム公開中(土・日・祝)', 32, 104, { face: 'gothic', size: 15, weight: 500, ink: k.type });
  p.line([['霧瀬駅 徒歩', 1], ['1', 1.25], ['分', 1]], 31, 228, { face: 'mincho', size: 40, weight: 700, ink: k.type, tight: 0.3, fit: 318 });
  p.box(32, 236, 191, 1.4, k.gold);
  p.line('ヒヨリテ霧瀬', 31, 266.5, { face: 'mincho', size: 32.5, weight: 900, ink: k.gold, tight: 0.25, fit: 191 });
  p.line('絵は完成予想図です', 32, 396, { face: 'gothic', size: 9, weight: 500, ink: k.type });
}

function drivingSchool(p: Print, s = SUMMER.drivingSchool, k: Inks<'drivingSchool'> = POSTER.drivingSchool): void {
  p.line('普通車 AT・MT', 30, 40, { face: 'gothic', size: 22, weight: 800, ink: k.white });
  p.line('学割あり・送迎バス無料', 30, 66, { face: 'gothic', size: 18, weight: 700, ink: k.white });
  p.line(s.when, 27, 239, { face: 'gothic', size: 43, weight: 900, ink: k.white, tight: 0.55, slant: 0.14, edge: [k.edge, 5] });
  p.line('普通免許！', 20, 310, { face: 'gothic', size: 63, weight: 900, ink: k.white, tight: 0.5, slant: 0.14, edge: [k.edge, 6], fit: 300 });
  p.corners([[24, 326], [262, 326], [256, 353], [18, 353]]).fill(k.leaf);
  p.line(s.course, 140, 347, { face: 'gothic', size: 21, weight: 900, ink: k.edge, align: 'centre', tight: 0.4, fit: 222 });
  p.line('燕ヶ浜自動車学校', 22, 387, { face: 'gothic', size: 29, weight: 800, ink: k.white, tight: 0.2, edge: [k.edge, 2.5] });
}

function paperbacks(p: Print, s = SUMMER.paperbacks, k: Inks<'paperbacks'> = POSTER.paperbacks): void {
  p.line('一冊に一枚、しおりつき。', 570, 48, { face: 'mincho', size: 17, weight: 600, ink: k.type, align: 'right', track: 0.06, tight: 0.3 });
  p.line('お近くの書店で', 570, 74, { face: 'mincho', size: 17, weight: 600, ink: k.type, align: 'right', track: 0.06 });
  p.line(s.lines[0]!, 292, 230, { face: 'mincho', size: 41, weight: 700, ink: k.ink, tight: 0.4, track: 0.04, fit: 290 });
  p.line(s.lines[1]!, 292, 284, { face: 'mincho', size: 41, weight: 700, ink: k.ink, tight: 0.3, track: 0.04, fit: 290 });
  p.line([['灯台文庫 ', 1.15], [s.count, 1]], 292, 350, { face: 'mincho', size: 28, weight: 800, ink: k.type, track: 0.075 });
}

/** The rally's prize: a melon, cut. */
function wedge(p: Print): void {
  const k = POSTER.stampRally;
  p.at(0, 0, -0.3, 1, () => {
    const r = 82;
    const slice = (reach: number): Dot[] => [[0, -r * 0.62, 1], ...Array.from({ length: 6 }, (_, i): Dot => {
      const turn = Math.PI * (0.24 + 0.112 * i);
      return [Math.cos(turn) * reach, -r * 0.62 + Math.sin(turn) * reach, i === 0 || i === 5 ? 1 : 0];
    })];
    drawn(p, slice(r * 1.5), k.rind, k.line, 2.6);
    shape(p, slice(r * 1.41)).fill(k.rindPale);
    shape(p, slice(r * 1.31)).fill(k.flesh);
    p.inside(() => shape(p, slice(r * 1.31)), () => {
      shape(p, [[0, -54, 1], [14, -10], [10, 26], [-20, 70, 1], [90, 90, 1], [90, -54, 1]]).fill(k.fleshShade);
      ink(p, k.card, [[[-12, -26, 0.5], [-28, 4, 5], [-44, 28, 0.5]]], 0.75);
    });
    for (const [x, y] of [[-24, 8], [-4, 18], [16, 10], [-40, 30], [-14, 38], [10, 40], [34, 26], [-2, -8]] as const) p.oval(x, y, 2.6, 4.2, x * 0.012).fill(k.seed);
  });
}

function stampRally(p: Print, s = SUMMER.stampRally): void {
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
    const other = s.signs[i];
    const sign = other ? (ink: number): void => other(p, ink, k.card) : signs[i];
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
  p.line(s.by, 568, 55, { face: 'gothic', size: 13, weight: 600, ink: k.ink, align: 'right' });
  // The prize, in the corner.
  p.at(560, 338, 0, 1, () => s.picture(p));
  p.line(s.prize, 30, 334, { face: 'round', size: 46, ink: k.vermilion, tight: 0.55, fit: 440 });
  p.line(s.name, 32, 362, { face: 'round', size: 21, ink: k.ink, tight: 0.35 });
  p.rounded(332, 344, 128, 24, 12).fill(k.vermilion);
  p.line('抽選で100名様', 396, 362, { face: 'gothic', size: 16, weight: 800, ink: k.card, align: 'centre', tight: 0.2 });
  p.line(s.until, 32, 387, { face: 'gothic', size: 17, weight: 700, ink: k.ink, tight: 0.2 });
}

function beach(p: Print, s = SUMMER.beach, k: Inks<'beach'> = POSTER.beach): void {
  p.line('終点から歩いて5分', 30, 42, { face: 'gothic', size: 18, weight: 700, ink: k.white });
  p.line('燕ヶ浜観光協会', 30, 67, { face: 'gothic', size: 15, weight: 600, ink: k.white });
  p.line(s.title, 22, 247, { face: 'mincho', size: 65, weight: 900, ink: k.white, tight: 0.35, edge: [k.deep, s.edge], fit: 300 });
  p.line(s.date, 27, 301, { face: 'gothic', size: 28, weight: 900, ink: k.deep, track: 0.02 });
  p.line(s.place, 26, 348, { face: 'gothic', size: 40, weight: 900, ink: k.navy, fit: 300 });
  p.line(s.until, 28, 379, { face: 'gothic', size: 20, weight: 700, ink: k.navy, tight: 0.2, fit: 296 });
}

/** A bar of clear bean jelly on its leaf, a slice cut from it; `cut` is drawn on the two faces the knife left. */
export function jellyBar(p: Print, k: Inks<'wagashi'> = POSTER.wagashi, cut: (face: 'bar' | 'slice') => void = () => undefined): void {
  // The leaf under the bar, half of it turned from the light, and the bar's shade on it.
  drawn(p, [[186, 331, 1], [236, 304], [320, 300], [408, 318, 1], [330, 332], [240, 338]], k.leaf, k.leafLine, 1.6, () => {
    shape(p, [[180, 332, 1], [280, 317], [412, 318, 1], [330, 340], [230, 346, 1]]).fill(k.leafShade);
    p.corners([[206, 314], [366, 314], [388, 290], [430, 330], [360, 324], [214, 324]]).fill(k.leafLine, 0.6);
  });
  ink(p, k.leafPale, [[[188, 330.5, 0.5], [280, 317, 1.8], [404, 318, 0.4]]]);
  // The bar of clear jelly, its slice laid down before it.
  const bar = (x: number, y: number, w: number, h: number): void => {
    p.corners([[x, y], [x + 22, y - 24], [x + w + 22, y - 24], [x + w, y]]).fill(k.jellyTop);
    p.corners([[x + w, y], [x + w + 22, y - 24], [x + w + 22, y + h - 24], [x + w, y + h]]).fill(k.jellySide);
    p.box(x, y, w, h, p.down(y, y + h, k.jelly, k.jellySide));
    // The light it lets through near its foot, and the room's window on its top.
    shape(p, [[x + 2, y + h - 2, 1], [x + 8, y + h - 14], [x + w * 0.5, y + h - 9], [x + w - 4, y + h - 2, 1]]).fill(k.glow, 0.55);
    p.corners([[x + 22, y - 6], [x + 34, y - 19], [x + 74, y - 19], [x + 62, y - 6]]).fill(k.wet, 0.85);
    p.corners([[x + 68, y - 6], [x + 80, y - 19], [x + 88, y - 19], [x + 76, y - 6]]).fill(k.wet, 0.7);
    ink(p, k.wet, [[[x + 2, y + 1, 1.4], [x + w * 0.5, y + 1.4, 2.6], [x + w, y + 0.6, 1.4]], [[x + 6, y + 8, 0.6], [x + 6.6, y + 22, 3.6], [x + 6, y + 36, 0.6]]]);
    ink(p, k.line, [
      [[x, y + h, 2], [x, y, 1.2], [x + 22, y - 24, 1], [x + w + 22, y - 24, 1.6], [x + w + 22, y + h - 24, 2.4], [x + w, y + h, 2.4], [x, y + h, 2]].map(([a, b, d]) => [a!, b!, d!] as const),
    ].flatMap((line) => line.slice(1).map((to, i) => [line[i]!, to] as const)));
    ink(p, k.line, [[[x + w, y, 0.8], [x + w, y + h, 1.8]], [[x + w, y, 1], [x + w + 22, y - 24, 0.8]]]);
  };
  bar(212, 262, 150, 52);
  cut('bar');
  p.at(414, 304, 0, 1, () => {
    drawn(p, [[-30, 14, 1], [18, 14, 1], [18, 24, 1], [-30, 24, 1]], k.jelly, k.line, 1.6);
    drawn(p, [[18, 14, 1], [34, -30, 1], [34, -20, 1], [18, 24, 1]], k.jellySide, k.line, 1.6);
    drawn(p, [[-30, 14, 1], [-14, -30, 1], [34, -30, 1], [18, 14, 1]], k.jellyTop, k.line, 1.6, () => p.corners([[-20, 6], [-9, -24], [5, -24], [-6, 6]]).fill(k.wet, 0.8));
    cut('slice');
    ink(p, k.wet, [[[-28, 14.6, 1], [-4, 15, 2.2], [17, 14.6, 1]]]);
  });
}

function wagashi(p: Print, s = SUMMER.wagashi): void {
  const k = POSTER.wagashi;
  p.ground(k.ground);
  p.ground(p.round(330, 290, 330, [k.groundPale, 0, 1], [k.groundPale, 0.4, 0.75], [k.groundPale, 1, 0]));
  // The long plate of glazed clay, its foot in shade.
  p.oval(338, 350, 176, 26).fill(k.shadow, 0.6);
  drawn(p, [[178, 300, 1], [184, 332], [206, 350, 1], [456, 350, 1], [478, 332], [484, 300, 1]], k.plateEdge, k.plateLine, 2, () => shape(p, [[330, 290, 1], [420, 336], [440, 360, 1], [500, 360, 1], [500, 290, 1]]).fill(k.plateLine, 0.45));
  drawn(p, [[176, 306], [182, 288], [204, 282], [330, 281], [456, 282], [478, 288], [484, 306], [478, 334], [456, 341], [330, 342], [204, 341], [182, 334]], k.plate, k.plateLine, 1.5, () => {
    contour(p, [[190, 308], [196, 293], [212, 289], [330, 288], [448, 289], [466, 293], [471, 308], [466, 327], [448, 333], [330, 334], [212, 333], [196, 327]], k.plateEdge, 1.8);
    ink(p, k.type, [[[182, 318, 0.5], [180, 304, 3.4], [186, 291, 0.5]], [[196, 285.6, 0.5], [250, 284.6, 2], [310, 285, 0.5]]]);
  });
  s.sweet(p);
  p.column(s.says[0]!, 560, 196, { face: 'mincho', size: 37, weight: 700, ink: k.type, tight: 0.4, track: 0.03, fit: 196 });
  p.column(s.says[1]!, 513, 196, { face: 'mincho', size: 37, weight: 700, ink: k.type, tight: 0.5, fit: 196 });
  p.line(s.name, 26, 234, { face: 'mincho', size: 43, weight: 900, ink: k.type, tight: 0.4 });
  p.line(s.price, 28, 272, { face: 'mincho', size: 25, weight: 600, ink: k.wet });
  p.line('菓子処 霧瀬屋', 28, 380, { face: 'mincho', size: 24, weight: 700, ink: k.type, track: 0.08 });
  p.line(s.until, 232, 380, { face: 'gothic', size: 15, weight: 400, ink: k.type, track: 0.06 });
}

/** The newspaper's picture of the day: fireworks over roofs. */
function nightFireworks(p: Print): void {
  const k = POSTER.newspaper;
  const { c } = p;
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
}

function newspaper(p: Print, picture = SUMMER.newspaper): void {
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
    // The picture of the day, in a coarse screen of dots.
    picture(p);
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

/** The coil in its tray, alight. */
function coil(p: Print): void {
  const k = POSTER.mosquitoCoil;
  const { c } = p;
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
  spiral(3);
  p.stroke(k.coilLine, 27);
  spiral(4);
  p.stroke(k.coilDark, 23);
  spiral(0);
  p.stroke(k.coil, 22);
  spiral(-4);
  p.stroke(k.coilLight, 9, 0.9);
  spiral(-7);
  p.stroke(k.coilPale, 2.2, 0.9);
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
}

function mosquitoCoil(p: Print, s = SUMMER.mosquitoCoil, k: Inks<'mosquitoCoil'> = POSTER.mosquitoCoil): void {
  p.ground(p.down(0, H, k.high, k.low));
  p.dabs(0, 60, W, 260, 16, 300, 18, k.low, 0.24);
  p.oval(486, 58, 60).fill(p.round(486, 58, 60, [k.smoke, 0, 0.5], [k.smoke, 1, 0]));
  p.oval(486, 58, 27).fill(k.smoke);
  s.ware(p);
  p.line(s.over[0]!, 32, 48, { face: 'gothic', size: 18, weight: 600, ink: k.type });
  p.line(s.over[1]!, 32, 74, { face: 'gothic', size: 13, weight: 500, ink: k.type });
  p.line(s.says[0], 30, 244, { face: 'gothic', size: 51, weight: 800, ink: k.type, tight: 0.55, fit: 310 });
  p.line(s.says[1], 30, 302, { face: 'gothic', size: 51, weight: 800, ink: k.type, tight: 0.55, fit: 278 });
  p.box(30, 322, 268, 58, k.type);
  p.box(35, 327, 258, 48, k.ink, 0.12);
  p.line(s.use[0]!, 44, 347, { face: 'gothic', size: 16, weight: 700, ink: k.ink, fit: 52 });
  p.line(s.use[1]!, 44, 368, { face: 'gothic', size: 16, weight: 700, ink: k.ink, track: 0.5, fit: 52 });
  p.line(s.name, 104, 369, { face: 'mincho', size: 50, weight: 900, ink: k.ink, track: 0.08, fit: 182 });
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
  fireworks: { kind: 'outing', tone: 'dark', picture: { ground: [POSTER.fireworks.high, POSTER.fireworks.low, POSTER.fireworks.water], face: [434, 214, 518, 293], clear: [[412, 146, 600, 332], [334, 228, 428, 400]] }, draw: fireworks },
  dayTicket: { kind: 'railway', tone: 'green', picture: { ground: [POSTER.dayTicket.high, POSTER.dayTicket.low, POSTER.dayTicket.field], face: [79, 232, 163, 315], clear: [[12, 131, 191, 321], [190, 318, 229, 400]] }, draw: dayTicket },
  mannersCicada: { kind: 'railway', tone: 'white', picture: { ground: [POSTER.manners.paper, POSTER.manners.ground, POSTER.manners.stone], clear: [[375, 181, 466, 300], [370, 300, 466, 372], [445, 18, 600, 381]] }, draw: mannersCicada },
  onsenInn: { kind: 'outing', tone: 'green', whole: true, picture: { ground: [POSTER.onsen.high, POSTER.onsen.low, POSTER.onsen.water], clear: [[4, 312, 104, 378], [548, 216, 586, 254]] }, draw: onsenInn },
  weeklyMagazine: { kind: 'reading', tone: 'white', whole: true, draw: weeklyMagazine },
  cramSchool: { kind: 'learning', tone: 'yellow', draw: cramSchool },
  barleyTea: { kind: 'food', tone: 'blue', draw: barleyTea },
  ramune: { kind: 'food', tone: 'blue', picture: { ground: [POSTER.ramune.high, POSTER.ramune.sky, POSTER.ramune.low], face: [423, 238, 506, 315], clear: [[353, 159, 600, 320], [366, 320, 600, 400], [316, 217, 382, 400]] }, draw: ramune },
  clinic: { kind: 'town', tone: 'white', whole: true, draw: clinic },
  creditBank: { kind: 'town', tone: 'cream', draw: creditBank },
  museumGlass: { kind: 'outing', tone: 'white', draw: museumGlass },
  farmShop: { kind: 'food', tone: 'yellow', whole: true, draw: farmShop },
  flats: { kind: 'house', tone: 'blue', always: true, picture: { ground: [POSTER.flats.high, POSTER.flats.low, POSTER.flats.wet], clear: [[360, 104, 600, 400], [273, 240, 360, 372], [84, 292, 273, 380]] }, draw: flats },
  drivingSchool: { kind: 'learning', tone: 'green', picture: { ground: [POSTER.drivingSchool.high, POSTER.drivingSchool.low, POSTER.drivingSchool.grass], face: [432, 199, 548, 292], clear: [[390, 107, 594, 390], [339, 228, 425, 400]] }, draw: drivingSchool },
  paperbacks: { kind: 'reading', tone: 'cream', picture: { ground: [POSTER.paperbacks.high, POSTER.paperbacks.mauve, POSTER.paperbacks.low], face: [97, 252, 196, 328], clear: [[16, 148, 212, 400], [119, 315, 267, 400]] }, draw: paperbacks },
  stampRally: { kind: 'outing', tone: 'cream', whole: true, draw: stampRally },
  beach: { kind: 'outing', tone: 'blue', whole: true, picture: { ground: [POSTER.beach.high, POSTER.beach.low, POSTER.beach.sand], face: [423, 221, 520, 306], clear: [[357, 148, 587, 316], [336, 261, 388, 400]] }, draw: beach },
  wagashi: { kind: 'food', tone: 'dark', draw: wagashi },
  newspaper: { kind: 'reading', tone: 'white', draw: newspaper },
  mosquitoCoil: { kind: 'house', tone: 'dark', draw: mosquitoCoil },
  spaceForHire: { kind: 'railway', tone: 'white', always: true, draw: spaceForHire },
  tatami: { kind: 'house', tone: 'yellow', always: true, draw: tatami },
} as const satisfies Record<string, Sheet>;

export type SheetName = keyof typeof SHEETS;
export const SHEET_NAMES = Object.keys(SHEETS) as SheetName[];

/** The sheets with a drawing of their own, and whether one has a figure on it. */
export type PictureName = { [Name in SheetName]: (typeof SHEETS)[Name] extends { readonly picture: Picture } ? Name : never }[SheetName];
export const hasPicture = (name: SheetName): name is PictureName => 'picture' in SHEETS[name];
export const hasFigure = (name: SheetName): boolean => (SHEETS[name] as Sheet).picture?.face !== undefined;

/** The sheets that change with the season. */
export type SeasonalName = { [Name in SheetName]: (typeof SHEETS)[Name] extends { readonly always: true } ? never : Name }[SheetName];
export const isSeasonal = (name: SheetName): name is SeasonalName => (SHEETS[name] as Sheet).always === undefined;

/** Their painters, for another season's words, inks and small pictures. */
export const PAINTERS = {
  fireworks, dayTicket, mannersCicada, onsenInn, weeklyMagazine, cramSchool, barleyTea, ramune, clinic, creditBank, museumGlass, farmShop,
  drivingSchool, paperbacks, stampRally, beach, wagashi, newspaper, mosquitoCoil,
} satisfies Record<SeasonalName, (p: Print) => void>;
