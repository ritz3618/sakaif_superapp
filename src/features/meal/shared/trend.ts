/**
 * 体重とグラフの画面の、期間と区切り(2026-12-10)。
 * - 期間: 1週間・1か月・3か月・6か月は1日ずつ、1年は1週ずつ(52週)、3年は1か月ずつ(36か月)の棒・点にする
 *   (1年・3年を1日ずつにすると、棒が細すぎて読めないため)。期間は「1画面に何区切り出すか」(拡大の度合い)。
 * - グラフは、いちばん古い記録から今日までの区切りを1本につなげて、横にスクロールして見る(地続き。ユーザー指定 2026-12-10)。
 *   区切りの位置は今日を右端にそろえる(1週ずつは今日で終わる7日、1か月ずつは暦の月)。
 * - まとめ方: 摂取カロリーは記録のある日の平均、体重はその日いちばん早い時刻の値の平均、歩数は届いた日の平均。
 *   今日は途中なので、今日を含む区切りは「途中」として薄く描き、平均には今日を入れない。
 */
import { addDays, dayNumber } from "./analysis";
import type { TrendDay } from "./types";

export type TrendPeriodId = "1w" | "1m" | "3m" | "6m" | "1y" | "3y";

export interface TrendPeriod {
  id: TrendPeriodId;
  label: string;
  unit: "day" | "week" | "month";
  /** 1ページの区切りの数 */
  count: number;
}

export const TREND_PERIODS: readonly TrendPeriod[] = [
  { id: "1w", label: "1週間", unit: "day", count: 7 },
  { id: "1m", label: "1か月", unit: "day", count: 30 },
  { id: "3m", label: "3か月", unit: "day", count: 90 },
  { id: "6m", label: "6か月", unit: "day", count: 180 },
  { id: "1y", label: "1年", unit: "week", count: 52 },
  { id: "3y", label: "3年", unit: "month", count: 36 },
];

export const DEFAULT_TREND_PERIOD: TrendPeriodId = "1m";

/** サーバーが1回に返す日数の上限(3年分 = 36か月 ≦ 1,096日) */
export const TREND_MAX_DAYS = 1100;

export function trendPeriod(id: string | null): TrendPeriod {
  return TREND_PERIODS.find((p) => p.id === id) ?? TREND_PERIODS.find((p) => p.id === DEFAULT_TREND_PERIOD)!;
}

export interface TrendBucket {
  from: string;
  to: string;
  label: string;
}

const monthStart = (date: string, shift: number): string => {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7)) - 1 + shift;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  return `${yy}-${String(mm + 1).padStart(2, "0")}-01`;
};

const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

/** つなげるグラフの区切りの数の上限(1日ずつで約5年半) */
export const TIMELINE_MAX_BUCKETS = 2000;

/**
 * いちばん古い記録(earliest)から今日までの区切り。古い順。少なくとも1画面分(period.count)は出す。
 * 区切りの位置は、期間の中で今日を右端にそろえる(どこまでスクロールしても、同じ位置で区切る)。
 */
export function timelineBuckets(period: TrendPeriod, today: string, earliest: string | null): TrendBucket[] {
  const fits = (b: TrendBucket, n: number) => n < period.count || (n < TIMELINE_MAX_BUCKETS && earliest !== null && b.to >= earliest);
  const out: TrendBucket[] = [];
  if (period.unit === "month") {
    for (let i = 0; ; i++) {
      const from = monthStart(today, -i);
      const end = addDays(monthStart(from, 1), -1);
      const b = { from, to: end > today ? today : end, label: `${from.slice(2, 4)}/${Number(from.slice(5, 7))}` };
      if (!fits(b, i)) break;
      out.push(b);
    }
  } else {
    const size = period.unit === "week" ? 7 : 1;
    for (let i = 0; ; i++) {
      const to = addDays(today, -i * size);
      const from = addDays(to, -(size - 1));
      const b = { from, to, label: md(from) };
      if (!fits(b, i)) break;
      out.push(b);
    }
  }
  return out.reverse();
}

/** 日付の目盛りを何区切りおきに出すか(右端の今日から数える) */
export function tickStep(period: TrendPeriod): number {
  switch (period.id) {
    case "1w":
      return 1;
    case "1m":
      return 7;
    case "3m":
      return 14;
    case "6m":
      return 30;
    case "1y":
      return 8;
    case "3y":
      return 6;
  }
}

