/**
 * ウィジェットのパネル(2026-12-13。Parameter に「食事」): 食事記録の値、共通部分での集め方、Scriptable の本体での描き方(架空のデータ)。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createCore } from "../src/core/server";
import type { Env } from "../src/core/server/env";
import { hashWidgetKey, isWidgetNavPath } from "../src/core/server/routes/widget-routes";
import { validateFeatures, type FeatureMeta } from "../src/core/shared/feature";
import { generateWidgetKey, type WidgetResponse } from "../src/core/shared/widget";
import { features } from "../src/features/registry";
import { featureMigrations } from "../src/features/registry.migrations";
import { featureServers } from "../src/features/registry.server";
import { mealPanel } from "../src/features/meal/server/widget";
import type { DayState } from "../src/features/meal/shared/types";
import { contestText, phaseLine, phaseWeightPath, previousRuns } from "../src/features/training/shared/analysis";
import type { PhaseInfo } from "../src/features/training/shared/types";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";
import { createFakeD1 } from "./helpers/fake-d1";
import { runWidgetScript, widgetHtml } from "./helpers/scriptable-mock";
import { sampleResponse } from "./helpers/widget-sample";

const scriptSource = readFileSync(join(process.cwd(), "src/core/server/widget/scriptable-widget.js"), "utf8");
const script = (() => {
  const module = { exports: {} as { _test: Record<string, unknown> } };
  new Function("module", "exports", scriptSource)(module, module.exports);
  return module.exports._test;
})() as unknown as {
  pickPanel(panels: { label: string }[] | undefined, parameter: string | null): { label: string } | null;
  pickPanels(panels: { label: string }[] | undefined, parameter: string | null): { label: string }[];
  gaugeLayout(value: number, goal: number | null): { fill: number; normal: number; goalAt: number } | null;
  panelInline(panel: unknown): string;
};

/** 架空の1日(目標 2,000kcal・P150 F60 C220。朝食と昼食に記録) */
function sampleDay(over: Partial<DayState> = {}): DayState {
  const entry = (id: number, slot: string, kcal: number, protein: number, fat: number, carbs: number) =>
    ({ id, slot, ratio: 100, base: { kcal, protein, fat, carbs } }) as unknown as DayState["entries"][number];
  return {
    today: "2026-12-13",
    date: "2026-12-13",
    people: [],
    personId: 3,
    slots: [
      { id: "breakfast", label: "朝食" },
      { id: "lunch", label: "昼食" },
      { id: "dinner", label: "夕食" },
      { id: "snack", label: "間食" },
    ],
    goal: { kcal: 2000, protein: 150, fat: 60, carbs: 220 },
    entries: [entry(1, "breakfast", 500, 40, 10, 60), entry(2, "lunch", 734, 53.7, 60, 80)],
    dayMode: null,
    health: { imported: null, sent: null, exportFrom: null },
    ...over,
  } as unknown as DayState;
}

describe("食事記録のパネルの値", () => {
  it("カロリーと PFC を目標と並べ、言い方と色は栄養サマリーと同じ判定(P の不足は赤、F・C の残りは緑、超えたら赤)", () => {
    const panel = mealPanel(sampleDay());
    expect(panel.total).toMatchObject({ valueText: "1,234", goalText: "2,000kcal", note: "あと766kcal", tone: "normal" });
    expect(panel.gauges.map((g) => [g.label, g.valueText, g.goalText, g.note, g.tone])).toEqual([
      ["P", "93.7", "150.0g", "あと56.3g", "warn"],
      ["F", "70.0", "60.0g", "10.0g 多い", "warn"],
      ["C", "140.0", "220.0g", "あと80.0g", "ok"],
    ]);
    // ロック画面の長方形の一言(整数の g)
    expect(panel.gauges.map((g) => g.shortNote)).toEqual(["あと56g", "超過10g", "あと80g"]);
    expect(panel.inline).toBe("1,234/2,000kcal P94 F70 C140");
    expect(panel.subPath).toBe("?person=3");
  });

  it("ボタンは1日の画面に出している区分と同じ。記録のある区分は済み。日付は付けない(押した日の記録になる)", () => {
    const panel = mealPanel(sampleDay());
    expect(panel.buttons).toEqual([
      { icon: "sunrise.fill", label: "朝食", caption: "朝", subPath: "add/?person=3&slot=breakfast", done: true },
      { icon: "sun.max.fill", label: "昼食", caption: "昼", subPath: "add/?person=3&slot=lunch", done: true },
      { icon: "moon.stars.fill", label: "夕食", caption: "夕", subPath: "add/?person=3&slot=dinner", done: false },
      { icon: "cup.and.saucer.fill", label: "間食", caption: "間", subPath: "add/?person=3&slot=snack", done: false },
    ]);
  });

  it("切れ食いの日は超えても赤にしない。目標が無ければ棒の代わりに案内。記録が無い日は取り込んだ合計", () => {
    const free = mealPanel(sampleDay({ dayMode: { mode: "free" } as DayState["dayMode"] }));
    expect(free.gauges[1]).toMatchObject({ note: "10.0g 多い", tone: "normal" });
    const noGoal = mealPanel(sampleDay({ goal: null }));
    expect(noGoal.total).toMatchObject({ goal: null, goalText: null, note: null });
    expect(noGoal.message).toContain("目標");
    expect(noGoal.inline).toBe("1,234kcal P94 F70 C140");
    const imported = mealPanel(
      sampleDay({ entries: [], health: { imported: { date: "2026-12-13", kcal: 1800, protein: 120, fat: 50, carbs: 200 }, sent: null, exportFrom: null } as DayState["health"] }),
    );
    expect(imported.total?.valueText).toBe("1,800");
    expect(imported.buttons?.every((b) => !b.done)).toBe(true);
  });
});

