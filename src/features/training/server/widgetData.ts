/**
 * ウィジェットの「筋トレ」パネルの値を読む(計算は server/widget.ts)。
 */
import { type FeatureRequestContext } from "../../../core/server/feature-api";
import { addDays } from "../../../core/server/feature-api";
import { phaseLine, phaseWeightChange, previousOppositeRange } from "../shared/analysis";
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

/** 上の1行(期・体重の変化・大会)。体重は、前の反対向きの期の始まりから今日まで(推定の期に使う直近60日も含む) */
async function phaseOf(ctx: FeatureRequestContext, today: string): Promise<string> {
  const pd = await loadPhaseData(ctx.db, ctx.user.id);
  const range = previousOppositeRange(pd.phases, today);
  const recent = addDays(today, -60);
  const weights = await weightsOf(ctx.data, ctx.user.id, range && range.from < recent ? range.from : recent, today);
  return phaseLine(phaseInfo(pd, weights, today), phaseWeightChange(pd.phases, weights, today));
}
