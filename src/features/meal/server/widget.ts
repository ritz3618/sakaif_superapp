/**
 * iPhone のウィジェットの「食事」パネル(2026-12-13 ユーザー要望。カロミルのウィジェットの見た目に合わせる)。
 * Scriptable のウィジェットの Parameter に「食事」と書くと出る(並べ方は共通部分の scriptable-widget.js)。
 *
 * - 自分(ログインしている人)の今日の分。上の段にカロリー(「1,234 / 2,100kcal」と「あと866kcal」)、
 *   その下に P・F・C の棒(「93.7 / 182.0g」、棒、「あと88.3g」)、下の段に食事区分のボタン(押すとその区分の記録の画面)。
 * - ボタンは、1日の画面に出している食事区分と同じ(使う人の設定に合わせる)。記録のある区分は色を付ける。
 * - 達成の判定と言い方は、1日の画面の栄養サマリーと同じ(13-5: タンパク質は目標以上、脂質と炭水化物は ±10% 以内)。
 *   カロミルに合わせて、タンパク質の不足は赤、脂質・炭水化物の残りは緑にする。切れ食いの日は、超えても赤にしない。
 * - 2026-12-21(ユーザー決定): 大サイズに重ねたとき(Parameter「筋トレ+食事」)は、上に今日の歩数と消費カロリーの1行
 *   (「8,532歩」「歩行 210kcal」「筋トレ 380kcal」「消費 2,650kcal」)。値は1日の画面の「収支」と同じ(shared/energy.ts)。
 *   歩行と筋トレは、ふだんの日より増えた分。消費は、運動しない日の維持カロリー + 歩行 + 筋トレ。出せない値は「−」。
 */
import type { WidgetFact, WidgetGauge, WidgetPanelValue } from "../../../core/shared/widget";
import { importedNutrients } from "../shared/health";
import { pfcAchievement, sumEntries } from "../shared/nutrition";
import type { Achievement, DayState, EnergyState, Nutrients, SlotId } from "../shared/types";

export const MEAL_PANEL_KEY = "today";

/** ボタンの絵(SF Symbols の名前)。間食は時間帯で絵を変える(同じ絵が並ばないように) */
export const SLOT_SYMBOLS: Record<SlotId, string> = {
  breakfast: "sunrise.fill",
  am_snack: "mug.fill",
  lunch: "sun.max.fill",
  pm_snack: "birthday.cake.fill",
  dinner: "moon.stars.fill",
  snack: "cup.and.saucer.fill",
};

/** ボタンの絵の下の1文字(2026-12-13 ユーザー要望: 朝・昼・間・夕) */
export const SLOT_CAPTIONS: Record<SlotId, string> = {
  breakfast: "朝",
  am_snack: "間",
  lunch: "昼",
  pm_snack: "間",
  dinner: "夕",
  snack: "間",
};

/** 棒の色(Scriptable の絵の中ではダーク・ライトで変わる色が使えないので、どちらの背景でも読める中間の色) */
const COLORS = { kcal: "#e8890c", protein: "#e64980", fat: "#f2b705", carbs: "#4c8ef7" } as const;

const MACROS = [
  { key: "protein", label: "P" },
  { key: "fat", label: "F" },
  { key: "carbs", label: "C" },
] as const;

const kcalText = (n: number) => Math.round(n).toLocaleString("ja-JP");
const gramText = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const gramShort = (n: number) => `${Math.round(n)}g`;

/** その日の摂取量(1日の画面と同じ: 記録が無い日は、ヘルスケアから取り込んだ合計) */
export function dayIntake(day: DayState): Nutrients {
  const imported = day.entries.length === 0 ? importedNutrients(day.health?.imported ?? undefined) : null;
  return imported ?? sumEntries(day.entries);
}

