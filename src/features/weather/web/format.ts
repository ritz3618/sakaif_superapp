/** 画面の表示用の小さな関数(日本時間) */
import { jstDayOf, jstHourOf } from "../shared/weather-kind";

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const JST = 9 * 60 * 60 * 1000;

/** YYYY-MM-DD の曜日 */
export function weekday(day: string): string {
  return WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]!;
}

/** 0: 日曜 … 6: 土曜 */
export function weekdayIndex(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

/** 12/1(火) */
export function dateLabel(day: string): string {
  return `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}(${weekday(day)})`;
}

/** H:MM(日本時間) */
export function hm(at: number): string {
  const d = new Date(at + JST);
  return `${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** 時(日本時間) */
export function hourOf(at: number): number {
  return jstHourOf(at);
}

export function dayOf(at: number): string {
  return jstDayOf(at);
}

/** 1時間5分 / 12分 */
export function duration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}時間${m}分` : `${m}分`;
}

/** datetime-local の入力欄の値(日本時間)と、ISO の変換 */
export function toLocalInput(iso: string): string {
  return new Date(Date.parse(iso) + JST).toISOString().slice(0, 16);
}

export function fromLocalInput(value: string): string | null {
  const at = Date.parse(`${value}:00Z`);
  return Number.isFinite(at) ? new Date(at - JST).toISOString() : null;
}

/** 数値を小数1桁で(null は —) */
export function fixed1(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : value.toFixed(1);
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
    // 保存できなくても、次に開いたときに読み直すだけ
  }
}
