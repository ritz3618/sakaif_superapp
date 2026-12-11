/**
 * 食品の検索用の文字列。ひらがなとカタカナ、全角と半角、大文字と小文字、空白とかっこの違いをそろえる
 * (「ぷろていん」で「プロテイン」、「ＷＰＩ」で「wpi」、「水稲めし 精白米」で「［水稲めし］ 精白米」が見つかるように)。
 */
export function normalizeSearch(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60))
    .replace(/[\s・()[\]<>「」『』【】〔〕]+/g, "");
}

/** 検索用の文字列の作り方の版。変えたら、保存済みの食品の検索用の文字列を作り直す(server/mext.ts) */
export const SEARCH_KEY_VERSION = 2;

/**
 * 1語の長さの上限(文字)。D1 の LIKE のパターンは 50 バイトまで(公式の上限)。
 * 日本語は1文字3バイトなので、前後の % とエスケープの分を残して 14 文字で切る。
 */
export const MAX_TOKEN_CHARS = 14;

/** 検索語を空白で分けて、それぞれをそろえる(すべて含むものを探す)。空の語は除く */
export function searchTokens(query: string): string[] {
  return query
    .normalize("NFKC")
    .split(/\s+/)
    .map((t) => [...normalizeSearch(t)].slice(0, MAX_TOKEN_CHARS).join(""))
    .filter((t) => t.length > 0)
    .slice(0, 5);
}

/**
 * 言い換え。食品成分表の名前は「こめ ［水稲めし］ 精白米」「ぶた」「にわとり むね」のような書き方なので、
 * ふだんの言い方(ごはん・豚・鶏むね)でも見つかるようにする。検索語と完全に同じ語のときだけ足す(元の語でも探す)。
 * 言い換えの中の空白は「両方を含む」(例: 鶏むね → 「にわとり」と「むね」の両方を含むもの)。
 */
const SYNONYMS: Record<string, string[]> = {
  砂糖: ["上白糖", "グラニュー糖"],
  さとう: ["砂糖", "上白糖", "グラニュー糖"],
  ごはん: ["水稲めし", "ご飯"],
  ご飯: ["水稲めし", "ごはん"],
  白米: ["水稲めし 精白米"],
  ライス: ["水稲めし"],
  玄米: ["水稲めし 玄米"],
  豚: ["ぶた"],
  豚肉: ["ぶた"],
  豚バラ: ["ぶた ばら"],
  豚ばら: ["ぶた ばら"],
  豚ロース: ["ぶた ロース"],
  豚こま: ["ぶた"],
  牛: ["うし"],
  牛肉: ["うし"],
  牛もも: ["うし もも"],
  鶏: ["にわとり", "鶏卵"],
  鶏肉: ["にわとり"],
  とり肉: ["にわとり"],
  鶏むね: ["にわとり むね"],
  鶏むね肉: ["にわとり むね"],
  鶏胸: ["にわとり むね"],
  鶏胸肉: ["にわとり むね"],
  胸肉: ["むね"],
  むね肉: ["むね"],
  鶏もも: ["にわとり もも"],
  鶏もも肉: ["にわとり もも"],
  もも肉: ["もも"],
  卵: ["鶏卵"],
  たまご: ["鶏卵"],
  玉子: ["鶏卵"],
  ゆで卵: ["鶏卵 全卵 ゆで"],
  ゆでたまご: ["鶏卵 全卵 ゆで"],
  パスタ: ["スパゲッティ"],
  スパゲティ: ["スパゲッティ"],
  鮭: ["さけ"],
  サーモン: ["さけ"],
  鯖: ["さば"],
  鮪: ["まぐろ"],
  ツナ: ["まぐろ"],
  玉ねぎ: ["たまねぎ"],
  玉葱: ["たまねぎ"],
  人参: ["にんじん"],
  じゃが芋: ["じゃがいも"],
  さつま芋: ["さつまいも"],
  ブロッコリ: ["ブロッコリー"],
};

