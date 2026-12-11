-- 筋トレの消費をメッツから出す(2026-12-11。ユーザー指定。shared/energy.ts)。
-- exercise_mets: 人ごとの筋トレのメッツ。空なら標準(3.5)
ALTER TABLE meal_people ADD COLUMN exercise_mets REAL;

-- minutes: その日の筋トレの時間(分)。空なら標準(1.5 時間)。今後作る筋トレ記録機能から入れる想定
ALTER TABLE meal_exercise ADD COLUMN minutes INTEGER;
