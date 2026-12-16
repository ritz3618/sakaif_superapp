/**
 * 第二段階のサーバー側の組み立て: その日の目標(優先順の判定)・日ごとの摂取量・分析・週のふりかえり。
 * 計算は shared/plan.ts と shared/analysis.ts(純粋な関数)。ここは D1 から読んで渡すだけ。
 */
import { addDays, bmr, ageOn, hasIntake, DEFAULT_TDEE_PERIOD, estimateTdee, mondayOf, predictWeight, recentWeeks, summarizeWeek, RECENT_DAYS } from "../shared/analysis";
import { weeklyReviewLines } from "../shared/comments";
import { commonGoalOn, resolveGoal, type GoalRecord } from "../shared/plan";
import { activityFactor, toActivityLevel, walkingMinutes } from "../shared/activity";
import { estimateBase, EXERCISE_METS_DEFAULT, EXERCISE_MINUTES_DEFAULT, exerciseKcal, walkingExtraKcal, type EnergyDay } from "../shared/energy";
import type { Analysis, BodyProfile, DayGoal, DayIntake, EnergyState, WeeklyReview } from "../shared/types";
import { activityBetween, exerciseBetween } from "./activity";
import { trainingDaysBetween, type TrainingDay } from "./training-link";
import type { SharedData } from "../../../core/server/feature-api";
import { dailyIntake, dayModesBetween, goalRecords, type PersonRow } from "./repo";
import { firstWeights, latestBodyFat, latestWeight } from "./weights";

const ZERO = { kcal: 0, protein: 0, fat: 0, carbs: 0 };

export function bodyProfileOf(row: Pick<PersonRow, "sex" | "birth_date" | "height_cm" | "bmr_formula" | "activity_level">): BodyProfile {
  return {
    sex: row.sex === "male" || row.sex === "female" ? row.sex : null,
    birthDate: row.birth_date,
    heightCm: row.height_cm,
    bmrFormula: row.bmr_formula === "katch" ? "katch" : "mifflin",
    activityLevel: toActivityLevel(row.activity_level),
  };
}

/** その日の目標(その日だけの変更 > 曜日別 > 共通) */
export async function dayGoal(db: D1Database, personId: number, date: string): Promise<DayGoal> {
  const [records, modes] = await Promise.all([goalRecords(db, personId), dayModesBetween(db, personId, date, date)]);
  return resolveGoal(records, date, modes.get(date) ?? null);
}

/** from〜to の毎日(記録の無い日も含む)の摂取量・目標・体重 */
export async function loadDays(db: D1Database, personId: number, from: string, to: string, records?: GoalRecord[]): Promise<DayIntake[]> {
  const [goals, modes, intake, weights] = await Promise.all([
    records ? Promise.resolve(records) : goalRecords(db, personId),
    dayModesBetween(db, personId, from, to),
    dailyIntake(db, personId, from, to),
    firstWeights(db, personId, from, to),
  ]);
  const days: DayIntake[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const mode = modes.get(date) ?? null;
    const day = intake.get(date);
    days.push({
      date,
      intake: day?.intake ?? ZERO,
      entries: day?.entries ?? 0,
      imported: day?.imported ?? false,
      goal: resolveGoal(goals, date, mode).goal,
      dayMode: mode?.mode ?? null,
      weight: weights.get(date) ?? null,
    });
  }
  return days;
}

/** 先週(月〜日)のふりかえり */
export async function lastWeekReview(db: D1Database, personId: number, today: string): Promise<WeeklyReview> {
  const start = addDays(mondayOf(today), -7);
  const week = summarizeWeek(await loadDays(db, personId, start, addDays(start, 6)), start);
  return { week, lines: weeklyReviewLines(week) };
}

export const WEEKS_SHOWN = 8;

