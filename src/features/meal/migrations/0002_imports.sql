-- 文部科学省の食品成分表の取り込みの進み具合(2026-12-05。引き継ぎメモ 13-12)。
-- 約2,500行を、5分おきの定期実行で数回に分けて入れる(1回の処理の CPU 時間を小さく保つため)。
-- source: "mext"(成分表)/ "search_key"(検索用の文字列の作り直し)。version が変わったら、最初から入れ直す(同じ食品は上書き)。
CREATE TABLE meal_imports (
  source TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  next_row INTEGER NOT NULL DEFAULT 0,
  done_at TEXT,
  updated_at TEXT NOT NULL
);
