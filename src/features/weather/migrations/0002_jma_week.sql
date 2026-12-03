-- 気象庁の週間予報(天気・降水確率・信頼度)のため(2026-12-03)。
-- 地点ごとに、気象庁の府県(office)と週間予報の区域(week_area)を覚えておく。jma_checked_at は、結び付けを試した時刻
ALTER TABLE weather_places ADD COLUMN jma_office TEXT;
ALTER TABLE weather_places ADD COLUMN jma_week_area TEXT;
ALTER TABLE weather_places ADD COLUMN jma_checked_at TEXT;

-- 府県ごとの、最後に読んだ週間予報(1行を上書きする)。data は区域のコードごとの週間予報の JSON
CREATE TABLE weather_jma_week (
  office TEXT PRIMARY KEY,
  fetched_at TEXT,
  attempted_at TEXT,
  error TEXT,
  data TEXT
);
