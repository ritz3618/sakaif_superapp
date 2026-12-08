/** 食事記録の、画面に返す状態の組み立て */
import { jstDate, listFamilyUsers, type FeatureRequestContext } from "../../../core/server/feature-api";
import { slotsFor } from "../shared/nutrition";
import type { DayState, Person } from "../shared/types";
import { ensureLoginPeople, listEntries, listPeople, type PersonRow } from "./repo";
import { dayGoal, lastWeekReview } from "./analysis";
import { latestWeight } from "./weights";

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isDate(value: unknown): value is string {
  return typeof value === "string" && DATE_PATTERN.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export function toPerson(row: PersonRow, selfUserId: number): Person {
  return {
    id: row.id,
    name: row.name,
    isSelf: row.user_id === selfUserId,
    hasLogin: row.user_id !== null,
    snackAm: row.snack_am === 1,
    snackPm: row.snack_pm === 1,
  };
}

/** 記録する人の一覧(ログインする家族の行が無ければ作る)。本人を先頭にする */
export async function peopleFor(ctx: FeatureRequestContext): Promise<Person[]> {
  let rows = await listPeople(ctx.db);
  if (!rows.some((r) => r.user_id === ctx.user.id)) {
    await ensureLoginPeople(ctx.db, await listFamilyUsers(ctx.db));
    rows = await listPeople(ctx.db);
  }
  const people = rows.map((r) => toPerson(r, ctx.user.id));
  return [...people.filter((p) => p.isSelf), ...people.filter((p) => !p.isSelf)];
}

/** 1日の画面の状態(GET /day)。personId が無いか、消された人なら、本人の分を返す */
export async function buildDay(ctx: FeatureRequestContext, date: string | null, personId: number | null, now: Date = new Date()): Promise<DayState> {
  const today = jstDate(now);
  const day = date ?? today;
  const people = await peopleFor(ctx);
  const person = people.find((p) => p.id === personId) ?? people.find((p) => p.isSelf) ?? people[0];
  if (!person) throw new Error("記録する人がいません");
  // 週のふりかえりは、今日の画面で、月曜だけ出す(第二段階。ユーザー決定 2026-12-08)
  const monday = day === today && new Date(`${today}T00:00:00Z`).getUTCDay() === 1;
  const [entries, plan, weight, review] = await Promise.all([
    listEntries(ctx.db, person.id, day),
    dayGoal(ctx.db, person.id, day),
    latestWeight(ctx.db, person.id),
    monday ? lastWeekReview(ctx.db, person.id, today) : Promise.resolve(null),
  ]);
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
  };
}
