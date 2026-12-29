/** 筋トレ記録の表示の形 */
import { addDays } from "../../../core/shared/time";

/** 月のカレンダーの42マス(6週)。月の1日を含む週の日曜から並べる(前後の月の日も入る) */
export function calendarCells(month: string): string[] {
  const first = `${month}-01`;
  const start = addDays(first, -new Date(`${first}T00:00:00Z`).getUTCDay());
  // 月の最後の日を含む週の土曜まで(PR #93。ユーザー依頼。前は6週の42マスで、翌月の2週目まで出ていた)
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const end = addDays(last, 6 - new Date(`${last}T00:00:00Z`).getUTCDay());
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
  return Array.from({ length: days }, (_, i) => addDays(start, i));
}

/** 負荷量(kg)を t で(小数2桁) */
export function tons(kg: number): string {
  return `${(kg / 1000).toFixed(2)} t`;
}

/** 2026-12-16 → 12/16(火) */
export function dateLabel(date: string, withYear = false): string {
  const d = new Date(`${date}T00:00:00Z`);
  const w = "日月火水木金土"[d.getUTCDay()];
  const md = `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${w})`;
  return withYear ? `${d.getUTCFullYear()}/${md}` : md;
}

/** ホームの「トレーニング追加」のボタンの文字(今日なら今日、前の日なら日付。2026-12-17 ユーザー依頼) */
export function addLabel(date: string, today: string): string {
  if (date === today) return "＋ 今日のトレーニング追加";
  const d = new Date(`${date}T00:00:00Z`);
  const year = date.slice(0, 4) !== today.slice(0, 4) ? `${d.getUTCFullYear()}年` : "";
  return `＋ ${year}${d.getUTCMonth() + 1}月${d.getUTCDate()}日(${"日月火水木金土"[d.getUTCDay()]})のトレーニングを登録`;
}

/** 0時を過ぎても続けているトレーニングのボタンの文字(2026-12-17) */
export function continueLabel(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `＋ ${d.getUTCMonth() + 1}月${d.getUTCDate()}日(${"日月火水木金土"[d.getUTCDay()]})のトレーニングを続ける`;
}

/** 重さ(小数があれば1桁まで) */
export function kg(value: number): string {
  return Number.isInteger(value) ? `${value}` : value.toFixed(value * 10 === Math.round(value * 10) ? 1 : 2);
}

/** 秒 → 1:30 */
export function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** 分 → 「45分」「1時間5分」(2026-12-27。人のタブの行の今日のトレーニング時間) */
export function minutesLabel(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 60) return `${m}分`;
  return m % 60 === 0 ? `${m / 60}時間` : `${Math.floor(m / 60)}時間${m % 60}分`;
}

/**
 * 目安のトレーニング時間まで、あと何分か(2026-12-29。分に丸めてから比べる)。
 * 目安ちょうどは「あと0分」、超えたら over で超えた分
 */
export function timeLeft(minutes: number, target: number): { minutes: number; over: boolean } {
  const diff = Math.round(target) - Math.round(minutes);
  return diff >= 0 ? { minutes: diff, over: false } : { minutes: -diff, over: true };
}