/**
 * 漢字の読み(2026-12-11。ユーザーの指摘: 「醤油」で調味料の醤油が出ず、醤油ラーメンが出る)。
 * 食品成分表の名前は「こいくちしょうゆ」「だいこん」「さば」のように、かなで書くものが多い。
 * 検索語の中にここの漢字があれば、その部分を読みに置きかえた語でも探す(置きかえた所で語を分け、すべてを含むものを探す。
 * 例: 「濃口醤油」→「こいくち」と「しょうゆ」)。元の語でも探すので、漢字で書いた家族の食品・Kalori の商品も見つかる。
 * 逆に、検索語が読みと同じなら、漢字でも探す(「しょうゆ」で「醤油ラーメン」のような家族の食品も出す)。
 * 書き方は 漢字:読み。読みは成分表の書き方に合わせる(「|」で区切ると、どれか)。
 */
const READINGS_TEXT = `
醤油:しょうゆ 正油:しょうゆ 濃口:こいくち 薄口:うすくち 淡口:うすくち 溜まり:たまり 溜り:たまり 味噌:みそ 味醂:みりん 出汁:だし
麺つゆ:めんつゆ 麺汁:めんつゆ 鍋つゆ:なべつゆ 胡麻だれ:ごまだれ 胡椒:こしょう 柚子胡椒:ゆずこしょう 山椒:さんしょう 山葵:わさび
芥子:からし 辛子:からし 唐辛子:とうがらし 塩:食塩 蜂蜜:はちみつ 片栗粉:じゃがいもでん粉 天ぷら粉:プレミックス粉|天ぷら用
米:こめ 小麦:こむぎ 大麦:おおむぎ 燕麦:えんばく 蕎麦:そば 饂飩:うどん 素麺:そうめん 冷麦:ひやむぎ 餅:もち 粟:あわ 稗:ひえ 黍:きび
玉蜀黍:とうもろこし 春雨:はるさめ 蒟蒻:こんにゃく 白滝:しらたき 御握り:おにぎり お握り:おにぎり 握り飯:おにぎり 煎餅:せんべい 葛:くず
馬鈴薯:じゃがいも 薩摩芋:さつまいも 里芋:さといも 長芋:ながいも 山芋:やまのいも 大和芋:やまといも 自然薯:じねんじょ 菊芋:きくいも 紫芋:むらさきいも
大豆:だいず 小豆:あずき 隠元豆:いんげんまめ 隠元:いんげん 落花生:らっかせい 空豆:そらまめ 蚕豆:そらまめ 枝豆:えだまめ 豌豆:えんどう
雛豆:ひよこまめ 緑豆:りょくとう 黒豆:黒大豆 厚揚げ:生揚げ 高野豆腐:凍り豆腐 雁擬:がんもどき 黄粉:きな粉 雪花菜:おから
胡麻:ごま 胡桃:くるみ 銀杏:ぎんなん 栗:くり
大根:だいこん 葱:ねぎ 長葱:根深ねぎ 白菜:はくさい 菠薐草:ほうれんそう ほうれん草:ほうれんそう 法蓮草:ほうれんそう 小松菜:こまつな
胡瓜:きゅうり 茄子:なす 南瓜:かぼちゃ 牛蒡:ごぼう 蓮根:れんこん 生姜:しょうが 大蒜:にんにく 韮:にら 青梗菜:チンゲンサイ 春菊:しゅんぎく
水菜:みずな 獅子唐:ししとう 茗荷:みょうが 紫蘇:しそ 大葉:しそ 三つ葉:みつば 芹:せり 蕗:ふき 蕨:わらび 薇:ぜんまい 独活:うど
辣韮:らっきょう 苦瓜:にがうり ゴーヤ:にがうり 冬瓜:とうがん 莢隠元:さやいんげん 絹さや:さやえんどう 萌やし:もやし 筍:たけのこ 竹の子:たけのこ
蕪:かぶ 糸瓜:へちま 蓬:よもぎ 百合根:ゆりね 慈姑:くわい 椎茸:しいたけ 舞茸:まいたけ 占地:しめじ 榎茸:えのきたけ えのき:えのきたけ 滑子:なめこ
松茸:まつたけ 木耳:きくらげ 若布:わかめ 海苔:のり 昆布:こんぶ 鹿尾菜:ひじき 羊栖菜:ひじき 心太:ところてん 水雲:もずく 海蘊:もずく 和布蕪:めかぶ
林檎:りんご 蜜柑:うんしゅうみかん みかん:うんしゅうみかん 葡萄:ぶどう 苺:いちご 桃:もも 梨:なし 柿:かき 梅:うめ 杏:あんず 枇杷:びわ
無花果:いちじく 桜桃:さくらんぼ 柚子:ゆず 檸檬:レモン 甘夏:なつみかん 八朔:はっさく 金柑:きんかん 石榴:ざくろ 棗:なつめ 西瓜:すいか
伊予柑:いよかん 文旦:ぶんたん
鯵:あじ 鰺:あじ 鰯:いわし 秋刀魚:さんま 鰤:ぶり 鯛:たい 鱈:たら 鰹:かつお 鰻:うなぎ 穴子:あなご 鮎:あゆ 鰈:かれい 鮃:ひらめ 鱚:きす
鰆:さわら 柳葉魚:ししゃも 鰊:にしん 鯉:こい 鮫:さめ 鯰:なまず 鱧:はも 河豚:ふぐ 烏賊:いか 蛸:たこ 海老:えび 蝦:えび 蟹:かに 帆立:ほたて
浅蜊:あさり 蛤:はまぐり 牡蠣:かき 蜆:しじみ 栄螺:さざえ 鮑:あわび 海胆:うに 雲丹:うに 海鼠:なまこ 海鞘:ほや 数の子:かずのこ 鱈子:たらこ
明太子:めんたいこ 筋子:すじこ 竹輪:ちくわ 蒲鉾:かまぼこ 半片:はんぺん 白子:しらこ 鰹節:かつお節 鯖:さば 鮭:さけ 鮪:まぐろ 白子干し:しらす干し
羊:めんよう ラム:めんよう マトン:めんよう 鴨:かも 鹿:しか 猪:いのしし 馬:うま 兎:うさぎ 鶉:うずら 七面鳥:しちめんちょう 砂肝:すなぎも
軟骨:なんこつ 挽肉:ひき肉 挽き肉:ひき肉 合挽:ひき肉 合い挽き:ひき肉
焼酎:しょうちゅう 日本酒:清酒 麦酒:ビール 葡萄酒:ぶどう酒 ワイン:ぶどう酒 煎茶:せん茶 烏龍茶:ウーロン茶 珈琲:コーヒー
饅頭:まんじゅう 羊羹:ようかん 最中:もなか 汁粉:しるこ 柏餅:かしわもち 団子:だんご 花林糖:かりんとう 餡子:あん 餡:あん 豚カツ:とんかつ
餃子:ぎょうざ 焼売:しゅうまい 金平:きんぴら 唐揚げ:から揚げ 唐揚:から揚げ 生クリーム:クリーム
`;

