/** 食事記録の、画面に返す状態の組み立て */
import {
  jstDate,
  listFamilyUsers,
  type FeatureRequestContext,
} from "../../../core/server/feature-api";
import { slotsFor, sumEntries } from "../shared/nutrition";
import type { DayState, Person } from "../shared/types";
import { addDays } from "../shared/analysis";
import {
  dailyIntake,
  ensureLoginPeople,
  listEntries,
  listPeople,
  renameUnsetPeople,
  UNSET_PERSON_NAME,
  type PersonRow,
} from "./repo";
import { dayGoal, lastWeekReview } from "./analysis";
import { latestWeight } from "./weights";
import { exportFromOf, healthIntakeBetween, sentOn } from "./health";
import { sentGap } from "../shared/health";

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    DATE_PATTERN.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  );
}

export function toPerson(row: PersonRow, selfUserId: number): Person {
  return {
    id: row.id,
    name: row.name,
    isSelf: row.user_id === selfUserId,
    hasLogin: row.user_id !== null,
    snackAm: row.snack_am === 1,
    snackPm: row.snack_pm === 1,
    exerciseMets: row.exercise_mets,
  };
}

/** 記録する人の一覧(ログインする家族の行が無ければ作る)。本人を先頭にする */
export async function peopleFor(ctx: FeatureRequestContext): Promise<Person[]> {
  let rows = await listPeople(ctx.db);
  const unset = rows.some(
    (r) => r.user_id !== null && r.name === UNSET_PERSON_NAME,
  );
  if (!rows.some((r) => r.user_id === ctx.user.id) || unset) {
    const users = await listFamilyUsers(ctx.db);
    await ensureLoginPeople(ctx.db, users);
    if (unset) await renameUnsetPeople(ctx.db, rows, users);
    rows = await listPeople(ctx.db);
  }
  const people = rows.map((r) => toPerson(r, ctx.user.id));
  return [
    ...people.filter((p) => p.isSelf),
    ...people.filter((p) => !p.isSelf),
  ];
}

/** 1日の画面の状態(GET /day)。personId が無いか、消された人なら、本人の分を返す */
export async function buildDay(
  ctx: FeatureRequestContext,
  date: string | null,
  personId: number | null,
  now: Date = new Date(),
): Promise<DayState> {
  const today = jstDate(now);
  const day = date ?? today;
  const people = await peopleFor(ctx);
  const person =
    people.find((p) => p.id === personId) ??
    people.find((p) => p.isSelf) ??
    people[0];
  if (!person) throw new Error("記録する人がいません");
  // 週のふりかえりは、今日の画面で、月曜だけ出す(第二段階。ユーザー決定 2026-12-08)
  const monday =
    day === today && new Date(`${today}T00:00:00Z`).getUTCDay() === 1;
  const [entries, plan, weight, review, week, imported, sent, exportFrom] = await Promise.all([
    listEntries(ctx.db, person.id, day),
    dayGoal(ctx.db, person.id, day, ctx.data),
    latestWeight(ctx.db, person.id),
    monday ? lastWeekReview(ctx.db, person.id, today, ctx.data) : Promise.resolve(null),
    // PFC バランスの「7日平均」: その日の前の7日(その日は途中のことがあるので含めない)
    dailyIntake(ctx.db, person.id, addDays(day, -7), addDays(day, -1)),
    // ヘルスケアとのやりとり(2026-12-10)
    healthIntakeBetween(ctx.db, person.id, day, day),
    sentOn(ctx.db, person.id, day),
    exportFromOf(ctx.db, person.id),
  ]);
  const recorded = [...week.values()].filter((d) => d.entries > 0 || d.imported);
  const weekAverage =
    recorded.length === 0
      ? null
      : {
          days: recorded.length,
          intake: (["kcal", "protein", "fat", "carbs"] as const).reduce(
            // kcal は整数、PFC は小数1桁にそろえる
            (sum, k) => ({
              ...sum,
              [k]:
                Math.round(
                  (recorded.reduce((s, d) => s + d.intake[k], 0) /
                    recorded.length) *
                    (k === "kcal" ? 1 : 10),
                ) / (k === "kcal" ? 1 : 10),
            }),
            { kcal: 0, protein: 0, fat: 0, carbs: 0 },
          ),
        };
  return {
    today,
    date: day,
    people,
    personId: person.id,
    slots: slotsFor(person, entries),
    goal: plan.goal,
    base: plan.base,
    goalSource: plan.source,
    dayMode: plan.dayMode,
    latestWeight: weight?.kg ?? plan.base?.weight ?? null,
    entries,
    review,
    weekAverage,
    health: {
      imported: imported.get(day) ?? null,
      sent: sent ? { ...sent, gap: sentGap(sent.kcal, Math.round(sumEntries(entries).kcal)) } : null,
      exportFrom,
    },
  };
}