describe("大サイズに重ねたときの上の1行(2026-12-21)", () => {
  it("筋トレ: 期と何日目・体重の変化(3つの期)・大会名まであと何日(月日)@場所。無いところは「大会」「-」。週目は出さない", () => {
    const base: PhaseInfo = {
      tone: "bulk",
      inferred: false,
      start: "2026-08-16",
      week: 20,
      day: 134,
      contest: "2027-05-10",
      daysToContest: 140,
      contestName: null,
      contestPlace: null,
    };
    const path = [70.0, 60.2, 66.8];
    expect(phaseLine(base, path)).toBe("増量期 134日目(70.0kg→60.2kg→66.8kg)・大会まであと140日(5月10日)@-");
    expect(phaseLine({ ...base, contestName: "テストクラシック", contestPlace: "架空市民会館" }, path)).toBe(
      "増量期 134日目(70.0kg→60.2kg→66.8kg)・テストクラシックまであと140日(5月10日)@架空市民会館",
    );
    // 古い期の体重が無ければ2つ
    expect(phaseLine(base, [60.2, 66.8])).toBe("増量期 134日目(60.2kg→66.8kg)・大会まであと140日(5月10日)@-");
    expect(phaseLine(base)).toBe("増量期 134日目・大会まであと140日(5月10日)@-");
    // 日付が無くても、名前と場所は出す
    expect(phaseLine({ ...base, contest: null, daysToContest: null, contestPlace: "架空市民会館" }, path)).toBe("増量期 134日目(70.0kg→60.2kg→66.8kg)・大会まであと-日(-月-日)@架空市民会館");
    // 過ぎた大会は日付が無いのと同じ
    expect(contestText({ ...base, contest: "2026-11-01", daysToContest: null, contestName: "テストカップ" })).toBe("テストカップまであと-日(-月-日)@-");
    // 本人の期分けが無ければ、体重からの推定
    expect(phaseLine({ ...base, tone: "bulk", inferred: true, week: null, day: null }, path)).toBe("体重からみて増量中・大会まであと140日(5月10日)@-");
    expect(phaseLine({ ...base, tone: null, inferred: true, week: null, day: null })).toBe("大会まであと140日(5月10日)@-");
  });

  it("体重の変化: 増量期は 前回の増量期の最大 → 直前の減量期(調整期も)の最小 → 最新。減量期はその逆", () => {
    const phases = [
      { start: "2025-10-01", kind: "cut" as const },
      { start: "2026-01-05", kind: "bulk" as const },
      { start: "2026-04-01", kind: "cut" as const },
      { start: "2026-07-01", kind: "peak" as const },
      { start: "2026-08-16", kind: "bulk" as const },
    ];
    const weights = [
      { date: "2025-12-01", kg: 58.5 },
      { date: "2026-03-30", kg: 70.0 },
      { date: "2026-05-01", kg: 66.0 },
      { date: "2026-08-10", kg: 60.2 },
      { date: "2026-08-20", kg: 61.0 },
      { date: "2026-12-20", kg: 66.8 },
    ];
    // 増量期: 直前は 4/1〜8/15(減量期と調整期をまとめる)、その前は 1/5〜3/31 の増量期
    expect(previousRuns(phases, "2026-12-21")).toEqual([
      { from: "2026-04-01", to: "2026-08-15", pick: "min" },
      { from: "2026-01-05", to: "2026-03-31", pick: "max" },
      { from: "2025-10-01", to: "2026-01-04", pick: "min" },
    ]);
    expect(phaseWeightPath(phases, weights, "2026-12-21")).toEqual([70.0, 60.2, 66.8]);
    // 減量期(5/1): 前回の減量期の最小 → 直前の増量期の最大 → その日までの最新
    expect(phaseWeightPath(phases, weights, "2026-05-01")).toEqual([58.5, 70.0, 66.0]);
    // 古い期の体重が無ければ2つ
    expect(phaseWeightPath(phases, weights.slice(1), "2026-05-01")).toEqual([70.0, 66.0]);
    // 直前の期の体重が無い・前の期が無い・期分けが無いときは出さない
    expect(phaseWeightPath(phases, weights.slice(4), "2026-12-21")).toBeNull();
    expect(previousRuns(phases, "2025-11-01")).toEqual([]);
    expect(phaseWeightPath(phases, weights, "2025-11-01")).toBeNull();
    expect(previousRuns([], "2026-12-21")).toEqual([]);
  });
});

