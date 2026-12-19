/**
 * ウィジェットの「筋トレ」パネルの値を読む(計算は server/widget.ts)。
 */
import { type FeatureRequestContext } from "../../../core/server/feature-api";
import { partCharges } from "../shared/catalog";
import { exerciseActivity, loadCatalog } from "./service";
import { trainingPanel } from "./widget";
import type { WidgetPanelValue } from "../../../core/shared/widget";

export async function widgetPanel(ctx: FeatureRequestContext, today: string): Promise<WidgetPanelValue> {
  const [activity, catalog, todaySet] = await Promise.all([
    exerciseActivity(ctx.db, ctx.user.id, today),
    loadCatalog(ctx),
    ctx.db.prepare("SELECT 1 AS x FROM training_sets WHERE user_id = ? AND date = ? AND reps IS NOT NULL LIMIT 1").bind(ctx.user.id, today).first<{ x: number }>(),
  ]);
  return trainingPanel({
    charges: partCharges(catalog, today, activity.weekSets, activity.lastDates),
    trainedToday: todaySet !== null,
    widgetParts: catalog.data.widgetParts,
  });
}
