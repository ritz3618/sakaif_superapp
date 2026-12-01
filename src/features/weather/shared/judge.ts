/**
 * 気圧の変化の判定(サーバーと画面の両方で使う。純粋な計算だけを置く)。
 *
 * 判定の決まり(引き継ぎメモ 10-2、10-5d):
 * - 3時間の変化が主軸。下降は「やや注意・注意・警戒」、上昇は「上昇注意」の1段階。
 * - 6時間で一定以上(初期値 5hPa)下がったら、3時間の変化にかかわらず「警戒」に引き上げる。
 *   6時間で同じだけ上がったときは「上昇注意」にする(上昇は1段階のため。Claude の判断)。
 * - 低い気圧(初期値 1005hPa 未満)は、段階に混ぜず、別の印にする。
 * - 時刻 t の変化は「t の値 − 3時間前の値」。細かい予報と粗い予報の境目をまたぐ変化は計算しない
 *   (モデルが違うと値に段差が出て、急な変化と見誤るため)。
 */
import type { Band, HourJudgement, HourPoint, LearnedThresholds, Level, Thresholds } from "./types";

export const HOUR_MS = 60 * 60 * 1000;

/** 判定の基準の初期値(10-2 で決めた値) */
export const DEFAULT_THRESHOLDS: Thresholds = {
  dropSlight: 1,
  dropModerate: 2,
  dropSevere: 3,
  rise: 1.5,
  drop6hSevere: 5,
  lowPressure: 1005,
};

export const LEVEL_LABEL: Record<Exclude<Level, "none">, string> = {
  slight: "やや注意",
  moderate: "注意",
  severe: "警戒",
  rise: "上昇注意",
};

/** 段階の強さ(まとめるときに、強いほうを選ぶ) */
export const LEVEL_RANK: Record<Level, number> = { none: 0, rise: 1, slight: 2, moderate: 3, severe: 4 };

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * 記録からの基準を反映した、本人の判定の基準。
 * 記録から出した値は「注意」の段階にあて、やや注意はその半分、警戒は1.5倍にする
 * (初期値の 1・2・3hPa と同じ比率。Claude の判断)。
 */
export function effectiveThresholds(base: Thresholds, learned: LearnedThresholds | null, useLearned: boolean): Thresholds {
  if (!useLearned || !learned) return base;
  const result = { ...base };
  if (learned.drop !== null) {
    result.dropSlight = round1(learned.drop / 2);
    result.dropModerate = round1(learned.drop);
    result.dropSevere = round1(learned.drop * 1.5);
  }
  if (learned.rise !== null) result.rise = round1(learned.rise);
  return result;
}

/** 3時間・6時間の変化から段階を決める */
export function levelOf(change3h: number | null, change6h: number | null, t: Thresholds): Level {
  const drop3 = change3h === null ? 0 : -change3h;
  const drop6 = change6h === null ? 0 : -change6h;
  // 判定は 0.1hPa 単位(表示と同じ丸め)で行う
  const ge = (value: number, limit: number) => round1(value) >= limit - 1e-9;
  if ((change3h !== null && ge(drop3, t.dropSevere)) || (change6h !== null && ge(drop6, t.drop6hSevere))) return "severe";
  if (change3h !== null && ge(drop3, t.dropModerate)) return "moderate";
  if (change3h !== null && ge(drop3, t.dropSlight)) return "slight";
  if ((change3h !== null && ge(change3h, t.rise)) || (change6h !== null && ge(change6h, t.drop6hSevere))) return "rise";
  return "none";
}

function indexByTime(points: readonly HourPoint[]): Map<number, HourPoint> {
  return new Map(points.map((p) => [p.at, p]));
}

function changeOver(map: Map<number, HourPoint>, point: HourPoint, hours: number): number | null {
  const before = map.get(point.at - hours * HOUR_MS);
  if (!before || before.pressure === null || point.pressure === null) return null;
  if (before.resolution !== point.resolution) return null;
  return round1(point.pressure - before.pressure);
}

/** 1時間ごとに、変化量と段階を出す(points は時刻の順に並んでいる前提) */
export function judgeHours(points: readonly HourPoint[], t: Thresholds): HourJudgement[] {
  const map = indexByTime(points);
  return points.map((p) => {
    const change3h = changeOver(map, p, 3);
    const change6h = changeOver(map, p, 6);
    return {
      at: p.at,
      change3h,
      change6h,
      level: levelOf(change3h, change6h, t),
      low: p.pressure !== null && p.pressure < t.lowPressure,
    };
  });
}

