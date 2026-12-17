/**
 * 1日1回の通知(2026-12-17)。設定の時刻(初期 7:00。2026-12-15 のユーザー決定)を過ぎたら判定する。
 * - 「そろそろ」の部位(段階4。PR #90): 間隔の目安(本人の部位の目標。PR #93 から設定で変えられる)を過ぎた部位を、1つの通知にまとめて知らせる。
 *   PR #93(ユーザー決定。毎日届くと煩わしいため): 新しく「そろそろ」になった部位があるときだけ送る。同じ部位は、その部位をやって
 *   また目安を過ぎるまで送らない。送るときは、その時点で「そろそろ」の部位をすべて載せる(新しい部位が先)。
 *   送った部位と、そのときの最後にやった日を training_prefs(kind 'meta'、key 'dueNotified')に残して比べる。
 * - 通知の種類ごとのオン/オフ(PR #93。ユーザー決定): 設定の notifyDue・notifyDrop・notifyPhoto(初期はオン)。
 * - 減量中の筋力低下(段階7。PR #91): 減量中に、よくやる種目の推定1RM が5%以上落ちたら知らせる(週に1回まで)。
 * - 定点写真の日(段階7。PR #91): 設定の曜日に、6日以内の写真が無ければ知らせる(初期は知らせない)。
 *
 * - 「そろそろ」を送らない人: その日にもう記録がある人、そろそろの部位が無い人。直近28日に記録が無い人(使っていない人)には、どれも送らない。
 *   一度もやっていない部位は、毎日届いてしまうので入れない(Claude の判断)。
 * - 5分おきの定期実行で判定する。判定し終えた日を training_prefs(kind 'meta'、key 'dueChecked')に残し、
 *   その日のそれより後の回は、1行読むだけで終える(D1 の読み取り行数を増やさないため)。
 *   通知を避ける時間帯で保留になったときは残さず、次の回にもう一度判定する。重複は共通部分の dedupeKey でも防ぐ。
 */
import { addDays, jstDate, jstMinuteOfDay, listFamilyUsers, nowIso, type FeatureJobContext } from "../../../core/server/feature-api";
import { buildCatalog, chargeLabel, partCharges } from "../shared/catalog";
import { BLOCK_DAYS, cutStartOn, strengthDrops, sundayOf } from "../shared/analysis";
import { analysisRows, loadPhaseData, weightsOf } from "./physique";
import { exerciseActivity, loadCatalogDataOf } from "./service";

export const DUE_TYPE = "part_due";
export const DROP_TYPE = "strength_drop";
export const PHOTO_TYPE = "photo_day";
/** 初期の時刻(2026-12-15 のユーザー決定「初期値は朝7時」。PR #90 で 18:00 にしたのは誤りで、PR #91 で戻した) */
export const DUE_DEFAULT_TIME = "07:00";
/** 「使っている人」とみなす期間(日) */
const ACTIVE_DAYS = 28;

/** "HH:MM" を 0時からの分に。形が違えば初期の時刻(7:00) */
export function minuteOfTime(value: unknown): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? ""));
  const [h, min] = m ? [Number(m[1]), Number(m[2])] : [7, 0];
  return h < 24 && min < 60 ? h * 60 + min : 7 * 60;
}

/** 通知の種類ごとのオン/オフ(初期はオン。オフのときだけ false) */
export const isOn = (v: unknown) => v !== false;

