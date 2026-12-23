/** 画面の表示用の小さな関数 */
import { slotLabel } from "../shared/nutrition";
import type { Food, FoodKind, SlotId } from "../shared/types";

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

/** 12月5日(土) */
export function dateLabel(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日(${WEEKDAYS[d.getUTCDay()]})`;
}

/** 12/5(土) */
export function shortDate(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${WEEKDAYS[d.getUTCDay()]})`;
}

/** 日付の見出し: 「今日 12/5(土)」「昨日 12/4(金)」「12/3(木)」 */
export function dayTitle(day: string, today: string): string {
  if (day === today) return `今日 ${shortDate(day)}`;
  if (day === addDays(today, -1)) return `昨日 ${shortDate(day)}`;
  if (day === addDays(today, 1)) return `明日 ${shortDate(day)}`;
  return shortDate(day);
}

/** 食べた時刻の表示: 「10時頃」(ちょうどの時)、「10:25」(それ以外) */
export function timeLabel(time: string | null): string {
  if (!time) return "時刻なし";
  return time.endsWith(":00") ? `${Number(time.slice(0, 2))}時頃` : time;
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** 1,234 */
export function kcal(value: number): string {
  return Math.round(value).toLocaleString("ja-JP");
}

/** 12.3(g は小数1桁) */
export function grams(value: number): string {
  return (Math.round(value * 10) / 10).toFixed(1);
}

export function percent(value: number): string {
  return `${Math.round(value * 10) / 10}%`;
}

export const KIND_LABELS: Record<FoodKind, string> = {
  mext: "日本食品標準成分表",
  kalori: "Kalori",
  off: "Open Food Facts",
  manual: "手入力",
  photo: "栄養成分表示の写真",
  menu: "マイメニュー",
  recipe: "レシピ",
  rough: "ざっくり記録(目安)",
};

/** 「1食(30g)」 */
export function baseText(food: Pick<Food, "baseLabel" | "baseGrams">): string {
  if (food.baseGrams === null || food.baseLabel === `${food.baseGrams}g`) return food.baseLabel;
  return `${food.baseLabel}(${food.baseGrams}g)`;
}

export { slotLabel };
export type { SlotId };

/** 日本時間の今の HH:MM */
export function nowTime(): string {
  return new Date(Date.now() + 9 * 3_600_000).toISOString().slice(11, 16);
}

/** 今日の日付(日本時間) */
export function todayJst(): string {
  return new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
}

/** 今の時刻に合う食事区分(朝食の画面から開いたときなどの初期値に使う) */
export function slotForNow(): SlotId {
  const hour = Number(nowTime().slice(0, 2));
  if (hour < 10) return "breakfast";
  if (hour < 15) return "lunch";
  if (hour < 21) return "dinner";
  return "snack";
}

/** localStorage は使えないことがある(プライベートブラウズなど)。失敗しても画面は動くようにする */
export function loadCache<T>(key: string): T | null {
  try {
    const text = window.localStorage.getItem(key);
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
}

export function saveCache(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 保存できなくても、画面はそのまま動く
  }
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** URL の検索パラメーター */
export function queryParam(name: string): string | null {
  return new URLSearchParams(window.location.search).get(name);
}

export function queryId(name: string): number | null {
  const n = Number(queryParam(name));
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function removeCache(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // 消せなくても、画面はそのまま動く
  }
}