/**
 * 判定のある時間が続くところを、1つの帯にまとめる(下降と上昇は別の帯)。
 * 帯の段階は、その中でいちばん強い段階にする(「やや注意→注意→警戒→注意」と続く下降は、1つの「警戒」の帯)。
 * 時刻 t の判定は「t−1時〜t時」の帯として扱う(t の変化は t までの3時間に起きたものなので、帯は t で終わる)。
 */
export function toBands(judgements: readonly HourJudgement[], points: readonly HourPoint[]): Band[] {
  const resolution = indexByTime(points);
  const bands: Band[] = [];
  const direction = (level: Level) => (level === "rise" ? "rise" : "drop");
  for (const j of judgements) {
    if (j.level === "none") continue;
    const from = j.at - HOUR_MS;
    const rough = resolution.get(j.at)?.resolution === "coarse";
    const change = (j.change3h ?? j.change6h ?? 0) as number;
    const last = bands[bands.length - 1];
    if (last && direction(last.level) === direction(j.level) && last.to === from) {
      last.to = j.at;
      if (LEVEL_RANK[j.level] > LEVEL_RANK[last.level]) last.level = j.level;
      if (Math.abs(change) > Math.abs(last.change)) last.change = change;
      last.rough = last.rough && rough;
    } else {
      bands.push({ level: j.level, from, to: j.at, change, rough });
    }
  }
  return bands;
}

/**
 * 粗い予報(4日目以降)は、日本時間の6時間ごと(0・6・12・18時から)にまとめ、いちばん強い段階を目安として出す。
 * 戻り値は、段階のある区切りだけ。続いている区切りは1つにまとめる。
 */
export function sixHourBlocks(judgements: readonly HourJudgement[]): Band[] {
  const JST = 9 * HOUR_MS;
  const blocks = new Map<number, Band>();
  for (const j of judgements) {
    if (j.level === "none") continue;
    const hourStart = j.at - HOUR_MS;
    const start = Math.floor((hourStart + JST) / (6 * HOUR_MS)) * 6 * HOUR_MS - JST;
    const change = (j.change3h ?? j.change6h ?? 0) as number;
    const current = blocks.get(start);
    if (!current || LEVEL_RANK[j.level] > LEVEL_RANK[current.level]) {
      blocks.set(start, { level: j.level, from: start, to: start + 6 * HOUR_MS, change, rough: true });
    } else if (current.level === j.level && Math.abs(change) > Math.abs(current.change)) {
      current.change = change;
    }
  }
  // 続いている区切りは、細かい予報の帯と同じように1つにまとめる(下降と上昇は別。段階は強いほう)
  const merged: Band[] = [];
  for (const block of [...blocks.values()].sort((a, b) => a.from - b.from)) {
    const last = merged[merged.length - 1];
    if (last && last.to === block.from && (last.level === "rise") === (block.level === "rise")) {
      last.to = block.to;
      if (LEVEL_RANK[block.level] > LEVEL_RANK[last.level]) last.level = block.level;
      if (Math.abs(block.change) > Math.abs(last.change)) last.change = block.change;
    } else {
      merged.push({ ...block });
    }
  }
  return merged;
}

/** 時刻 at の気圧(1時間ごとの値を直線でつなぐ)。前後の値が無ければ null */
export function pressureAt(points: readonly HourPoint[], at: number): number | null {
  const base = Math.floor(at / HOUR_MS) * HOUR_MS;
  const map = indexByTime(points);
  const a = map.get(base)?.pressure ?? null;
  if (at === base) return a;
  const b = map.get(base + HOUR_MS)?.pressure ?? null;
  if (a === null || b === null) return a ?? b;
  return a + ((b - a) * (at - base)) / HOUR_MS;
}

/** 記録したときの、気圧と変化量(症状の記録に一緒に保存する) */
export function snapshotAt(
  points: readonly HourPoint[],
  at: number,
): { pressure: number | null; change3h: number | null; change6h: number | null } {
  const now = pressureAt(points, at);
  const before3 = pressureAt(points, at - 3 * HOUR_MS);
  const before6 = pressureAt(points, at - 6 * HOUR_MS);
  return {
    pressure: now === null ? null : round1(now),
    change3h: now === null || before3 === null ? null : round1(now - before3),
    change6h: now === null || before6 === null ? null : round1(now - before6),
  };
}

/** 変化量の表示(+1.2 / −2.4 / ±0.0) */
export function formatChange(value: number | null): string {
  if (value === null) return "—";
  const v = round1(value);
  if (v === 0) return "±0.0";
  return `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}`;
}
