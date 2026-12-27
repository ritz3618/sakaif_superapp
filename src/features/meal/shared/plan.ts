/**
 * その日の目標を決める(第二段階。引き継ぎメモ 13-5)。純粋な関数(画面とサーバーで共通)。
 *
 * 優先順(確定): その日だけの変更(チートデイ・切れ食い)> 曜日別 > 共通。
 * - 共通: effective_from がその日以前で、いちばん新しい行。それより前の日は、最初の目標で判定する。
 * - 曜日別: その曜日の、effective_from がその日以前で、いちばん新しい行。「共通に戻す」は inherit の行で表す
 *   (過去の日は、その日に有効だった設定で判定するため、行を消さずに足す)。
 * - チートデイ: 炭水化物の目標を「体重 × 体重1kgあたりの g」(初期値 7g)にし、増えた分だけカロリーの目標を上げる。
 *   脂質とタンパク質は変えない(確定)。もとの炭水化物の目標より少なくなるときは、もとの目標のまま。
 * - 切れ食い: 目標は変えない。画面で、超えても警告を出さない。
 * - 維持モード(2026-12-26): その日の消費の推定(energy)があれば、カロリーをそれにして、PFC を決め方から出し直す。
 *   チートデイは、その上に重ねる。
 */
import { applyPfcRule, DEFAULT_PFC_RULES } from "./goal-modes";
import { KCAL_PER_G, round1 } from "./nutrition";
import type { DayGoal, DayMode, Goal } from "./types";

/** チートデイの炭水化物の初期値(体重1kgあたりの g。13-5) */
export const DEFAULT_CHEAT_CARBS_PER_KG = 7;
export const CHEAT_CARBS_PER_KG_MIN = 1;
export const CHEAT_CARBS_PER_KG_MAX = 15;

export const WEEKDAY_LABELS = ["日", "月", "火", "水", "木", "金", "土"] as const;

/** 保存してある目標の行(曜日別の「共通に戻す」は inherit) */
export interface GoalRecord extends Goal {
  weekday: number;
  inherit: boolean;
}

/** 日付(YYYY-MM-DD)の曜日(0 = 日) */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** その日に有効な共通の目標 */
export function commonGoalOn(records: readonly GoalRecord[], date: string): Goal | null {
  const common = records.filter((r) => r.weekday === -1 && !r.inherit).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  return [...common].reverse().find((r) => r.effectiveFrom <= date) ?? common[0] ?? null;
}

/** その日に有効な曜日別の目標(「共通に戻す」のあとや、まだ決めていなければ null) */
export function weekdayGoalOn(records: readonly GoalRecord[], date: string): Goal | null {
  const day = weekdayOf(date);
  const found = records
    .filter((r) => r.weekday === day && r.effectiveFrom <= date)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  return found && !found.inherit ? found : null;
}

/** チートデイの炭水化物の目標(g) */
export function cheatCarbs(weight: number, carbsPerKg: number): number {
  return round1(weight * carbsPerKg);
}

/** その日だけの変更を、目標に反映する */
export function applyDayMode(base: Goal, mode: DayMode | null): Goal {
  if (!mode || mode.mode !== "cheat" || !mode.weight || !mode.carbsPerKg) return base;
  const carbs = Math.max(base.carbs, cheatCarbs(mode.weight, mode.carbsPerKg));
  return { ...base, carbs, kcal: Math.round(base.kcal + (carbs - base.carbs) * KCAL_PER_G.carbs) };
}

/** その日の消費の推定(維持モードの目標に使う)。weight は体重あたりの PFC に使う */
export interface DayEnergy {
  kcal: number;
  weight: number | null;
}

/** 維持モードの目標に、その日の消費の推定を入れる(ほかのモードや、推定が無ければそのまま) */
export function applyEnergy(goal: Goal, energy: DayEnergy | null | undefined): Goal {
  if (goal.mode !== "maintain" || !energy) return goal;
  const kcal = Math.round(energy.kcal);
  const weight = energy.weight ?? goal.weight;
  const { protein, fat, carbs } = applyPfcRule(goal.pfcRule ?? DEFAULT_PFC_RULES.maintain, kcal, weight);
  return { ...goal, kcal, protein, fat, carbs, weight };
}

/** その日の目標(energy は維持モードのときに使う、その日の消費の推定) */
export function resolveGoal(records: readonly GoalRecord[], date: string, mode: DayMode | null, energy?: DayEnergy | null): DayGoal {
  const weekday = weekdayGoalOn(records, date);
  const saved = weekday ?? commonGoalOn(records, date);
  const base = saved ? applyEnergy(saved, energy) : null;
  return {
    goal: base ? applyDayMode(base, mode) : null,
    base,
    source: weekday ? "weekday" : base ? "common" : null,
    dayMode: mode,
  };
}
