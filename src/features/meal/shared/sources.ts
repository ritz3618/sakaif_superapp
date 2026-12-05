/** 外部のデータの出典(画面の出典の表示とリンクに使う。引き継ぎメモ 13-4・13-12) */

/** 文部科学省の利用規約: 出典の記載が要る。名前の表記や記号を直しているので「加工して作成」と書く */
export const MEXT_SOURCE = {
  title: "文部科学省「日本食品標準成分表（八訂）増補2023年」",
  url: "https://www.mext.go.jp/a_menu/syokuhinseibun/mext_00001.html",
  note: "を加工して作成(可食部100gあたり)",
} as const;

/** kalori の規約: 出典が kalori であることと、商品ページ(API が返す url)へのリンクが要る */
export const KALORI_SOURCE = {
  title: "Kalori",
  url: "https://kalori.jp/",
} as const;

/**
 * Open Food Facts の利用条件: ライセンス(ODbL)を示し、Open Food Facts へのリンク(商品ページでもよい)で出典を書く。
 * 公式の例文「Contains data from Open Food Facts, available under the Open Database License」に合わせる
 */
export const OFF_SOURCE = {
  title: "Open Food Facts",
  url: "https://world.openfoodfacts.org/",
  license: "Open Database License",
  licenseUrl: "https://opendatacommons.org/licenses/odbl/1.0/",
} as const;
