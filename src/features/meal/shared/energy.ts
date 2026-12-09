/**
 * 消費カロリーの内訳(2026-12-10)。1日の消費を、次の足し算で考える。
 *
 *   その日の消費 = 歩行も運動もしない日の維持カロリー(B)+ 歩行で増えた分 + 運動した日は 1回の運動の分(E)
 *
 * - 歩行で増えた分: 歩数から(1,000 歩 ≒ 10 分・3 メッツ)。座って休んでいるときの 1 メッツ分は B の側に入っているので、
 *   上乗せは (3 − 1) メッツ × 時間 × 体重 とする(「歩行による推定消費」は 3 メッツ分そのものなので、これとは別の数)。
 * - E(1回の運動の分): 次のどちらかで推定する。どちらも出せなければ「まだわからない」とする(推測で埋めない)。
 *   1. アクティブエネルギー(ヘルスケア)が届いている日があれば: 運動しなかった日の「歩数とアクティブエネルギーの関係」から、
 *      運動した日に、歩数から見込める分より多かった量の平均
 *   2. 食事と体重の記録から: 体重の変化 = 食べた量 − 消費 の積み重ね、という関係を、B と E を未知数にして最小二乗法で解く。
 *      運動した日としなかった日の差は、体重の日々の揺れ(0.3〜0.5 kg ≒ 2,000〜3,600 kcal)よりずっと小さい。
 *      試算(test/meal-energy.test.ts と同じ作りの架空のデータ)では、揺れ 0.3 kg で 8週ではほぼ出せず、半年で7割ほど出せる。
 *      そのため期間は半年にし、幅(標準誤差)が広いうちは出さない
 * - B: 推定維持カロリー(昨日までの4週の記録から)から、その4週の歩行の分と運動の分の平均を引く。
 *   4週の間に運動した日が無ければ、E がわからなくても出せる。
 *   E がまだわからないときは、運動の分を4週の平均で含めた値(推定維持カロリー − 歩行の分の平均)を代わりに使う。
 */
import { KCAL_PER_KG, linearFit } from "./analysis";
import { walkingMinutes, WALKING_METS } from "./activity";

/** 歩行で増えた分のメッツ(安静の 1 メッツを除く) */
export const WALKING_EXTRA_METS = WALKING_METS - 1;

/** 歩行で増えた分(kcal) */
export function walkingExtraKcal(steps: number, kg: number): number {
  return Math.round(WALKING_EXTRA_METS * (walkingMinutes(steps) / 60) * kg);
}

/** 1回の運動の分を推定する期間(日。半年) */
export const EXERCISE_PERIOD = 182;
export const EXERCISE_PERIOD_LABEL = "半年";
/** アクティブエネルギーから出すとき: 運動した日・しなかった日の最低の日数 */
export const ACTIVE_MIN_EXERCISE_DAYS = 3;
export const ACTIVE_MIN_REST_DAYS = 5;
/** 記録から出すとき: 体重の記録の日数・運動した日・しなかった日の最低の日数、許す幅(標準誤差 kcal) */
export const RECORDS_MIN_WEIGHTS = 14;
export const RECORDS_MIN_DAYS = 4;
export const RECORDS_MAX_SE = 120;
/** 記録から出すとき: 期間のうち、食事を記録した日の割合の最低 */
export const RECORDS_MIN_COVERAGE = 0.6;

export interface EnergyDay {
  date: string;
  /** その日に食べた kcal(記録の無い日は null) */
  intake: number | null;
  /** その日いちばん早い時刻の体重 */
  weight: number | null;
  steps: number | null;
  /** アクティブエネルギー(ヘルスケア) */
  active: number | null;
  exercised: boolean;
}

export type ExerciseEstimate =
  | { status: "ok"; kcal: number; low: number; high: number; source: "active" | "records"; exerciseDays: number }
  | { status: "no_exercise" }
  | { status: "too_few"; exerciseDays: number; restDays: number }
  | { status: "unclear"; exerciseDays: number };

