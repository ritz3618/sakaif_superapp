/**
 * ウィジェットの「筋トレ」パネルの値を読む(計算は server/widget.ts)。
 */
import { addDays, type FeatureRequestContext } from "../../../core/server/feature-api";
import { partCharges } from "../shared/catalog";
import { exerciseActivity, loadCatalog } from "./service";
import { trainingPanel } from "./widget";
import type { WidgetPanelValue } from "../../../core/shared/widget";

export async function widgetPanel(ctx: FeatureRequestContext, today: string): Promise<WidgetPanelValue> {
  const uid = ctx.user.id;
  const [loads, activity, catalog, photo] = await Promise.all([
    ctx.db
      .prepare("SELECT date, SUM(load) AS load FROM training_sets WHERE user_id = ? AND date >= ? AND date <= ? AND reps IS NOT NULL GROUP BY date")
      .bind(uid, addDays(today, -34), today)
      .all<{ date: string; load: number | null }>(),
    exerciseActivity(ctx.db, uid, today),
    loadCatalog(ctx),
    ctx.db.prepare("SELECT 1 AS x FROM training_photos WHERE user_id = ? AND date = ? LIMIT 1").bind(uid, today).first<{ x: number }>(),
  ]);
  const from7 = addDays(today, -6);
  let load7 = 0;
  let loadPrev28 = 0;
  for (const r of loads.results) {
    if (r.date >= from7) load7 += r.load ?? 0;
    else loadPrev28 += r.load ?? 0;
  }
  return trainingPanel({
    load7,
    loadPrev28,
    charges: partCharges(catalog, today, activity.weekSets, activity.lastDates),
    trainedToday: loads.results.some((r) => r.date === today),
    photoToday: photo !== null,
  });
}

/** いちばん最近に記録した日と、その日の最後に記録した種目(記録が無ければ null) */
export async function latestExercise(ctx: FeatureRequestContext): Promise<{ date: string; exerciseId: string } | null> {
  const last = await ctx.db
    .prepare("SELECT date FROM training_sets WHERE user_id = ? ORDER BY date DESC LIMIT 1")
    .bind(ctx.user.id)
    .first<{ date: string }>();
  if (!last) return null;
  // その日の中で、最後に回数を入れたセットの種目(まだ回数が無ければ、最後に足したセット)
  const row = await ctx.db
    .prepare("SELECT exercise_id FROM training_sets WHERE user_id = ? AND date = ? ORDER BY done_at IS NULL, done_at DESC, id DESC LIMIT 1")
    .bind(ctx.user.id, last.date)
    .first<{ exercise_id: string }>();
  return row ? { date: last.date, exerciseId: row.exercise_id } : null;
}