function macroGauge(key: "protein" | "fat" | "carbs", label: string, value: number, goal: number | null, status: Achievement | null, relaxed: boolean): WidgetGauge {
  const base = { label, value, goal, valueText: gramText(value), color: COLORS[key] };
  if (goal === null || status === null) return { ...base, goalText: null, note: null, shortNote: null, tone: "normal" };
  const diff = Math.abs(value - goal);
  const goalText = `${gramText(goal)}g`;
  if (status === "over") {
    return { ...base, goalText, note: `${gramText(diff)}g 多い`, shortNote: `超過${gramShort(diff)}`, tone: relaxed ? "normal" : "warn" };
  }
  if (status === "ok") {
    const under = value < goal;
    return { ...base, goalText, note: under ? `あと${gramText(diff)}g` : "達成", shortNote: under ? `あと${gramShort(diff)}` : "達成", tone: "ok" };
  }
  // 足りない: タンパク質は赤(食べたい)、脂質・炭水化物は緑(まだ食べられる)。カロミルと同じ
  return { ...base, goalText, note: `あと${gramText(diff)}g`, shortNote: `あと${gramShort(diff)}`, tone: key === "protein" ? "warn" : "ok" };
}

/** 歩数と消費カロリーの1行(上のコメント)。消費カロリーが読めなければ出さない */
export function energyFacts(energy: EnergyState | null | undefined): WidgetFact[] | null {
  if (!energy) return null;
  const est = energy.dayEstimate;
  const steps = energy.activity?.steps ?? null;
  const walking = est ? est.walking : (energy.walking?.kcal ?? null);
  const exercise = est ? est.exercise : energy.exercised ? energy.exercise.kcal : 0;
  const text = (n: number | null) => (n === null ? "−" : kcalText(n));
  return [
    { label: null, value: text(steps), unit: "歩" },
    { label: "歩行", value: text(walking), unit: "kcal" },
    { label: "筋トレ", value: text(exercise), unit: "kcal" },
    { label: "消費", value: text(est ? est.kcal : null), unit: "kcal" },
  ];
}

/** 1日の画面の状態から、ウィジェットのパネルを作る(純粋な計算。テストで確かめる) */
export function mealPanel(day: DayState, energy?: EnergyState | null): WidgetPanelValue {
  const intake = dayIntake(day);
  const goal = day.goal;
  const relaxed = day.dayMode?.mode === "free";
  const achievement = goal ? pfcAchievement(intake, goal) : null;
  const left = goal ? goal.kcal - intake.kcal : null;
  const total: WidgetGauge = {
    label: "kcal",
    value: intake.kcal,
    goal: goal?.kcal ?? null,
    valueText: kcalText(intake.kcal),
    goalText: goal ? `${kcalText(goal.kcal)}kcal` : null,
    note: left === null ? null : left >= 0 ? `あと${kcalText(left)}kcal` : `${kcalText(-left)}kcal オーバー`,
    tone: left !== null && left < 0 && !relaxed ? "warn" : "normal",
    color: COLORS.kcal,
  };
  const gauges = MACROS.map((m) => macroGauge(m.key, m.label, intake[m.key], goal ? goal[m.key] : null, achievement?.[m.key] ?? null, relaxed));
  const recorded = new Set(day.entries.map((e) => e.slot));
  const person = `person=${day.personId}`;
  const inlineMacros = `P${Math.round(intake.protein)} F${Math.round(intake.fat)} C${Math.round(intake.carbs)}`;
  return {
    key: MEAL_PANEL_KEY,
    title: "今日",
    total,
    gauges,
    buttons: day.slots.map((s) => ({
      icon: SLOT_SYMBOLS[s.id],
      label: s.label,
      caption: SLOT_CAPTIONS[s.id],
      // 日付は付けない(ウィジェットの更新が日をまたいで遅れても、押した日の記録になるように。記録の画面が今日にする)
      subPath: `add/?${person}&slot=${s.id}`,
      done: recorded.has(s.id),
    })),
    inline: goal ? `${kcalText(intake.kcal)}/${kcalText(goal.kcal)}kcal ${inlineMacros}` : `${kcalText(intake.kcal)}kcal ${inlineMacros}`,
    subPath: `?${person}`,
    message: goal ? null : "目標を決めると、あと何 g 食べられるかが出ます",
    facts: energyFacts(energy),
  };
}
