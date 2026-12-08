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
  return [[token], ...(NORMALIZED_SYNONYMS.get(token) ?? [])];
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
