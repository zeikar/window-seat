import { POSTER_FIGURES, POSTER_SEASONS } from '../../../palette';
import type * as Summer from '../figures/figures';
import { cssInks, type Drawing, type Kit } from '../figures/kit';
import { dyed, type Dye } from './dye';
import { bands, blob, bloom, blossom, cap, css, knitted, lantern, mapleLeaf, moon, mum, petals, place, S, shoals, sky, snowfall, stars, type Part } from './scenery';

/*
 * The eight large drawings that show a summer, each in the three other seasons. Figure, phone, train and bath are the summer's own
 * parts (figures/), some of them dyed (dye.ts); what only a summer has is left out, and another season's is drawn in its
 * place. They are handed the summer's (main.ts) and do not import them: a chunk that another imports could not be asked for again where
 * it failed (loading.ts, importAgain). Nothing new lies where the sheets' words do, and every part is still printed by itself.
 */

/** What they are made of. */
export type SummerFigures = Pick<typeof Summer, 'FIGURES' | 'YUKATA' | 'yukata'>;

export function seasonFigures({ FIGURES, YUKATA, yukata }: SummerFigures) {
  const { fireworks: FIREWORKS, dayTicket: DAY_TICKET, ramune: RAMUNE, drivingSchool: DRIVING_SCHOOL, paperbacks: PAPERBACKS, beach: BEACH, mannersCicada: MANNERS, onsenInn: ONSEN } = FIGURES;
  const { skies, dyes, kimono } = POSTER_SEASONS;
  /** All of a drawing's parts but some. */
  const but = (drawing: Drawing, ...out: readonly string[]): Drawing => Object.fromEntries(Object.entries(drawing).filter(([name]) => !out.includes(name)));
  /** The parts from one on, in their order. */
  const from = (drawing: Drawing, first: string): Drawing => Object.fromEntries(Object.entries(drawing).slice(Object.keys(drawing).indexOf(first)));
  /** A drawing with other parts in the places of some: each of `others` by the name of the part it takes the place of. */
  const instead = (drawing: Drawing, others: Readonly<Record<string, Drawing>>): Drawing =>
    Object.fromEntries(Object.entries(drawing).flatMap(([name, part]) => (others[name] ? Object.entries(others[name]) : [[name, part] as const])));
  /** More parts set in just after one. */
  const after = (drawing: Drawing, name: string, more: Drawing): Drawing => instead(drawing, { [name]: { [name]: drawing[name]!, ...more } });
  /** A drawing with parts of its own names redrawn. */
  const put = (drawing: Drawing, parts: Drawing): Drawing => instead(drawing, Object.fromEntries(Object.entries(parts).map(([name, part]) => [name, { [name]: part }])));
  /** A drawing with some of its parts in a dye. */
  const dyeing = (drawing: Drawing, dye: Dye, ...names: readonly string[]): Drawing => put(drawing, Object.fromEntries(names.map((name) => [name, dyed(drawing[name]!, dye)])));

  const DAY_BLOOM = [S.petalShade, S.petal, S.petalLit] as const;
  const NIGHT_BLOOM = [S.petalNightDeep, S.petalNight, S.petal] as const;

  // ---- A kimono by the river at night ----

  /** The pale cloth in another dye, with flowers printed over it; the kit draws it as it draws the yukata. */
  const kimonoOf = (dye: Dye, flower: (k: Kit, g: Parameters<Part>[1]) => void): Drawing => ({
    kimono: dyed((k, g) => yukata(k, g, () => undefined), dye),
    flowers: (k, g) => k.within(YUKATA, () => flower(k, g)),
  });
  /** Her of the fireworks, other clothes on, other flowers in her hair and another thing in her hand. */
  const wearing = (clothes: Drawing, hair: Part, held: Part): Drawing =>
    instead(but(FIREWORKS, 'sky', 'fireworks', 'shore', 'water', 'halo', 'fan', 'goldfish'), { yukata: clothes, hibiscus: { flower: hair }, hand: { held, hand: FIREWORKS.hand! } });

  /** Pampas grass: a stalk, and at its head a plume of long soft strands, all bowed over one way by the wind. */
  const pampas = (k: Kit, x: number, y: number, lean: number, tall: number): void => {
    const on = (t: number): readonly [number, number] => [x + lean * tall * t * (0.6 + t * 0.4), y - tall * t];
    k.ink([0, 0.35, 0.7, 0.97].map((t) => on(t).join(',')).join(' '), S.reedStem, 6);
    const long = Math.min(70 + tall * 0.2, 180);
    for (const [tone, width, n, off] of [[S.reedShade, 6, 17, 0], [S.reed, 4.4, 20, 0.5], [S.moon, 2, 13, 0.2]] as const) {
      const strands: string[] = [];
      for (let i = 0; i < n; i++) {
        const t = (i + off) / n;
        const [bx, by] = on(0.995 - t * Math.min(0.26, 80 / tall));
        // The top ones stand out the furthest, those under them hang closer to the stalk.
        const l = long * (1 - t * 0.35) * (0.74 + ((i * 5) % 7) * 0.07);
        // No two lie quite alike.
        const [out, up] = [0.95 - t * 0.52 + ((i * 3) % 5) * 0.03, 0.46 - t * 0.24 + ((i * 7) % 4) * 0.03];
        strands.push([[0, 0], [l * out * 0.16, -l * up * 0.72], [l * out * 0.48, -l * up], [l * out * 0.82, -l * up * 0.56], [l * out, l * (0.02 + t * 0.2)]].map(([dx, dy]) => `${(bx + dx!).toFixed(1)},${(by + dy!).toFixed(1)}`).join(' '));
      }
      k.ink(strands.join(';'), tone, width);
    }
  };
  /** A blade of its leaves, bowed to one side. */
  const blades = (k: Kit, from: readonly (readonly [x: number, y: number, out: number, tall: number])[]): void =>
    k.ink(from.map(([x, y, out, tall]) => `${x},${y} ${x + out * 0.2},${y - tall * 0.7} ${x + out * 0.6},${y - tall} ${x + out},${y - tall * 0.78}`).join(';'), S.reedStem, 8);

  const MOON_VIEWING: Drawing = {
    sky: sky(skies.moonNight, 560),
    stars,
    moon: moon(430, 240, 136),
    clouds: bands('330,326,330 640,292,260 170,190,190 860,150,300 1010,340,260', S.cloudLit),
    shore: FIREWORKS.shore!,
    water: FIREWORKS.water!,
    glade: (k) => {
      // The moon's own road on the river.
      for (let i = 0; i < 15; i++) k.ink(`${430 - 40 - ((i * 37) % 60)},${606 + i * 26} 430,${603 + i * 26} ${430 + 40 + ((i * 53) % 70)},${607 + i * 26}`, S.moon + '66', 5);
    },
    // In two steps: so many strands are more than one of the summer's takes.
    reedsFar: (k) => {
      pampas(k, 1300, 1030, -0.1, 560);
      pampas(k, 1392, 1030, 0.1, 640);
    },
    reeds: (k) => {
      pampas(k, 1470, 1030, 0.04, 520);
      pampas(k, 1210, 1030, -0.16, 500);
      blades(k, [[1306, 1030, -120, 330], [1380, 1030, 130, 380], [1216, 1030, -90, 300]]);
    },
    halo: FIREWORKS.halo!,
    ...wearing(
      kimonoOf(dyes.kimonoAutumn, (k, g) => {
        const [deep, gold, pale, line] = kimono.autumn.map(css) as [string, string, string, string];
        for (const [x, y, r, tone] of [[1290, 952, 58, gold], [1086, 940, 46, pale], [1440, 890, 42, pale], [1470, 1010, 44, gold], [1190, 1016, 34, deep], [1010, 1010, 30, gold], [1370, 1020, 30, deep]] as const) mum(k, g, x, y, r, tone, tone === pale ? gold : pale, line);
      }),
      (k, g) => {
        mum(k, g, 1402, 474, 46, S.gold, S.moon, S.line);
        mapleLeaf(k, g, 1444, 520, 2.4, 0.7);
      },
      (k) => {
        pampas(k, 934, 960, -0.1, 356);
        pampas(k, 938, 960, 0.06, 290);
      },
    ),
  };

  const torii: Part = (k) => {
    const post = (x: number, lean: number): string => `${x - 21},170! ${x + 21},170! ${x + 24 + lean},640! ${x - 24 + lean},640!`;
    for (const [x, lean] of [[190, -18], [560, 18]] as const) {
      k.wash(post(x, lean), k.linear(x - 24, 0, x + 24, 0, S.toriiLit, S.torii, S.torii, S.toriiDark), S.toriiLine, 2.4);
      k.wash(`${x - 27 + lean},586! ${x + 27 + lean},586! ${x + 30 + lean},650! ${x - 30 + lean},650!`, S.black, S.black, 2);
    }
    k.wash('142,262! 608,262! 608,300! 142,300!', k.linear(0, 262, 0, 300, S.torii, S.torii, S.toriiDark), S.toriiLine, 2.4);
    k.wash('356,196! 396,196! 394,262! 358,262!', S.toriiDark, S.toriiLine, 2);
    k.wash('362,204! 390,204! 389,256! 363,256!', S.black, S.arrowGold, 2);
    k.wash('96,128! 200,146 375,150 550,146 654,128! 646,176! 540,196 375,199 210,196 104,176!', k.linear(0, 128, 0, 198, S.toriiLit, S.torii, S.toriiDark), S.toriiLine, 2.4);
    k.wash('84,104! 200,126 375,131 550,126 666,104! 658,136! 550,152 375,156 200,152 92,136!', S.black, S.black, 2);
    cap(k, '86,104 140,98 200,108 290,112 375,113 460,112 550,108 610,98 664,104', 20);
    cap(k, '144,262 200,256 290,258 342,262', 12);
    cap(k, '408,262 470,256 560,258 606,262', 12);
  };

  const FIRST_SHRINE: Drawing = {
    sky: sky(skies.snowNight, 620),
    stars,
    grove: (k) => {
      // Cedars behind the shrine, white on their steps.
      for (const [x, w, top] of [[40, 90, 250], [300, 80, 330], [430, 86, 300], [700, 110, 240], [860, 100, 300], [1010, 120, 220], [1180, 110, 270], [1350, 130, 200], [1500, 110, 250]] as const) {
        for (let i = 4; i >= 0; i--) {
          const y = top + i * 74;
          const half = w * (0.34 + i * 0.17);
          k.wash(`${x},${y - 46}! ${x + half * 0.6},${y + 20} ${x + half},${y + 66}! ${x + half * 0.3},${y + 58} ${x},${y + 72} ${x - half * 0.3},${y + 58} ${x - half},${y + 66}! ${x - half * 0.6},${y + 20}`, i % 2 ? S.pineDark : S.pine, S.pineDark, 1.4);
          k.wash(`${x},${y - 46}! ${x + half * 0.5},${y + 10} ${x + half * 0.84},${y + 50}! ${x + half * 0.2},${y + 18} ${x - half * 0.3},${y + 26} ${x - half * 0.8},${y + 46}! ${x - half * 0.5},${y + 8}`, S.snowGrove);
        }
      }
    },
    ground: (k) => {
      k.wash('-10,606! 200,596 420,604 700,594 1000,602 1300,592 1550,604! 1550,1030! -10,1030!', k.linear(0, 596, 0, 1024, S.snowNight, S.snowNightDeep, S.snowNightDeep));
      // The way between the posts, lit by the lanterns beside it.
      k.wash('300,606! 448,606! 640,1030! 60,1030!', k.linear(0, 606, 0, 1024, S.snowShade, S.snowNight, S.snowNightDeep));
      k.glow(375, 640, 330, S.moonLight + '70', 0.35);
    },
    lanterns: (k) => {
      for (const x of [60, 116, 272, 330, 420, 478, 640, 696, 752]) lantern(k, x, x === 272 || x === 478 ? 430 : 436, 21, S.lantern, S.lanternLit);
      k.ink('20,434 375,420 790,436', S.black, 4);
    },
    torii,
    snow: snowfall(170, 21),
    halo: FIREWORKS.halo!,
    ...wearing(
      {
        ...kimonoOf(dyes.kimonoWinter, (k, g) => {
          const [pink, white, , leaf] = kimono.winter.map(css) as [string, string, string, string];
          for (const [x, y, s, tone] of [[1300, 966, 1.9, white], [1096, 960, 1.5, pink], [1448, 950, 1.5, pink], [1190, 1014, 1.3, white], [1010, 1008, 1.2, white], [1390, 1016, 1.2, white]] as const) blossom(k, g, x, y, s, tone, S.petalShade, leaf);
        }),
        // White fur round her shoulders.
        fur: (k) => {
          const FUR = '968,1030 976,985 1000,940 1040,905 1090,886 1140,870 1176,846 1200,822! 1206,872 1216,924! 1262,880 1310,846 1350,826 1400,824 1446,846 1490,896 1530,960 1545,1030 1478,1030 1452,980 1414,944 1366,930 1310,950 1250,990 1214,1018 1180,986 1130,962 1086,972 1052,1000 1040,1030';
          k.cloud(FUR, [css(kimono.furLine), css(kimono.furShade), css(kimono.fur)], 17, 6, 5);
          const tufts: string[] = [];
          for (let i = 0; i < 34; i++) {
            const t = i / 33;
            const [x, y] = t < 0.45 ? [1000 + t * 430, 966 - t * 190 + ((i * 17) % 30)] : [1240 + (t - 0.45) * 470, 930 - Math.sin((t - 0.45) * 4) * 62 + ((i * 23) % 44)];
            tufts.push(`${x.toFixed(1)},${y.toFixed(1)} ${(x + 7).toFixed(1)},${(y + 9).toFixed(1)} ${(x + 5).toFixed(1)},${(y + 22).toFixed(1)}`);
          }
          k.ink(tufts.join(';'), css(kimono.furShade), 4);
        },
      },
      (k, g) => {
        const [pink, white, gold] = kimono.winter.map(css) as [string, string, string];
        blossom(k, g, 1400, 468, 1.9, S.torii, S.toriiDark, S.toriiLine, 0.2);
        blossom(k, g, 1442, 508, 1.3, white, pink, S.petalDeep, 0.7);
        k.dots('1372,520,6 1380,538,6 1386,556,6', gold);
      },
      (k, g) => {
        // The arrow bought at the gate, its feathers up, a bell and a tag on it.
        place(g, 940, 860, 0.1, 1, () => {
          k.wash('-5,110! 5,110! 4,-290! -4,-290!', k.linear(-5, 0, 5, 0, S.wood, S.pole), S.line, 1.6);
          k.wash('-4,-290! -36,-262! -40,-150! -4,-176!', k.linear(0, -290, 0, -150, S.arrow, S.arrow, S.birdShade), S.line, 1.8);
          k.wash('4,-290! 36,-262! 40,-150! 4,-176!', k.linear(0, -290, 0, -150, S.arrow, S.arrowRed, S.arrowRed), S.line, 1.8);
          k.ink('-34,-250 -20,-264 -6,-276;-36,-222 -20,-238 -6,-250;-38,-194 -20,-211 -6,-223;34,-250 20,-264 6,-276;36,-222 20,-238 6,-250;38,-194 20,-211 6,-223', S.line + '90', 2);
          k.ink('-8,-148 0,-144 8,-148;-8,-138 0,-134 8,-138', S.arrowRed, 8);
          k.ink('4,-140 30,-120 34,-96;4,-140 14,-112 12,-90', S.arrowRed, 3.4);
          k.wash('18,-96! 52,-92! 46,-40! 14,-45!', S.wood, S.line, 1.8);
          k.ink('26,-84 34,-80 42,-82;24,-70 33,-66 42,-69;23,-57 31,-54 40,-56', S.arrowRed, 4);
          k.dots('10,-82,12', S.line);
          k.dots('10,-82,10', S.arrowGold);
          k.ink('1,-82 10,-79 19,-82;10,-79 10,-76 10,-73', S.line, 2.6);
        });
      },
    ),
  };

  const nightTree = (k: Kit, at: string, heads: string, seed: number): void => {
    k.ink(at, S.barkDark, 30);
    k.ink(at, S.bark, 16);
    bloom(k, heads, NIGHT_BLOOM, seed, 16);
  };

  const NIGHT_BLOSSOM: Drawing = {
    sky: sky(skies.bloomNight, 560),
    stars,
    shore: FIREWORKS.shore!,
    water: dyed(FIREWORKS.water!, dyes.bloom),
    far: (k) => {
      bloom(k, '20,500,52 90,508,46 160,498,54 240,506,46 312,500,50 390,506,44 460,500,52 540,506,46 620,500,52 700,508,44 780,500,50 860,506,46 940,502,50', [S.snowNightDeep, S.petalNightDeep, S.petalNight], 4, 11);
      for (let i = 0; i < 12; i++) k.glow(40 + i * 84, 534, 46, S.lantern + '90');
      k.dots(Array.from({ length: 12 }, (_, i) => `${40 + i * 84},534,5`).join(' '), S.lanternLit);
    },
    reflected: (k) => {
      for (let i = 0; i < 26; i++) k.ink(`${20 + ((i * 97) % 820)},${590 + ((i * 41) % 190)} ${60 + ((i * 97) % 820)},${587 + ((i * 41) % 190)} ${110 + ((i * 97) % 820)},${591 + ((i * 41) % 190)}`, (i % 3 ? S.petalNight : S.lantern) + '70', 5);
    },
    tree: (k) => {
      nightTree(k, '-40,30 180,70 400,76 620,128;170,68 250,120 330,172;420,80 520,50 660,30', '0,40,92 110,20,104 232,60,98 340,18,96 430,84,92 540,40,100 652,92,86 742,40,74 316,160,66 214,148,56 560,140,52 824,70,42', 9);
      for (const [x, y] of [[96, 130], [286, 236], [500, 150], [676, 196]] as const) {
        k.ink(`${x},${y - 60} ${x + 1},${y - 30} ${x},${y}`, S.barkDark, 3);
        lantern(k, x, y, 30, S.lantern, S.lanternLit);
      }
    },
    fall: petals(34, 12, 0, 120, 1500, 760),
    halo: FIREWORKS.halo!,
    ...wearing(
      kimonoOf(dyes.kimonoSpring, (k, g) => {
        const [pink, white, , leaf] = kimono.spring.map(css) as [string, string, string, string];
        for (const [x, y, s, tone, turn] of [[1300, 960, 1.9, white, 0], [1096, 944, 1.6, pink, 0.4], [1446, 908, 1.3, pink, 0.2], [1462, 1000, 1.5, white, 0.6], [1190, 1012, 1.2, pink, 0.1], [1016, 1004, 1.1, white, 0.3], [1380, 1016, 1, pink, 0.5]] as const) blossom(k, g, x, y, s, tone, S.petalShade, leaf, turn);
      }),
      (k, g) => {
        blossom(k, g, 1398, 466, 1.7, S.petal, S.petalShade, S.petalDeep, 0.1);
        blossom(k, g, 1444, 500, 1.3, S.petalLit, S.petalShade, S.petalDeep, 0.7);
        blossom(k, g, 1408, 524, 1, S.petal, S.petalShade, S.petalDeep, 0.3);
      },
      (k, g) => {
        place(g, 944, 860, 0.12, 1, () => {
          k.wash('-4.5,110! 4.5,110! 3.5,-262! -3.5,-262!', S.wood, S.line, 1.6);
          for (const [y, tone] of [[-76, S.dangoGreen], [-146, S.dangoWhite], [-216, S.dango]] as const) {
            k.wash(blob(0, y, 38, 36), tone, S.line, 2);
            k.within(blob(0, y, 38, 36), () => k.glow(18, y + 22, 44, S.line + '50'));
            k.wash(blob(-13, y - 13, 11, 7, -0.6), S.petalLit + 'd0');
          }
        });
      },
    ),
  };

  // ---- The ticket in the fields ----

  const jacket = (drawing: Drawing, dye: Dye): Drawing => put(drawing, { shirt: dyed(DAY_TICKET.shirt!, dye) });
  const guard = from(DAY_TICKET, 'backHair');

  const TICKET_HARVEST: Drawing = {
    sky: sky(skies.autumn, 560),
    clouds: shoals(560, 236, 940, 5, skies.autumnCloud),
    hills: dyed(DAY_TICKET.hills!, dyes.maples),
    village: dyed(DAY_TICKET.village!, dyes.maples),
    train: DAY_TICKET.train!,
    field: dyed(DAY_TICKET.field!, dyes.harvest),
    dragonflies: (k, g) => {
      for (const [x, y, turn, s] of [[586, 470, -0.5, 0.95], [1380, 462, 0.9, 0.7]] as const) place(g, x, y, turn, s, () => {
        k.wash('-4,-6 -30,-20 -52,-18 -50,-8 -26,-3;4,-6 30,-20 52,-18 50,-8 26,-3;-4,2 -28,4 -44,14 -38,20 -18,12;4,2 28,4 44,14 38,20 18,12', S.feeler + 'b0', S.line + 'a0', 1.2);
        k.ink('0,-8 0,20 0,50', S.red, 9);
        k.dots('0,-10,7', S.redDark);
        k.dots('-5,-15,5 5,-15,5', S.red);
      });
    },
    ...jacket(guard, dyes.navyWool),
  };

  const TICKET_SNOW: Drawing = {
    sky: sky(skies.winter, 560),
    cloud: (k) => k.wisps('700,120,150 1180,70,170 460,240,110 1320,260,130', css(skies.winterCloud), 0.02, 4),
    hills: dyed(DAY_TICKET.hills!, dyes.snowWoods),
    village: dyed(DAY_TICKET.village!, dyes.snowWoods),
    train: DAY_TICKET.train!,
    field: (k) => {
      k.wash('-10,556! 300,552 700,558 1100,552 1550,556! 1550,1030! -10,1030!', k.linear(0, 552, 0, 1024, S.snow, S.snow, S.snowShade), S.snowShade, 2);
      for (const [y, h] of [[604, 9], [676, 15], [788, 24]] as const) k.wash(`-10,${y}! 300,${y - h * 0.4} 760,${y + h * 0.3} 1200,${y - h * 0.5} 1550,${y}! 1550,${y + h}! 1200,${y + h * 0.7} 760,${y + h * 1.4} 300,${y + h * 0.8} -10,${y + h}!`, S.snowShade + '90');
    },
    // What was cut in autumn stands out of the snow in rows.
    stubble: (k) => {
      const rows: string[] = [];
      for (let r = 0; r < 7; r++) for (let i = 0; i < 34 - r * 3; i++) {
        const [x, y, s] = [470 + i * (34 + r * 6) - r * 30 + ((i * 13) % 9), 620 + r * r * 8.4 + r * 10, 0.5 + r * 0.24];
        // Not where the card she holds lies over them.
        if (x < 560 || x > 1440 || y < 590 || y > 915) rows.push(`${x},${y} ${x - 2 * s},${y - 9 * s} ${x - 5 * s},${y - 17 * s};${x + 3 * s},${y} ${x + 4 * s},${y - 9 * s} ${x + 8 * s},${y - 15 * s}`);
      }
      k.ink(rows.join(';'), S.stubble, 3.4);
    },
    snow: snowfall(150, 31, 1000),
    ...jacket(guard, dyes.navyWool),
  };

  const TICKET_RAPE: Drawing = {
    sky: sky(skies.spring, 560),
    cloud: (k) => k.cloud(`${blob(1000, 66, 80, 18)};${blob(1060, 54, 46, 20)};${blob(1330, 74, 90, 20)};${blob(1400, 60, 54, 22)}`, [css(skies.springCloud) + '80', css(skies.springCloud)], 12, 2, 5),
    hills: dyed(DAY_TICKET.hills!, dyes.fresh),
    cherries: (k) => bloom(k, '470,508,26 520,500,30 574,508,24 1010,508,26 1064,498,32 1122,506,28 1180,500,30 1236,508,24 1400,506,28 1456,498,32 1512,506,28', DAY_BLOOM, 7, 8),
    train: DAY_TICKET.train!,
    field: (k, g) => {
      k.wash('-10,556! 500,552 1000,558 1550,554! 1550,1030! -10,1030!', k.linear(0, 552, 0, 1024, S.rapeShade, S.rape, S.rape, S.rapeShade));
      const flowers = [[], [], []] as [string[], string[], string[]];
      for (let r = 0; r < 15; r++) {
        const y = 566 + r * r * 1.9 + r * 4;
        const size = 3 + r * 0.95;
        for (let i = 0; i < 1560 / (size * 2.3); i++) {
          const h = (i * 7919 + r * 104729) % 97;
          flowers[h % 3]!.push(`${(i * size * 2.3 + (h % 11)).toFixed(0)},${(y + (h % 7) * size * 0.35).toFixed(0)},${(size * (0.6 + (h % 5) * 0.13)).toFixed(1)}`);
        }
      }
      k.dots(flowers[0].join(' '), S.rapeShade);
      k.dots(flowers[1].join(' '), S.rape);
      k.dots(flowers[2].join(' '), S.rapeLit);
      // The nearest, on their stalks.
      for (let i = 0; i < 20; i++) {
        const [x, y] = [470 + i * 56 + ((i * 29) % 26), 962 + ((i * 17) % 30)];
        k.ink(`${x},1030 ${x + 2},${y + 30} ${x},${y}`, S.pineLit, 6);
        place(g, x, y, ((i * 7) % 5) * 0.1 - 0.2, 1.15 + ((i * 3) % 4) * 0.1, () => {
          k.dots('-14,-4,8 0,-14,9 13,-5,8 -6,6,8 8,7,8 0,-3,8', S.rapeShade);
          k.dots('-15,-6,6.4 -1,-16,7.4 12,-7,6.4 -7,4,6.4 7,5,6.4', S.rape);
          k.dots('-17,-8,2.6 -3,-19,3 10,-9,2.6 -9,2,2.6 5,3,2.6', S.rapeLit);
        });
      }
    },
    fall: petals(16, 8, 480, 180, 1050, 380),
    ...guard,
  };

  // ---- A telephone laid by ----

  const phone = but(MANNERS, 'hindWing', 'body', 'shell', 'head', 'legs', 'wing', 'wingVeins');

  const MANNERS_CRICKET: Drawing = {
    // The stone stays as it is: the dye would turn the dark at the phone's foot red.
    ...dyeing(phone, dyes.maples, 'wall', 'twigs', 'leaves', 'veins', 'nearLeaves', 'shade', 'sunlit', 'wood'),
    fallen: (k, g) => {
      for (const [x, y, turn, s, tone] of [[1010, 972, 1.1, 1.1, 0], [820, 986, -0.7, 0.9, 1], [700, 944, 2.1, 0.7, 2], [1118, 1000, 2.6, 0.9, 1], [930, 1006, 0.3, 0.8, 2]] as const) mapleLeaf(k, g, x, y, turn, s, tone);
    },
    // A bell cricket with its wings up, singing at the glass.
    cricket: (k, g) => place(g, 1078, 884, -0.2, 1.12, () => {
      k.glow(-6, 70, 120, S.cricket + '70', 0.16, 0.2);
      k.ink('30,38 54,40 72,62 92,84 104,86;10,44 30,52 30,70 42,74;-18,46 -26,58 -44,58 -56,58', S.cricket, 6);
      // The hind legs, folded to spring.
      k.ink('-20,40 -48,18 -84,-8;-34,36 -66,18 -100,4', S.cricket, 13);
      k.ink('-82,-10 -94,14 -112,42 -124,44;-98,2 -112,24 -130,38 -142,40', S.cricket, 5);
      const BODY = '60,10 52,-8 30,-16 0,-14 -36,0 -62,24 -70,40 -40,48 0,50 36,44 56,30';
      k.wash(BODY, k.linear(0, -14, 0, 50, S.cricketLit, S.cricket, S.cricket), S.birdLine, 2);
      k.ink('44,-6 34,-10 22,-8;-20,14 -26,28 -22,42;-38,18 -44,30 -40,42', S.cricketLit, 3);
      k.wash('56,-10 76,-8 86,6 80,24 64,30 54,18', k.linear(0, -10, 0, 30, S.cricketLit, S.cricket), S.birdLine, 2);
      k.dots('72,4,6', S.birdLine);
      k.dots('70,2,2', S.feeler);
      for (const [turn, tone] of [[0.16, S.wing + 'b8'], [-0.14, S.wing + 'e8']] as const) place(g, 26, -8, turn, 1, () => {
        const WING = '0,0! 16,-44 4,-92 -38,-124 -84,-116 -104,-78 -92,-36 -48,-6';
        k.wash(WING, tone, S.wingVein, 2.2);
        k.ink('0,-4 -18,-54 -48,-104;-4,-4 -40,-42 -88,-82;-8,-2 -50,-24 -94,-46;-14,-46 -40,-54 -60,-88;-30,-30 -46,-46 -78,-56;4,-60 -18,-72 -34,-112;-22,-64 -44,-76 -60,-112', S.wingVein, 2.2);
        k.ink('-6,-20 -2,-54 -22,-96', S.feeler, 5);
      });
      k.ink('80,-4 150,-54 190,-150 184,-236;76,-8 120,-84 122,-190 88,-276', S.wingVein, 3.6);
      k.ink('80,-4 150,-54 190,-150 184,-236;76,-8 120,-84 122,-190 88,-276', S.feeler, 1.8);
    }),
  };

  /** A small round bird on a twig, looking at the glass: its own colours. */
  const bird = (k: Kit, tones: { body: string; shade: string; back: string; dark: string; line: string; cheek: string }, round: number): void => {
    const TAIL = '-52,22! -112,64 -164,86! -158,104! -100,90 -44,58!';
    k.wash(TAIL, tones.dark, tones.line, 2);
    k.ink('-60,38 -104,72 -152,94', tones.back, 4);
    const BODY = `64,-34 50,-62 18,-${72 + round} -18,-${58 + round} -50,-26 -62,10 -50,46 -18,${62 + round} 20,${60 + round} 52,38 68,4`;
    k.wash(BODY, tones.body, tones.line, 2.2);
    k.within(BODY, () => {
      k.glow(-10, 70, 90, tones.shade);
      k.wash('-70,-40 -30,-84 10,-92 -2,-52 -18,-16 -30,26 -54,58 -84,30', tones.back);
      k.glow(34, 2, 30, tones.cheek + 'a0');
    });
    k.wash('-22,-22! 2,-10 2,18 -24,42 -66,62! -58,26 -44,-6', tones.dark, tones.line, 1.8);
    k.ink('-16,-8 -22,18 -52,46;-6,2 -14,24 -38,42', tones.back, 3.4);
    k.dots('42,-34,7.4', tones.line);
    k.dots('44.6,-37,2.4', S.birdShade);
    k.wash('62,-32! 82,-24! 63,-18!', tones.line, tones.line, 1);
    k.ink('0,64 2,80 -4,92;20,62 24,80 18,92', tones.line, 4.4);
  };
  const perch: Part = (k) => {
    k.wash('938,738! 990,722 1060,704 1142,690! 1142,708! 1062,726 992,740 942,748!', k.linear(0, 690, 0, 760, S.barkLit, S.bark, S.barkDark), S.barkDark, 1.8);
    k.wash('1000,722! 980,690 966,668! 974,664! 992,686 1018,718!', S.bark, S.barkDark, 1.6);
  };

  /** What hangs over the phone in winter: one bare bough, snow along the top of it. */
  const bareBough: Part = (k) => {
    const wood = (line: string, wide: number): void => {
      k.ink(line, S.barkDark, wide);
      k.ink(line, S.bark, wide * 0.62);
    };
    wood('1340,42 1260,12 1180,4;1190,68 1130,64 1060,38;1090,112 1076,160 1030,206', 9);
    wood('1560,34 1440,50 1320,42 1190,68 1090,112 990,128', 16);
    cap(k, '1196,58 1250,40 1320,30 1440,38 1560,22', 15);
    cap(k, '1000,122 1046,112 1090,100 1140,78 1180,62', 13);
    cap(k, '1062,34 1096,42 1130,56 1160,58', 9);
  };

  const MANNERS_SNOW: Drawing = {
    ...dyeing(dyeing(put(but(phone, 'leaves', 'veins', 'sunlit', 'nearLeaves'), { twigs: bareBough }), dyes.coldSky, 'sky'), dyes.snowWoods, 'wall', 'shade', 'wood', 'stone', 'ground'),
    reflected: (k) => {
      // Bare boughs and snow in the glass.
      k.within('1186,74! 1496,58! 1504,938! 1180,930!', () => {
        k.ink('1180,470 1290,380 1400,250 1510,190;1290,380 1330,300 1320,210;1380,272 1450,300 1510,290;1230,430 1250,350 1220,280', S.barkDark, 13);
        k.ink('1180,462 1290,372 1400,242 1510,182;1290,372 1328,294 1318,206;1380,264 1450,292 1510,282', S.snow, 6);
      });
    },
    drift: (k) => {
      const DRIFT = '380,1040! 440,1006 580,984 720,990 880,962 1010,968 1120,926 1230,936 1350,916 1470,930 1560,914! 1560,1040!';
      k.wash(DRIFT, k.linear(0, 916, 0, 1030, S.snow, S.snow, S.snowShade), S.snowDeep, 1.6);
      k.within(DRIFT, () => {
        k.glow(1090, 1010, 260, S.snowShade + 'd0', 0.22);
        k.glow(700, 1030, 240, S.snowShade + 'a0', 0.16);
        k.ink('900,990 1000,996 1110,970;1180,962 1290,966 1400,950', S.snowShade, 5);
      });
    },
    flakes: (k) => k.dots('700,90,5 820,210,7 600,260,4 900,60,4 1040,160,6 760,360,5 960,330,4 1090,400,6 860,470,7 660,500,4 500,120,5 560,420,6 1010,560,5 900,610,4 720,700,6 1100,250,4', S.snowShade),
    perch,
    cushion: (k) => cap(k, '944,732 972,722 1010,712 1060,698 1126,684', 18),
    bird: (k, g) => place(g, 1058, 612, -0.06, 0.96, () => bird(k, { body: S.bird, shade: S.birdShade, back: S.birdPink, dark: S.birdBack, line: S.birdLine, cheek: S.birdShade }, 8)),
  };

  const MANNERS_WARBLER: Drawing = {
    ...dyeing(but(phone, 'leaves', 'veins', 'nearLeaves'), dyes.bloom, 'wall', 'shade', 'sunlit', 'wood'),
    boughs: (k, g) => {
      k.ink('1180,14 1060,60 960,140 880,250;1060,62 1000,40 930,44;960,140 1040,180 1090,250', S.barkDark, 13);
      k.ink('1180,12 1060,57 960,136 880,246;1060,58 1000,37 930,42;960,138 1040,177 1088,246', S.barkLit, 6);
      for (const [x, y, s, turn] of [[1120, 44, 1.7, 0.2], [1020, 96, 1.9, 0.7], [930, 46, 1.5, 0.1], [962, 166, 1.8, 0.4], [886, 248, 1.6, 0.9], [1086, 250, 1.6, 0.3], [1040, 176, 1.3, 0.6], [1080, 120, 1.2, 0]] as const) blossom(k, g, x, y, s, S.petal, S.petalShade, S.petalDeep, turn);
      k.dots('916,206,9 1002,42,8 1066,212,9 900,90,8', S.petalShade);
    },
    perch,
    buds: (k, g) => {
      for (const [x, y, s, turn] of [[968, 664, 1.4, 0.2], [946, 742, 1.2, 0.5], [1004, 726, 1, 0.8]] as const) blossom(k, g, x, y, s, S.petal, S.petalShade, S.petalDeep, turn);
    },
    bird: (k, g) => place(g, 1062, 616, -0.1, 0.92, () => {
      bird(k, { body: S.warblerLit, shade: S.warbler, back: S.warbler, dark: S.warblerDark, line: S.warblerLine, cheek: S.feeler }, 0);
      k.ink('30,-50 44,-48 60,-44', S.feeler, 4);
    }),
    fall: petals(9, 3, 560, 260, 560, 660),
  };

  // ---- The bath out of doors ----

  const gone = ['hydrangea', 'leaves', 'branch'] as const;
  /** All that is green round the bath. */
  const GREEN = ['slope', 'wood', 'thicket', 'bush', 'shoots', 'plants', 'garden'] as const;
  const BATH_MAPLES: Drawing = {
    ...dyeing(but(ONSEN, 'hydrangea'), dyes.maples, ...GREEN, 'leaves'),
    afloat: (k, g) => {
      for (const [x, y, turn, s, tone] of [[350, 850, 0.6, 0.8, 0], [1352, 742, 2.2, 0.7, 1], [1130, 690, -0.8, 0.55, 2], [380, 690, 1.4, 0.6, 1], [1330, 860, 0.2, 0.8, 0]] as const) {
        g.save();
        g.translate(x, y);
        g.scale(1, 0.55);
        mapleLeaf(k, g, 0, 0, turn, s * 1.3, tone);
        g.restore();
      }
    },
  };
  const BATH_SNOW: Drawing = {
    ...dyeing(dyeing(but(ONSEN, ...gone), dyes.duskSnow, 'sky', 'clouds', 'mist', 'sun', 'sunset'), dyes.nightSnow, 'hills', ...GREEN),
    drifts: (k) => {
      for (const line of ['20,604 60,590 110,592 150,606', '172,604 220,592 268,596 290,606', '300,600 352,588 420,586 470,592 520,606', '622,604 670,592 720,596 744,606', '752,604 800,594 842,606', '862,604 900,594 942,606', '1048,606 1092,590 1142,596', '1200,604 1262,590 1310,606', '1180,596 1240,586 1296,596']) cap(k, line, 15);
      cap(k, '-10,590 30,578 72,588 100,604', 16);
      cap(k, '456,980 500,962 560,964 604,982', 16);
      cap(k, '1326,940 1380,916 1440,910 1540,922', 22);
      // On the inn's roofs, and the lantern's.
      cap(k, '1216,484 1262,476 1330,472 1400,474 1428,482', 14);
      cap(k, '1206,556 1260,546 1330,546 1380,552', 12);
      cap(k, '1414,572 1448,560 1484,570', 10);
    },
    pine: (k) => {
      k.ink('1550,40 1440,90 1330,104 1240,150;1440,90 1400,160 1410,230;1340,104 1300,60 1230,50', S.barkDark, 16);
      const needles = [[], []] as [string[], string[]];
      for (const [x, y, r] of [[1240, 150, 62], [1230, 54, 58], [1330, 104, 66], [1410, 228, 62], [1400, 150, 60], [1470, 78, 70], [1500, 190, 64], [1526, 20, 60]] as const) for (let i = 0; i < 26; i++) {
        const turn = -2.9 + (i / 25) * 2.9 + ((i * 13) % 7) * 0.03;
        const long = r * (0.72 + ((i * 7) % 5) * 0.08);
        needles[i % 2]!.push(`${x},${y} ${(x + Math.cos(turn) * long * 0.5).toFixed(0)},${(y + Math.sin(turn) * long * 0.5 + 3).toFixed(0)} ${(x + Math.cos(turn) * long).toFixed(0)},${(y + Math.sin(turn) * long).toFixed(0)}`);
      }
      k.ink(needles[0].join(';'), S.pineDark, 5);
      k.ink(needles[1].join(';'), S.pineLit, 4);
      for (const line of ['1182,128 1210,106 1250,102 1290,128', '1176,30 1210,8 1256,8 1284,34', '1276,78 1310,52 1356,54 1390,82', '1356,204 1390,180 1436,182 1464,208', '1414,48 1450,20 1496,22 1530,50', '1450,164 1486,138 1530,142 1550,166']) cap(k, line, 20);
    },
    snow: snowfall(170, 41),
  };
  const BATH_BLOSSOM: Drawing = {
    ...dyeing(but(ONSEN, ...gone), dyes.fresh, ...GREEN),
    trees: (k) => bloom(k, '1090,566,26 1126,552,32 1166,560,28 1440,452,38 1486,470,42 1530,440,40 1500,520,34 60,520,40 110,546,30 20,548,36', [S.petalDeep, S.petalNight, S.petal], 8, 9),
    lantern: ONSEN.lantern!,
    bough: (k, g) => {
      k.ink('1560,20 1440,60 1310,76 1180,140;1440,60 1390,140 1400,220;1310,76 1230,50 1150,60;1520,34 1510,140 1530,240', S.barkDark, 20);
      k.ink('1560,14 1440,54 1310,71 1180,136;1440,56 1386,138 1397,216;1310,72 1230,46 1150,57', S.barkLit, 8);
      bloom(k, '1190,138,42 1160,62,38 1250,60,46 1322,96,50 1400,216,44 1396,140,46 1450,58,56 1530,40,54 1526,232,46 1510,130,54 1290,30,40 1380,20,48', [S.petalDeep, S.petalShade, S.petal], 14, 14);
      for (const [x, y, s, turn] of [[1176, 146, 1.1, 0.2], [1252, 66, 1.3, 0.6], [1330, 104, 1.3, 0.1], [1402, 226, 1.3, 0.5], [1452, 72, 1.5, 0.3], [1506, 150, 1.4, 0.8], [1524, 246, 1.2, 0.1]] as const) blossom(k, g, x, y, s, S.petalLit, S.petalShade, S.petalDeep, turn);
    },
    fall: petals(30, 17, 200, 160, 1300, 420),
    afloat: (k) => {
      const on: string[] = [];
      for (let i = 0; i < 38; i++) on.push(blob(150 + ((i * 211) % 1180), 690 + ((i * 83) % 250), 7 + (i % 3) * 2, 3.4, ((i * 5) % 7) * 0.2 - 0.6));
      k.wash(on.join(';'), S.petal, S.petalDeep, 1);
    },
  };

  // ---- A bottle against the sky ----

  /** The back of her head, which the straw hat's brim hid. */
  const crown: Part = (k) => {
    const hair = cssInks(POSTER_FIGURES.ramune.hair);
    k.wash('1076,540 1096,470 1200,436 1320,462 1404,530 1440,612 1452,700 1470,790! 1330,760! 1180,600', k.linear(1200, 440, 1440, 760, hair.deep, hair.dark, hair.ink), hair.ink, 1.6);
    k.locks('1330,500,3 1384,580,9 1414,660,10 1436,742,3; 1290,520,3 1350,600,9 1392,680,9 1420,760,0; 1372,520,3 1420,600,6 1440,680,6 1462,760,0', [hair.dark, hair.body], hair.soft, -1);
  };
  const drinker: Drawing = { crown, ...but(RAMUNE, 'sky', 'hatUnder', 'hat') };
  /** The blouse of a cold day: what is its short sleeve's hem, and the arm in it, in summer is cloth down to the elbow, out of the sheet. */
  const longSleeved = (blouse: Part, body: string, shade: string, line: string): Part => (k, g) => {
    blouse(k, g);
    const UPPER = '972,922! 950,953 926,988 908,1012 896,1040! 1096,1040! 1096,1010 1086,972 1040,970 1000,955';
    k.within(UPPER, () => {
      k.wash(UPPER, body);
      // Its folds run on from those of the shoulder towards the elbow.
      k.wash('1092,966! 1080,996 1066,1020 1056,1046! 1100,1046!;985,958! 974,990 958,1018 948,1046! 966,1046! 980,1016 992,986;1040,984! 1028,1006 1020,1026 1016,1046! 1032,1046! 1040,1016', shade);
      k.ink('1030,975 1004,996 984,1046;962,950 950,984 930,1016 924,1046;1086,972 1094,1010 1092,1046;1078,984 1060,1014 1052,1046', line, 1.6);
    });
    k.ink('974,920 950,953 926,988 908,1012 896,1040', line, 1.6);
  };
  /** Her sleeve down to the wrist, in the cloth of her blouse. */
  const cuff = (body: string, shade: string, line: string): Part => (k) => {
    const SLEEVE = '800,1040! 808,990 820,950 832,918! 862,930 892,930 912,918! 918,960 914,1004 909,1040!';
    k.wash(SLEEVE, body, line, 1.8);
    k.within(SLEEVE, () => {
      k.wash('884,920! 924,910! 924,1040! 864,1040! 880,980', shade);
      k.ink('830,944 866,956 914,944;836,970 860,1000 850,1040', shade, 4);
    });
    const CUFF = '828,918! 836,896 870,902 906,894 916,920! 890,934 856,934';
    k.wash(CUFF, body, line, 1.8);
    k.within(CUFF, () => k.ink('842,900 840,914 842,930;854,902 853,916 856,932;868,903 868,918 870,934;882,902 883,916 884,932;896,898 898,912 898,928', shade, 3));
  };
  /** A beret to one side of her head, over the hair. */
  const beret = (body: string, lit: string, dark: string, line: string): Part => (k) => {
    const BERET = '1078,520! 1070,476 1092,430 1150,396 1230,384 1310,396 1374,432 1404,486 1400,540 1376,566! 1310,520 1220,494 1140,500';
    k.wash(BERET, body, line, 2);
    k.within(BERET, () => {
      k.wash('1330,380! 1420,420! 1420,580! 1370,580! 1300,520 1330,470 1340,420', dark);
      k.glow(1180, 420, 90, lit, 0.6, -0.2);
      k.ink('1092,470 1120,430 1180,408;1230,400 1300,420 1350,466;1160,486 1230,470 1310,494', dark, 3);
    });
    k.wash('1078,520! 1138,497 1222,492 1312,518 1378,566! 1366,584! 1304,536 1220,512 1142,516 1088,538!', dark, line, 2);
    k.wash('1222,386! 1216,366 1230,360! 1240,384!', dark, line, 1.8);
  };
  /** A knitted cap with a bobble. */
  const bobbleCap: Part = (k) => {
    const CAP = '1076,514! 1084,450 1120,402 1180,374 1250,370 1320,392 1372,438 1398,504 1396,560! 1300,530 1180,500';
    k.wash(CAP, S.knitRed, S.knitRedDark, 2);
    k.within(CAP, () => {
      k.wash('1320,370! 1420,400! 1420,580! 1330,580! 1350,480', S.knitRedDark + 'b0');
      for (let i = 0; i < 9; i++) k.ink(`${1096 + i * 34},${500 + i * 7} ${1118 + i * 26},${440 - Math.sin(i / 2.6) * 20} ${1180 + i * 12},378`, i % 2 ? S.knitRedLit : S.knitRedDark, 3.4);
      k.ink('1080,462 1170,440 1290,462 1400,520', S.knit, 15);
    });
    k.wash('1064,530! 1068,492 1150,470 1240,478 1330,508 1404,554! 1396,598! 1318,554 1226,524 1146,514 1086,530', S.knit, S.knitLine, 2);
    k.ink('1090,494 1092,508 1094,522;1118,482 1120,498 1122,514;1148,476 1148,492 1150,508;1180,476 1180,492 1180,510;1212,478 1210,496 1210,514;1244,484 1240,502 1238,520;1276,492 1272,510 1268,528;1308,502 1302,520 1298,538;1340,516 1332,534 1326,552;1370,534 1362,552 1356,570', S.knitShade, 5);
    k.cloud(blob(1238, 352, 48, 42), [S.knitLine, S.knitShade, S.knit], 13, 5, 5);
  };
  /** Wool wound about her neck. */
  const muffler = (shape: string, ribs: string, shaded: string, [body, shade, line]: readonly [string, string, string]): Part => (k) => knitted(k, shape, [body, shade, line], ribs, shaded);

  const bottleOf = (dye: Dye): Part => dyed(RAMUNE.bottle!, dye);
  /** The fingertip and the glass behind it share a part: only the glass takes the dye. */
  const holding = (dye: Dye): Part => dyed(RAMUNE.hand!, dye);

  const CIDER_APPLE: Drawing = {
    sky: sky(skies.autumnBlue, 1024),
    clouds: shoals(840, 70, 740, 9, skies.autumnCloud),
    leaves: (k, g) => {
      for (const [x, y, turn, s, tone] of [[820, 380, 0.6, 1.5, 0], [960, 250, -0.9, 1.1, 1], [1450, 250, 2, 1.5, 1], [1110, 120, 0.2, 1.2, 0], [700, 250, 2.6, 0.9, 2], [1330, 90, 1.1, 1, 2], [620, 420, 1.2, 0.8, 1]] as const) mapleLeaf(k, g, x, y, turn, s, tone);
    },
    ...put(after(after(drinker, 'fringe', { beret: beret(S.felt, S.feltLit, S.feltDark, S.feltLine) }), 'hand', { cuff: cuff(css(dyes.camel[0][5]), css(dyes.camel[0][4]), css(dyes.camel[0][2])) }), { blouse: longSleeved(dyed(RAMUNE.blouse!, dyes.camel), css(dyes.camel[0][5]), css(dyes.camel[0][4]), css(dyes.camel[0][2])), bottle: bottleOf(dyes.apple), hand: holding(dyes.apple) }),
  };
  const CIDER_CITRON: Drawing = {
    sky: sky(skies.winterBlue, 1024),
    clouds: (k) => k.wisps('900,180,260 1300,90,230 700,420,180 1360,380,200', css(skies.winterCloud), -0.06, 6),
    snow: snowfall(190, 51),
    ...put(
      after(after(drinker, 'fringe', { cap: bobbleCap }), 'hand', { cuff: cuff(S.knit, S.knitShade, S.knitLine) }),
      { blouse: longSleeved(dyed(RAMUNE.blouse!, dyes.creamKnit), S.knit, S.knitShade, S.knitLine), bottle: bottleOf(dyes.citron), hand: holding(dyes.citron) },
    ),
  };
  const CIDER_CHERRY: Drawing = {
    sky: sky(skies.springBlue, 1024),
    clouds: (k) => k.cloud(`${blob(980, 420, 130, 34)};${blob(1070, 396, 80, 40)};${blob(740, 150, 90, 22)};${blob(800, 134, 50, 26)}`, [css(skies.springCloud) + '70', css(skies.springCloud)], 16, 5, 8),
    boughs: (k, g) => {
      k.ink('1560,-10 1400,80 1220,120 1040,110 900,160;1400,80 1330,180 1230,240;1220,120 1130,60 1020,20;1560,180 1470,230 1440,330', S.barkDark, 22);
      k.ink('1560,-18 1400,72 1220,113 1040,104 900,154;1400,74 1326,176 1228,236', S.barkLit, 9);
      bloom(k, '900,158,46 980,112,56 1020,26,58 1080,130,58 1150,64,62 1230,124,66 1236,232,48 1320,178,60 1320,50,70 1410,90,74 1500,40,76 1480,170,66 1446,320,46 1526,260,60 1120,0,50', DAY_BLOOM, 19, 17);
      for (const [x, y, s, turn] of [[900, 166, 1.5, 0.3], [992, 108, 1.7, 0.1], [1090, 138, 1.6, 0.7], [1224, 126, 1.8, 0.2], [1326, 184, 1.7, 0.5], [1420, 104, 1.9, 0.1], [1482, 190, 1.7, 0.6], [1446, 326, 1.4, 0.2], [1150, 54, 1.6, 0.9], [1030, 30, 1.4, 0.4]] as const) blossom(k, g, x, y, s, S.petalLit, S.petalShade, S.petalDeep, turn);
    },
    fall: petals(30, 23, 560, 200, 900, 700),
    ...put(after(after(drinker, 'fringe', { beret: beret(S.rose, S.roseLit, S.roseDark, S.roseLine) }), 'hand', { cuff: cuff(css(dyes.rosePale[0][6]), css(dyes.rosePale[0][5]), css(dyes.rosePale[0][3])) }), { blouse: longSleeved(dyed(RAMUNE.blouse!, dyes.rosePale), css(dyes.rosePale[0][6]), css(dyes.rosePale[0][5]), css(dyes.rosePale[0][3])), bottle: bottleOf(dyes.cherry), hand: holding(dyes.cherry) }),
  };

  // ---- The road by the sea ----

  const learner = from(DRIVING_SCHOOL, 'shirt');
  const road = (land: Dye, sea: Dye, hills = land): Drawing => ({
    sea: dyed(DRIVING_SCHOOL.sea!, sea), hills: dyed(DRIVING_SCHOOL.hills!, hills), field: dyed(DRIVING_SCHOOL.field!, land), grass: dyed(DRIVING_SCHOOL.grass!, land),
    road: dyed(DRIVING_SCHOOL.road!, land), car: DRIVING_SCHOOL.car!, verge: dyed(DRIVING_SCHOOL.verge!, land),
  });
  const driver = (dye: Dye): Drawing => put(learner, { shirt: dyed(DRIVING_SCHOOL.shirt!, dye), hand: dyed(DRIVING_SCHOOL.hand!, dye) });
  const WOUND = '1146,820! 1160,782 1196,762 1260,790 1320,786 1372,752 1404,764 1412,800! 1384,846 1310,876 1240,872 1176,852';

  const DRIVING_AUTUMN: Drawing = {
    sky: sky(skies.autumn, 580),
    clouds: shoals(760, 60, 780, 7, skies.autumnCloud),
    ...road(dyes.harvest, dyes.autumnSea),
    reeds: (k) => {
      for (const [x, lean, tall] of [[900, -0.14, 330], [846, 0.1, 270], [1500, 0.06, 420], [1444, -0.1, 360]] as const) pampas(k, x, 1030, lean, tall);
    },
    ...driver(dyes.ochreJacket),
  };
  const DRIVING_WINTER: Drawing = {
    sky: sky(skies.winter, 580),
    clouds: (k) => k.wisps('240,330,200 800,120,200 1240,220,180 620,420,150', css(skies.winterCloud), 0, 5),
    ...road(dyes.snow, dyes.coldSea, dyes.snowWoods),
    snow: snowfall(150, 61),
    ...after(driver(dyes.redCoat), 'neck', {
      muffler: muffler(WOUND, '1170,800 1230,830 1310,832 1390,790;1160,830 1230,852 1310,854 1380,822;1190,774 1240,800 1310,804 1384,768', '1300,870! 1420,830! 1420,740! 1360,780 1340,840', [S.knit, S.knitShade, S.knitLine]),
    }),
  };
  const DRIVING_SPRING: Drawing = {
    sky: sky(skies.spring, 580),
    clouds: (k) => k.cloud(`${blob(190, 330, 110, 26)};${blob(270, 308, 70, 32)};${blob(860, 190, 90, 18)};${blob(1420, 90, 110, 24)}`, [css(skies.springCloud) + '80', css(skies.springCloud)], 14, 2, 6),
    ...road(dyes.fresh, dyes.autumnSea),
    cherries: (k) => {
      k.ink('766,668 762,600 742,540;763,606 800,560 826,530;764,620 720,576 696,556', S.barkDark, 17);
      bloom(k, '668,560,40 700,510,52 760,470,62 826,490,56 866,540,44 800,540,48 736,552,44', DAY_BLOOM, 27, 12);
    },
    fall: petals(24, 29, 560, 120, 960, 760),
    ...driver(dyes.sageJacket),
  };

  // ---- A book by the window ----

  const reader = from(PAPERBACKS, 'window');
  const seat = (drawing: Drawing, dye: Dye): Drawing => put(drawing, { blouse: dyed(PAPERBACKS.blouse!, dye) });
  const seaside = (dye: Dye): Drawing => ({ sky: dyed(PAPERBACKS.sky!, dye), sea: dyed(PAPERBACKS.sea!, dye), lighthouse: dyed(PAPERBACKS.lighthouse!, dye) });

  const READER_MOON: Drawing = {
    ...but(PAPERBACKS, ...Object.keys(reader)),
    moon: moon(1180, 330, 104),
    clouds: bands('1290,396,250 1040,352,190', S.petal),
    geese: (k) => k.ink('720,232 742,214 762,226;762,226 780,210 804,222;800,270 820,254 838,264;838,264 854,250 876,262;878,312 896,298 912,307;912,307 926,295 946,306;700,300 716,288 730,296;730,296 742,286 758,295', S.cloud, 5),
    ...seat(reader, dyes.brick),
  };
  const READER_SNOW: Drawing = {
    ...seaside(dyes.duskPale),
    snow: snowfall(210, 71, 960),
    ...after(seat(reader, dyes.creamKnit), 'window', { sill: (k) => k.within('0,0! 1536,0! 1536,1024! 0,1024!', () => cap(k, '640,932 800,922 980,928 1160,920 1340,928 1550,922 1600,940', 22)) }),
  };
  const READER_BLOSSOM: Drawing = {
    ...seaside(dyes.duskSpring),
    // A bough across the window's corner, in the pane as the sea is: its wood shows between the flowers.
    bough: (k, g) => k.within('0,0! 1536,0! 1536,1024! 0,1024!', () => {
      for (const [line, wide] of [['1570,236 1470,262 1380,312 1290,330 1180,388', 17], ['1380,312 1320,272 1250,262 1196,276', 10], ['1470,262 1452,330 1470,392 1440,436', 10], ['1290,330 1262,372 1262,410', 7]] as const) {
        k.ink(line, S.barkDark, wide);
        k.ink(line, S.bark, wide * 0.5);
      }
      bloom(k, '1180,388,24 1196,274,22 1262,252,26 1318,318,26 1262,412,20 1436,436,26 1462,372,22 1420,262,28 1516,226,38', DAY_BLOOM, 33, 9);
      for (const [x, y, s, turn] of [[1176, 388, 1.2, 0.3], [1318, 316, 1.3, 0.1], [1252, 254, 1.2, 0.5], [1196, 280, 0.9, 0.9], [1416, 262, 1.4, 0.8], [1510, 240, 1.5, 0.2], [1440, 434, 1.2, 0.6], [1464, 364, 0.9, 0.4], [1262, 412, 0.9, 0.7]] as const) blossom(k, g, x, y, s, S.petalLit, S.petalShade, S.petalDeep, turn);
      k.dots('1228,352,7 1350,272,6 1480,312,7 1396,318,6 1300,262,5', S.petalDeep);
    }),
    fall: petals(26, 37, 660, 240, 860, 660),
    ...seat(reader, dyes.mint),
  };

  // ---- The shore ----

  const shoreGirl = from(BEACH, 'backHair');
  /** Her shirt with the sleeve of a cold day: cloth where the summer's ends above the elbow. */
  const warmShirt = (shirt: Part, body: string, shade: string, line: string): Part => (k, g) => {
    shirt(k, g);
    const UPPER = '985,884! 968,922 952,952 930,988 916,1014 910,1030! 1096,1030! 1096,1000 1080,966 1040,944 1010,920';
    k.within(UPPER, () => {
      k.wash(UPPER, body);
      k.wash('1096,960! 1082,992 1066,1016 1056,1030! 1100,1030!;1000,930! 992,968 972,1006 962,1030! 984,1030! 1000,1004 1008,966;1046,966! 1034,992 1024,1012 1020,1030! 1036,1030! 1046,1004', shade);
      k.ink('1046,958 1016,988 1002,1030;970,936 960,974 940,1008 934,1030;1080,962 1094,996 1094,1030;1082,980 1066,1008 1058,1030', line, 1.7);
    });
    k.ink('985,883 968,922 952,952 930,988 916,1014 910,1030', line, 1.7);
  };
  const sleeve = (body: string, shade: string, line: string): Part => (k) => {
    const SLEEVE = '806,1034! 820,990 838,950 850,916! 880,930 912,930 938,920! 936,970 928,1010 924,1034!';
    k.wash(SLEEVE, body, line, 1.8);
    k.within(SLEEVE, () => {
      k.wash('900,920! 946,910! 946,1034! 874,1034! 894,980', shade);
      k.ink('846,942 880,956 934,944;846,976 868,1004 860,1034', shade, 4);
    });
    k.wash('844,918! 852,896 888,902 932,896 944,920! 908,934 870,934', body, line, 1.8);
    k.ink('858,900 856,914 858,930;872,902 871,916 873,932;888,902 888,918 889,934;903,900 905,914 905,932;918,898 921,912 921,928;932,898 935,910 934,922', shade, 3);
  };
  /** A fisherman's great flag on its pole, and what is dyed on it. */
  const flag = (sign: (k: Kit) => void): Part => (k) => {
    k.wash('1484,20! 1500,20! 1508,1030! 1490,1030!', k.linear(1484, 0, 1506, 0, S.pole, S.pole, S.poleDark), S.line, 1.8);
    const FLAG = '1488,44! 1380,62 1270,40 1150,70 1060,58! 1052,160 1066,260 1054,356! 1150,372 1270,338 1390,360 1490,342!';
    k.wash(FLAG, S.flagWhite, S.line, 2.2);
    k.within(FLAG, () => {
      k.wash('1040,30! 1500,20! 1500,104! 1380,118 1270,98 1150,126 1040,112!', S.flagRed);
      k.wash('1040,300! 1100,290 1150,312 1200,288 1260,306 1310,280 1370,304 1420,282 1500,296! 1500,390! 1040,390!', S.flagBlue);
      k.ink('1060,330 1110,312 1150,332 1200,310 1260,328 1310,304 1370,326 1420,306 1490,318', S.flagWhite, 7);
      sign(k);
      k.glow(1250, 200, 90, S.line + '22', 1.9);
      k.glow(1420, 220, 80, S.line + '22', 2);
    });
  };

  const SHORE_AUTUMN: Drawing = {
    sky: sky(skies.autumn, 470),
    clouds: shoals(620, 130, 480, 7, skies.autumnCloud),
    hill: dyed(BEACH.hill!, dyes.maples),
    sea: dyed(BEACH.sea!, dyes.autumnSea),
    sand: BEACH.sand!,
    flag: flag((k) => {
      // Two sauries, slender and long in the jaw, their fins far back.
      for (const [x, y] of [[1096, 172], [1068, 240]] as const) {
        const at = (line: string): string => line.replace(/(-?[\d.]+),(-?[\d.]+)/g, (_, dx: string, dy: string) => `${x + Number(dx)},${y + Number(dy)}`);
        k.wash(at('236,-19! 250,-34 268,-33! 272,-15!;238,19! 250,34 268,32! 272,13!'), S.fishDark, S.flagDeep, 2);
        const FISH = at('0,7! 40,-9 96,-21 168,-25 240,-20 296,-7! 334,-32! 325,0! 334,32! 296,8! 240,20 168,25 96,23 40,15');
        k.wash(FISH, S.flagWhite, S.flagDeep, 2.6);
        k.within(FISH, () => {
          k.wash(at('-4,4! 40,2 120,-3 220,-4 300,-1! 340,-40! 200,-40! 0,-30!'), S.fishDark);
          k.wash(at('-4,10! 40,5 120,1 220,0 300,2! 300,-1! 220,-4 120,-3 40,2 -4,4!'), S.fish);
          k.ink(at('60,-16 70,2 62,20'), S.flagDeep, 3.4);
        });
        k.dots(at('0,7,4.4'), S.flagGold);
        k.dots(at('42,0,6.4'), S.flagWhite);
        k.dots(at('42,0,3.6'), S.flagDeep);
      }
    }),
    ...put(after(shoreGirl, 'hand', { cuff: sleeve(css(dyes.yellowRust[0][5]), css(dyes.yellowRust[0][4]), css(dyes.yellowRust[0][2])) }), { shirt: warmShirt(dyed(BEACH.shirt!, dyes.yellowRust), css(dyes.yellowRust[0][5]), css(dyes.yellowRust[0][4]), css(dyes.yellowRust[0][2])) }),
  };
  const SHORE_WINTER: Drawing = {
    sky: sky(skies.winter, 470),
    clouds: (k) => k.wisps('300,110,200 760,210,190 560,330,160', css(skies.winterCloud), 0, 3),
    hill: dyed(BEACH.hill!, dyes.snow),
    sea: dyed(BEACH.sea!, dyes.coldSea),
    sand: dyed(BEACH.sand!, dyes.snowSand),
    flag: flag((k) => {
      k.ink('1180,226 1130,236 1108,262;1184,240 1150,258 1140,284;1320,226 1370,236 1392,262;1316,240 1350,258 1360,284;1188,206 1140,190 1120,160;1312,206 1360,190 1380,160', S.crabDark, 15);
      k.wash('1122,166! 1096,150 1094,118 1112,108! 1116,134! 1134,112! 1146,132 1138,160;1378,166! 1404,150 1406,118 1388,108! 1384,134! 1366,112! 1354,132 1362,160', S.crab, S.crabDark, 3);
      const SHELL = '1250,160 1200,168 1170,196 1172,232 1204,258 1250,264 1296,258 1328,232 1330,196 1300,168';
      k.wash(SHELL, k.linear(0, 160, 0, 264, S.crabLit, S.crab, S.crabDark), S.crabDark, 3);
      k.ink('1206,214 1230,222 1250,216 1270,222 1294,214;1230,222 1236,236 1230,250;1270,222 1264,236 1270,250', S.crabDark, 5);
      k.dots('1228,166,8 1272,166,8', S.flagDeep);
    }),
    snow: snowfall(150, 81),
    ...put(
      after(after(shoreGirl, 'shirt', {
        muffler: muffler('1128,850! 1140,818 1180,812 1240,846 1310,856 1370,826 1404,840 1410,880! 1370,922 1290,936 1210,920 1150,890', '1150,840 1230,886 1310,892 1396,856;1150,866 1230,908 1310,914 1380,888', '1290,940! 1420,900! 1420,810! 1370,850 1330,900', [S.knitRed, S.knitRedDark, S.knitRedDark]),
      }), 'hand', { cuff: sleeve(css(dyes.yellowNavy[0][5]), css(dyes.yellowNavy[0][4]), css(dyes.yellowNavy[0][2])) }),
      { shirt: warmShirt(dyed(BEACH.shirt!, dyes.yellowNavy), css(dyes.yellowNavy[0][5]), css(dyes.yellowNavy[0][4]), css(dyes.yellowNavy[0][2])) },
    ),
  };
  const SHORE_SPRING: Drawing = {
    sky: sky(skies.spring, 470),
    clouds: (k) => k.cloud(`${blob(520, 170, 120, 26)};${blob(600, 146, 74, 32)};${blob(900, 90, 90, 20)};${blob(930, 110, 80, 18)}`, [css(skies.springCloud) + '70', css(skies.springCloud)], 15, 5, 7),
    gulls: (k) => k.ink('880,300 906,278 926,296;926,296 948,276 976,292;700,330 720,314 736,328;736,328 752,312 774,324;960,200 978,186 992,198;992,198 1006,184 1026,195', S.birdBack, 6),
    hill: dyed(BEACH.hill!, dyes.fresh),
    sea: dyed(BEACH.sea!, dyes.autumnSea),
    sand: BEACH.sand!,
    flat: (k) => {
      // The tide is out: pools left on the sand, and rakes of ripples.
      for (const [x, y, rx, ry] of [[980, 650, 210, 15], [1390, 610, 190, 13], [700, 596, 220, 9], [1120, 560, 240, 8]] as const) {
        k.wash(blob(x, y, rx, ry), k.linear(0, y - ry, 0, y + ry, S.pool, S.snow), S.clam, 2);
      }
    },
    flag: flag((k) => {
      for (const [x, y, r, turn] of [[1172, 210, 84, -0.14], [1354, 204, 96, 0.14]] as const) {
        const at = (a: number, d: number): string => `${(x + Math.sin(a + turn) * d).toFixed(0)},${(y + r * 0.62 - Math.cos(a + turn) * d * 0.9).toFixed(0)}`;
        k.wash(`${at(-1.25, r * 0.9)}! ${at(-0.95, r * 1.1)} ${at(-0.5, r * 1.3)} ${at(0, r * 1.36)} ${at(0.5, r * 1.3)} ${at(0.95, r * 1.1)} ${at(1.25, r * 0.9)}! ${at(0.9, r * 0.4)} ${at(0, r * 0.02)}! ${at(-0.9, r * 0.4)}`, k.linear(0, y - r * 0.6, 0, y + r * 0.6, S.clamDark, S.clam, S.clam), S.clamLine, 3);
        for (const d of [0.5, 0.78, 1.04]) k.ink([-0.9, -0.45, 0, 0.45, 0.9].map((a) => at(a, r * d)).join(' '), S.clamLine + 'c0', 3.4);
        k.ink([-0.7, -0.35, 0.35, 0.7].map((a) => `${at(a, r * 0.3)} ${at(a, r * 0.8)} ${at(a, r * 1.2)}`).join(';'), S.clamDark, 4);
      }
    }),
    ...put(after(shoreGirl, 'hand', { cuff: sleeve(css(dyes.yellowWhite[0][6]), css(dyes.yellowWhite[0][4]), css(dyes.yellowWhite[0][3])) }), { shirt: warmShirt(dyed(BEACH.shirt!, dyes.yellowWhite), css(dyes.yellowWhite[0][6]), css(dyes.yellowWhite[0][4]), css(dyes.yellowWhite[0][3])) }),
  };
  return {
    MOON_VIEWING,
    FIRST_SHRINE,
    NIGHT_BLOSSOM,
    TICKET_HARVEST,
    TICKET_SNOW,
    TICKET_RAPE,
    MANNERS_CRICKET,
    MANNERS_SNOW,
    MANNERS_WARBLER,
    BATH_MAPLES,
    BATH_SNOW,
    BATH_BLOSSOM,
    CIDER_APPLE,
    CIDER_CITRON,
    CIDER_CHERRY,
    DRIVING_AUTUMN,
    DRIVING_WINTER,
    DRIVING_SPRING,
    READER_MOON,
    READER_SNOW,
    READER_BLOSSOM,
    SHORE_AUTUMN,
    SHORE_WINTER,
    SHORE_SPRING,
  };
}
