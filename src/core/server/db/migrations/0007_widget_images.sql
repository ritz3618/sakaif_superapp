-- iPhone のウィジェット用の、さぶろーの画像(引き継ぎメモ 12 節。2026-12-02 ユーザー決定)。
-- 夫婦共通で最大10枚。ウィジェットが差し迫ったもの無しのときに、ランダムに1枚を全体に出す。
-- 設定の「アイコン」のキャラクター(通知ボタンなどの小さな画像)とは別に持つ。画面側で長い辺を 1200px の JPEG にしてから送る。
CREATE TABLE core_widget_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  data BLOB NOT NULL,
  mime TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  created_by INTEGER NOT NULL
);
