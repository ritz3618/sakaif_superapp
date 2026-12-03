/**
 * 開発者向け設定(2026-12-02 ユーザー決定)。
 * - ふだんは見えない。設定画面の上の「設定」の文字を続けて10回押すと、右上に「開発者向け」のボタンが出る。
 *   一度出した人には、そのあともずっと出す(本人ごとに D1 に保存する。端末ごとには持たない)。
 * - 項目は、ここに宣言を足すだけで画面に並ぶ(今はオンとオフだけ)。
 * - 隠しているだけで、守りではない(ログインした人なら、URL を知っていれば開ける)。秘密の操作は置かない。
 */

export type DeveloperOptionDef = {
  key: string;
  group: string;
  label: string;
  description: string;
} & ({ type: "boolean" } | { type: "select"; default: string; options: { value: string; label: string }[] });

export const DEVELOPER_OPTIONS: readonly DeveloperOptionDef[] = [
  {
    key: "widgetCharacterOverlay",
    type: "select",
    group: "ウィジェットのさぶろー",
    label: "画像の上に重ねて出すもの",
    description:
      "注意になっている項目が無いときに出す、さぶろーの画像の上に重ねるものです(見た目を試すため。自分のウィジェットだけ)。",
    default: "none",
    options: [
      { value: "none", label: "画像だけ" },
      { value: "headline", label: "名前と生後の日数" },
      { value: "headline_line", label: "名前と生後の日数と、さぶろーの一言" },
    ],
  },
];

export type DeveloperOptions = Record<string, boolean | string>;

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
  for (const def of DEVELOPER_OPTIONS) {
    if (def.type === "boolean") options[def.key] = raw[def.key] === true;
    else options[def.key] = def.options.some((o) => o.value === raw[def.key]) ? (raw[def.key] as string) : def.default;
  }
  return { enabled: v.enabled === true, options };
}
