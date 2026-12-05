/**
 * 食事記録の計算(純粋な関数。画面とサーバーで共通)。
 * 達成の判定は 13-5 で確定: タンパク質は目標以上で達成、脂質と炭水化物は目標の ±10% 以内で達成。
 */
import type { Achievement, Entry, Nutrients, Person, SlotId, SlotInfo } from "./types";

export const SLOTS: readonly SlotInfo[] = [
  { id: "breakfast", label: "朝食" },
  { id: "am_snack", label: "間食(午前)" },
  { id: "lunch", label: "昼食" },
  { id: "pm_snack", label: "間食(午後)" },
  { id: "dinner", label: "夕食" },
  { id: "snack", label: "間食" },
];

export const SLOT_IDS: readonly SlotId[] = SLOTS.map((s) => s.id);

export function isSlotId(value: unknown): value is SlotId {
  return typeof value === "string" && (SLOT_IDS as readonly string[]).includes(value);
}

export function slotLabel(id: SlotId): string {
  return SLOTS.find((s) => s.id === id)?.label ?? id;
}

/**
 * その人の画面に並べる食事区分。間食の枠がオフでも、その日に記録がある枠は出す(記録が見えなくならないように)。
 */
export function slotsFor(person: Pick<Person, "snackAm" | "snackPm">, entries: readonly Pick<Entry, "slot">[] = []): SlotInfo[] {
  const used = new Set(entries.map((e) => e.slot));
  return SLOTS.filter((s) => {
    if (s.id === "am_snack") return person.snackAm || used.has(s.id);
    if (s.id === "pm_snack") return person.snackPm || used.has(s.id);
    return true;
  });
}

export const ZERO: Nutrients = { kcal: 0, protein: 0, fat: 0, carbs: 0 };

/** 基準量の栄養値に、食べた量(%)をかける */
export function scale(base: Nutrients, ratio: number): Nutrients {
  const k = ratio / 100;
  return { kcal: base.kcal * k, protein: base.protein * k, fat: base.fat * k, carbs: base.carbs * k };
}

export function add(a: Nutrients, b: Nutrients): Nutrients {
  return { kcal: a.kcal + b.kcal, protein: a.protein + b.protein, fat: a.fat + b.fat, carbs: a.carbs + b.carbs };
}

export function entryNutrients(entry: Pick<Entry, "base" | "ratio">): Nutrients {
  return scale(entry.base, entry.ratio);
}

export function sumEntries(entries: readonly Pick<Entry, "base" | "ratio">[]): Nutrients {
  return entries.reduce((total, e) => add(total, entryNutrients(e)), ZERO);
}

/** 脂質と炭水化物の、達成とみなす幅(目標の ±10%。13-5 で確定) */
export const RANGE_RATE = 0.1;

/** タンパク質: 目標以上で達成 */
export function proteinAchievement(intake: number, target: number): Achievement {
  return round1(intake) >= round1(target) ? "ok" : "under";
}

/** 脂質・炭水化物: 目標の ±10% 以内で達成 */
export function rangeAchievement(intake: number, target: number): Achievement {
  const low = target * (1 - RANGE_RATE);
  const high = target * (1 + RANGE_RATE);
  const value = round1(intake);
  if (value < round1(low)) return "under";
  if (value > round1(high)) return "over";
  return "ok";
}

export function pfcAchievement(intake: Nutrients, goal: Nutrients): { protein: Achievement; fat: Achievement; carbs: Achievement } {
  return {
    protein: proteinAchievement(intake.protein, goal.protein),
    fat: rangeAchievement(intake.fat, goal.fat),
    carbs: rangeAchievement(intake.carbs, goal.carbs),
  };
}

/** 1g あたりのカロリー(タンパク質 4、脂質 9、炭水化物 4) */
export const KCAL_PER_G = { protein: 4, fat: 9, carbs: 4 } as const;

export function macroKcal(n: Pick<Nutrients, "protein" | "fat" | "carbs">): number {
  return n.protein * KCAL_PER_G.protein + n.fat * KCAL_PER_G.fat + n.carbs * KCAL_PER_G.carbs;
}

/** PFC バランス(PFC それぞれのカロリーの割合、%)。PFC が 0 なら null */
export function pfcBalance(n: Pick<Nutrients, "protein" | "fat" | "carbs">): { protein: number; fat: number; carbs: number } | null {
  const total = macroKcal(n);
  if (total <= 0) return null;
  return {
    protein: ((n.protein * KCAL_PER_G.protein) / total) * 100,
    fat: ((n.fat * KCAL_PER_G.fat) / total) * 100,
    carbs: ((n.carbs * KCAL_PER_G.carbs) / total) * 100,
  };
}

/** タンパク質の目標 = 体重 × 倍率(13-5 ①。既定は 2 倍) */
export const DEFAULT_PROTEIN_PER_KG = 2;
export const PROTEIN_PER_KG_CHOICES: readonly number[] = [2, 1.8, 1.5];

export function proteinFromWeight(weightKg: number, perKg: number): number {
  return Math.round(weightKg * perKg);
}

/** 炭水化物の目標 = 残りのカロリー ÷ 4(13-5 ③)。足りないときは 0 */
export function carbsFromRemainder(kcal: number, protein: number, fat: number): number {
  return Math.max(0, Math.round((kcal - protein * KCAL_PER_G.protein - fat * KCAL_PER_G.fat) / KCAL_PER_G.carbs));
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** 食べた量(%)として受け付ける範囲 */
export const RATIO_MIN = 1;
export const RATIO_MAX = 2000;

export function isValidRatio(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= RATIO_MIN && value <= RATIO_MAX;
}
