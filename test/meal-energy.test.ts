/**
 * 食事記録: 消費カロリーの内訳(筋トレ1回の分・運動しない日の維持カロリー。2026-12-11 にメッツで出す形に作り直した)と、グラフの期間・ページ(2026-12-10)のテスト。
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
import { addDays } from "../src/features/meal/shared/analysis";
import { estimateBase, EXERCISE_METS_DEFAULT, EXERCISE_MINUTES_DEFAULT, exerciseKcal, isExerciseMets, walkingExtraKcal, type EnergyDay } from "../src/features/meal/shared/energy";
import { bucketize, bucketPoint, chunkRange, chunksFor, summarize, TIMELINE_MAX_BUCKETS, timelineBuckets, TREND_MAX_DAYS, trendPeriod } from "../src/features/meal/shared/trend";
import type { EnergyState, Person, TrendDay } from "../src/features/meal/shared/types";
import { createFakeD1 } from "./helpers/fake-d1";

/** 架空の4週: 歩数と筋トレの有無(週3回)。体重は 70kg 前後 */
function fourWeeks({ steps = true }: { steps?: boolean } = {}): EnergyDay[] {
  return Array.from({ length: 28 }, (_, i) => ({
    date: addDays("2026-10-01", i),
    weight: i % 5 === 0 ? null : 70,
    steps: steps ? 6000 + (i % 4) * 1000 : null,
    exercised: i % 7 < 3,
    exerciseMinutes: null,
  }));
}

