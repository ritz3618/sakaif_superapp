/**
 * 体重と摂取量の分析(第二段階。引き継ぎメモ 13-6・13-9 のユーザー決定 2026-12-08)。純粋な関数。
 *
 * 推定消費カロリー(実測ベース):
 *   期間中の平均摂取カロリー − 体重の変化(kg/日)× 7,200。体重の増減はすべて脂肪とみなす(13-6)。
 *   体重の変化は、期間中の毎日の体重(その日いちばん早い値)に引いた直線(最小二乗法)の傾き。
 *   平均摂取カロリーは、記録のあった日だけの平均。記録のあった日が期間の8割未満なら「精度が低い」と出す。
 *   記録のあった日が14日に満たないうちは、数字を出さない。体重が2日分以上・7日以上の幅で無いときも出さない。
 * 基礎代謝(確定): 標準はミフリン・セントジョー式、オプションでカッチ・マッカードル式(手入力の体脂肪率が要る)。
 * 体重予測: 1日の変化 =(直近7日の平均摂取 − 推定消費カロリー)÷ 7,200。直線の今日の値から 90日先まで。
 * 週平均・ふりかえり: 週は月曜から日曜。
 */
import { pfcAchievement, ZERO, add } from "./nutrition";
import type { BmrFormula, BmrResult, DayIntake, Nutrients, Prediction, Sex, TdeeResult, WeekSummary } from "./types";

export const KCAL_PER_KG = 7200;

/** 食べた量がわかる日(SABU6 で記録した日か、ヘルスケアから取り込んだ日) */
export const hasIntake = (d: Pick<DayIntake, "entries" | "imported">) => d.entries > 0 || d.imported;
export const TDEE_PERIODS = [14, 28, 56] as const;
export const DEFAULT_TDEE_PERIOD = 28;
export const MIN_RECORDED_DAYS = 14;
export const LOW_COVERAGE = 0.8;
export const PREDICTION_DAYS = 90;
export const RECENT_DAYS = 7;
/** 1日の変化がこれより小さければ「ほとんど変わらない」(週 0.05kg 未満) */
const FLAT_KG_PER_DAY = 0.05 / 7;

const DAY_MS = 86_400_000;
export const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
export const dateOf = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const addDays = (date: string, days: number) => dateOf(dayNumber(date) + days);

