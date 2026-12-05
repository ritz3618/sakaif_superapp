-- 食事記録のテーブル(2026-12-05。引き継ぎメモ 13-10)。テーブル名は meal_ で始める。
-- 量の見積もり: 3人で1日15件として、食べた記録は1年に約1.6万行・数MB。文部科学省の食品成分表は約2,500行。

-- 記録する人。ログインする人は user_id を持つ(最初に開いたときなどに自動で作る)。子はログインしないので user_id が無い。
-- 性別・生年月日・身長は、第二段階の基礎代謝の計算に使う(空でもよい)。間食の枠(朝食と昼食の間、昼食と夕食の間)のオンオフは人ごと。
CREATE TABLE meal_people (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER UNIQUE,
  name TEXT NOT NULL,
  sex TEXT,
  birth_date TEXT,
  height_cm REAL,
  snack_am INTEGER NOT NULL DEFAULT 0,
  snack_pm INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);

-- 食品(家族で共有)。栄養値は「基準量」(例: 100g、1食)あたり。base_grams は基準量のグラム数(分からなければ空)。
-- kind: mext(食品成分表)/ kalori / off(Open Food Facts)/ manual(手入力)/ photo(栄養成分表示の写真)/ menu(マイメニュー)/ recipe(食材の組み合わせ)
-- provenance: kalori の出どころ(official / brand / estimate)。estimate は AI 推定なので、画面に推定と分かる表示を出す。
-- kalori の食品は、記録したときだけ保存する(検索結果は保存しない。規約と 13-10)。食品は消しても行を残す(過去の記録の出典のため)。
CREATE TABLE meal_foods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  brand TEXT,
  base_label TEXT NOT NULL,
  base_grams REAL,
  kcal REAL NOT NULL,
  protein REAL NOT NULL,
  fat REAL NOT NULL,
  carbs REAL NOT NULL,
  source_ref TEXT,
  source_url TEXT,
  provenance TEXT,
  search_key TEXT NOT NULL,
  created_by INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE UNIQUE INDEX meal_foods_source ON meal_foods(kind, source_ref) WHERE source_ref IS NOT NULL;

-- バーコード(1つのバーコードに、複数の商品がつながることがある)
CREATE TABLE meal_food_barcodes (
  barcode TEXT NOT NULL,
  food_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (barcode, food_id)
) WITHOUT ROWID;

-- 食材の組み合わせ(kind = recipe の食品の材料)。ratio は材料の食品の基準量に対する割合(%)
CREATE TABLE meal_recipe_items (
  recipe_id INTEGER NOT NULL,
  sort INTEGER NOT NULL,
  food_id INTEGER NOT NULL,
  ratio REAL NOT NULL,
  PRIMARY KEY (recipe_id, sort)
) WITHOUT ROWID;

-- メニューグループ(複数の食品をまとめて呼び出すテンプレート。家族で共有)
CREATE TABLE meal_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE meal_group_items (
  group_id INTEGER NOT NULL,
  sort INTEGER NOT NULL,
  food_id INTEGER NOT NULL,
  ratio REAL NOT NULL,
  PRIMARY KEY (group_id, sort)
) WITHOUT ROWID;

-- 食べた記録(人ごと)。記録した時点の食品の名前と栄養値(基準量=100% の分)の写しを持つ
-- (後から食品を直しても、過去の記録と達成の判定は変わらない)。ratio は食べた量(基準量に対する %)。
-- date は日本時間の日付、slot は食事区分、time は食べた時刻(HH:MM、空でもよい)。
CREATE TABLE meal_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  slot TEXT NOT NULL,
  time TEXT,
  food_id INTEGER NOT NULL,
  food_name TEXT NOT NULL,
  base_label TEXT NOT NULL,
  kcal REAL NOT NULL,
  protein REAL NOT NULL,
  fat REAL NOT NULL,
  carbs REAL NOT NULL,
  ratio REAL NOT NULL,
  note TEXT,
  created_by INTEGER,
  updated_by INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX meal_entries_person_date ON meal_entries(person_id, date);
CREATE INDEX meal_entries_person_food ON meal_entries(person_id, food_id, date);
CREATE INDEX meal_entries_food ON meal_entries(food_id);

-- 目標(人ごと)。weekday は -1 が全曜日共通、0(日)〜6(土)は曜日別(第二段階)。
-- effective_from(日本時間の日付)から有効。過去の日は、その日に有効だった目標で判定する。
CREATE TABLE meal_goals (
  person_id INTEGER NOT NULL,
  weekday INTEGER NOT NULL DEFAULT -1,
  effective_from TEXT NOT NULL,
  mode TEXT NOT NULL,
  template TEXT,
  weight REAL,
  body_fat_target REAL,
  protein_per_kg REAL,
  kcal REAL NOT NULL,
  protein REAL NOT NULL,
  fat REAL NOT NULL,
  carbs REAL NOT NULL,
  updated_by INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (person_id, weekday, effective_from)
) WITHOUT ROWID;

-- 体重(人ごと、1日1件。日付をキーに上書きするので、同じ日の値が重複して届いても問題ない)。
-- body_fat は手入力だけ(ヘルスケアから自動では取り込まない。13-6)。source: healthkit / manual
CREATE TABLE meal_weights (
  person_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  kg REAL NOT NULL,
  body_fat REAL,
  source TEXT NOT NULL,
  measured_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (person_id, date)
) WITHOUT ROWID;
