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
import { addDays, jstDate } from "../src/core/shared/time";
import { features } from "../src/features/registry";
import { featureMigrations } from "../src/features/registry.migrations";
import { featureServers } from "../src/features/registry.server";
import { weekStart } from "../src/features/training/server/service";
import { buildCatalog, partCharges, type CatalogData } from "../src/features/training/shared/catalog";
import type { AnalysisState, DayState, ExerciseState, HistoryState, HomeState, ImportResult, PhotoInfo, SelectState } from "../src/features/training/shared/types";
import { addLabel, calendarCells, continueLabel, minutesLabel, timeLeft } from "../src/features/training/web/format";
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
  const api = async <T>(path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}): Promise<T> => {
    const response = (await core.fetch!(
      new Request(`http://localhost/api/f/training${path}`, {
        method,
        headers: { "Content-Type": "application/json", ...headers },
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
  /** 筋トレ記録が共通データに書いた、日ごとの時間とメッツ */
  const daySummary = async (date: string) => {
    const [r] = await sharedData(db, []).query("training_day", { kinds: [`training:${userId}`], from: `${date}T00:00:00+09:00`, to: `${date}T00:00:01+09:00` });
    return r ? { minutes: r.value, ...(JSON.parse(r.payload ?? "{}") as { mets: number | null; sets: number }) } : null;
  };
  return { db, api, userId, putWeight, daySummary };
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
    // 前後の記録のある日(予定だけの日は飛ばす)と、その日より前の推定1RM のいちばん大きい値(12回以下から)
    expect(day.prevDate).toBe("2026-12-05");
    expect(day.nextDate).toBeNull();
    expect(day.bests.lat_pulldown).toBeCloseTo(91);
    const first = await api<DayState>("/day/2026-12-01");
    expect(first.prevDate).toBeNull();
    expect(first.nextDate).toBe("2026-12-05");
    expect(first.monthCount).toBe(1);
    expect(day.monthCount).toBe(2);
    // その日の分は入れない(初めての日は、前の記録が無い)
    expect(first.bests.lat_pulldown).toBeUndefined();

    const history = await api<HistoryState>("/history?month=2026-12");
    expect(history.days.map((d) => d.date)).toEqual(["2026-12-01", "2026-12-05"]);
    expect(history.days[0]!.exerciseIds).toEqual(["lat_pulldown"]);
  });

  it("ホームの集計(7日間・表示している月・これまで・週ごと・カレンダー)と、種目の選択の経過", async () => {
    const { api } = await setup();
    const today = jstDate(new Date());
    const added: { date: string; load: number }[] = [];
    const add = (daysAgo: number, weight: number) => {
      const date = jstDate(new Date(Date.now() - daysAgo * 86_400_000));
      added.push({ date, load: weight * 10 });
      return api("/sets", "POST", { date, exerciseId: "barbell_squat", weight, reps: 10 });
    };
    const monthLoad = (month: string) => added.filter((a) => a.date.startsWith(month)).reduce((s, a) => s + a.load, 0);
    await add(0, 100);
    await add(10, 50);
    await add(40, 10);
    const home = await api<HomeState>("/home");
    expect(home.today).toBe(today);
    expect(home.load7).toBe(1000);
    expect(home.loadMonth).toBe(monthLoad(today.slice(0, 7)));
    // 月をめくると、その月の負荷量になる
    const old = added[2]!.date.slice(0, 7);
    const oldHome = await api<HomeState>(`/home?month=${old}`);
    expect(oldHome.month).toBe(old);
    expect(oldHome.loadMonth).toBe(monthLoad(old));
    expect(oldHome.trainedDates).toContain(added[2]!.date);
    expect(home.loadTotal).toBe(1600);
    expect(home.totalDays).toBe(3);
    expect(home.weeks).toHaveLength(5);
    expect(home.weeks[0]!.start).toBe(weekStart(today));
    expect(home.weeks[0]!.load).toBe(1000);
    expect(home.trainedDates).toContain(today);

    const select = await api<SelectState>(`/select/${today}`);
    expect(Object.keys(select.lastDates)).toEqual(["barbell_squat"]);
  });

  it("部位の最後の日と7日間のセット数は、全期間を集計していたときと同じ(2026-12-20。読み取り行数を減らした書き方)", async () => {
    const { db, userId } = await setup();
    const other = userId + 1;
    const ids = ["bench_press", "deadlift", "barbell_squat", "pull_up", "a_custom"];
    const insert = db.prepare(
      "INSERT INTO training_sets (user_id, date, exercise_id, seq, weight, reps, load, kind, created_at, updated_at) VALUES (?, ?, ?, ?, 60, ?, 600, ?, 'x', 'x')",
    );
    let seed = 7;
    const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const rows = [];
    for (let i = 0; i < 400; i++) {
      const date = addDays("2026-12-20", 10 - rand(120)); // 未来の日も混ぜる
      const reps = rand(5) === 0 ? null : 10; // 予定(回数が空)
      const kind = ["up", "drop", null, null, null][rand(5)]!;
      rows.push(insert.bind(rand(4) === 0 ? other : userId, date, ids[rand(ids.length)]!, i, reps, kind));
    }
    await db.batch(rows);
    const { exerciseActivity } = await import("../src/features/training/server/service");
    for (const date of ["2026-12-20", "2026-12-01", "2026-09-01", "2026-08-01"]) {
      const old = await db
        .prepare(
          "SELECT exercise_id, MAX(date) AS date, SUM(CASE WHEN date >= ? AND kind IS NULL THEN 1 ELSE 0 END) AS week FROM training_sets WHERE user_id = ? AND reps IS NOT NULL AND date <= ? GROUP BY exercise_id",
        )
        .bind(addDays(date, -6), userId, date)
        .all<{ exercise_id: string; date: string; week: number }>();
      const expected = {
        lastDates: Object.fromEntries(old.results.map((r) => [r.exercise_id, r.date])),
        weekSets: Object.fromEntries(old.results.filter((r) => r.week > 0).map((r) => [r.exercise_id, r.week])),
      };
      expect(await exerciseActivity(db, userId, date), date).toEqual(expected);
    }
    expect(await exerciseActivity(db, userId + 9, "2026-12-20")).toEqual({ lastDates: {}, weekSets: {} });
  });

  it("ホームの累計は、今月より前の分を控え、過去の日のセットが変わったら数え直す(2026-12-20)", async () => {
    const { api, db, putWeight } = await setup();
    const today = jstDate(new Date());
    const past = addDays(today, -40); // 必ず今月より前
    const cached = async () => (await db.prepare("SELECT value FROM training_prefs WHERE kind = 'meta' AND key = 'totals'").first<{ value: string }>())?.value ?? null;
    const home = () => api<HomeState>("/home");

    const a = await api<ExerciseState>("/sets", "POST", { date: past, exerciseId: "barbell_squat", weight: 100, reps: 10 });
    await api("/sets", "POST", { date: today, exerciseId: "barbell_squat", weight: 50, reps: 10 });
    let h = await home();
    expect([h.loadTotal, h.totalDays]).toEqual([1500, 2]);
    expect(JSON.parse((await cached())!)).toMatchObject({ before: `${today.slice(0, 7)}-01`, load: 1000, days: 1 });
    // 今月のセットは、控えを消さずに足される
    await api("/sets", "POST", { date: today, exerciseId: "barbell_squat", weight: 10, reps: 10 });
    expect(await cached()).not.toBeNull();
    h = await home();
    expect([h.loadTotal, h.totalDays]).toEqual([1600, 2]);

    // 過去の日の修正・追加・削除
    await api(`/sets/${a.sets[0]!.id}`, "PATCH", { reps: 5 });
    expect(await cached()).toBeNull();
    expect((await home()).loadTotal).toBe(1100);
    const b = await api<ExerciseState>("/sets", "POST", { date: addDays(past, -1), exerciseId: "barbell_squat", weight: 20, reps: 10 });
    h = await home();
    expect([h.loadTotal, h.totalDays]).toEqual([1300, 3]);
    await api(`/sets/${b.sets[0]!.id}`, "DELETE");
    h = await home();
    expect([h.loadTotal, h.totalDays]).toEqual([1100, 2]);

    // 自重の種目は、あとで届いた体重で負荷量が変わる(その日を開いたとき)
    await api("/sets", "POST", { date: past, exerciseId: "push_up", weight: null, reps: 10 });
    expect((await home()).loadTotal).toBe(1100);
    await putWeight(past, 60);
    await api<DayState>(`/day/${past}`);
    expect((await home()).loadTotal).toBeCloseTo(1100 + 60 * 0.65 * 10);
  });

  it("ホームの登録ボタンは、今日なら「今日」、前の日なら日付(年が違えば年も)", () => {
    expect(addLabel("2026-12-17", "2026-12-17")).toBe("＋ 今日のトレーニング追加");
    expect(addLabel("2026-12-16", "2026-12-17")).toBe("＋ 12月16日(水)のトレーニングを登録");
    expect(addLabel("2025-12-31", "2026-01-02")).toBe("＋ 2025年12月31日(水)のトレーニングを登録");
  });

  it("カレンダーは月の1日を含む週の日曜から、最後の日を含む週の土曜まで", () => {
    const cells = calendarCells("2026-12");
    expect(cells).toHaveLength(35);
    expect(cells[0]).toBe("2026-11-29");
    expect(cells[2]).toBe("2026-12-01");
    expect(cells.at(-1)).toBe("2027-01-02");
    expect(calendarCells("2026-11")[0]).toBe("2026-11-01");
    expect(calendarCells("2026-11").at(-1)).toBe("2026-12-05");
    // 2026年2月は日曜に始まり土曜に終わるので4週
    expect(calendarCells("2026-02")).toHaveLength(28);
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

  it("セットを足す・直す・消すたびに、その日の時間とメッツを共通データに書く(サカミル用)", async () => {
    const { api, daySummary } = await setup();
    const date = "2026-12-11";
    let s = await api<ExerciseState>("/sets", "POST", { date, exerciseId: "bench_press", weight: 60, reps: 10, restSeconds: 120 });
    let summary = await daySummary(date);
    expect(summary).toMatchObject({ sets: 1, mets: 5 });
    expect(summary!.minutes).toBeCloseTo(2);
    s = await api<ExerciseState>(`/sets/${s.sets[0]!.id}`, "DELETE");
    summary = await daySummary(date);
    // 記録が無くなった日は 0 分で残す
    expect(summary).toMatchObject({ minutes: 0, sets: 0, mets: null });
    const day = await api<DayState>(`/day/${date}`);
    expect(day.totals).toMatchObject({ minutes: 0, mets: null });
  });

  it("種目を足す・直す・消す(記録がある種目は消せず、記録の仕方も変えられない)", async () => {
    const { api } = await setup();
    const added = await api<{ id: string; catalog: CatalogData }>("/exercises", "POST", { name: " アダクション ", part: "c:legs:内もも", method: "weight" });
    expect(added.id).toMatch(/^u_\d+$/);
    expect(added.catalog.custom).toEqual([{ id: added.id, name: "アダクション", part: "c:legs:内もも", method: "weight", bodyFactor: null }]);
    // 決まっている部位と同じ名前は、その部位にそろえる
    const side = await api<{ id: string; catalog: CatalogData }>("/exercises", "POST", { name: "横の何か", part: "c:shoulders:横", method: "bodyweight" });
    expect(side.catalog.custom[1]).toMatchObject({ part: "shoulder_side", bodyFactor: 1 });

    await expect(api("/exercises", "POST", { name: "", part: "legs", method: "weight" })).rejects.toThrow("400");
    await expect(api("/exercises", "POST", { name: "x", part: "c:neck:首", method: "weight" })).rejects.toThrow("400");
    await expect(api("/exercises", "POST", { name: "x", part: "legs", method: "rocket" })).rejects.toThrow("400");

    // 足した種目で記録できる
    let s = await api<ExerciseState>("/sets", "POST", { date: "2026-12-10", exerciseId: added.id, weight: 40, reps: 12 });
    expect(s.sets[0]!.load).toBe(480);
    s = await api<ExerciseState>(`/exercise/2026-12-10/${added.id}`);
    expect(s.sets).toHaveLength(1);

    const renamed = await api<{ catalog: CatalogData }>(`/exercises/${added.id}`, "PATCH", { name: "アダクション(マシン)" });
    expect(renamed.catalog.custom[0]!.name).toBe("アダクション(マシン)");
    await expect(api(`/exercises/${added.id}`, "PATCH", { method: "dumbbell" })).rejects.toThrow("409");
    await expect(api(`/exercises/${added.id}`, "DELETE")).rejects.toThrow("409");
    const removed = await api<{ catalog: CatalogData }>(`/exercises/${side.id}`, "DELETE");
    expect(removed.catalog.custom.map((c) => c.id)).toEqual([added.id]);
    await expect(api("/exercises/bench_press", "DELETE")).rejects.toThrow("404");
  });

  it("種目の部位の変更と、下の部位で区切る設定は人ごと", async () => {
    const { api } = await setup();
    let r = await api<{ catalog: CatalogData }>("/parts/barbell_squat", "PUT", { part: "legs_glutes" });
    expect(r.catalog.overrides).toEqual({ barbell_squat: "legs_glutes" });
    // 初期値に戻すと、変更を消す
    r = await api<{ catalog: CatalogData }>("/parts/barbell_squat", "PUT", { part: "legs_quads" });
    expect(r.catalog.overrides).toEqual({});
    await expect(api("/parts/barbell_squat", "PUT", { part: "nowhere" })).rejects.toThrow("400");
    await expect(api("/parts/u_1", "PUT", { part: "legs" })).rejects.toThrow("404");

    r = await api<{ catalog: CatalogData }>("/grouped", "PUT", { grouped: ["shoulders", "chest", "shoulders"] });
    // 並びは上の部位の順
    expect(r.catalog.grouped).toEqual(["chest", "shoulders"]);
    await expect(api("/grouped", "PUT", { grouped: ["neck"] })).rejects.toThrow("400");
    const again = await api<CatalogData>("/catalog");
    expect(again.grouped).toEqual(["chest", "shoulders"]);
  });

  it("標準で出す種目: 部位ごとに選べて、10まで。ほかの部位の種目は入れられず、初期に戻せる", async () => {
    const { api } = await setup();
    let r = await api<{ catalog: CatalogData }>("/shown/chest", "PUT", { ids: ["dumbbell_press", "bench_press", "dumbbell_press"] });
    expect(r.catalog.shown?.chest).toEqual(["dumbbell_press", "bench_press"]);
    await expect(api("/shown/chest", "PUT", { ids: ["barbell_squat"] })).rejects.toThrow("400");
    await expect(api("/shown/neck", "PUT", { ids: [] })).rejects.toThrow("400");
    await expect(api("/shown/chest", "PUT", { ids: Array.from({ length: 11 }, () => "bench_press") })).rejects.toThrow("400");
    expect((await api<CatalogData>("/catalog")).shown).toEqual({ chest: ["dumbbell_press", "bench_press"] });
    r = await api<{ catalog: CatalogData }>("/shown/chest", "PUT", { ids: null });
    expect(r.catalog.shown).toEqual({});
  });

  it("部位の目標: 保存すると、種目の一覧とホームの部位の状況に入る。誤った値は 400。初期値に戻せる(PR #93)", async () => {
    const { api } = await setup();
    const today = jstDate(new Date());
    await api("/sets", "POST", { date: today, exerciseId: "machine_shoulder_press", weight: 40, reps: 10 });
    const targets = { values: { shoulders: { on: true, intervalDays: 2, weeklySets: [10, 20] } } };
    let r = await api<{ catalog: CatalogData }>("/targets", "PUT", { targets });
    expect(r.catalog.targets).toEqual(targets);
    const home = await api<HomeState>("/home");
    const charges = partCharges(buildCatalog(r.catalog), home.today, home.weekSets, home.lastDates);
    expect(charges.find((c) => c.key === "shoulders")).toMatchObject({ sets7: 1, daysSince: 0, due: false });
    await expect(api("/targets", "PUT", { targets: { values: { shoulders: { on: true, intervalDays: 2, weeklySets: [30, 20] } } } })).rejects.toThrow("400");
    r = await api<{ catalog: CatalogData }>("/targets", "PUT", { targets: null });
    expect(r.catalog.targets).toBeUndefined();
  });

  it("種目の画面: この日より前の自己ベスト(勝ち条件用)と、休憩の秒数のボタン(設定)", async () => {
    const { api, db, userId } = await setup();
    await api("/sets", "POST", { date: "2026-12-01", exerciseId: "bench_press", weight: 80, reps: 8 });
    let s = await api<ExerciseState>("/sets", "POST", { date: "2026-12-05", exerciseId: "bench_press", weight: 90, reps: 5 });
    // 12/5 の分(90 × 1.125 = 101.25)は入れない。12/1 の 80 × 1.2 = 96
    expect(s.prevBest).toBeCloseTo(96);
    expect(s.max.oneRm!.oneRm).toBeCloseTo(101.25);
    expect(s.timerButtons).toEqual([60, 90, 120, 240]);
    await db
      .prepare("INSERT INTO core_settings (namespace, key, user_id, value, updated_at, updated_by) VALUES ('training', 'timer2', ?, '75', '2026-12-17T00:00:00Z', ?)")
      .bind(userId, userId)
      .run();
    s = await api<ExerciseState>("/exercise/2026-12-01/bench_press");
    expect(s.prevBest).toBeNull();
    expect(s.timerButtons).toEqual([60, 75, 120, 240]);
    // 推定1RM の推移は、その日まで
    expect(s.trend.map((p) => p.date)).toEqual(["2026-12-01"]);
    s = await api<ExerciseState>("/exercise/2026-12-05/bench_press");
    expect(s.trend.map((p) => [p.date, Math.round(p.oneRm * 100) / 100])).toEqual([
      ["2026-12-01", 96],
      ["2026-12-05", 101.25],
    ]);

    // 種目の選択: その日までの最後の日と、7日間のセット数
    await api("/sets", "POST", { date: "2026-12-05", exerciseId: "bench_press", weight: 80, reps: 8 });
    await api("/sets", "POST", { date: "2026-11-20", exerciseId: "lat_pulldown", weight: 50, reps: 10 });
    let sel = await api<SelectState>("/select/2026-12-06");
    expect(sel.lastDates).toEqual({ bench_press: "2026-12-05", lat_pulldown: "2026-11-20" });
    expect(sel.weekSets).toEqual({ bench_press: 3 });
    sel = await api<SelectState>("/select/2026-12-02");
    expect(sel.lastDates).toEqual({ bench_press: "2026-12-01", lat_pulldown: "2026-11-20" });
    expect(sel.weekSets).toEqual({ bench_press: 1 });
  });

  it("タグ: その日のその種目に1つ。セットは引き継ぎ、前回・自己ベスト・推移は同じタグどうしで比べる", async () => {
    const { api } = await setup();
    // 12/1 はパラレル、12/3 はワイド、12/5 はタグなし
    let s = await api<ExerciseState>("/tag", "PUT", { date: "2026-12-01", exerciseId: "lat_pulldown", tag: " パラレル " });
    expect(s.tag).toBe("パラレル");
    expect(s.sets).toHaveLength(0);
    s = await api<ExerciseState>("/sets", "POST", { date: "2026-12-01", exerciseId: "lat_pulldown", weight: 10, reps: 8, tag: "パラレル" });
    s = await api<ExerciseState>("/sets", "POST", { date: "2026-12-01", exerciseId: "lat_pulldown", weight: 10, reps: 7 });
    expect(s.sets.map((x) => x.tag)).toEqual(["パラレル", "パラレル"]);
    await api("/sets", "POST", { date: "2026-12-03", exerciseId: "lat_pulldown", weight: 20, reps: 5, tag: "ワイド" });
    await api("/sets", "POST", { date: "2026-12-05", exerciseId: "lat_pulldown", weight: 5, reps: 10 });

    // 12/8: タグなしなら全部と比べる
    s = await api<ExerciseState>("/exercise/2026-12-08/lat_pulldown");
    expect(s.tag).toBeNull();
    expect(s.tags).toEqual(["ワイド", "パラレル"]);
    expect(s.last!.date).toBe("2026-12-05");
    // パラレルを選ぶと、パラレルの記録だけ
    s = await api<ExerciseState>("/exercise/2026-12-08/lat_pulldown?tag=" + encodeURIComponent("パラレル"));
    expect(s.tag).toBe("パラレル");
    expect(s.last!.date).toBe("2026-12-01");
    expect(s.max.weight!.entered).toBe(10);
    expect(s.trend.map((p) => p.date)).toEqual(["2026-12-01"]);
    // 前回をコピーすると、タグも引き継ぐ
    s = await api<ExerciseState>("/copy", "POST", { date: "2026-12-08", exerciseId: "lat_pulldown", tag: "パラレル" });
    expect(s.sets.map((x) => [x.weight, x.reps, x.tag])).toEqual([
      [10, null, "パラレル"],
      [10, null, "パラレル"],
    ]);
    // その日のタグを変えると、全部のセットが変わる。消すとタグなし
    s = await api<ExerciseState>("/tag", "PUT", { date: "2026-12-08", exerciseId: "lat_pulldown", tag: "ワイド" });
    expect(s.sets.map((x) => x.tag)).toEqual(["ワイド", "ワイド"]);
    expect(s.last!.date).toBe("2026-12-03");
    s = await api<ExerciseState>("/tag", "PUT", { date: "2026-12-08", exerciseId: "lat_pulldown", tag: null });
    expect(s.sets.map((x) => x.tag)).toEqual([null, null]);
    expect(s.last!.date).toBe("2026-12-05");
    // 長すぎるタグは受け付けない
    await expect(api("/tag", "PUT", { date: "2026-12-08", exerciseId: "lat_pulldown", tag: "あ".repeat(21) })).rejects.toThrow("400");
  });

  it("部位ごとのカレンダー: 月の終わり(今月なら今日)までの12週の、種目ごとのセット数", async () => {
    const { api } = await setup();
    await api("/sets", "POST", { date: "2026-11-29", exerciseId: "bench_press", weight: 60, reps: 10 });
    await api("/sets", "POST", { date: "2026-11-30", exerciseId: "bench_press", weight: 60, reps: 10 });
    await api("/sets", "POST", { date: "2026-11-30", exerciseId: "bench_press", weight: 60, reps: null });
    await api("/sets", "POST", { date: "2026-09-01", exerciseId: "bench_press", weight: 60, reps: 10 });
    const h = await api<HistoryState>("/history?month=2026-11");
    expect(h.weeksEnd).toBe("2026-11-30");
    expect(h.weeks).toHaveLength(12);
    // 11/30(月)の週は 11/29(日)から。予定(回数なし)は数えない。12週前より前は入らない
    expect(h.weeks.at(-1)).toEqual({ start: "2026-11-29", sets: { bench_press: 2 } });
    expect(h.weeks[0]!.start).toBe("2026-09-13");
    expect(h.weeks.slice(0, -1).every((w) => Object.keys(w.sets).length === 0)).toBe(true);
  });

  it("日付をまたいだトレーニング: 前の日の最後のセットから30分以内なら、ホームのボタンは前の日に足す", async () => {
    const { api, db, userId } = await setup();
    const today = jstDate(new Date());
    const yesterday = addDays(today, -1);
    let home = await api<HomeState>("/home");
    expect(home.activeDate).toBe(today);
    await api("/sets", "POST", { date: yesterday, exerciseId: "bench_press", weight: 60, reps: 10 });
    const setDoneAt = (minutesAgo: number) =>
      db.prepare("UPDATE training_sets SET done_at = ? WHERE user_id = ?").bind(new Date(Date.now() - minutesAgo * 60_000).toISOString(), userId).run();
    await setDoneAt(5);
    home = await api<HomeState>("/home");
    expect(home.activeDate).toBe(yesterday);
    await setDoneAt(40);
    home = await api<HomeState>("/home");
    expect(home.activeDate).toBe(today);
    expect(continueLabel("2026-12-16")).toBe("＋ 12月16日(水)のトレーニングを続ける");
    // 今日のトレーニング時間(人のタブの行の右端。2026-12-27)も、続けている前の日の分
    await setDoneAt(5);
    expect(await api<{ date: string; minutes: number }>("/today-time")).toMatchObject({ date: yesterday });
    await setDoneAt(40);
    expect(await api<{ date: string; minutes: number }>("/today-time")).toMatchObject({ date: today, minutes: 0, targetMinutes: null });
  });

  it("今日のトレーニング時間: その日の画面と同じ数え方。予定(回数なし)は数えない(2026-12-27)", async () => {
    const { api } = await setup();
    const today = jstDate(new Date());
    expect(await api("/today-time")).toEqual({ date: today, minutes: 0, targetMinutes: null, startAt: null, lastAt: null });
    await api("/sets", "POST", { date: today, exerciseId: "bench_press", weight: 60, reps: 10, restSeconds: 120 });
    await api("/sets", "POST", { date: today, exerciseId: "bench_press", weight: 60, reps: null, restSeconds: 120 });
    const t = await api<{ date: string; minutes: number }>("/today-time");
    const day = await api<DayState>(`/day/${today}`);
    expect(t.minutes).toBeCloseTo(2);
    expect(t.minutes).toBeCloseTo(day.totals.minutes);
    expect([minutesLabel(0), minutesLabel(44.6), minutesLabel(60), minutesLabel(65)]).toEqual(["0分", "45分", "1時間", "1時間5分"]);
  });

  it("トレーニング時間の起点は、その日の最初のセットの行を作った時刻(2026-12-31)。起点と最後の入力の時刻も返す", async () => {
    const { api, db, userId } = await setup();
    const today = jstDate(new Date());
    const s = await api<ExerciseState>("/sets", "POST", { date: today, exerciseId: "bench_press", weight: 60, reps: null });
    const created = Date.now() - 10 * 60_000;
    await db.prepare("UPDATE training_sets SET created_at = ? WHERE user_id = ?").bind(new Date(created).toISOString(), userId).run();
    await api(`/sets/${s.sets[0]!.id}`, "PATCH", { reps: 10, restSeconds: 60 });
    const t = await api<{ minutes: number; startAt: number; lastAt: number }>("/today-time");
    expect(t.startAt).toBe(created);
    expect(t.lastAt).toBeGreaterThan(created);
    expect(t.minutes).toBeCloseTo((t.lastAt - created) / 60_000 + 1, 1);
    expect(t.minutes).toBeGreaterThan(10.9);
  });

  it("目安のトレーニング時間(2026-12-29): 設定の分を返し、0 は目安なし。家族の分はその人の設定。あと何分・超過", async () => {
    const { api, db, userId } = await setup();
    await db.prepare("INSERT INTO core_users (id, email, display_name, created_at, last_seen_at) VALUES (900, 'kid@example.invalid', NULL, 'x', 'x')").run();
    const kid = { "X-Training-Person": "900" };
    const setTarget = (user: number, v: number) =>
      db
        .prepare("INSERT INTO core_settings (namespace, key, user_id, value, updated_at) VALUES ('training', 'targetMinutes', ?, ?, 'x') ON CONFLICT DO UPDATE SET value = excluded.value")
        .bind(user, String(v))
        .run();
    await setTarget(userId, 60);
    expect((await api<{ targetMinutes: number | null }>("/today-time")).targetMinutes).toBe(60);
    expect((await api<{ targetMinutes: number | null }>("/today-time", "GET", undefined, kid)).targetMinutes).toBeNull();
    await setTarget(900, 45);
    expect((await api<{ targetMinutes: number | null }>("/today-time", "GET", undefined, kid)).targetMinutes).toBe(45);
    await setTarget(userId, 0);
    expect((await api<{ targetMinutes: number | null }>("/today-time")).targetMinutes).toBeNull();
    expect(timeLeft(35.2, 60)).toEqual({ minutes: 25, over: false });
    expect(timeLeft(59.6, 60)).toEqual({ minutes: 0, over: false });
    expect(timeLeft(70.4, 60)).toEqual({ minutes: 10, over: true });
  });

  it("RIR: メインのセットは回数を入れると 0(PR #98)。0〜3 に変えられ、回数を消すと消える。誤った値は受け付けない", async () => {
    const { api } = await setup();
    let s = await api<ExerciseState>("/sets", "POST", { date: "2026-12-10", exerciseId: "bench_press", weight: 60, reps: 10 });
    const id = s.sets[0]!.id;
    expect(s.sets[0]!.rir).toBe(0);
    // 予定のセット(回数なし)は空で、回数を入れたら 0
    s = await api<ExerciseState>("/sets", "POST", { date: "2026-12-10", exerciseId: "bench_press", weight: 60, reps: null });
    expect(s.sets[1]!.rir).toBeNull();
    s = await api<ExerciseState>(`/sets/${s.sets[1]!.id}`, "PATCH", { reps: 8 });
    expect(s.sets[1]!.rir).toBe(0);
    s = await api<ExerciseState>(`/sets/${id}`, "PATCH", { rir: 2 });
    expect(s.sets[0]!.rir).toBe(2);
    await expect(api(`/sets/${id}`, "PATCH", { rir: 4 })).rejects.toThrow("400");
    await expect(api(`/sets/${id}`, "PATCH", { rir: 1.5 })).rejects.toThrow("400");
    s = await api<ExerciseState>(`/sets/${id}`, "PATCH", { reps: null });
    expect(s.sets[0]!.rir).toBeNull();
    // 直した RIR は、重さを変えても残る
    s = await api<ExerciseState>(`/sets/${s.sets[1]!.id}`, "PATCH", { rir: 2 });
    s = await api<ExerciseState>(`/sets/${s.sets[1]!.id}`, "PATCH", { weight: 62.5 });
    expect(s.sets[1]!.rir).toBe(2);
  });

  it("アップ・ドロップとメモ(PR #96): セット数に数えず、負荷量には入れる。RIR は付けない。コピーは種類を引き継ぐ", async () => {
    const { api, daySummary } = await setup();
    const today = jstDate(new Date());
    const date = addDays(today, -1);
    // アップ 1、ふつう 2、ドロップ 1(2セット目に付く)
    let s = await api<ExerciseState>("/sets", "POST", { date, exerciseId: "bench_press", weight: 40, reps: 10, kind: "up" });
    s = await api<ExerciseState>("/sets", "POST", { date, exerciseId: "bench_press", weight: 80, reps: 8 });
    s = await api<ExerciseState>("/sets", "POST", { date, exerciseId: "bench_press", weight: 80, reps: 6 });
    s = await api<ExerciseState>("/sets", "POST", { date, exerciseId: "bench_press", weight: 60, reps: 8 });
    const drop = s.sets[3]!;
    s = await api<ExerciseState>(`/sets/${drop.id}`, "PATCH", { kind: "drop", memo: "  限界まで\n " });
    expect(s.sets.map((x) => x.kind)).toEqual(["up", null, null, "drop"]);
    expect(s.sets[3]!.memo).toBe("限界まで");

    // セット数は 2(その日・部位の7日間・週ごと・サカミルへ)、負荷量は 4セットすべて
    const day = await api<DayState>(`/day/${date}`);
    expect(day.totals.sets).toBe(2);
    expect(day.totals.load).toBe(400 + 640 + 480 + 480);
    const home = await api<HomeState>("/home");
    expect(home.weekSets.bench_press).toBe(2);
    const history = await api<HistoryState>(`/history?month=${date.slice(0, 7)}`);
    expect(history.weeks.reduce((n, w) => n + (w.sets.bench_press ?? 0), 0)).toBe(2);
    expect((await daySummary(date))!.sets).toBe(2);

    // アップとドロップには RIR を付けない(付いていたら消す)
    s = await api<ExerciseState>(`/sets/${s.sets[1]!.id}`, "PATCH", { rir: 1 });
    expect(s.sets[1]!.rir).toBe(1);
    s = await api<ExerciseState>(`/sets/${s.sets[1]!.id}`, "PATCH", { kind: "up" });
    expect(s.sets[1]!.rir).toBeNull();
    s = await api<ExerciseState>(`/sets/${s.sets[1]!.id}`, "PATCH", { kind: null, rir: 0 });
    expect(s.sets[1]).toMatchObject({ kind: null, rir: 0 });
    s = await api<ExerciseState>(`/sets/${s.sets[3]!.id}`, "PATCH", { rir: 0 });
    expect(s.sets[3]!.rir).toBeNull();

    // メモを消す・誤った値
    s = await api<ExerciseState>(`/sets/${drop.id}`, "PATCH", { memo: " " });
    expect(s.sets[3]!.memo).toBeNull();
    await expect(api(`/sets/${drop.id}`, "PATCH", { kind: "warmup" })).rejects.toThrow("400");
    await expect(api(`/sets/${drop.id}`, "PATCH", { memo: "あ".repeat(101) })).rejects.toThrow("400");
    await expect(api(`/sets/${drop.id}`, "PATCH", { memo: 3 })).rejects.toThrow("400");

    // 前回のコピーは、重さ・アップとドロップの並び・メモ(PR #98)を記録に残す。回数は空
    await api(`/sets/${drop.id}`, "PATCH", { memo: "限界まで" });
    const copied = await api<ExerciseState>("/copy", "POST", { date: today, exerciseId: "bench_press" });
    expect(copied.sets.map((x) => [x.kind, x.weight, x.reps, x.memo])).toEqual([
      ["up", 40, null, null],
      [null, 80, null, null],
      [null, 80, null, null],
      ["drop", 60, null, "限界まで"],
    ]);
  });

  it("種目の共通のメモ(PR #98): 日をまたいで同じ。空で消える。長すぎると 400", async () => {
    const { api } = await setup();
    let s = await api<ExerciseState>("/exercise/2026-12-10/lat_pulldown");
    expect(s.note).toBeNull();
    s = await api<ExerciseState>("/note", "PUT", { date: "2026-12-10", exerciseId: "lat_pulldown", note: "  シート 4\r\nパッドは太もも  " });
    expect(s.note).toBe("シート 4\nパッドは太もも");
    expect((await api<ExerciseState>("/exercise/2026-12-17/lat_pulldown")).note).toBe("シート 4\nパッドは太もも");
    expect((await api<ExerciseState>("/exercise/2026-12-17/bench_press")).note).toBeNull();
    await expect(api("/note", "PUT", { date: "2026-12-10", exerciseId: "lat_pulldown", note: "あ".repeat(201) })).rejects.toThrow("400");
    await expect(api("/note", "PUT", { date: "2026-12-10", exerciseId: "nothing", note: "x" })).rejects.toThrow("400");
    s = await api<ExerciseState>("/note", "PUT", { date: "2026-12-10", exerciseId: "lat_pulldown", note: " " });
    expect(s.note).toBeNull();
  });

  it("推奨セット数(PR #97): 記録が少なければ、いつものセット数。アップとドロップは数えない。知らない種目は 404", async () => {
    const { api } = await setup();
    const date = addDays(jstDate(new Date()), -2);
    await api("/sets", "POST", { date, exerciseId: "bench_press", weight: 40, reps: 10, kind: "up" });
    for (const reps of [8, 8, 7]) await api("/sets", "POST", { date, exerciseId: "bench_press", weight: 80, reps });
    await api("/sets", "POST", { date, exerciseId: "bench_press", weight: 60, reps: 8, kind: "drop" });
    const rec = await api<{ sets: number | null; basis: string | null; usual: number | null }>("/recommend/bench_press");
    expect(rec).toMatchObject({ sets: 3, basis: "usual", usual: 3 });
    expect(await api<{ sets: number | null }>("/recommend/barbell_squat")).toMatchObject({ sets: null });
    await expect(api("/recommend/nothing")).rejects.toThrow("404");
  });

  it("分析: 期分け・大会の日・指標(さぶろー・自己ベストの更新)、ホームの換算", async () => {
    const { api, putWeight } = await setup();
    const today = jstDate(new Date());
    const month = today.slice(0, 7);
    await putWeight(addDays(today, -1), 72);
    // 先月にベンチ 60×10、今月に 70×10(更新1回)。スクワット 100×10
    await api("/sets", "POST", { date: addDays(`${month}-01`, -3), exerciseId: "bench_press", weight: 60, reps: 10 });
    await api("/sets", "POST", { date: today, exerciseId: "bench_press", weight: 70, reps: 10 });
    await api("/sets", "POST", { date: today, exerciseId: "barbell_squat", weight: 100, reps: 10 });
    let a = await api<AnalysisState>("/analysis");
    expect(a.metrics.saburoKg).toBe(10);
    expect(a.metrics.monthPrs).toBe(1);
    expect(a.metrics.monthLoad).toBe(1700);
    expect(a.metrics.totalLoad).toBe(2300);
    expect(a.phase).toMatchObject({ tone: null, contest: null, daysToContest: null });

    a = await api<AnalysisState>("/phases", "PUT", { start: addDays(today, -14), kind: "cut" });
    expect(a.phases).toEqual([{ start: addDays(today, -14), kind: "cut" }]);
    expect(a.phase).toMatchObject({ tone: "cut", inferred: false, week: 3, day: 15 });
    expect(a.cut).toEqual({ start: addDays(today, -14), inferred: false });
    a = await api<AnalysisState>("/contest", "PUT", { date: addDays(today, 30) });
    expect(a.phase.daysToContest).toBe(30);
    expect(a.phase).toMatchObject({ contestName: null, contestPlace: null });
    // 大会名と場所(2026-12-21)。前後の空白は落とし、長すぎれば切る。空なら消す
    a = await api<AnalysisState>("/contest", "PUT", { date: addDays(today, 30), name: "  テストカップ ", place: "架" + "空".repeat(40) });
    expect(a.phase).toMatchObject({ daysToContest: 30, contestName: "テストカップ", contestPlace: "架" + "空".repeat(29) });
    a = await api<AnalysisState>("/contest", "PUT", { date: null, name: "テストカップ", place: "" });
    expect(a.phase).toMatchObject({ contest: null, daysToContest: null, contestName: "テストカップ", contestPlace: null });
    a = await api<AnalysisState>("/contest", "PUT", { date: addDays(today, 30), name: "テストカップ", place: null });
    await expect(api("/phases", "PUT", { start: today, kind: "rest" })).rejects.toThrow("400");

    const home = await api<HomeState>("/home");
    expect(home.saburoKg).toBe(10);
    expect(home.phase).toMatchObject({ tone: "cut", daysToContest: 30, contestName: "テストカップ" });

    a = await api<AnalysisState>("/phases", "PUT", { start: addDays(today, -14), kind: null });
    a = await api<AnalysisState>("/contest", "PUT", { date: null });
    expect(a.phases).toEqual([]);
    expect(a.phase.contest).toBeNull();
    expect(a.phase.contestName).toBeNull();
  });

  it("定点写真: JPEG だけ受け付け、本人だけが見られる", async () => {
    const { api, db } = await setup();
    // 幅 3・高さ 2 の JPEG の頭(SOI と SOF0)だけの架空のデータ
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x02, 0x00, 0x03, 0x03, 0, 0, 0, 0, 0, 0, 0, 0]);
    const data = btoa(String.fromCharCode(...jpeg));
    let list = await api<PhotoInfo[]>("/photos", "POST", { date: "2026-12-10", data });
    expect(list).toMatchObject([{ date: "2026-12-10", width: 3, height: 2 }]);
    await expect(api("/photos", "POST", { date: "2026-12-10", data: btoa("not a jpeg") })).rejects.toThrow("400");
    // ほかの人の写真は見えない
    await db.prepare("INSERT INTO training_photos (user_id, date, data, width, height, created_at) VALUES (999, '2026-12-11', x'ffd8', 1, 1, '2026-12-11T00:00:00Z')").run();
    list = await api<PhotoInfo[]>("/photos");
    expect(list).toHaveLength(1);
    const other = (await db.prepare("SELECT id FROM training_photos WHERE user_id = 999").first<{ id: number }>())!.id;
    await expect(api(`/photos/${other}`)).rejects.toThrow("404");
    list = await api<PhotoInfo[]>(`/photos/${list[0]!.id}`, "DELETE");
    expect(list).toEqual([]);
  });

  it("家族の分: ヘッダーで記録する人を切り替えられ、休憩の設定・定点写真は本人のまま", async () => {
    const { api, db, userId } = await setup();
    await db.prepare("INSERT INTO core_users (id, email, display_name, created_at, last_seen_at) VALUES (900, 'kid@example.invalid', NULL, 'x', 'x')").run();
    const kid = { "X-Training-Person": "900" };
    // 家族の一覧(名前が無ければメールアドレスの頭4文字)。本人に self
    const fam = await api<{ people: { id: number; name: string; self: boolean }[] }>("/family", "GET", undefined, kid);
    expect(fam.people).toEqual(expect.arrayContaining([{ id: userId, name: expect.any(String), self: true }, { id: 900, name: "kid@", self: false }]));

    // 家族の分を記録すると、その人の記録になり、本人の記録には出ない
    await api("/sets", "POST", { date: "2026-12-10", exerciseId: "bench_press", weight: 40, reps: 10 }, kid);
    const own = await db.prepare("SELECT user_id FROM training_sets").all<{ user_id: number }>();
    expect(own.results.map((r) => r.user_id)).toEqual([900]);
    expect((await api<DayState>("/day/2026-12-10")).exercises).toEqual([]);
    const kidDay = await api<DayState>("/day/2026-12-10", "GET", undefined, kid);
    expect(kidDay.exercises.map((e) => e.exerciseId)).toEqual(["bench_press"]);
    // サカミルへの時間とメッツも、その人の分に書く
    const [summary] = await sharedData(db, []).query("training_day", { kinds: ["training:900"] });
    expect(summary).toBeDefined();
    // 自分で足す種目も、その人の分
    await api("/exercises", "POST", { name: "架空の種目", part: "c:legs:内もも", method: "weight" }, kid);
    const custom = await db.prepare("SELECT user_id FROM training_custom_exercises").all<{ user_id: number }>();
    expect(custom.results.map((r) => r.user_id)).toEqual([900]);

    // 休憩のタイマーのボタン・共有の画像の縦横比は、使っている本人の設定
    await db
      .prepare("INSERT INTO core_settings (namespace, key, user_id, value, updated_at) VALUES ('training', 'timer1', ?, '45', 'x'), ('training', 'shareAspect', ?, '\"9:16\"', 'x')")
      .bind(userId, userId)
      .run();
    const ex = await api<ExerciseState>("/exercise/2026-12-10/bench_press", "GET", undefined, kid);
    expect(ex.timerButtons[0]).toBe(45);
    expect((await api<DayState>("/day/2026-12-10", "GET", undefined, kid)).shareAspect).toBe("9:16");
    expect((await api<DayState>("/day/2026-12-10")).shareAspect).toBe("9:16");

    // 定点写真は本人だけ。家族でない人・形の違う ID は 400
    await expect(api("/photos", "GET", undefined, kid)).rejects.toThrow("403");
    await expect(api("/photos/1", "GET", undefined, kid)).rejects.toThrow("403");
    await expect(api("/home", "GET", undefined, { "X-Training-Person": "12345" })).rejects.toThrow("400");
    await expect(api("/home", "GET", undefined, { "X-Training-Person": "abc" })).rejects.toThrow("400");
    // 本人の ID を付けても、本人のまま
    expect((await api<PhotoInfo[]>("/photos", "GET", undefined, { "X-Training-Person": String(userId) }))).toEqual([]);
  });

  it("共有の画像の縦横比: 既定は 4:5、知らない値も 4:5", async () => {
    const { api, db, userId } = await setup();
    expect((await api<DayState>("/day/2026-12-10")).shareAspect).toBe("4:5");
    await db.prepare("INSERT INTO core_settings (namespace, key, user_id, value, updated_at) VALUES ('training', 'shareAspect', ?, '\"2:1\"', 'x')").bind(userId).run();
    expect((await api<DayState>("/day/2026-12-10")).shareAspect).toBe("4:5");
  });

  it("過去の記録の取り込み: 入れ直し・手で入れた日は取り込まない・自重は体重から・時間は休憩の目安から", async () => {
    const { api, putWeight, daySummary } = await setup();
    await putWeight("2025-07-01", 70);
    await api("/sets", "POST", { date: "2025-07-26", exerciseId: "bench_press", weight: 50, reps: 10 });
    const days = [
      { date: "2025-07-24", exercises: [{ exerciseId: "bench_press", sets: [[60, 10], [60, 8]] }, { exerciseId: "pull_up", sets: [[null, 8], [10, 5]] }] },
      { date: "2025-07-26", exercises: [{ exerciseId: "lat_pulldown", sets: [[50, 12]] }] },
    ];
    let r = await api<ImportResult>("/import", "POST", { reset: true, days });
    expect(r).toMatchObject({ days: 1, sets: 4, skipped: ["2025-07-26"], cleared: 0 });

    const day = await api<DayState>("/day/2025-07-24");
    expect(day.exercises.map((e) => e.exerciseId)).toEqual(["bench_press", "pull_up"]);
    expect(day.exercises[1]!.sets.map((x) => x.load)).toEqual([70 * 0.95 * 8, (70 * 0.95 + 10) * 5]);
    // 時刻が無いので、1セット = 40秒 + 休憩(ベンチは4分、ほかは120秒)
    expect(day.totals.minutes).toBeCloseTo((2 * 280 + 2 * 160) / 60);
    // メッツ: ベンチ 5.0、懸垂(背中)4.0 の、時間で重みをつけた平均
    expect(day.totals.mets).toBeCloseTo((2 * 280 * 5 + 2 * 160 * 4) / (2 * 280 + 2 * 160), 2);
    expect((await daySummary("2025-07-24"))!.sets).toBe(4);

    // 種目の部位を変えると、その種目をやった日のメッツを書き直す(懸垂を腕にすると 3.5)
    await api("/parts/pull_up", "PUT", { part: "arms" });
    expect((await daySummary("2025-07-24"))!.mets).toBeCloseTo((2 * 280 * 5 + 2 * 160 * 3.5) / (2 * 280 + 2 * 160), 2);
    await api("/parts/pull_up", "PUT", { part: null });
    expect((await daySummary("2025-07-24"))!.mets).toBeCloseTo((2 * 280 * 5 + 2 * 160 * 4) / (2 * 280 + 2 * 160), 2);

    // 種目の選択の経過は、日付で数える(取り込んだ記録には時刻が無い)
    const select = await api<SelectState>("/select/2025-07-30");
    expect(select.lastDates.pull_up).toBe("2025-07-24");

    // 入れ直すと、前に取り込んだ分は消える(手で入れた記録は残る)
    r = await api<ImportResult>("/import", "POST", { reset: true, days: [days[0]!] });
    expect(r).toMatchObject({ days: 1, sets: 4, cleared: 1 });
    const again = await api<DayState>("/day/2025-07-24");
    expect(again.totals.sets).toBe(4);
    const hand = await api<DayState>("/day/2025-07-26");
    expect(hand.exercises.map((e) => e.exerciseId)).toEqual(["bench_press"]);

    // 一覧に無い種目や、形の違うものは受け付けない
    await expect(api("/import", "POST", { days: [{ date: "2025-07-27", exercises: [{ exerciseId: "nope", sets: [[1, 1]] }] }] })).rejects.toThrow("400");
    await expect(api("/import", "POST", { days: [{ date: "2025-07-27", exercises: [{ exerciseId: "bench_press", sets: [[1, 0]] }] }] })).rejects.toThrow("400");
  });
});
