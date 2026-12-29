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

/** 操作できる家電の種類。null は、まだ操作できないもの */
export type KadenKind = "bulb" | "aircon" | "light" | "tv" | null;

/** 保存してある家電(一覧を取得したときに D1 に入れる) */
export interface KadenDevice {
  id: number;
  name: string;
  type: string;
  kind: KadenKind;
  /** 自分でボタンを登録した種類(DIY)か。ボタンの名前を指定して送れる */
  diy: boolean;
  /** 最後にさぶリモから送った操作。赤外線の家電の本当の状態は分からない */
  last: { label: string; at: string } | null;
  aircon: AirconState | null;
}

export interface AirconState {
  temperature: number;
  mode: AirconMode;
  fan: AirconFan;
}
export type AirconMode = "auto" | "cool" | "dry" | "fan" | "heat";
export type AirconFan = "auto" | "low" | "medium" | "high";

/** 画面から送る操作 */
export type KadenCommand =
  | { action: "on" | "off" }
  | { action: "brightness" | "colorTemperature"; value: number }
  | { action: "brightnessUp" | "brightnessDown" }
  | ({ action: "aircon"; power: boolean } & AirconState)
  /** 自分で登録したボタンを、名前で押す(DIY だけ) */
  | { action: "button"; name: string };

export interface CommandResult {
  device: KadenDevice;
  /** SwitchBot が受け付けるまでの時間(ミリ秒) */
  ms: number;
}

/** 電球の今の状態(読めるのは電球だけ) */
export interface BulbStatus {
  on: boolean;
  brightness: number | null;
  colorTemperature: number | null;
}

export interface KadenList {
  devices: KadenDevice[];
  fetchedAt: string;
  switchbot: ProviderResult;
  nature: ProviderResult;
}