const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** 3元の連立一次方程式(正規方程式)を解く。解けなければ null */
function solve3(m: number[][], v: number[]): number[] | null {
  const a = m.map((row, i) => [...row, v[i]!]);
  for (let c = 0; c < 3; c += 1) {
    let p = c;
    for (let r = c + 1; r < 3; r += 1) if (Math.abs(a[r]![c]!) > Math.abs(a[p]![c]!)) p = r;
    if (Math.abs(a[p]![c]!) < 1e-12) return null;
    [a[c], a[p]] = [a[p]!, a[c]!];
    for (let r = 0; r < 3; r += 1) {
      if (r === c) continue;
      const f = a[r]![c]! / a[c]![c]!;
      for (let k = c; k < 4; k += 1) a[r]![k]! -= f * a[c]![k]!;
    }
  }
  return a.map((row, i) => row[3]! / row[i]!);
}

/** 3×3 の逆行列の、指定した対角の値 */
function inverseDiag(m: number[][], i: number): number | null {
  const e = [0, 0, 0];
  e[i] = 1;
  const x = solve3(m, e);
  return x ? x[i]! : null;
}

/** アクティブエネルギーから(運動した日に、歩数から見込める分より多かった量の平均) */
function fromActive(days: readonly EnergyDay[], kg: number): ExerciseEstimate | null {
  const rest = days.filter((d) => !d.exercised && d.active !== null);
  const ex = days.filter((d) => d.exercised && d.active !== null);
  if (ex.length < ACTIVE_MIN_EXERCISE_DAYS || rest.length < ACTIVE_MIN_REST_DAYS) return null;
  const withSteps = rest.filter((d) => d.steps !== null);
  const fit = withSteps.length >= ACTIVE_MIN_REST_DAYS ? linearFit(withSteps.map((d) => ({ x: d.steps!, y: d.active! }))) : null;
  const restMean = mean(rest.map((d) => d.active!));
  const restWalk = withSteps.length > 0 ? mean(withSteps.map((d) => walkingExtraKcal(d.steps!, kg))) : 0;
  const expected = (d: EnergyDay) =>
    d.steps === null ? restMean : fit && fit.slope >= 0 ? fit.intercept + fit.slope * d.steps : restMean + walkingExtraKcal(d.steps, kg) - restWalk;
  const extra = ex.map((d) => d.active! - expected(d));
  const e = mean(extra);
  const sd = extra.length > 1 ? Math.sqrt(extra.reduce((s, x) => s + (x - e) ** 2, 0) / (extra.length - 1)) : 0;
  const se = sd / Math.sqrt(extra.length);
  const kcal = Math.max(0, Math.round(e));
  return { status: "ok", kcal, low: Math.max(0, Math.round(e - 2 * se)), high: Math.max(0, Math.round(e + 2 * se)), source: "active", exerciseDays: ex.length };
}

/**
 * 食事と体重の記録から(最小二乗法)。体重 W_t は、その日の朝までに食べた量と消費の差の積み重ねで決まる:
 *   W_t = W0 + (Σ_{d<t} (食べた量_d − 歩行の分_d) − B·t − E·(t までに運動した日数)) / 7,200
 * 記録の無い日の食べた量は、記録した日の平均で埋める。歩数の無い日の歩行の分は、歩数のある日の平均で埋める。
 */
