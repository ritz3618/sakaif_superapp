/**
 * 食事記録の第二段階(曜日別の目標・チートデイ・切れ食い・推定消費カロリー・基礎代謝・体重予測・週平均・さぶろー)のテスト。
 * 架空のデータを使い、外部には接続しない。
 */
import { describe, expect, it } from "vitest";
import { createCore } from "../src/core/server";
import type { Env } from "../src/core/server/env";
import { features } from "../src/features/registry";
import { featureMigrations } from "../src/features/registry.migrations";
import { featureServers } from "../src/features/registry.server";
import { addDays, ageOn, bmr, estimateTdee, mondayOf, predictWeight, summarizeWeek } from "../src/features/meal/shared/analysis";
import { mealComment, mealSituation, MEAL_COMMENT_LINES, weeklyReviewLines } from "../src/features/meal/shared/comments";
import { applyDayMode, resolveGoal, weekdayOf, type GoalRecord } from "../src/features/meal/shared/plan";
import { applyTemplate, goalTemplate, templateNeedsWeight, templateRule } from "../src/features/meal/shared/goal";
import type { Analysis, DayIntake, DayState, Goal, Person } from "../src/features/meal/shared/types";
import { createFakeD1 } from "./helpers/fake-d1";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";

const goal = (over: Partial<GoalRecord> = {}): GoalRecord => ({
  personId: 1,
  effectiveFrom: "2026-12-01",
  mode: "free",
  template: null,
  weight: 72,
  bodyFatTarget: null,
  proteinPerKg: null,
  targetWeight: null,
  kcal: 1800,
  protein: 140,
  fat: 50,
  carbs: 197,
  weekday: -1,
  inherit: false,
  ...over,
});

describe("その日の目標(優先順: その日だけの変更 > 曜日別 > 共通)", () => {
  // 2026-12-05 は土曜、2026-12-06 は日曜
  it("曜日別があればそれを使い、「共通に戻す」のあとは共通を使う", () => {
    expect(weekdayOf("2026-12-05")).toBe(6);
    const records = [goal(), goal({ weekday: 6, effectiveFrom: "2026-12-02", kcal: 2200 }), goal({ weekday: 6, effectiveFrom: "2026-12-10", inherit: true, kcal: 0 })];
    expect(resolveGoal(records, "2026-12-05", null)).toMatchObject({ source: "weekday", goal: { kcal: 2200 } });
    expect(resolveGoal(records, "2026-12-06", null)).toMatchObject({ source: "common", goal: { kcal: 1800 } });
    // 12/12(土)は「共通に戻す」のあと
    expect(resolveGoal(records, "2026-12-12", null)).toMatchObject({ source: "common", goal: { kcal: 1800 } });
    // 曜日別を決める前の土曜(11/28)は共通(共通は、決める前の日は最初の目標)
    expect(resolveGoal(records, "2026-11-28", null)).toMatchObject({ source: "common", goal: { kcal: 1800 } });
    expect(resolveGoal([], "2026-12-05", null)).toMatchObject({ goal: null, source: null });
  });

  it("チートデイは炭水化物を 体重×g にし、増えた分だけカロリーを上げる。脂質とタンパク質は変えない", () => {
    const base = goal();
    const cheat = applyDayMode(base, { mode: "cheat", carbsPerKg: 7, weight: 72.6 });
    expect(cheat).toMatchObject({ carbs: 508.2, protein: 140, fat: 50 });
    expect(cheat.kcal).toBe(Math.round(1800 + (508.2 - 197) * 4));
    // もとの目標より少ない量なら、もとの目標のまま
    expect(applyDayMode(base, { mode: "cheat", carbsPerKg: 1, weight: 72 })).toEqual(base);
    // 切れ食いは目標を変えない
    expect(applyDayMode(base, { mode: "free", carbsPerKg: null, weight: null })).toEqual(base);
    expect(resolveGoal([base], "2026-12-05", { mode: "cheat", carbsPerKg: 7, weight: 72.6 })).toMatchObject({ base: { carbs: 197 }, goal: { carbs: 508.2 } });
  });
});

