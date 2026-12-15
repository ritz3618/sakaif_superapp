import { defineFeature } from "../../core/shared/feature";

/**
 * 食事記録(カロミル風)の宣言。要件は引き継ぎメモの13節(13-10 が実装前の決定)。
 * 食品のデータは家族で共有し、食べた記録・目標・体重は「記録する人」ごとに持つ(子はログインしないため、人はログインとは別に持つ)。
 * ホームのカードは、ダミー6(初期の並びで右下)と入れ替えた。並び順はダミーの後ろにして、右下の位置を保つ。
 */
export default defineFeature({
  id: "meal",
  // 名前は「サカミル」(2026-12-13 ユーザー決定。以前は「食事記録(β版)」)
  name: "サカミル",
  shortName: "サカミル",
  kind: "internal",
  color: "#E07A2E",
  order: 110,
  // 21時に、朝食・昼食・夕食のどれかの記録が無ければ聞く(さぶろーの口調。2026-12-13 ユーザー要望。server/reminder.ts)
  notifications: [{ type: "unrecorded_meals", label: "21時の記録の確認" }],
  // 体重を共通データに書き出す(2026-12-15。筋トレ記録が、自重の種目の負荷の計算に使う。server/weight-export.ts)
  dataSources: [
    {
      id: "meal_weight",
      label: "体重",
      description:
        "ログインする人の、日ごとの体重(その日いちばん早い時刻の値)。種類は weight:<ユーザーID>、ID は <ユーザーID>:<日付>、値は kg",
    },
  ],
  // iPhone のウィジェット: Scriptable のウィジェットの Parameter に「食事」と書くと、今日のカロリー・PFC と、食事区分のボタンを出す(2026-12-13 ユーザー要望)
  widget: {
    panels: [{ key: "today", label: "食事" }],
  },
  settings: [
    {
      key: "kaloriApiKey",
      label: "Kalori の API キー",
      description:
        "食品の検索で、外食・コンビニの商品もあわせて探すのに使います(自分だけの設定。kdk_ で始まる文字列)。1回の検索で1回分を使います。" +
        "Kalori の開発者コンソール(console.kalori.jp)の Free プランで発行できます(1日200回まで)。" +
        "パスワードと同じ扱いで、保存後は画面に表示しません。チャットなどには貼らないでください。",
      scope: "user",
      type: "secret",
    },
    {
      key: "offContact",
      label: "Open Food Facts への連絡先(任意)",
      description:
        "バーコードが家族の食品に無いとき、Open Food Facts(openfoodfacts.org。だれでも編集できる世界の食品データベース)で探します。" +
        "Open Food Facts は、問い合わせのたびにアプリ名と連絡先のメールアドレスを名乗るよう求めています。ここに入れたときだけ連絡先として送ります(空ならアプリ名だけ)。" +
        "データは Open Database License で提供されています。家族で共通の設定です。",
      scope: "shared",
      type: "text",
      default: "",
    },
  ],
});
