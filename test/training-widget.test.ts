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
import { ALERT_FILL, chargeLevel, rankCharges, shortPartLabel, trainingPanel, widgetCharges } from "../src/features/training/server/widget";
import { chargeAlert, chargeStatus, type PartCharge } from "../src/features/training/shared/catalog";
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
  // 間隔4日で3日前 = あと1日
  const rear = charge({ key: "shoulder_rear", major: "shoulders", subLabel: "後ろ", daysSince: 3, sets7: 4 });
  const today = charge({ key: "biceps", major: "arms", subLabel: "二頭", daysSince: 0, sets7: 6, weeklySets: [6, 10] });

  it("部位はホームと同じ並びで、セット数・棒(区切りは上限)・あと何日・何日前・目標の幅。押すとその部位の種目の選択", () => {
    const panel = trainingPanel({ charges: [chest, back, legs, side, rear, today, abs], trainedToday: false });
    expect(panel.total).toBeNull();
    expect(panel.title).toBeNull();
    expect(panel.gauges.map((g) => [g.label, g.valueText, g.goal, g.goalText, g.note, g.note2, g.tone, g.subPath])).toEqual([
      ["胸", "12", 14, "10–14", "あと3日", "1日前", "ok", "go/today/?part=chest"],
      ["広背筋", "3", 16, "12–16", "あと2日", "2日前", "normal", "go/today/?part=back"],
      ["脚", "0", 14, "10–14", "そろそろ", "10日前", "warn", "go/today/?part=legs"],
      ["肩・横", "11", 16, "12–16", "そろそろ", "3日前", "warn", "go/today/?part=shoulders"],
      ["肩・後", "4", 14, "10–14", "あと1日", "3日前", "normal", "go/today/?part=shoulders"],
      ["二頭", "6", 10, "6–10", "あと4日", "今日", "ok", "go/today/?part=arms"],
      ["腹筋", "0", 6, "0–6", "記録なし", null, "warn", "go/today/?part=abs"],
    ]);
    // 左の帯は上の部位の色(肩の2つは同じ)。そろそろ・記録なしは黄緑で塗り、あと1日は黄緑を薄く重ねる
    const [g0, , g2, g3, g4, , g6] = panel.gauges;
    expect(g3!.accent).toBe(g4!.accent);
    expect(g0!.accent).not.toBe(g3!.accent);
    // 塗りは あと2日(ごく薄い)→ あと1日(薄い)→ そろそろ(黄緑)(2026-12-21 ユーザー依頼。サンゴ色の警告は 2026-12-23 にやめた)
    expect(panel.gauges.map((g) => [g.fill ?? null, g.fillTone ?? null])).toEqual([
      [null, null],
      [ALERT_FILL, "faint"],
      [ALERT_FILL, "solid"],
      [ALERT_FILL, "solid"],
      [ALERT_FILL, "soft"],
      [null, null],
      [ALERT_FILL, "solid"],
    ]);
    expect(g2!.fill).toBe(g6!.fill);
    expect(g2!.tone).toBe("warn");
    // 間隔の目安(大サイズの「4日前 / 6日毎」の右側。2026-12-21)
    expect(g0!.note2Goal).toMatch(/^\d+日毎$/);
    expect(panel.gauges.every((g) => /^\d+日毎$/.test(g.note2Goal ?? ""))).toBe(true);
    // ロック画面の1行は、そろそろの部位(過ぎた割合の大きい順)
    expect(panel.inline).toBe("脚・肩(横)そろそろ");
    expect(trainingPanel({ charges: [chest], trainedToday: false }).inline).toBe("そろそろの部位なし");
    // 絵は人の形(大サイズで描く)。上の1行は、期と大会までの日数(渡したときだけ)
    expect(panel.gauges.map((g) => g.icon)).toEqual(["body.chest", "body.back", "body.legs", "body.shoulders", "body.shoulders", "body.arms", "body.abs"]);
    expect(panel.caption).toBeNull();
    expect(trainingPanel({ charges: [chest], trainedToday: false, phase: "減量期 12日目(58.5kg→70.0kg→69.1kg)・大会まであと-日(-月-日)@-" }).caption).toBe("減量期 12日目(58.5kg→70.0kg→69.1kg)・大会まであと-日(-月-日)@-");
    // 目標の部位が無ければ、案内
    const empty = trainingPanel({ charges: [], trainedToday: false });
    expect(empty.gauges).toEqual([]);
    expect(empty.message).toContain("部位の目標");
  });

  it("塗りの段階: あと2日 → あと1日 → そろそろ(記録なしも。どれだけ過ぎても同じ。2026-12-23)", () => {
    const at = (daysSince: number | null) => chargeLevel({ intervalDays: 4, daysSince, due: daysSince === null || daysSince >= 4 });
    expect([at(1), at(2), at(3), at(4), at(6), at(7), at(30), at(null)]).toEqual([null, "soon2", "soon1", "due", "due", "due", "due", "due"]);
  });

  it("絵: 腕は上腕(二頭・三頭)、前腕の部位は前腕(2026-12-23)", () => {
    const forearm = charge({ key: "forearm", major: "arms", subLabel: "前腕" });
    const triceps = charge({ key: "triceps", major: "arms", subLabel: "三頭" });
    expect(trainingPanel({ charges: [forearm, triceps], trainedToday: false, widgetParts: ["forearm", "triceps"] }).gauges.map((g) => g.icon)).toEqual(["body.forearm", "body.arms"]);
  });

  it("状況の一言と目立たせ方: 記録なし・そろそろ(due)、あと1日(soon)、あと2日以上は無し", () => {
    expect([chargeStatus(abs), chargeAlert(abs)]).toEqual(["記録なし", "due"]);
    expect([chargeStatus(legs), chargeAlert(legs)]).toEqual(["そろそろ", "due"]);
    expect([chargeStatus(rear), chargeAlert(rear)]).toEqual(["あと1日", "soon"]);
    expect([chargeStatus(back), chargeAlert(back)]).toEqual(["あと2日", null]);
    // 間隔1日なら、今日やっても「あと1日」
    const daily = charge({ intervalDays: 1, daysSince: 0 });
    expect([chargeStatus(daily), chargeAlert(daily)]).toEqual(["あと1日", "soon"]);
  });

  it("いまやるとよい順: そろそろ(過ぎた割合の大きい順) → 下限に足りない → 記録なし → 残り(日数の長い順)。自動は上から8つを元の並びで", () => {
    expect(rankCharges([chest, abs, back, side, legs]).map((c) => c.key)).toEqual(["legs", "shoulder_side", "back_lats", "abs", "chest"]);
    const many = Array.from({ length: 12 }, (_, i) => charge({ key: `p${i}`, daysSince: i, sets7: 12 }));
    // 日数の短い p0〜p3 が外れ、残りは元の並び
    expect(widgetCharges(many).map((c) => c.key)).toEqual(["p4", "p5", "p6", "p7", "p8", "p9", "p10", "p11"]);
    // 設定で選んでいれば、その部位をホームの並びで(10まで)。無くなった部位は飛ばし、全部無ければ自動
    expect(widgetCharges(many, ["p9", "p0", "gone"]).map((c) => c.key)).toEqual(["p0", "p9"]);
    expect(widgetCharges(many, many.map((c) => c.key)).length).toBe(10);
    expect(widgetCharges(many, ["gone"]).length).toBe(8);
  });

  it("短い名前: 肩は「肩・横」「肩・後」、ほかは下の部位の名前、5文字まで", () => {
    expect(shortPartLabel({ major: "shoulders", subLabel: "後ろ" })).toBe("肩・後");
    expect(shortPartLabel({ major: "shoulders", subLabel: "横" })).toBe("肩・横");
    expect(shortPartLabel({ major: "arms", subLabel: "二頭" })).toBe("二頭");
    expect(shortPartLabel({ major: "legs", subLabel: "ふくらはぎ" })).toBe("ふくらはぎ");
    expect(shortPartLabel({ major: "abs", subLabel: null })).toBe("腹筋");
  });

  it("ボタンは「記録する」だけで、上の段に小さく。今日の記録があれば色", () => {
    const panel = trainingPanel({ charges: [], trainedToday: true });
    expect(panel.buttonStyle).toBe("header");
    expect(panel.buttons?.map((b) => [b.caption, b.subPath, b.done ?? false])).toEqual([["記録する", "go/today/", true]]);
  });
});