/** 読み込みの単位(サーバーが1回に返す日数)。0 が今日までの TREND_MAX_DAYS 日、1 がその前 */
export function chunkRange(today: string, chunk: number): { from: string; to: string } {
  const to = addDays(today, -chunk * TREND_MAX_DAYS);
  return { from: addDays(to, -(TREND_MAX_DAYS - 1)), to };
}

/** from〜to の日を含む読み込みの単位 */
export function chunksFor(today: string, from: string, to: string): number[] {
  const index = (date: string) => Math.max(0, Math.floor((dayNumber(today) - dayNumber(date)) / TREND_MAX_DAYS));
  const out: number[] = [];
  for (let c = index(to < today ? to : today); c <= index(from); c++) out.push(c);
  return out;
}

/** 日ごとの値(日付 → 値)から、1つの区切りの値を出す */
export function bucketPoint(byDate: ReadonlyMap<string, TrendDay>, bucket: TrendBucket, today: string): TrendPoint {
  const inside: TrendDay[] = [];
  for (let d = bucket.from; d <= bucket.to; d = addDays(d, 1)) {
    const day = byDate.get(d);
    if (day) inside.push(day);
  }
  return bucketize(inside, [bucket], today)[0]!;
}

export interface TrendPoint {
  kcal: number | null;
  /** 摂取カロリーの元になった日数(1日ずつのときは記録の件数) */
  entries: number;
  /** 1日ずつのとき: ヘルスケアから取り込んだ合計の日 */
  imported: boolean;
  weight: number | null;
  steps: number | null;
  /** 今日を含む(途中) */
  partial: boolean;
}

const avg = (values: number[]) => (values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length);

/** 日ごとの値を、区切りごとにまとめる */
export function bucketize(days: readonly TrendDay[], buckets: readonly TrendBucket[], today: string): TrendPoint[] {
  return buckets.map((b) => {
    const inside = days.filter((d) => d.date >= b.from && d.date <= b.to);
    const partial = b.from <= today && today <= b.to;
    if (b.from === b.to) {
      const d = inside[0];
      return { kcal: d?.kcal ?? null, entries: d?.entries ?? 0, imported: d?.imported ?? false, weight: d?.weight ?? null, steps: d?.steps ?? null, partial };
    }
    // 何日かをまとめるときは、途中の今日を平均に入れない(体重は朝の値なので入れる)
    const done = inside.filter((d) => d.date !== today);
    const kcalDays = done.flatMap((d) => (d.kcal !== null ? [d.kcal] : []));
    const kcal = avg(kcalDays);
    const weight = avg(inside.flatMap((d) => (d.weight !== null ? [d.weight] : [])));
    const steps = avg(done.flatMap((d) => (d.steps !== null ? [d.steps] : [])));
    return {
      kcal: kcal === null ? null : Math.round(kcal),
      entries: kcalDays.length,
      imported: false,
      weight: weight === null ? null : Math.round(weight * 100) / 100,
      steps: steps === null ? null : Math.round(steps),
      partial,
    };
  });
}

export interface TrendSummary {
  kcalAvg: number | null;
  kcalDays: number;
  stepsAvg: number | null;
  stepsDays: number;
  /** 範囲の中の、最初と最後の体重の差 */
  weightChange: { kg: number; from: string; to: string } | null;
}

/** 見えている範囲のまとめ(グラフの上の3つの数)。平均に今日は入れない */
export function summarize(days: readonly TrendDay[], from: string, to: string, today: string): TrendSummary {
  const inside = days.filter((d) => d.date >= from && d.date <= to);
  const done = inside.filter((d) => d.date !== today);
  const kcal = done.flatMap((d) => (d.kcal !== null ? [d.kcal] : []));
  const steps = done.flatMap((d) => (d.steps !== null ? [d.steps] : []));
  const weighed = inside.filter((d) => d.weight !== null);
  const first = weighed[0];
  const last = weighed.at(-1);
  return {
    kcalAvg: kcal.length === 0 ? null : Math.round(avg(kcal)!),
    kcalDays: kcal.length,
    stepsAvg: steps.length === 0 ? null : Math.round(avg(steps)!),
    stepsDays: steps.length,
    weightChange:
      first && last && first !== last ? { kg: Math.round((last.weight! - first.weight!) * 10) / 10, from: first.date, to: last.date } : null,
  };
}
