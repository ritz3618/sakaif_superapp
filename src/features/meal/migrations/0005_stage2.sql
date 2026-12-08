-- 第二段階(2026-12-08。引き継ぎメモ 13-5・13-6・13-9)。

-- その日だけの目標の変更(人ごと・日ごと)。mode: cheat(チートデイ)/ free(切れ食い)。
-- チートデイは、炭水化物の目標を「体重 × carbs_per_kg」にし、増えた分だけカロリーの目標も上げる(脂質とタンパク質は変えない)。
-- 押したときの体重(weight)を残す(あとで体重が変わっても、その日の目標は変わらない)。
CREATE TABLE meal_day_modes (
  person_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  mode TEXT NOT NULL,
  carbs_per_kg REAL,
  weight REAL,
  updated_by INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (person_id, date)
) WITHOUT ROWID;

-- 目標体重(体重予測で、届く時期の目安を出す)。共通の目標の行にだけ入れる。
ALTER TABLE meal_goals ADD COLUMN target_weight REAL;

-- 基礎代謝の式(mifflin = ミフリン・セントジョー式。katch = カッチ・マッカードル式。空は mifflin)
ALTER TABLE meal_people ADD COLUMN bmr_formula TEXT;
