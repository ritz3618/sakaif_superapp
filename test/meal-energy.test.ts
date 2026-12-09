/**
 * 食事記録: 消費カロリーの内訳(運動した日・1回の運動の分・歩行も運動もしない日)と、グラフの期間・ページ(2026-12-10)のテスト。
 * 架空のデータだけを使う。
 */
import { describe, expect, it } from "vitest";
import { createCore } from "../src/core/server";
import type { Env } from "../src/core/server/env";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";
import { features } from "../src/features/registry";
import { featureMigrations } from "../src/features/registry.migrations";
import { featureServers } from "../src/features/registry.server";
import { addDays, KCAL_PER_KG } from "../src/features/meal/shared/analysis";
import { estimateBase, estimateExercise, walkingExtraKcal, type EnergyDay } from "../src/features/meal/shared/energy";
import { bucketize, pageBuckets, pageCount, summarize, trendPeriod } from "../src/features/meal/shared/trend";
import type { EnergyState, Person, TrendDay } from "../src/features/meal/shared/types";
import { createFakeD1 } from "./helpers/fake-d1";

/** 決まった並びの「ゆらぎ」(-1〜1)。テストの結果が毎回同じになるように */
const wobble = (i: number) => Math.sin(i * 12.9898) * 0.5 + Math.sin(i * 4.1414) * 0.5;

/**
 * 架空の人の56日: 歩行も運動もしない日の消費 B、1回の運動 E。体重は消費との差の積み重ね + 日々の揺れ。
 * 運動の回数は週によって変える(週0回〜5回)。
 */
function simulate({ B, E, kg = 70, noiseKg = 0.15, active = false }: { B: number; E: number; kg?: number; noiseKg?: number; active?: boolean }): EnergyDay[] {
  const perWeek = [0, 5, 1, 4, 0, 3, 5, 1];
  const days: EnergyDay[] = [];
  let fat = 0;
  for (let i = 0; i < 56; i += 1) {
    const week = Math.floor(i / 7);
    const exercised = i % 7 < perWeek[week]!;
    const steps = 6000 + Math.round(wobble(i) * 2500);
    const intake = 2300 + Math.round(wobble(i + 100) * 250);
    const weight = Math.round((kg + fat / KCAL_PER_KG + wobble(i + 200) * noiseKg) * 10) / 10;
    days.push({
      date: addDays("2026-10-01", i),
      intake,
      weight,
      steps,
      active: active ? Math.round(80 + walkingExtraKcal(steps, kg) + (exercised ? E : 0) + wobble(i + 300) * 40) : null,
      exercised,
    });
    fat += intake - (B + walkingExtraKcal(steps, kg) + (exercised ? E : 0));
  }
  return days;
}

