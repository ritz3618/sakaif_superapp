/** 通知の一覧の表示の計算(画面とテストから使う純粋な計算)。 */
import type { NotificationListItem } from "./api-types";

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

function jstParts(iso: string): { day: string; time: string; weekday: number; month: number; date: number } {
  const d = new Date(Date.parse(iso) + 9 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    day: d.toISOString().slice(0, 10),
    time: `${d.getUTCHours()}:${pad(d.getUTCMinutes())}`,
    weekday: d.getUTCDay(),
    month: d.getUTCMonth() + 1,
    date: d.getUTCDate(),
  };
}

/** 日付の見出し(「今日」「昨日」「11/29(土)」) */
export function dayHeading(iso: string, now: number): string {
  const p = jstParts(iso);
  const today = jstParts(new Date(now).toISOString()).day;
  const yesterday = jstParts(new Date(now - 24 * 3600 * 1000).toISOString()).day;
  if (p.day === today) return "今日";
  if (p.day === yesterday) return "昨日";
  return `${p.month}/${p.date}(${WEEKDAYS[p.weekday]})`;
}

/** 新しい順の通知を、日付ごとにまとめる */
export function groupByDay(items: readonly NotificationListItem[], now: number): { heading: string; items: NotificationListItem[] }[] {
  const groups: { heading: string; items: NotificationListItem[] }[] = [];
  for (const item of items) {
    const heading = dayHeading(item.createdAt, now);
    const last = groups.at(-1);
    if (last && last.heading === heading) last.items.push(item);
    else groups.push({ heading, items: [item] });
  }
  return groups;
}

/** 時刻(日本時間、例「9:05」) */
export function jstTimeOf(iso: string): string {
  return jstParts(iso).time;
}

/** 通知ボタンの未読の数の表示(0 なら出さない。10件以上は「9+」) */
export function unreadLabel(count: number): string | null {
  if (count <= 0) return null;
  return count > 9 ? "9+" : String(count);
}
