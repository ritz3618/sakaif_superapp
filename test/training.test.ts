/**
 * 筋トレ記録(2026-12-16。段階1の最初の形)のサーバー側のテスト。架空のデータだけを使う。
 * - セットの追加・回数の入力・負荷量・自重の種目の体重(サカミルの書き出しから)
 * - 前回のコピー(重さまで)・自己ベスト・その日の合計・ホームの集計
 */
import { describe, expect, it } from "vitest";
import { createCore } from "../src/core/server";
import { sharedData } from "../src/core/server/data";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";
import type { Env } from "../src/core/server/env";
import { jstDate } from "../src/core/shared/time";
import { features } from "../src/features/registry";
import { featureMigrations } from "../src/features/registry.migrations";
import { featureServers } from "../src/features/registry.server";
import { weekStart } from "../src/features/training/server/service";
import type { DayState, ExerciseState, HomeState, SelectState } from "../src/features/training/shared/types";
import { calendarCells } from "../src/features/training/web/format";
import { createFakeD1 } from "./helpers/fake-d1";

let setupCount = 0;

async function setup() {
  setupCount += 1;
  const db = createFakeD1();
  await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
  const core = createCore({ features, servers: featureServers, featureMigrations });
  const env = {
    DB: db,
    ASSETS: { fetch: async () => new Response("") } as unknown as Fetcher,
    AUTH_MODE: "dev",
    DEV_USER_EMAIL: `training-${setupCount}@example.invalid`,
  } as Env;
  const api = async <T>(path: string, method = "GET", body?: unknown): Promise<T> => {
    const response = (await core.fetch!(
      new Request(`http://localhost/api/f/training${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }) as never,
      env,
      {} as ExecutionContext,
    )) as Response;
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
    return (await response.json()) as T;
  };
  // ログインした人を作る
  await api<HomeState>("/home");
  const userId = (await db.prepare("SELECT id FROM core_users").first<{ id: number }>())!.id;
  /** サカミルが書き出す体重(共通データ meal_weight)の代わり */
  const putWeight = (date: string, kg: number) =>
    sharedData(db, ["meal_weight"]).upsert("meal_weight", [
      { id: `${userId}:${date}`, kind: `weight:${userId}`, recordedAt: `${date}T07:00:00+09:00`, value: kg, unit: "kg" },
    ]);
  return { db, api, userId, putWeight };
}

describe("筋トレ記録", () => {
  it("セットを足して回数を入れると実績になり、負荷量が残る", async () => {
    const { api } = await setup();
    const date = "2026-12-10";
    let s = await api<ExerciseState>("/sets", "POST", { date, exerciseId: "bench_press", weight: 60, reps: 10 });
    expect(s.sets).toHaveLength(1);
    expect(s.sets[0]).toMatchObject({ seq: 1, weight: 60, reps: 10, load: 600 });
    expect(s.sets[0]!.doneAt).not.toBeNull();

    s = await api<ExerciseState>("/sets", "POST", { date, exerciseId: "bench_press", weight: 60, reps: null });
    expect(s.sets[1]).toMatchObject({ seq: 2, reps: null, load: null, doneAt: null });
    s = await api<ExerciseState>(`/sets/${s.sets[1]!.id}`, "PATCH", { reps: 8, restSeconds: 120 });
    expect(s.sets[1]).toMatchObject({ reps: 8, load: 480, restSeconds: 120 });

    // ダンベルは両手の合計 × 回数
    s = await api<ExerciseState>("/sets", "POST", { date, exerciseId: "dumbbell_press", weight: 40, reps: 10 });
    expect(s.sets[0]!.load).toBe(400);

    const day = await api<DayState>(`/day/${date}`);
    expect(day.exercises.map((e) => e.exerciseId)).toEqual(["bench_press", "dumbbell_press"]);
    expect(day.totals).toMatchObject({ exercises: 2, sets: 3, reps: 28, load: 1480 });
  });

  it("誤った入力は受け付けない", async () => {
    const { api } = await setup();
    await expect(api("/sets", "POST", { date: "2026-12-10", exerciseId: "no_such", weight: 10, reps: 1 })).rejects.toThrow("400");
    await expect(api("/sets", "POST", { date: "2026/12/10", exerciseId: "bench_press", weight: 10, reps: 1 })).rejects.toThrow("400");
    await expect(api("/sets", "POST", { date: "2026-12-10", exerciseId: "bench_press", weight: -1, reps: 1 })).rejects.toThrow("400");
  });

  it("自重の種目は、その日(無ければ前)の体重で数え、その日の体重が後から届いたら入れ替える", async () => {
    const { api, putWeight } = await setup();
    // 体重が無いと、負荷量は空
    let s = await api<ExerciseState>("/sets", "POST", { date: "2026-12-09", exerciseId: "pull_up", weight: null, reps: 10 });
    expect(s.sets[0]!.load).toBeNull();
    expect(s.bodyKg).toBeNull();

    await putWeight("2026-12-08", 70);
    s = await api<ExerciseState>("/sets", "POST", { date: "2026-12-10", exerciseId: "pull_up", weight: 10, reps: 8 });
    expect(s.bodyKg).toBe(70);
    expect(s.sets[0]!.load).toBeCloseTo((70 * 0.95 + 10) * 8);

    // その日の体重が届くと、その日の記録だけ入れ替わる
    await putWeight("2026-12-10", 72);
    s = await api<ExerciseState>("/exercise/2026-12-10/pull_up");
    expect(s.sets[0]!.bodyKg).toBe(72);
    expect(s.sets[0]!.load).toBeCloseTo((72 * 0.95 + 10) * 8);
    // 体重が無かった日の記録は、あとで届いたそれより前の体重(12/8)で埋まる
    const before = await api<ExerciseState>("/exercise/2026-12-09/pull_up");
    expect(before.sets[0]!.load).toBeCloseTo(70 * 0.95 * 10);
  });

  it("前回のコピーは重さまで。回数は空のまま。自己ベストを出す", async () => {
    const { api } = await setup();
    await api("/sets", "POST", { date: "2026-12-01", exerciseId: "lat_pulldown", weight: 70, reps: 12 });
    await api("/sets", "POST", { date: "2026-12-01", exerciseId: "lat_pulldown", weight: 75, reps: 8 });
    await api("/sets", "POST", { date: "2026-12-05", exerciseId: "lat_pulldown", weight: 54, reps: 13 });

    const s = await api<ExerciseState>("/copy", "POST", { date: "2026-12-10", exerciseId: "lat_pulldown" });
    expect(s.last?.date).toBe("2026-12-05");
    expect(s.sets.map((x) => [x.weight, x.reps])).toEqual([[54, null]]);
    // 2回目のコピーは何もしない
    const again = await api<ExerciseState>("/copy", "POST", { date: "2026-12-10", exerciseId: "lat_pulldown" });
    expect(again.sets).toHaveLength(1);

    expect(s.max.weight).toMatchObject({ weight: 75, reps: 8, date: "2026-12-01" });
    expect(s.max.reps).toMatchObject({ weight: 54, reps: 13 });
    // 推定1RM は12回以下から: 75 × (1 + 8/40) = 90 > 70 × 1.3 = 91 ではなく 91 が最大
    expect(s.max.oneRm).toMatchObject({ weight: 70, reps: 12 });
    expect(s.max.oneRm!.oneRm).toBeCloseTo(91);

    // 予定(回数なし)は、その日の合計とカレンダーに数えない
    const day = await api<DayState>("/day/2026-12-10");
    expect(day.totals.sets).toBe(0);
  });

  it("ホームの集計(7日間・28日間・これまで・週ごと・カレンダー)と、種目の選択の経過", async () => {
    const { api } = await setup();
    const today = jstDate(new Date());
    const add = (daysAgo: number, weight: number) => {
      const d = new Date(Date.now() - daysAgo * 86_400_000);
      return api("/sets", "POST", { date: jstDate(d), exerciseId: "barbell_squat", weight, reps: 10 });
    };
    await add(0, 100);
    await add(10, 50);
    await add(40, 10);
    const home = await api<HomeState>("/home");
    expect(home.today).toBe(today);
    expect(home.load7).toBe(1000);
    expect(home.load28).toBe(1500);
    expect(home.loadTotal).toBe(1600);
    expect(home.totalDays).toBe(3);
    expect(home.weeks).toHaveLength(6);
    expect(home.weeks[0]!.start).toBe(weekStart(today));
    expect(home.weeks[0]!.load).toBe(1000);
    expect(home.trainedDates).toContain(today);
    expect(home.todayExercises.map((e) => e.exerciseId)).toEqual(["barbell_squat"]);
    expect(home.todayExercises[0]!.sets[0]!.weight).toBe(100);

    const select = await api<SelectState>(`/select/${today}`);
    expect(Object.keys(select.lastDoneAt)).toEqual(["barbell_squat"]);
  });

  it("カレンダーは月の1日を含む週の日曜から42マス", () => {
    const cells = calendarCells("2026-12");
    expect(cells).toHaveLength(42);
    expect(cells[0]).toBe("2026-11-29");
    expect(cells[2]).toBe("2026-12-01");
    expect(cells[41]).toBe("2027-01-09");
    expect(calendarCells("2026-11")[0]).toBe("2026-11-01");
  });

  it("週の初めは日曜", () => {
    expect(weekStart("2026-12-16")).toBe("2026-12-13");
    expect(weekStart("2026-12-13")).toBe("2026-12-13");
  });

  it("休憩の通知の予約は、Durable Objects が無い環境では予約しない", async () => {
    const { api } = await setup();
    const r = await api<{ scheduled: boolean }>("/rest", "POST", { seconds: 90, delaySeconds: 92, date: "2026-12-10", exerciseId: "bench_press" });
    expect(r.scheduled).toBe(false);
    await expect(api("/rest", "POST", { seconds: 0, date: "2026-12-10", exerciseId: "bench_press" })).rejects.toThrow("400");
  });
});
