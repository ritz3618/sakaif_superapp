-- 食品を種類で探すための索引(2026-12-10。D1 の読み取り行数を減らすため)。
-- マイメニュー(家族が作った食品)を開くたびに、成分表を含む食品を全部読んでいた。
CREATE INDEX meal_foods_kind ON meal_foods(kind);
