/**
 * 筋トレ記録のウィジェットの「筋トレ」パネル(2026-12-19)。架空のデータだけを使う。
 */
import { describe, expect, it } from "vitest";
import { createCore } from "../src/core/server";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";
import type { Env } from "../src/core/server/env";
import { hashWidgetKey, isWidgetNavPath } from "../src/core/server/routes/widget-routes";
import { addDays, jstDate } from "../src/core/shared/time";
import { generateWidgetKey, type WidgetResponse } from "../src/core/shared/widget";
import { features } from "../src/features/registry";
import { featureMigrations } from "../src/features/registry.migrations";
import { featureServers } from "../src/features/registry.server";
import { rankCharges, shortPartLabel, trainingPanel } from "../src/features/training/server/widget";
import type { PartCharge } from "../src/features/training/shared/catalog";
import { createFakeD1 } from "./helpers/fake-d1";

const charge = (over: Partial<PartCharge>): PartCharge => ({
  key: "chest",
  major: "chest",
  subLabel: null,
  intervalDays: 4,
  weeklySets: [10, 14],
  sets7: 10,
  daysSince: 1,
  lastDate: "2026-12-18",
  due: false,
  ...over,
});

describe("筋トレのパネルの値", () => {
  it("上の段は7日間の負荷量と、その前の4週の平均との比べ", () => {
    const panel = trainingPanel({ load7: 8200, loadPrev28: 40000, charges: [], trainedToday: true, photoToday: false });
    expect(panel.title).toBe("7日間");
    expect(panel.total).toMatchObject({ valueText: "8.20", label: "t", goal: 10000, note: "4週平均の82%" });
    // 前の4週に記録が無ければ、比べない
    expect(trainingPanel({ load7: 500, loadPrev28: 0, charges: [], trainedToday: false, photoToday: false }).total).toMatchObject({ goal: null, note: null });
    // 目標の部位が無ければ、棒の代わりに案内
    expect(panel.gauges).toEqual([]);
    expect(panel.message).toContain("部位の目標");
  });

  it("部位は、そろそろ(過ぎた割合の大きい順) → 下限に足りない → 記録なし → 残り(日数の長い順)", () => {
    const legs = charge({ key: "legs", major: "legs", intervalDays: 5, daysSince: 10, due: true, sets7: 0 });
    const side = charge({ key: "shoulder_side", major: "shoulders", subLabel: "横", intervalDays: 2, daysSince: 3, due: true, sets7: 11, weeklySets: [12, 16] });
    const back = charge({ key: "back_lats", major: "back", subLabel: "広背筋", daysSince: 2, sets7: 3, weeklySets: [12, 16] });
    const abs = charge({ key: "abs", major: "abs", daysSince: null, lastDate: null, due: true, sets7: 0, weeklySets: [0, 6] });
    const chest = charge({ daysSince: 1, sets7: 12 });
    expect(rankCharges([chest, abs, back, side, legs]).map((c) => c.key)).toEqual(["legs", "shoulder_side", "back_lats", "abs", "chest"]);

    const panel = trainingPanel({ load7: 1000, loadPrev28: 4000, charges: [chest, abs, back, side, legs], trainedToday: false, photoToday: false });
    expect(panel.gauges.map((g) => [g.label, g.valueText, g.goal, g.goalText, g.note, g.tone])).toEqual([
      ["脚", "0", 10, "10–14", "そろそろ", "warn"],
      ["肩横", "11", 12, "12–16", "そろそろ", "warn"],
      ["広背筋", "3", 12, "12–16", "2日前", "normal"],
    ]);
    expect(panel.inline).toBe("7日間 1.00t・脚・肩(横)そろそろ");
  });

  it("短い名前: 肩は「肩横」「肩後」、ほかは下の部位の名前、4文字まで", () => {
    expect(shortPartLabel({ major: "shoulders", subLabel: "後ろ" })).toBe("肩後");
    expect(shortPartLabel({ major: "arms", subLabel: "二頭" })).toBe("二頭");
    expect(shortPartLabel({ major: "legs", subLabel: "ふくらはぎ" })).toBe("ふくらは");
    expect(shortPartLabel({ major: "abs", subLabel: null })).toBe("腹筋");
  });

  it("ボタン: 今日・続き・部位・分析・写真。今日と写真は、済んでいれば色を付ける", () => {
    const panel = trainingPanel({ load7: 0, loadPrev28: 0, charges: [], trainedToday: true, photoToday: false });
    expect(panel.buttons?.map((b) => [b.caption, b.subPath, b.done ?? false])).toEqual([
      ["今日", "go/today/", true],
      ["続き", "go/last/", false],
      ["部位", "history/", false],
      ["分析", "analysis/", false],
      ["写真", "photos/", false],
    ]);
  });
});

describe("共通部分から読む", () => {
  it("/api/widget/data に「筋トレ」パネルが入り、ボタンの開く画面は預かれる形。/latest は最後に記録した種目", async () => {
    const db = createFakeD1();
    const env = { DB: db, ASSETS: { fetch: async () => new Response("") } as unknown as Fetcher, AUTH_MODE: "dev", DEV_USER_EMAIL: "w@example.invalid" } as Env;
    const core = createCore({ features, servers: featureServers, featureMigrations });
    const call = (path: string, init?: RequestInit) =>
      core.fetch!(new Request(`http://localhost${path}`, init) as never, env, {} as ExecutionContext) as Promise<Response>;
    await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
    const post = (path: string, body: unknown) =>
      call(`/api/f/training${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

    // 記録が無ければ null
    expect(await (await call("/api/f/training/latest")).json()).toBeNull();
    const today = jstDate(new Date());
    // 10日前と今日。今日は懸垂のあとにベンチプレス
    await post("/sets", { date: addDays(today, -10), exerciseId: "barbell_squat", weight: 100, reps: 5 });
    await post("/sets", { date: today, exerciseId: "pull_up", weight: 0, reps: 8 });
    await post("/sets", { date: today, exerciseId: "bench_press", weight: 60, reps: 10 });
    expect(await (await call("/api/f/training/latest")).json()).toEqual({ date: today, exerciseId: "bench_press" });

    const key = generateWidgetKey();
    await db.prepare("INSERT INTO core_widget_keys (user_id, key_hash, created_at) VALUES (1, ?, '2026-12-01T00:00:00Z')").bind(await hashWidgetKey(key)).run();
    const body = (await (await call("/api/widget/data", { headers: { Authorization: `Bearer ${key}` } })).json()) as WidgetResponse;
    const panel = body.panels?.find((p) => p.label === "筋トレ");
    expect(panel).toBeDefined();
    expect(panel!.id).toBe("training.week");
    expect(panel!.path).toBe("/training/");
    // 10日前の 500kg は前の4週に入る(1週あたり 125kg)
    expect(panel!.total).toMatchObject({ valueText: "0.60", note: "4週平均の480%" });
    expect(panel!.gauges.length).toBe(3);
    // 脚は10日前で「そろそろ」、いちばん上
    expect(panel!.gauges[0]).toMatchObject({ label: "脚", note: "そろそろ" });
    expect(panel!.buttons.map((b) => b.path)).toEqual(["/training/go/today/", "/training/go/last/", "/training/history/", "/training/analysis/", "/training/photos/"]);
    for (const b of panel!.buttons) expect(isWidgetNavPath(b.path)).toBe(true);
    expect(panel!.buttons[0]!.done).toBe(true);
  });
});
