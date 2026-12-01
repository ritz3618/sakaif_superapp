-- iPhone のウィジェット(引き継ぎメモ 12 節)の合言葉。人ごとに1つ。
-- 合言葉そのものは保存せず、SHA-256 のハッシュだけを持つ(作った直後に1回だけ画面に出す)。
-- last_used_at は、ウィジェットが最後に値を読んだ時刻(書き込みを抑えるため、1時間に1回まで更新する)。
CREATE TABLE core_widget_keys (
  user_id INTEGER PRIMARY KEY,
  key_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE UNIQUE INDEX core_widget_keys_hash ON core_widget_keys (key_hash);
