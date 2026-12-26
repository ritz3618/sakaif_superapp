/**
 * 目標の維持モード・ダイエットモード(2026-12-26)のテスト。架空のデータを使い、外部には接続しない。
 */
import { describe, expect, it } from "vitest";
import { createCore } from "../src/core/server";
import type { Env } from "../src/core/server/env";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";
import { jstDate } from "../src/core/server/feature-api";
import { features } from "../src/features/registry";
import { featureMigrations } from "../src/features/registry.migrations";
import { featureServers } from "../src/features/registry.server";
import { addDays } from "../src/features/meal/shared/analysis";
import { applyPfcRule, dietPlan, isPfcRule, parsePfcRule, ruleText, type PfcRule } from "../src/features/meal/shared/goal-modes";
import { applyEnergy, resolveGoal, type GoalRecord } from "../src/features/meal/shared/plan";
import type { DayState, EnergyState, Goal, Person } from "../src/features/meal/shared/types";
import { createFakeD1 } from "./helpers/fake-d1";

const rule: PfcRule = { protein: { by: "perKg", value: 2 }, fat: { by: "percent", value: 25 } };

describe("PFC の決め方", () => {
  it("たんぱく質は体重あたり、脂質はカロリーの %、炭水化物は残り", () => {
    // P 70kg × 2 = 140g(560kcal)、F 2000 × 25% ÷ 9 = 55.6g(500kcal)、C (2000 − 560 − 500.4) ÷ 4 = 234.9g
    expect(applyPfcRule(rule, 2000, 70)).toEqual({ protein: 140, fat: 55.6, carbs: 234.9, shortKcal: 0 });
    expect(applyPfcRule({ protein: { by: "percent", value: 20 }, fat: { by: "perKg", value: 1 } }, 2000, 60)).toEqual({ protein: 100, fat: 60, carbs: 265, shortKcal: 0 });
    // たんぱく質と脂質だけで超えるとき
    expect(applyPfcRule({ protein: { by: "perKg", value: 4 }, fat: { by: "percent", value: 60 } }, 1000, 80)).toMatchObject({ carbs: 0, shortKcal: 880 });
    expect(ruleText(rule)).toBe("P 体重×2g ・ F 25% ・ C 残り");
  });

  it("範囲の外や形の違うものは受け付けない。保存した JSON から読み直せる", () => {
    expect(isPfcRule(rule)).toBe(true);
    expect(isPfcRule({ protein: { by: "perKg", value: 5 }, fat: { by: "percent", value: 25 } })).toBe(false);
    expect(isPfcRule({ protein: { by: "g", value: 100 }, fat: { by: "percent", value: 25 } })).toBe(false);
    expect(isPfcRule({ protein: { by: "percent", value: 20 } })).toBe(false);
    expect(parsePfcRule(JSON.stringify(rule))).toEqual(rule);
    expect(parsePfcRule("{壊れた")).toBeNull();
  });
});

describe("ダイエットモードの逆算", () => {
  it("(今の体重 − 目標体重)× 7,200 ÷ 日数を、維持カロリーから引く", () => {
    // 5kg を 100日で: 1日 360kcal 減らす。1週 0.35kg
    expect(dietPlan({ today: "2026-12-26", targetDate: "2027-04-05", weight: 80, targetWeight: 75, maintenance: 2400 })).toEqual({
      status: "ok",
      days: 100,
      deficit: 360,
      kcal: 2040,
      kgPerWeek: -0.35,
    });
    // 増やすときは足す
    expect(dietPlan({ today: "2026-12-26", targetDate: "2027-04-05", weight: 60, targetWeight: 62, maintenance: 2200 })).toMatchObject({ deficit: -144, kcal: 2344 });
    expect(dietPlan({ today: "2026-12-26", targetDate: "2026-12-26", weight: 80, targetWeight: 75, maintenance: 2400 }).status).toBe("past_date");
    expect(dietPlan({ today: "2026-12-26", targetDate: "2027-04-05", weight: null, targetWeight: 75, maintenance: 2400 }).status).toBe("no_weight");
    expect(dietPlan({ today: "2026-12-26", targetDate: "2027-04-05", weight: 80, targetWeight: 75, maintenance: null }).status).toBe("no_maintenance");
  });
});

describe("維持モードの目標", () => {
  const maintain: GoalRecord = {
    personId: 1,
    effectiveFrom: "2026-12-01",
    mode: "maintain",
    pfcRule: rule,
    weight: 70,
    bodyFatTarget: null,
    proteinPerKg: null,
    kcal: 2300,
    protein: 140,
    fat: 63.9,
    carbs: 291,
    weekday: -1,
    inherit: false,
  };
  it("その日の消費の推定をカロリーにし、PFC を決め方から出す。推定が無ければ保存した値。ほかのモードは変えない", () => {
    expect(applyEnergy(maintain, { kcal: 2600, weight: 72 })).toMatchObject({ kcal: 2600, protein: 144, fat: 72.2 });
    expect(applyEnergy(maintain, null)).toBe(maintain);
    const free = { ...maintain, mode: "free" } as Goal;
    expect(applyEnergy(free, { kcal: 2600, weight: 72 })).toBe(free);
    // チートデイは、その上に重ねる(炭水化物を体重 × 7g に)
    const day = resolveGoal([maintain], "2026-12-20", { mode: "cheat", carbsPerKg: 7, weight: 72 }, { kcal: 2600, weight: 72 });
    expect(day.base?.kcal).toBe(2600);
    expect(day.goal?.carbs).toBe(504);
  });
});