/** 漢字 → 読み(そろえた形)。長い漢字から先に置きかえる */
const READINGS: [string, string[]][] = READINGS_TEXT.trim()
  .split(/\s+/)
  .map((pair) => pair.split(":") as [string, string])
  .map(([kanji, kana]) => [normalizeSearch(kanji), kana.split("|").map(normalizeSearch)] as [string, string[]])
  .sort((a, b) => b[0].length - a[0].length);

/** 読み → 漢字(検索語が読みと同じときに、漢字でも探す) */
const KANJI_OF = new Map<string, string[]>();
for (const [kanji, kana] of READINGS) {
  if (kana.length !== 1) continue;
  KANJI_OF.set(kana[0]!, [...(KANJI_OF.get(kana[0]!) ?? []), kanji]);
}

/**
 * 検索語の中の漢字を読みに置きかえ、置きかえた所で分けた語の並びにする。置きかえる所が無ければ null。
 * 例: 「濃口醤油」→ [コイクチ, ショウユ]、「醤油ラーメン」→ [ショウユ, ラーメン]
 */
export function readingWords(token: string): string[] | null {
  const words: string[] = [];
  let rest = "";
  let replaced = false;
  for (let i = 0; i < token.length; ) {
    const hit = READINGS.find(([kanji]) => token.startsWith(kanji, i));
    if (hit) {
      if (rest) words.push(rest);
      rest = "";
      words.push(...hit[1]);
      i += hit[0].length;
      replaced = true;
    } else {
      rest += token[i];
      i += 1;
    }
  }
  if (rest) words.push(rest);
  return replaced ? words : null;
}

const NORMALIZED_SYNONYMS = new Map(
  Object.entries(SYNONYMS).map(
    ([key, values]) => [normalizeSearch(key), values.map((v) => v.split(/\s+/).map(normalizeSearch))] as const,
  ),
);

/**
 * 1語について探すもの。外側の配列のどれか(または)に当てはまればよく、内側の語はすべて含む(かつ)。
 * 先頭は、元の語そのもの。
 */
