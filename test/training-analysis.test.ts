/**
 * 筋トレ記録の分析と指標・フィジーク向けの計算(段階6・7。2026-12-17)のテスト。架空のデータだけを使う。
 */
import { describe, expect, it } from "vitest";
import {
  bodyMeters,
  cutStartOn,
  daysUntil,
  fujiLabel,
  inferTone,
  liftDistanceM,
  phaseOn,
  saburoLabel,
  scatterPoints,
  strengthDrops,
  toneOf,
  trendSlope,
  type AnalysisSet,
} from "../src/features/training/shared/analysis";
import { DEFAULT_CATALOG } from "../src/features/training/shared/catalog";

const find = (id: string) => DEFAULT_CATALOG.find(id);
const set = (date: string, exerciseId: string, weight: number, reps: number, rir: number | null = null): AnalysisSet => ({ date, exerciseId, weight, reps, bodyKg: null, rir });
/** 体重を毎日 kg から perDay ずつ変える */
const weights = (from: string, days: number, kg: number, perDay: number) =>
  Array.from({ length: days }, (_, i) => ({ date: new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10), kg: kg + perDay * i }));

describe("さぶろーと富士山", () => {
  it("さぶろー何頭分", () => {
    expect(saburoLabel(7310, 10)).toBe("さぶろー 731頭分");
    expect(saburoLabel(45, 10)).toBe("さぶろー 4.5頭分");
  });

  it("動く距離と、体を何m持ち上げたか・富士山", () => {
    expect(liftDistanceM(find("barbell_squat")!)).toBe(0.6);
    expect(liftDistanceM(find("lat_pulldown")!)).toBe(0.5);
    expect(liftDistanceM(find("plank")!)).toBe(0);
    expect(liftDistanceM({ id: "u_1", part: "c:legs:ケーブル", method: "weight" })).toBe(0.5);
    // 6000kg × 0.6m ÷ 72kg = 50m
    expect(bodyMeters([{ load: 6000, distanceM: 0.6 }], 72)).toBeCloseTo(50);
    expect(bodyMeters([{ load: 6000, distanceM: 0.6 }], null)).toBeNull();
    expect(fujiLabel(320)).toBe("富士山の1合目まであと58m");
    expect(fujiLabel(1600)).toBe("富士山の4合目");
    expect(fujiLabel(3776 * 2 + 2700)).toBe("富士山 2回と7合目");
    expect(fujiLabel(3776)).toBe("富士山 1回");
  });
});

describe("期分け", () => {
  const phases = [
    { start: "2026-09-01", kind: "bulk" as const },
    { start: "2026-12-01", kind: "cut" as const },
  ];
  it("その日の期・体重からの推定・色分け", () => {
    expect(phaseOn(phases, "2026-08-31")).toBeNull();
    expect(phaseOn(phases, "2026-12-17")).toEqual({ start: "2026-12-01", kind: "cut" });
    // 72kg から1日 0.05kg 減る(週に約 0.49%)
    expect(inferTone(weights("2026-11-01", 28, 72, -0.05))).toBe("cut");
    expect(inferTone(weights("2026-11-01", 28, 72, 0.02))).toBe("bulk");
    expect(inferTone(weights("2026-11-01", 28, 72, 0))).toBe("maintain");
    expect(inferTone(weights("2026-11-01", 3, 72, -0.05))).toBeNull();
    expect(toneOf(phases, [], "2026-12-01", "2026-12-29")).toEqual({ tone: "cut", inferred: false });
    expect(toneOf([], weights("2026-11-01", 28, 72, -0.05), "2026-11-01", "2026-11-29")).toEqual({ tone: "cut", inferred: true });
  });

  it("減量の始まり: 期分けがあればその日、無ければ体重が減っていれば4週前", () => {
    expect(cutStartOn(phases, [], "2026-12-17")).toEqual({ start: "2026-12-01", inferred: false });
    expect(cutStartOn([{ start: "2026-12-01", kind: "bulk" }], weights("2026-11-20", 28, 72, -0.05), "2026-12-17")).toBeNull();
    expect(cutStartOn([], weights("2026-11-20", 28, 72, -0.05), "2026-12-17")).toEqual({ start: "2026-11-20", inferred: true });
    expect(daysUntil("2026-12-17", "2027-03-01")).toBe(74);
    expect(daysUntil("2026-12-17", "2026-12-01")).toBeNull();
  });
});

describe("4週ごとの散布図と筋力低下", () => {
  it("4週ごとのやり方と、次の4週の伸び。RIR 3以上は数えない", () => {
    // 今日 2026-12-17(木)→ 今週の日曜 12/13 で区切る。12/13 より前の 4週: 11/15〜12/12、その前 10/18〜11/14
    const sets = [
      set("2026-10-20", "bench_press", 80, 8),
      set("2026-10-20", "bench_press", 80, 8, 3),
      set("2026-10-27", "bench_press", 80, 8),
      set("2026-11-20", "bench_press", 84, 8),
      set("2026-12-14", "bench_press", 90, 8), // 今週は入れない
    ];
    const pts = scatterPoints(find, sets, "2026-12-17", [], []);
    expect(pts).toHaveLength(1);
    expect(pts[0]).toMatchObject({ exerciseId: "bench_press", start: "2026-10-18", weeklySets: 0.5, avgReps: 8, daysPerWeek: 0.5 });
    expect(pts[0]!.growth).toBeCloseTo(5);
    expect(trendSlope([1, 2, 3, 4, 5, 6].map((x) => ({ x, y: 2 * x + 1 })))).toBeCloseTo(2);
    expect(trendSlope([{ x: 1, y: 1 }])).toBeNull();
  });

  it("減量前の4週より、直近2週の推定1RM が5%以上落ちた種目", () => {
    const sets = [set("2026-11-20", "bench_press", 100, 5), set("2026-12-15", "bench_press", 94, 5), set("2026-11-20", "lat_pulldown", 70, 10), set("2026-12-15", "lat_pulldown", 68, 10)];
    const drops = strengthDrops(find, sets, "2026-12-01", "2026-12-17");
    expect(drops.map((d) => [d.exerciseId, Math.round(d.pct)])).toEqual([["bench_press", -6]]);
  });
});
