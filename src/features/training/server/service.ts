/**
 * 筋トレ記録のサーバー側の処理(2026-12-16)。
 * - 記録は人ごと(すべての問い合わせを user_id で絞る)。種目の一覧も人ごと(本人が足した種目と部位の変更。catalog.ts)。
 * - 負荷量と使った体重は、保存したときに計算して残す。自重の種目の体重は、サカミルが共通データに書き出した体重を使う
 *   (出どころ meal_weight、種類 weight:<ユーザーID>。共通メモ「筋トレ記録とサカミルの受け渡し」)。
 *   その日の体重が無ければ、それより前の最新の体重を仮に使い、その日の体重が後から届いたら、その日の記録だけ入れ替える。
 * - PR #96(ユーザー依頼): セットにアップとドロップの種類と、メモを持つ。アップとドロップはセット数に数えない
 *   (その日のセット数・部位の7日間・週ごとのセット数・サカミルに渡すセット数)。負荷量と時間には入れる(Claude の判断)。
 */
import { addDays, jstDate, nowIso, type FeatureRequestContext } from "../../../core/server/feature-api";
import { actorContext } from "./person";
import { ALL_MAJORS, buildCatalog, WIDGET_PARTS_MAX, type Catalog, type CatalogData } from "../shared/catalog";
import { dayEnergy, estimate1RM, liftedWeight, oneRmTrend, RM_MAX_REPS, setLoad, trainingDateFor, trainingSpan, type EnergySet } from "../shared/calc";
import { DEFAULT_TIMER_BUTTONS, isRecordMethod, parsePartKey, parseTargetOverrides, type Exercise, type MajorPartId, type TargetOverrides } from "../shared/exercises";
import { parseShareAspect, type DayState, type ExerciseState, type HistoryState, type HomeState, type ImportDay, type ImportResult, type MaxRecord, type RestAlert, type SelectState, type SetKind, type TrainingSet } from "../shared/types";

/** サカミルの体重の出どころと種類(共通メモの取り決め。サカミルのコードは読み込めないので、ここに書く) */
const WEIGHT_SOURCE = "meal_weight";
const weightKind = (userId: number) => `weight:${userId}`;

interface SetRow {
  id: number;
  date: string;
  exercise_id: string;
  seq: number;
  weight: number | null;
  reps: number | null;
  body_kg: number | null;
  body_date: string | null;
  load: number | null;
  rest_seconds: number | null;
  done_at: string | null;
  tag: string | null;
  rir: number | null;
  kind: string | null;
  memo: string | null;
  created_at: string;
}

const COLUMNS = "id, date, exercise_id, seq, weight, reps, body_kg, body_date, load, rest_seconds, done_at, tag, rir, kind, memo, created_at";

/** 保存した種類を読む(知らない値はふつうのセット) */
const kindOf = (v: string | null): SetKind | null => (v === "up" || v === "drop" ? v : null);
/** セット数に数える行(アップとドロップは数えない。PR #96)。SQL では「kind IS NULL」 */
const counted = (r: SetRow) => kindOf(r.kind) === null;

function toSet(r: SetRow): TrainingSet {
  return {
    id: r.id,
    date: r.date,
    exerciseId: r.exercise_id,
    seq: r.seq,
    weight: r.weight,
    reps: r.reps,
    bodyKg: r.body_kg,
    load: r.load,
    restSeconds: r.rest_seconds,
    doneAt: r.done_at,
    tag: r.tag ?? null,
    rir: r.rir ?? null,
    kind: kindOf(r.kind ?? null),
    memo: r.memo ?? null,
  };
}

export const isBodyweight = (e: Exercise) => e.method === "bodyweight" || e.method === "bodyweight_unilateral";

/** 日本時間の日付の 0 時(UTC の ISO) */
const dayStartIso = (date: string) => new Date(`${date}T00:00:00+09:00`).toISOString();

/** その日の体重(無ければ、それより前の最新)。体重の日付も返す */
export async function bodyWeightFor(ctx: FeatureRequestContext, date: string): Promise<{ kg: number; date: string } | null> {
  const [record] = await ctx.data.query(WEIGHT_SOURCE, {
    kinds: [weightKind(ctx.user.id)],
    to: dayStartIso(addDays(date, 1)),
    order: "desc",
    limit: 1,
  });
  if (!record || record.value === null) return null;
  return { kg: record.value, date: jstDate(new Date(record.recordedAt)) };
}

function computeLoad(exercise: Exercise, weight: number | null, reps: number | null, bodyKg: number | null): number | null {
  if (reps === null) return null;
  return setLoad({ method: exercise.method, weight, reps, bodyKg, bodyFactor: exercise.bodyFactor });
}

/**
 * その日の自重の種目のうち、前の日の体重を仮に使っているもの(または体重が無かったもの)を、
 * その日の体重が届いていれば入れ替える。
 */
async function refreshBodyWeights(ctx: FeatureRequestContext, cat: Catalog, date: string, rows: SetRow[]): Promise<SetRow[]> {
  const stale = rows.filter((r) => {
    const e = cat.find(r.exercise_id);
    return e && isBodyweight(e) && (r.body_date === null || r.body_date < date);
  });
  if (stale.length === 0) return rows;
  const body = await bodyWeightFor(ctx, date);
  if (!body) return rows;
  const changed = stale.filter((r) => r.body_date !== body.date || r.body_kg !== body.kg);
  if (changed.length === 0) return rows;
  const now = nowIso();
  const updates = changed.map((r) => {
    const load = computeLoad(cat.find(r.exercise_id)!, r.weight, r.reps, body.kg);
    r.body_kg = body.kg;
    r.body_date = body.date;
    r.load = load;
    return ctx.db
      .prepare("UPDATE training_sets SET body_kg = ?, body_date = ?, load = ?, updated_at = ? WHERE id = ? AND user_id = ?")
      .bind(body.kg, body.date, load, now, r.id, ctx.user.id);
  });
  await ctx.db.batch(updates);
  await forgetPastTotals(ctx, [date]);
  return rows;
}

async function setsOfDay(ctx: FeatureRequestContext, cat: Catalog, date: string): Promise<SetRow[]> {
  const rows = await ctx.db
    .prepare(`SELECT ${COLUMNS} FROM training_sets WHERE user_id = ? AND date = ? ORDER BY id`)
    .bind(ctx.user.id, date)
    .all<SetRow>();
  return refreshBodyWeights(ctx, cat, date, rows.results);
}

const TIMER_KEYS = ["timer1", "timer2", "timer3", "timer4"] as const;

