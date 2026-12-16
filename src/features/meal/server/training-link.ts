/**
 * 筋トレ記録の、日ごとのトレーニング時間とメッツを読む(2026-12-16。ユーザー決定。共通メモ「筋トレ記録とサカミルの受け渡し」)。
 * 機能どうしは直接読み込まない決まりなので、筋トレ記録が共通データ(出どころ training_day)に書いたものを読む。
 * 筋トレ記録のコードは読み込めないので、取り決めの名前をここに書く:
 *   種類 training:<ユーザーID>、ID <ユーザーID>:<日付>、値はトレーニング時間(分)、payload は {"mets": メッツ, "sets": セット数}。
 *   値が 0 の日(記録を消した日)は、筋トレしていない日とする。
 */
import type { SharedData } from "../../../core/server/feature-api";
import { addDays, jstDate } from "../../../core/shared/time";

export const TRAINING_SOURCE = "training_day";

export interface TrainingDay {
  minutes: number;
  mets: number;
}

/** from〜to(日付、両端を含む)の、筋トレ記録のある日 */
export async function trainingDaysBetween(data: Pick<SharedData, "query">, userId: number, from: string, to: string): Promise<Map<string, TrainingDay>> {
  const records = await data.query(TRAINING_SOURCE, {
    kinds: [`training:${userId}`],
    from: new Date(`${from}T00:00:00+09:00`).toISOString(),
    to: new Date(`${addDays(to, 1)}T00:00:00+09:00`).toISOString(),
  });
  const result = new Map<string, TrainingDay>();
  for (const r of records) {
    if (r.value === null || r.value <= 0) continue;
    let mets: unknown = null;
    try {
      mets = (JSON.parse(r.payload ?? "{}") as { mets?: unknown }).mets;
    } catch {
      continue;
    }
    if (typeof mets !== "number" || !Number.isFinite(mets) || mets < 1) continue;
    result.set(jstDate(new Date(r.recordedAt)), { minutes: r.value, mets });
  }
  return result;
}
