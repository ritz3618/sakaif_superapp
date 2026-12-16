/**
 * 消費カロリーの内訳(2026-12-10。2026-12-11 に作り直した。ユーザー指定)。1日の消費を、次の足し算で考える。
 *
 *   その日の消費 = 運動しない日の維持カロリー(B = 基礎代謝 + 生活)+ 歩行で増えた分 + 筋トレした日は 1回の筋トレの分(E)
 *
 * - 歩行で増えた分: 歩数から(1,000 歩 ≒ 10 分・3 メッツ)。座って休んでいるときの 1 メッツ分は B の側に入っているので、
 *   上乗せは (3 − 1) メッツ × 時間 × 体重 とする。
 * - E(1回の筋トレの分): (メッツ − 1) × 時間 × 体重。歩行と同じく、安静の 1 メッツ分は除く。
 *   メッツは人ごとに設定で変える。標準は 3.5(2024年版の身体活動のメッツ表 02054「いろいろな種目を 8〜15 回」)、
 *   高強度は 6.0(同 02050「パワーリフティング・ボディビルなど」)。
 *   時間は、その日の記録(meal_exercise.minutes)があればそれ、無ければ 1.5 時間(ユーザー指定。これまでの分は一律)。
 *   2026-12-16: 筋トレ記録のある日は、筋トレ記録の時間とメッツを使う(ユーザー決定。meal/server/training-link.ts)。
 *   筋トレ記録の無い日は、これまでどおり「した」の印と、人ごとのメッツ × 1.5 時間。
 *   体重は、その日の朝の体重(無ければ、いちばん新しい体重)。
 *   以前は食事と体重の記録から E を推定していた。しかし筋トレが週3〜4回で安定していると、E と「ふだんの消費のゆっくりした変化」を
 *   記録から見分けられない。実際の日程で試算すると、ふだんの消費が期間中に ±200 kcal 変わるだけで E が 980 や −380 になり、
 *   しかも幅は狭く出た(ずれた値を「確か」と出す)。そのため、記録からの推定はやめた。
 * - 運動込みの維持カロリー = 推定維持カロリー(食事と体重の記録から出す実測。昨日までの4週の平均)。
 * - B = 運動込みの維持カロリー − 4週の歩行の分の平均 − 4週の筋トレの分の平均。生活 = B − 基礎代謝。
 */
import { walkingMinutes, WALKING_METS } from "./activity";

/** 歩行で増えた分のメッツ(安静の 1 メッツを除く) */
export const WALKING_EXTRA_METS = WALKING_METS - 1;

/** 歩行で増えた分(kcal) */
export function walkingExtraKcal(steps: number, kg: number): number {
  return Math.round(WALKING_EXTRA_METS * (walkingMinutes(steps) / 60) * kg);
}

/** 筋トレのメッツ(標準と、設定で選べる目安) */
export const EXERCISE_METS_DEFAULT = 3.5;
export const EXERCISE_METS_MIN = 1.5;
export const EXERCISE_METS_MAX = 12;
export const EXERCISE_METS_PRESETS = [
  { mets: 3.5, short: "ふつう", label: "ふつう: いろいろな種目を 8〜15 回(標準)" },
  { mets: 6.0, short: "高強度", label: "高強度: パワーリフティング・ボディビルなど" },
] as const;
/** 筋トレの時間の記録が無い日の時間(分)。これまでの分は一律(ユーザー指定 2026-12-11) */
export const EXERCISE_MINUTES_DEFAULT = 90;

export function isExerciseMets(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= EXERCISE_METS_MIN && value <= EXERCISE_METS_MAX;
}

/** 1回の筋トレの分(kcal)= (メッツ − 1) × 時間 × 体重 */
export function exerciseKcal(mets: number, minutes: number | null, kg: number): number {
  return Math.round((mets - 1) * ((minutes ?? EXERCISE_MINUTES_DEFAULT) / 60) * kg);
}

export interface EnergyDay {
  date: string;
  /** その日いちばん早い時刻の体重 */
  weight: number | null;
  steps: number | null;
  exercised: boolean;
  /** 筋トレの時間(分)。記録が無ければ null(標準の時間で数える) */
  exerciseMinutes: number | null;
  /** その日のメッツ(筋トレ記録から)。無ければ人ごとのメッツ */
  exerciseMets?: number | null;
}

export type BaseEstimate =
  | { status: "ok"; kcal: number; walkAvg: number; exerciseAvg: number; exerciseDays: number; stepsDays: number }
  | { status: "no_measured" };

const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * 運動しない日の維持カロリー(B)= 推定維持カロリー − 4週の歩行の分の平均 − 4週の筋トレの分の平均。
 * days は推定維持カロリーと同じ4週(古い順)。kg は、その日の体重が無い日に使う体重。
 */
export function estimateBase(measured: number | null, days: readonly EnergyDay[], kg: number, mets: number): BaseEstimate {
  if (measured === null || days.length === 0) return { status: "no_measured" };
  const stepped = days.filter((d) => d.steps !== null);
  // 歩数の無い日は、歩数のある日の平均で埋める(1日も無ければ、歩行の分は数えない)
  const walkAvg = stepped.length > 0 ? mean(stepped.map((d) => walkingExtraKcal(d.steps!, d.weight ?? kg))) : 0;
  const exercised = days.filter((d) => d.exercised);
  const exerciseAvg = exercised.reduce((s, d) => s + exerciseKcal(d.exerciseMets ?? mets, d.exerciseMinutes, d.weight ?? kg), 0) / days.length;
  return {
    status: "ok",
    kcal: Math.round(measured - walkAvg - exerciseAvg),
    walkAvg: Math.round(walkAvg),
    exerciseAvg: Math.round(exerciseAvg),
    exerciseDays: exercised.length,
    stepsDays: stepped.length,
  };
}
