-- 体脂肪率のある、いちばん新しい体重を読むための索引(2026-12-10)。
-- 索引が無いと、体脂肪率を測っていない人では、1日の画面を開くたびに、その人の体重の行を全部読んでいた
-- (D1 の読み取り行数を減らすため)。体脂肪率のある行だけを入れる(部分索引)。
CREATE INDEX meal_weights_body_fat ON meal_weights(person_id, measured_at) WHERE body_fat IS NOT NULL;