/** 架空の日々: start から n 日、毎日 kcal を食べ、体重は 1日 kgPerDay ずつ変わる */
function fakeDays(start: string, n: number, kcal: number, startKg: number, kgPerDay: number, opts: { skip?: (i: number) => boolean } = {}): DayIntake[] {
  return Array.from({ length: n }, (_, i) => {
    const skipped = opts.skip?.(i) ?? false;
    return {
      date: addDays(start, i),
      intake: skipped ? { kcal: 0, protein: 0, fat: 0, carbs: 0 } : { kcal, protein: 140, fat: 50, carbs: 200 },
      entries: skipped ? 0 : 5,
      imported: false,
      goal: goal(),
      dayMode: null,
      weight: startKg + kgPerDay * i,
    };
  });
}

describe("推定消費カロリー(実測ベース)", () => {
  it("平均摂取 − 体重の傾き × 7,200", () => {
    const days = fakeDays("2026-11-10", 28, 2000, 75, -0.5 / 7);
    const t = estimateTdee(days, 28);
    expect(t).toMatchObject({ status: "ok", avgIntake: 2000, kgPerWeek: -0.5, lowAccuracy: false, coverage: 1 });
    if (t.status === "ok") expect(t.kcal).toBe(Math.round(2000 + (0.5 / 7) * 7200));
  });

  it("記録が14日に満たなければ出さない。8割未満なら精度が低い。体重が足りなければ出さない", () => {
    expect(estimateTdee(fakeDays("2026-11-10", 13, 2000, 75, 0), 28)).toMatchObject({ status: "too_few_records", recordedDays: 13 });
    const sparse = estimateTdee(fakeDays("2026-11-10", 28, 2000, 75, 0, { skip: (i) => i % 4 === 0 }), 28);
    expect(sparse).toMatchObject({ status: "ok", lowAccuracy: true });
    const noWeights = fakeDays("2026-11-10", 20, 2000, 75, 0).map((d, i) => ({ ...d, weight: i < 3 ? 75 : null }));
    expect(estimateTdee(noWeights, 28)).toMatchObject({ status: "too_few_weights" });
  });
});

describe("基礎代謝", () => {
  it("ミフリン・セントジョー式とカッチ・マッカードル式。足りないものを知らせる", () => {
    expect(ageOn("1996-12-06", "2026-12-05")).toBe(29);
    expect(ageOn("1996-12-05", "2026-12-05")).toBe(30);
    expect(bmr("mifflin", { sex: "male", age: 30, heightCm: 175, weight: 70, bodyFat: null }).kcal).toBe(Math.round(700 + 1093.75 - 150 + 5));
    expect(bmr("mifflin", { sex: "female", age: 30, heightCm: 160, weight: 55, bodyFat: null }).kcal).toBe(Math.round(550 + 1000 - 150 - 161));
    expect(bmr("katch", { sex: null, age: null, heightCm: null, weight: 70, bodyFat: 20 }).kcal).toBe(Math.round(370 + 21.6 * 56));
    expect(bmr("mifflin", { sex: null, age: null, heightCm: 170, weight: 70, bodyFat: null })).toMatchObject({ kcal: null, missing: ["性別", "生年月日"] });
    expect(bmr("katch", { sex: "male", age: 30, heightCm: 170, weight: 70, bodyFat: null }).missing).toEqual(["体脂肪率(体重の画面で手入力)"]);
  });
});

describe("体重予測", () => {
  const today = "2026-12-07";
  const days = fakeDays(addDays(today, -27), 28, 2000, 75, -0.5 / 7);
  it("直近7日の平均摂取と推定消費カロリーから、目標体重に届く日を出す", () => {
    const p = predictWeight({ days, today, tdee: 2500, targetWeight: 70, bodyFat: null, bodyFatTarget: null });
    expect(p).not.toBeNull();
    expect(p!.kgPerDay).toBeCloseTo(-500 / 7200, 3);
    expect(p!.points).toHaveLength(13);
    expect(p!.direction).toBe("toward");
    // 今日の体重(直線の今日の値)は 75 − 0.5/7 × 27
    const now = 75 - (0.5 / 7) * 27;
    expect(p!.today).toBeCloseTo(now, 1);
    expect(p!.targetDate).toBe(addDays(today, Math.ceil((70 - p!.today) / p!.kgPerDay)));
  });

  it("離れる向き・ほとんど変わらない・体脂肪率", () => {
    expect(predictWeight({ days, today, tdee: 1500, targetWeight: 70, bodyFat: null, bodyFatTarget: null })!.direction).toBe("away");
    expect(predictWeight({ days, today, tdee: 2000, targetWeight: 70, bodyFat: null, bodyFatTarget: null })!.direction).toBe("flat");
    const p = predictWeight({ days, today, tdee: 2500, targetWeight: null, bodyFat: { percent: 25, weight: 73.1 }, bodyFatTarget: 20 });
    expect(p!.direction).toBeNull();
    expect(p!.bodyFat).toMatchObject({ current: 25, target: 20 });
    expect(p!.bodyFat!.date! > today).toBe(true);
  });
});

