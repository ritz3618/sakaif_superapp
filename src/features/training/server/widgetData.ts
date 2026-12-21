/**
 * ウィジェットの「筋トレ」パネルの値を読む(計算は server/widget.ts)。
 */
import { type FeatureRequestContext } from "../../../core/server/feature-api";
import { addDays } from "../../../core/server/feature-api";
import { phaseLine, phaseWeightPath, previousRuns } from "../shared/analysis";
import { partCharges } from "../shared/catalog";
import { loadPhaseData, phaseInfo, weightsOf } from "./physique";
import { exerciseActivity, loadCatalog } from "./service";
import { trainingPanel } from "./widget";
import type { WidgetPanelValue } from "../../../core/shared/widget";

export async function widgetPanel(ctx: FeatureRequestContext, today: string): Promise<WidgetPanelValue> {
  const [activity, catalog, todaySet, phase] = await Promise.all([
    exerciseActivity(ctx.db, ctx.user.id, today),
    loadCatalog(ctx),
    ctx.db.prepare("SELECT 1 AS x FROM training_sets WHERE user_id = ? AND date = ? AND reps IS NOT NULL LIMIT 1").bind(ctx.user.id, today).first<{ x: number }>(),
    phaseOf(ctx, today),
  ]);
  return trainingPanel({
    charges: partCharges(catalog, today, activity.weekSets, activity.lastDates),
    trainedToday: todaySet !== null,
    widgetParts: catalog.data.widgetParts,
    phase,
  });
}

/** 上の1行(期・体重の変化・大会)。体重は、2つ前の期の始まりから今日まで(推定の期に使う直近60日も含む) */
async function phaseOf(ctx: FeatureRequestContext, today: string): Promise<string> {
  const pd = await loadPhaseData(ctx.db, ctx.user.id);
  const runs = previousRuns(pd.phases, today).slice(0, 2);
  const recent = addDays(today, -60);
  const oldest = runs.length > 0 ? runs[runs.length - 1]!.from : recent;
  const weights = await weightsOf(ctx.data, ctx.user.id, oldest < recent ? oldest : recent, today);
  return phaseLine(phaseInfo(pd, weights, today), phaseWeightPath(pd.phases, weights, today));
}
