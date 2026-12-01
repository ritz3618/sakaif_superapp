-- 通知の改善(引き継ぎメモ 11 節): 文面のパターンの番号と、通知の一覧の既読の位置。

-- 文面の型を使って送った通知の、本文のパターンの番号(0から)。同じ種類の直前のパターンを避けるために使う。
ALTER TABLE core_notification_log ADD COLUMN variant INTEGER;

-- ユーザーごとの、通知の一覧を最後に開いたときの最新の通知の ID。これより新しい通知を未読として数える。
CREATE TABLE core_notification_seen (
  user_id INTEGER PRIMARY KEY,
  last_seen_id INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- これまでに送った通知は、既読として始める(一覧を作った直後に、90日分が未読に数えられないように)。
INSERT INTO core_notification_seen (user_id, last_seen_id, updated_at)
  SELECT id, COALESCE((SELECT MAX(l.id) FROM core_notification_log l WHERE l.user_id = core_users.id), 0), datetime('now')
  FROM core_users;
