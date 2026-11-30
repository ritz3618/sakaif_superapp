/**
 * 記録からの基準(人ごとの、症状が出やすい変化量)の集計。純粋な計算だけを置く。
 *
 * 決まり(引き継ぎメモ 10-3、10-5d、10-5e):
 * - 症状ごと・人ごとに、記録が10回たまるまでは計算しない(初期値の基準を使う)。
 * - 候補の変化量ごとに、「その値以上の変化があった時間」と「なかった時間」で、症状が始まった割合を比べる。
 * - 差がはっきり出た最小の値を候補にする。自動では切り替えず、設定画面に根拠の回数とともに出し、本人が押して反映する。
 *
 * 「差がはっきり出た」の決まり(Claude の判断): 変化があった時間に3回以上始まっていて、
 * 始まった割合が、変化がなかった時間の2倍以上。記録が少ないうちは統計の検定が意味を持たないため、分かりやすい決まりにした。
 */
import type { LearningCandidate } from "./types";

export const REQUIRED_RECORDS = 10;
export const MIN_EXPOSED_ONSETS = 3;
export const MIN_RATE_RATIO = 2;

/**
 * 候補の変化量(hPa)。3時間で1hPa 未満の変化は、1日2回の気圧の満ち引き(大気潮汐)でもふつうに起きるため候補にしない
 * (小さな値ほど「最小の値」に選ばれやすく、毎日のように注意が出てしまうため。Claude の判断)。
 */
export const CANDIDATES: Record<LearningCandidate["kind"], readonly number[]> = {
  drop3: [1, 1.5, 2, 2.5, 3, 3.5, 4],
  rise3: [1, 1.5, 2, 2.5, 3, 3.5, 4],
  drop6: [2, 3, 4, 5, 6, 7, 8],
};

/** 1時間ごとの、その人がいた地点の変化量 */
export interface ExposureHour {
  /** その時間の始まり(UTC ミリ秒) */
  at: number;
  change3h: number | null;
  change6h: number | null;
}

function amount(kind: LearningCandidate["kind"], h: ExposureHour): number | null {
  if (kind === "drop3") return h.change3h === null ? null : -h.change3h;
  if (kind === "rise3") return h.change3h;
  return h.change6h === null ? null : -h.change6h;
}

/**
 * 1つの症状について、変化の種類ごとの候補を出す。
 * onsets は、症状が始まった時間(その時間の始まり、UTC ミリ秒)の一覧。
 */
export function learnCandidates(hours: readonly ExposureHour[], onsets: readonly number[]): LearningCandidate[] {
  const onsetCount = new Map<number, number>();
  for (const at of onsets) onsetCount.set(at, (onsetCount.get(at) ?? 0) + 1);
  return (Object.keys(CANDIDATES) as LearningCandidate["kind"][]).map((kind) => {
    const usable = hours
      .map((h) => ({ value: amount(kind, h), onsets: onsetCount.get(h.at) ?? 0 }))
      .filter((h): h is { value: number; onsets: number } => h.value !== null);
    let fallback: LearningCandidate | null = null;
    for (const value of CANDIDATES[kind]) {
      let exposedHours = 0;
      let exposedOnsets = 0;
      let otherHours = 0;
      let otherOnsets = 0;
      for (const h of usable) {
        if (h.value >= value - 1e-9) {
          exposedHours += 1;
          exposedOnsets += h.onsets;
        } else {
          otherHours += 1;
          otherOnsets += h.onsets;
        }
      }
      const candidate = { kind, value, exposedHours, exposedOnsets, otherHours, otherOnsets };
      // 差がはっきりしないときに出す根拠は、いちばん小さい候補の値の数にする
      fallback ??= { ...candidate, value: null };
      if (exposedHours === 0 || exposedOnsets < MIN_EXPOSED_ONSETS) continue;
      const exposedRate = exposedOnsets / exposedHours;
      const otherRate = otherHours === 0 ? 0 : otherOnsets / otherHours;
      if (exposedRate >= MIN_RATE_RATIO * otherRate) return candidate;
    }
    return fallback ?? { kind, value: null, exposedHours: 0, exposedOnsets: 0, otherHours: 0, otherOnsets: 0 };
  });
}
