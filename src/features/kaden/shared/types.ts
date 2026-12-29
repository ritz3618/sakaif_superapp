/** さぶリモの、サーバーと画面のやり取り。機器の ID(2社の側のもの)は画面に返さない。 */

export interface KadenItem {
  name: string;
  /** API が返した種類の名前(例: "Color Bulb"、"Air Conditioner"、"AC") */
  type: string;
  /** 赤外線で操作する家電か */
  infrared: boolean;
  /** 一覧から取れたボタンの名前 */
  buttons: string[];
  /** 部屋・グループらしい項目(「項目名: 値」)。確認用 */
  roomHints: string[];
  /** 登録先の Nature Remo 本体の名前(Nature だけ) */
  hub: string | null;
}

export type ProviderResult =
  | {
      status: "ok";
      items: KadenItem[];
      /** 応答に入っていた項目の名前(値は含まない)。確認用 */
      fields: string[];
      /** 5分間に使える残りの回数(Nature だけ。分からなければ null) */
      remaining: number | null;
    }
  | { status: "unconfigured" }
  | { status: "error"; message: string };

export type Provider = "switchbot" | "nature";

/** bulb = 状態を読める電球、light = 赤外線の照明 */
export type KadenKind = "bulb" | "aircon" | "light" | "tv";

export interface KadenRoom {
  id: number;
  name: string;
  /** 電球を SwitchBot のグループにしてある(代表の1つにだけ送る) */
  linked: boolean;
}

/** 操作できる家電 */
export interface KadenDevice {
  id: number;
  name: string;
  kind: KadenKind;
  /** null は、部屋が決まっていない */
  roomId: number | null;
  /** リモコンの画面に出さない */
  hidden: boolean;
  /** 最後にさぶリモから送った操作。赤外線の家電の本当の状態は分からない */
  last: { label: string; at: string } | null;
  /** エアコンに最後に送った設定(まだなら Nature に残っている設定。どちらも無ければ null) */
  aircon: AirconState | null;
  /** エアコンの運転ごとの、選べる温度(空なら、その運転では温度を選べない)。エアコンのほかは null */
  temps: Partial<Record<AirconMode, number[]>> | null;
  /** 照明の、つける・消す以外に使える操作 */
  extras: LightExtra[];
}

export interface AirconState {
  temperature: number;
  mode: AirconMode;
  fan: AirconFan;
}
export type AirconMode = "auto" | "cool" | "dry" | "fan" | "heat";
export type AirconFan = "auto" | "low" | "medium" | "high";
export type LightExtra = "brightnessDown" | "brightnessUp" | "colorDown" | "colorUp" | "night";

/** 画面から送る操作 */
export type KadenCommand =
  | { action: "on" | "off" }
  | { action: LightExtra }
  | { action: "brightness" | "colorTemperature"; value: number }
  | ({ action: "aircon"; power: boolean } & AirconState)
  /** テレビの電源(オンとオフが同じボタン) */
  | { action: "power" };

export interface SendItem {
  id: number;
  command: KadenCommand;
}

export interface SendResult {
  id: number;
  /** skipped = 少し前に「つける」を送った赤外線の照明なので、送らなかった */
  status: "sent" | "skipped" | "failed";
  message?: string;
}

export interface SendResponse {
  results: SendResult[];
  devices: KadenDevice[];
  /** 全部を送り終えるまでの時間(ミリ秒) */
  ms: number;
}

/** 電球の今の状態(読めるのは電球だけ) */
export interface BulbStatus {
  on: boolean;
  brightness: number | null;
  colorTemperature: number | null;
}
/** 家電の番号 → 状態。読めなかったものは null */
export type BulbStatuses = Record<number, BulbStatus | null>;

export interface KadenState {
  rooms: KadenRoom[];
  devices: KadenDevice[];
  /** 操作に要る情報がまだ無い(一覧の取り直しが要る) */
  needsRefresh: boolean;
}

export interface KadenList {
  state: KadenState;
  fetchedAt: string;
  switchbot: ProviderResult;
  nature: ProviderResult;
}
