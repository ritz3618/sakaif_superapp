-- 通知の記録を、機能と種類で探すための索引(2026-12-10。D1 の読み取り行数を減らすため)。
-- 通知を送るたびに、直前に使った本文のパターンを探すのに、記録を新しい順に全部なめることがあった。
CREATE INDEX core_notification_log_feature_type ON core_notification_log(feature_id, type);