describe("週平均", () => {
  it("記録のあった日の平均・達成日数(切れ食いは数えない)・超えた日数", () => {
    const start = mondayOf("2026-12-03");
    expect(start).toBe("2026-11-30");
    const days: DayIntake[] = fakeDays(start, 7, 1800, 72, 0).map((d, i) => {
      if (i === 0) return { ...d, intake: { kcal: 1800, protein: 140, fat: 50, carbs: 197 } }; // 達成
      if (i === 1) return { ...d, intake: { kcal: 2500, protein: 150, fat: 90, carbs: 250 } }; // カロリー・脂質・炭水化物が超過
      if (i === 2) return { ...d, dayMode: "free" as const, intake: { kcal: 3500, protein: 100, fat: 120, carbs: 400 } };
      if (i >= 5) return { ...d, entries: 0, intake: { kcal: 0, protein: 0, fat: 0, carbs: 0 } };
      return { ...d, intake: { kcal: 1700, protein: 100, fat: 50, carbs: 197 } }; // タンパク質不足
    });
    const w = summarizeWeek(days, start);
    expect(w).toMatchObject({ recordedDays: 5, judgedDays: 4, achievedDays: 1, overDays: { kcal: 1, fat: 1, carbs: 1 } });
    expect(w.avgIntake!.kcal).toBeCloseTo((1800 + 2500 + 3500 + 1700 + 1700) / 5);
    const lines = weeklyReviewLines(w);
    expect(lines[0]).toContain("5日記録");
    expect(lines.join("\n")).toContain("ぜんぶ達成は1日");
    expect(weeklyReviewLines({ ...w, recordedDays: 0 })).toHaveLength(1);
  });

  it("今週は、食べ終わっていない今日を数えない(体重は今日も使う)", () => {
    const start = "2026-12-07";
    const days = fakeDays(start, 2, 1800, 72, -0.1).map((d, i) => (i === 1 ? { ...d, intake: { kcal: 300, protein: 20, fat: 10, carbs: 30 } } : { ...d, intake: { kcal: 1800, protein: 140, fat: 50, carbs: 197 } }));
    expect(summarizeWeek(days, start, "2026-12-08")).toMatchObject({ recordedDays: 1, judgedDays: 1, achievedDays: 1, avgIntake: { kcal: 1800 } });
    expect(summarizeWeek(days, start)).toMatchObject({ recordedDays: 2, judgedDays: 2 });
  });
});

describe("WHO基準のテンプレート", () => {
  it("P 15%・F 25%・C 残り(60%)で、体重は要らない", () => {
    const who = goalTemplate("who");
    expect(templateNeedsWeight(who)).toBe(false);
    expect(templateNeedsWeight(goalTemplate("cut"))).toBe(true);
    expect(templateRule(who)).toBe("P 15% ・ F 25% ・ C 残り(60%)");
    expect(templateRule(goalTemplate("cut"))).toBe("P 体重×2.0g ・ F 20% ・ C 残り");
    expect(applyTemplate(who, 2000, null)).toEqual({ protein: 75, fat: 55.6, carbs: 299.9, shortKcal: 0 });
  });
});

