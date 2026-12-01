/**
 * 通知の判定と文面(純粋な計算。テストで確認している)。
 * - 授乳: 最後の授乳(飲み始め)から、設定の間隔がたったら通知する。
 * - おむつ替え: 最後のおしっこ・うんちの記録から、設定の間隔がたったら通知する。
 * - 重複防止のキーを「最後の記録の event_id」にするので、次の記録が入るまで再通知しない。
 *   設定の間隔を変えても、送信済みの通知には影響しない(同じキーは二度と送らない)。
 * - 活動限界: 最後の睡眠の記録が「起きる」で、そこから設定の活動限界がたったら通知する(2026-11-27 ユーザー)。
 * - フィードURLの期限: 作成日から89日を期限の目安とし、その7日前から1回だけ知らせる。
 * - 文面は messages.ts の型(さぶろーの口調)。ここでは差し込む値だけを作る(2026-12-01 ユーザー決定)。
 *   期限の残りが0日以下のとき(作成日を古く入れたときだけ起きる)は、型の言い回しが合わないので、普通の文面で送る。
 */
import { addDays, jstDate, jstTime } from "../../../core/shared/time";
import { formatMinutes, formatMl, minutesBetween } from "../shared/format";
import type { MessageValuesOf } from "../../../core/shared/messages";
import type { messages } from "../messages";

export interface LastRecord {
  eventId: string;
  type: string;
  at: number;
  value: number | null;
  unit: string | null;
}

type AlertType = "feeding_due" | "diaper_due" | "feed_expiring" | "awake_too_long";

/** 通知の中身。型に差し込む値か、そのまま送るタイトルと本文 */
export type AlertContent<T extends AlertType> =
  | { values: MessageValuesOf<(typeof messages)[T]> }
  | { title: string; body: string };

export type Alert = { [T in AlertType]: { type: T; dedupeKey: string; content: AlertContent<T> } }[AlertType];

export function feedingAlert(last: LastRecord | null, intervalMinutes: number, now: number): Alert | null {
  if (!last) return null;
  const elapsed = minutesBetween(last.at, now);
  if (elapsed < intervalMinutes) return null;
  const amount = last.value !== null && last.unit === "ml" ? formatMl(last.value) : null;
  const when = jstTime(new Date(last.at));
  return {
    type: "feeding_due",
    dedupeKey: `feeding:${last.eventId}`,
    content: { values: { 経過: formatMinutes(elapsed), 前回: amount ? `前回は${amount}(${when})` : `前回は${when}` } },
  };
}

export function diaperAlert(last: LastRecord | null, intervalMinutes: number, now: number): Alert | null {
  if (!last) return null;
  const elapsed = minutesBetween(last.at, now);
  if (elapsed < intervalMinutes) return null;
  return {
    type: "diaper_due",
    dedupeKey: `diaper:${last.eventId}`,
    content: { values: { 経過: formatMinutes(elapsed), 前回時刻: jstTime(new Date(last.at)) } },
  };
}

/** last は、睡眠の記録(寝る・起きる)のうち最後のもの。「起きる」のときだけ判定する */
export function awakeAlert(last: LastRecord | null, limitMinutes: number, now: number): Alert | null {
  if (!last || last.type !== "WakeUp") return null;
  const elapsed = minutesBetween(last.at, now);
  if (elapsed < limitMinutes) return null;
  return {
    type: "awake_too_long",
    dedupeKey: `awake:${last.eventId}`,
    content: { values: { 経過: formatMinutes(elapsed), 限界: formatMinutes(limitMinutes) } },
  };
}

/** 作成日(YYYY-MM-DD、日本時間)から、期限の目安(89日後)と残り日数を求める。 */
export function feedExpiry(createdOn: string, now: number): { expiresOn: string; daysLeft: number } {
  const expiresOn = addDays(createdOn, 89);
  const today = jstDate(new Date(now));
  const daysLeft = Math.round((Date.parse(`${expiresOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  return { expiresOn, daysLeft };
}

export function expiryAlert(createdOn: string | null, now: number): Alert | null {
  if (!createdOn) return null;
  const { expiresOn, daysLeft } = feedExpiry(createdOn, now);
  if (daysLeft > 7) return null;
  const [, m, d] = expiresOn.split("-").map(Number);
  const dedupeKey = `feed-expiring:${createdOn}`;
  if (daysLeft > 0) {
    return { type: "feed_expiring", dedupeKey, content: { values: { 期限日: `${m}月${d}日`, 残り日数: String(daysLeft) } } };
  }
  return {
    type: "feed_expiring",
    dedupeKey,
    content: {
      title: daysLeft === 0 ? "ぴよログのフィードの期限は今日です" : "ぴよログのフィードの期限を過ぎています",
      body:
        daysLeft === 0
          ? `期限の目安は今日(${m}/${d})です。ぴよログでフィードを作り直し、設定で新しいURLを保存してください。`
          : `期限の目安(${m}/${d})を過ぎています。ぴよログでフィードを作り直し、設定で新しいURLを保存してください。`,
    },
  };
}
