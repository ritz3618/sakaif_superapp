/**
 * 体重を共通データ(core_records)に書き出す(2026-12-15。筋トレ記録が、自重の種目の負荷の計算に使う。
 * 共通メモ「筋トレ記録とサカミルの受け渡し」。ユーザー了承)。
 *
 * - 出どころ: meal_weight。ログインする人(meal_people.user_id がある人)だけ。子の体重は書き出さない。
 * - 日ごとに1件。値は、その日いちばん早い時刻の体重(サカミルのグラフと計算と同じ決まり)。
 * - 共通データには人を表す欄が無いので、種類(kind)を人ごとに分ける: "weight:<ユーザーID>"。
 *   ID は "<ユーザーID>:<日付>"。種類で分けると、人ごとの読み出しと削除が、共通データの索引(出どころ・種類・時刻)で済む。
 * - 時刻(recordedAt)は、その日いちばん早く測った時刻(日本時間)。
 * - 体重を消して、その日の体重が無くなったら、その日の分を共通データから消す。
 * - これまでの体重は、定期処理で1回だけまとめて書き出す(meal_imports の "weight_export" で終わったかを覚える)。
 */
import type { DataRecordInput, SharedData } from "../../../core/server/feature-api";

export const WEIGHT_SOURCE = "meal_weight";
/** 書き出しの作り方を変えたら上げる(定期処理が、これまでの体重を書き出し直す) */
export const WEIGHT_EXPORT_VERSION = "1";
const PROGRESS_KEY = "weight_export";

export const weightKind = (userId: number) => `weight:${userId}`;
const recordId = (userId: number, date: string) => `${userId}:${date}`;

/** 日本時間の日付の 0 時(UTC の ISO) */
export function jstDayStart(date: string): string {
  return new Date(`${date}T00:00:00+09:00`).toISOString();
}

/** 日本時間の日付の翌日の 0 時(UTC の ISO) */
export function jstDayEnd(date: string): string {
  return new Date(new Date(`${date}T00:00:00+09:00`).getTime() + 24 * 60 * 60 * 1000).toISOString();
}

interface FirstWeightRow {
  date: string;
  kg: number;
  first_at: string;
}

/** 書き出す記録を作る(日ごとにいちばん早い時刻の体重) */
export function weightRecords(userId: number, rows: readonly FirstWeightRow[]): DataRecordInput[] {
  return rows.map((r) => ({
    id: recordId(userId, r.date),
    kind: weightKind(userId),
    recordedAt: new Date(`${r.first_at}:00+09:00`).toISOString(),
    value: r.kg,
    unit: "kg",
  }));
}

async function userOfPerson(db: D1Database, personId: number): Promise<number | null> {
  const row = await db.prepare("SELECT user_id FROM meal_people WHERE id = ?").bind(personId).first<{ user_id: number | null }>();
  return row?.user_id ?? null;
}

/** 日ごとの、いちばん早い時刻の体重(from〜to の日付) */
async function firstWeightRows(db: D1Database, personId: number, from: string, to: string): Promise<FirstWeightRow[]> {
  // SQLite は、集計が MIN() 1つだけのとき、ほかの列(kg)を MIN() になった行から取る(weights.ts の firstWeights と同じ)
  const rows = await db
    .prepare(
      "SELECT date, kg, MIN(measured_at) AS first_at FROM meal_weights WHERE person_id = ? AND date BETWEEN ? AND ? GROUP BY date",
    )
    .bind(personId, from, to)
    .all<FirstWeightRow>();
  return rows.results;
}

/**
 * 体重を保存・削除したあとに呼ぶ。その人のその日の分を、共通データに書き直す。
 * ログインしない人(子)なら何もしない。
 */
export async function exportWeightDays(db: D1Database, data: SharedData, personId: number, dates: readonly string[]): Promise<void> {
  if (dates.length === 0) return;
  const userId = await userOfPerson(db, personId);
  if (userId === null) return;
  const sorted = [...new Set(dates)].sort();
  const rows = (await firstWeightRows(db, personId, sorted[0]!, sorted.at(-1)!)).filter((r) => sorted.includes(r.date));
  await upsertChunked(data, weightRecords(userId, rows));
  // 体重が無くなった日は消す
  const present = new Set(rows.map((r) => r.date));
  for (const date of sorted.filter((d) => !present.has(d))) {
    await data.purge(WEIGHT_SOURCE, { kinds: [weightKind(userId)], from: jstDayStart(date), to: jstDayEnd(date) });
  }
}

/** 1回の定期処理で書き出す日数(90件ずつ書くので、問い合わせは 1 + 10 × 2 回ほど。D1 の1回50回までに収める) */
export const BACKFILL_CHUNK = 900;
/** 共通データに1回で書く件数(1つの文に渡せる値は100個まで) */
const UPSERT_CHUNK = 90;

async function upsertChunked(data: SharedData, records: readonly DataRecordInput[]): Promise<void> {
  for (let i = 0; i < records.length; i += UPSERT_CHUNK) await data.upsert(WEIGHT_SOURCE, records.slice(i, i + UPSERT_CHUNK));
}

/**
 * これまでの体重を、まとめて書き出す(定期処理から呼ぶ)。1回に BACKFILL_CHUNK 日分ずつ進め、終わったら印を付ける。
 * 終わっていれば、問い合わせ1回(1行)で戻る。書き出した日数を返す。
 */
export async function runWeightExportBackfill(db: D1Database, data: SharedData, at = new Date().toISOString()): Promise<number> {
  const progress = await db
    .prepare("SELECT version, next_row, done_at FROM meal_imports WHERE source = ?")
    .bind(PROGRESS_KEY)
    .first<{ version: string; next_row: number; done_at: string | null }>();
  if (progress?.version === WEIGHT_EXPORT_VERSION && progress.done_at) return 0;
  const offset = progress?.version === WEIGHT_EXPORT_VERSION ? progress.next_row : 0;
  const rows = await db
    .prepare(
      // plan-ok: これまでの体重を1回だけ書き出す(終わったら読まない)
      "/* plan-ok: 1回だけの書き出し */ SELECT p.user_id AS user_id, w.date AS date, w.kg AS kg, MIN(w.measured_at) AS first_at " +
        "FROM meal_weights w JOIN meal_people p ON p.id = w.person_id WHERE p.user_id IS NOT NULL " +
        "GROUP BY w.person_id, w.date ORDER BY w.person_id, w.date LIMIT ? OFFSET ?",
    )
    .bind(BACKFILL_CHUNK, offset)
    .all<FirstWeightRow & { user_id: number }>();
  const records = rows.results.flatMap((r) => weightRecords(r.user_id, [r]));
  await upsertChunked(data, records);
  const done = rows.results.length < BACKFILL_CHUNK;
  await db
    .prepare(
      "INSERT INTO meal_imports (source, version, next_row, done_at, updated_at) VALUES (?, ?, ?, ?, ?) " +
        "ON CONFLICT(source) DO UPDATE SET version = excluded.version, next_row = excluded.next_row, done_at = excluded.done_at, updated_at = excluded.updated_at",
    )
    .bind(PROGRESS_KEY, WEIGHT_EXPORT_VERSION, offset + rows.results.length, done ? at : null, at)
    .run();
  return records.length;
}
