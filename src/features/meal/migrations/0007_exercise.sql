-- 「運動した」の印(2026-12-10)。人・日付ごとに1行。行があれば、その日は運動した。
-- 1回の運動の消費カロリーと、歩行も運動もしない日の維持カロリーを推定するのに使う(shared/energy.ts)。
CREATE TABLE meal_exercise (
  person_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  created_by INTEGER,
  created_at TEXT NOT NULL,
  PRIMARY KEY (person_id, date)
) WITHOUT ROWID;