describe("消費カロリーの内訳", () => {
  it("歩行で増えた分は (3 − 1) メッツ × 時間 × 体重", () => {
    expect(walkingExtraKcal(8000, 72)).toBe(192);
    expect(walkingExtraKcal(0, 72)).toBe(0);
  });

  it("1回の筋トレの分は (メッツ − 1) × 時間 × 体重。時間の記録が無ければ 1.5 時間", () => {
    expect(EXERCISE_MINUTES_DEFAULT).toBe(90);
    expect(exerciseKcal(EXERCISE_METS_DEFAULT, null, 70)).toBe(263); // 2.5 × 1.5 × 70 = 262.5
    expect(exerciseKcal(6, null, 70)).toBe(525);
    // 筋トレ記録機能から時間が入れば、その時間で数える
    expect(exerciseKcal(3.5, 60, 70)).toBe(175);
  });

  it("メッツは 1.5〜12 の数だけ受け付ける", () => {
    expect(isExerciseMets(3.5)).toBe(true);
    expect(isExerciseMets(1.5)).toBe(true);
    expect(isExerciseMets(12)).toBe(true);
    expect(isExerciseMets(1)).toBe(false);
    expect(isExerciseMets(13)).toBe(false);
    expect(isExerciseMets("3.5")).toBe(false);
    expect(isExerciseMets(Number.NaN)).toBe(false);
  });

  it("運動しない日 = 推定維持カロリー − 4週の歩行の分の平均 − 4週の筋トレの分の平均", () => {
    const days = fourWeeks();
    const walkAvg = days.reduce((s, d) => s + walkingExtraKcal(d.steps!, d.weight ?? 70), 0) / 28;
    const exerciseDays = days.filter((d) => d.exercised).length;
    expect(exerciseDays).toBe(12);
    const exerciseAvg = (exerciseKcal(3.5, null, 70) * exerciseDays) / 28;
    expect(estimateBase(2500, days, 70, 3.5)).toEqual({
      status: "ok",
      kcal: Math.round(2500 - walkAvg - exerciseAvg),
      walkAvg: Math.round(walkAvg),
      exerciseAvg: Math.round(exerciseAvg),
      exerciseDays,
      stepsDays: 28,
    });
    // メッツを上げると、筋トレの分が増えて、運動しない日の分が減る
    const high = estimateBase(2500, days, 70, 6);
    expect(high.status === "ok" && high.exerciseAvg).toBe(Math.round((525 * exerciseDays) / 28));
    // 時間の記録がある日は、その時間で数える
    const timed = days.map((d) => (d.exercised ? { ...d, exerciseMinutes: 60 } : d));
    const t = estimateBase(2500, timed, 70, 3.5);
    expect(t.status === "ok" && t.exerciseAvg).toBe(Math.round((175 * exerciseDays) / 28));
  });

  it("歩数が無ければ歩行の分は 0。推定維持カロリーが無ければ出さない", () => {
    const days = fourWeeks({ steps: false });
    expect(estimateBase(2500, days, 70, 3.5)).toMatchObject({ status: "ok", walkAvg: 0, stepsDays: 0 });
    expect(estimateBase(null, days, 70, 3.5)).toEqual({ status: "no_measured" });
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
  const featureApi = (feature: string) => async <T>(path: string, method = "GET", body?: unknown): Promise<T> => {
    const response = (await core.fetch!(
      new Request(`http://localhost/api/f/${feature}${path}`, {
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
  const api = featureApi("meal");
  const self = (await api<Person[]>("/people")).find((p) => p.isSelf)!;
  return { api, self, trainingApi: featureApi("training") };
}

const jstToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());

describe("運動した・グラフの API", () => {
  it("「運動した」の印を付けて外す。新しい目安を返す", async () => {
    const { api, self } = await setup();
    const today = jstToday();
    const on = await api<EnergyState>("/exercise", "PUT", { personId: self.id, date: today, done: true });
    // 記録が無いので推定はまだ出ない。筋トレの分は標準のメッツと 1.5 時間で、体重が無いので出ない
    expect(on).toMatchObject({
      exercised: true,
      exercise: { mets: EXERCISE_METS_DEFAULT, metsIsDefault: true, minutes: 90, minutesRecorded: false, kcal: null },
      base: { status: "no_measured" },
      dayEstimate: null,
    });
    expect((await api<EnergyState>(`/energy?person=${self.id}&date=${today}`)).exercised).toBe(true);
    // 同じ印を2回付けても1つ
    await api("/exercise", "PUT", { personId: self.id, date: today, done: true });
    const off = await api<EnergyState>("/exercise", "PUT", { personId: self.id, date: today, done: false });
    expect(off.exercised).toBe(false);
    await expect(api("/exercise", "PUT", { personId: self.id, date: today, done: "yes" })).rejects.toThrow("400");
    await expect(api("/exercise", "PUT", { personId: self.id, date: "x", done: true })).rejects.toThrow("400");
  });

  it("筋トレ記録のある日は、その時間とメッツを使う(2026-12-16)。無い日は「した」の印のまま", async () => {
    const { api, self, trainingApi } = await setup();
    const today = jstToday();
    await api("/weights", "POST", { personId: self.id, date: today, time: "07:00", kg: 70 });
    // ベンチプレス 3セット(時刻が近いので、最初から最後まで + 最後の休憩 240秒)
    for (let i = 0; i < 3; i++) await trainingApi("/sets", "POST", { date: today, exerciseId: "bench_press", weight: 60, reps: 10, restSeconds: 240 });
    const state = await api<EnergyState>(`/energy?person=${self.id}&date=${today}`);
    expect(state.exercised).toBe(true);
    expect(state.exercise).toMatchObject({ mets: 5, fromTraining: true, minutesRecorded: true, metsIsDefault: false });
    expect(state.exercise.minutes).toBeGreaterThanOrEqual(4);
    expect(state.exercise.minutes).toBeLessThan(4.2);
    expect(state.exercise.kcal).toBe(Math.round(4 * (state.exercise.minutes / 60) * 70));
    // 筋トレ記録の無い日は、これまでどおり
    const yesterday = addDays(today, -1);
    const marked = await api<EnergyState>("/exercise", "PUT", { personId: self.id, date: yesterday, done: true });
    expect(marked.exercise).toMatchObject({ mets: 3.5, fromTraining: false, minutes: 90 });
  });

  it("筋トレのメッツを人ごとに変える。体重があれば1回の分を出す", async () => {
    const { api, self } = await setup();
    const today = jstToday();
    await api("/weights", "POST", { personId: self.id, date: today, time: "07:00", kg: 70 });
    await api("/exercise", "PUT", { personId: self.id, date: today, done: true });
    const before = await api<EnergyState>(`/energy?person=${self.id}&date=${today}`);
    expect(before.exercise).toMatchObject({ mets: 3.5, kcal: 263 });
    const people = await api<Person[]>(`/people/${self.id}`, "PATCH", { exerciseMets: 6 });
    expect(people.find((p) => p.id === self.id)!.exerciseMets).toBe(6);
    const after = await api<EnergyState>(`/energy?person=${self.id}&date=${today}`);
    expect(after.exercise).toMatchObject({ mets: 6, metsIsDefault: false, kcal: 525 });
    await expect(api(`/people/${self.id}`, "PATCH", { exerciseMets: 20 })).rejects.toThrow("400");
    await expect(api(`/people/${self.id}`, "PATCH", { exerciseMets: "6" })).rejects.toThrow("400");
    // null で標準に戻す
    const reset = await api<Person[]>(`/people/${self.id}`, "PATCH", { exerciseMets: null });
    expect(reset.find((p) => p.id === self.id)!.exerciseMets).toBeNull();
    expect((await api<EnergyState>(`/energy?person=${self.id}&date=${today}`)).exercise.metsIsDefault).toBe(true);
  });

  it("4週の記録から、運動しない日の維持カロリーと、その日の消費の内訳を出す", async () => {
    const { api, self } = await setup();
    const today = jstToday();
    const header = "日付\t曜日\tタンパク質目標(g)\tタンパク質記録(g)\t脂質目標(g)\t脂質記録(g)\t炭水化物目標(g)\t炭水化物記録(g)\tPFC換算目標(kcal)\tPFC換算記録(kcal)\t筋トレ有無";
    const dates = Array.from({ length: 28 }, (_, i) => addDays(today, i - 28));
    const rows = dates.map((d, i) => `${d.replaceAll("-", "/")}\t\t150\t150\t60\t60\t300\t300\t2,400\t2,400\t${i % 7 < 3 ? "⚪︎" : ""}`);
    await api("/health/sheet", "POST", { text: [header, ...rows].join("\n") });
    // 体重は変わらない(= 食べた分を全部使っている)
    for (const date of [dates[0]!, dates[13]!, dates[27]!, today]) await api("/weights", "POST", { personId: self.id, date, time: "07:00", kg: 70 });
    await api("/exercise", "PUT", { personId: self.id, date: today, done: true });
    const state = await api<EnergyState>(`/energy?person=${self.id}&date=${today}`);
    expect(state.measured).toMatchObject({ status: "ok", kcal: 2400 });
    const exerciseDays = dates.filter((_, i) => i % 7 < 3).length;
    const exerciseAvg = (263 * exerciseDays) / 28;
    expect(state.base).toEqual({ status: "ok", kcal: Math.round(2400 - exerciseAvg), walkAvg: 0, exerciseAvg: Math.round(exerciseAvg), exerciseDays, stepsDays: 0 });
    const base = Math.round(2400 - exerciseAvg);
    expect(state.dayEstimate).toEqual({ kcal: base + 263, base, walking: 0, exercise: 263 });
    // 今日はまだ何も食べていない
    expect(state.intake).toBe(0);
    // 筋トレしない日は、運動しない日の維持カロリーだけ
    await api("/exercise", "PUT", { personId: self.id, date: today, done: false });
    expect((await api<EnergyState>(`/energy?person=${self.id}&date=${today}`)).dayEstimate).toEqual({ kcal: base, base, walking: 0, exercise: 0 });
    // 先の日は、食べた分が無い
    expect((await api<EnergyState>(`/energy?person=${self.id}&date=${addDays(today, 1)}`)).intake).toBeNull();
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
