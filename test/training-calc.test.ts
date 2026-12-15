/**
 * 筋トレ記録: 種目の一覧と、負荷量・部位ごとのセット数・トレーニング時間の計算のテスト(2026-12-15)。
 * 架空のデータだけを使う。
 */
import { describe, expect, it } from "vitest";
import { BODY_PARTS, DEFAULT_SHOWN, DEFAULT_TIMER_BUTTONS, EXERCISES, findExercise, SHOWN_MAX_PER_PART } from "../src/features/training/shared/exercises";
import { estimate1RM, liftedWeight, setLoad, setsByPart, weightForReps, trainingDateFor, trainingMinutes, trainingSessions } from "../src/features/training/shared/calc";

const MIN = 60_000;
const T0 = Date.parse("2026-12-15T19:00:00+09:00");

describe("種目の一覧", () => {
  it("ID が重ならず、部位・休憩・係数が決まりどおり", () => {
    const ids = new Set(EXERCISES.map((e) => e.id));
    expect(ids.size).toBe(EXERCISES.length);
    const parts = new Set(BODY_PARTS.map((p) => p.id));
    for (const e of EXERCISES) {
      expect(parts.has(e.part)).toBe(true);
      expect(DEFAULT_TIMER_BUTTONS as readonly number[]).toContain(e.restSeconds);
      expect(e.reps[0]).toBeLessThanOrEqual(e.reps[1]);
      const isBodyweight = e.method === "bodyweight" || e.method === "bodyweight_unilateral";
      expect(e.bodyFactor !== undefined).toBe(isBodyweight);
      if (e.bodyFactor !== undefined) {
        expect(e.bodyFactor).toBeGreaterThan(0);
        expect(e.bodyFactor).toBeLessThanOrEqual(1);
      }
    }
  });

  it("標準で出す種目は、一覧にあり、その部位の種目で、上限以内", () => {
    for (const [part, ids] of Object.entries(DEFAULT_SHOWN)) {
      expect(ids!.length).toBeLessThanOrEqual(SHOWN_MAX_PER_PART);
      for (const id of ids!) expect(findExercise(id)?.part).toBe(part);
    }
  });

  it("目標のある部位には、主の部位にする種目がある", () => {
    for (const part of BODY_PARTS.filter((p) => p.target)) {
      expect(EXERCISES.some((e) => e.part === part.id)).toBe(true);
    }
  });
});

describe("負荷量", () => {
  it("記録の仕方ごとの計算", () => {
    expect(setLoad({ method: "weight", weight: 60, reps: 10 })).toBe(600);
    expect(setLoad({ method: "dumbbell", weight: 40, reps: 10 })).toBe(400);
    expect(setLoad({ method: "unilateral", weight: 20, reps: 12 })).toBe(480);
    expect(setLoad({ method: "time", weight: null, reps: 60 })).toBe(0);
  });

  it("自重は体重 × 係数 + 加重。体重が分からなければ null", () => {
    const pullUp = findExercise("pull_up")!;
    const base = { method: pullUp.method, reps: 8, bodyFactor: pullUp.bodyFactor };
    expect(setLoad({ ...base, weight: 0, bodyKg: 70 })).toBeCloseTo(70 * 0.95 * 8);
    expect(setLoad({ ...base, weight: 10, bodyKg: 70 })).toBeCloseTo((70 * 0.95 + 10) * 8);
    expect(setLoad({ ...base, weight: 10, bodyKg: null })).toBeNull();
    expect(setLoad({ ...base, weight: null })).toBeNull();

    const split = findExercise("bulgarian_split_squat")!;
    expect(setLoad({ method: split.method, weight: 10, reps: 10, bodyKg: 70, bodyFactor: split.bodyFactor })).toBeCloseTo(
      (70 * 0.89 + 10) * 10 * 2,
    );
  });

  it("1回あたりの重さ(推定1RM用)", () => {
    expect(liftedWeight({ method: "dumbbell", weight: 40, reps: 10 })).toBe(40);
    expect(liftedWeight({ method: "unilateral", weight: 30, reps: 10 })).toBe(30);
    expect(liftedWeight({ method: "bodyweight", weight: 5, reps: 8, bodyKg: 60, bodyFactor: 0.5 })).toBe(35);
    expect(liftedWeight({ method: "bodyweight", weight: 5, reps: 8 })).toBeNull();
    expect(liftedWeight({ method: "time", weight: null, reps: 30 })).toBeNull();
  });
});

