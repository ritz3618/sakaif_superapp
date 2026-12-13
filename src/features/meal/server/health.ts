/**
 * ヘルスケアとの食事のデータのやりとり(meal_health_intake・meal_health_sent。考え方は shared/health.ts)。
 */
import { addDays } from "../shared/analysis";
import { exportDay, exportOneProblem, exportRange, type ExportDay, type HealthIntakeDay, type IntakeSample, type IntakeType } from "../shared/health";
import { SHEET_GOAL_TEMPLATE, type SheetImport } from "../shared/sheet-import";
import type { Nutrients } from "../shared/types";

/** 取り込んだ1日の合計を保存する(種類ごとの列を、最新の合計で上書き。1回の batch) */
export async function saveHealthIntake(db: D1Database, personId: number, type: IntakeType, samples: readonly IntakeSample[], userId: number): Promise<void> {
  if (samples.length === 0) return;
  const at = new Date().toISOString();
  await db.batch(
    samples.map((s) =>
      db
        .prepare(
          `INSERT INTO meal_health_intake (person_id, date, ${type}, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (person_id, date) DO UPDATE SET ${type} = excluded.${type}, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        )
        .bind(personId, s.date, s.value, userId, at),
    ),
  );
}

/**
 * スプレッドシートから貼り付けた分を保存する(shared/sheet-import.ts)。1日の合計は4つの列をまとめて上書きし、
 * 筋トレの日は「運動した」にする(もう印があれば、そのまま)。D1 の batch は1回の文の数を抑えて分ける。
 */
export async function saveSheetImport(db: D1Database, personId: number, result: SheetImport, userId: number): Promise<{ goals: number }> {
  const at = new Date().toISOString();
  // 目標: SABU6 で決めた目標の最初の日より前だけ。前に取り込んだ目標は消して入れ直す(1回の batch)
  const first = await db
    .prepare("SELECT MIN(effective_from) AS d FROM meal_goals WHERE person_id = ? AND (template IS NULL OR template <> ?)")
    .bind(personId, SHEET_GOAL_TEMPLATE)
    .first<{ d: string | null }>();
  const goals = result.goals.filter((g) => first?.d == null || g.date < first.d);
  await db.batch([
    db.prepare("DELETE FROM meal_goals WHERE person_id = ? AND template = ?").bind(personId, SHEET_GOAL_TEMPLATE),
    ...goals.map((g) =>
      db
        .prepare(
          `INSERT INTO meal_goals (person_id, weekday, effective_from, mode, template, kcal, protein, fat, carbs, updated_by, updated_at)
           VALUES (?, -1, ?, 'free', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(personId, g.date, SHEET_GOAL_TEMPLATE, g.kcal, g.protein, g.fat, g.carbs, userId, at),
    ),
  ]);
  const statements = [
    ...result.days.map((d) =>
      db
        .prepare(
          `INSERT INTO meal_health_intake (person_id, date, kcal, protein, fat, carbs, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (person_id, date) DO UPDATE SET kcal = excluded.kcal, protein = excluded.protein, fat = excluded.fat, carbs = excluded.carbs,
             updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        )
        .bind(personId, d.date, d.kcal, d.protein, d.fat, d.carbs, userId, at),
    ),
    ...result.exercised.map((date) =>
      db
        .prepare("INSERT INTO meal_exercise (person_id, date, created_by, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (person_id, date) DO NOTHING")
        .bind(personId, date, userId, at),
    ),
  ];
  for (let i = 0; i < statements.length; i += 200) await db.batch(statements.slice(i, i + 200));
  return { goals: goals.length };
}

export async function healthIntakeBetween(db: D1Database, personId: number, from: string, to: string): Promise<Map<string, HealthIntakeDay>> {
  const rows = await db
    .prepare("SELECT date, kcal, protein, fat, carbs FROM meal_health_intake WHERE person_id = ? AND date BETWEEN ? AND ?")
    .bind(personId, from, to)
    .all<HealthIntakeDay>();
  return new Map(rows.results.map((r) => [r.date, r]));
}

/** 取り込んだ分のまとめ(設定の画面): 日数といちばん古い日・新しい日 */
export async function healthIntakeSummary(db: D1Database, personId: number): Promise<{ days: number; from: string | null; to: string | null }> {
  const row = await db
    .prepare("SELECT COUNT(*) AS days, MIN(date) AS first, MAX(date) AS last FROM meal_health_intake WHERE person_id = ?")
    .bind(personId)
    .first<{ days: number; first: string | null; last: string | null }>();
  return { days: row?.days ?? 0, from: row?.first ?? null, to: row?.last ?? null };
}

/** 取り込んだ分(1日の合計と、スプレッドシートから取り込んだ目標)を、まとめて消す */
export async function deleteHealthIntake(db: D1Database, personId: number): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM meal_health_intake WHERE person_id = ?").bind(personId),
    db.prepare("DELETE FROM meal_goals WHERE person_id = ? AND template = ?").bind(personId, SHEET_GOAL_TEMPLATE),
  ]);
}

/** SABU6 の記録の1日の合計(書き込み用。取り込んだ分は含めない) */
async function entryTotals(db: D1Database, personId: number, from: string, to: string): Promise<Map<string, Nutrients>> {
  const rows = await db
    .prepare(
      `SELECT date, SUM(kcal * ratio / 100.0) AS kcal, SUM(protein * ratio / 100.0) AS protein, SUM(fat * ratio / 100.0) AS fat, SUM(carbs * ratio / 100.0) AS carbs
       FROM meal_entries WHERE person_id = ? AND date BETWEEN ? AND ? GROUP BY date`,
    )
    .bind(personId, from, to)
    .all<Nutrients & { date: string }>();
  return new Map(rows.results.map((r) => [r.date, { kcal: r.kcal, protein: r.protein, fat: r.fat, carbs: r.carbs }]));
}

/** これから書く日(書き始める日〜今日 − 2日 のうち、記録があって、まだ書いていない日) */
export async function pendingExport(db: D1Database, personId: number, exportFrom: string | null, today: string): Promise<ExportDay[]> {
  const range = exportRange(today, exportFrom, addDays);
  if (!range) return [];
  const [totals, sent] = await Promise.all([
    entryTotals(db, personId, range.from, range.to),
    db
      .prepare("SELECT date FROM meal_health_sent WHERE person_id = ? AND date BETWEEN ? AND ?")
      .bind(personId, range.from, range.to)
      .all<{ date: string }>(),
  ]);
  const done = new Set(sent.results.map((r) => r.date));
  return [...totals.entries()]
    .filter(([date, intake]) => !done.has(date) && intake.kcal > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, intake]) => exportDay(date, intake));
}

/** 1日だけすぐ書く(1日の画面のボタンから)。書けなければ理由 */
export async function pendingExportOne(
  db: D1Database,
  personId: number,
  exportFrom: string | null,
  today: string,
  date: string,
): Promise<{ days: ExportDay[]; problem: string | null }> {
  const problem = exportOneProblem(date, today, exportFrom);
  if (problem) return { days: [], problem };
  const [totals, sent] = await Promise.all([entryTotals(db, personId, date, date), sentOn(db, personId, date)]);
  if (sent) return { days: [], problem: `${date} は、もうヘルスケアに書いてあります` };
  const intake = totals.get(date);
  if (!intake || intake.kcal <= 0) return { days: [], problem: `${date} は記録がありません` };
  return { days: [exportDay(date, intake)], problem: null };
}

/** 書いたことを覚える(同じ日をもう一度知らせても、最初の値のまま) */
export async function markExported(db: D1Database, personId: number, days: readonly ExportDay[]): Promise<void> {
  if (days.length === 0) return;
  const at = new Date().toISOString();
  await db.batch(
    days.map((d) =>
      db
        .prepare(
          "INSERT INTO meal_health_sent (person_id, date, kcal, protein, fat, carbs, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (person_id, date) DO NOTHING",
        )
        .bind(personId, d.date, d.kcal, d.protein, d.fat, d.carbs, at),
    ),
  );
}

/**
 * 書いた覚えを取り消す(1日の画面のボタン。2026-12-13 ユーザー指定)。
 * ショートカットの設定の誤りなどで、ヘルスケアに正しく書けなかった日を、もう一度書けるようにする。ヘルスケアの値は消えない
 */
export async function unmarkExported(db: D1Database, personId: number, date: string): Promise<void> {
  await db.prepare("DELETE FROM meal_health_sent WHERE person_id = ? AND date = ?").bind(personId, date).run();
}

/** その日に書いた値(書いていなければ null) */
export async function sentOn(db: D1Database, personId: number, date: string): Promise<{ kcal: number; sentAt: string } | null> {
  const row = await db.prepare("SELECT kcal, sent_at FROM meal_health_sent WHERE person_id = ? AND date = ?").bind(personId, date).first<{ kcal: number; sent_at: string }>();
  return row ? { kcal: row.kcal, sentAt: row.sent_at } : null;
}

/** 書き込みのまとめ(設定の画面): 書いた日数と、最後に書いた日時 */
export async function exportSummary(db: D1Database, personId: number): Promise<{ days: number; lastSentAt: string | null }> {
  const row = await db
    .prepare("SELECT COUNT(*) AS days, MAX(sent_at) AS last FROM meal_health_sent WHERE person_id = ?")
    .bind(personId)
    .first<{ days: number; last: string | null }>();
  return { days: row?.days ?? 0, lastSentAt: row?.last ?? null };
}

export async function setExportFrom(db: D1Database, personId: number, from: string | null): Promise<void> {
  await db.prepare("UPDATE meal_people SET health_export_from = ? WHERE id = ?").bind(from, personId).run();
}

export async function exportFromOf(db: D1Database, personId: number): Promise<string | null> {
  const row = await db.prepare("SELECT health_export_from FROM meal_people WHERE id = ?").bind(personId).first<{ health_export_from: string | null }>();
  return row?.health_export_from ?? null;
}
