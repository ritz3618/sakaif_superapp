/**
 * iPhone のウィジェットの「筋トレ」パネル(中サイズ)。Scriptable のウィジェットの Parameter に「筋トレ」と書くと出る。
 * - 2026-12-19 PR #102: 最初の形(7日間の負荷量・部位3つ・ボタン5つ)。
 * - 2026-12-19 作り直し(ユーザー決定「負荷量はこんなに大々的にいらない。ほしいのは各部位の進捗と記録への動線。ボタンもこんなにいらない」):
 *   - 負荷量はやめる。
 *   - 部位の状況の部位を、小さな枠で4列×2段(8つまで)に並べる。並びはホームの「部位の状況」と同じ(場所が変わらない方が読みやすい。Claude の判断)。
 *     目標が9つ以上あるときは、いまやるとよい順(rankCharges)の上から8つを、同じ並びで出す。
 *     枠は、7日間のセット数・棒(区切りは目標の上限)・「そろそろ」か「〇日前」と目標の幅。
 *   - 部位の枠を押すと、その日の種目の選択を、その部位の所で開く(記録への動線。Claude の判断)。
 *   - ボタンは「記録する」(今日の種目の選択)と「続き」(いちばん最近の種目)の2つだけ。
 *   - 押し先は、押したときに画面が調べて開く(/go/today/・/go/last/)。ウィジェットの更新は遅れるので、日付や種目を埋め込まない。
 * - ウィジェットは、使っている本人の記録だけ(家族のタブとは関係ない)。
 */
import type { WidgetGauge, WidgetPanelValue } from "../../../core/shared/widget";
import { chargeLabel, type PartCharge } from "../shared/catalog";
import { majorLabel } from "../shared/exercises";

export const TRAINING_PANEL_KEY = "week";

/** 棒の色(Scriptable の絵の中ではダーク・ライトで変わる色が使えないので、どちらの背景でも読める中間の色) */
const PART_COLORS: Record<PartCharge["major"], string> = {
  chest: "#7cb518",
  back: "#12a39a",
  legs: "#e8890c",
  shoulders: "#7c5cff",
  arms: "#e64980",
  abs: "#c9a400",
};

/** 中サイズの1列(幅 90px ほど)に入る短い名前。肩は「肩横」のように、ほかは下の部位の名前だけ。4文字まで */
export function shortPartLabel(c: Pick<PartCharge, "major" | "subLabel">): string {
  if (!c.subLabel) return majorLabel(c.major);
  const name = c.major === "shoulders" ? `肩${c.subLabel.replace(/ろ$/, "")}` : c.subLabel;
  return [...name].slice(0, 4).join("");
}

/** いまやるとよい順に並べる(上のコメントの順) */
export function rankCharges(charges: readonly PartCharge[]): PartCharge[] {
  const group = (c: PartCharge) => (c.due && c.daysSince !== null ? 0 : c.sets7 < c.weeklySets[0] ? 1 : c.daysSince === null ? 2 : 3);
  const overdue = (c: PartCharge) => (c.daysSince ?? 0) / Math.max(1, c.intervalDays);
  const shortfall = (c: PartCharge) => 1 - c.sets7 / Math.max(1, c.weeklySets[0]);
  return [...charges].sort((a, b) => {
    const g = group(a) - group(b);
    if (g !== 0) return g;
    if (group(a) === 0) return overdue(b) - overdue(a);
    if (group(a) === 1) return shortfall(b) - shortfall(a) || (b.daysSince ?? 0) - (a.daysSince ?? 0);
    return (b.daysSince ?? 0) - (a.daysSince ?? 0);
  });
}

/**
 * 部位の枠。値は7日間のセット数。棒の区切りは目標の上限(上限を超えた分は赤くなる = やりすぎ。Claude の判断)。
 * 目標の幅(「10–14」)は2段目の右に小さく出す。一言は「そろそろ」(赤)か「〇日前」(下限に届いていれば緑)
 */
function partGauge(c: PartCharge): WidgetGauge {
  const [lo, hi] = c.weeklySets;
  const due = c.due && c.daysSince !== null;
  const note = c.daysSince === null ? "記録なし" : due ? "そろそろ" : c.daysSince === 0 ? "今日" : `${c.daysSince}日前`;
  return {
    label: shortPartLabel(c),
    value: c.sets7,
    goal: hi > 0 ? hi : null,
    valueText: String(c.sets7),
    goalText: `${lo}–${hi}`,
    note,
    shortNote: due ? "そろそろ" : null,
    tone: due ? "warn" : c.sets7 >= lo && lo > 0 ? "ok" : "normal",
    color: PART_COLORS[c.major],
    // 押すと、その日の種目の選択を、この部位の所で開く
    subPath: `go/today/?part=${c.major}`,
  };
}

export interface TrainingPanelInput {
  /** ホームの「部位の状況」と同じ並び */
  charges: readonly PartCharge[];
  /** 今日の記録があるか */
  trainedToday: boolean;
}

/** 出す部位(8つまで。多ければ、いまやるとよい順の上から8つを、元の並びで) */
export function widgetCharges(charges: readonly PartCharge[]): PartCharge[] {
  if (charges.length <= 8) return [...charges];
  const keep = new Set(rankCharges(charges).slice(0, 8).map((c) => c.key));
  return charges.filter((c) => keep.has(c.key));
}

/** パネルを作る(純粋な計算。テストで確かめる) */
export function trainingPanel(input: TrainingPanelInput): WidgetPanelValue {
  const due = rankCharges(input.charges).filter((c) => c.due && c.daysSince !== null);
  return {
    key: TRAINING_PANEL_KEY,
    title: null,
    total: null,
    gauges: widgetCharges(input.charges).map(partGauge),
    buttons: [
      { icon: "plus.circle.fill", label: "記録する", caption: "記録する", subPath: "go/today/", done: input.trainedToday },
      { icon: "arrow.uturn.forward.circle.fill", label: "続き", caption: "続き", subPath: "go/last/" },
    ],
    inline: due.length > 0 ? `${due.slice(0, 3).map((c) => chargeLabel(c)).join("・")}そろそろ` : "そろそろの部位なし",
    subPath: null,
    message: input.charges.length === 0 ? "設定の「部位の目標」で目標を決めると、部位の進み具合が出ます" : null,
  };
}
