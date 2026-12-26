/**
 * 目標の維持モード・ダイエットモード(2026-12-26 ユーザー指定)。純粋な関数(画面とサーバーで共通)。
 *
 * 維持モード: その日の目標カロリー = その日の消費の推定(shared/energy.ts の「その日の消費」)
 *   = 運動しない日の維持カロリー + その日の歩数で増えた分 + その日に筋トレしたら1回の筋トレの分。
 *   日ごとに変わる(歩数が届くたびに、今日の目標も上がる)。運動しない日の維持カロリーがまだ出せないとき
 *   (記録が4週の中で14日に満たないなど)は、標準的な維持カロリー(基礎代謝 × 活動レベル)。それも無ければ、保存したときの値。
 * ダイエットモード: 保存したときに1回だけ計算する(毎日は変えない。体重が変わったら、目標の画面で計算し直す)。
 *   1日の目標 = 維持カロリー −(今の体重 − 目標体重)× 7,200 kcal ÷ 目標の日までの日数。
 *   維持カロリーは、推定維持カロリー(食事と体重の記録から出す実測。運動込みの4週の平均)。まだ出せなければ標準的な維持カロリー。
 *   7,200 kcal/kg は、体重の予測と同じ値(shared/analysis.ts。体重の増減はすべて脂肪とみなす)。
 * PFC: たんぱく質と脂質を、それぞれ「カロリーの %」か「体重1kgあたりの g」で決める。炭水化物は残りのカロリー。
 */
import { KCAL_PER_KG } from "./analysis";
import { KCAL_PER_G, round1 } from "./nutrition";

export type PfcBy = "percent" | "perKg";
export interface PfcPart {
  by: PfcBy;
  value: number;
}
/** たんぱく質と脂質の決め方(炭水化物は残り) */
export interface PfcRule {
  protein: PfcPart;
  fat: PfcPart;
}

/** 入れられる範囲(% はカロリーに占める割合、perKg は体重1kgあたりの g) */
export const PFC_LIMITS = {
  percent: { min: 5, max: 60 },
  perKg: { min: 0.3, max: 4 },
} as const;

/** 初めの値: 維持はテンプレートの「維持」、ダイエットは「減量」のたんぱく質と、脂質 25%(脂質の下限 20% より余裕をもたせる) */
export const DEFAULT_PFC_RULES: Record<"maintain" | "diet", PfcRule> = {
  maintain: { protein: { by: "perKg", value: 1.5 }, fat: { by: "percent", value: 25 } },
  diet: { protein: { by: "perKg", value: 2.0 }, fat: { by: "percent", value: 25 } },
};

export function isPfcPart(value: unknown): value is PfcPart {
  if (!value || typeof value !== "object") return false;
  const { by, value: n } = value as { by?: unknown; value?: unknown };
  if (by !== "percent" && by !== "perKg") return false;
  const limits = PFC_LIMITS[by];
  return typeof n === "number" && Number.isFinite(n) && n >= limits.min && n <= limits.max;
}

export function isPfcRule(value: unknown): value is PfcRule {
  if (!value || typeof value !== "object") return false;
  const rule = value as { protein?: unknown; fat?: unknown };
  return isPfcPart(rule.protein) && isPfcPart(rule.fat);
}

/** 保存してある JSON から(壊れていれば null) */
export function parsePfcRule(text: string | null): PfcRule | null {
  if (!text) return null;
  try {
    const value: unknown = JSON.parse(text);
    return isPfcRule(value) ? { protein: { ...value.protein }, fat: { ...value.fat } } : null;
  } catch {
    return null;
  }
}

/** 決め方に体重が要るか */
export function ruleNeedsWeight(rule: PfcRule): boolean {
  return rule.protein.by === "perKg" || rule.fat.by === "perKg";
}

/** 決め方の説明(例: 「P 体重×1.5g ・ F 25% ・ C 残り」) */
export function ruleText(rule: PfcRule): string {
  const part = (label: string, p: PfcPart) => (p.by === "percent" ? `${label} ${p.value}%` : `${label} 体重×${p.value}g`);
  return `${part("P", rule.protein)} ・ ${part("F", rule.fat)} ・ C 残り`;
}

/** カロリーと体重から P・F・C(g、小数1桁)。たんぱく質と脂質だけでカロリーを超えるときは、炭水化物 0 と、超えた分 */
export function applyPfcRule(rule: PfcRule, kcal: number, weight: number | null): { protein: number; fat: number; carbs: number; shortKcal: number } {
  const grams = (p: PfcPart, perGram: number) => round1(p.by === "percent" ? (kcal * p.value) / 100 / perGram : (weight ?? 0) * p.value);
  const protein = grams(rule.protein, KCAL_PER_G.protein);
  const fat = grams(rule.fat, KCAL_PER_G.fat);
  const rest = kcal - protein * KCAL_PER_G.protein - fat * KCAL_PER_G.fat;
  return { protein, fat, carbs: rest > 0 ? round1(rest / KCAL_PER_G.carbs) : 0, shortKcal: rest < 0 ? Math.round(-rest) : 0 };
}

const DAY_MS = 86_400_000;
const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);

export type DietPlan =
  | {
      status: "ok";
      /** 今日から目標の日までの日数 */
      days: number;
      /** 1日に減らすカロリー(増やすときはマイナス) */
      deficit: number;
      /** 1日の目標カロリー */
      kcal: number;
      /** 1週あたりの体重の変化(kg、小数2桁。減るときはマイナス) */
      kgPerWeek: number;
    }
  | { status: "past_date" | "no_maintenance" | "no_weight" };

/** ダイエットモードの1日の目標 */
export function dietPlan(input: { today: string; targetDate: string; weight: number | null; targetWeight: number | null; maintenance: number | null }): DietPlan {
  if (input.weight === null || input.targetWeight === null) return { status: "no_weight" };
  if (input.maintenance === null) return { status: "no_maintenance" };
  const days = dayNumber(input.targetDate) - dayNumber(input.today);
  if (!Number.isFinite(days) || days <= 0) return { status: "past_date" };
  const change = input.targetWeight - input.weight;
  const deficit = Math.round((-change * KCAL_PER_KG) / days);
  return { status: "ok", days, deficit, kcal: Math.round(input.maintenance - deficit), kgPerWeek: Math.round((change / days) * 7 * 100) / 100 };
}