describe("目標の API", () => {
  // 共通部分は、ログインした人をメールアドレスで覚えておく(テストごとに別の人にする)
  let count = 0;
  async function setup() {
    count += 1;
    const db = createFakeD1();
    await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
    const core = createCore({ features, servers: featureServers, featureMigrations });
    const env = { DB: db, ASSETS: { fetch: async () => new Response("") }, AUTH_MODE: "dev", DEV_USER_EMAIL: `goal-${count}@example.invalid` } as unknown as Env;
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
    const self = (await api<Person[]>("/people")).find((p) => p.isSelf)!;
    return { api, self };
  }
  const today = jstDate(new Date());
  const goalBody = (personId: number, extra: Record<string, unknown>) => ({ personId, weight: 70, kcal: 2000, protein: 140, fat: 55.6, carbs: 234.9, ...extra });

  it("維持モード: 1日の画面の目標は、消費カロリーの画面の値と同じ(標準的な維持カロリー)。体重あたりの P はその体重で", async () => {
    const { api, self } = await setup();
    await api(`/people/${self.id}`, "PATCH", { sex: "male", birthDate: "1990-01-01", heightCm: 175, bmrFormula: "mifflin", activityLevel: "light" });
    await api("/weights", "POST", { personId: self.id, kg: 70, date: today });
    await api("/goal", "PUT", goalBody(self.id, { mode: "maintain", pfcRule: rule }));
    const goal = await api<{ goal: Goal }>(`/goal?person=${self.id}`);
    expect(goal.goal).toMatchObject({ mode: "maintain", pfcRule: rule });
    const energy = await api<EnergyState>(`/energy?person=${self.id}&date=${today}`);
    const expected = energy.dayEstimate?.kcal ?? energy.maintenance;
    expect(expected).not.toBeNull();
    expect(energy.goalKcal).toBe(expected);
    const day = await api<DayState>(`/day?person=${self.id}&date=${today}`);
    expect(day.goal?.kcal).toBe(expected);
    expect(day.goal?.protein).toBe(140);
  });

  it("維持モード: 記録が4週の中で14日以上あれば、日ごとの消費の推定(筋トレした日はその分も)が目標になる", async () => {
    const { api, self } = await setup();
    const food = await api<{ id: number }>("/foods", "POST", { name: "テスト定食", brand: "", baseLabel: "1食", baseGrams: null, kcal: 1100, protein: 40, fat: 30, carbs: 160 });
    for (let i = 1; i <= 20; i += 1) {
      const date = addDays(today, -i);
      await api("/entries", "POST", { personId: self.id, date, slot: "lunch", foodId: food.id, ratio: 100 });
      await api("/entries", "POST", { personId: self.id, date, slot: "dinner", foodId: food.id, ratio: 100 });
      await api("/weights", "POST", { personId: self.id, kg: 70 - i * 0.01, date });
    }
    await api("/goal", "PUT", goalBody(self.id, { mode: "maintain", pfcRule: rule }));
    const energy = await api<EnergyState>(`/energy?person=${self.id}&date=${today}`);
    expect(energy.dayEstimate).not.toBeNull();
    const day = await api<DayState>(`/day?person=${self.id}&date=${today}`);
    expect(day.goal?.kcal).toBe(energy.dayEstimate!.kcal);
    // 筋トレした日は、1回の筋トレの分だけ目標が上がる
    await api("/exercise", "PUT", { personId: self.id, date: today, done: true });
    const trained = await api<EnergyState>(`/energy?person=${self.id}&date=${today}`);
    const after = await api<DayState>(`/day?person=${self.id}&date=${today}`);
    expect(trained.dayEstimate!.exercise).toBeGreaterThan(0);
    expect(after.goal?.kcal).toBe(trained.dayEstimate!.kcal);
    expect(after.goal!.kcal - day.goal!.kcal).toBe(trained.dayEstimate!.exercise);
  });

  it("ダイエットモードは目標の日と目標体重が要る。維持・ダイエットは曜日別には選べない", async () => {
    const { api, self } = await setup();
    await expect(api("/goal", "PUT", goalBody(self.id, { mode: "diet", pfcRule: rule, targetWeight: 65 }))).rejects.toThrow("400");
    await expect(api("/goal", "PUT", goalBody(self.id, { mode: "diet", pfcRule: rule, targetWeight: 65, targetDate: today }))).rejects.toThrow("400");
    await expect(api("/goal", "PUT", goalBody(self.id, { mode: "diet", pfcRule: rule, targetDate: addDays(today, 60) }))).rejects.toThrow("400");
    await expect(api("/goal", "PUT", goalBody(self.id, { mode: "maintain", pfcRule: rule, weekday: 2 }))).rejects.toThrow("400");
    await expect(api("/goal", "PUT", goalBody(self.id, { mode: "maintain" }))).rejects.toThrow("400");
    const saved = await api<{ goal: Goal }>("/goal", "PUT", goalBody(self.id, { mode: "diet", pfcRule: rule, targetWeight: 65, targetDate: addDays(today, 60), kcal: 1800 }));
    expect(saved.goal).toMatchObject({ mode: "diet", targetDate: addDays(today, 60), targetWeight: 65, kcal: 1800, pfcRule: rule });
    // ダイエットモードは保存した値で固定(日ごとに変えない)
    const day = await api<DayState>(`/day?person=${self.id}&date=${today}`);
    expect(day.goal?.kcal).toBe(1800);
    // テンプレート(旧プロモード)は今までどおり
    const pro = await api<{ goal: Goal }>("/goal", "PUT", goalBody(self.id, { mode: "pro", template: "cut" }));
    expect(pro.goal).toMatchObject({ mode: "pro", template: "cut", pfcRule: null, targetDate: null });
  });
});
