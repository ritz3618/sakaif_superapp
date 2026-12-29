-- さぶリモ: 家電の一覧(夫婦共通)。画面には id だけを渡し、external_id(2社の側の ID)は返さない。
-- 部屋とグループは、画面の形が決まってから別の表で足す。
CREATE TABLE kaden_devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,          -- 'switchbot' / 'nature'
  external_id TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,              -- API が返した種類の名前
  infrared INTEGER NOT NULL DEFAULT 0,
  buttons TEXT NOT NULL DEFAULT '[]', -- 一覧から取れたボタンの名前(JSON の配列)
  hub TEXT,
  seen_at TEXT NOT NULL,           -- 最後に一覧に出てきた時刻
  missing_at TEXT,                 -- 一覧から消えた時刻(また出てきたら NULL に戻す)
  last_label TEXT,                 -- 最後に送った操作(例: 「暖房 22℃」)
  last_at TEXT,
  aircon TEXT,                     -- エアコンに最後に送った設定(JSON)
  UNIQUE (provider, external_id)
);
