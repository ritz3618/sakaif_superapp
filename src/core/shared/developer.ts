/**
 * 開発者向け設定(2026-12-02 ユーザー決定)。
 * - ふだんは見えない。設定画面の上の「設定」の文字を続けて10回押すと、右上に「開発者向け」のボタンが出る。
 *   一度出した人には、そのあともずっと出す(本人ごとに D1 に保存する。端末ごとには持たない)。
 * - 項目は、ここに宣言を足すだけで画面に並ぶ(今はオンとオフだけ)。
 * - 隠しているだけで、守りではない(ログインした人なら、URL を知っていれば開ける)。秘密の操作は置かない。
 */

export interface DeveloperOptionDef {
  key: string;
  group: string;
  label: string;
  description: string;
}

export const DEVELOPER_OPTIONS: readonly DeveloperOptionDef[] = [
  {
    key: "widgetForceCharacter",
    group: "ウィジェット",
    label: "小サイズで、いつもさぶろーを出す",
    description:
      "小サイズのウィジェットは、ふだんは差し迫ったもの(ミルクの目安や気圧の注意)を大きく出し、何も無いときだけさぶろーと一言を出します。オンにすると、いつもさぶろーと一言を出します(見た目の確認用。自分のウィジェットだけ)。",
  },
];

export type DeveloperOptions = Record<string, boolean>;

export interface DeveloperState {
  /** 「開発者向け」のボタンを出すか */
  enabled: boolean;
  options: DeveloperOptions;
}

export const DEVELOPER_PATH = "/settings/developer/";

/** 「設定」の文字を続けて押す回数と、続けて押したとみなす間隔 */
export const DEVELOPER_TAP_COUNT = 10;
export const DEVELOPER_TAP_INTERVAL_MS = 1500;

/** 押した時刻の並びから、続けて押した回数を数える(間隔が空いたら数え直す) */
export function consecutiveTaps(times: readonly number[], interval = DEVELOPER_TAP_INTERVAL_MS): number {
  let count = 0;
  for (let i = times.length - 1; i >= 0; i--) {
    if (i < times.length - 1 && times[i + 1]! - times[i]! > interval) break;
    count++;
  }
  return count;
}

/** 保存されていた値を、宣言にある項目だけ読む */
export function normalizeDeveloperState(value: unknown): DeveloperState {
  const v = (value && typeof value === "object" ? value : {}) as { enabled?: unknown; options?: unknown };
  const raw = (v.options && typeof v.options === "object" ? v.options : {}) as Record<string, unknown>;
  const options: DeveloperOptions = {};
  for (const def of DEVELOPER_OPTIONS) options[def.key] = raw[def.key] === true;
  return { enabled: v.enabled === true, options };
}
