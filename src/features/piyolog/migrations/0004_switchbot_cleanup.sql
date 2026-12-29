-- 0003 で共通の設定に写した SwitchBot のトークンの、元の行を消す。
-- 本番で室温・湿度が取れ続けることをユーザーが確かめた(2026-12-29)。共通の設定に値がある分だけを消す。
DELETE FROM core_settings
WHERE namespace = 'piyolog' AND key IN ('switchbotToken', 'switchbotSecret')
  AND key IN (SELECT key FROM core_settings WHERE namespace = 'core' AND user_id = 0);
