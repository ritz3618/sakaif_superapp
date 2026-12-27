-- 目標の維持モード・ダイエットモード(2026-12-26。ユーザー指定。shared/goal-modes.ts)。
-- target_date: ダイエットモードの「いつまでに」(YYYY-MM-DD)。ほかのモードでは空
-- pfc_rule: 維持・ダイエットモードの PFC の決め方(JSON。たんぱく質と脂質を「カロリーの %」か「体重1kgあたりの g」で。炭水化物は残り)
ALTER TABLE meal_goals ADD COLUMN target_date TEXT;
ALTER TABLE meal_goals ADD COLUMN pfc_rule TEXT;
