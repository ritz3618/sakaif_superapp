/**
 * 筋トレ記録のウィジェットの「筋トレ」パネル(2026-12-19)。架空のデータだけを使う。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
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
import { rankCharges, shortPartLabel, trainingPanel, widgetCharges } from "../src/features/training/server/widget";
import type { PartCharge } from "../src/features/training/shared/catalog";
import { createFakeD1 } from "./helpers/fake-d1";
import { runWidgetScript, widgetHtml } from "./helpers/scriptable-mock";
import { sampleResponse } from "./helpers/widget-sample";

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
  const legs = charge({ key: "legs", major: "legs", intervalDays: 5, daysSince: 10, due: true, sets7: 0 });
  const side = charge({ key: "shoulder_side", major: "shoulders", subLabel: "横", intervalDays: 2, daysSince: 3, due: true, sets7: 11, weeklySets: [12, 16] });
  const back = charge({ key: "back_lats", major: "back", subLabel: "広背筋", daysSince: 2, sets7: 3, weeklySets: [12, 16] });
  const abs = charge({ key: "abs", major: "abs", daysSince: null, lastDate: null, due: true, sets7: 0, weeklySets: [0, 6] });
  const chest = charge({ daysSince: 1, sets7: 12 });

  it("負荷量は出さない。部位はホームと同じ並びで、セット数・棒(区切りは上限)・そろそろか何日前・目標の幅。押すとその部位の種目の選択", () => {
    const panel = trainingPanel({ charges: [chest, back, legs, side, abs], trainedToday: false });
    expect(panel.total).toBeNull();
    expect(panel.title).toBeNull();
    expect(panel.gauges.map((g) => [g.label, g.valueText, g.goal, g.goalText, g.note, g.tone, g.subPath])).toEqual([
      ["胸", "12", 14, "10–14", "1日前", "ok", "go/today/?part=chest"],
      ["広背筋", "3", 16, "12–16", "2日前", "normal", "go/today/?part=back"],
      ["脚", "0", 14, "10–14", "そろそろ", "warn", "go/today/?part=legs"],
      ["肩横", "11", 16, "12–16", "そろそろ", "warn", "go/today/?part=shoulders"],
      ["腹筋", "0", 6, "0–6", "記録なし", "normal", "go/today/?part=abs"],
    ]);
    // ロック画面の1行は、そろそろの部位(過ぎた割合の大きい順)
    expect(panel.inline).toBe("脚・肩(横)そろそろ");
    expect(trainingPanel({ charges: [chest], trainedToday: false }).inline).toBe("そろそろの部位なし");
    // 目標の部位が無ければ、案内
    const empty = trainingPanel({ charges: [], trainedToday: false });
    expect(empty.gauges).toEqual([]);
    expect(empty.message).toContain("部位の目標");
  });

  it("いまやるとよい順: そろそろ(過ぎた割合の大きい順) → 下限に足りない → 記録なし → 残り(日数の長い順)。9つ以上なら上から8つを元の並びで", () => {
    expect(rankCharges([chest, abs, back, side, legs]).map((c) => c.key)).toEqual(["legs", "shoulder_side", "back_lats", "abs", "chest"]);
    const many = Array.from({ length: 10 }, (_, i) => charge({ key: `p${i}`, daysSince: i, sets7: 12 }));
    // 日数の短い p0・p1 が外れ、残りは元の並び
    expect(widgetCharges(many).map((c) => c.key)).toEqual(["p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9"]);
  });

  it("短い名前: 肩は「肩横」「肩後」、ほかは下の部位の名前、4文字まで", () => {
    expect(shortPartLabel({ major: "shoulders", subLabel: "後ろ" })).toBe("肩後");
    expect(shortPartLabel({ major: "arms", subLabel: "二頭" })).toBe("二頭");
    expect(shortPartLabel({ major: "legs", subLabel: "ふくらはぎ" })).toBe("ふくらは");
    expect(shortPartLabel({ major: "abs", subLabel: null })).toBe("腹筋");
  });

  it("ボタンは「記録する」と「続き」の2つ。今日の記録があれば「記録する」に色", () => {
    const panel = trainingPanel({ charges: [], trainedToday: true });
    expect(panel.buttons?.map((b) => [b.caption, b.subPath, b.done ?? false])).toEqual([
      ["記録する", "go/today/", true],
      ["続き", "go/last/", false],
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
    expect(panel!.total).toBeNull();
    // 初期の目標は8部位。ホームと同じ並び。脚は10日前で「そろそろ」
    expect(panel!.gauges.length).toBe(8);
    expect(panel!.gauges.find((g) => g.label === "脚")).toMatchObject({ note: "そろそろ", path: "/training/go/today/?part=legs" });
    expect(panel!.buttons.map((b) => b.path)).toEqual(["/training/go/today/", "/training/go/last/"]);
    for (const p of [...panel!.buttons, ...panel!.gauges]) expect(isWidgetNavPath(p.path)).toBe(true);
    expect(panel!.buttons[0]!.done).toBe(true);
  });
});

describe("Scriptable の本体: 棒が4本以上のパネル", () => {
  it("中サイズは4列×2段の小さな枠。枠ごとに押し先。ボタンは2つ", async () => {
    const source = readFileSync(join(process.cwd(), "src/core/server/widget/scriptable-widget.js"), "utf8");
    const parts = ["chest", "back", "legs", "shoulders", "shoulders", "arms", "arms", "abs"] as const;
    const charges = parts.map((major, i) => charge({ key: `k${i}`, major, daysSince: i, due: i === 2, sets7: i }));
    const panel = trainingPanel({ charges, trainedToday: false });
    const { now, data } = sampleResponse("calm");
    const value = {
      ...panel,
      id: "training.week",
      label: "筋トレ",
      path: "/training/",
      gauges: panel.gauges.map((g) => ({ ...g, path: `/training/${g.subPath}` })),
      buttons: panel.buttons!.map((b) => ({ ...b, path: `/training/${b.subPath}` })),
    };
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      const r = await runWidgetScript(source, "https://sabu6.example.invalid", {
        family: "medium",
        parameter: "筋トレ",
        key: generateWidgetKey(),
        device: { width: 390, height: 844, isPad: false },
        respond: (url) => (url.endsWith("/data") ? { status: 200, body: JSON.stringify({ ...data, panels: [value] }) } : { status: 404, body: "{}" }),
      });
      const json = JSON.stringify(r.widget);
      const html = widgetHtml(r.widget, "medium", "light", now);
      for (const text of ["胸", "腹筋", "そろそろ", "記録する", "続き"]) expect(html).toContain(text);
      expect(json).toContain(`sabu6open=${encodeURIComponent("/training/go/today/?part=legs")}`);
      expect(json).toContain(`sabu6open=${encodeURIComponent("/training/go/last/")}`);
      // 小さな枠は (310 - 6×3) / 4 = 73pt 幅。内側は左右 6pt ずつ空けて 61pt
      expect(json).toContain('"size":{"width":73,"height":0}');
      expect(json).toContain('"size":{"width":61,"height":0}');
    } finally {
      vi.useRealTimers();
    }
  });
});
