-- ヘルスケアとの食事のデータのやりとり(2026-12-10。ユーザー指定)。
-- meal_health_intake: ヘルスケアから取り込んだ1日の合計(カロミルなど、ほかのアプリが書いた分)。人・日付ごとに1行で、
--   種類(kcal・protein・fat・carbs)ごとの列を、送られてきた最新の合計で上書きする。
--   SABU6 で記録した日は SABU6 の記録を使い、記録の無い日だけこの合計を使う(shared/health.ts)。
CREATE TABLE meal_health_intake (
  person_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  kcal REAL,
  protein REAL,
  fat REAL,
  carbs REAL,
  updated_by INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (person_id, date)
) WITHOUT ROWID;

-- meal_health_sent: SABU6 の記録の1日の合計を、ヘルスケアに書いた日と、そのときの値。
--   ヘルスケアには足すことしかできないので、1日1回だけ書く(その日が終わって2日後の朝)。
CREATE TABLE meal_health_sent (
  person_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  kcal REAL NOT NULL,
  protein REAL NOT NULL,
  fat REAL NOT NULL,
  carbs REAL NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (person_id, date)
) WITHOUT ROWID;

-- ヘルスケアに書き始める日(この日より前は書かない。前の日は、カロミルなどがもう書いているため)。空なら書かない
ALTER TABLE meal_people ADD COLUMN health_export_from TEXT;
