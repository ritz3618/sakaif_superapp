/**
 * 筋トレ記録のサーバー側の処理(2026-12-16)。
 * - 記録は人ごと(すべての問い合わせを user_id で絞る)。種目の一覧も人ごと(本人が足した種目と部位の変更。catalog.ts)。
 * - 負荷量と使った体重は、保存したときに計算して残す。自重の種目の体重は、サカミルが共通データに書き出した体重を使う
 *   (出どころ meal_weight、種類 weight:<ユーザーID>。共通メモ「筋トレ記録とサカミルの受け渡し」)。
 *   その日の体重が無ければ、それより前の最新の体重を仮に使い、その日の体重が後から届いたら、その日の記録だけ入れ替える。
 */
import { addDays, jstDate, nowIso, type FeatureRequestContext } from "../../../core/server/feature-api";
import { buildCatalog, type Catalog, type CatalogData } from "../shared/catalog";
import { dayEnergy, estimate1RM, liftedWeight, RM_MAX_REPS, setLoad } from "../shared/calc";
import { isRecordMethod, type Exercise } from "../shared/exercises";
import type { DayState, ExerciseState, HomeState, ImportDay, ImportResult, MaxRecord, RestAlert, SelectState, TrainingSet } from "../shared/types";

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
  return rows;
}