describe("共通部分から読む", () => {
  it("/api/widget/data に「筋トレ」パネルが入り、ボタンの開く画面は預かれる形。出す部位は設定で選べる", async () => {
    const db = createFakeD1();
    const env = { DB: db, ASSETS: { fetch: async () => new Response("") } as unknown as Fetcher, AUTH_MODE: "dev", DEV_USER_EMAIL: "w@example.invalid" } as Env;
    const core = createCore({ features, servers: featureServers, featureMigrations });
    const call = (path: string, init?: RequestInit) =>
      core.fetch!(new Request(`http://localhost${path}`, init) as never, env, {} as ExecutionContext) as Promise<Response>;
    await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
    const send = (method: string, path: string, body: unknown) =>
      call(`/api/f/training${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

    const today = jstDate(new Date());
    await send("POST", "/sets", { date: addDays(today, -10), exerciseId: "barbell_squat", weight: 100, reps: 5 });
    await send("POST", "/sets", { date: today, exerciseId: "bench_press", weight: 60, reps: 10 });

    const key = generateWidgetKey();
    await db.prepare("INSERT INTO core_widget_keys (user_id, key_hash, created_at) VALUES (1, ?, '2026-12-01T00:00:00Z')").bind(await hashWidgetKey(key)).run();
    const read = async () => {
      const body = (await (await call("/api/widget/data", { headers: { Authorization: `Bearer ${key}` } })).json()) as WidgetResponse;
      return body.panels!.find((p) => p.label === "筋トレ")!;
    };
    const panel = await read();
    expect(panel.id).toBe("training.week");
    expect(panel.path).toBe("/training/");
    expect(panel.total).toBeNull();
    // 初期の目標は8部位。ホームと同じ並び。脚は10日前で「そろそろ」
    expect(panel.gauges.length).toBe(8);
    expect(panel.gauges.find((g) => g.label === "脚")).toMatchObject({ note: "そろそろ", note2: "10日前", path: "/training/go/today/?part=legs" });
    expect(panel.buttons.map((b) => b.path)).toEqual(["/training/go/today/"]);
    for (const p of [...panel.buttons, ...panel.gauges]) expect(isWidgetNavPath(p.path)).toBe(true);
    expect(panel.buttons[0]!.done).toBe(true);

    // 出す部位を選ぶ(目標に無い部位や11以上は断る)
    expect((await send("PUT", "/widget-parts", { parts: ["chest", "nope"] })).status).toBe(400);
    expect((await send("PUT", "/widget-parts", { parts: Array.from({ length: 11 }, () => "chest") })).status).toBe(400);
    const saved = (await (await send("PUT", "/widget-parts", { parts: ["legs", "chest"] })).json()) as { catalog: { widgetParts?: string[] } };
    expect(saved.catalog.widgetParts).toEqual(["legs", "chest"]);
    expect((await read()).gauges.map((g) => g.label)).toEqual(["胸", "脚"]);
    // 自動に戻す
    await send("PUT", "/widget-parts", { parts: null });
    expect((await read()).gauges.length).toBe(8);
  });
});

/** 架空の部位を n 個並べたパネルを、Scriptable の本体で描く */
async function renderTraining(n: number, family: "medium" | "large" = "medium", extra: unknown[] = [], parameter = "筋トレ") {
  const source = readFileSync(join(process.cwd(), "src/core/server/widget/scriptable-widget.js"), "utf8");
  const majors = ["chest", "back", "back", "legs", "legs", "shoulders", "shoulders", "arms", "arms", "abs"] as const;
  const charges = Array.from({ length: n }, (_, i) =>
    charge({ key: `k${i}`, major: majors[i % majors.length], subLabel: i % 2 ? "横" : null, daysSince: i % 5, due: i % 5 === 4, sets7: i }),
  );
  const panel = trainingPanel({ charges, trainedToday: false, widgetParts: charges.map((c) => c.key), phase: "増量期 134日目(70.0kg→60.2kg→66.8kg)・テストカップまであと140日(5月10日)@架空ホール" });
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
      family,
      parameter,
      key: generateWidgetKey(),
      device: { width: 390, height: 844, isPad: false },
      respond: (url) => (url.endsWith("/data") ? { status: 200, body: JSON.stringify({ ...data, panels: [...extra, value] }) } : { status: 404, body: "{}" }),
    });
    return { json: JSON.stringify(r.widget), html: widgetHtml(r.widget, family, "light", now) };
  } finally {
    vi.useRealTimers();
  }
}

describe("Scriptable の本体: 棒が4本以上のパネル", () => {
  it("中サイズ8つは4列×2段。上の段に小さな「記録する」。枠ごとに押し先・左の帯・塗り", async () => {
    const { json, html } = await renderTraining(8);
    for (const text of ["記録する", "胸", "そろそろ", "あと1日", "2日前"]) expect(html).toContain(text);
    expect(html).not.toContain("7日間のセット数");
    expect(html).not.toContain("続き");
    expect(json).toContain(`sabu6open=${encodeURIComponent("/training/go/today/?part=legs")}`);
    expect(json).toContain(`sabu6open=${encodeURIComponent("/training/go/today/")}`);
    // 高さ 134 - 上の段 24 - 4 = 106 を2段 → 50pt。幅は (310 - 5×3) / 4 = 73pt
    expect(json).toContain('"size":{"width":73,"height":50}');
    // 枠線は使わない。塗りは黄緑(そろそろ)と、その薄い色(あと1日)
    expect(json).not.toContain(`"borderColor":`);
    expect(json).toContain(`"hex":"${ALERT_FILL}","alpha":1`);
    expect(json).toContain(`"hex":"${ALERT_FILL}","alpha":0.45`);
  });

  it("数に合わせて列と段を変える: 10 → 5×2、6 → 3×2、4 → 2×2", async () => {
    expect((await renderTraining(10)).json).toContain('"size":{"width":58,"height":50}');
    expect((await renderTraining(6)).json).toContain('"size":{"width":100,"height":50}');
    expect((await renderTraining(4)).json).toContain('"size":{"width":152,"height":50}');
  });

  it("大サイズの「筋トレ+食事」: 筋トレを上に。部位は横に広い2列(絵、「名前 … 6 / 10–14」「あと1日 … 3日前 / 4日毎」。棒は無し)。期と大会の1行は2つの領域の間(筋トレの下端)", async () => {
    const meal = {
      key: "today",
      id: "meal.today",
      label: "食事",
      path: "/meal/",
      title: "今日",
      total: { label: "kcal", value: 1234, goal: 2000, valueText: "1,234", goalText: "2,000kcal", note: "あと766kcal", tone: "ok", color: "#e8590c", path: "/meal/" },
      gauges: [
        { label: "P", value: 90, goal: 150, valueText: "90.0", goalText: "150.0g", note: "あと60.0g", tone: "warn", color: "#1c7ed6", path: "/meal/" },
        { label: "F", value: 50, goal: 60, valueText: "50.0", goalText: "60.0g", note: "あと10.0g", tone: "ok", color: "#f59f00", path: "/meal/" },
        { label: "C", value: 200, goal: 220, valueText: "200.0", goalText: "220.0g", note: "あと20.0g", tone: "ok", color: "#0ca678", path: "/meal/" },
      ],
      buttons: ["朝", "昼", "夕", "間"].map((caption, i) => ({ icon: "sunrise.fill", label: caption, caption, subPath: `add/?slot=${i}`, path: `/meal/add/?slot=${i}` })),
    };
    const large = await renderTraining(8, "large", [meal], "筋トレ+食事");
    for (const text of ["1,234", "2,000kcal", "朝", "胸", "増量期 134日目(70.0kg→60.2kg→66.8kg)", "テストカップまであと140日(5月10日)", "@架空ホール", " / 10–14"]) expect(large.html).toContain(text);
    expect(large.html).not.toContain("記録する");
    // 「あと1日」「そろそろ」と、同じ段の右に「3日前」「 / 4日毎」(別の文字)
    expect(large.json).toContain('"text":"あと1日"');
    expect(large.json).toMatch(/"text":"\d+日前"/);
    expect(large.json).toMatch(/"text":" \/ \d+日毎"/);
    // 「あと何日」と「何日前」は、全部の枠で同じ大きさ(2026-12-21 ユーザー依頼「大きさがバラバラ」)
    const sizeOf = (re: RegExp) => [...large.json.matchAll(re)].map((m) => Number(m[1]));
    const statusSizes = new Set([
      ...sizeOf(/"text":"(?:あと\d+日|そろそろ|記録なし)","font":\{"weight":"\w+","size":([\d.]+)\}/g),
      ...sizeOf(/"text":"\d+日前","font":\{"weight":"\w+","size":([\d.]+)\}/g),
    ]);
    expect(statusSizes.size).toBe(1);
    expect(large.json).toMatch(/"text":"そろそろ"/);
    // 筋トレが上: 部位 → 期の1行(間) → 食事の合計
    const at = (t: string) => large.html.indexOf(t);
    expect(at("胸")).toBeLessThan(at("まであと"));
    expect(at("まであと")).toBeLessThan(at("1,234"));
    // 上の1行は、1行に入らないので「・」で分け、大会の行も 12pt で入らないので「@架空ホール」を3行目に(6.1 型の幅では 11.5pt、1行 14pt)
    expect(large.json).toContain('"size":{"width":310,"height":42}');
    // 大サイズ(310×330): 食事は 134 + 4 = 138、筋トレは 330 - 10 - 138 = 182
    expect(large.json).toContain('"size":{"width":310,"height":182}');
    expect(large.json).toContain('"size":{"width":310,"height":138}');
    // 部位の枠は 2列×4段: 幅 (310 - 5) / 2 = 152、高さ (182 - 42 - 5 - 5×3) / 4 = 30
    expect(large.json).toContain('"size":{"width":152,"height":30}');
    // 絵は人の形(描いた絵)。灰色に、部位(胸)は左の帯と同じ色
    expect(large.json).toContain('"kind":"drawing"');
    expect(large.json).toContain("fill:rgba(142,142,147,1)");
    expect(large.json).toContain("fill:rgba(247,103,7,1)");
    // 領域ごとの押し先: 筋トレの領域はホーム、部位の枠は今日の記録、食事の領域は食事の画面
    for (const path of ["/training/", "/training/go/today/?part=chest", "/meal/"]) expect(large.json).toContain(`sabu6open=${encodeURIComponent(path)}"`);
    // 「食事+筋トレ」と逆に重ねても、期の1行は2つの領域の間(筋トレの上端)
    const swapped = await renderTraining(8, "large", [meal], "食事+筋トレ");
    const at2 = (t: string) => swapped.html.indexOf(t);
    expect(at2("1,234")).toBeLessThan(at2("まであと"));
    expect(at2("まであと")).toBeLessThan(at2("胸"));
    // 筋トレの領域には伸びる余白を置かず、決まった長さだけで領域の高さちょうどにする
    // (iPhone では伸びる余白が最低 8pt ほど取られ、領域からはみ出して上の段が切れたため。2026-12-21)
    for (const r of [large, swapped]) {
      type Node = { size?: { width: number; height: number }; length?: number | null; children?: Node[] };
      const find = (n: Node): Node | null => (n.size?.width === 310 && n.size.height === 182 ? n : (n.children ?? []).reduce<Node | null>((hit, k) => hit ?? find(k), null));
      const section = find(JSON.parse(r.json) as Node)!;
      const kids = section.children ?? [];
      expect(kids.filter((k) => "length" in k && k.length === null)).toHaveLength(0);
      // 4段 × 30 + 段の間 5 × 3 + 余白 + 1行(3行) 42 = 182
      const spacers = kids.filter((k) => "length" in k).reduce((sum, k) => sum + (k.length ?? 0), 0);
      const caption = kids.find((k) => k.size?.width === 310 && k.size.height === 42);
      expect(caption).toBeTruthy();
      expect(4 * 30 + spacers + 42).toBe(182);
    }
    // 10 なら 2列×5段(文字は少し小さく)。上の1行が3行だと (182 - 42 - 5 - 5×4) / 5 = 23
    expect((await renderTraining(10, "large", [meal], "筋トレ+食事")).json).toContain('"size":{"width":152,"height":23}');
    // 中サイズでは、最初に書いた筋トレだけ(「記録する」もそのまま。期の1行と、つないだ一言は出さない)
    const medium = await renderTraining(8, "medium", [meal], "筋トレ+食事");
    expect(medium.html).toContain("記録する");
    expect(medium.html).not.toContain("1,234");
    expect(medium.html).not.toContain("まであと");
    expect(medium.json).not.toContain("日毎");
  });
});
