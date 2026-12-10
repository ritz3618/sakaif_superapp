/**
 * 食事記録: 歩数の受け取り・消費カロリーの目安・履歴の中の検索(2026-12-09)のテスト。架空のデータだけを使う。
 */
import { describe, expect, it } from "vitest";
import { createCore } from "../src/core/server";
import type { Env } from "../src/core/server/env";
import { features } from "../src/features/registry";
import { featureMigrations } from "../src/features/registry.migrations";
import { featureServers } from "../src/features/registry.server";
import { activityFactor, parseActivitySamples, toActivityLevel, stepsGoal, toActivityValue, walkingKcal, walkingMinutes } from "../src/features/meal/shared/activity";
import { defaultPersonName } from "../src/features/meal/server/repo";
import type { DayState, EnergyState, HistoryItem, Person, TrendDay } from "../src/features/meal/shared/types";
import { addDays } from "../src/features/meal/shared/analysis";
import { createFakeD1 } from "./helpers/fake-d1";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";

describe("歩数などの読み取り", () => {
  it("「日付 値」の行を、日ごとの合計にする", () => {
    const text = [
      "2026-12-07T00:00:00+09:00 8,532",
      "2026-12-08T00:00:00+09:00 1200",
      "2026-12-08T09:00:00+09:00 300",
      "日付のない行 500",
      "2026-12-06T00:00:00+09:00 -",
    ].join("\n");
    const { samples, skipped } = parseActivitySamples("steps", text);
    expect(samples).toEqual([
      { date: "2026-12-07", value: 8532 },
      { date: "2026-12-08", value: 1500 },
    ]);
    expect(skipped).toBe(2);
    expect(parseActivitySamples("steps", { text: "2026/12/08 0:00 4000" }).samples).toEqual([{ date: "2026-12-08", value: 4000 }]);
  });

  it("距離は m・mi を km に直す。範囲の外は読まない", () => {
    expect(toActivityValue("distance", "6.1 km")).toBe(6.1);
    expect(toActivityValue("distance", "6100 m")).toBe(6.1);
    expect(toActivityValue("distance", "1 mi")).toBe(1.61);
    expect(toActivityValue("active", "420.5 kcal")).toBe(420.5);
    expect(toActivityValue("steps", "300000")).toBeNull();
  });
});

describe("消費カロリーの目安", () => {
  it("身体活動レベルは食事摂取基準の値。65歳以上は低め、18歳未満は出さない", () => {
    expect(activityFactor("sedentary", 40)).toBe(1.2);
    expect(activityFactor("light", null)).toBe(1.375);
    expect(activityFactor("moderate", 70)).toBe(1.55);
    expect(activityFactor("active", 30)).toBe(1.725);
    expect(activityFactor("very_active", 80)).toBe(1.9);
    expect(activityFactor("light", 15)).toBeNull();
    // 以前の 3 段階の値は、説明の近い段階に読み替える
    expect(toActivityLevel("low")).toBe("sedentary");
    expect(toActivityLevel("normal")).toBe("light");
    expect(toActivityLevel("high")).toBe("moderate");
    expect(toActivityLevel(null)).toBe("light");
  });

  it("歩行は 3 メッツ・1,000 歩 ≒ 10 分で、メッツ × 時間 × 体重", () => {
    expect(walkingMinutes(8532)).toBe(85);
    expect(walkingKcal(8000, 72)).toBe(288);
  });
});

let setupCount = 0;

