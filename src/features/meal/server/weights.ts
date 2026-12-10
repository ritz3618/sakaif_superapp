/**
 * 体重の読み書きと、グラフ用の日ごとの値(手順5、引き継ぎメモ 13-6)。
 * 1日に複数の値があれば、すべて残す。グラフと計算には、その日いちばん早い時刻の値を使う(ユーザー決定 2026-12-05)。
 */
import type { WeightSample } from "../shared/weight";
import type { TrendDay, WeightRecord } from "../shared/types";
import { healthIntakeBetween } from "./health";

const nowIso = () => new Date().toISOString();

/** 体重をまとめて入れる。同じ人・同じ時刻の値は上書き(ショートカットが同じ日の分を何度送っても増えない) */
export async function saveWeights(
  db: D1Database,
  personId: number,
  samples: readonly (WeightSample & { bodyFat?: number | null })[],
  source: "shortcut" | "manual",
  userId: number,
): Promise<void> {
  if (samples.length === 0) return;
  const at = nowIso();
  const statement = db.prepare(
    `INSERT INTO meal_weights (person_id, date, measured_at, kg, body_fat, source, created_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(person_id, measured_at) DO UPDATE SET kg = excluded.kg,
       body_fat = COALESCE(excluded.body_fat, meal_weights.body_fat), source = excluded.source, updated_at = excluded.updated_at`,
  );
  // D1 の batch は1回で多くの文を送れるが、念のため 100 件ずつに分ける
  for (let i = 0; i < samples.length; i += 100) {
    await db.batch(
      samples.slice(i, i + 100).map((s) => statement.bind(personId, s.date, s.measuredAt, s.kg, s.bodyFat ?? null, source, userId, at)),
    );
  }
}

interface WeightRow {
  id: number;
  person_id: number;
  date: string;
  measured_at: string;
  kg: number;
  body_fat: number | null;
  source: string;
}

const toRecord = (r: WeightRow): WeightRecord => ({
  id: r.id,
  personId: r.person_id,
  date: r.date,
  time: r.measured_at.slice(11, 16),
  kg: r.kg,
  bodyFat: r.body_fat,
  source: r.source === "manual" ? "manual" : "shortcut",
});

/** その人の体重の記録(新しい順。from〜to の日付) */
export async function listWeights(db: D1Database, personId: number, from: string, to: string): Promise<WeightRecord[]> {
  const rows = await db
    .prepare(
      "SELECT id, person_id, date, measured_at, kg, body_fat, source FROM meal_weights WHERE person_id = ? AND date BETWEEN ? AND ? ORDER BY measured_at DESC",
    )
    .bind(personId, from, to)
    .all<WeightRow>();
  return rows.results.map(toRecord);
}

export async function getWeight(db: D1Database, id: number): Promise<WeightRecord | null> {
  const row = await db
    .prepare("SELECT id, person_id, date, measured_at, kg, body_fat, source FROM meal_weights WHERE id = ?")
    .bind(id)
    .first<WeightRow>();
  return row ? toRecord(row) : null;
}

export async function deleteWeight(db: D1Database, id: number): Promise<void> {
  await db.prepare("DELETE FROM meal_weights WHERE id = ?").bind(id).run();
}

/** いちばん新しい体重(目標の画面の「体重」に自動で入れる) */
export async function latestWeight(db: D1Database, personId: number): Promise<WeightRecord | null> {
  const row = await db
    .prepare("SELECT id, person_id, date, measured_at, kg, body_fat, source FROM meal_weights WHERE person_id = ? ORDER BY measured_at DESC LIMIT 1")
    .bind(personId)
    .first<WeightRow>();
  return row ? toRecord(row) : null;
}