describe("共通部分: パネルを集めて返す", () => {
  it("/api/widget/data に、自分の今日の「食事」パネルが入る。ボタンの開く画面は、押したときに預かれる形", async () => {
    const db = createFakeD1();
    const env = { DB: db, ASSETS: { fetch: async () => new Response("") } as unknown as Fetcher, AUTH_MODE: "access" } as Env;
    const core = createCore({ features, servers: featureServers, featureMigrations });
    const call = (path: string, init?: RequestInit) =>
      core.fetch!(new Request(`https://sabu6.example.invalid${path}`, init) as never, env, {} as ExecutionContext) as Promise<Response>;
    await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
    await db.prepare("INSERT INTO core_users (email, created_at, last_seen_at) VALUES ('a@example.invalid', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')").run();
    const key = generateWidgetKey();
    await db.prepare("INSERT INTO core_widget_keys (user_id, key_hash, created_at) VALUES (1, ?, '2026-12-01T00:00:00Z')").bind(await hashWidgetKey(key)).run();
    const body = (await (await call("/api/widget/data", { headers: { Authorization: `Bearer ${key}` } })).json()) as WidgetResponse;
    const panel = body.panels?.find((p) => p.label === "食事");
    expect(panel).toBeDefined();
    expect(panel!.id).toBe("meal.today");
    expect(panel!.path).toMatch(/^\/meal\/\?person=\d+$/);
    expect(panel!.buttons.length).toBeGreaterThan(0);
    for (const b of panel!.buttons) {
      expect(b.path).toMatch(/^\/meal\/add\/\?person=\d+&slot=[a-z_]+$/);
      expect(isWidgetNavPath(b.path)).toBe(true);
    }
    const nav = await call("/api/widget/navigate", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ path: panel!.buttons[0]!.path }),
    });
    expect(nav.status).toBe(200);
  });

  it("開く画面の検索の部分は、英数字と = & _ - . だけ", () => {
    expect(isWidgetNavPath("/meal/add/?person=1&slot=breakfast")).toBe(true);
    expect(isWidgetNavPath("/meal/?person=1")).toBe(true);
    expect(isWidgetNavPath("/meal/add/?next=https://example.invalid")).toBe(false);
    expect(isWidgetNavPath("/meal/add?slot=a")).toBe(false);
    expect(isWidgetNavPath("/meal/add/?a=<b>")).toBe(false);
  });

  it("パネルの名前は、グラフの名前とも重ならないようにする。共通部分が使う名前は使えない", () => {
    const base = features.find((f) => f.id === "meal")!;
    const clash: FeatureMeta = { ...base, id: "clash", widget: { panels: [{ key: "x", label: "気圧" }] } } as FeatureMeta;
    expect(validateFeatures([...features, clash]).join("\n")).toContain("「気圧」");
    const reserved: FeatureMeta = { ...base, id: "reserved", widget: { panels: [{ key: "x", label: "ボタン" }] } } as FeatureMeta;
    expect(validateFeatures([...features, reserved]).join("\n")).toContain("共通部分が使っています");
  });
});

