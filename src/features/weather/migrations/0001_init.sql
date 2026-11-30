-- 天気・気圧の機能のテーブル(2026-12-01)。テーブル名は weather_ で始める。
-- 量の見積もり(引き継ぎメモ 10-8): 1時間ごとの値は1地点で1年に 8,760 行・約1MB。無期限に保存する。

-- 登録した地点(夫婦共通の一覧)。削除しても行は残す(過去の記録と学習のため)。
CREATE TABLE weather_places (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  address TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);

-- 地点ごとの、最後に取得した予報(1行を上書きする)。points は1時間ごとの値の JSON。
CREATE TABLE weather_forecasts (
  place_id INTEGER PRIMARY KEY,
  fetched_at TEXT,
  attempted_at TEXT,
  error TEXT,
  points TEXT
);

-- 地点ごとの、1時間ごとの値の履歴(過ぎた時間の分を、最新の取得で上書きして残す)。at は UNIX 秒。
CREATE TABLE weather_hours (
  place_id INTEGER NOT NULL,
  at INTEGER NOT NULL,
  pressure REAL,
  temperature REAL,
  weather TEXT,
  precipitation REAL,
  humidity REAL,
  is_day INTEGER,
  resolution TEXT NOT NULL,
  PRIMARY KEY (place_id, at)
) WITHOUT ROWID;

-- 使う人ごとの状態(選んでいる地点、反映した記録からの基準)
CREATE TABLE weather_users (
  user_id INTEGER PRIMARY KEY,
  place_id INTEGER,
  learned_drop REAL,
  learned_drop_from TEXT,
  learned_rise REAL,
  learned_rise_from TEXT,
  -- 事前の通知を最後に送った日(日本時間の YYYY-MM-DD)。定期実行で、送り済みの人の判定を省くため
  daily_sent_on TEXT,
  updated_at TEXT NOT NULL
);

-- 選んでいる地点を切り替えた履歴(学習で「症状が出なかった時間」をどの地点の気圧で比べるかに使う)
CREATE TABLE weather_place_log (
  user_id INTEGER NOT NULL,
  at TEXT NOT NULL,
  place_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, at)
) WITHOUT ROWID;

-- 症状のボタン(本人ごと)。名前を変えても id は変わらないので、過去の記録とつながる。消したら deleted_at を付ける。
CREATE TABLE weather_symptoms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  label TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX weather_symptoms_user ON weather_symptoms(user_id);

-- 症状の記録。押した時点で選んでいた地点の気圧と変化量を一緒に保存する(10-5g)。
CREATE TABLE weather_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  symptom_id INTEGER NOT NULL,
  symptom_label TEXT NOT NULL,
  started_at TEXT NOT NULL,
  pressed_at TEXT NOT NULL,
  confirmed_at TEXT NOT NULL,
  ended_at TEXT,
  end_reason TEXT,
  severity INTEGER,
  medicine INTEGER,
  place_id INTEGER,
  pressure REAL,
  change3h REAL,
  change6h REAL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX weather_records_user_started ON weather_records(user_id, started_at);
