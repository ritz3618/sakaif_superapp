/**
 * 21時の「記録は済んだ？」の通知(2026-12-13 ユーザー要望)。
 * 朝食・昼食・夕食のどれかに記録が無い人に、さぶろーの口調で聞く。3食とも記録があれば送らない。
 *
 * - 対象は、ログインする人(子など、ログインしない人は端末が無いので対象外)のうち、直近7日に記録がある人。
 *   食事記録を使っていない家族に、毎晩届かないようにするため。
 * - その日にヘルスケアから取り込んだ合計がある人(カロミルなどで記録した日)は、記録済みとみなす。
 * - 21時から日付が変わるまでの定期実行(5分おき)で判定し、1人1日1回だけ送る(重複防止は共通部分の dedupeKey)。
 *   21時より前は、データベースを読まずにすぐ終える(D1 の読み取り行数を増やさないため)。
 *   通知を避ける時間帯に 21時が入っていると、その日のうちに明けなければ送られない。
 */
import { addDays, jstDate, jstMinuteOfDay, type FeatureJobContext } from "../../../core/server/feature-api";
import { listPeople } from "./repo";
import { slotLabel } from "../shared/nutrition";
import type { SlotId } from "../shared/types";

export const REMINDER_TYPE = "unrecorded_meals";
/** 聞く時刻(JST の 0時からの分) */
export const REMINDER_MINUTE = 21 * 60;
/** 3食(間食は聞かない) */
export const MAIN_SLOTS: readonly SlotId[] = ["breakfast", "lunch", "dinner"];
/** 「使っている人」とみなす期間(今日を含む日数) */
const ACTIVE_DAYS = 7;

/** 記録の無い3食(朝・昼・夕の順) */
export function missingMainSlots(recorded: ReadonlySet<string>): SlotId[] {
  return MAIN_SLOTS.filter((s) => !recorded.has(s));
}

/** 「朝食・夕食」のように並べる */
export function slotList(slots: readonly SlotId[]): string {
  return slots.map(slotLabel).join("・");
}

export async function runMealReminder(ctx: FeatureJobContext): Promise<void> {
  const at = ctx.scheduledAt;
  if (jstMinuteOfDay(at) < REMINDER_MINUTE) return;
  const today = jstDate(at);
  const from = addDays(today, -(ACTIVE_DAYS - 1));
  const people = (await listPeople(ctx.db)).filter((p) => p.user_id !== null);
  for (const person of people) {
    const rows = await ctx.db
      .prepare("SELECT date, slot FROM meal_entries WHERE person_id = ? AND date BETWEEN ? AND ?")
      .bind(person.id, from, today)
      .all<{ date: string; slot: string }>();
    // 直近7日に記録が無い人(食事記録を使っていない人)には送らない
    if (rows.results.length === 0) continue;
    const recorded = new Set(rows.results.filter((r) => r.date === today).map((r) => r.slot));
    const missing = missingMainSlots(recorded);
    if (missing.length === 0) continue;
    const imported = await ctx.db
      .prepare("SELECT 1 AS found FROM meal_health_intake WHERE person_id = ? AND date = ?")
      .bind(person.id, today)
      .first<{ found: number }>();
    if (imported) continue;
    await ctx.notify({
      type: REMINDER_TYPE,
      to: [person.user_id!],
      dedupeKey: `${REMINDER_TYPE}:${today}`,
      values: { 未記録: slotList(missing) },
      url: `/${ctx.feature.id}/?person=${person.id}`,
      tag: `${ctx.feature.id}-${REMINDER_TYPE}`,
    });
  }
}