describe("Scriptable の本体: パネルを描く", () => {
  const origin = "https://sabu6.example.invalid";
  const withPanel = () => {
    const { now, data } = sampleResponse("calm");
    const panel = mealPanel(sampleDay());
    const path = "/meal/";
    const value = {
      ...panel,
      id: "meal.today",
      label: "食事",
      path: `${path}${panel.subPath}`,
      buttons: (panel.buttons ?? []).map((b) => ({ ...b, path: `${path}${b.subPath}` })),
    };
    return { now, data: { ...data, panels: [value] } };
  };
  const run = (family: string, data: unknown, parameter = "食事") =>
    runWidgetScript(scriptSource, origin, {
      family,
      parameter,
      key: generateWidgetKey(),
      device: { width: 390, height: 844, isPad: false },
      respond: (url) => (url.endsWith("/data") ? { status: 200, body: JSON.stringify(data) } : { status: 404, body: "{}" }),
    });

  it("Parameter の名前でパネルを選ぶ。棒は目標の 125% まで", () => {
    expect(script.pickPanel([{ label: "食事" }], " 食事 ")).toEqual({ label: "食事" });
    expect(script.pickPanel([{ label: "食事" }], "")).toBeNull();
    expect(script.pickPanel(undefined, "食事")).toBeNull();
    // 「+」でつなぐと、書いた順に(無い名前は飛ばす。全角の+も可)
    const two = [{ label: "食事" }, { label: "筋トレ" }];
    expect(script.pickPanels(two, "筋トレ + 食事").map((p) => p.label)).toEqual(["筋トレ", "食事"]);
    expect(script.pickPanels(two, "食事＋なし＋筋トレ").map((p) => p.label)).toEqual(["食事", "筋トレ"]);
    expect(script.pickPanel(two, "食事+筋トレ")).toEqual({ label: "食事" });
    expect(script.gaugeLayout(50, 100)).toEqual({ fill: 0.4, normal: 0.4, goalAt: 0.8 });
    expect(script.gaugeLayout(200, 100)).toEqual({ fill: 1, normal: 0.8, goalAt: 0.8 });
    expect(script.gaugeLayout(10, null)).toBeNull();
    expect(script.panelInline({ label: "食事", total: { valueText: "1,234", goalText: "2,000kcal" } })).toBe("1,234/2,000kcal");
  });

  it("中サイズ: 合計・PFC の棒・区分のボタン。ボタンはその区分の記録の画面を開く", async () => {
    const { now, data } = withPanel();
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      const r = await run("medium", data);
      const json = JSON.stringify(r.widget);
      const html = widgetHtml(r.widget, "medium", "dark", now);
      for (const text of ["1,234", "2,000kcal", "あと766kcal", "93.7", "150.0g", "あと56.3g", "10.0g 多い"]) expect(html).toContain(text);
      expect(json).toContain(`scriptable:///run/SABU6?sabu6open=${encodeURIComponent("/meal/add/?person=3&slot=breakfast")}`);
      expect(json).toContain(`scriptable:///run/SABU6?sabu6open=${encodeURIComponent("/meal/?person=3")}`);
      // 4つのボタンは (310 - 6×3) / 4 = 73pt 幅。高さは決めず、残りいっぱいに広げる。絵の下に1文字
      expect(json).toContain('"size":{"width":73,"height":0}');
      for (const caption of ["朝", "昼", "夕", "間"]) expect(html).toContain(`>${caption}</div>`);
      // ほかの項目(育児ログ・気圧)は出さない
      expect(html).not.toContain("ミルク");
    } finally {
      vi.useRealTimers();
    }
  });

  it("どの大きさでも描ける。ロック画面は長方形・円形・1行、小サイズは押し先が1つ", async () => {
    const { now, data } = withPanel();
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      for (const family of ["small", "large", "accessoryRectangular", "accessoryCircular", "accessoryInline"]) {
        const r = await run(family, data);
        const html = widgetHtml(r.widget, family, "light", now);
        expect(html.length, family).toBeGreaterThan(50);
        expect((r.widget as { url: string }).url).toBe(`scriptable:///run/SABU6?sabu6open=${encodeURIComponent("/meal/?person=3")}`);
        if (family === "accessoryInline") expect(html).toContain("1,234/2,000kcal P94 F70 C140");
        if (family === "accessoryRectangular") expect(html).toMatch(/1,234[\s\S]*P[\s\S]*あと56g[\s\S]*F[\s\S]*超過10g[\s\S]*C[\s\S]*あと80g/);
        if (family === "accessoryCircular") expect(html).toContain("766");
        if (family === "small") expect(JSON.stringify(r.widget)).not.toContain("slot=");
      }
      // パネルが無い(古いサーバー)なら、いつもの表示
      const { data: plain } = sampleResponse("calm");
      const fallback = widgetHtml((await run("medium", plain)).widget, "medium", "light", now);
      expect(fallback).not.toContain("kcal");
    } finally {
      vi.useRealTimers();
    }
  });
});
