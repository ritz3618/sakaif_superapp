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
import { estimateBase, estimateExercise, preciseExercise, trimToTracked, walkingExtraKcal, type EnergyDay } from "../src/features/meal/shared/energy";
import { bucketize, bucketPoint, chunkRange, chunksFor, summarize, TIMELINE_MAX_BUCKETS, timelineBuckets, TREND_MAX_DAYS, trendPeriod } from "../src/features/meal/shared/trend";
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
    expect(result).toMatchObject({ status: "unclear", days: 49 }) // 最初の週は「した」が無いので除く;
  });

  it("幅がやや広いときは「まだ幅が広い」(precise: false)として出し、その日の推定消費には使わない", () => {
    const narrow = estimateExercise(simulate({ B: 2100, E: 400, noiseKg: 0.1 }), 70);
    expect(narrow).toMatchObject({ status: "ok", precise: true });
    expect(preciseExercise(narrow)).not.toBeNull();
    const rough = estimateExercise(simulate({ B: 2100, E: 400, noiseKg: 0.45 }), 70);
    expect(rough).toMatchObject({ status: "ok", source: "records", precise: false });
    expect(preciseExercise(rough)).toBeNull();
    if (rough.status !== "ok") throw new Error();
    expect(rough.low).toBeLessThan(rough.kcal);
    expect(rough.high - rough.low).toBeGreaterThan(4 * 120);
    // 4週に運動した日があって、1回の分がまだ幅が広いなら、B は「運動の平均込み」で返す
    const days = simulate({ B: 2100, E: 400 }).slice(-28);
    expect(estimateBase(2500, days, 70, rough).status).toBe("exercise_unknown");
  });

  it("期間は、食事を記録し始めた日と「した」を押し始めた日の、遅いほうから", () => {
    const days = simulate({ B: 2100, E: 400 }).map((d, i) => ({ ...d, intake: i < 5 ? null : d.intake, exercised: i < 10 ? false : d.exercised }));
    const firstExercise = days.findIndex((d) => d.exercised);
    expect(trimToTracked(days)[0]!.date).toBe(days[Math.max(5, firstExercise)]!.date);
    const result = estimateExercise(days, 70);
    if (result.status === "ok" || result.status === "unclear") expect(result.days).toBe(56 - Math.max(5, firstExercise));
    else throw new Error(result.status);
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
    const base = estimateBase(2500, days, 70, { status: "ok", kcal: 400, low: 300, high: 500, source: "records", exerciseDays, days: 182, precise: true });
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
    expect(estimateBase(2500, days, 70, { status: "unclear", exerciseDays, days: 182 })).toEqual({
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

describe("地続きのグラフの区切り", () => {
  it("1日ずつ・1週ずつ・1か月ずつに、今日を右端にそろえて区切る", () => {
    const today = "2026-12-10";
    const month = timelineBuckets(trendPeriod("1m"), today, null);
    expect(month).toHaveLength(30);
    expect(month.at(-1)).toEqual({ from: today, to: today, label: "12/10" });
    expect(month[0]!.from).toBe(addDays(today, -29));
    const year = timelineBuckets(trendPeriod("1y"), today, null);
    expect(year).toHaveLength(52);
    expect(year.at(-1)).toEqual({ from: "2026-12-04", to: today, label: "12/4" });
    expect(year.at(-2)!.to).toBe("2026-12-03");
    const three = timelineBuckets(trendPeriod("3y"), today, null);
    expect(three).toHaveLength(36);
    expect(three[0]).toEqual({ from: "2024-01-01", to: "2024-01-31", label: "24/1" });
    expect(three.at(-1)).toEqual({ from: "2026-12-01", to: today, label: "26/12" });
    expect(trendPeriod("x").id).toBe("1m");
  });

  it("いちばん古い記録まで1本につなげる(少なくとも1画面分)", () => {
    const today = "2026-12-10";
    expect(timelineBuckets(trendPeriod("1w"), today, "2026-12-08")).toHaveLength(7);
    const week = timelineBuckets(trendPeriod("1w"), today, "2026-10-01");
    expect(week[0]!.from).toBe("2026-10-01");
    expect(week).toHaveLength(71);
    // 1年(1週ずつ)は、古い記録を含む週から
    const year = timelineBuckets(trendPeriod("1y"), today, "2024-06-01");
    expect(year[0]!.from <= "2024-06-01" && "2024-06-01" <= year[0]!.to).toBe(true);
    // 3年(1か月ずつ)は、古い記録の月から
    expect(timelineBuckets(trendPeriod("3y"), today, "2020-05-20")[0]!.from).toBe("2020-05-01");
    expect(timelineBuckets(trendPeriod("1w"), today, "2000-01-01")).toHaveLength(TIMELINE_MAX_BUCKETS);
  });

  it("要る分だけ、TREND_MAX_DAYS 日ずつ読む", () => {
    const today = "2026-12-10";
    expect(chunkRange(today, 0)).toEqual({ from: addDays(today, -(TREND_MAX_DAYS - 1)), to: today });
    expect(chunkRange(today, 1).to).toBe(addDays(today, -TREND_MAX_DAYS));
    expect(chunksFor(today, addDays(today, -10), today)).toEqual([0]);
    expect(chunksFor(today, addDays(today, -TREND_MAX_DAYS - 5), addDays(today, -TREND_MAX_DAYS + 5))).toEqual([0, 1]);
    expect(chunksFor(today, addDays(today, -2 * TREND_MAX_DAYS), addDays(today, -2 * TREND_MAX_DAYS))).toEqual([2]);
  });

  it("日ごとの値から、区切りの値を出す", () => {
    const today = "2026-12-10";
    const byDate = new Map(
      [
        { date: "2026-12-08", kcal: 1800, entries: 3, imported: false, weight: 70, steps: 8000 },
        { date: "2026-12-09", kcal: 2200, entries: 4, imported: false, weight: 69.6, steps: 6000 },
        { date: today, kcal: 500, entries: 1, imported: false, weight: 69.4, steps: 2000 },
      ].map((d) => [d.date, d]),
    );
    expect(bucketPoint(byDate, { from: "2026-12-09", to: "2026-12-09", label: "" }, today)).toMatchObject({ kcal: 2200, weight: 69.6, steps: 6000, partial: false });
    // 何日かをまとめるときは、途中の今日を摂取と歩数の平均に入れない
    expect(bucketPoint(byDate, { from: "2026-12-04", to: today, label: "" }, today)).toMatchObject({ kcal: 2000, entries: 2, steps: 7000, partial: true });
  });

  it("まとめるときは、途中の今日を平均に入れない(体重は朝の値なので入れる)", () => {
    const today = "2026-12-10";
    const days: TrendDay[] = [
      { date: "2026-12-08", kcal: 2000, entries: 3, imported: false, weight: 70.2, steps: 8000 },
      { date: "2026-12-09", kcal: 1800, entries: 2, imported: false, weight: null, steps: 6000 },
      { date: today, kcal: 500, entries: 1, imported: false, weight: 69.8, steps: 1200 },
    ];
    const [week] = bucketize(days, [{ from: "2026-12-04", to: today, label: "" }], today);
    expect(week).toEqual({ kcal: 1900, entries: 2, imported: false, weight: 70, steps: 7000, partial: true });
    const [day] = bucketize(days, [{ from: today, to: today, label: "" }], today);
    expect(day).toEqual({ kcal: 500, entries: 1, imported: false, weight: 69.8, steps: 1200, partial: true });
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
    expect(page.days).toEqual([{ date: old, kcal: null, entries: 0, imported: false, weight: 70, steps: null }]);
    expect((await api<{ days: TrendDay[] }>(`/trend?person=${self.id}&days=1100`)).days).toHaveLength(1);
    await expect(api(`/trend?person=${self.id}&days=1101`)).rejects.toThrow("400");
    // 体重の一覧は、期間の外の記録でも、いちばん新しい記録と件数で届いているかがわかる
    const list = await api<{ weights: unknown[]; latest: { kg: number; date: string } | null; total: number }>(`/weights?person=${self.id}&from=${addDays(today, -6)}&to=${today}`);
    expect(list).toMatchObject({ weights: [], latest: { kg: 70, date: old }, total: 1 });
  });
});
