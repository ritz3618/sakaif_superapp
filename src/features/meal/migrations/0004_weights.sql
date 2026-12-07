-- 体重(2026-12-05。引き継ぎメモ 13-6・手順5)。
-- 1日に複数の値が届いたら、すべて残す(グラフと計算には、その日いちばん早い時刻の値を使う。ユーザー決定)。
-- 0001 の meal_weights(1日1件)は、まだ一度も書き込んでいないので作り直す。
DROP TABLE IF EXISTS meal_weights;

-- measured_at は日本時間の「YYYY-MM-DDTHH:MM」。同じ人・同じ時刻の値は1件(ショートカットが同じ値を何度送っても増えない)。
-- body_fat は手入力だけ(ヘルスケアから自動では取り込まない。13-6)。source: shortcut / manual
CREATE TABLE meal_weights (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  measured_at TEXT NOT NULL,
  kg REAL NOT NULL,
  body_fat REAL,
  source TEXT NOT NULL,
  created_by INTEGER,
  updated_at TEXT NOT NULL,
  UNIQUE (person_id, measured_at)
);
CREATE INDEX meal_weights_person_date ON meal_weights(person_id, date);

-- Access の外の口(体重のショートカット・Claude のコネクタ)で使う、人ごとの合言葉。
-- 合言葉そのものは保存せず、SHA-256 だけを持つ(作った直後に1回だけ画面に出す)。purpose: weight / mcp
CREATE TABLE meal_access_keys (
  user_id INTEGER NOT NULL,
  purpose TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  PRIMARY KEY (user_id, purpose)
) WITHOUT ROWID;
