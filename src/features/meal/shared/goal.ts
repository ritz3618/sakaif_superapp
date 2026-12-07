/**
 * 目標のプロモード(テンプレート)と、脂質の下限(手順6、引き継ぎメモ 13-5・13-10)。
 *
 * テンプレート(ユーザー決定 2026-12-05。仮。カロリーは自分で入れる):
 *   減量        P 体重 × 2.0g、F カロリーの 20%、C 残り
 *   ゆるめの減量 P 体重 × 1.8g、F カロリーの 25%、C 残り
 *   維持        P 体重 × 1.5g、F カロリーの 25%、C 残り
 *
 * 脂質の下限: カロリーの 20%。2026-12-05 に厚生労働省の報告書本体で確かめた:
 *   「日本人の食事摂取基準(2025年版)」策定検討会報告書 1-5 エネルギー産生栄養素バランス(149ページの表)
 *   https://www.mhlw.go.jp/content/10904750/001316465.pdf
 *   目標量(%エネルギー): 脂質 20〜30(1歳以上の男女すべて)、たんぱく質 13〜20(18〜49歳)・14〜20(50〜64歳)・15〜20(65歳以上)、
 *   炭水化物 50〜65。注に「範囲に関しては、おおむねの値を示したものであり、弾力的に運用すること」とある。
 * 下回っても保存はできる(注意を出すだけ。13-5「提案として示す」)。
 */
import { KCAL_PER_G, round1 } from "./nutrition";

export const GOAL_TEMPLATES = [
  { id: "cut", label: "減量", proteinPerKg: 2.0, fatPercent: 20 },
  { id: "mild_cut", label: "ゆるめの減量", proteinPerKg: 1.8, fatPercent: 25 },
  { id: "maintain", label: "維持", proteinPerKg: 1.5, fatPercent: 25 },
] as const;

export type GoalTemplateId = (typeof GOAL_TEMPLATES)[number]["id"];
export type GoalTemplate = (typeof GOAL_TEMPLATES)[number];

export function isGoalTemplateId(value: unknown): value is GoalTemplateId {
  return GOAL_TEMPLATES.some((t) => t.id === value);
}

export function goalTemplate(id: GoalTemplateId): GoalTemplate {
  return GOAL_TEMPLATES.find((t) => t.id === id)!;
}

/** 脂質の下限(カロリーに占める割合 %)と、目標量の上限 */
export const FAT_MIN_PERCENT = 20;
export const FAT_MAX_PERCENT = 30;
export const FAT_SOURCE = "日本人の食事摂取基準(2025年版)";
export const FAT_SOURCE_URL = "https://www.mhlw.go.jp/content/10904750/001316465.pdf";

/** テンプレートで P・F・C を出す(g、小数1桁)。炭水化物がマイナスになるときは 0(カロリーが足りないことを画面で知らせる) */
export function applyTemplate(template: GoalTemplate, kcal: number, weightKg: number): { protein: number; fat: number; carbs: number; shortKcal: number } {
  const protein = round1(weightKg * template.proteinPerKg);
  const fat = round1((kcal * template.fatPercent) / 100 / KCAL_PER_G.fat);
  const rest = kcal - protein * KCAL_PER_G.protein - fat * KCAL_PER_G.fat;
  return { protein, fat, carbs: rest > 0 ? round1(rest / KCAL_PER_G.carbs) : 0, shortKcal: rest < 0 ? Math.round(-rest) : 0 };
}

/** 脂質がカロリーに占める割合(%)。カロリーが 0 なら null */
export function fatPercentOf(fatGrams: number, kcal: number): number | null {
  return kcal > 0 ? (fatGrams * KCAL_PER_G.fat * 100) / kcal : null;
}

/** 脂質が下限を下回るか(小数の誤差で、ちょうど 20% を下回り扱いにしない) */
export function isFatBelowMin(fatGrams: number, kcal: number): boolean {
  const percent = fatPercentOf(fatGrams, kcal);
  return percent !== null && percent < FAT_MIN_PERCENT - 0.05;
}