describe("消費カロリーの内訳", () => {
  it("歩行で増えた分は (3 − 1) メッツ × 時間 × 体重", () => {
    expect(walkingExtraKcal(8000, 72)).toBe(192);
    expect(walkingExtraKcal(0, 72)).toBe(0);
  });

  it("アクティブエネルギーがあれば、運動した日に歩数から見込める分より多かった量で、1回の運動の分を出す", () => {
    const result = estimateExercise(simulate({ B: 2100, E: 350, active: true }), 70);
    expect(result).toMatchObject({ status: "ok", source: "active" });
    if (result.status !== "ok") throw new Error();
    expect(Math.abs(result.kcal - 350)).toBeLessThan(40);
    expect(result.low).toBeLessThanOrEqual(result.kcal);
    expect(result.high).toBeGreaterThanOrEqual(result.kcal);
  });

  it("アクティブエネルギーが無ければ、食事と体重の記録から最小二乗法で出す", () => {
    const result = estimateExercise(simulate({ B: 2100, E: 400, noiseKg: 0.1 }), 70);
    expect(result).toMatchObject({ status: "ok", source: "records" });
    if (result.status !== "ok") throw new Error();
    expect(Math.abs(result.kcal - 400)).toBeLessThan(100);
  });

  it("体重の揺れが大きくて幅が広すぎるときは、出さない(推測で埋めない)", () => {
    const result = estimateExercise(simulate({ B: 2100, E: 400, noiseKg: 1.2 }), 70);
    expect(result.status).toBe("unclear");
  });

  it("運動した日が無い・少ないときは、その旨を返す", () => {
    const none = simulate({ B: 2100, E: 0 }).map((d) => ({ ...d, exercised: false }));
    expect(estimateExercise(none, 70)).toEqual({ status: "no_exercise" });
    const few = none.map((d, i) => ({ ...d, exercised: i < 2 }));
    expect(estimateExercise(few, 70)).toEqual({ status: "too_few", exerciseDays: 2, restDays: 54 });
  });

  it("歩行も運動もしない日 = 推定維持カロリー − 4週の歩行の分と運動の分の平均", () => {
    const days = simulate({ B: 2100, E: 400 }).slice(-28);
    const exerciseDays = days.filter((d) => d.exercised).length;
    const walkAvg = days.reduce((s, d) => s + walkingExtraKcal(d.steps!, 70), 0) / days.length;
    const base = estimateBase(2500, days, 70, { status: "ok", kcal: 400, low: 300, high: 500, source: "records", exerciseDays });
    expect(base).toEqual({
      status: "ok",
      kcal: Math.round(2500 - walkAvg - (400 * exerciseDays) / 28),
      walkAvg: Math.round(walkAvg),
      exerciseAvg: Math.round((400 * exerciseDays) / 28),
      exerciseDays,
      stepsDays: 28,
    });
    // 4週に運動した日があるのに、1回の分がわからなければ B は出さない。運動しなかったなら、わからなくても出す
    // (代わりに、運動の分を4週の平均で含めた値を返す)
    expect(estimateBase(2500, days, 70, { status: "unclear", exerciseDays })).toEqual({
      status: "exercise_unknown",
      kcal: Math.round(2500 - walkAvg),
      walkAvg: Math.round(walkAvg),
      exerciseDays,
      stepsDays: 28,
    });
    const rest = days.map((d) => ({ ...d, exercised: false }));
    expect(estimateBase(2500, rest, 70, { status: "no_exercise" })).toMatchObject({ status: "ok", kcal: Math.round(2500 - walkAvg), exerciseAvg: 0 });
    expect(estimateBase(null, rest, 70, { status: "no_exercise" })).toEqual({ status: "no_measured" });
  });
});

describe("グラフの期間とページ", () => {
  it("1日ずつ・1週ずつ・1か月ずつに区切り、ページを1期間ずつさかのぼる", () => {
    const today = "2026-12-10";
    const month = pageBuckets(trendPeriod("1m"), today, 0);
    expect(month).toHaveLength(30);
    expect(month.at(-1)).toEqual({ from: today, to: today, label: "12/10" });
    expect(pageBuckets(trendPeriod("1m"), today, 1).at(-1)!.to).toBe(addDays(month[0]!.from, -1));
    const year = pageBuckets(trendPeriod("1y"), today, 0);
    expect(year).toHaveLength(52);
    expect(year.at(-1)).toEqual({ from: "2026-12-04", to: today, label: "12/4" });
    const three = pageBuckets(trendPeriod("3y"), today, 0);
    expect(three).toHaveLength(36);
    expect(three[0]).toEqual({ from: "2024-01-01", to: "2024-01-31", label: "24/1" });
    expect(three.at(-1)).toEqual({ from: "2026-12-01", to: today, label: "26/12" });
    expect(pageBuckets(trendPeriod("3y"), today, 1)[0]!.from).toBe("2021-01-01");
    expect(trendPeriod("x").id).toBe("1m");
  });

  it("いちばん古い記録まで見られるだけのページ数", () => {
    const today = "2026-12-10";
    expect(pageCount(trendPeriod("1w"), today, null)).toBe(1);
    expect(pageCount(trendPeriod("1w"), today, "2026-12-04")).toBe(1);
    expect(pageCount(trendPeriod("1w"), today, "2026-12-03")).toBe(2);
    expect(pageCount(trendPeriod("3y"), today, "2023-12-31")).toBe(2);
  });

  it("まとめるときは、途中の今日を平均に入れない(体重は朝の値なので入れる)", () => {
    const today = "2026-12-10";
    const days: TrendDay[] = [
      { date: "2026-12-08", kcal: 2000, entries: 3, weight: 70.2, steps: 8000 },
      { date: "2026-12-09", kcal: 1800, entries: 2, weight: null, steps: 6000 },
      { date: today, kcal: 500, entries: 1, weight: 69.8, steps: 1200 },
    ];
    const [week] = bucketize(days, [{ from: "2026-12-04", to: today, label: "" }], today);
    expect(week).toEqual({ kcal: 1900, entries: 2, weight: 70, steps: 7000, partial: true });
    const [day] = bucketize(days, [{ from: today, to: today, label: "" }], today);
    expect(day).toEqual({ kcal: 500, entries: 1, weight: 69.8, steps: 1200, partial: true });
    expect(summarize(days, "2026-12-04", today, today)).toEqual({
      kcalAvg: 1900,
      kcalDays: 2,
      stepsAvg: 7000,
      stepsDays: 2,
      weightChange: { kg: -0.4, from: "2026-12-08", to: today },
    });
  });
});

