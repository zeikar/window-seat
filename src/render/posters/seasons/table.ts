import { POSTER, POSTER_SEASONS } from '../../../palette';
import type { Season } from '../../../sim/season';
import type { Drawing } from '../figures/kit';
import type { Print } from '../print';
import { PAINTERS, type Inks, type PictureName, type SeasonalName } from '../sheets';
import { seasonFigures, type SummerFigures } from './figures';
import * as pictures from './pictures';
import * as things from './things';

/*
 * The advertisements of autumn, winter and spring: for every sheet that changes with the season (sheets.ts) its version in each, in the same place,
 * of the same kind and on the same tone of ground, so that what hangs beside what holds all the year (hang.ts). A version is
 * summer's painter given other words, and another small picture or drawing. The days are of one year, from the summer of the sheets to the next: the 3rd
 * of October a Saturday, New Year's Day a Friday, the 3rd of April a Saturday.
 * A chunk of its own, with the drawings: a summer ride has no need of them (main.ts). A new character in a line needs the seasons' subsets of the
 * faces built again (scripts/subset-font.ts).
 */

export type OtherSeason = Exclude<Season, 'summer'>;

/** A sheet in a season: how it is printed, and where it has a drawing, that and the ground under it. */
export interface Version {
  readonly draw: (p: Print) => void;
  readonly ground?: readonly [high: number, middle: number, low: number];
  readonly drawing?: Drawing;
}
type Pictured = Version & Required<Pick<Version, 'ground' | 'drawing'>>;
export type SeasonSheets = { readonly [Name in SeasonalName]: Readonly<Record<OtherSeason, Name extends PictureName ? Pictured : Version>> };

const { things: thing, tea, skies, dyes } = POSTER_SEASONS;
const paint = PAINTERS;
/** A sky's top, its lower half, and the land's colour under it. */
const under = (sky: readonly number[], land: number): readonly [number, number, number] => [sky[0]!, sky[2]!, land];

const shop = {
  small: {
    autumn: [['さつまいも', '3本', '250', things.sweetPotatoes], ['きのこ', '1袋', '180', things.mushrooms], ['栗', '1袋', '500', things.chestnuts], ['柿', '4個', '300', things.persimmons]],
    winter: [['かぶ', '1束', '180', things.turnips], ['ねぎ', '3本', '200', things.leeks], ['ほうれん草', '1束', '160', things.spinach], ['りんご', '3個', '450', things.apples]],
    spring: [['菜の花', '1束', '180', things.rape], ['そら豆', '1袋', '300', things.broadBeans], ['アスパラ', '1束', '250', things.asparagus], ['新玉ねぎ', '3個', '200', things.onions]],
  },
  big: {
    autumn: [['かぼちゃ', '1玉', '350', things.pumpkin], ['ぶどう', '1房', '680', things.grapes], ['新米', '5キロ', '2,800', pictures.shopRice]],
    winter: [['大根', '1本', '150', things.radish], ['白菜', '1玉', '280', things.chineseCabbage], ['みかん', '1袋', '400', things.mandarins]],
    spring: [['たけのこ', '1本', '500', things.bambooShoot], ['春キャベツ', '1玉', '180', things.cabbage], ['いちご', '1箱', '480', things.strawberries]],
  },
} as const;

/** The cider's inks over another sky: what lies behind its lines is that sky's. */
const cider = (sky: readonly number[]): Inks<'ramune'> => ({ ...POSTER.ramune, sky: sky[1]! });

/** A painter's sheet with its drawing. */
const pictured = (ground: Pictured['ground'], drawing: Drawing, draw: (p: Print) => void): Pictured => ({ ground, drawing, draw });