export function tokenAlternatives(token: string): string[][] {
  const alternatives = [[token], ...(NORMALIZED_SYNONYMS.get(token) ?? [])];
  const reading = readingWords(token);
  if (reading) alternatives.push(reading);
  for (const kanji of KANJI_OF.get(token) ?? []) alternatives.push([kanji]);
  // 同じものは1つに(探す語の数を抑える)
  const seen = new Set<string>();
  return alternatives.filter((words) => {
    const key = words.join(" ");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * 検索語ごとの探すもの(tokenAlternatives)を、SQL に渡す語の数が max 以下になるように減らす。
 * D1 の1つの文に渡せる値は100個まで。語ごとに、元の語(先頭)は必ず残し、後ろの言い換えから落とす。
 */
export function searchGroups(query: string, max = 80): string[][][] {
  const groups = searchTokens(query).map(tokenAlternatives);
  const count = () => groups.reduce((n, alts) => n + alts.reduce((m, words) => m + words.length, 0), 0);
  while (count() > max) {
    const longest = groups.reduce((a, b) => (b.length > a.length ? b : a));
    if (longest.length <= 1) break;
    longest.pop();
  }
  return groups;
}

/** 名前を区切りで分けた語(そろえた形)。成分表の「（しょうゆ類）」の「類」は落とす */
export function nameSegments(name: string): string[] {
  return name
    .normalize("NFKC")
    .split(/[\s・()[\]<>「」『』【】〔〕、,/]+/)
    .map((segment) => normalizeSearch(segment).replace(/類$/, ""))
    .filter((segment) => segment.length > 0);
}

/**
 * 名前がその語にどれだけ合うか(小さいほどよい)。
 * 段(2 で割った値): 区切った語と同じか、語の終わりと同じ(こいくちしょうゆ。日本語は後ろの語が中心)なら「その食品そのもの」として 0、
 * 語の始まりと同じ(しょうゆラーメン)は 2、語の途中は 4、区切りをまたいでだけ含むときは 6。
 * 最初の語で合わないときは 1 を足す(成分表の名前は「しろさけ 生」「お茶漬けの素 さけ」のように最初の語が食品のことが多い)。
 */
function wordTier(segments: readonly string[], word: string): number {
  let best = 6;
  segments.forEach((segment, i) => {
    const later = i > 0 ? 1 : 0;
    if (segment === word || segment.endsWith(word)) best = Math.min(best, later);
    else if (segment.startsWith(word)) best = Math.min(best, 2 + later);
    else if (segment.includes(word)) best = Math.min(best, 4 + later);
  });
  return best;
}

/**
 * 食品の名前(とブランド)が検索語にどれだけ合うか(小さいほどよい)。
 * 語ごとに、言い換え・読みのうちいちばん合うもの。語が複数なら、いちばん合わない語の値。ブランドだけに合うときは 7。
 */
export function matchTier(name: string, brand: string | null, groups: readonly (readonly (readonly string[])[])[]): number {
  const segments = nameSegments(name);
  const brandKey = brand ? normalizeSearch(brand) : "";
  let worst = 0;
  for (const alternatives of groups) {
    let best = 7;
    for (const words of alternatives) {
      const tier = Math.max(...words.map((w) => (segments.some((s) => s.includes(w)) ? wordTier(segments, w) : brandKey.includes(w) ? 7 : 6)));
      best = Math.min(best, tier);
    }
    worst = Math.max(worst, best);
  }
  return worst;
}

/** 画面の中で絞るとき(マイメニューなど): 検索語のどの語も、言い換え・読みのどれかで text に含まれるか */
export function matchesSearch(text: string, query: string): boolean {
  const key = normalizeSearch(text);
  return searchTokens(query)
    .map(tokenAlternatives)
    .every((alternatives) => alternatives.some((words) => words.every((w) => key.includes(w))));
}

/** LIKE の特別な文字(% と _ と \)を、そのままの文字として探せるようにする */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * kalori の検索に送ってよい語か。kalori は、ひらがな・カタカナ・英字の1文字では探さない(呼んでも回数を使うだけ)。
 * 100 文字まで(kalori の上限)。
 */
export function isKaloriQuery(query: string): boolean {
  const q = query.trim();
  if (q.length === 0 || q.length > 100) return false;
  return !/^[\p{Script=Hiragana}\p{Script=Katakana}A-Za-z0-9ー]$/u.test(q);
}