async function setsOfDay(ctx: FeatureRequestContext, cat: Catalog, date: string): Promise<SetRow[]> {
  const rows = await ctx.db
    .prepare(`SELECT ${COLUMNS} FROM training_sets WHERE user_id = ? AND date = ? ORDER BY id`)
    .bind(ctx.user.id, date)
    .all<SetRow>();
  return refreshBodyWeights(ctx, cat, date, rows.results);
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

export async function buildHome(ctx: FeatureRequestContext, cat: Catalog, today: string, month: string): Promise<HomeState> {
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
    buildDay(ctx, cat, today),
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

export async function buildDay(ctx: FeatureRequestContext, cat: Catalog, date: string): Promise<DayState> {
  const rows = await setsOfDay(ctx, cat, date);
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
  const energy = dayEnergy(done.map(energySet));
  return {
    date,
    exercises: order.map((exerciseId) => ({ exerciseId, sets: byExercise.get(exerciseId)! })),
    totals: {
      exercises: new Set(done.map((r) => r.exercise_id)).size,
      sets: done.length,
      reps: done.reduce((s, r) => s + (cat.find(r.exercise_id)?.method === "time" ? 0 : r.reps ?? 0), 0),
      load: done.reduce((s, r) => s + (r.load ?? 0), 0),
      minutes: energy.minutes,
      mets: energy.mets,
    },
  };
}

// ---- 種目の選択 ----

export async function buildSelect(ctx: FeatureRequestContext, date: string): Promise<SelectState> {
  const rows = await ctx.db
    .prepare("SELECT exercise_id, MAX(date) AS date, MAX(done_at) AS last FROM training_sets WHERE user_id = ? AND reps IS NOT NULL GROUP BY exercise_id")
    .bind(ctx.user.id)
    .all<{ exercise_id: string; date: string; last: string | null }>();
  // 取り込んだ過去の記録には時刻が無いので、その日の昼にする
  const lastOf = (r: { date: string; last: string | null }) => (r.last && jstDate(new Date(r.last)) >= r.date ? r.last : new Date(`${r.date}T12:00:00+09:00`).toISOString());
  return { date, lastDoneAt: Object.fromEntries(rows.results.map((r) => [r.exercise_id, lastOf(r)])) };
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

export async function buildExercise(ctx: FeatureRequestContext, cat: Catalog, date: string, exercise: Exercise): Promise<ExerciseState> {
  const [dayRows, history, restAlert, body] = await Promise.all([
    setsOfDay(ctx, cat, date),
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
export async function updateSet(ctx: FeatureRequestContext, exercise: Exercise, row: SetRow, patch: Partial<SetInputBody>): Promise<void> {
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
export async function copyLast(ctx: FeatureRequestContext, cat: Catalog, date: string, exercise: Exercise): Promise<void> {
  const state = await buildExercise(ctx, cat, date, exercise);
  if (state.sets.length > 0 || !state.last) return;
  for (const s of state.last.sets) await addSet(ctx, date, exercise, { weight: s.weight, reps: null, restSeconds: null });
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
  const [custom, prefs] = await Promise.all([
    ctx.db.prepare("SELECT id, name, part, method, body_factor FROM training_custom_exercises WHERE user_id = ? ORDER BY id").bind(ctx.user.id).all<CustomRow>(),
    ctx.db.prepare("SELECT kind, key, value FROM training_prefs WHERE user_id = ?").bind(ctx.user.id).all<{ kind: string; key: string; value: string }>(),
  ]);
  const prefRows = prefs.results;
  return {
    custom: custom.results
      .filter((r) => isRecordMethod(r.method))
      .map((r) => ({ id: `u_${r.id}`, name: r.name, part: r.part, method: r.method as Exercise["method"], bodyFactor: r.body_factor })),
    overrides: Object.fromEntries(prefRows.filter((r) => r.kind === "part").map((r) => [r.key, r.value])),
    hidden: prefRows.filter((r) => r.kind === "hidden").map((r) => r.key),
  };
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

/** 出さない部位を入れ替える */
export async function setHiddenParts(ctx: FeatureRequestContext, hidden: readonly string[]): Promise<void> {
  const now = nowIso();
  await ctx.db.batch([
    ctx.db.prepare("DELETE FROM training_prefs WHERE user_id = ? AND kind = 'hidden'").bind(ctx.user.id),
    ...hidden.map((key) =>
      ctx.db.prepare("INSERT INTO training_prefs (user_id, kind, key, value, updated_at) VALUES (?, 'hidden', ?, '', ?)").bind(ctx.user.id, key, now),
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

function energySet(r: SetRow) {
  return { exerciseId: r.exercise_id, at: r.done_at ? Date.parse(r.done_at) : null, restSeconds: r.rest_seconds };
}

function daySummary(userId: number, date: string, rows: readonly SetRow[]) {
  const done = rows.filter((r) => r.reps !== null);
  const energy = dayEnergy(done.map(energySet));
  return {
    id: `${userId}:${date}`,
    kind: dayKind(userId),
    recordedAt: dayStartIso(date),
    value: Math.round(energy.minutes * 10) / 10,
    unit: "min",
    payload: JSON.stringify({ mets: energy.mets, sets: done.length }),
  };
}

/** その日の時間とメッツを書き直す(セットを足す・直す・消すたびに呼ぶ) */
export async function writeDaySummary(ctx: FeatureRequestContext, date: string): Promise<void> {
  await writeDaySummaries(ctx, [date]);
}

export async function writeDaySummaries(ctx: FeatureRequestContext, dates: readonly string[]): Promise<void> {
  if (dates.length === 0) return;
  const unique = [...new Set(dates)].sort();
  const rows = await ctx.db
    .prepare(`SELECT ${COLUMNS} FROM training_sets WHERE user_id = ? AND date >= ? AND date <= ? AND reps IS NOT NULL`)
    .bind(ctx.user.id, unique[0], unique.at(-1))
    .all<SetRow>();
  const byDate = new Map<string, SetRow[]>(unique.map((d) => [d, []]));
  for (const r of rows.results) byDate.get(r.date)?.push(r);
  await ctx.data.upsert(
    DAY_SOURCE,
    [...byDate].map(([date, sets]) => daySummary(ctx.user.id, date, sets)),
  );
}

// ---- 今のアプリ(筋トレMEMO)の過去の記録の取り込み ----


/** 1つの文に入れる行の数(D1 の1つの文の値は100個まで。1行12個) */
const IMPORT_ROWS_PER_STATEMENT = 8;

/**
 * 取り込んだ記録を消す(取り込み直しの最初に呼ぶ)。手で入れた記録は消さない。消した日を返す。
 */
export async function clearImported(ctx: FeatureRequestContext): Promise<string[]> {
  const dates = await ctx.db
    .prepare("SELECT DISTINCT date FROM training_sets WHERE user_id = ? AND source = 'import'")
    .bind(ctx.user.id)
    .all<{ date: string }>();
  await ctx.db.prepare("DELETE FROM training_sets WHERE user_id = ? AND source = 'import'").bind(ctx.user.id).run();
  const list = dates.results.map((r) => r.date);
  await writeDaySummaries(ctx, list);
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
  await writeDaySummaries(ctx, imported);
  return { days: imported.length, sets: values.length, skipped };
}
