-- SwitchBot のトークンとクライアントシークレットを、共通の設定(namespace = 'core')に写す(2026-12-29 ユーザー決定)。
-- 複数の機能で使うため。入れ直しは要らない。共通の設定にもう値があれば、そちらを残す。
-- 元の行は、本番で室温・湿度が取れ続けることを確かめるまで残す(あとのマイグレーションで消す)。
INSERT OR IGNORE INTO core_settings (namespace, key, user_id, value, updated_at, updated_by)
SELECT 'core', key, user_id, value, updated_at, updated_by
FROM core_settings
WHERE namespace = 'piyolog' AND key IN ('switchbotToken', 'switchbotSecret') AND user_id = 0;
