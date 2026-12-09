/**
 * A denylist of prominent real places, written as they would appear on a station board (the
 * bare name, without 都, 道, 府, 県, 市 or 駅). The station name generator never returns a name
 * on this list: it re-rolls deterministically instead (see `stationName`).
 *
 * Names are built from kanji parts, so no list can promise that no real village shares a
 * two-character name. This list covers the places a rider would recognise: every prefecture,
 * every designated city, and well-known stations, including the real names the generator's
 * parts can spell.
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

/** Every denied name, de-duplicated. */
export const REAL_PLACE_NAMES: ReadonlySet<string> = new Set([
  ...PREFECTURES,
  ...DESIGNATED_CITIES,
  ...FAMOUS_STATIONS,
]);

/** Whether `kanji` is the name of a prominent real place. */
export function isRealPlace(kanji: string): boolean {
  return REAL_PLACE_NAMES.has(kanji);
}