/** 分析(GET /analysis) */
export async function buildAnalysis(db: D1Database, person: PersonRow, period: number, today: string): Promise<Analysis> {
  const records = await goalRecords(db, person.id);
  // 推定消費カロリーの期間と、週平均(8週)・直近7日の、いちばん長い範囲を1回で読む
  const weeksFrom = addDays(mondayOf(today), -7 * (WEEKS_SHOWN - 1));
  // 食事は、食べ終わっていない今日を数えない(昨日までの period 日)。体重は今日の記録も使う
  const from = addDays(today, -period);
  const earliest = [from, weeksFrom, addDays(today, -RECENT_DAYS)].sort()[0]!;
  const [loaded, latest, bodyFat] = await Promise.all([loadDays(db, person.id, earliest, today, records), latestWeight(db, person.id), latestBodyFat(db, person.id)]);
  const all = loaded.map((d) => (d.date < today ? d : { ...d, entries: 0, imported: false, intake: { kcal: 0, protein: 0, fat: 0, carbs: 0 } }));
  const periodDays = all.filter((d) => d.date >= from);
  const tdee = estimateTdee(periodDays, period);
  const profile = bodyProfileOf(person);
  const common = commonGoalOn(records, today);
  const result = bmr(profile.bmrFormula, {
    sex: profile.sex,
    age: profile.birthDate ? ageOn(profile.birthDate, today) : null,
    heightCm: profile.heightCm,
    weight: latest?.kg ?? common?.weight ?? null,
    bodyFat: bodyFat?.percent ?? null,
  });
  const prediction =
    tdee.status === "ok"
      ? predictWeight({
          days: periodDays,
          today,
          tdee: tdee.kcal,
          targetWeight: common?.targetWeight ?? null,
          bodyFat: bodyFat ? { percent: bodyFat.percent, weight: bodyFat.weight } : null,
          bodyFatTarget: common?.bodyFatTarget ?? null,
        })
      : null;
  const weeks = recentWeeks(all, today, WEEKS_SHOWN);
  const lastWeek = weeks[1] ?? null;
  return {
    period,
    from,
    to: today,
    tdee,
    bmr: result,
    prediction,
    weeks,
    review: lastWeek ? { week: lastWeek, lines: weeklyReviewLines(lastWeek) } : null,
  };
}

export { DEFAULT_TDEE_PERIOD };

/** 平均歩数をとる日数(その日より前) */
const STEPS_AVG_DAYS = 7;

/**
 * 1日の画面の「消費カロリーの目安」(GET /energy)。
 * 推定基礎代謝(式から) × 活動レベル = 標準的な維持カロリー(参考)。歩数があれば、歩行による推定消費カロリー(内訳の目安)。
 * あわせて、記録から出す推定維持カロリー(実測。その日の前日までの4週)を並べる。
 */