/** 「そろそろ」を送った部位と、そのときの最後にやった日 */
async function loadNotified(ctx: FeatureJobContext, userId: number): Promise<Record<string, string>> {
  const row = await ctx.db
    .prepare("SELECT value FROM training_prefs WHERE user_id = ? AND kind = 'meta' AND key = 'dueNotified'")
    .bind(userId)
    .first<{ value: string }>();
  try {
    const v: unknown = row ? JSON.parse(row.value) : {};
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

async function saveNotified(ctx: FeatureJobContext, userId: number, value: Record<string, string>): Promise<void> {
  await ctx.db
    .prepare(
      "INSERT INTO training_prefs (user_id, kind, key, value, updated_at) VALUES (?, 'meta', 'dueNotified', ?, ?) ON CONFLICT (user_id, kind, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(userId, JSON.stringify(value), nowIso())
    .run();
}

/**
 * 「そろそろ」の部位のうち、新しくそろそろになったもの(前に送ったときと、最後にやった日が違う部位)。
 * notified は、今そろそろの部位だけに入れ替える(そろそろでなくなった部位は消える)。
 */
export function newlyDue(due: readonly { key: string; lastDate: string | null }[], notified: Readonly<Record<string, string>>): { fresh: string[]; notified: Record<string, string> } {
  const fresh = due.filter((d) => d.lastDate !== null && notified[d.key] !== d.lastDate).map((d) => d.key);
  return { fresh, notified: Object.fromEntries(due.filter((d) => d.lastDate !== null).map((d) => [d.key, d.lastDate!])) };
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

/** 定点写真の曜日の設定(空・"none" は知らせない。"0"〜"6" は日〜土) */
export function photoWeekdayOf(value: unknown): number | null {
  const n = Number(value);
  return value !== null && value !== "" && value !== "none" && Number.isInteger(n) && n >= 0 && n <= 6 ? n : null;
}

/**
 * 1日1回の判定(「そろそろ」の部位・減量中の筋力低下・定点写真の日)。
 * 1回の定期実行で、重い判定は1人だけにする(D1 の1回あたりの問い合わせの上限のため。残りの人は5分後の回)。
 */
export async function runDueReminder(ctx: FeatureJobContext): Promise<void> {
  const at = ctx.scheduledAt;
  const today = jstDate(at);
  const minute = jstMinuteOfDay(at);
  for (const user of await listFamilyUsers(ctx.db)) {
    if ((await checkedOn(ctx, user.id)) === today) continue;
    const own = await ctx.settings.getMany(["dueTime", "photoWeekday", "notifyDue", "notifyDrop", "notifyPhoto"], user.id);
    if (minute < minuteOfTime(own.dueTime)) continue;
    const last = await ctx.db
      .prepare("SELECT MAX(date) AS date FROM training_sets WHERE user_id = ? AND reps IS NOT NULL AND date <= ?")
      .bind(user.id, today)
      .first<{ date: string | null }>();
    if (!last?.date || last.date < addDays(today, -ACTIVE_DAYS)) {
      await markChecked(ctx, user.id, today);
      continue;
    }
    const outcomes: (string | undefined)[] = [];
    const [data, pd, weights] = await Promise.all([
      loadCatalogDataOf(ctx.db, user.id),
      loadPhaseData(ctx.db, user.id),
      weightsOf(ctx.data, user.id, addDays(today, -60), today),
    ]);
    const cat = buildCatalog(data);

    // 減量中の筋力低下(週に1回まで)
    const cut = isOn(own.notifyDrop) ? cutStartOn(pd.phases, weights, today) : null;
    if (cut) {
      const rows = await analysisRows(ctx.db, user.id, addDays(cut.start, -BLOCK_DAYS));
      const drops = strengthDrops((id) => cat.find(id), rows.map((r) => ({ date: r.date, exerciseId: r.exercise_id, weight: r.weight, reps: r.reps, bodyKg: r.body_kg, rir: r.rir })), cut.start, today);
      if (drops.length > 0) {
        const [r] = await ctx.notify({
          type: DROP_TYPE,
          to: [user.id],
          dedupeKey: `${DROP_TYPE}:${sundayOf(today)}`,
          values: { 種目: drops.map((d) => cat.find(d.exerciseId)?.name ?? d.exerciseId).join("・"), 割合: `${Math.round(-drops[0]!.pct)}%` },
          url: `/${ctx.feature.id}/analysis/`,
          tag: `${ctx.feature.id}-${DROP_TYPE}`,
        });
        outcomes.push(r?.outcome);
      }
    }

    // 定点写真の日(その曜日で、6日以内に写真が無ければ)
    const weekday = isOn(own.notifyPhoto) ? photoWeekdayOf(own.photoWeekday) : null;
    if (weekday !== null && new Date(`${today}T00:00:00Z`).getUTCDay() === weekday) {
      const recent = await ctx.db
        .prepare("SELECT 1 AS found FROM training_photos WHERE user_id = ? AND date >= ? LIMIT 1")
        .bind(user.id, addDays(today, -6))
        .first<{ found: number }>();
      if (!recent) {
        const [r] = await ctx.notify({
          type: PHOTO_TYPE,
          to: [user.id],
          dedupeKey: `${PHOTO_TYPE}:${today}`,
          values: {},
          url: `/${ctx.feature.id}/photos/`,
          tag: `${ctx.feature.id}-${PHOTO_TYPE}`,
        });
        outcomes.push(r?.outcome);
      }
    }

    // そろそろの部位(その日にもう記録があれば送らない。新しくそろそろになった部位があるときだけ)
    if (last.date !== today && isOn(own.notifyDue)) {
      const activity = await exerciseActivity(ctx.db, user.id, today);
      const due = partCharges(cat, today, activity.weekSets, activity.lastDates).filter((c) => c.due && c.daysSince !== null);
      const before = await loadNotified(ctx, user.id);
      const { fresh, notified } = newlyDue(due, before);
      let outcome: string | undefined;
      if (fresh.length > 0) {
        const ordered = [...due.filter((c) => fresh.includes(c.key)), ...due.filter((c) => !fresh.includes(c.key))];
        const [r] = await ctx.notify({
          type: DUE_TYPE,
          to: [user.id],
          dedupeKey: `${DUE_TYPE}:${today}`,
          values: { 部位: ordered.map(chargeLabel).join("・") },
          url: `/${ctx.feature.id}/day/${today}/select/`,
          tag: `${ctx.feature.id}-${DUE_TYPE}`,
        });
        outcome = r?.outcome;
        outcomes.push(outcome);
      }
      if (outcome !== "deferred_quiet" && JSON.stringify(notified) !== JSON.stringify(before)) await saveNotified(ctx, user.id, notified);
    }
    // 通知を避ける時間帯で保留になったものがあれば、次の回にもう一度判定する(送ったものは dedupeKey で二重にならない)
    // 保留のあいだは同じ人を毎回判定するので、ほかの人はその後になる(同じ日のうちには届く)
    if (!outcomes.includes("deferred_quiet")) await markChecked(ctx, user.id, today);
    return;
  }
}