/** 休憩の知らせ方と、休憩の秒数のボタン(設定。1回の問い合わせで読む) */
async function restSettingsOf(ctx: FeatureRequestContext): Promise<{ restAlert: RestAlert; timerButtons: number[] }> {
  // 休憩の音とタイマーのボタンは、使っている本人の設定(家族の分を記録していても)
  const v = await ctx.settings.getMany(["restAlert", ...TIMER_KEYS], actorContext(ctx).user.id);
  const timerButtons = TIMER_KEYS.map((k, i) => {
    const n = v[k];
    return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.round(n) : DEFAULT_TIMER_BUTTONS[i]!;
  });
  return { restAlert: v.restAlert === "shortcut" ? "shortcut" : "audio", timerButtons };
}

// ---- ホーム ----

/** 日付の週の初め(日曜) */
export function weekStart(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -day);
}

// ---- ホームの累計(負荷量と日数) ----

/**
 * 累計のうち、今月より前の分の控え(training_prefs の kind 'meta'。値は {v, before, load, days})。
 * ホームを開くたびに全期間のセットを読むと、記録が増えるほど D1 の読み取り行数が増えるので(2026-12-20)、
 * 今月より前の分は月に1回だけ数えて控え、今月の分だけをその場で数える。
 * 今月より前の日のセットが変わったら(取り込み・過去の日の修正・体重の入れ替え)、控えを消す(forgetPastTotals)。
 * 負荷量の数え方を変えたら TOTALS_VERSION を上げる(控えが作り直される)。
 */
const TOTALS_KEY = "totals";
const TOTALS_VERSION = 1;
const monthStartOf = (date: string) => `${date.slice(0, 7)}-01`;

interface Totals {
  load: number;
  days: number;
}

