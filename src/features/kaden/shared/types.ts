/** さぶリモの、サーバーと画面のやり取り。機器の ID は画面に返さない。 */

export interface KadenItem {
  name: string;
  /** API が返した種類の名前(例: "Color Bulb"、"Air Conditioner"、"AC") */
  type: string;
  /** 赤外線で操作する家電か */
  infrared: boolean;
  /** 一覧から取れたボタンの名前 */
  buttons: string[];
  /** 部屋・グループらしい項目(「項目名: 値」)。手順2の確認用 */
  roomHints: string[];
  /** 登録先の Nature Remo 本体の名前(Nature だけ) */
  hub: string | null;
}

export type ProviderResult =
  | {
      status: "ok";
      items: KadenItem[];
      /** 応答に入っていた項目の名前(値は含まない)。手順2の確認用 */
      fields: string[];
      /** 5分間に使える残りの回数(Nature だけ。分からなければ null) */
      remaining: number | null;
    }
  | { status: "unconfigured" }
  | { status: "error"; message: string };

export interface KadenList {
  fetchedAt: string;
  switchbot: ProviderResult;
  nature: ProviderResult;
}
