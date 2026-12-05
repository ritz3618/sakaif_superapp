import { defineFeature } from "../../core/shared/feature";

/**
 * 食事記録(カロミル風)の宣言。要件は引き継ぎメモの13節(13-10 が実装前の決定)。
 * 食品のデータは家族で共有し、食べた記録・目標・体重は「記録する人」ごとに持つ(子はログインしないため、人はログインとは別に持つ)。
 * ホームのカードは、ダミー6(初期の並びで右下)と入れ替えた。並び順はダミーの後ろにして、右下の位置を保つ。
 */
export default defineFeature({
  id: "meal",
  name: "食事記録",
  kind: "internal",
  color: "#E07A2E",
  order: 110,
});
