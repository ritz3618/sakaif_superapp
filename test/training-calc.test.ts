/**
 * 筋トレ記録: 種目の一覧と、負荷量・部位ごとのセット数・トレーニング時間の計算のテスト(2026-12-15)。
 * 架空のデータだけを使う。
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHOWN,
  DEFAULT_TIMER_BUTTONS,
  EXERCISES,
  findBuiltinExercise as findExercise,
  MAJOR_PARTS,
  parsePartKey,
  partLabel,
  DEFAULT_TARGETS,
  parseTargetOverrides,
  SHOWN_MAX_PER_PART,
  SUB_PARTS,
} from "../src/features/training/shared/exercises";
import { ALL_MAJORS, buildCatalog, DEFAULT_CATALOG, EMPTY_CATALOG_DATA, chargeLabel, daysAgoLabel, resolveTargets, groupBySubPart, partCharges, partRecency, toggleShown, weeklySeries } from "../src/features/training/shared/catalog";
import {
  dayEnergy,
  estimate1RM,
  exerciseMets,
  liftedWeight,
  setLoad,
  setsByPart,
  oneRmTrend,
  weightForReps,
  winProgress,
  winTarget,
  trainingDateFor,
  trainingMinutes,
  trainingSessions,
  trainingSpan,
  liveTrainingMinutes,
} from "../src/features/training/shared/calc";
import { importChunks, parseImportFile } from "../src/features/training/shared/import";

const MIN = 60_000;
const T0 = Date.parse("2026-12-15T19:00:00+09:00");

describe("種目の一覧", () => {
  it("ID が重ならず、部位・休憩・係数が決まりどおり", () => {
    const ids = new Set(EXERCISES.map((e) => e.id));
    expect(ids.size).toBe(EXERCISES.length);
    const parts = new Set(SUB_PARTS.map((p) => p.id));
    for (const e of EXERCISES) {
      expect(parts.has(e.part)).toBe(true);
      expect(e.id.startsWith("u_")).toBe(false);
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

  it("部位は上の6つ。上の部位ごとに、名前の無い「部位全体」の項目がある", () => {
    expect(MAJOR_PARTS.map((p) => p.label)).toEqual(["胸", "背中", "脚", "肩", "腕", "腹筋"]);
    for (const m of MAJOR_PARTS) {
      const common = SUB_PARTS.find((p) => p.id === m.id)!;
      expect(common.major).toBe(m.id);
      expect(common.label).toBe("");
    }
    expect(SUB_PARTS.filter((p) => p.major === "shoulders").map((p) => p.label)).toEqual(["", "前", "横", "後ろ"]);
    expect(partLabel("shoulder_side")).toBe("肩・横");
    expect(partLabel("shoulders")).toBe("肩");
  });

  it("標準で出す種目は、一覧にあり、上の部位ごとに上限以内", () => {
    for (const id of DEFAULT_SHOWN) expect(findExercise(id)).toBeDefined();
    for (const m of MAJOR_PARTS) expect(DEFAULT_CATALOG.shownOf(m.id).length).toBeLessThanOrEqual(SHOWN_MAX_PER_PART);
    expect(DEFAULT_CATALOG.shownOf("arms").map((e) => e.id)).toEqual([
      "one_hand_preacher_curl",
      "preacher_curl",
      "dumbbell_curl",
      "cable_curl",
      "lying_triceps_extension",
    ]);
  });

  it("目標のある部位には、その部位の種目がある", () => {
    for (const key of Object.keys(DEFAULT_TARGETS.values)) {
      expect(EXERCISES.some((e) => e.part === key || parsePartKey(e.part)!.major === key)).toBe(true);
    }
  });
});

describe("部位のキー", () => {
  it("決まっている部位、本人が足した部位、誤った形", () => {
    expect(parsePartKey("chest_upper")).toEqual({ id: "chest_upper", major: "chest", label: "上部" });
    expect(parsePartKey("c:legs:内もも")).toEqual({ id: "c:legs:内もも", major: "legs", label: "内もも" });
    // 決まっている部位と同じ名前なら、決まっている部位にそろえる
    expect(parsePartKey("c:shoulders:横")?.id).toBe("shoulder_side");
    expect(parsePartKey("c:neck:首")).toBeNull();
    expect(parsePartKey("c:legs: 内もも")).toBeNull();
    expect(parsePartKey("c:legs:" + "あ".repeat(21))).toBeNull();
    expect(parsePartKey("c:legs:a\nb")).toBeNull();
    expect(parsePartKey("unknown")).toBeNull();
  });
});

describe("本人の種目の一覧", () => {
  it("部位の変更・足した種目・足した下の部位", () => {
    const cat = buildCatalog({
      custom: [{ id: "u_1", name: "アダクション", part: "c:legs:内もも", method: "weight", bodyFactor: null }],
      overrides: { barbell_squat: "legs_glutes", bench_press: "c:chest:bogus:" },
      grouped: [],
    });
    expect(cat.find("barbell_squat")!.part).toBe("legs_glutes");
    expect(cat.defaultPart("barbell_squat")).toBe("legs_quads");
    expect(cat.find("u_1")).toMatchObject({ name: "アダクション", custom: true, restSeconds: 90 });
    expect(cat.subParts("legs").map((p) => p.label)).toEqual(["", "前もも", "もも裏", "お尻", "ふくらはぎ", "内もも"]);
    // 足した種目は標準で出す。並びは下の部位の順
    expect(cat.shownOf("legs").map((e) => e.id)).toEqual(["barbell_squat", "leg_extension", "leg_curl", "u_1"]);
    const legs = cat.exercisesOf("legs").map((e) => e.id);
    expect(legs.indexOf("leg_extension")).toBeLessThan(legs.indexOf("leg_curl"));
    expect(legs.at(-1)).toBe("u_1");
  });

  it("部位を変えた種目は、変えた先の上の部位に出る", () => {
    const cat = buildCatalog({ ...EMPTY_CATALOG_DATA, overrides: { deadlift: "legs_hamstrings" } });
    expect(cat.exercisesOf("legs").some((e) => e.id === "deadlift")).toBe(true);
    expect(cat.exercisesOf("back").some((e) => e.id === "deadlift")).toBe(false);
  });

  it("下の部位で区切る: 種目はすべて出して、下の部位の順に分ける", () => {
    const cat = buildCatalog({
      ...EMPTY_CATALOG_DATA,
      grouped: ["shoulders"],
      custom: [{ id: "u_1", name: "Yレイズ", part: "c:shoulders:上", method: "dumbbell", bodyFactor: null }],
    });
    expect(ALL_MAJORS).toEqual(["chest", "back", "legs", "shoulders", "arms", "abs"]);
    expect(cat.isGrouped("shoulders")).toBe(true);
    expect(cat.isGrouped("chest")).toBe(false);
    const groups = groupBySubPart(cat, "shoulders", cat.exercisesOf("shoulders"));
    expect(groups.map((g) => g.part.label)).toEqual(["前", "横", "後ろ", "上"]);
    expect(groups.flatMap((g) => g.exercises)).toHaveLength(cat.exercisesOf("shoulders").length);
    // 種目の無い下の部位は出さない。部位全体の種目は見出しなしで先頭
    const back = groupBySubPart(cat, "back", cat.exercisesOf("back"));
    expect(back[0]!.part.label).toBe("");
    expect(back.every((g) => g.exercises.length > 0)).toBe(true);
  });
});

describe("負荷量", () => {
  it("記録の仕方ごとの計算(片側の種目も2倍しない。今のアプリと同じ)", () => {
    expect(setLoad({ method: "weight", weight: 60, reps: 10 })).toBe(600);
    expect(setLoad({ method: "dumbbell", weight: 40, reps: 10 })).toBe(400);
    expect(setLoad({ method: "unilateral", weight: 20, reps: 12 })).toBe(240);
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
    expect(setLoad({ method: split.method, weight: 10, reps: 10, bodyKg: 70, bodyFactor: split.bodyFactor })).toBeCloseTo((70 * 0.89 + 10) * 10);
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

  it("今日の勝ち条件: 前回超えは同じ重さで1回多く、自己ベスト更新は要る回数と重さ", () => {
    const bench = { method: "weight" as const };
    const last = [
      { weight: 60, reps: 10, bodyKg: null },
      { weight: 70.5, reps: 12, bodyKg: null }, // 1RM 91.65(いちばん)
      { weight: 70.5, reps: 9, bodyKg: null },
    ];
    // 自己ベストなし
    const t0 = winTarget(bench, last, null)!;
    expect(t0.top).toEqual({ weight: 70.5, reps: 12, oneRm: expect.closeTo(91.65, 2) });
    expect(t0.beatLastReps).toBe(13);
    expect(t0.beatBestReps).toBeNull();
    expect(t0.beatBestWeight).toBeNull();
    // 自己ベスト 95: 70.5kg なら 14回要る(70.5 × 1.35 = 95.175)。12回を超えるので、回数ではなく重さを上げる
    const t1 = winTarget(bench, last, 95)!;
    expect(t1.beatBestReps).toBeNull();
    // 12回で 95 を超える重さ: 95 / 1.3 = 73.08… → 75kg(バーベル・マシンは 2.5kg 刻みに切り上げ)
    expect(t1.beatBestWeight).toBe(75);
    const t2 = winTarget(bench, last, 92)!;
    expect(t2.beatBestReps).toBeNull(); // 70.5kg で 92 を超えるのは 13回
    const t2b = winTarget(bench, last, 91)!;
    expect(t2b.beatBestReps).toBe(12); // 91.65 > 91
    const t3 = winTarget(bench, [{ weight: 80, reps: 8, bodyKg: null }], 90)!;
    // 80kg: 9回で 98、…、5回で 90 ちょうど(超えない)、6回で 92
    expect(t3.beatBestReps).toBe(6);
    // ちょうど刻みの重さで並ぶときは、もう一刻み上げる(90 / 1.2 = 75 → 75 は 90 ちょうどなので 77.5)
    expect(t3.beatBestWeight).toBe(77.5);
    // ダンベル(両手の合計)は 2kg 刻み: 90 / 1.2 = 75 → 76
    expect(winTarget({ method: "dumbbell" }, [{ weight: 60, reps: 8, bodyKg: null }], 90)!.beatBestWeight).toBe(76);
    // 回数の無いセットだけなら、勝ち条件なし
    expect(winTarget(bench, [{ weight: 80, reps: null, bodyKg: null }], 90)).toBeNull();

    // 今日の進み具合
    expect(winProgress(bench, [{ weight: 70.5, reps: 13, bodyKg: null }], t1)).toEqual({ last: true, best: false });
    expect(winProgress(bench, [{ weight: 75, reps: 12, bodyKg: null }], t1)).toEqual({ last: true, best: true });
    expect(winProgress(bench, [{ weight: 70.5, reps: 12, bodyKg: null }], t1)).toEqual({ last: false, best: false });
    expect(winProgress(bench, [{ weight: 70.5, reps: null, bodyKg: null }], t1)).toEqual({ last: false, best: false });
  });

  it("今日の勝ち条件: 自重は体重込みで回数を出し、重さは出さない。時間の種目は秒数 + 1", () => {
    const pullUp = { method: "bodyweight" as const, bodyFactor: 1 };
    const t = winTarget(pullUp, [{ weight: 10, reps: 8, bodyKg: 70 }], 100)!;
    // 80kg × (1 + r/40) > 100 → r = 11(99 は届かず、11回で 102)
    expect(t.beatBestReps).toBe(11);
    expect(t.beatBestWeight).toBeNull();
    const plank = { method: "time" as const };
    const tp = winTarget(plank, [{ weight: null, reps: 60, bodyKg: null }, { weight: null, reps: 45, bodyKg: null }], null)!;
    expect(tp.top.reps).toBe(60);
    expect(tp.beatLastReps).toBe(61);
    expect(winProgress(plank, [{ weight: null, reps: 61, bodyKg: null }], tp).last).toBe(true);
    expect(winProgress(plank, [{ weight: null, reps: 60, bodyKg: null }], tp).last).toBe(false);
  });

  it("標準で出す種目: 選ぶと、その順で出る。足すのは最後。10を超えられない", () => {
    const cat = buildCatalog({ ...EMPTY_CATALOG_DATA, shown: { chest: ["dumbbell_press", "bench_press"] } });
    expect(cat.shownOf("chest").map((e) => e.id)).toEqual(["dumbbell_press", "bench_press"]);
    expect(cat.isShownCustom("chest")).toBe(true);
    expect(cat.isShownCustom("back")).toBe(false);
    expect(toggleShown(cat, "chest", "bench_press")).toEqual(["dumbbell_press"]);
    expect(toggleShown(cat, "chest", "pec_fly_machine")).toEqual(["dumbbell_press", "bench_press", "pec_fly_machine"]);
    // ほかの部位に移した種目は出さない
    const moved = buildCatalog({ ...EMPTY_CATALOG_DATA, overrides: { bench_press: "arms" }, shown: { chest: ["dumbbell_press", "bench_press"] } });
    expect(moved.shownOf("chest").map((e) => e.id)).toEqual(["dumbbell_press"]);
    const ten = DEFAULT_CATALOG.exercisesOf("chest").slice(0, 10).map((e) => e.id);
    const full = buildCatalog({ ...EMPTY_CATALOG_DATA, shown: { chest: ten } });
    const other = DEFAULT_CATALOG.exercisesOf("chest")[10]!.id;
    expect(toggleShown(full, "chest", other)).toBeNull();
    expect(toggleShown(full, "chest", ten[0]!)).toHaveLength(9);
  });

  it("週のセット数のグラフ: すべて・目標のある部位ごと・目標の無い部位", () => {
    const weeks: { sets: Record<string, number> }[] = [{ sets: { bench_press: 4, cable_lateral_raise: 3, dumbbell_lateral_raise: 2, face_pull: 1 } }, { sets: {} }];
    expect(weeklySeries(DEFAULT_CATALOG, weeks, "all")).toEqual([{ key: "all", label: "すべての部位", weeklySets: null, values: [10, 0] }]);
    const shoulders = weeklySeries(DEFAULT_CATALOG, weeks, "shoulders");
    expect(shoulders.map((s) => [s.label, s.weeklySets, s.values])).toEqual([
      ["肩(横)", [12, 16], [5, 0]],
      ["肩(後ろ)", [8, 12], [1, 0]],
    ]);
    expect(weeklySeries(DEFAULT_CATALOG, weeks, "chest")).toMatchObject([{ label: "胸", weeklySets: [10, 14], values: [4, 0] }]);
    expect(chargeLabel({ major: "back", subLabel: "広背筋" })).toBe("背中(広背筋)");
  });

  it("部位の充電メーター: 目標のある部位ごとに、7日間のセット数と最後からの日数・そろそろ", () => {
    const charges = partCharges(
      DEFAULT_CATALOG,
      "2026-12-17",
      { cable_lateral_raise: 6, dumbbell_lateral_raise: 4, bench_press: 3 },
      { cable_lateral_raise: "2026-12-16", dumbbell_lateral_raise: "2026-12-13", bench_press: "2026-12-12", barbell_squat: "2026-12-30" },
    );
    const side = charges.find((c) => c.key === "shoulder_side")!;
    expect(side).toMatchObject({ major: "shoulders", subLabel: "横", sets7: 10, daysSince: 1, intervalDays: 3, due: false });
    const chest = charges.find((c) => c.key === "chest")!;
    // 胸は上の部位全体。12/12 から 5日で、目安の4日を過ぎた
    expect(chest).toMatchObject({ subLabel: null, sets7: 3, daysSince: 5, due: true });
    // その日より後の記録は数えない。記録が無ければ「そろそろ」
    expect(charges.find((c) => c.key === "legs")).toMatchObject({ daysSince: null, due: true, sets7: 0 });
    // 部位を変えた種目は、変えた先で数える
    const moved = partCharges(buildCatalog({ ...EMPTY_CATALOG_DATA, overrides: { bench_press: "shoulder_side" } }), "2026-12-17", { bench_press: 3 }, { bench_press: "2026-12-17" });
    expect(moved.find((c) => c.key === "shoulder_side")).toMatchObject({ sets7: 3, daysSince: 0 });
    expect(moved.find((c) => c.key === "chest")).toMatchObject({ sets7: 0 });
  });

  it("部位の目標: 初期値は PR #92 までの8つ。分け方・出すか・数字を変えられる(PR #93)", () => {
    expect(DEFAULT_CATALOG.targets.map((t) => [t.key, t.intervalDays, ...t.weeklySets])).toEqual([
      ["chest", 4, 10, 14],
      ["back_lats", 3, 12, 16],
      ["legs", 7, 6, 10],
      ["shoulder_side", 3, 12, 16],
      ["shoulder_rear", 3, 8, 12],
      ["biceps", 4, 8, 12],
      ["triceps", 4, 8, 12],
      ["abs", 4, 6, 10],
    ]);
    // 肩は全体だけ、胸は上部・中部(PR #94: 部位ごとに出すかを選ぶ)
    const off = { on: false, intervalDays: 3, weeklySets: [12, 16] as const };
    const cat = buildCatalog({
      ...EMPTY_CATALOG_DATA,
      targets: {
        values: {
          shoulders: { on: true, intervalDays: 2, weeklySets: [20, 30] },
          shoulder_side: off,
          shoulder_rear: off,
          chest: { on: false, intervalDays: 4, weeklySets: [10, 14] },
          chest_upper: { on: true, intervalDays: 4, weeklySets: [6, 10] },
          chest_middle: { on: true, intervalDays: 4, weeklySets: [6, 10] },
        },
      },
    });
    expect(cat.targets.filter((t) => t.major === "shoulders").map((t) => t.key)).toEqual(["shoulders"]);
    expect(cat.targets.filter((t) => t.major === "chest").map((t) => t.key)).toEqual(["chest_upper", "chest_middle"]);
    const charges = partCharges(cat, "2026-12-17", { machine_shoulder_press: 4, cable_lateral_raise: 6 }, { machine_shoulder_press: "2026-12-15", cable_lateral_raise: "2026-12-16" });
    expect(charges.find((c) => c.key === "shoulders")).toMatchObject({ sets7: 10, daysSince: 1, intervalDays: 2, weeklySets: [20, 30], due: false, lastDate: "2026-12-16" });
    expect(weeklySeries(cat, [{ sets: { machine_shoulder_press: 3 } }], "shoulders")).toMatchObject([{ label: "肩", weeklySets: [20, 30], values: [3] }]);
    expect(resolveTargets({ ...DEFAULT_TARGETS, values: { ...DEFAULT_TARGETS.values, abs: { on: false, intervalDays: 4, weeklySets: [6, 10] } } }).some((t) => t.key === "abs")).toBe(false);
  });

  it("部位の目標: PR #93 の形(分け方)で保存したものは、出すかどうかに読み替える", () => {
    const cat = buildCatalog({ ...EMPTY_CATALOG_DATA, targets: { split: { shoulders: false, chest: true } } });
    expect(cat.targets.map((t) => t.key)).toEqual([
      "chest_upper",
      "chest_middle",
      "chest_lower",
      "back_lats",
      "legs",
      "shoulders",
      "biceps",
      "triceps",
      "abs",
    ]);
    // 全体と下の部位を両方出すと、全体は下の部位の種目も数える
    const both = buildCatalog({ ...EMPTY_CATALOG_DATA, targets: { values: { arms: { on: true, intervalDays: 4, weeklySets: [8, 12] } } } });
    const c = partCharges(both, "2026-12-17", { dumbbell_curl: 3, lying_triceps_extension: 2 }, { dumbbell_curl: "2026-12-16", lying_triceps_extension: "2026-12-15" });
    expect(c.filter((x) => x.major === "arms").map((x) => [x.key, x.sets7])).toEqual([
      ["arms", 5],
      ["biceps", 3],
      ["triceps", 2],
    ]);
  });

  it("部位の目標の保存の形を確かめる", () => {
    expect(parseTargetOverrides({ split: { arms: false }, values: { arms: { on: true, intervalDays: 5, weeklySets: [6, 10] } } })).toEqual({
      split: { arms: false },
      values: { arms: { on: true, intervalDays: 5, weeklySets: [6, 10] } },
    });
    expect(parseTargetOverrides({ split: { neck: true } })).toBeNull();
    expect(parseTargetOverrides({ values: { arms: { on: true, intervalDays: 0, weeklySets: [6, 10] } } })).toBeNull();
    expect(parseTargetOverrides({ values: { arms: { on: true, intervalDays: 4, weeklySets: [12, 10] } } })).toBeNull();
    expect(parseTargetOverrides({ values: { arms: { on: true, intervalDays: 4, weeklySets: [6, 61] } } })).toBeNull();
    expect(parseTargetOverrides({ values: { c_x: { on: true, intervalDays: 4, weeklySets: [6, 10] } } })).toBeNull();
    expect(parseTargetOverrides([])).toBeNull();
  });

  it("下の部位ごとの何日前: 肩なら前・横・後ろそれぞれ。その日より後は数えない", () => {
    const r = partRecency(DEFAULT_CATALOG, "shoulders", "2026-12-17", {
      cable_lateral_raise: "2026-12-16",
      rear_delt_fly_machine: "2026-12-14",
      machine_shoulder_press: "2026-12-30",
    });
    const byLabel = Object.fromEntries(r.map((x) => [x.label, x.daysSince]));
    expect(byLabel).toMatchObject({ 横: 1, 後ろ: 3, 前: null });
    expect(r.map((x) => x.label).indexOf("前")).toBeLessThan(r.map((x) => x.label).indexOf("横"));
    expect([daysAgoLabel(null), daysAgoLabel(0), daysAgoLabel(1), daysAgoLabel(5)]).toEqual(["なし", "今日", "昨日", "5日前"]);
  });

  it("推定1RM の推移: 日ごとの最大(12回以下のセットから)、古い順", () => {
    const bench = { method: "weight" as const };
    const trend = oneRmTrend(bench, [
      { date: "2026-12-05", weight: 80, reps: 8, bodyKg: null },
      { date: "2026-12-01", weight: 60, reps: 10, bodyKg: null },
      { date: "2026-12-01", weight: 70, reps: 8, bodyKg: null },
      { date: "2026-12-03", weight: 40, reps: 20, bodyKg: null },
      { date: "2026-12-05", weight: 80, reps: null, bodyKg: null },
    ]);
    expect(trend.map((p) => p.date)).toEqual(["2026-12-01", "2026-12-05"]);
    expect(trend[0]!.oneRm).toBeCloseTo(84);
    expect(trend[1]!.oneRm).toBeCloseTo(96);
  });

  it("RM の早見表は 1RM の逆(1回は 1RM そのもの)", () => {
    expect(weightForReps(100, 1)).toBe(100);
    expect(weightForReps(130, 12)).toBeCloseTo(100);
  });

  it("1回だけのセットは重さそのもの(今のアプリと同じ)", () => {
    expect(estimate1RM(40, 1)).toBe(40);
    expect(estimate1RM(40, 2)).toBeCloseTo(42);
  });
});

describe("部位ごとのセット数", () => {
  it("種目は1つの部位だけに数え、上の部位には下の部位の分をすべて足す", () => {
    const result = setsByPart([
      { part: findExercise("bench_press")!.part, count: 4 },
      { part: findExercise("dumbbell_curl")!.part, count: 3 },
      { part: findExercise("incline_bench_press")!.part, count: 2 },
      { part: "c:chest:内側", count: 1 },
    ]);
    expect(result.sub.get("chest_middle")).toBe(4);
    expect(result.sub.get("chest_upper")).toBe(2);
    expect(result.major.get("chest")).toBe(7);
    expect(result.major.get("arms")).toBe(3);
    expect(result.sub.has("triceps")).toBe(false);
  });
});

describe("メッツと時間(サカミルの消費カロリー用)", () => {
  it("ビッグ3は 5.0、ほかは上の部位ごと(胸・背中・脚 4.0、肩・腕・腹筋 3.5)", () => {
    expect(exerciseMets("bench_press", "chest")).toBe(5);
    expect(exerciseMets("barbell_squat", "legs")).toBe(5);
    // 部位を変えても、ビッグ3は 5.0
    expect(exerciseMets("deadlift", "legs")).toBe(5);
    expect(exerciseMets("lat_pulldown", "back")).toBe(4);
    expect(exerciseMets("pec_fly_machine", "chest")).toBe(4);
    expect(exerciseMets("leg_extension", "legs")).toBe(4);
    expect(exerciseMets("cable_lateral_raise", "shoulders")).toBe(3.5);
    expect(exerciseMets("dumbbell_curl", "arms")).toBe(3.5);
    expect(exerciseMets("crunch", "abs")).toBe(3.5);
    expect(exerciseMets("u_3", null)).toBe(3.5);
  });

  it("時刻の無い過去の記録は、1セット = 40秒 + 休憩(ビッグ3は4分、ほかは120秒)。種目の間の休憩は足さない", () => {
    const sets = [
      ...Array.from({ length: 3 }, () => ({ exerciseId: "bench_press", major: "chest" as const, at: null, restSeconds: null })),
      ...Array.from({ length: 4 }, () => ({ exerciseId: "lat_pulldown", major: "back" as const, at: null, restSeconds: null })),
      ...Array.from({ length: 2 }, () => ({ exerciseId: "dumbbell_curl", major: "arms" as const, at: null, restSeconds: null })),
    ];
    const e = dayEnergy(sets);
    expect(e.minutes).toBeCloseTo((3 * 280 + 4 * 160 + 2 * 160) / 60);
    // 時間で重みをつけた平均
    expect(e.mets).toBeCloseTo((3 * 280 * 5 + 4 * 160 * 4 + 2 * 160 * 3.5) / (3 * 280 + 6 * 160), 2);
  });

  it("時刻のあるセットは時刻から。セットが無ければ 0分・メッツなし", () => {
    const e = dayEnergy([
      { exerciseId: "lat_pulldown", major: "back", at: T0, restSeconds: 90 },
      { exerciseId: "lat_pulldown", major: "back", at: T0 + 3 * MIN, restSeconds: 90 },
    ]);
    expect(e.minutes).toBeCloseTo(4.5);
    expect(e.mets).toBe(4);
    expect(dayEnergy([])).toEqual({ minutes: 0, mets: null });
  });
});

describe("過去の記録の取り込みファイル", () => {
  const known = (id: string) => findExercise(id) !== undefined;
  const file = (days: unknown) => JSON.stringify({ format: "sabu6-training-import", version: 1, days });

  it("日数・セット数・期間と、一覧に無い種目", () => {
    const parsed = parseImportFile(
      file([
        { date: "2025-07-24", exercises: [{ exerciseId: "bench_press", sets: [[60, 10], [60, 8]] }] },
        { date: "2025-07-26", exercises: [{ exerciseId: "pull_up", sets: [[null, 8]] }, { exerciseId: "nope", sets: [[1, 1]] }] },
      ]),
      known,
    );
    expect(parsed).toMatchObject({ sets: 4, from: "2025-07-24", to: "2025-07-26", unknown: ["nope"] });
  });

  it("形の違うファイルは読まない", () => {
    expect(() => parseImportFile("not json", known)).toThrow("JSON");
    expect(() => parseImportFile(JSON.stringify({ days: [] }), known)).toThrow("取り込みファイルではありません");
    expect(() => parseImportFile(file([{ date: "2025-7-1", exercises: [] }]), known)).toThrow("日付");
    expect(() => parseImportFile(file([{ date: "2025-07-01", exercises: [{ exerciseId: "bench_press", sets: [[60, 0]] }] }]), known)).toThrow("セット");
    expect(() => parseImportFile(file([]), known)).toThrow("記録が入っていません");
  });

  it("送る単位は30日か1500セットまで。日の途中では分けない", () => {
    const days = Array.from({ length: 65 }, (_, i) => ({
      date: `2025-01-${String((i % 28) + 1).padStart(2, "0")}`,
      exercises: [{ exerciseId: "bench_press", sets: Array.from({ length: i === 40 ? 1600 : 10 }, () => [60, 10] as [number, number]) }],
    }));
    const chunks = importChunks(days);
    expect(chunks.flat()).toHaveLength(65);
    expect(chunks[0]).toHaveLength(30);
    // 1600セットの日は、それだけで1回
    expect(chunks.some((c) => c.length === 1 && c[0]!.exercises[0]!.sets.length === 1600)).toBe(true);
  });
});

describe("トレーニング時間", () => {
  it("最初から最後の入力まで + 最後のセットのタイマーの秒数", () => {
    const sets = [0, 3, 6, 9].map((m) => ({ at: T0 + m * MIN, restSeconds: 90 }));
    expect(trainingMinutes(sets)).toBeCloseTo(9 + 1.5);
  });

  it("30分以上空いても区切らない。その日の最初の記録から最後の入力 + タイマーの秒数まで(2026-12-31 ユーザー決定)", () => {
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
    // 区切り(trainingSessions)は日付をまたぐ判定のために残すが、時間は区切らない
    expect(trainingMinutes(sets)).toBeCloseTo(55 + 4);
  });

  it("起点は、セットの行を作った時刻(1セット目をこなしている時間も入る。2026-12-31)", () => {
    const sets = [
      { at: T0 + 2 * MIN, restSeconds: 60, createdAt: T0 },
      { at: T0 + 5 * MIN, restSeconds: 60, createdAt: T0 + 1 * MIN },
    ];
    expect(trainingMinutes(sets)).toBeCloseTo(5 + 1);
    expect(trainingSpan(sets)).toEqual({ start: T0, lastAt: T0 + 5 * MIN, end: T0 + 6 * MIN });
    // 作った時刻が無い(古い記録)ときは、回数を入れた時刻
    expect(trainingMinutes([{ at: T0, restSeconds: 60 }, { at: T0 + 3 * MIN, restSeconds: 60 }])).toBeCloseTo(4);
  });

  it("トレーニング中(最後の入力から30分以内)は今まで数え、30分あいたら記録した分で止まる(2026-12-31)", () => {
    expect(liveTrainingMinutes(10, T0, T0 + 8 * MIN, T0 + 20 * MIN)).toBeCloseTo(20);
    // 記録した分(最後のセット + タイマー)より短くはしない
    expect(liveTrainingMinutes(10, T0, T0 + 8 * MIN, T0 + 9 * MIN)).toBe(10);
    expect(liveTrainingMinutes(10, T0, T0 + 8 * MIN, T0 + 38 * MIN)).toBe(10);
    expect(liveTrainingMinutes(0, null, null, T0)).toBe(0);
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

describe("アップとドロップ(PR #96)", () => {
  it("番号はふつうのセットだけ 1, 2, … と数え、アップは UP、ドロップは ↳。ドロップは最初とアップの次にはできない", async () => {
    const { setLabels, canDrop, countsAsSet } = await import("../src/features/training/shared/types");
    const sets = [{ kind: "up" as const }, { kind: null }, { kind: "drop" as const }, { kind: "drop" as const }, { kind: null }];
    expect(setLabels(sets)).toEqual(["UP", "1", "↳", "↳", "2"]);
    expect(sets.map((_, i) => canDrop(sets, i))).toEqual([false, false, true, true, true]);
    expect(sets.filter(countsAsSet)).toHaveLength(2);
  });
});

describe("分析のセット(PR #96)", () => {
  it("散布図と筋力低下には、アップとドロップを入れない", async () => {
    const { workingSets } = await import("../src/features/training/server/physique");
    const row = { date: "2026-12-10", exercise_id: "bench_press", weight: 60, reps: 8, body_kg: null, rir: null, load: 480 };
    const sets = workingSets([
      { ...row, kind: "up" },
      { ...row, kind: null },
      { ...row, kind: "drop" },
    ]);
    expect(sets).toHaveLength(1);
  });
});

describe("推奨セット数(PR #97)", () => {
  // 架空のデータ: 4週ごとに1回のセット数を変え、次の4週の伸びが 4セットのときに大きくなるようにする
  const find = (id: string) => findExercise(id);
  const today = "2026-12-18";
  const blockSets = (start: string, perSession: number, weight: number) => {
    const out = [];
    for (let d = 0; d < 28; d += 7) for (let i = 0; i < perSession; i++) out.push({ date: shift(start, d), exerciseId: "bench_press", weight, reps: 8, bodyKg: null, rir: null });
    return out;
  };
  const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

  // 先週の土曜で終わる4週から前へ、7つの4週。4セットの次の4週は +5kg、3セットの次は +1kg
  const history = async (per: number[], incs?: number[]) => {
    const { sundayOf, shiftDate } = await import("../src/features/training/shared/analysis");
    const end = sundayOf(today);
    const starts = Array.from({ length: 7 }, (_, i) => shiftDate(end, -28 * (7 - i)));
    let w = 80;
    const sets = starts.flatMap((s, i) => {
      const out = blockSets(s, per[i]!, w);
      w += incs ? incs[i]! : per[i] === 4 ? 5 : 1;
      return out;
    });
    return { sets, starts };
  };

  it("時期の差をならした伸びが、いつものセット数より 1%の点以上大きいセット数を勧める。差が小さければ、いつものセット数", async () => {
    const { recommendSets } = await import("../src/features/training/shared/analysis");
    // いつも(直近8週)は 3セット。4セットの時期のほうが伸びた
    const { sets } = await history([4, 3, 4, 3, 4, 3, 3]);
    const rec = recommendSets(find, sets, today, [], []);
    expect(rec).toMatchObject({ basis: "growth", sets: 4, usual: 3 });
    expect(rec.buckets.map((b) => [b.sets, b.blocks])).toEqual([
      [3, 3],
      [4, 3],
    ]);

    // いつもが 4セットで、4セットがいちばん伸びた → いつものセット数(close)
    const { sets: sets2, starts } = await history([3, 4, 3, 4, 3, 4, 4]);
    expect(recommendSets(find, sets2, today, [], [])).toMatchObject({ basis: "close", sets: 4, usual: 4 });

    // 減量期にかかる4週は外す(全部が減量期なら比べられず、いつものセット数)
    const cut = recommendSets(find, sets2, today, [{ start: starts[0]!, kind: "cut" }], []);
    expect(cut.basis).toBe("usual");
    expect(cut.excludedCut).toBe(6);
  });

  it("始めた頃の少ないセット数がよく伸びて見えるだけなら、勧めない(時期の差をならす)", async () => {
    const { recommendSets } = await import("../src/features/training/shared/analysis");
    // 伸びは時期とともに小さくなる(+6, +5, +4, +3, +2, +1kg)。セット数は 2, 2, 2 → 4, 4, 4, 4
    const { sets } = await history([2, 2, 2, 4, 4, 4, 4], [6, 5, 4, 3, 2, 1, 0]);
    const naive = recommendSets(find, sets, today, [], []);
    expect(naive.usual).toBe(4);
    expect(naive.basis).toBe("close");
    expect(naive.sets).toBe(4);
  });

  it("記録が足りなければ、いつものセット数(直近8週の1回あたりの中央値)。記録が無ければ null", async () => {
    const { recommendSets } = await import("../src/features/training/shared/analysis");
    const sets = [...blockSets("2026-11-22", 3, 60), ...blockSets("2026-11-22", 2, 60)];
    const rec = recommendSets(find, sets, today, [], []);
    expect(rec).toMatchObject({ basis: "usual", sets: 5 });
    expect(recommendSets(find, [], today, [], [])).toMatchObject({ basis: null, sets: null });
  });
});