describe("推定1RM", () => {
  it("今のアプリ(筋トレMEMO)のスクリーンショットの値と合う", () => {
    const cases: [number, number, number][] = [
      [60, 6, 69.0],
      [145, 9, 177.63],
      [110, 10, 137.5],
      [72.5, 6, 83.38],
      [82, 6, 94.3],
      [54, 13, 71.55],
      [82, 9, 100.45],
      [25, 8, 30.0],
    ];
    for (const [w, r, rm] of cases) expect(estimate1RM(w, r)).toBeCloseTo(rm, 1);
    expect(estimate1RM(0, 10)).toBe(0);
    expect(weightForReps(estimate1RM(100, 8), 8)).toBeCloseTo(100);
  });
});

describe("部位ごとのセット数", () => {
  it("種目は1つの部位だけに数える", () => {
    const result = setsByPart([
      { exercise: findExercise("bench_press")!, count: 4 },
      { exercise: findExercise("dumbbell_curl")!, count: 3 },
      { exercise: findExercise("incline_bench_press")!, count: 2 },
    ]);
    expect(result.get("chest")).toBe(6);
    expect(result.get("biceps")).toBe(3);
    expect(result.has("triceps")).toBe(false);
  });
});

describe("トレーニング時間", () => {
  it("最初から最後の入力まで + 最後のセットのタイマーの秒数", () => {
    const sets = [0, 3, 6, 9].map((m) => ({ at: T0 + m * MIN, restSeconds: 90 }));
    expect(trainingMinutes(sets)).toBeCloseTo(9 + 1.5);
  });

  it("30分以上空いたら別の回。空いた時間は入らない", () => {
    const sets = [
      { at: T0 + 10 * MIN, restSeconds: 60 },
      { at: T0, restSeconds: 120 },
      { at: T0 + 50 * MIN, restSeconds: 120 },
      { at: T0 + 55 * MIN, restSeconds: 240 },
    ];
    const sessions = trainingSessions(sets);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toMatchObject({ start: T0, sets: 2 });
    expect(sessions[0]!.minutes).toBeCloseTo(10 + 1);
    expect(sessions[1]!.minutes).toBeCloseTo(5 + 4);
    expect(trainingMinutes(sets)).toBeCloseTo(20);
  });

  it("ちょうど30分空いたら別の回、29分なら続き", () => {
    expect(trainingSessions([{ at: T0, restSeconds: 60 }, { at: T0 + 30 * MIN, restSeconds: 60 }])).toHaveLength(2);
    expect(trainingSessions([{ at: T0, restSeconds: 60 }, { at: T0 + 29 * MIN, restSeconds: 60 }])).toHaveLength(1);
  });

  it("1セットだけならタイマーの秒数の分。セットが無ければ 0", () => {
    expect(trainingMinutes([{ at: T0, restSeconds: 120 }])).toBe(2);
    expect(trainingMinutes([])).toBe(0);
  });
});

describe("どの日の記録にするか", () => {
  const midnight = Date.parse("2026-12-16T00:00:00+09:00");
  it("日付をまたいでも、30分以内に続けたら最初の日", () => {
    expect(trainingDateFor("2026-12-16", midnight + 10 * MIN, { at: midnight - 5 * MIN, date: "2026-12-15" })).toBe("2026-12-15");
  });
  it("30分以上空いたら今日", () => {
    expect(trainingDateFor("2026-12-16", midnight + 40 * MIN, { at: midnight - 5 * MIN, date: "2026-12-15" })).toBe("2026-12-16");
    expect(trainingDateFor("2026-12-16", midnight + 40 * MIN, null)).toBe("2026-12-16");
  });
});
