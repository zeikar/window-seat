/**
 * A denylist of prominent real places, written as they would appear on a station board (the
 * bare name, without 都, 道, 府, 県, 市 or 駅). The station name generator never returns a name
 * on this list: it re-rolls deterministically instead (see `stationName`).
 *
 * Names are built from kanji parts, so no list can promise that no real village shares a
 * two-character name. This list covers the places a rider would recognise: every prefecture,
 * prefectural capital and designated city, well-known stations, and the real stations,
 * municipalities and landmarks found in a pass over every name the parts can spell.
 *
 * The list is deliberately broader than the set of names the parts can spell: many entries
 * (北海道, 名古屋, 秋葉原, ...) use characters the generator never produces. They stay, so the
 * list keeps covering real places if the parts change.
 */

/** The 47 prefectures. */
export const PREFECTURES: readonly string[] = [
  '北海道', '青森', '岩手', '宮城', '秋田', '山形', '福島',
  '茨城', '栃木', '群馬', '埼玉', '千葉', '東京', '神奈川',
  '新潟', '富山', '石川', '福井', '山梨', '長野', '岐阜', '静岡', '愛知',
  '三重', '滋賀', '京都', '大阪', '兵庫', '奈良', '和歌山',
  '鳥取', '島根', '岡山', '広島', '山口',
  '徳島', '香川', '愛媛', '高知',
  '福岡', '佐賀', '長崎', '熊本', '大分', '宮崎', '鹿児島', '沖縄',
];

/**
 * The 47 prefectural capitals (県庁所在地). Tokyo's government sits in 新宿, listed with the
 * stations below; 東京 itself is a prefecture.
 */
export const PREFECTURAL_CAPITALS: readonly string[] = [
  '札幌', '青森', '盛岡', '仙台', '秋田', '山形', '福島',
  '水戸', '宇都宮', '前橋', 'さいたま', '千葉', '東京', '横浜',
  '新潟', '富山', '金沢', '福井', '甲府', '長野', '岐阜', '静岡', '名古屋',
  '津', '大津', '京都', '大阪', '神戸', '奈良', '和歌山',
  '鳥取', '松江', '岡山', '広島', '山口',
  '徳島', '高松', '松山', '高知',
  '福岡', '佐賀', '長崎', '熊本', '大分', '宮崎', '鹿児島', '那覇',
];

/** The 20 designated cities (政令指定都市). */
export const DESIGNATED_CITIES: readonly string[] = [
  '札幌', '仙台', 'さいたま', '千葉', '横浜', '川崎', '相模原', '新潟', '静岡', '浜松',
  '名古屋', '京都', '大阪', '堺', '神戸', '岡山', '広島', '北九州', '福岡', '熊本',
];

/** Well-known stations and the towns they name. */
export const FAMOUS_STATIONS: readonly string[] = [
  // Tokyo and around.
  '新宿', '渋谷', '池袋', '品川', '上野', '秋葉原', '新橋', '有楽町', '恵比寿', '原宿',
  '目黒', '五反田', '大崎', '浜松町', '田町', '高輪', '神田', '御茶ノ水', '四ツ谷', '中野',
  '吉祥寺', '立川', '八王子', '大宮', '浦和', '川越', '横須賀', '鎌倉', '小田原', '熱海',
  '高尾', '赤羽', '北千住', '錦糸町', '舞浜', '大船', '藤沢', '桜木町',
  // The rest of Japan.
  '軽井沢', '宇都宮', '高崎', '水戸', '日光', '箱根', '金沢', '松本', '函館', '小樽',
  '旭川', '盛岡', '郡山', '梅田', '難波', '天王寺', '新大阪', '三宮', '姫路', '嵐山',
  '博多', '小倉', '下関', '松山', '高松', '別府', '長浜', '北野', '宮島', '白浜',
  '高山', '松島', '赤坂', '小松', '大津', '大垣', '桜井', '高岡', '大野', '中津',
  '鹿島', '古川', '上田', '深谷', '長岡', '小山', '桃山', '小川', '大原', '高田',
];

/**
 * Real stations, municipalities and landmarks the parts can spell, from a pass over every name
 * the generator can make (cautious: a name a rider might know as real is listed).
 */
export const SPELLABLE_REAL_PLACES: readonly string[] = [
  // Prefix + 野, 浜, 谷, 原.
  '小野', '高野', '下野', '北浜', '小浜', '高浜', '大谷', '長谷', '小谷', '下谷', '北谷',
  '上原', '中原', '松原', '竹原', '栗原', '藤原', '萩原', '西原', '宮原',
  // + 川, 坂, 田, 沢, 崎.
  '中川', '深川', '早川', '黒川', '柳川', '桜川', '白川', '上川', '鶴川', '秋川', '天川',
  '大坂', '小坂', '松坂', '下田', '大田', '小田', '長田', '新田', '松田', '竹田', '亀田',
  '桜田', '杉田', '北沢', '深沢', '松崎', '黒崎', '藤崎',
  // + 浦, 台, 岡, 山, 橋.
  '松浦', '桜台', '鶴岡', '亀岡', '藤岡', '石岡', '白岡', '青山', '東山', '北山', '本山',
  '亀山', '中山', '大山', '白山', '石山', '月山', '栗山', '上山', '石橋', '鶴橋', '竹橋',
  '柳橋', '栗橋',
  // + 島, 森, 江, 平, 尾.
  '月島', '霧島', '桜島', '中島', '大島', '高島', '長島', '青島', '竹島', '新島', '大森',
  '松江', '長江', '小平', '赤平', '広尾', '上尾', '西尾', '松尾',
  // Added in review.
  '稲沢', '大川', '高坂', '柿崎', '北島', '上島', '宮田', '宮川', '古島', '星田', '松平', '長坂',
  '鶴崎',
  // With a linker.
  '鶴ヶ島', '鶴ヶ岡', '月ヶ瀬', '柳ヶ瀬',
];

/** Every denied name, de-duplicated. */
export const REAL_PLACE_NAMES: ReadonlySet<string> = new Set([
  ...PREFECTURES,
  ...PREFECTURAL_CAPITALS,
  ...DESIGNATED_CITIES,
  ...FAMOUS_STATIONS,
  ...SPELLABLE_REAL_PLACES,
]);

/** Whether `kanji` is the name of a prominent real place. */
export function isRealPlace(kanji: string): boolean {
  return REAL_PLACE_NAMES.has(kanji);
}