/** from〜to の日ごとの、摂取カロリーの合計と、その日いちばん早い時刻の体重(記録の無い日は返さない) */
export async function trendDays(db: D1Database, personId: number, from: string, to: string): Promise<TrendDay[]> {
  const [intake, weights, activity, health] = await Promise.all([
    db
      .prepare(
        "SELECT date, SUM(kcal * ratio / 100.0) AS kcal, COUNT(*) AS count FROM meal_entries WHERE person_id = ? AND date BETWEEN ? AND ? GROUP BY date",
      )
      .bind(personId, from, to)
      .all<{ date: string; kcal: number; count: number }>(),
    firstWeights(db, personId, from, to),
    db
      .prepare("SELECT date, steps FROM meal_activity WHERE person_id = ? AND date BETWEEN ? AND ? AND steps IS NOT NULL")
      .bind(personId, from, to)
      .all<{ date: string; steps: number }>(),
    healthIntakeBetween(db, personId, from, to),
  ]);
  const days = new Map<string, TrendDay>();
  const day = (date: string) => days.get(date) ?? { date, kcal: null, entries: 0, imported: false, weight: null, steps: null };
  // SABU6 で記録の無い日は、ヘルスケアから取り込んだ合計(下の記録で上書きする)
  for (const [date, h] of health) if (h.kcal !== null) days.set(date, { ...day(date), kcal: Math.round(h.kcal), imported: true });
  for (const r of intake.results) days.set(r.date, { ...day(r.date), kcal: Math.round(r.kcal), entries: r.count, imported: false });
  for (const [date, kg] of weights) days.set(date, { ...day(date), weight: kg });
  for (const r of activity.results) days.set(r.date, { ...day(r.date), steps: r.steps });
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** 体重の記録の件数 */
export async function countWeights(db: D1Database, personId: number): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM meal_weights WHERE person_id = ?").bind(personId).first<{ n: number }>();
  return row?.n ?? 0;
}

/** いちばん古い記録の日(食事・体重・歩数のどれか)。グラフをどこまでさかのぼれるかに使う */
export async function earliestRecordDate(db: D1Database, personId: number): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT MIN(d) AS d FROM (
         SELECT MIN(date) AS d FROM meal_entries WHERE person_id = ?1
         UNION ALL SELECT MIN(date) FROM meal_weights WHERE person_id = ?1
         UNION ALL SELECT MIN(date) FROM meal_activity WHERE person_id = ?1
         UNION ALL SELECT MIN(date) FROM meal_health_intake WHERE person_id = ?1)`,
    )
    .bind(personId)
    .first<{ d: string | null }>();
  return row?.d ?? null;
}

/**
 * from〜to の日ごとの、その日いちばん早い時刻の体重。
 * SQLite は、集計が MIN() 1つだけのとき、ほかの列(kg)を MIN() になった行から取る(SQLite の SELECT の説明「bare columns」)。
 * 以前は相関サブクエリ(日ごとに MIN を引き直す)だったが、その人の体重の行を、期間の行の数だけ読み直していた
 * (D1 の読み取り行数が「期間の行数 × その人の全部の行数」になり、無料枠の1日500万行を超えた。2026-12-10)。
 */
export async function firstWeights(db: D1Database, personId: number, from: string, to: string): Promise<Map<string, number>> {
  const rows = await db
    .prepare("SELECT date, kg, MIN(measured_at) AS first_at FROM meal_weights WHERE person_id = ? AND date BETWEEN ? AND ? GROUP BY date")
    .bind(personId, from, to)
    .all<{ date: string; kg: number }>();
  return new Map(rows.results.map((r) => [r.date, r.kg]));
}

/** いちばん新しい、体脂肪率の入った記録(手入力だけ。13-6: ヘルスケアからは取り込まない) */
export async function latestBodyFat(db: D1Database, personId: number): Promise<{ percent: number; weight: number; date: string } | null> {
  const row = await db
    .prepare("SELECT date, kg, body_fat FROM meal_weights WHERE person_id = ? AND body_fat IS NOT NULL ORDER BY measured_at DESC LIMIT 1")
    .bind(personId)
    .first<{ date: string; kg: number; body_fat: number }>();
  return row ? { percent: row.body_fat, weight: row.kg, date: row.date } : null;
}
