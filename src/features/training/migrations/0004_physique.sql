-- 筋トレ記録(2026-12-17 PR #91): フィジーク向け。
-- RIR(限界まであと何回できたか。0・1・2、3 は「3回以上」。空は記録なし)。きついセットだけを数える分析に使う。
ALTER TABLE training_sets ADD COLUMN rir INTEGER;

-- 定点写真(人ごと。本人だけが見られる)。画面側で長い辺を 1200px の JPEG にしてから送る。
-- 1枚 200〜400KB ほどで、週1枚なら1年で 20MB に届かないので、R2 ではなく D1 に置く(Claude の判断。core_widget_images と同じ形)。
CREATE TABLE training_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  data BLOB NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX training_photos_user_date ON training_photos (user_id, date);
