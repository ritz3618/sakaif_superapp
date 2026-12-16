-- 筋トレ記録(2026-12-16): 本人が足す種目・部位の設定・過去の記録の取り込み。

-- 本人が足した種目(人ごと。ユーザー決定)。記録の種目の ID は「u_<id>」。
-- part は下の部位のキー(決まっている部位の ID か、「c:<上の部位>:<名前>」)。
CREATE TABLE training_custom_exercises (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  part TEXT NOT NULL,
  method TEXT NOT NULL,
  body_factor REAL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX training_custom_exercises_user ON training_custom_exercises (user_id);

-- 本人の設定。kind = 'part'(種目の部位の変更。key は種目の ID、value は部位のキー)、
-- kind = 'hidden'(出さない部位。key は「m:<上の部位>」か下の部位のキー、value は空)。
CREATE TABLE training_prefs (
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, kind, key)
);

-- セットの出どころ。空は手で入れたもの、'import' は今のアプリから取り込んだもの(取り込み直すと入れ替える)。
ALTER TABLE training_sets ADD COLUMN source TEXT;

-- 片側の種目の負荷量を、今のアプリと同じく2倍しない形に直す(ユーザー決定 2026-12-16)。
-- それまでに保存した分は2倍で残っているので、1回だけ半分にする(当時の決まりの種目: 片側・自重の片側)。
UPDATE training_sets /* plan-ok: 1回だけの直し */ SET load = load / 2
WHERE load IS NOT NULL
  AND exercise_id IN ('cable_lateral_raise', 'one_hand_row', 'one_hand_preacher_curl', 'kickback', 'bulgarian_split_squat', 'lunge');