/** All of them, their drawings made of the summer's. */
export function seasonSheets(summer: SummerFigures): SeasonSheets {
  const figures = seasonFigures(summer);
  return {
    fireworks: {
      autumn: pictured(under(skies.moonNight, POSTER.fireworks.water), figures.MOON_VIEWING, (p) => paint.fireworks(p, {
        aside: ['雲の切れ間に', '十五夜の月'], over: '霧瀬川', nth: '第28回', title: '観月の夕べ', date: [['9', 1.65], ['月', 0.9], ['25', 1.65], ['日(金)', 0.9]], hour: '午後6時から',
      })),
      winter: pictured(under(skies.snowNight, POSTER_SEASONS.scene.snowNightDeep), figures.FIRST_SHRINE, (p) => paint.fireworks(p, {
        aside: ['鈴の音が、', '年をよぶ'], over: '霧瀬神社', nth: '', title: '初もうで', date: [['1', 1.65], ['月', 0.9], ['1', 1.65], ['日(金)', 0.9]], hour: '大みそかは終夜運転',
      })),
      spring: pictured(under(skies.bloomNight, POSTER.fireworks.water), figures.NIGHT_BLOSSOM, (p) => paint.fireworks(p, {
        aside: ['川面にうつる', '百の灯り'], over: '霧瀬川', nth: '第31回', title: '夜桜まつり', date: [['4', 1.65], ['月', 0.9], ['3', 1.65], ['日(土)', 0.9]], hour: '11日(日)まで 夜9時消灯',
      })),
    },
    dayTicket: {
      autumn: pictured(under(skies.autumn, thing.gold), figures.TICKET_HARVEST, (p) => paint.dayTicket(p, { name: '秋のいちにち切符', dates: '10月3日(土)〜11月30日(月) 駅の窓口と車内で発売中' })),
      winter: pictured(under(skies.winter, thing.snowShade), figures.TICKET_SNOW, (p) => paint.dayTicket(p, { name: '冬のいちにち切符', dates: '12月19日(土)〜1月31日(日) 駅の窓口と車内で発売中' })),
      spring: pictured(under(skies.spring, POSTER_SEASONS.scene.rape), figures.TICKET_RAPE, (p) => paint.dayTicket(p, { name: '春のいちにち切符', dates: '3月20日(土)〜4月11日(日) 駅の窓口と車内で発売中' })),
    },
    mannersCicada: {
      autumn: pictured([POSTER.manners.paper, POSTER.manners.ground, POSTER.manners.stone], figures.MANNERS_CRICKET, (p) => paint.mannersCicada(p, ['鈴虫だけで、', 'じゅうぶんです。'])),
      winter: pictured([POSTER.manners.paper, POSTER.manners.ground, POSTER.manners.stone], figures.MANNERS_SNOW, (p) => paint.mannersCicada(p, ['雪の音だけで、', 'じゅうぶんです。'])),
      spring: pictured([POSTER.manners.paper, POSTER.manners.ground, POSTER.manners.stone], figures.MANNERS_WARBLER, (p) => paint.mannersCicada(p, ['うぐいすだけで、', 'じゅうぶんです。'])),
    },
    onsenInn: {
      autumn: pictured([POSTER.onsen.high, POSTER.onsen.low, POSTER.onsen.water], figures.BATH_MAPLES, (p) => paint.onsenInn(p, ['湯けむりの、', 'むこうも紅い。'])),
      winter: pictured([dyes.duskSnow[0][4], dyes.duskSnow[0][5], POSTER.onsen.water], figures.BATH_SNOW, (p) => paint.onsenInn(p, ['外は雪。', '湯は四十二度。'])),
      spring: pictured([POSTER.onsen.high, POSTER.onsen.low, POSTER.onsen.water], figures.BATH_BLOSSOM, (p) => paint.onsenInn(p, ['湯の上に、', '花がひとひら。'])),
    },
    weeklyMagazine: {
      autumn: { draw: (p) => paint.weeklyMagazine(p, {
        left: ['夜長の読書を', '朝にしない7つの手', 'きのこを採る人、', '迷って帰る人'], middle: ['衣がえの日', '捨ててはいけない一着', '新米がとまらない日の、', 'おかず七つ'],
        right: ['各駅停車で、一日', '紅葉を追う'], question: ['焼きいもは皮ごと', '食べるか'], picture: pictures.bakedPotato, issue: '秋の特大号', date: '10月22日・29日合併号', extra: '実物大どんぐり', extraPicture: pictures.weeklyAcorn,
      }) },
      winter: { draw: (p) => paint.weeklyMagazine(p, {
        left: ['帰省の車内で', 'ぐっすり眠る7つの手', 'こたつから出る人、', '出られない人'], middle: ['年始の食卓', '言ってはいけないひと言', 'おせちに飽きた日の、', '鍋七つ'],
        right: ['雪の駅で、一日', 'なにもしない'], question: ['雑煮の餅は丸か、', '四角か'], picture: pictures.newYearSoup, issue: '新年特大号', date: '12月31日・1月7日合併号', extra: '家族ですごろく', extraPicture: pictures.diceGame,
      }) },
      spring: { draw: (p) => paint.weeklyMagazine(p, {
        left: ['はじめての町で', '道をおぼえる7つの手', '花粉に泣く人、', '泣かない人'], middle: ['お花見の席', '言ってはいけないひと言', 'たけのこに飽きた日の、', '煮もの七つ'],
        right: ['終着駅で、一日', '桜を待つ'], question: ['桜餅の葉は食べるか、', '残すか'], picture: pictures.leafCake, issue: '春の特大号', date: '4月1日・8日合併号', extra: '実物大さくら', extraPicture: pictures.weeklyBlossom,
      }) },
    },
    cramSchool: {
      autumn: { draw: (p) => paint.cramSchool(p, { month: '11月', day: '28', by: [['11', 1.05], ['月', 0.8], ['28', 1.3], ['日までに苦手をなくす！', 1]], course: '秋期講習', dates: '10月3日(土)〜毎週土日', lies: pictures.leavesOnSteps }) },
      winter: { draw: (p) => paint.cramSchool(p, { month: '1月', day: '7', by: [['1', 1.05], ['月', 0.8], ['7', 1.3], ['日までに苦手をなくす！', 1]], course: '冬期講習', dates: '12月21日(月)〜29日(火)', lies: pictures.snowOnSteps }) },
      spring: { draw: (p) => paint.cramSchool(p, { month: '4月', day: '7', by: [['4', 1.05], ['月', 0.8], ['7', 1.3], ['日までに苦手をなくす！', 1]], course: '春期講習', dates: '3月22日(月)〜4月2日(金)', lies: pictures.petalsOnSteps }) },
    },
    barleyTea: {
      autumn: { draw: (p) => paint.barleyTea(p, { vessel: pictures.hotCup(tea.autumn, pictures.poured(tea.autumn.glaze)), over: 'ふう、ごくり。', lines: ['ほうじ茶は、', '香りで飲む。'], name: '夜長ほうじ茶', what: '国産茶葉・600ml' }, { ...POSTER.barleyTea, tea: tea.autumn.tea, label: tea.autumn.label, cap: tea.autumn.cap, capLine: tea.autumn.capLine }) },
      winter: { draw: (p) => paint.barleyTea(p, { vessel: pictures.hotCup(tea.winter, pictures.banded(tea.winter.glaze)), over: 'ふう、ほっ。', lines: ['ゆず茶は、', '両手で飲む。'], name: '粉雪ゆず茶', what: '国産ゆず・280ml' }, { ...POSTER.barleyTea, tea: tea.winter.tea, teaDeep: tea.winter.label, line: tea.winter.capLine, label: tea.winter.label, cap: tea.winter.cap, capLine: tea.winter.capLine }) },
      spring: { draw: (p) => paint.barleyTea(p, { vessel: pictures.hotCup(tea.spring, pictures.sprig(tea.spring.glaze)), over: 'ふわり、ごくり。', lines: ['新茶は、', '春を飲む。'], name: '若草新茶', what: '国産茶葉・600ml' }, { ...POSTER.barleyTea, tea: tea.spring.tea, teaDeep: tea.spring.label, line: tea.spring.capLine, label: tea.spring.label, cap: tea.spring.cap, capLine: tea.spring.capLine }) },
    },
    ramune: {
      autumn: pictured([skies.autumnBlue[0], skies.autumnBlue[1], skies.autumnBlue[2]], figures.CIDER_APPLE, (p) => paint.ramune(p, { name: 'りんごサイダー', lines: ['りんごは、', '見えません。'], then: 'でも、いい香りがします。', over: ['びん入り 200ml 160円', 'びんは売店へお返しください'] }, cider(skies.autumnBlue))),
      winter: pictured([skies.winterBlue[0], skies.winterBlue[1], skies.winterBlue[2]], figures.CIDER_CITRON, (p) => paint.ramune(p, { name: 'ゆずサイダー', lines: ['冬こそ、', 'しゅわっと。'], then: 'こたつに、つめたい一本。', over: ['びん入り 200ml 160円', 'びんは売店へお返しください'] }, cider(skies.winterBlue))),
      spring: pictured([skies.springBlue[0], skies.springBlue[1], skies.springBlue[2]], figures.CIDER_CHERRY, (p) => paint.ramune(p, { name: 'さくらサイダー', lines: ['花びらは、', '入ってません。'], then: 'でも、春の味がします。', over: ['びん入り 200ml 160円', 'びんは売店へお返しください'] }, cider(skies.springBlue))),
    },
    clinic: {
      autumn: { draw: (p) => paint.clinic(p, 'せき・秋かぜのご相談') },
      winter: { draw: (p) => paint.clinic(p, '熱・冬かぜのご相談') },
      spring: { draw: (p) => paint.clinic(p, '花粉症・春かぜのご相談') },
    },
    creditBank: {
      autumn: { draw: (p) => paint.creditBank(p, { over: ['中学生までのお子さまの、はじめての口座に', '11月30日(月)まで 窓口は午後3時まで'], title: ['秋のこども口座', 'キャンペーン'], gift: [['500', 1.25], ['円から 色えんぴつ', 0.9], ['1', 1.25], ['組プレゼント！', 0.9]], lies: pictures.colourPencils }) },
      winter: { draw: (p) => paint.creditBank(p, { over: ['中学生までのお子さまの、はじめての口座に', '1月29日(金)まで 窓口は午後3時まで'], title: ['お年玉こども口座', 'キャンペーン'], gift: [['500', 1.25], ['円から ぽち袋', 0.9], ['1', 1.25], ['組プレゼント！', 0.9]], lies: pictures.giftBags }) },
      spring: { draw: (p) => paint.creditBank(p, { over: ['中学生までのお子さまの、はじめての口座に', '4月30日(金)まで 窓口は午後3時まで'], title: ['新入学こども口座', 'キャンペーン'], gift: [['500', 1.25], ['円から ノート', 0.9], ['1', 1.25], ['冊プレゼント！', 0.9]], lies: pictures.notebook }) },
    },
    museumGlass: {
      autumn: { draw: (p) => paint.museumGlass(p, { picture: pictures.moonBowl, title: '月を待つ器', what: '茶碗 百二十点', dates: '10月3日(土)〜11月29日(日)', small: ['月曜休館(10月12日は開館)', 'おとな800円・高校生以下無料'] }) },
      winter: { draw: (p) => paint.museumGlass(p, { picture: pictures.snowCrystal, title: '雪のかたち', what: '結晶写真 百点', dates: '12月19日(土)〜2月14日(日)', small: ['月曜休館(1月11日は開館)', 'おとな800円・高校生以下無料'] }) },
      spring: { draw: (p) => paint.museumGlass(p, { picture: pictures.paperDolls, title: '紙のひいな', what: '雛人形 八十組', dates: '2月20日(土)〜4月4日(日)', small: ['月曜休館(3月22日は開館)', 'おとな800円・高校生以下無料'] }) },
    },
    farmShop: {
      autumn: { draw: (p) => paint.farmShop(p, { small: shop.small.autumn, big: shop.big.autumn }) },
      winter: { draw: (p) => paint.farmShop(p, { small: shop.small.winter, big: shop.big.winter }) },
      spring: { draw: (p) => paint.farmShop(p, { small: shop.small.spring, big: shop.big.spring }) },
    },
    drivingSchool: {
      autumn: pictured(under(skies.autumn, thing.gold), figures.DRIVING_AUTUMN, (p) => paint.drivingSchool(p, { when: '秋のうちに', course: '秋の短期コース 受付中' })),
      winter: pictured(under(skies.winter, thing.snowShade), figures.DRIVING_WINTER, (p) => paint.drivingSchool(p, { when: '冬休みに', course: '冬の短期コース 受付中' })),
      spring: pictured(under(skies.spring, POSTER.drivingSchool.grass), figures.DRIVING_SPRING, (p) => paint.drivingSchool(p, { when: '春休みに', course: '春の短期コース 受付中' })),
    },
    paperbacks: {
      autumn: pictured([POSTER.paperbacks.high, POSTER.paperbacks.mauve, POSTER.paperbacks.low], figures.READER_MOON, (p) => paint.paperbacks(p, { lines: ['読み終えても、', 'まだ夜だった。'], count: '秋の48冊' })),
      winter: pictured([POSTER.paperbacks.high, skies.winter[2], skies.winter[3]], figures.READER_SNOW, (p) => paint.paperbacks(p, { lines: ['雪で遅れて、', 'あと二章。'], count: '冬の48冊' }, { ...POSTER.paperbacks, type: POSTER.paperbacks.ink })),
      spring: pictured([POSTER.paperbacks.high, thing.petal, POSTER.paperbacks.low], figures.READER_BLOSSOM, (p) => paint.paperbacks(p, { lines: ['知らない町へ、', 'いつもの一冊。'], count: '春の48冊' }, { ...POSTER.paperbacks, type: POSTER.paperbacks.ink })),
    },
    stampRally: {
      autumn: { draw: (p) => paint.stampRally(p, { by: '秋の県めぐり実行委員会', prize: '新米30キロが当たる！', name: '秋の県めぐり スタンプラリー', until: '県内12か所 11月30日(月)まで', picture: pictures.prizeRice, signs: { 3: pictures.mapleSign, 6: pictures.chestnutSign } }) },
      winter: { draw: (p) => paint.stampRally(p, { by: '冬の県めぐり実行委員会', prize: 'みかん一箱が当たる！', name: '冬の県めぐり スタンプラリー', until: '県内12か所 1月31日(日)まで', picture: pictures.prizeMandarins, signs: { 3: pictures.mandarinSign, 4: pictures.crystalSign, 6: pictures.snowmanSign } }) },
      spring: { draw: (p) => paint.stampRally(p, { by: '春の県めぐり実行委員会', prize: 'いちご一箱が当たる！', name: '春の県めぐり スタンプラリー', until: '県内12か所 4月11日(日)まで', picture: pictures.prizeStrawberries, signs: { 3: pictures.blossomSign, 4: pictures.tulipSign, 6: pictures.butterflySign } }) },
    },
    beach: {
      autumn: pictured(under(skies.autumn, POSTER.beach.sand), figures.SHORE_AUTUMN, (p) => paint.beach(p, { title: 'さんま祭り', date: [['10', 1.3], ['月', 1], ['17', 1.3], ['日(土)', 1]], place: '燕ヶ浜漁港前広場', until: '炭火焼き300尾 なくなりしだい終了', edge: 2.4 })),
      winter: pictured(under(skies.winter, thing.snow), figures.SHORE_WINTER, (p) => paint.beach(p, { title: 'かに祭り', date: [['2', 1.3], ['月', 1], ['6', 1.3], ['日(土)', 1]], place: '燕ヶ浜漁港前広場', until: 'かに汁500杯 午前10時から', edge: 2.4 })),
      spring: pictured(under(skies.spring, POSTER.beach.sand), figures.SHORE_SPRING, (p) => paint.beach(p, { title: '潮干狩り', date: [['4', 1.3], ['月', 1], ['10', 1.3], ['日(土)から', 1]], place: '燕ヶ浜海岸', until: '5月9日(日)まで 干潮の前後2時間', edge: 2.4 })),
    },
    wagashi: {
      autumn: { draw: (p) => paint.wagashi(p, { sweet: pictures.chestnutJelly, says: ['秋を、', '切り分ける。'], name: '栗ようかん', price: [['一本', 0.8], ['1,280', 1.25], ['円', 0.8]], until: '霧瀬駅前 11月30日まで' }) },
      winter: { draw: (p) => paint.wagashi(p, { sweet: pictures.snowHares, says: ['溶けない、', '雪でした。'], name: '雪うさぎ', price: [['一個', 0.8], ['280', 1.25], ['円', 0.8]], until: '霧瀬駅前 1月31日まで' }) },
      spring: { draw: (p) => paint.wagashi(p, { sweet: pictures.cherryCakes, says: ['ひと足先に、', '咲きました。'], name: '桜餅', price: [['一個', 0.8], ['220', 1.25], ['円', 0.8]], until: '霧瀬駅前 4月11日まで' }) },
    },
    newspaper: {
      autumn: { draw: (p) => paint.newspaper(p, pictures.newsMoon) },
      winter: { draw: (p) => paint.newspaper(p, pictures.newsSnow) },
      spring: { draw: (p) => paint.newspaper(p, pictures.newsBloom) },
    },
    mosquitoCoil: {
      autumn: { draw: (p) => paint.mosquitoCoil(p, { ware: pictures.ricePot, over: ['三合炊き ふた・しゃもじつき', '火のもとにご注意ください'], says: [[['火を止めて', 0.9], ['20', 1.3], ['分', 0.9]], 'ふっくら新米！'], use: ['ごはん', '土鍋'], name: '夜長釜' }) },
      winter: { draw: (p) => paint.mosquitoCoil(p, { ware: pictures.waterBottle, over: ['1.8リットル 手編みふう袋つき', 'やけどにご注意ください'], says: [[['お湯だけで', 0.9], ['8', 1.35], ['時間', 0.9]], '朝までぽかぽか！'], use: ['やさしい', '湯たんぽ'], name: '宵待湯' }) },
      spring: { draw: (p) => paint.mosquitoCoil(p, { ware: pictures.foldedWool, over: ['12袋入り 取りかえどきのしるしつき', '小さなお子さまの手のとどかない所に'], says: [[['1', 1.2], ['袋で約', 0.9], ['6', 1.35], ['か月', 0.9]], '冬服、おやすみ！'], use: ['衣がえ', '防虫'], name: '花匂袋' }, { ...POSTER.mosquitoCoil, high: POSTER_SEASONS.house.woolDark }) },
    },
  };
}