function fromRecords(days: readonly EnergyDay[], kg: number): ExerciseEstimate {
  const exerciseDays = days.filter((d) => d.exercised).length;
  const restDays = days.length - exerciseDays;
  if (exerciseDays < RECORDS_MIN_DAYS || restDays < RECORDS_MIN_DAYS) return { status: "too_few", exerciseDays, restDays };
  const recorded = days.filter((d) => d.intake !== null);
  const weights = days.filter((d) => d.weight !== null).length;
  if (recorded.length < days.length * RECORDS_MIN_COVERAGE || weights < RECORDS_MIN_WEIGHTS) return { status: "unclear", exerciseDays };
  const intakeMean = mean(recorded.map((d) => d.intake!));
  const stepped = days.filter((d) => d.steps !== null);
  const walkMean = stepped.length > 0 ? mean(stepped.map((d) => walkingExtraKcal(d.steps!, kg))) : 0;
  const K = KCAL_PER_KG;
  // 正規方程式 AᵀA·β = Aᵀy(β = [W0, B, E]、行 = [1, −t/K, −X_t/K])
  const ata = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const aty = [0, 0, 0];
  const rows: { a: number[]; y: number }[] = [];
  let sum = 0;
  let count = 0;
  days.forEach((d, t) => {
    if (d.weight !== null) {
      const a = [1, -t / K, -count / K];
      const y = d.weight - sum / K;
      rows.push({ a, y });
      for (let i = 0; i < 3; i += 1) {
        aty[i]! += a[i]! * y;
        for (let j = 0; j < 3; j += 1) ata[i]![j]! += a[i]! * a[j]!;
      }
    }
    sum += (d.intake ?? intakeMean) - (d.steps !== null ? walkingExtraKcal(d.steps, kg) : walkMean);
    if (d.exercised) count += 1;
  });
  const beta = solve3(ata, aty);
  const inv = inverseDiag(ata, 2);
  if (!beta || inv === null || rows.length <= 3) return { status: "unclear", exerciseDays };
  const rss = rows.reduce((s, r) => s + (r.y - (r.a[0]! * beta[0]! + r.a[1]! * beta[1]! + r.a[2]! * beta[2]!)) ** 2, 0);
  const se = Math.sqrt((rss / (rows.length - 3)) * inv);
  const e = beta[2]!;
  if (!Number.isFinite(se) || se > RECORDS_MAX_SE || e < 0 || e > 1500) return { status: "unclear", exerciseDays };
  return { status: "ok", kcal: Math.round(e), low: Math.max(0, Math.round(e - 2 * se)), high: Math.round(e + 2 * se), source: "records", exerciseDays };
}

/** 1回の運動の分(E)。days は古い順で、まだ終わっていない日(今日)を含めない */
export function estimateExercise(days: readonly EnergyDay[], kg: number): ExerciseEstimate {
  const exerciseDays = days.filter((d) => d.exercised).length;
  if (exerciseDays === 0) return { status: "no_exercise" };
  return fromActive(days, kg) ?? fromRecords(days, kg);
}

export type BaseEstimate =
  | { status: "ok"; kcal: number; walkAvg: number; exerciseAvg: number; exerciseDays: number; stepsDays: number }
  | { status: "no_measured" }
  /** kcal は、運動の分を4週の平均で含めた値(推定維持カロリー − 歩行の分の平均) */
  | { status: "exercise_unknown"; kcal: number; walkAvg: number; exerciseDays: number; stepsDays: number };

/**
 * 歩行も運動もしない日の維持カロリー(B)= 推定維持カロリー − 4週の歩行の分の平均 − 4週の運動の分の平均。
 * days は推定維持カロリーと同じ4週(古い順)。
 */
export function estimateBase(measured: number | null, days: readonly EnergyDay[], kg: number, exercise: ExerciseEstimate): BaseEstimate {
  if (measured === null) return { status: "no_measured" };
  const stepped = days.filter((d) => d.steps !== null);
  // 歩数の無い日は、歩数のある日の平均で埋める(1日も無ければ、歩行の分は数えない)
  const walkAvg = stepped.length > 0 ? mean(stepped.map((d) => walkingExtraKcal(d.steps!, kg))) : 0;
  const exerciseDays = days.filter((d) => d.exercised).length;
  if (exerciseDays > 0 && exercise.status !== "ok")
    return { status: "exercise_unknown", kcal: Math.round(measured - walkAvg), walkAvg: Math.round(walkAvg), exerciseDays, stepsDays: stepped.length };
  const exerciseAvg = exerciseDays > 0 && exercise.status === "ok" ? (exercise.kcal * exerciseDays) / days.length : 0;
  return {
    status: "ok",
    kcal: Math.round(measured - walkAvg - exerciseAvg),
    walkAvg: Math.round(walkAvg),
    exerciseAvg: Math.round(exerciseAvg),
    exerciseDays,
    stepsDays: stepped.length,
  };
}