describe("さぶろーのひとこと", () => {
  const g = goal();
  const intake = (kcal: number, protein = 100, fat = 40, carbs = 150) => ({ kcal, protein, fat, carbs });
  it("優先順で状態を選ぶ", () => {
    const base = { goal: g, dayMode: null, entries: 3, hour: 12 };
    expect(mealSituation({ ...base, dayMode: "free", goal: null, intake: intake(0) })).toBe("free");
    expect(mealSituation({ ...base, goal: null, intake: intake(0) })).toBe("no_goal");
    expect(mealSituation({ ...base, dayMode: "cheat", intake: intake(3000) })).toBe("cheat");
    expect(mealSituation({ ...base, entries: 0, intake: intake(0) })).toBe("empty");
    expect(mealSituation({ ...base, intake: intake(1900) })).toBe("over_kcal");
    expect(mealSituation({ ...base, intake: intake(1500, 100, 70) })).toBe("over_fat");
    expect(mealSituation({ ...base, hour: 17, intake: intake(1200, 60) })).toBe("low_protein");
    expect(mealSituation({ ...base, hour: 12, intake: intake(1200, 60) })).toBe("on_track");
    expect(mealSituation({ ...base, hour: 20, intake: intake(800, 120) })).toBe("room_left");
  });

  it("同じ日は同じ文、次の日は違う文。時間帯で言い方を変える", () => {
    expect(mealComment("over_fat", 12, 100)).toBe(mealComment("over_fat", 20, 100));
    expect(mealComment("over_fat", 12, 100)).not.toBe(mealComment("over_fat", 12, 101));
    expect(MEAL_COMMENT_LINES.empty.morning).toContain(mealComment("empty", 7, 100));
    expect(MEAL_COMMENT_LINES.empty.night).toContain(mealComment("empty", 21, 100));
    // 口調の決まり(11 節): 一人称は「ﾎﾞｸ」(「僕」「ぼく」は使わない)
    const all = JSON.stringify(MEAL_COMMENT_LINES);
    expect(all).not.toMatch(/僕|ぼく|ボク/);
  });
});

let setupCount = 0;

