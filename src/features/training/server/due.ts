/**
 * 「そろそろ」の通知(段階4。2026-12-17 PR #90。提案をユーザーが「進めて」で採用)。
 * 1日1回、設定の時刻(初期 18:00)を過ぎたら、間隔の目安(PART_TARGETS)を過ぎた部位を、1つの通知にまとめて知らせる。
 *
 * - 送らない人: その日にもう記録がある人、直近28日に記録が無い人(使っていない人)、そろそろの部位が無い人。
 *   一度もやっていない部位は、毎日届いてしまうので入れない(Claude の判断)。
 * - 5分おきの定期実行で判定する。判定し終えた日を training_prefs(kind 'meta'、key 'dueChecked')に残し、
 *   その日のそれより後の回は、1行読むだけで終える(D1 の読み取り行数を増やさないため)。
 *   通知を避ける時間帯で保留になったときは残さず、次の回にもう一度判定する。重複は共通部分の dedupeKey でも防ぐ。
 */
import { addDays, jstDate, jstMinuteOfDay, listFamilyUsers, nowIso, type FeatureJobContext } from "../../../core/server/feature-api";
import { buildCatalog, chargeLabel, partCharges } from "../shared/catalog";
import { exerciseActivity, loadCatalogDataOf } from "./service";

export const DUE_TYPE = "part_due";
/** 初期の時刻 */
export const DUE_DEFAULT_TIME = "18:00";
/** 「使っている人」とみなす期間(日) */
const ACTIVE_DAYS = 28;

/** "HH:MM" を 0時からの分に。形が違えば初期の時刻 */
export function minuteOfTime(value: unknown): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? ""));
  const [h, min] = m ? [Number(m[1]), Number(m[2])] : [18, 0];
  return h < 24 && min < 60 ? h * 60 + min : 18 * 60;
}

async function checkedOn(ctx: FeatureJobContext, userId: number): Promise<string | null> {
  const row = await ctx.db
    .prepare("SELECT value FROM training_prefs WHERE user_id = ? AND kind = 'meta' AND key = 'dueChecked'")
    .bind(userId)
    .first<{ value: string }>();
  return row?.value ?? null;
}

async function markChecked(ctx: FeatureJobContext, userId: number, date: string): Promise<void> {
  await ctx.db
    .prepare(
      "INSERT INTO training_prefs (user_id, kind, key, value, updated_at) VALUES (?, 'meta', 'dueChecked', ?, ?) ON CONFLICT (user_id, kind, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(userId, date, nowIso())
    .run();
}

export async function runDueReminder(ctx: FeatureJobContext): Promise<void> {
  const at = ctx.scheduledAt;
  const today = jstDate(at);
  const minute = jstMinuteOfDay(at);
  for (const user of await listFamilyUsers(ctx.db)) {
    if ((await checkedOn(ctx, user.id)) === today) continue;
    if (minute < minuteOfTime(await ctx.settings.get("dueTime", user.id))) continue;
    const last = await ctx.db
      .prepare("SELECT MAX(date) AS date FROM training_sets WHERE user_id = ? AND reps IS NOT NULL AND date <= ?")
      .bind(user.id, today)
      .first<{ date: string | null }>();
    if (!last?.date || last.date < addDays(today, -ACTIVE_DAYS) || last.date === today) {
      await markChecked(ctx, user.id, today);
      continue;
    }
    const [data, activity] = await Promise.all([loadCatalogDataOf(ctx.db, user.id), exerciseActivity(ctx.db, user.id, today)]);
    const due = partCharges(buildCatalog(data), today, activity.weekSets, activity.lastDates).filter((c) => c.due && c.daysSince !== null);
    if (due.length === 0) {
      await markChecked(ctx, user.id, today);
      continue;
    }
    const [result] = await ctx.notify({
      type: DUE_TYPE,
      to: [user.id],
      dedupeKey: `${DUE_TYPE}:${today}`,
      values: { 部位: due.map(chargeLabel).join("・") },
      url: `/${ctx.feature.id}/day/${today}/select/`,
      tag: `${ctx.feature.id}-${DUE_TYPE}`,
    });
    if (!result || result.outcome !== "deferred_quiet") await markChecked(ctx, user.id, today);
  }
}