/** 直線(最小二乗法)。点が2つ未満か、x がすべて同じなら null */
export function linearFit(points: readonly { x: number; y: number }[]): { slope: number; intercept: number } | null {
  if (points.length < 2) return null;
  const n = points.length;
  const mx = points.reduce((s, p) => s + p.x, 0) / n;
  const my = points.reduce((s, p) => s + p.y, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (const p of points) {
    sxx += (p.x - mx) ** 2;
    sxy += (p.x - mx) * (p.y - my);
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx };
}

/** 体重の直線(x は日付の通し番号)。2日分以上・minSpan 日以上の幅が無ければ null */
export function weightLine(days: readonly Pick<DayIntake, "date" | "weight">[], minSpan = 7): { slope: number; at(date: string): number } | null {
  const points = days.filter((d) => d.weight !== null).map((d) => ({ x: dayNumber(d.date), y: d.weight! }));
  if (points.length < 2) return null;
  const span = Math.max(...points.map((p) => p.x)) - Math.min(...points.map((p) => p.x));
  if (span < minSpan) return null;
  const fit = linearFit(points);
  if (!fit) return null;
  return { slope: fit.slope, at: (date) => fit.slope * dayNumber(date) + fit.intercept };
}

/** 推定消費カロリー。days は期間中の日(記録の無い日を含んでも含まなくてもよい) */
export function estimateTdee(days: readonly DayIntake[], period: number): TdeeResult {
  const recorded = days.filter(hasIntake);
  if (recorded.length < MIN_RECORDED_DAYS) return { status: "too_few_records", recordedDays: recorded.length, needed: MIN_RECORDED_DAYS };
  const line = weightLine(days);
  if (!line) return { status: "too_few_weights" };
  const avgIntake = recorded.reduce((s, d) => s + d.intake.kcal, 0) / recorded.length;
  const coverage = recorded.length / period;
  return {
    status: "ok",
    kcal: Math.round(avgIntake - line.slope * KCAL_PER_KG),
    avgIntake: Math.round(avgIntake),
    kgPerWeek: Math.round(line.slope * 7 * 100) / 100,
    coverage: Math.round(coverage * 100) / 100,
    lowAccuracy: coverage < LOW_COVERAGE,
  };
}

/** 満年齢 */
export function ageOn(birthDate: string, today: string): number {
  const [by, bm, bd] = birthDate.split("-").map(Number) as [number, number, number];
  const [ty, tm, td] = today.split("-").map(Number) as [number, number, number];
  return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
}

/**
 * 基礎代謝(kcal/日)。
 * ミフリン・セントジョー式: 10 × 体重 + 6.25 × 身長 − 5 × 年齢 + 5(男性)/ − 161(女性)
 * カッチ・マッカードル式: 370 + 21.6 × 除脂肪体重(体重 ×(1 − 体脂肪率))
 */
export function bmr(
  formula: BmrFormula,
  input: { sex: Sex | null; age: number | null; heightCm: number | null; weight: number | null; bodyFat: number | null },
): BmrResult {
  const missing: string[] = [];
  if (input.weight === null) missing.push("体重");
  if (formula === "katch") {
    if (input.bodyFat === null) missing.push("体脂肪率(体重の画面で手入力)");
    if (missing.length > 0) return { formula, kcal: null, missing };
    return { formula, kcal: Math.round(370 + 21.6 * input.weight! * (1 - input.bodyFat! / 100)), missing };
  }
  if (input.sex === null) missing.push("性別");
  if (input.age === null) missing.push("生年月日");
  if (input.heightCm === null) missing.push("身長");
  if (missing.length > 0) return { formula, kcal: null, missing };
  const base = 10 * input.weight! + 6.25 * input.heightCm! - 5 * input.age!;
  return { formula, kcal: Math.round(base + (input.sex === "male" ? 5 : -161)), missing };
}

/** 体重予測 */
export function predictWeight(input: {
  days: readonly DayIntake[];
  today: string;
  tdee: number;
  targetWeight: number | null;
  /** いちばん新しい手入力の体脂肪率と、そのときの体重 */
  bodyFat: { percent: number; weight: number } | null;
  bodyFatTarget: number | null;
}): Prediction | null {
  const line = weightLine(input.days);
  if (!line) return null;
  // 直近7日は、食べ終わっていない今日を除いた昨日までの7日
  const recentFrom = addDays(input.today, -RECENT_DAYS);
  const recent = input.days.filter((d) => d.date >= recentFrom && d.date < input.today && hasIntake(d));
  if (recent.length === 0) return null;
  const recentIntake = recent.reduce((s, d) => s + d.intake.kcal, 0) / recent.length;
  const kgPerDay = (recentIntake - input.tdee) / KCAL_PER_KG;
  const today = line.at(input.today);
  const points: { date: string; kg: number }[] = [];
  for (let d = 0; d <= PREDICTION_DAYS; d += 7) points.push({ date: addDays(input.today, d), kg: round2(today + kgPerDay * d) });
  const target = input.targetWeight;
  let direction: Prediction["direction"] = null;
  let targetDate: string | null = null;
  if (target !== null) {
    const gap = target - today;
    if (Math.abs(gap) < 0.1) direction = "reached";
    else if (Math.abs(kgPerDay) < FLAT_KG_PER_DAY) direction = "flat";
    else if (Math.sign(gap) === Math.sign(kgPerDay)) {
      direction = "toward";
      targetDate = addDays(input.today, Math.ceil(gap / kgPerDay));
    } else direction = "away";
  }
  let bodyFat: Prediction["bodyFat"] = null;
  if (input.bodyFat && input.bodyFatTarget !== null) {
    // 減った体重はすべて脂肪とみなす: (脂肪 − Δ) ÷ (体重 − Δ) = 目標 から Δ を出す
    const t = input.bodyFatTarget / 100;
    const fat = (input.bodyFat.weight * input.bodyFat.percent) / 100;
    const loss = (fat - t * input.bodyFat.weight) / (1 - t);
    const lossFromToday = loss - (input.bodyFat.weight - today);
    let date: string | null = null;
    if (lossFromToday <= 0) date = input.today;
    else if (kgPerDay < -FLAT_KG_PER_DAY) date = addDays(input.today, Math.ceil(lossFromToday / -kgPerDay));
    bodyFat = { current: input.bodyFat.percent, target: input.bodyFatTarget, date };
  }
  return { recentIntake: Math.round(recentIntake), kgPerDay: round3(kgPerDay), today: round2(today), points, targetWeight: target, targetDate, direction, bodyFat };
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** その日の月曜 */
export function mondayOf(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((dow + 6) % 7));
}

const avg = (list: readonly Nutrients[]): Nutrients | null => {
  if (list.length === 0) return null;
  const total = list.reduce(add, ZERO);
  return { kcal: total.kcal / list.length, protein: total.protein / list.length, fat: total.fat / list.length, carbs: total.carbs / list.length };
};

/** 1週間(start = 月曜)のまとめ */
export function summarizeWeek(days: readonly DayIntake[], start: string, today: string | null = null): WeekSummary {
  const end = addDays(start, 6);
  const week = days.filter((d) => d.date >= start && d.date <= end);
  // 食事は、食べ終わっていない今日(と先の日)を数えない。体重の変化は今日の記録も使う
  const recorded = week.filter((d) => hasIntake(d) && (today === null || d.date < today));
  const judged = recorded.filter((d) => d.goal && d.dayMode !== "free");
  let achievedDays = 0;
  const overDays = { kcal: 0, fat: 0, carbs: 0 };
  for (const d of judged) {
    const a = pfcAchievement(d.intake, d.goal!);
    if (a.protein === "ok" && a.fat === "ok" && a.carbs === "ok") achievedDays += 1;
    if (d.intake.kcal > d.goal!.kcal) overDays.kcal += 1;
    if (a.fat === "over") overDays.fat += 1;
    if (a.carbs === "over") overDays.carbs += 1;
  }
  const line = weightLine(week, 3);
  return {
    start,
    recordedDays: recorded.length,
    avgIntake: avg(recorded.map((d) => d.intake)),
    avgGoal: avg(recorded.filter((d) => d.goal).map((d) => d.goal!)),
    achievedDays,
    judgedDays: judged.length,
    overDays,
    weightChange: line ? round2(line.slope * 7) : null,
  };
}

/** 新しい週から count 週分(今週を含む) */
export function recentWeeks(days: readonly DayIntake[], today: string, count: number): WeekSummary[] {
  const monday = mondayOf(today);
  return Array.from({ length: count }, (_, i) => summarizeWeek(days, addDays(monday, -7 * i), today));
}