async function setup() {
  setupCount += 1;
  const A = `stage2-a-${setupCount}@example.invalid`;
  const db = createFakeD1();
  await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
  const core = createCore({ features, servers: featureServers, featureMigrations });
  const assets = { fetch: async () => new Response("") } as unknown as Fetcher;
  const env = { DB: db, ASSETS: assets, AUTH_MODE: "dev", DEV_USER_EMAIL: A } as Env;
  const api = async <T>(path: string, method = "GET", body?: unknown): Promise<T> => {
    const response = (await core.fetch!(
      new Request(`http://localhost/api/f/meal${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }) as never,
      env,
      {} as ExecutionContext,
    )) as Response;
    const json = (await response.json()) as T & { error?: string };
    if (!response.ok) throw new Error(`${response.status} ${json.error}`);
    return json;
  };
  const people = await api<Person[]>("/people");
  const self = people.find((p) => p.isSelf)!;
  return { api, self };
}

const jstToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());

describe("第二段階の API", () => {
  it("曜日別の目標を保存すると、その曜日の1日の画面に出る。「共通に戻す」で共通に戻る", async () => {
    const { api, self } = await setup();
    const today = jstToday();
    const day = weekdayOf(today);
    await api("/goal", "PUT", { personId: self.id, mode: "free", kcal: 1800, protein: 140, fat: 50, carbs: 197, targetWeight: 68 });
    await api("/goal", "PUT", { personId: self.id, weekday: day, mode: "free", kcal: 2300, protein: 140, fat: 60, carbs: 300 });
    // タンパク質の倍率は数字で入れられる(0.5〜4)。範囲の外は倍率を保存しない(ほかの任意の項目と同じ)
    const perKg = await api<{ goal: Goal }>("/goal", "PUT", { personId: self.id, weekday: day, mode: "free", proteinPerKg: 1.7, kcal: 2300, protein: 140, fat: 60, carbs: 300 });
    expect(perKg.goal.proteinPerKg).toBe(1.7);
    const outside = await api<{ goal: Goal }>("/goal", "PUT", { personId: self.id, weekday: day, mode: "free", proteinPerKg: 5, kcal: 2300, protein: 140, fat: 60, carbs: 300 });
    expect(outside.goal.proteinPerKg).toBeNull();
    // WHO基準のテンプレートで保存できる(倍率は無い)
    const who = await api<{ goal: Goal }>("/goal", "PUT", { personId: self.id, weekday: (day + 1) % 7, mode: "pro", template: "who", proteinPerKg: null, kcal: 2000, protein: 75, fat: 55.6, carbs: 299.9 });
    expect(who.goal).toMatchObject({ mode: "pro", template: "who", proteinPerKg: null });
    await api(`/goal/weekday/${(day + 1) % 7}?person=${self.id}`, "DELETE");
    const g = await api<{ goal: Goal; weekdays: (Goal | null)[] }>(`/goal?person=${self.id}`);
    expect(g.goal).toMatchObject({ kcal: 1800, targetWeight: 68 });
    expect(g.weekdays[day]).toMatchObject({ kcal: 2300 });
    expect(g.weekdays.filter(Boolean)).toHaveLength(1);
    const state = await api<DayState>(`/day?person=${self.id}`);
    expect(state).toMatchObject({ goalSource: "weekday", goal: { kcal: 2300 } });
    await api(`/goal/weekday/${day}?person=${self.id}`, "DELETE");
    expect(await api<DayState>(`/day?person=${self.id}`)).toMatchObject({ goalSource: "common", goal: { kcal: 1800 } });
    expect((await api<{ weekdays: (Goal | null)[] }>(`/goal?person=${self.id}`)).weekdays[day]).toBeNull();
  });

  it("チートデイと切れ食いは、その日だけ。体重が無いとチートデイにできない", async () => {
    const { api, self } = await setup();
    const today = jstToday();
    await api("/goal", "PUT", { personId: self.id, mode: "free", kcal: 1800, protein: 140, fat: 50, carbs: 197 });
    await expect(api("/day-mode", "PUT", { personId: self.id, date: today, mode: "cheat" })).rejects.toThrow("400");
    await api("/weights", "POST", { personId: self.id, date: today, time: "07:00", kg: 72.6 });
    const cheat = await api<DayState>("/day-mode", "PUT", { personId: self.id, date: today, mode: "cheat", carbsPerKg: 7 });
    expect(cheat).toMatchObject({ dayMode: { mode: "cheat", carbsPerKg: 7, weight: 72.6 }, base: { carbs: 197 }, goal: { carbs: 508.2 } });
    const tomorrow = addDays(today, 1);
    expect(await api<DayState>(`/day?person=${self.id}&date=${tomorrow}`)).toMatchObject({ dayMode: null, goal: { carbs: 197 } });
    const free = await api<DayState>("/day-mode", "PUT", { personId: self.id, date: today, mode: "free" });
    expect(free).toMatchObject({ dayMode: { mode: "free" }, goal: { kcal: 1800 } });
    const off = await api<DayState>("/day-mode", "PUT", { personId: self.id, date: today, mode: null });
    expect(off.dayMode).toBeNull();
    await expect(api("/day-mode", "PUT", { personId: self.id, date: today, mode: "cheat", carbsPerKg: 99 })).rejects.toThrow("400");
  });

  it("体のデータを保存し、分析で基礎代謝が出る。記録が少ないうちは推定消費カロリーを出さない", async () => {
    const { api, self } = await setup();
    const today = jstToday();
    await api(`/people/${self.id}`, "PATCH", { sex: "female", birthDate: "1990-01-01", heightCm: 160, bmrFormula: "mifflin" });
    await expect(api(`/people/${self.id}`, "PATCH", { heightCm: 999 })).rejects.toThrow("400");
    await expect(api(`/people/${self.id}`, "PATCH", { sex: "x" })).rejects.toThrow("400");
    await api("/weights", "POST", { personId: self.id, date: today, time: "07:00", kg: 55 });
    const a = await api<Analysis>(`/analysis?person=${self.id}`);
    expect(a.period).toBe(28);
    expect(a.tdee).toMatchObject({ status: "too_few_records" });
    expect(a.bmr.formula).toBe("mifflin");
    expect(a.bmr.kcal).toBe(Math.round(550 + 1000 - 5 * ageOn("1990-01-01", today) - 161));
    expect(a.weeks).toHaveLength(8);
    expect(a.prediction).toBeNull();
    await expect(api(`/analysis?person=${self.id}&period=10`)).rejects.toThrow("400");
  });
});