async function lifetimeTotals(ctx: FeatureRequestContext, today: string): Promise<Totals> {
  const before = monthStartOf(today);
  const [saved, recent] = await Promise.all([
    ctx.db
      .prepare("SELECT value FROM training_prefs WHERE user_id = ? AND kind = 'meta' AND key = ?")
      .bind(ctx.user.id, TOTALS_KEY)
      .first<{ value: string }>(),
    ctx.db
      .prepare("SELECT SUM(load) AS load, COUNT(DISTINCT date) AS days FROM training_sets WHERE user_id = ? AND date >= ? AND reps IS NOT NULL")
      .bind(ctx.user.id, before)
      .first<{ load: number | null; days: number }>(),
  ]);
  let past: Totals | null = null;
  try {
    const v = saved ? (JSON.parse(saved.value) as { v?: number; before?: string } & Partial<Totals>) : null;
    if (v?.v === TOTALS_VERSION && v.before === before && typeof v.load === "number" && typeof v.days === "number") past = { load: v.load, days: v.days };
  } catch {
    // 読めない控えは作り直す
  }
  if (!past) {
    const row = await ctx.db
      .prepare("SELECT SUM(load) AS load, COUNT(DISTINCT date) AS days FROM training_sets WHERE user_id = ? AND date < ? AND reps IS NOT NULL")
      .bind(ctx.user.id, before)
      .first<{ load: number | null; days: number }>();
    past = { load: row?.load ?? 0, days: row?.days ?? 0 };
    await ctx.db
      .prepare(
        "INSERT INTO training_prefs (user_id, kind, key, value, updated_at) VALUES (?, 'meta', ?, ?, ?) " +
          "ON CONFLICT(user_id, kind, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      )
      .bind(ctx.user.id, TOTALS_KEY, JSON.stringify({ v: TOTALS_VERSION, before, ...past }), nowIso())
      .run();
  }
  return { load: past.load + (recent?.load ?? 0), days: past.days + (recent?.days ?? 0) };
}

/** 今月より前の日のセットが変わるときに呼ぶ(累計の控えを消す。次にホームを開いたときに数え直す) */
async function forgetPastTotals(ctx: FeatureRequestContext, dates: readonly string[]): Promise<void> {
  const before = monthStartOf(jstDate(new Date()));
  if (!dates.some((d) => d < before)) return;
  await ctx.db.prepare("DELETE FROM training_prefs WHERE user_id = ? AND kind = 'meta' AND key = ?").bind(ctx.user.id, TOTALS_KEY).run();
}

/** ホームの週ごとの負荷量の棒の数(今週から4週前まで。PR #93 で 5週前をやめた。ユーザー依頼) */
export const HOME_WEEKS = 5;

/** 日付をまたいだトレーニング: 前の日の最後のセットが30分以内なら、その日の続きにする(2026-12-17) */
function latestDone(ctx: FeatureRequestContext, today: string): Promise<{ date: string; done_at: string } | null> {
  return ctx.db
    .prepare("SELECT date, done_at FROM training_sets WHERE user_id = ? AND date >= ? AND done_at IS NOT NULL ORDER BY done_at DESC LIMIT 1")
    .bind(ctx.user.id, addDays(today, -1))
    .first<{ date: string; done_at: string }>();
}

function activeDateOf(today: string, latest: { date: string; done_at: string } | null): string {
  return trainingDateFor(today, Date.now(), latest ? { at: Date.parse(latest.done_at), date: latest.date } : null);
}

/**
 * 今日のトレーニング時間(分。2026-12-27 ユーザー依頼「名前のタブの行の右端に今日のトレーニング時間」)。
 * 「今日」は、トレーニングを追加する日と同じ(0時を過ぎても続けていれば前の日)。数え方はその日の画面と同じ(dayEnergy)
 */
export async function todayTime(
  ctx: FeatureRequestContext,
  cat: Catalog,
  today: string,
): Promise<{ date: string; minutes: number; targetMinutes: number | null; startAt: number | null; lastAt: number | null }> {
  const date = activeDateOf(today, await latestDone(ctx, today));
  const [rows, target] = await Promise.all([
    ctx.db
      .prepare(`SELECT ${COLUMNS} FROM training_sets WHERE user_id = ? AND date = ? AND reps IS NOT NULL`)
      .bind(ctx.user.id, date)
      .all<SetRow>(),
    // 目安のトレーニング時間(2026-12-29 ユーザー依頼。設定。0 は目安なし)。記録の持ち主の設定を使う
    ctx.settings.get("targetMinutes", ctx.user.id),
  ]);
  const targetMinutes = typeof target === "number" && target > 0 ? target : null;
  const sets = rows.results.map((r) => energySet(cat, r));
  // トレーニング中は今まで数える(画面側。liveTrainingMinutes)ための、起点と最後に回数を入れた時刻(2026-12-31)
  const span = trainingSpan(sets.filter((s) => s.at !== null).map((s) => ({ at: s.at!, restSeconds: s.restSeconds ?? 0, createdAt: s.createdAt })));
  return { date, minutes: dayEnergy(sets).minutes, targetMinutes, startAt: span?.start ?? null, lastAt: span?.lastAt ?? null };
}

export async function buildHome(ctx: FeatureRequestContext, today: string, month: string): Promise<Omit<HomeState, "saburoKg" | "phase">> {
  const from42 = addDays(weekStart(today), -7 * (HOME_WEEKS - 1));
  const [monthRows, recentRows, total, latest, activity] = await Promise.all([
    ctx.db
      .prepare("SELECT date, SUM(load) AS load FROM training_sets WHERE user_id = ? AND date >= ? AND date < ? AND reps IS NOT NULL GROUP BY date ORDER BY date")
      .bind(ctx.user.id, `${month}-01`, `${month}-32`)
      .all<{ date: string; load: number | null }>(),
    ctx.db
      .prepare("SELECT date, SUM(load) AS load FROM training_sets WHERE user_id = ? AND date >= ? AND date <= ? AND reps IS NOT NULL GROUP BY date")
      .bind(ctx.user.id, from42, today)
      .all<{ date: string; load: number | null }>(),
    lifetimeTotals(ctx, today),
    latestDone(ctx, today),
    // 部位の状況(PR #93): 今日までの7日間のセット数と、最後にやった日
    exerciseActivity(ctx.db, ctx.user.id, today),
  ]);
  const byDate = new Map(recentRows.results.map((r) => [r.date, r.load ?? 0]));
  const sumSince = (from: string) => [...byDate].filter(([d]) => d >= from).reduce((s, [, v]) => s + v, 0);
  const thisWeek = weekStart(today);
  const weeks = Array.from({ length: HOME_WEEKS }, (_, i) => {
    const start = addDays(thisWeek, -7 * i);
    const end = addDays(start, 7);
    return { start, load: [...byDate].filter(([d]) => d >= start && d < end).reduce((s, [, v]) => s + v, 0) };
  });
  const trainedDates = monthRows.results.map((r) => r.date);
  return {
    today,
    activeDate: activeDateOf(today, latest),
    month,
    trainedDates,
    load7: sumSince(addDays(today, -6)),
    // 表示している月の負荷量(2026-12-17 ユーザー依頼で 28日間から変えた。月をめくると、その月の値になる)
    loadMonth: monthRows.results.reduce((sum, r) => sum + (r.load ?? 0), 0),
    loadTotal: total?.load ?? 0,
    weeks,
    monthDays: trainedDates.length,
    totalDays: total?.days ?? 0,
    lastDates: activity.lastDates,
    weekSets: activity.weekSets,
  };
}

// ---- その日 ----

/**
 * 種目ごとの、その日より前の推定1RM のいちばん大きい値(共有の画像の「自己ベスト更新」に使う)。
 * 自己ベストと同じく、12回以下のセットから出す。
 */
async function priorBests(ctx: FeatureRequestContext, cat: Catalog, date: string, exerciseIds: readonly string[]): Promise<Record<string, number>> {
  const ids = exerciseIds.filter((id) => cat.find(id)?.method !== "time").slice(0, 50);
  if (ids.length === 0) return {};
  const rows = await ctx.db
    .prepare(
      `SELECT exercise_id, weight, reps, body_kg FROM training_sets WHERE user_id = ? AND exercise_id IN (${ids.map(() => "?").join(", ")}) AND date < ? AND reps IS NOT NULL AND reps <= ?`,
    )
    .bind(ctx.user.id, ...ids, date, RM_MAX_REPS)
    .all<{ exercise_id: string; weight: number | null; reps: number; body_kg: number | null }>();
  const best: Record<string, number> = {};
  for (const r of rows.results) {
    const e = cat.find(r.exercise_id);
    if (!e) continue;
    const lifted = liftedWeight({ method: e.method, weight: r.weight, reps: r.reps, bodyKg: r.body_kg, bodyFactor: e.bodyFactor });
    if (lifted === null) continue;
    const rm = estimate1RM(lifted, r.reps);
    if (rm > (best[r.exercise_id] ?? 0)) best[r.exercise_id] = rm;
  }
  return best;
}

/** その日より前と後の、記録のあるいちばん近い日(後ろは今日まで) */
async function neighborDates(
  ctx: FeatureRequestContext,
  date: string,
  today: string,
): Promise<{ prev: string | null; next: string | null; monthCount: number }> {
  const [prev, next, count] = await Promise.all([
    ctx.db
      .prepare("SELECT MAX(date) AS date FROM training_sets WHERE user_id = ? AND date < ? AND reps IS NOT NULL")
      .bind(ctx.user.id, date)
      .first<{ date: string | null }>(),
    ctx.db
      .prepare("SELECT MIN(date) AS date FROM training_sets WHERE user_id = ? AND date > ? AND date <= ? AND reps IS NOT NULL")
      .bind(ctx.user.id, date, today)
      .first<{ date: string | null }>(),
    ctx.db
      .prepare("SELECT COUNT(DISTINCT date) AS n FROM training_sets WHERE user_id = ? AND date >= ? AND date <= ? AND reps IS NOT NULL")
      .bind(ctx.user.id, `${date.slice(0, 7)}-01`, date)
      .first<{ n: number }>(),
  ]);
  return { prev: prev?.date ?? null, next: next?.date ?? null, monthCount: count?.n ?? 0 };
}

export async function buildDay(ctx: FeatureRequestContext, cat: Catalog, date: string, today: string): Promise<DayState> {
  const [rows, neighbors, aspect] = await Promise.all([
    setsOfDay(ctx, cat, date),
    neighborDates(ctx, date, today),
    // 共有の画像の縦横比は、使っている本人の設定(家族の分を開いていても)
    ctx.settings.get("shareAspect", actorContext(ctx).user.id),
  ]);
  const order: string[] = [];
  const byExercise = new Map<string, TrainingSet[]>();
  for (const r of rows) {
    if (!byExercise.has(r.exercise_id)) {
      order.push(r.exercise_id);
      byExercise.set(r.exercise_id, []);
    }
    byExercise.get(r.exercise_id)!.push(toSet(r));
  }
  for (const sets of byExercise.values()) sets.sort((a, b) => a.seq - b.seq);
  const done = rows.filter((r) => r.reps !== null);
  const energy = dayEnergy(done.map((r) => energySet(cat, r)));
  return {
    date,
    prevDate: neighbors.prev,
    nextDate: neighbors.next,
    monthCount: neighbors.monthCount,
    bests: await priorBests(ctx, cat, date, order),
    exercises: order.map((exerciseId) => ({ exerciseId, sets: byExercise.get(exerciseId)! })),
    totals: {
      exercises: new Set(done.map((r) => r.exercise_id)).size,
      sets: done.filter(counted).length,
      reps: done.reduce((s, r) => s + (cat.find(r.exercise_id)?.method === "time" ? 0 : r.reps ?? 0), 0),
      load: done.reduce((s, r) => s + (r.load ?? 0), 0),
      minutes: energy.minutes,
      mets: energy.mets,
    },
    shareAspect: parseShareAspect(aspect),
  };
}

// ---- 部位ごとのカレンダー ----

/** 週のセット数のグラフ(段階4)の週の数 */
export const HISTORY_WEEKS = 12;

export async function buildHistory(ctx: FeatureRequestContext, today: string, month: string): Promise<HistoryState> {
  // グラフは、表示している月の終わり(今月なら今日)の週までの12週
  const [y, m] = month.split("-").map(Number) as [number, number];
  const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const end = monthEnd < today ? monthEnd : today;
  const first = addDays(weekStart(end), -7 * (HISTORY_WEEKS - 1));
  const [rows, weekRows] = await Promise.all([
    ctx.db
      .prepare("SELECT DISTINCT date, exercise_id FROM training_sets WHERE user_id = ? AND date >= ? AND date < ? AND reps IS NOT NULL ORDER BY date")
      .bind(ctx.user.id, `${month}-01`, `${month}-32`)
      .all<{ date: string; exercise_id: string }>(),
    ctx.db
      .prepare("SELECT date, exercise_id, COUNT(*) AS n FROM training_sets WHERE user_id = ? AND date >= ? AND date <= ? AND reps IS NOT NULL AND kind IS NULL GROUP BY date, exercise_id")
      .bind(ctx.user.id, first, end)
      .all<{ date: string; exercise_id: string; n: number }>(),
  ]);
  const days: HistoryState["days"] = [];
  for (const r of rows.results) {
    const last = days.at(-1);
    if (last && last.date === r.date) last.exerciseIds.push(r.exercise_id);
    else days.push({ date: r.date, exerciseIds: [r.exercise_id] });
  }
  const weeks: HistoryState["weeks"] = Array.from({ length: HISTORY_WEEKS }, (_, i) => ({ start: addDays(first, 7 * i), sets: {} }));
  for (const r of weekRows.results) {
    const week = weeks[Math.floor((Date.parse(`${r.date}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / (7 * 86_400_000))];
    if (week) week.sets[r.exercise_id] = (week.sets[r.exercise_id] ?? 0) + r.n;
  }
  return { today, month, days, weeks, weeksEnd: end };
}

// ---- 種目の選択 ----

export async function buildSelect(ctx: FeatureRequestContext, date: string): Promise<SelectState> {
  // 見出しの経過も日付で数える(PR #93)ので、最後にやった日(lastDates)だけ返す
  return { date, ...(await exerciseActivity(ctx.db, ctx.user.id, date)) };
}

/** 部位の充電メーター(段階4)に使う、種目ごとの、その日までの最後の日と、その日までの7日間のセット数 */
export async function exerciseActivity(
  db: D1Database,
  userId: number,
  date: string,
): Promise<{ lastDates: Record<string, string>; weekSets: Record<string, number> }> {
  // ウィジェットの更新のたびに呼ばれるので、記録の全期間をなめない(2026-12-20。D1 の読み取り行数の上限に近づいた件)。
  // 以前は全セットを GROUP BY していて、読み取り行数が記録の数に比例して増えていた。
  const [last, week] = await db.batch([
    // 最後の日: 索引 training_sets_user_exercise で、種目を1つずつ飛ばして(skip scan)、種目ごとに最後の日だけを読む
    db
      .prepare(
        "/* plan-ok: 種目ごとに索引で数行だけ読む(skip scan) */ WITH RECURSIVE ex(id) AS (" +
          "SELECT (SELECT MIN(exercise_id) FROM training_sets WHERE user_id = ?) " +
          "UNION ALL SELECT (SELECT MIN(exercise_id) FROM training_sets WHERE user_id = ? AND exercise_id > ex.id) FROM ex WHERE ex.id IS NOT NULL) " +
          "SELECT id AS exercise_id, (SELECT MAX(date) FROM training_sets WHERE user_id = ? AND exercise_id = ex.id AND date <= ? AND reps IS NOT NULL) AS date " +
          "FROM ex WHERE id IS NOT NULL",
      )
      .bind(userId, userId, userId, date),
    // 7日間のセット数: その7日間の行だけを読む
    db
      .prepare(
        "SELECT exercise_id, COUNT(*) AS week FROM training_sets WHERE user_id = ? AND date >= ? AND date <= ? AND reps IS NOT NULL AND kind IS NULL GROUP BY exercise_id",
      )
      .bind(userId, addDays(date, -6), date),
  ]);
  return {
    lastDates: Object.fromEntries(
      (last!.results as { exercise_id: string; date: string | null }[]).filter((r) => r.date !== null).map((r) => [r.exercise_id, r.date!]),
    ),
    weekSets: Object.fromEntries((week!.results as { exercise_id: string; week: number }[]).map((r) => [r.exercise_id, r.week])),
  };
}

// ---- 種目 ----

function maxRecords(exercise: Exercise, rows: SetRow[]): ExerciseState["max"] {
  let weight: MaxRecord | null = null;
  let reps: MaxRecord | null = null;
  let oneRm: MaxRecord | null = null;
  for (const r of rows) {
    if (r.reps === null || r.reps <= 0) continue;
    const lifted = liftedWeight({ method: exercise.method, weight: r.weight, reps: r.reps, bodyKg: r.body_kg, bodyFactor: exercise.bodyFactor });
    const w = lifted ?? r.weight ?? 0;
    const rec: MaxRecord = { weight: w, entered: r.weight, reps: r.reps, date: r.date, oneRm: lifted !== null ? estimate1RM(lifted, r.reps) : 0 };
    if (!weight || w > weight.weight || (w === weight.weight && r.reps > weight.reps)) weight = rec;
    if (!reps || r.reps > reps.reps || (r.reps === reps.reps && w > reps.weight)) reps = rec;
    // 推定1RM は12回以下のセットから出す(メモの決定)
    if (lifted !== null && r.reps <= RM_MAX_REPS && (!oneRm || rec.oneRm > oneRm.oneRm)) oneRm = rec;
  }
  return { weight, reps, oneRm };
}

export async function buildExercise(
  ctx: FeatureRequestContext,
  cat: Catalog,
  date: string,
  exercise: Exercise,
  pendingTag: string | null = null,
): Promise<ExerciseState> {
  const [dayRows, history, rest, body, note] = await Promise.all([
    setsOfDay(ctx, cat, date),
    ctx.db
      .prepare(`SELECT ${COLUMNS} FROM training_sets WHERE user_id = ? AND exercise_id = ? AND reps IS NOT NULL ORDER BY date, seq`)
      .bind(ctx.user.id, exercise.id)
      .all<SetRow>(),
    restSettingsOf(ctx),
    isBodyweight(exercise) ? bodyWeightFor(ctx, date) : Promise.resolve(null),
    exerciseNote(ctx, exercise.id),
  ]);
  const own = dayRows.filter((r) => r.exercise_id === exercise.id).sort((a, b) => a.seq - b.seq);
  // その日のタグ(セットが無ければ、画面で選んだだけのタグ)。タグがあれば、同じタグの記録どうしで比べる(2026-12-17)
  const tag = own.find((r) => r.tag)?.tag ?? (own.length === 0 ? pendingTag : null);
  const compared = tag ? history.results.filter((r) => r.tag === tag) : history.results;
  const before = compared.filter((r) => r.date < date);
  const lastDate = before.at(-1)?.date ?? null;
  return {
    date,
    exerciseId: exercise.id,
    sets: own.map(toSet),
    tag,
    tags: usedTags(history.results),
    last: lastDate ? { date: lastDate, sets: before.filter((r) => r.date === lastDate).map(toSet) } : null,
    max: maxRecords(exercise, compared),
    // 今日の勝ち条件に使う、この日より前の自己ベスト
    prevBest: maxRecords(exercise, before).oneRm?.oneRm ?? null,
    // 推定1RM の推移(段階4)。この日までの、日ごとのいちばん大きい値
    trend: oneRmTrend(
      exercise,
      compared.filter((r) => r.date <= date).map((r) => ({ date: r.date, weight: r.weight, reps: r.reps, bodyKg: r.body_kg })),
    ),
    bodyKg: body?.kg ?? null,
    restAlert: rest.restAlert,
    timerButtons: rest.timerButtons,
    note,
  };
}

/** 種目の共通のメモ(PR #98。training_prefs の kind 'note'、key は種目の ID) */
async function exerciseNote(ctx: FeatureRequestContext, exerciseId: string): Promise<string | null> {
  const row = await ctx.db
    .prepare("SELECT value FROM training_prefs WHERE user_id = ? AND kind = 'note' AND key = ?")
    .bind(ctx.user.id, exerciseId)
    .first<{ value: string }>();
  return row?.value || null;
}

/** 種目の共通のメモを保存する(空なら消す) */
export async function setExerciseNote(ctx: FeatureRequestContext, exerciseId: string, note: string | null): Promise<void> {
  if (note === null) {
    await ctx.db.prepare("DELETE FROM training_prefs WHERE user_id = ? AND kind = 'note' AND key = ?").bind(ctx.user.id, exerciseId).run();
    return;
  }
  await ctx.db
    .prepare(
      "INSERT INTO training_prefs (user_id, kind, key, value, updated_at) VALUES (?, 'note', ?, ?, ?) ON CONFLICT (user_id, kind, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(ctx.user.id, exerciseId, note, nowIso())
    .run();
}

/** この種目で使ったタグ(新しく使った順) */
function usedTags(rows: readonly SetRow[]): string[] {
  const out: string[] = [];
  for (let i = rows.length - 1; i >= 0; i--) {
    const t = rows[i]!.tag;
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** タグの長さの上限(文字) */
export const TAG_MAX = 20;

/** タグを整える。空や長すぎるものは null(タグなし)か undefined(だめ) */
export function cleanTag(value: unknown): string | null | undefined {
  if (value === null || value === "") return null;
  if (typeof value !== "string") return undefined;
  const t = value.trim().replace(/\s+/g, " ");
  if (t === "") return null;
  return [...t].length <= TAG_MAX ? t : undefined;
}

/** その日のその種目のセットのタグを、まとめて変える */
export async function setDayTag(ctx: FeatureRequestContext, date: string, exerciseId: string, tag: string | null): Promise<void> {
  await ctx.db
    .prepare("UPDATE training_sets SET tag = ?, updated_at = ? WHERE user_id = ? AND date = ? AND exercise_id = ?")
    .bind(tag, nowIso(), ctx.user.id, date, exerciseId)
    .run();
}

/** 次のセットの番号と、その日のその種目のタグ(セットは同じタグを引き継ぐ) */
async function nextSeq(ctx: FeatureRequestContext, date: string, exerciseId: string): Promise<{ seq: number; tag: string | null }> {
  const row = await ctx.db
    .prepare("SELECT MAX(seq) AS seq, MAX(tag) AS tag FROM training_sets WHERE user_id = ? AND exercise_id = ? AND date = ?")
    .bind(ctx.user.id, exerciseId, date)
    .first<{ seq: number | null; tag: string | null }>();
  return { seq: (row?.seq ?? 0) + 1, tag: row?.tag ?? null };
}

export interface SetInputBody {
  weight: number | null;
  reps: number | null;
  restSeconds: number | null;
  /** 限界まであと何回(0〜3。3 は「3回以上」)。直すときだけ */
  rir?: number | null;
  /** セットの種類(アップ・ドロップ。PR #96)。空はふつうのセット */
  kind?: SetKind | null;
  /** セットのメモ(PR #96)。前回のコピー(PR #98)と直すときだけ */
  memo?: string | null;
}

/** セットを足す。タグは、その日のその種目のセットがあればそれを引き継ぎ、無ければ tag(画面で選んだタグ)を使う */
export async function addSet(ctx: FeatureRequestContext, date: string, exercise: Exercise, input: SetInputBody, tag: string | null = null): Promise<void> {
  const [body, next] = await Promise.all([isBodyweight(exercise) ? bodyWeightFor(ctx, date) : Promise.resolve(null), nextSeq(ctx, date, exercise.id)]);
  const now = nowIso();
  await ctx.db
    .prepare(
      "INSERT INTO training_sets (user_id, date, exercise_id, seq, weight, reps, body_kg, body_date, load, rest_seconds, done_at, tag, kind, memo, rir, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      ctx.user.id,
      date,
      exercise.id,
      next.seq,
      input.weight,
      input.reps,
      body?.kg ?? null,
      body?.date ?? null,
      computeLoad(exercise, input.weight, input.reps, body?.kg ?? null),
      input.restSeconds,
      input.reps !== null ? now : null,
      next.seq > 1 ? next.tag : tag,
      input.kind ?? null,
      input.memo ?? null,
      // メインのセットは基本限界までやるので、回数が入ったら RIR を 0 にする(PR #98。ユーザー決定)
      input.reps !== null && !input.kind ? (input.rir ?? 0) : null,
      now,
      now,
    )
    .run();
  await forgetPastTotals(ctx, [date]);
}

export async function getSet(ctx: FeatureRequestContext, id: number): Promise<SetRow | null> {
  return ctx.db.prepare(`SELECT ${COLUMNS} FROM training_sets WHERE id = ? AND user_id = ?`).bind(id, ctx.user.id).first<SetRow>();
}

/**
 * セットを直す。回数が初めて入った時刻を、トレーニング時間に使う(done_at)。
 * 回数を消したら、予定に戻す(done_at を消す)。
 */
export async function updateSet(ctx: FeatureRequestContext, exercise: Exercise, row: SetRow, patch: Partial<SetInputBody>): Promise<void> {
  const weight = patch.weight !== undefined ? patch.weight : row.weight;
  const reps = patch.reps !== undefined ? patch.reps : row.reps;
  const restSeconds = patch.restSeconds !== undefined ? patch.restSeconds : row.rest_seconds;
  const doneAt = reps === null ? null : row.done_at ?? nowIso();
  const kind = patch.kind !== undefined ? patch.kind : kindOf(row.kind);
  const memo = patch.memo !== undefined ? patch.memo : row.memo;
  // 回数を消したら RIR も消す(予定のセットに RIR は無い)。アップとドロップには RIR が無い(PR #96・#98)。
  // メインのセットは基本限界までやるので、回数が入ったとき(とアップ・ドロップから戻したとき)は RIR を 0 にする(PR #98。ユーザー決定)
  const rir =
    reps === null || kind !== null ? null : patch.rir !== undefined ? patch.rir : (row.rir ?? 0);
  await ctx.db
    .prepare("UPDATE training_sets SET weight = ?, reps = ?, load = ?, rest_seconds = ?, done_at = ?, rir = ?, kind = ?, memo = ?, updated_at = ? WHERE id = ? AND user_id = ?")
    .bind(weight, reps, computeLoad(exercise, weight, reps, row.body_kg), restSeconds, doneAt, rir, kind, memo, nowIso(), row.id, ctx.user.id)
    .run();
  await forgetPastTotals(ctx, [row.date]);
}

export async function deleteSet(ctx: FeatureRequestContext, id: number): Promise<void> {
  await ctx.db.prepare("DELETE FROM training_sets WHERE id = ? AND user_id = ?").bind(id, ctx.user.id).run();
}

/**
 * 前回の記録をコピーする(メモの決定: 重さまで。回数は空のままにし、画面で前回の回数と RM を薄く出す)。
 * セットの数・アップとドロップ(PR #96)・メモ(PR #98。ユーザー決定)も、そのまま記録に残す。
 * その日にこの種目のセットがあれば、何もしない。
 */
export async function copyLast(ctx: FeatureRequestContext, cat: Catalog, date: string, exercise: Exercise, pendingTag: string | null = null): Promise<void> {
  const state = await buildExercise(ctx, cat, date, exercise, pendingTag);
  if (state.sets.length > 0 || !state.last) return;
  // タグを選んでいなければ前回のタグを、選んでいればそのタグを引き継ぐ
  const tag = state.tag ?? state.last.sets[0]?.tag ?? null;
  // 重さまで入れる。回数は空のまま(画面で薄く出す)。アップとドロップの並び(PR #96)とメモ(PR #98)はそのまま記録に残す
  for (const s of state.last.sets) await addSet(ctx, date, exercise, { weight: s.weight, reps: null, restSeconds: null, kind: s.kind, memo: s.memo }, tag);
}

// ---- 本人の種目の一覧(本人が足した種目・部位の変更・出さない部位) ----

interface CustomRow {
  id: number;
  name: string;
  part: string;
  method: string;
  body_factor: number | null;
}

/** 本人の種目の一覧を読む */
export async function loadCatalogData(ctx: FeatureRequestContext): Promise<CatalogData> {
  return loadCatalogDataOf(ctx.db, ctx.user.id);
}

/** 人の種目の一覧を読む(定期実行からも使う) */
export async function loadCatalogDataOf(db: D1Database, userId: number): Promise<CatalogData> {
  const [custom, prefs] = await Promise.all([
    db.prepare("SELECT id, name, part, method, body_factor FROM training_custom_exercises WHERE user_id = ? ORDER BY id").bind(userId).all<CustomRow>(),
    db.prepare("SELECT kind, key, value FROM training_prefs WHERE user_id = ?").bind(userId).all<{ kind: string; key: string; value: string }>(),
  ]);
  const prefRows = prefs.results;
  return {
    custom: custom.results
      .filter((r) => isRecordMethod(r.method))
      .map((r) => ({ id: `u_${r.id}`, name: r.name, part: r.part, method: r.method as Exercise["method"], bodyFactor: r.body_factor })),
    overrides: Object.fromEntries(prefRows.filter((r) => r.kind === "part").map((r) => [r.key, r.value])),
    grouped: ALL_MAJORS.filter((m) => prefRows.some((r) => r.kind === "group" && r.key === m)),
    shown: Object.fromEntries(
      prefRows
        .filter((r) => r.kind === "shown" && ALL_MAJORS.includes(r.key as MajorPartId))
        .map((r) => [r.key, parseIdList(r.value)])
        .filter(([, ids]) => ids !== null),
    ) as NonNullable<CatalogData["shown"]>,
    ...targetsOf(prefRows.find((r) => r.kind === "meta" && r.key === "targets")?.value),
    ...widgetPartsOf(prefRows.find((r) => r.kind === "meta" && r.key === "widgetParts")?.value),
  };
}

function widgetPartsOf(value: string | undefined): Pick<CatalogData, "widgetParts"> {
  const ids = value ? parseIdList(value) : null;
  return ids && ids.length > 0 ? { widgetParts: ids.slice(0, WIDGET_PARTS_MAX) } : {};
}

/** ウィジェットに出す部位を保存する(2026-12-19。null か空なら自動に戻す)。kind 'meta'、key 'widgetParts' */
export async function setWidgetParts(ctx: FeatureRequestContext, keys: readonly string[] | null): Promise<void> {
  if (keys === null || keys.length === 0) {
    await ctx.db.prepare("DELETE FROM training_prefs WHERE user_id = ? AND kind = 'meta' AND key = 'widgetParts'").bind(ctx.user.id).run();
    return;
  }
  await ctx.db
    .prepare(
      "INSERT INTO training_prefs (user_id, kind, key, value, updated_at) VALUES (?, 'meta', 'widgetParts', ?, ?) ON CONFLICT (user_id, kind, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(ctx.user.id, JSON.stringify(keys), nowIso())
    .run();
}

function targetsOf(value: string | undefined): Pick<CatalogData, "targets"> {
  if (!value) return {};
  try {
    const t = parseTargetOverrides(JSON.parse(value));
    return t ? { targets: t } : {};
  } catch {
    return {};
  }
}

/** 部位の目標を保存する(2026-12-17 PR #93。null なら初期値に戻す)。kind 'meta'、key 'targets' に、変えたところだけ */
export async function setTargets(ctx: FeatureRequestContext, targets: TargetOverrides | null): Promise<void> {
  if (targets === null) {
    await ctx.db.prepare("DELETE FROM training_prefs WHERE user_id = ? AND kind = 'meta' AND key = 'targets'").bind(ctx.user.id).run();
    return;
  }
  await ctx.db
    .prepare(
      "INSERT INTO training_prefs (user_id, kind, key, value, updated_at) VALUES (?, 'meta', 'targets', ?, ?) ON CONFLICT (user_id, kind, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(ctx.user.id, JSON.stringify(targets), nowIso())
    .run();
}

function parseIdList(value: string): string[] | null {
  try {
    const v: unknown = JSON.parse(value);
    return Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null;
  } catch {
    return null;
  }
}

/** 標準で出す種目を保存する(ids が null なら初期値に戻す。2026-12-17) */
export async function setShownExercises(ctx: FeatureRequestContext, major: MajorPartId, ids: readonly string[] | null): Promise<void> {
  if (ids === null) {
    await ctx.db.prepare("DELETE FROM training_prefs WHERE user_id = ? AND kind = 'shown' AND key = ?").bind(ctx.user.id, major).run();
    return;
  }
  await ctx.db
    .prepare(
      "INSERT INTO training_prefs (user_id, kind, key, value, updated_at) VALUES (?, 'shown', ?, ?, ?) ON CONFLICT (user_id, kind, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(ctx.user.id, major, JSON.stringify(ids), nowIso())
    .run();
}

export async function loadCatalog(ctx: FeatureRequestContext): Promise<Catalog> {
  return buildCatalog(await loadCatalogData(ctx));
}

/** 「u_<番号>」から番号を取り出す(本人が足した種目でなければ null) */
export function customRowId(exerciseId: string): number | null {
  const m = /^u_(\d+)$/.exec(exerciseId);
  return m ? Number(m[1]) : null;
}

export interface CustomExerciseInput {
  name: string;
  part: string;
  method: Exercise["method"];
  bodyFactor: number | null;
}

export async function addCustomExercise(ctx: FeatureRequestContext, input: CustomExerciseInput): Promise<string> {
  const now = nowIso();
  const row = await ctx.db
    .prepare("INSERT INTO training_custom_exercises (user_id, name, part, method, body_factor, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(ctx.user.id, input.name, input.part, input.method, input.bodyFactor, now, now)
    .first<{ id: number }>();
  return `u_${row!.id}`;
}

/** 名前と部位は、いつでも直せる。記録の仕方と体重の係数は、記録が無いときだけ(負荷量の計算が変わるため。Claude の判断) */
export async function updateCustomExercise(ctx: FeatureRequestContext, rowId: number, patch: Partial<CustomExerciseInput>): Promise<void> {
  const row = await ctx.db
    .prepare("SELECT id, name, part, method, body_factor FROM training_custom_exercises WHERE id = ? AND user_id = ?")
    .bind(rowId, ctx.user.id)
    .first<CustomRow>();
  if (!row) return;
  await ctx.db
    .prepare("UPDATE training_custom_exercises SET name = ?, part = ?, method = ?, body_factor = ?, updated_at = ? WHERE id = ? AND user_id = ?")
    .bind(
      patch.name ?? row.name,
      patch.part ?? row.part,
      patch.method ?? row.method,
      patch.bodyFactor !== undefined ? patch.bodyFactor : row.body_factor,
      nowIso(),
      rowId,
      ctx.user.id,
    )
    .run();
}

/** その種目の記録があるか */
export async function hasSets(ctx: FeatureRequestContext, exerciseId: string): Promise<boolean> {
  const row = await ctx.db
    .prepare("SELECT 1 AS ok FROM training_sets WHERE user_id = ? AND exercise_id = ? LIMIT 1")
    .bind(ctx.user.id, exerciseId)
    .first<{ ok: number }>();
  return row !== null;
}

export async function deleteCustomExercise(ctx: FeatureRequestContext, rowId: number): Promise<void> {
  await ctx.db.prepare("DELETE FROM training_custom_exercises WHERE id = ? AND user_id = ?").bind(rowId, ctx.user.id).run();
}

/** 決まっている種目の部位を変える。初期値と同じなら、変更を消す */
export async function setPartOverride(ctx: FeatureRequestContext, exerciseId: string, part: string | null): Promise<void> {
  if (part === null) {
    await ctx.db.prepare("DELETE FROM training_prefs WHERE user_id = ? AND kind = 'part' AND key = ?").bind(ctx.user.id, exerciseId).run();
    return;
  }
  await ctx.db
    .prepare(
      "INSERT INTO training_prefs (user_id, kind, key, value, updated_at) VALUES (?, 'part', ?, ?, ?) ON CONFLICT (user_id, kind, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(ctx.user.id, exerciseId, part, nowIso())
    .run();
}

/** 下の部位で区切って出す上の部位を入れ替える(kind = 'group'、key は上の部位) */
export async function setGroupedMajors(ctx: FeatureRequestContext, majors: readonly MajorPartId[]): Promise<void> {
  const now = nowIso();
  await ctx.db.batch([
    ctx.db.prepare("DELETE FROM training_prefs WHERE user_id = ? AND kind = 'group'").bind(ctx.user.id),
    ...majors.map((key) =>
      ctx.db.prepare("INSERT INTO training_prefs (user_id, kind, key, value, updated_at) VALUES (?, 'group', ?, '1', ?)").bind(ctx.user.id, key, now),
    ),
  ]);
}

// ---- サカミルへの受け渡し(日ごとのトレーニング時間とメッツ) ----

/**
 * 筋トレ記録が書く共通データ(2026-12-16。ユーザー決定。共通メモ「筋トレ記録とサカミルの受け渡し」)。
 * ID は「ユーザーID:日付」、種類は「training:ユーザーID」、値はトレーニング時間(分)、payload に {"mets": その日のメッツ, "sets": セット数}。
 * 記録が無くなった日は、値 0 で残す(共通データは期間で消すと、ほかの人の分も消えるため)。サカミルは値が 0 より大きい日を「筋トレした日」とする。
 */
export const DAY_SOURCE = "training_day";
export const dayKind = (userId: number) => `training:${userId}`;

function energySet(cat: Catalog, r: SetRow): EnergySet {
  const part = cat.find(r.exercise_id)?.part;
  return {
    exerciseId: r.exercise_id,
    major: part ? (parsePartKey(part)?.major ?? null) : null,
    at: r.done_at ? Date.parse(r.done_at) : null,
    restSeconds: r.rest_seconds,
    createdAt: r.created_at ? Date.parse(r.created_at) : null,
  };
}

function daySummary(cat: Catalog, userId: number, date: string, rows: readonly SetRow[]) {
  const done = rows.filter((r) => r.reps !== null);
  const energy = dayEnergy(done.map((r) => energySet(cat, r)));
  return {
    id: `${userId}:${date}`,
    kind: dayKind(userId),
    recordedAt: dayStartIso(date),
    value: Math.round(energy.minutes * 10) / 10,
    unit: "min",
    payload: JSON.stringify({ mets: energy.mets, sets: done.filter(counted).length }),
  };
}

/** その日の時間とメッツを書き直す(セットを足す・直す・消すたびに呼ぶ) */
export async function writeDaySummary(ctx: FeatureRequestContext, cat: Catalog, date: string): Promise<void> {
  await writeDaySummaries(ctx, cat, [date]);
}

export async function writeDaySummaries(ctx: FeatureRequestContext, cat: Catalog, dates: readonly string[]): Promise<void> {
  if (dates.length === 0) return;
  // セットを消したときや取り込みも、ここを通る(累計の控えも、この日たちが今月より前なら消す)
  await forgetPastTotals(ctx, dates);
  const unique = [...new Set(dates)].sort();
  const rows = await ctx.db
    .prepare(`SELECT ${COLUMNS} FROM training_sets WHERE user_id = ? AND date >= ? AND date <= ? AND reps IS NOT NULL`)
    .bind(ctx.user.id, unique[0], unique.at(-1))
    .all<SetRow>();
  const byDate = new Map<string, SetRow[]>(unique.map((d) => [d, []]));
  for (const r of rows.results) byDate.get(r.date)?.push(r);
  await ctx.data.upsert(
    DAY_SOURCE,
    [...byDate].map(([date, sets]) => daySummary(cat, ctx.user.id, date, sets)),
  );
}

/**
 * 時間とメッツの数え方の版。数え方を変えたら上げる。
 * 本人の記録の版がこれより古ければ、ホームを開いたときに、すべての日の時間とメッツを書き直す(サカミルの消費カロリーに効く)。
 * - 2026-12-17: ビッグ3以外のメッツを上の部位ごとに、過去の記録の休憩を 90秒 → 120秒(ユーザー決定)
 * - 2026-12-31: トレーニング時間の起点を、その日の最初のセットを作った時刻に。30分あいても区切らない(ユーザー決定)
 */
export const ENERGY_VERSION = "2026-12-31";

export async function refreshDaySummariesIfOld(ctx: FeatureRequestContext): Promise<boolean> {
  const row = await ctx.db
    .prepare("SELECT value FROM training_prefs WHERE user_id = ? AND kind = 'meta' AND key = 'energy'")
    .bind(ctx.user.id)
    .first<{ value: string }>();
  if (row?.value === ENERGY_VERSION) return false;
  await rewriteAllDaySummaries(ctx, await loadCatalog(ctx));
  await ctx.db
    .prepare(
      "INSERT INTO training_prefs (user_id, kind, key, value, updated_at) VALUES (?, 'meta', 'energy', ?, ?) ON CONFLICT (user_id, kind, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(ctx.user.id, ENERGY_VERSION, nowIso())
    .run();
  return true;
}

/** 記録のあるすべての日の時間とメッツを書き直す */
async function rewriteAllDaySummaries(ctx: FeatureRequestContext, cat: Catalog): Promise<void> {
  const dates = await ctx.db
    .prepare("SELECT DISTINCT date FROM training_sets WHERE user_id = ? AND reps IS NOT NULL")
    .bind(ctx.user.id)
    .all<{ date: string }>();
  await writeDaySummaries(
    ctx,
    cat,
    dates.results.map((r) => r.date),
  );
}

/** その種目をやった日の時間とメッツを書き直す(種目の部位を変えると、メッツが変わるため) */
export async function rewriteDaySummariesOf(ctx: FeatureRequestContext, cat: Catalog, exerciseId: string): Promise<void> {
  const dates = await ctx.db
    .prepare("SELECT DISTINCT date FROM training_sets WHERE user_id = ? AND exercise_id = ? AND reps IS NOT NULL")
    .bind(ctx.user.id, exerciseId)
    .all<{ date: string }>();
  await writeDaySummaries(
    ctx,
    cat,
    dates.results.map((r) => r.date),
  );
}

// ---- 今のアプリ(筋トレMEMO)の過去の記録の取り込み ----


/** 1つの文に入れる行の数(D1 の1つの文の値は100個まで。1行12個) */
const IMPORT_ROWS_PER_STATEMENT = 8;

/**
 * 取り込んだ記録を消す(取り込み直しの最初に呼ぶ)。手で入れた記録は消さない。消した日を返す。
 */
export async function clearImported(ctx: FeatureRequestContext, cat: Catalog): Promise<string[]> {
  const dates = await ctx.db
    .prepare("SELECT DISTINCT date FROM training_sets WHERE user_id = ? AND source = 'import'")
    .bind(ctx.user.id)
    .all<{ date: string }>();
  await ctx.db.prepare("DELETE FROM training_sets WHERE user_id = ? AND source = 'import'").bind(ctx.user.id).run();
  const list = dates.results.map((r) => r.date);
  await writeDaySummaries(ctx, cat, list);
  return list;
}

/**
 * 過去の記録を取り込む(2026-12-16)。
 * - 時刻は残っていないので done_at は空(トレーニング時間は、休憩の目安から出す。calc.ts の dayEnergy)。
 * - 手で入れた記録がある日は取り込まない(二重にしないため。Claude の判断)。
 * - 自重の種目は、その日(無ければ前)のサカミルの体重で負荷量を出す。
 * - 画面から何回かに分けて送る(1回の処理を短くするため)。
 */
export async function importDays(ctx: FeatureRequestContext, cat: Catalog, days: readonly ImportDay[]): Promise<ImportResult> {
  if (days.length === 0) return { days: 0, sets: 0, skipped: [] };
  const dates = days.map((d) => d.date).sort();
  const from = dates[0]!;
  const to = dates.at(-1)!;
  const [handRows, weights] = await Promise.all([
    ctx.db
      .prepare("SELECT DISTINCT date FROM training_sets WHERE user_id = ? AND date >= ? AND date <= ? AND source IS NULL")
      .bind(ctx.user.id, from, to)
      .all<{ date: string }>(),
    ctx.data.query(WEIGHT_SOURCE, { kinds: [weightKind(ctx.user.id)], to: dayStartIso(addDays(to, 1)), order: "asc" }),
  ]);
  const hand = new Set(handRows.results.map((r) => r.date));
  const weightList = weights.filter((w) => w.value !== null).map((w) => ({ date: jstDate(new Date(w.recordedAt)), kg: w.value! }));
  const bodyOn = (date: string) => {
    let found: { date: string; kg: number } | null = null;
    for (const w of weightList) if (w.date <= date) found = w;
    return found;
  };
  const now = nowIso();
  const values: (string | number | null)[][] = [];
  const imported: string[] = [];
  const skipped: string[] = [];
  for (const day of days) {
    if (hand.has(day.date)) {
      skipped.push(day.date);
      continue;
    }
    imported.push(day.date);
    for (const ex of day.exercises) {
      const exercise = cat.find(ex.exerciseId)!;
      const body = isBodyweight(exercise) ? bodyOn(day.date) : null;
      ex.sets.forEach(([weight, reps], i) => {
        const load = computeLoad(exercise, weight, reps, body?.kg ?? null);
        values.push([ctx.user.id, day.date, exercise.id, i + 1, weight, reps, body?.kg ?? null, body?.date ?? null, load, "import", now, now]);
      });
    }
  }
  const statements = [];
  for (let i = 0; i < values.length; i += IMPORT_ROWS_PER_STATEMENT) {
    const chunk = values.slice(i, i + IMPORT_ROWS_PER_STATEMENT);
    statements.push(
      ctx.db
        .prepare(
          `INSERT INTO training_sets (user_id, date, exercise_id, seq, weight, reps, body_kg, body_date, load, source, created_at, updated_at) VALUES ${chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}`,
        )
        .bind(...chunk.flat()),
    );
  }
  if (statements.length > 0) await ctx.db.batch(statements);
  await writeDaySummaries(ctx, cat, imported);
  return { days: imported.length, sets: values.length, skipped };
}
