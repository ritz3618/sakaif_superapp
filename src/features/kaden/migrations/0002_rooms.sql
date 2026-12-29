-- さぶリモ: 部屋(夫婦共通)と、家電の置き場所。名前・並び・割り当ては設定で直せる。
-- linked = 1 の部屋は、電球を SwitchBot のアプリでグループにしてある(1つに送ると全部が動くので、代表の1つにだけ送る)。
CREATE TABLE kaden_rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL,
  linked INTEGER NOT NULL DEFAULT 0
);
INSERT INTO kaden_rooms (name, sort, linked) VALUES
  ('リビング', 1, 1), ('寝室', 2, 0), ('洋室', 3, 0), ('ダイニング', 4, 0), ('キッチン', 5, 0), ('廊下・通路・玄関', 6, 0);
ALTER TABLE kaden_devices ADD COLUMN room_id INTEGER;
ALTER TABLE kaden_devices ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
-- 部屋の最初の割り当てが済んだか(0 なら、名前と種類から案を入れる。1 になったら自動では変えない)
ALTER TABLE kaden_devices ADD COLUMN placed INTEGER NOT NULL DEFAULT 0;
-- 最後に送った電源の操作('on' / 'off')
ALTER TABLE kaden_devices ADD COLUMN power TEXT;
-- Nature のエアコンの選べる範囲(JSON)。一覧を取り直すまでは NULL
ALTER TABLE kaden_devices ADD COLUMN nature_aircon TEXT;
UPDATE kaden_devices SET power = CASE WHEN last_label IN ('消す', '止める') THEN 'off' ELSE 'on' END
WHERE last_label IN ('つける', '消す', '止める') OR aircon IS NOT NULL;
