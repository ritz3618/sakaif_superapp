-- 歩数・歩行の距離・アクティブエネルギー(iPhone のヘルスケアからショートカットで受け取る。人・日付ごとに最新の合計で上書き)
CREATE TABLE meal_activity (
  person_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  steps INTEGER,
  distance_km REAL,
  active_kcal REAL,
  source TEXT NOT NULL,
  updated_by INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (person_id, date)
) WITHOUT ROWID;

-- 推定維持カロリーに使う身体活動レベル(low / normal / high。空ならふつう)
ALTER TABLE meal_people ADD COLUMN activity_level TEXT;