let setupCount = 0;

async function setup() {
  setupCount += 1;
  const db = createFakeD1();
  await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
  const core = createCore({ features, servers: featureServers, featureMigrations });
  const assets = { fetch: async () => new Response("") } as unknown as Fetcher;
  const env = { DB: db, ASSETS: assets, AUTH_MODE: "dev", DEV_USER_EMAIL: `energy-${setupCount}@example.invalid` } as Env;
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

const jstToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());

describe("運動した・グラフの API", () => {
  it("「運動した」の印を付けて外す。新しい目安を返す", async () => {
    const { api, self } = await setup();
    const today = jstToday();
    const on = await api<EnergyState>("/exercise", "PUT", { personId: self.id, date: today, done: true });
    // 今日の印は、今日が終わるまで推定には使わない
    expect(on).toMatchObject({ exercised: true, exercise: { status: "no_exercise" } });
    expect((await api<EnergyState>(`/energy?person=${self.id}&date=${today}`)).exercised).toBe(true);
    // 同じ印を2回付けても1つ
    await api("/exercise", "PUT", { personId: self.id, date: today, done: true });
    const off = await api<EnergyState>("/exercise", "PUT", { personId: self.id, date: today, done: false });
    expect(off.exercised).toBe(false);
    await expect(api("/exercise", "PUT", { personId: self.id, date: today, done: "yes" })).rejects.toThrow("400");
    await expect(api("/exercise", "PUT", { personId: self.id, date: "x", done: true })).rejects.toThrow("400");
  });

  it("グラフは to で過去の期間を読み、いちばん古い記録の日を返す", async () => {
    const { api, self } = await setup();
    const today = jstToday();
    const old = addDays(today, -800);
    await api("/weights", "POST", { personId: self.id, date: old, time: "07:00", kg: 70 });
    const page = await api<{ from: string; to: string; earliest: string; days: TrendDay[] }>(`/trend?person=${self.id}&days=30&to=${addDays(old, 10)}`);
    expect(page).toMatchObject({ from: addDays(old, -19), to: addDays(old, 10), earliest: old });
    expect(page.days).toEqual([{ date: old, kcal: null, entries: 0, weight: 70, steps: null }]);
    expect((await api<{ days: TrendDay[] }>(`/trend?person=${self.id}&days=1100`)).days).toHaveLength(1);
    await expect(api(`/trend?person=${self.id}&days=1101`)).rejects.toThrow("400");
    // 体重の一覧は、期間の外の記録でも、いちばん新しい記録と件数で届いているかがわかる
    const list = await api<{ weights: unknown[]; latest: { kg: number; date: string } | null; total: number }>(`/weights?person=${self.id}&from=${addDays(today, -6)}&to=${today}`);
    expect(list).toMatchObject({ weights: [], latest: { kg: 70, date: old }, total: 1 });
  });
});
