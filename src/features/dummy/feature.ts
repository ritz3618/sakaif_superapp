import { defineFeature, type FeatureMeta } from "../../core/shared/feature";

/**
 * 動作確認用のダミー機能。ホームにカードを9枚並べるために置いている。
 * 本物の機能が増えたら、その分だけ減らす(2026-11-28: 「ストック管理」を足したので、ダミー8を外して7つ。
 * 2026-12-01: 「天気・気圧」を足したので、ダミー7を外して6つ。
 * 2026-12-05: 「食事記録」を足したので、ダミー6を外して5つ。
 * 2026-12-16: 「筋トレ記録」を足したので、ダミー5を外して4つ。
 * 2026-12-29: 「さぶリモ」を足したので、ダミー4を外して3つ)。
 */
const COLORS = ["#E76F51", "#2A9D8F", "#8E7DBE"];

export default defineFeature(
  COLORS.map(
    (color, index): FeatureMeta => ({
      id: `dummy${index + 1}`,
      name: `ダミー${index + 1}`,
      kind: "internal",
      color,
      order: 100 + index,
    }),
  ),
);