export async function buildEnergy(
  db: D1Database,
  person: PersonRow,
  date: string,
  today: string,
  data?: Pick<SharedData, "query">,
): Promise<EnergyState> {
  // 先の日を開いたときも、実測は今日までの記録で出す
  const base = date < today ? date : today;
  const from = addDays(base, -DEFAULT_TDEE_PERIOD);
  const stepsFrom = addDays(date, -STEPS_AVG_DAYS);
  const records = await goalRecords(db, person.id);
  const [loaded, latest, bodyFat, activity, modes, marks, training] = await Promise.all([
    loadDays(db, person.id, from, base, records),
    latestWeight(db, person.id),
    latestBodyFat(db, person.id),
    activityBetween(db, person.id, from < stepsFrom ? from : stepsFrom, date),
    dayModesBetween(db, person.id, date, date),
    exerciseBetween(db, person.id, from, date),
    // 筋トレ記録はログインする人だけ(記録は人ごと)
    data && person.user_id !== null ? trainingDaysBetween(data, person.user_id, from, date) : Promise.resolve(new Map<string, TrainingDay>()),
  ]);
  // 筋トレ記録のある日は、その時間とメッツ。無い日は「した」の印(2026-12-16 ユーザー決定)
  const exercises = new Map<string, { minutes: number | null; mets: number | null }>();
  for (const [d, minutes] of marks) exercises.set(d, { minutes, mets: null });
  for (const [d, t] of training) exercises.set(d, { minutes: t.minutes, mets: t.mets });
  // 食べ終わっていない日(base の日)の食事は数えない。体重はその日も使う
  const days = loaded.map((d) => (d.date < base ? d : { ...d, entries: 0, imported: false, intake: { kcal: 0, protein: 0, fat: 0, carbs: 0 } }));
  const measured = estimateTdee(days, DEFAULT_TDEE_PERIOD);
  const profile = bodyProfileOf(person);
  const age = profile.birthDate ? ageOn(profile.birthDate, date) : null;
  // 体重: その日までのいちばん新しい記録(4週の中)→ いちばん新しい記録 → 目標の体重
  const recent = [...days].reverse().find((d) => d.weight !== null)?.weight ?? null;
  const weight = recent ?? latest?.kg ?? commonGoalOn(records, date)?.weight ?? null;
  const result = bmr(profile.bmrFormula, { sex: profile.sex, age, heightCm: profile.heightCm, weight, bodyFat: bodyFat?.percent ?? null });
  const factor = activityFactor(profile.activityLevel, age);
  const day = activity.find((a) => a.date === date) ?? null;
  const before = activity.filter((a) => a.date < date && a.date >= stepsFrom && a.steps !== null);
  // 内訳: 運動しない日の維持カロリー + 歩行で増えた分 + 筋トレの分(shared/energy.ts)
  const mets = person.exercise_mets ?? EXERCISE_METS_DEFAULT;
  const byDate = new Map(activity.map((a) => [a.date, a]));
  const energyDays: EnergyDay[] = loaded
    .filter((d) => d.date < base)
    .map((d) => ({
      date: d.date,
      weight: d.weight,
      steps: byDate.get(d.date)?.steps ?? null,
      exercised: exercises.has(d.date),
      exerciseMinutes: exercises.get(d.date)?.minutes ?? null,
      exerciseMets: exercises.get(d.date)?.mets ?? null,
    }));
  const baseEstimate =
    weight !== null ? estimateBase(measured.status === "ok" ? measured.kcal : null, energyDays, weight, mets) : ({ status: "no_measured" } as const);
  const walkExtra = day?.steps != null && weight !== null ? walkingExtraKcal(day.steps, weight) : null;
  const didExercise = exercises.has(date);
  const minutes = exercises.get(date)?.minutes ?? null;
  const fromTraining = training.get(date) ?? null;
  const dayMets = fromTraining?.mets ?? mets;
  const sessionKcal = weight !== null ? exerciseKcal(dayMets, minutes, weight) : null;
  const dayEstimate =
    baseEstimate.status === "ok"
      ? (() => {
          const walking = walkExtra ?? 0;
          const exercise = didExercise ? (sessionKcal ?? 0) : 0;
          return { kcal: baseEstimate.kcal + walking + exercise, base: baseEstimate.kcal, walking, exercise };
        })()
      : null;
  const eaten = loaded.find((d) => d.date === date);
  return {
    personId: person.id,
    date,
    receivesSteps: person.user_id !== null,
    weight,
    age,
    bmr: result,
    activityLevel: profile.activityLevel,
    activityFactor: factor,
    maintenance: result.kcal !== null && factor !== null ? Math.round(result.kcal * factor) : null,
    activity: day,
    walking: day?.steps != null && walkExtra !== null ? { minutes: walkingMinutes(day.steps), kcal: walkExtra } : null,
    stepsAvg7: before.length > 0 ? Math.round(before.reduce((s, a) => s + a.steps!, 0) / before.length) : null,
    measured,
    goalKcal: resolveGoal(records, date, modes.get(date) ?? null).goal?.kcal ?? null,
    exercised: didExercise,
    exercise: {
      mets: dayMets,
      metsIsDefault: fromTraining === null && person.exercise_mets === null,
      minutes: minutes ?? EXERCISE_MINUTES_DEFAULT,
      minutesRecorded: minutes !== null,
      fromTraining: fromTraining !== null,
      kcal: sessionKcal,
    },
    base: baseEstimate,
    dayEstimate,
    intake: eaten ? (hasIntake(eaten) ? Math.round(eaten.intake.kcal) : 0) : null,
  };
}
