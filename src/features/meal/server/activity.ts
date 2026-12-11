/**
 * 歩数・歩行の距離・アクティブエネルギー(meal_activity)。人・日付ごとに1行で、種類ごとの列を最新の合計で上書きする。
 */
import type { ActivitySample, ActivityType } from "../shared/activity";
import type { ActivityDay } from "../shared/types";

const COLUMN: Record<ActivityType, "steps" | "distance_km" | "active_kcal"> = {
  steps: "steps",
  distance: "distance_km",
  active: "active_kcal",
};

interface ActivityRow {
  date: string;
  steps: number | null;
  distance_km: number | null;
  active_kcal: number | null;
  updated_at: string;
}

/** 受け取った日ごとの合計を保存する(1回の batch。D1 の問い合わせ回数の上限に数えるのは1回) */
export async function saveActivity(db: D1Database, personId: number, type: ActivityType, samples: readonly ActivitySample[], source: string, userId: number): Promise<void> {
  if (samples.length === 0) return;
  const column = COLUMN[type];
  const at = new Date().toISOString();
  await db.batch(
    samples.map((s) =>
      db
        .prepare(
          `INSERT INTO meal_activity (person_id, date, ${column}, source, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (person_id, date) DO UPDATE SET ${column} = excluded.${column}, source = excluded.source, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        )
        .bind(personId, s.date, s.value, source, userId, at),
    ),
  );
}

export async function activityBetween(db: D1Database, personId: number, from: string, to: string): Promise<ActivityDay[]> {
  const rows = await db
    .prepare("SELECT date, steps, distance_km, active_kcal, updated_at FROM meal_activity WHERE person_id = ? AND date BETWEEN ? AND ? ORDER BY date")
    .bind(personId, from, to)
    .all<ActivityRow>();
  return rows.results.map((r) => ({ date: r.date, steps: r.steps, distanceKm: r.distance_km, activeKcal: r.active_kcal, updatedAt: r.updated_at }));
}

/** 「運動した」の印を付ける・外す */
export async function setExercised(db: D1Database, personId: number, date: string, done: boolean, userId: number): Promise<void> {
  if (done) {
    await db
      .prepare("INSERT INTO meal_exercise (person_id, date, created_by, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (person_id, date) DO NOTHING")
      .bind(personId, date, userId, new Date().toISOString())
      .run();
  } else {
    await db.prepare("DELETE FROM meal_exercise WHERE person_id = ? AND date = ?").bind(personId, date).run();
  }
}

/** from〜to の「運動した」日と、その日の筋トレの時間(分。記録が無ければ null) */
export async function exerciseBetween(db: D1Database, personId: number, from: string, to: string): Promise<Map<string, number | null>> {
  const rows = await db
    .prepare("SELECT date, minutes FROM meal_exercise WHERE person_id = ? AND date BETWEEN ? AND ?")
    .bind(personId, from, to)
    .all<{ date: string; minutes: number | null }>();
  return new Map(rows.results.map((r) => [r.date, r.minutes]));
}
