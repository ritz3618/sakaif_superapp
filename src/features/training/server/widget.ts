/**
 * iPhone のウィジェットの「筋トレ」パネル(2026-12-19 ユーザー決定「中サイズを作って。小サイズはいったんいい。共通ウィジェットは不要」)。
 * Scriptable のウィジェットの Parameter に「筋トレ」と書くと出る(並べ方は共通部分の scriptable-widget.js。食事のパネルと同じ形)。
 *
 * - 上の段: 7日間の負荷量と、その前の4週(8〜35日前)の1週あたりの平均との比べ。
 *   ホームの「今週」(日曜から)は週の初めに毎回小さくなるので、部位の状況と同じ「今日までの7日間」で数える(Claude の判断)。
 * - 棒3本: 部位の状況の中で、いまやるとよい部位の上から3つ。棒は7日間のセット数と目標の下限、右に「そろそろ」か「〇日前」。
 *   並べ方(Claude の判断): そろそろ(間隔の目安を過ぎた割合の大きい順) → 目標の下限に足りない → 記録なし → 残り(前回からの日数の長い順)。
 * - ボタン: 今日(種目の選択)・続き(いちばん最近の種目)・部位(部位ごと)・分析・写真。
 *   今日と続きは、押したときに画面がその場で調べて開く(/go/today/・/go/last/)。ウィジェットの更新は遅れるので、日付や種目を埋め込まない。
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
const LOAD_COLOR = "#7cb518";

const tons = (kg: number) => (kg / 1000).toFixed(2);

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

function partGauge(c: PartCharge): WidgetGauge {
  const [lo, hi] = c.weeklySets;
  const due = c.due && c.daysSince !== null;
  const note = c.daysSince === null ? "記録なし" : due ? "そろそろ" : c.daysSince === 0 ? "今日" : `${c.daysSince}日前`;
  return {
    label: shortPartLabel(c),
    value: c.sets7,
    goal: lo > 0 ? lo : null,
    valueText: String(c.sets7),
    goalText: `${lo}–${hi}`,
    note,
    shortNote: due ? "そろそろ" : null,
    tone: due ? "warn" : c.sets7 >= lo ? "ok" : "normal",
    color: PART_COLORS[c.major],
  };
}

export interface TrainingPanelInput {
  /** 今日までの7日間の負荷量(kg) */
  load7: number;
  /** その前の4週(8〜35日前)の負荷量の合計(kg) */
  loadPrev28: number;
  charges: readonly PartCharge[];
  /** 今日の記録があるか */
  trainedToday: boolean;
  /** 今日の定点写真があるか */
  photoToday: boolean;
}

/** パネルを作る(純粋な計算。テストで確かめる) */
export function trainingPanel(input: TrainingPanelInput): WidgetPanelValue {
  const avg = input.loadPrev28 / 4;
  const ratio = avg > 0 ? Math.round((input.load7 / avg) * 100) : null;
  const ranked = rankCharges(input.charges);
  const due = ranked.filter((c) => c.due && c.daysSince !== null);
  const total: WidgetGauge = {
    label: "t",
    value: input.load7,
    goal: avg > 0 ? avg : null,
    valueText: tons(input.load7),
    goalText: null,
    note: ratio === null ? null : `4週平均の${ratio}%`,
    tone: "normal",
    color: LOAD_COLOR,
  };
  const dueText = due.length > 0 ? `・${due.slice(0, 2).map((c) => chargeLabel(c)).join("・")}そろそろ` : "";
  return {
    key: TRAINING_PANEL_KEY,
    title: "7日間",
    total,
    gauges: ranked.slice(0, 3).map(partGauge),
    buttons: [
      { icon: "plus.circle.fill", label: "今日", caption: "今日", subPath: "go/today/", done: input.trainedToday },
      { icon: "arrow.uturn.forward.circle.fill", label: "続き", caption: "続き", subPath: "go/last/" },
      { icon: "calendar", label: "部位ごと", caption: "部位", subPath: "history/" },
      { icon: "chart.xyaxis.line", label: "分析", caption: "分析", subPath: "analysis/" },
      { icon: "camera.fill", label: "写真", caption: "写真", subPath: "photos/", done: input.photoToday },
    ],
    inline: `7日間 ${tons(input.load7)}t${dueText}`,
    subPath: null,
    message: input.charges.length === 0 ? "設定の「部位の目標」で目標を決めると、部位の棒が出ます" : null,
  };
}