async function setup() {
  setupCount += 1;
  const A = `stage3-a-${setupCount}@example.invalid`;
  const db = createFakeD1();
  await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
  const core = createCore({ features, servers: featureServers, featureMigrations });
  const assets = { fetch: async () => new Response("") } as unknown as Fetcher;
  const devEnv = { DB: db, ASSETS: assets, AUTH_MODE: "dev", DEV_USER_EMAIL: A } as Env;
  const accessEnv = { DB: db, ASSETS: assets, AUTH_MODE: "access" } as Env;
  const call = (env: Env, path: string, init?: RequestInit) =>
    core.fetch!(
      new Request(`${env.AUTH_MODE === "dev" ? "http://localhost" : "https://sabu6.example.invalid"}${path}`, init) as never,
      env,
      {} as ExecutionContext,
    ) as Promise<Response>;
  const api = async <T>(path: string, method = "GET", body?: unknown): Promise<T> => {
    const response = await call(devEnv, `/api/f/meal${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await response.json()) as T & { error?: string };
    if (!response.ok) throw new Error(`${response.status} ${json.error}`);
    return json;
  };
  const people = await api<Person[]>("/people", "POST", { name: "テスト子" });
  const self = people.find((p) => p.isSelf)!;
  const child = people.find((p) => !p.hasLogin)!;
  return { call, api, accessEnv, self, child, db };
}

const jstToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());

describe("歩数の受け取りと、消費カロリーの目安の API", () => {
  it("体重と同じ合言葉で歩数を受け取り、1日の目安に出す", async () => {
    const { call, api, accessEnv, self, child } = await setup();
    const today = jstToday();
    const { key } = await api<{ key: string }>("/keys/weight", "POST");
    const send = (type: string, body: string, auth = `Bearer ${key}`) =>
      call(accessEnv, `/api/open/meal/activity?type=${type}`, { method: "POST", headers: { "Content-Type": "text/plain", Authorization: auth }, body });
    expect((await send("steps", `${today}T00:00:00+09:00 100`, "Bearer sabu6_wrong")).status).toBe(401);
    expect((await send("weight", `${today}T00:00:00+09:00 100`)).status).toBe(400);
    const ok = await send("steps", `${today}T00:00:00+09:00 3000`);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { saved: number }).saved).toBe(1);
    // 同じ日は新しい合計で上書き。距離は別の列に入る
    await send("steps", `${today}T00:00:00+09:00 8000`);
    await send("distance", `${today}T00:00:00+09:00 5600 m`);

    await api(`/people/${self.id}`, "PATCH", { sex: "male", birthDate: "1990-01-01", heightCm: 172, activityLevel: "moderate" });
    await expect(api(`/people/${self.id}`, "PATCH", { activityLevel: "x" })).rejects.toThrow("400");
    await api("/weights", "POST", { personId: self.id, date: today, time: "07:00", kg: 72 });
    await api("/goal", "PUT", { personId: self.id, mode: "free", kcal: 1800, protein: 140, fat: 50, carbs: 197 });

    const energy = await api<EnergyState>(`/energy?person=${self.id}&date=${today}`);
    const age = Number(today.slice(0, 4)) - 1990 - (today.slice(5) < "01-01" ? 1 : 0);
    const bmr = Math.round(10 * 72 + 6.25 * 172 - 5 * age + 5);
    expect(energy).toMatchObject({
      receivesSteps: true,
      weight: 72,
      activityLevel: "moderate",
      activityFactor: 1.55,
      bmr: { kcal: bmr },
      maintenance: Math.round(bmr * 1.55),
      activity: { steps: 8000, distanceKm: 5.6, activeKcal: null },
      walking: { minutes: 80, kcal: 192 },
      goalKcal: 1800,
      measured: { status: "too_few_records" },
    });
    // ログインのない家族は歩数を受け取れない。体のデータが無ければ、足りないものを返す
    const other = await api<EnergyState>(`/energy?person=${child.id}&date=${today}`);
    expect(other).toMatchObject({ receivesSteps: false, activity: null, walking: null, maintenance: null });
    expect(other.bmr.missing).toContain("性別");
  });

  it("履歴の中を名前で絞る", async () => {
    const { api, self } = await setup();
    const make = (name: string) =>
      api<{ id: number }>("/foods", "POST", { name, brand: "", baseLabel: "1杯", baseGrams: 100, kcal: 100, protein: 1, fat: 1, carbs: 20 });
    const rice = await make("テスト白米ごはん");
    const soup = await make("テストみそ汁");
    for (const food of [rice, soup]) await api("/entries", "POST", { personId: self.id, date: "2026-12-05", slot: "breakfast", foodId: food.id, ratio: 100 });
    const all = await api<{ items: HistoryItem[] }>(`/history?person=${self.id}`);
    expect(all.items.map((h) => h.food.name).sort()).toEqual(["テストみそ汁", "テスト白米ごはん"]);
    const some = await api<{ items: HistoryItem[] }>(`/history?person=${self.id}&q=${encodeURIComponent("ご飯")}`);
    expect(some.items.map((h) => h.food.name)).toEqual(["テスト白米ごはん"]);
    const none = await api<{ items: HistoryItem[] }>(`/history?person=${self.id}&q=${encodeURIComponent("カレー")}`);
    expect(none.items).toEqual([]);
  });
});

describe("2026-12-09 の手直し", () => {
  it("名前のない人は、ログインのメールアドレスの頭4文字にする。前に「名前未設定」で作った人も直す", async () => {
    expect(defaultPersonName({ displayName: null, email: "abcdefg@example.invalid" })).toBe("abcd");
    expect(defaultPersonName({ displayName: " 家族 ", email: "x@example.invalid" })).toBe("家族");
    expect(defaultPersonName({ displayName: null, email: "ab@x" })).toBe("ab@x");
    expect(defaultPersonName({ displayName: null, email: "" })).toBe("名前未設定");
    const { api, self, db } = await setup();
    expect(self.name).toBe("stag");
    await db.prepare("UPDATE meal_people SET name = '名前未設定' WHERE id = ?").bind(self.id).run();
    const people = await api<Person[]>("/people");
    expect(people.find((p) => p.id === self.id)!.name).toBe("stag");
  });

  it("PFC バランスの7日平均: その日の前の7日のうち、記録のあった日の平均(その日の分は入れない)", async () => {
    const { api, self } = await setup();
    const today = jstToday();
    const food = await api<{ id: number }>("/foods", "POST", { name: "テスト定食", brand: "", baseLabel: "1食", baseGrams: 300, kcal: 600, protein: 30, fat: 20, carbs: 75 });
    const add = (date: string, ratio: number) => api("/entries", "POST", { personId: self.id, date, slot: "lunch", foodId: food.id, ratio });
    await add(addDays(today, -1), 100);
    await add(addDays(today, -3), 200);
    await add(addDays(today, -8), 300); // 7日より前は入れない
    await add(today, 500); // その日の分は入れない
    const day = await api<DayState>(`/day?person=${self.id}&date=${today}`);
    expect(day.weekAverage).toEqual({ days: 2, intake: { kcal: 900, protein: 45, fat: 30, carbs: 112.5 } });
    const empty = await api<DayState>(`/day?person=${self.id}&date=${addDays(today, -20)}`);
    expect(empty.weekAverage).toBeNull();
  });

  it("グラフに歩数と、歩数の目安(成人 8,000 歩・65歳以上 6,000 歩)を返す", async () => {
    expect(stepsGoal(null)).toBe(8000);
    expect(stepsGoal(64)).toBe(8000);
    expect(stepsGoal(65)).toBe(6000);
    const { call, api, accessEnv, self } = await setup();
    const today = jstToday();
    const { key } = await api<{ key: string }>("/keys/weight", "POST");
    const body = [`${addDays(today, -1)}T00:00:00+09:00 7,200`, `${today}T00:00:00+09:00 1500`].join("\n");
    const sent = await call(accessEnv, "/api/open/meal/activity?type=steps", { method: "POST", headers: { "Content-Type": "text/plain", Authorization: `Bearer ${key}` }, body });
    expect(sent.status).toBe(200);
    const trend = await api<{ days: TrendDay[]; stepsGoal: number }>(`/trend?person=${self.id}&days=7`);
    expect(trend.stepsGoal).toBe(8000);
    expect(trend.days).toEqual([
      { date: addDays(today, -1), kcal: null, entries: 0, imported: false, weight: null, steps: 7200 },
      { date: today, kcal: null, entries: 0, imported: false, weight: null, steps: 1500 },
    ]);
    await api(`/people/${self.id}`, "PATCH", { birthDate: "1950-01-01" });
    expect((await api<{ stepsGoal: number }>(`/trend?person=${self.id}&days=7`)).stepsGoal).toBe(6000);
  });
});
