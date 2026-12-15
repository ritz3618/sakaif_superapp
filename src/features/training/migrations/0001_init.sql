-- 筋トレ記録のテーブル(2026-12-16)。テーブル名は training_ で始める。
-- 量の見積もり: 1日に20〜40セット、週4日で、1人1年に約8,000行・約1MB。無期限に保存する。

-- セット。回数(reps)が入ったものが実績。回数が空のものは、前回のコピーで重さだけ入った予定(実績に数えない)。
-- 負荷量(load)と使った体重(body_kg・body_date)は、保存したときに計算して残す(過去の記録は計算し直さない。メモの決定)。
CREATE TABLE training_sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  exercise_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  weight REAL,
  reps REAL,
  body_kg REAL,
  body_date TEXT,
  load REAL,
  rest_seconds INTEGER,
  done_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX training_sets_user_date ON training_sets (user_id, date);
CREATE INDEX training_sets_user_exercise ON training_sets (user_id, exercise_id, date);
