import { defineFeature } from "../../core/shared/feature";
import { DEFAULT_SHARE_ASPECT, SHARE_ASPECT_LABEL, SHARE_ASPECTS } from "./shared/types";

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
    { type: "part_due", label: "そろそろの部位(新しくそろそろになった日)" },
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
  // iPhone のウィジェットの「筋トレ」パネル(2026-12-19 ユーザー決定。中サイズ。server/widget.ts)
  widget: {
    panels: [{ key: "week", label: "筋トレ" }],
  },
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
      key: "notifyRest",
      group: "通知の種類(自分)",
      label: "休憩の終わり",
      description: "「音と通知」で音が止められたとき、休憩の終わりに届く通知です。",
      scope: "user",
      type: "boolean",
      default: true,
    },
    {
      key: "notifyDue",
      group: "通知の種類(自分)",
      label: "そろそろの部位",
      description:
        "部位が新しく「そろそろ」(前回から間隔の目安を過ぎた)になった日に、通知の時刻を過ぎたら届きます。そのとき「そろそろ」の部位をすべて載せます。同じ部位は、その部位をやって、また目安を過ぎるまで届きません。その日にもう記録があれば届きません。間隔の目安は「部位の目標」で変えられます。",
      scope: "user",
      type: "boolean",
      default: true,
    },
    {
      key: "notifyDrop",
      group: "通知の種類(自分)",
      label: "減量中の筋力低下",
      description: "減量中に、よくやる種目の推定1RMが減量前より5%以上落ちたら届きます(週に1回まで)。",
      scope: "user",
      type: "boolean",
      default: true,
    },
    {
      key: "notifyPhoto",
      group: "通知の種類(自分)",
      label: "定点写真の日",
      description: "「定点写真」の撮る曜日を選んだとき、その曜日に6日以内の写真が無ければ届きます。",
      scope: "user",
      type: "boolean",
      default: true,
    },
    {
      key: "dueTime",
      group: "通知の時刻(自分)",
      label: "通知の時刻",
      description: "そろそろの部位・減量中の筋力低下・定点写真の日の通知は、この時刻を過ぎてから届きます。筋トレの通知をまとめて止めるときは、いちばん上の「通知を受け取る」をオフにします。",
      scope: "user",
      type: "time",
      default: "07:00",
    },
    {
      key: "photoWeekday",
      group: "定点写真(自分)",
      label: "撮る曜日",
      description: "この曜日の通知の時刻に、6日以内に写真が無ければ知らせます。写真は本人だけが見られます。",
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
      // 2026-12-19 ユーザー依頼「共有用の画像をインスタ用のサイズに。設定でアスペクト比を変えられるように」
      key: "shareAspect",
      group: "共有の画像(自分)",
      label: "縦横比",
      description: "幅はどれも 1080px です。入りきらないときは、種目を2列にし、それでも入らなければ小さくします。共有の画面でも、その場だけ変えられます。",
      scope: "user",
      type: "select",
      default: DEFAULT_SHARE_ASPECT,
      options: SHARE_ASPECTS.map((value) => ({ value, label: SHARE_ASPECT_LABEL[value] })),
    },
    {
      key: "targetMinutes",
      group: "トレーニング時間(自分)",
      label: "目安のトレーニング時間",
      description:
        "人のタブの右端に「あと何分(今日何分)」を出します。目安を超えたら「何分超過」を赤で出します。0 にすると、目安を使わず「今日何分」だけを出します。家族の記録を開いているときは、その人の目安を使います。",
      scope: "user",
      type: "number",
      default: 0,
      unit: "分",
      min: 0,
      max: 600,
      step: 5,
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
