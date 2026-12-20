-- 未読の数を、その人の未読の通知だけを読んで数えるための索引(2026-12-20。D1 の読み取り行数を減らすため)。
-- 未読の数はウィジェットの更新のたびに数えるが、以前は「最後に見た通知より新しい、全員分の通知」をなめていた。
CREATE INDEX core_notification_log_user_id ON core_notification_log(user_id, id);
