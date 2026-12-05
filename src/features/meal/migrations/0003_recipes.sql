-- レシピ(食材の組み合わせ。kind = recipe の食品)の「何食分」(2026-12-05。引き継ぎメモ 13-13)。
-- 栄養値は材料の合計をこの数で割った「1食分」で持つ。レシピ以外は空。
ALTER TABLE meal_foods ADD COLUMN servings REAL;
