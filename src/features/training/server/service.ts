/**
 * 筋トレ記録のサーバー側の処理(2026-12-16)。
 * - 記録は人ごと(すべての問い合わせを user_id で絞る)。
 * - 負荷量と使った体重は、保存したときに計算して残す。自重の種目の体重は、サカミルが共通データに書き出した体重を使う
 *   (出どころ meal_weight、種類 weight:<ユーザーID>。共通メモ「筋トレ記録とサカミルの受け渡し」)。
 *   その日の体重が無ければ、それより前の最新の体重を仮に使い、その日の体重が後から届いたら、その日の記録だけ入れ替える。
 */
import { addDays, jstDate, nowIso, type FeatureRequestContext } from "../../../core/server/feature-api";
import { estimate1RM, liftedWeight, RM_MAX_REPS, setLoad, trainingMinutes } from "../shared/calc";
import { findExercise, type Exercise } from "../shared/exercises";
import type { DayState, ExerciseState, HomeState, MaxRecord, RestAlert, SelectState, TrainingSet } from "../shared/types";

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
}

const COLUMNS = "id, date, exercise_id, seq, weight, reps, body_kg, body_date, load, rest_seconds, done_at";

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
async function refreshBodyWeights(ctx: FeatureRequestContext, date: string, rows: SetRow[]): Promise<SetRow[]> {
  const stale = rows.filter((r) => {
    const e = findExercise(r.exercise_id);
    return e && isBodyweight(e) && (r.body_date === null || r.body_date < date);
  });
  if (stale.length === 0) return rows;
  const body = await bodyWeightFor(ctx, date);
  if (!body) return rows;
  const changed = stale.filter((r) => r.body_date !== body.date || r.body_kg !== body.kg);
  if (changed.length === 0) return rows;
  const now = nowIso();
  const updates = changed.map((r) => {
    const load = computeLoad(findExercise(r.exercise_id)!, r.weight, r.reps, body.kg);
    r.body_kg = body.kg;
    r.body_date = body.date;
    r.load = load;
    return ctx.db
      .prepare("UPDATE training_sets SET body_kg = ?, body_date = ?, load = ?, updated_at = ? WHERE id = ? AND user_id = ?")
      .bind(body.kg, body.date, load, now, r.id, ctx.user.id);
  });
  await ctx.db.batch(updates);
  return rows;
}

async function setsOfDay(ctx: FeatureRequestContext, date: string): Promise<SetRow[]> {
  const rows = await ctx.db
    .prepare(`SELECT ${COLUMNS} FROM training_sets WHERE user_id = ? AND date = ? ORDER BY id`)
    .bind(ctx.user.id, date)
    .all<SetRow>();
  return refreshBodyWeights(ctx, date, rows.results);
}

export async function restAlertOf(ctx: FeatureRequestContext): Promise<RestAlert> {
  return (await ctx.settings.get("restAlert", ctx.user.id)) === "shortcut" ? "shortcut" : "audio";
}

// ---- ホーム ----

/** 日付の週の初め(日曜) */
export function weekStart(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -day);
}

export async function buildHome(ctx: FeatureRequestContext, today: string, month: string): Promise<HomeState> {
  const from42 = addDays(weekStart(today), -35);
  const [monthRows, recentRows, total, todayState] = await Promise.all([
    ctx.db
      .prepare("SELECT DISTINCT date FROM training_sets WHERE user_id = ? AND date >= ? AND date < ? AND reps IS NOT NULL ORDER BY date")
      .bind(ctx.user.id, `${month}-01`, `${month}-32`)
      .all<{ date: string }>(),
    ctx.db
      .prepare("SELECT date, SUM(load) AS load FROM training_sets WHERE user_id = ? AND date >= ? AND date <= ? AND reps IS NOT NULL GROUP BY date")
      .bind(ctx.user.id, from42, today)
      .all<{ date: string; load: number | null }>(),
    ctx.db
      .prepare("SELECT SUM(load) AS load, COUNT(DISTINCT date) AS days FROM training_sets WHERE user_id = ? AND reps IS NOT NULL")
      .bind(ctx.user.id)
      .first<{ load: number | null; days: number }>(),
    buildDay(ctx, today),
  ]);
  const byDate = new Map(recentRows.results.map((r) => [r.date, r.load ?? 0]));
  const sumSince = (from: string) => [...byDate].filter(([d]) => d >= from).reduce((s, [, v]) => s + v, 0);
  const thisWeek = weekStart(today);
  const weeks = Array.from({ length: 6 }, (_, i) => {
    const start = addDays(thisWeek, -7 * i);
    const end = addDays(start, 7);
    return { start, load: [...byDate].filter(([d]) => d >= start && d < end).reduce((s, [, v]) => s + v, 0) };
  });
  const trainedDates = monthRows.results.map((r) => r.date);
  return {
    today,
    month,
    trainedDates,
    load7: sumSince(addDays(today, -6)),
    load28: sumSince(addDays(today, -27)),
    loadTotal: total?.load ?? 0,
    weeks,
    monthDays: trainedDates.length,
    totalDays: total?.days ?? 0,
    todayExercises: todayState.exercises,
  };
}

// ---- その日 ----

export async function buildDay(ctx: FeatureRequestContext, date: string): Promise<DayState> {
  const rows = await setsOfDay(ctx, date);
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
  return {
    date,
    exercises: order.map((exerciseId) => ({ exerciseId, sets: byExercise.get(exerciseId)! })),
    totals: {
      exercises: new Set(done.map((r) => r.exercise_id)).size,
      sets: done.length,
      reps: done.reduce((s, r) => s + (findExercise(r.exercise_id)?.method === "time" ? 0 : r.reps ?? 0), 0),
      load: done.reduce((s, r) => s + (r.load ?? 0), 0),
      minutes: trainingMinutes(
        done.filter((r) => r.done_at).map((r) => ({ at: Date.parse(r.done_at!), restSeconds: r.rest_seconds ?? 0 })),
      ),
    },
  };
}

