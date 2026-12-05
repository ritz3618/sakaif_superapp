/**
 * 食品の検索用の文字列。ひらがなとカタカナ、全角と半角、大文字と小文字、空白の違いをそろえる
 * (「ぷろていん」で「プロテイン」、「ＷＰＩ」で「wpi」が見つかるように)。
 */
export function normalizeSearch(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60))
    .replace(/[\s・]+/g, "");
}

/** 検索語を空白で分けて、それぞれをそろえる(すべて含むものを探す)。空の語は除く */
export function searchTokens(query: string): string[] {
  return query
    .normalize("NFKC")
    .split(/\s+/)
    .map(normalizeSearch)
    .filter((t) => t.length > 0)
    .slice(0, 5);
}

/** LIKE の特別な文字(% と _ と \)を、そのままの文字として探せるようにする */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
