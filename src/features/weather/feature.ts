import { defineFeature } from "../../core/shared/feature";

/**
 * さぶーる(天気・気圧。気圧の変化と天気を見て、症状を記録する機能)の宣言。要件は引き継ぎメモの10節。
 * 判定の基準は夫婦共通(10-5e)。記録からの基準の反映・事前の通知・地点の自動切り替えは本人ごと。
 */
const hPa = { unit: "hPa", step: 0.1 } as const;

export default defineFeature({
  id: "weather",
  // 表示名は「さぶーる」(2026-12-01 ユーザー決定)。機能ID・URL・テーブル名の接頭辞は weather のまま
  name: "さぶーる",
  shortName: "さぶーる",
  kind: "internal",
  color: "#3F7FB5",
  order: 20,
  // iPhone のウィジェット(引き継ぎメモ 12 節)。項目は全機能を通した並び順(育児ログの授乳 10・おむつ 20 の次)。
  // グラフは、Scriptable のウィジェットの Parameter に「気圧」と書くと出る(2026-12-01 ユーザー要望)。
  widget: {
    items: [{ key: "pressure", label: "気圧(次の注意以上の時間帯)", order: 30 }],
    charts: [{ key: "pressure", label: "気圧" }],
  },
  notifications: [{ type: "daily_forecast", label: "事前の警戒(毎日)" }],
  // 気圧の画面の吹き出しの横のキャラクターは、通知ボタンと同じ「さぶろー」の画像(共通部分のキャラクター)を使う(2026-12-01 ユーザー決定)
  settings: [
    {
      key: "dropSlight",
      group: "判定の基準(夫婦共通)",
      label: "下降: やや注意",
      description:
        "3時間でこの値以上下がる時間を「やや注意」にします。基準は夫婦で共通です(記録からの基準をオンにした人は、その人の基準を使います)。判定は目安で、医療上の判断の代わりにはなりません。",
      scope: "shared",
      type: "number",
      default: 1,
      min: 0.1,
      max: 20,
      resettable: true,
      ...hPa,
    },
    {
      key: "dropModerate",
      group: "判定の基準(夫婦共通)",
      label: "下降: 注意",
      description: "3時間でこの値以上下がる時間を「注意」にします。",
      scope: "shared",
      type: "number",
      default: 2,
      min: 0.1,
      max: 20,
      resettable: true,
      ...hPa,
    },
    {
      key: "dropSevere",
      group: "判定の基準(夫婦共通)",
      label: "下降: 警戒",
      description: "3時間でこの値以上下がる時間を「警戒」にします。",
      scope: "shared",
      type: "number",
      default: 3,
      min: 0.1,
      max: 30,
      resettable: true,
      ...hPa,
    },
    {
      key: "rise",
      group: "判定の基準(夫婦共通)",
      label: "上昇注意",
      description: "3時間でこの値以上上がる時間を「上昇注意」にします。",
      scope: "shared",
      type: "number",
      default: 1.5,
      min: 0.1,
      max: 20,
      resettable: true,
      ...hPa,
    },
    {
      key: "drop6hSevere",
      group: "判定の基準(夫婦共通)",
      label: "6時間の変化: 警戒",
      description: "6時間でこの値以上下がる時間は、3時間の変化にかかわらず「警戒」にします(同じだけ上がるときは「上昇注意」)。",
      scope: "shared",
      type: "number",
      default: 5,
      min: 0.1,
      max: 40,
      resettable: true,
      ...hPa,
    },
    {
      key: "lowPressure",
      group: "判定の基準(夫婦共通)",
      label: "低い気圧の目安",
      description: "気圧(海面気圧)がこの値未満の時間に、グラフの下に印を付けます。段階には入れません。",
      scope: "shared",
      type: "number",
      default: 1005,
      min: 900,
      max: 1050,
      resettable: true,
      ...hPa,
    },
    {
      key: "useLearned",
      group: "記録からの基準(自分)",
      label: "記録からの基準を使う",
      description:
        "オンにすると、下の「記録からの基準」で反映した値で、自分の判定をします(記録から出した値を「注意」にし、やや注意はその半分、警戒は1.5倍)。オフのときは、上の判定の基準を使います。",
      scope: "user",
      type: "boolean",
      default: false,
    },
    {
      key: "dailyNotify",
      group: "事前の通知(自分)",
      label: "事前の警戒を通知する",
      description: "毎日、決めた時刻に、その時刻から24時までと翌日の気圧の予報を通知します。注意以上の予報が無い日も届きます。",
      scope: "user",
      type: "boolean",
      default: false,
    },
    {
      key: "dailyNotifyTime",
      group: "事前の通知(自分)",
      label: "通知の時刻",
      scope: "user",
      type: "time",
      default: "20:00",
    },
    {
      key: "autoSwitch",
      group: "地点(自分)",
      label: "現在地で地点を切り替える",
      description:
        "画面を開いたとき、位置情報の利用を許可していれば、現在地から20km以内でいちばん近い登録地点に切り替えます(帰省先などで切り替え忘れを防ぐため)。",
      scope: "user",
      type: "boolean",
      default: true,
    },
    {
      key: "widgetPlace",
      group: "地点(自分)",
      label: "iPhone のウィジェットに出す地点",
      description:
        "ウィジェットの気圧と天気を、どの地点のものにするかです。初期値は、地点の一覧の1番目(一覧の並べ替えで変わります)。",
      scope: "user",
      type: "select",
      default: "first",
      options: [
        { value: "first", label: "地点の一覧の1番目" },
        { value: "selected", label: "さぶーるの画面で選んでいる地点" },
      ],
    },
    {
      key: "displayName",
      group: "記録(自分)",
      label: "記録のタブに出す名前",
      description: "相手の画面の「記録」のタブに出す、自分の名前です(例: 妻、夫)。空のときは「家族」と出ます。",
      scope: "user",
      type: "text",
      default: "",
    },
  ],
});
