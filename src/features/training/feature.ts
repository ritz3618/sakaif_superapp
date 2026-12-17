import { defineFeature } from "../../core/shared/feature";

/**
 * 筋トレ記録の宣言(2026-12-16。段階1の最初の形)。要件は筋トレ記録のメモ。
 * - 記録は人ごと(家族の切り替えとコピーは作らない)。
 * - 休憩の終わりの知らせ方は、本人が設定で選ぶ(2026-12-15 ユーザー決定):
 *   音と通知(音を再生し、音が止められたら通知が届く)/ 時計のタイマー(ショートカット)。
 */
export default defineFeature({
  id: "training",
  // 表示名・ID はメモの案のまま(Claude の判断。表示名はあとから変えられる)
  name: "筋トレ記録",
  shortName: "筋トレ",
  kind: "internal",
  color: "#7CB518",
  order: 40,
  notifications: [
    { type: "rest_end", label: "休憩の終わり" },
    { type: "part_due", label: "そろそろの部位(1日1回)" },
    { type: "strength_drop", label: "減量中の筋力低下(週に1回まで)" },
    { type: "photo_day", label: "定点写真の日" },
  ],
  // サカミルが消費カロリーに使う(2026-12-16 ユーザー決定。共通メモ「筋トレ記録とサカミルの受け渡し」)
  dataSources: [
    {
      id: "training_day",
      label: "筋トレの時間とメッツ",
      description:
        "ログインする人の、日ごとのトレーニング時間とメッツ。種類は training:<ユーザーID>、ID は <ユーザーID>:<日付>、値は分、payload は {\"mets\": メッツ, \"sets\": セット数}。記録が無くなった日は値 0",
    },
  ],
  // 休憩の秒数のボタン(timer1〜4)は 2026-12-17 に足した(メモの決定「ボタンの秒数は設定で変えられる」)
  settings: [
    {
      key: "restAlert",
      group: "休憩の終わりの知らせ方(自分)",
      label: "知らせ方",
      description:
        "「音と通知」は、休憩の秒数のあいだ音を流し、最後に鳴らします。音楽などで音が止められたときは、通知が届きます(音が最後まで流れたら通知は届きません)。「時計のタイマー」は、ショートカット「SABU6休憩」で iPhone の時計のタイマーを始めます(作り方は開発者向け設定と同じ)。",
      scope: "user",
      type: "select",
      default: "audio",
      options: [
        { value: "audio", label: "音と通知" },
        { value: "shortcut", label: "時計のタイマー(ショートカット)" },
      ],
    },
    {
      key: "timer1",
      group: "休憩の秒数のボタン(自分)",
      label: "左のボタン",
      description: "種目の画面の上に並ぶ、休憩の秒数のボタンです。左から順に並びます。",
      scope: "user",
      type: "number",
      default: 60,
      unit: "秒",
      min: 10,
      max: 600,
      step: 5,
    },
    {
      key: "timer2",
      group: "休憩の秒数のボタン(自分)",
      label: "2番目のボタン",
      description: "",
      scope: "user",
      type: "number",
      default: 90,
      unit: "秒",
      min: 10,
      max: 600,
      step: 5,
    },
    {
      key: "timer3",
      group: "休憩の秒数のボタン(自分)",
      label: "3番目のボタン",
      description: "",
      scope: "user",
      type: "number",
      default: 120,
      unit: "秒",
      min: 10,
      max: 600,
      step: 5,
    },
    {
      key: "timer4",
      group: "休憩の秒数のボタン(自分)",
      label: "右のボタン",
      description: "初期値は 60・90・120・240 秒。",
      scope: "user",
      type: "number",
      default: 240,
      unit: "秒",
      min: 10,
      max: 600,
      step: 5,
    },
    {
      key: "dueTime",
      group: "そろそろの部位の通知(自分)",
      label: "通知の時刻",
      description:
        "この時刻を過ぎたら1日1回、前回から間隔の目安(肩の横・広背筋・肩の後ろは3日、胸・二頭・三頭・腹筋は4日、脚は7日)を過ぎた部位をまとめて知らせます。その日にもう記録があれば送りません。通知のオン/オフは通知の設定で変えられます。",
      scope: "user",
      type: "time",
      default: "07:00",
    },
    {
      key: "photoWeekday",
      group: "定点写真(自分)",
      label: "撮る曜日",
      description: "この曜日の「そろそろの部位の通知」と同じ時刻に、6日以内に写真が無ければ知らせます。写真は本人だけが見られます。",
      scope: "user",
      type: "select",
      default: "none",
      options: [
        { value: "none", label: "知らせない" },
        { value: "0", label: "日曜" },
        { value: "1", label: "月曜" },
        { value: "2", label: "火曜" },
        { value: "3", label: "水曜" },
        { value: "4", label: "木曜" },
        { value: "5", label: "金曜" },
        { value: "6", label: "土曜" },
      ],
    },
    {
      key: "saburoKg",
      group: "換算(家族共通)",
      label: "さぶろーの体重",
      description: "ホームと分析の画面の「さぶろー何頭分」に使います。初期の 10kg は仮の値です。",
      scope: "shared",
      type: "number",
      default: 10,
      unit: "kg",
      min: 0.1,
      max: 1000,
      step: 0.1,
    },
  ],
});
