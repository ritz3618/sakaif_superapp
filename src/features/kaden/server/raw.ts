/** API の応答から、画面に出してよいものだけを取り出す小さな補助。 */

export type Raw = Record<string, unknown>;

export function isRaw(value: unknown): value is Raw {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** 項目の名前を、重複なしで並べる(値は含まない) */
export function fieldNames(items: readonly Raw[]): string[] {
  return [...new Set(items.flatMap((item) => Object.keys(item)))].sort();
}

/** 部屋・グループらしい項目。ID は値を出さず、項目があることだけを伝える */
export function roomHints(item: Raw): string[] {
  return Object.entries(item)
    .filter(([key, value]) => /room|group|home|area/i.test(key) && value !== null && value !== "")
    .map(([key, value]) => {
      const showable = !/ids?$/i.test(key) && ["string", "number", "boolean"].includes(typeof value);
      return showable ? `${key}: ${String(value)}` : `${key}: あり`;
    });
}