// ---- 種目の選択 ----

export async function buildSelect(ctx: FeatureRequestContext, date: string): Promise<SelectState> {
  const rows = await ctx.db
    .prepare("SELECT exercise_id, MAX(done_at) AS last FROM training_sets WHERE user_id = ? AND done_at IS NOT NULL GROUP BY exercise_id")
    .bind(ctx.user.id)
    .all<{ exercise_id: string; last: string }>();
  return { date, lastDoneAt: Object.fromEntries(rows.results.map((r) => [r.exercise_id, r.last])) };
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

export async function buildExercise(ctx: FeatureRequestContext, date: string, exercise: Exercise): Promise<ExerciseState> {
  const [dayRows, history, restAlert, body] = await Promise.all([
    setsOfDay(ctx, date),
    ctx.db
      .prepare(`SELECT ${COLUMNS} FROM training_sets WHERE user_id = ? AND exercise_id = ? AND reps IS NOT NULL ORDER BY date, seq`)
      .bind(ctx.user.id, exercise.id)
      .all<SetRow>(),
    restAlertOf(ctx),
    isBodyweight(exercise) ? bodyWeightFor(ctx, date) : Promise.resolve(null),
  ]);
  const sets = dayRows
    .filter((r) => r.exercise_id === exercise.id)
    .sort((a, b) => a.seq - b.seq)
    .map(toSet);
  const before = history.results.filter((r) => r.date < date);
  const lastDate = before.at(-1)?.date ?? null;
  return {
    date,
    exerciseId: exercise.id,
    sets,
    last: lastDate ? { date: lastDate, sets: before.filter((r) => r.date === lastDate).map(toSet) } : null,
    max: maxRecords(exercise, history.results),
    bodyKg: body?.kg ?? null,
    restAlert,
  };
}

async function nextSeq(ctx: FeatureRequestContext, date: string, exerciseId: string): Promise<number> {
  const row = await ctx.db
    .prepare("SELECT MAX(seq) AS seq FROM training_sets WHERE user_id = ? AND exercise_id = ? AND date = ?")
    .bind(ctx.user.id, exerciseId, date)
    .first<{ seq: number | null }>();
  return (row?.seq ?? 0) + 1;
}

export interface SetInputBody {
  weight: number | null;
  reps: number | null;
  restSeconds: number | null;
}

/** セットを足す */
export async function addSet(ctx: FeatureRequestContext, date: string, exercise: Exercise, input: SetInputBody): Promise<void> {
  const body = isBodyweight(exercise) ? await bodyWeightFor(ctx, date) : null;
  const now = nowIso();
  await ctx.db
    .prepare(
      "INSERT INTO training_sets (user_id, date, exercise_id, seq, weight, reps, body_kg, body_date, load, rest_seconds, done_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      ctx.user.id,
      date,
      exercise.id,
      await nextSeq(ctx, date, exercise.id),
      input.weight,
      input.reps,
      body?.kg ?? null,
      body?.date ?? null,
      computeLoad(exercise, input.weight, input.reps, body?.kg ?? null),
      input.restSeconds,
      input.reps !== null ? now : null,
      now,
      now,
    )
    .run();
}

export async function getSet(ctx: FeatureRequestContext, id: number): Promise<SetRow | null> {
  return ctx.db.prepare(`SELECT ${COLUMNS} FROM training_sets WHERE id = ? AND user_id = ?`).bind(id, ctx.user.id).first<SetRow>();
}

/**
 * セットを直す。回数が初めて入った時刻を、トレーニング時間に使う(done_at)。
 * 回数を消したら、予定に戻す(done_at を消す)。
 */
export async function updateSet(ctx: FeatureRequestContext, row: SetRow, patch: Partial<SetInputBody>): Promise<void> {
  const exercise = findExercise(row.exercise_id)!;
  const weight = patch.weight !== undefined ? patch.weight : row.weight;
  const reps = patch.reps !== undefined ? patch.reps : row.reps;
  const restSeconds = patch.restSeconds !== undefined ? patch.restSeconds : row.rest_seconds;
  const doneAt = reps === null ? null : row.done_at ?? nowIso();
  await ctx.db
    .prepare("UPDATE training_sets SET weight = ?, reps = ?, load = ?, rest_seconds = ?, done_at = ?, updated_at = ? WHERE id = ? AND user_id = ?")
    .bind(weight, reps, computeLoad(exercise, weight, reps, row.body_kg), restSeconds, doneAt, nowIso(), row.id, ctx.user.id)
    .run();
}

export async function deleteSet(ctx: FeatureRequestContext, id: number): Promise<void> {
  await ctx.db.prepare("DELETE FROM training_sets WHERE id = ? AND user_id = ?").bind(id, ctx.user.id).run();
}

/**
 * 前回の記録をコピーする(メモの決定: 重さまで。回数は空のままにし、画面で前回の回数を薄く出す)。
 * その日にこの種目のセットがあれば、何もしない。
 */
export async function copyLast(ctx: FeatureRequestContext, date: string, exercise: Exercise): Promise<void> {
  const state = await buildExercise(ctx, date, exercise);
  if (state.sets.length > 0 || !state.last) return;
  for (const s of state.last.sets) await addSet(ctx, date, exercise, { weight: s.weight, reps: null, restSeconds: null });
}
