/**
 * iPhone のウィジェット(引き継ぎメモ 12 節): 合言葉、Access の外の口、各機能の値、Scriptable の本体の計算(架空のデータ)。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createCore } from "../src/core/server";
import type { Env } from "../src/core/server/env";
import { hashWidgetKey } from "../src/core/server/routes/widget-routes";
import { validateFeatures, type FeatureMeta } from "../src/core/shared/feature";
import {
  buildOpenUrl,
  DEFAULT_WIDGET_OPTIONS,
  generateWidgetKey,
  looksLikeWidgetKey,
  normalizeWidgetButtons,
  normalizeWidgetOptions,
  OPEN_TEMPLATES,
  shortcutRunUrl,
  validateWidgetButtons,
  validateWidgetOptions,
  WIDGET_KEY_LENGTH,
  WIDGET_SCRIPT_MARKER,
  widgetLoaderCode,
  type WidgetItemValue,
  type WidgetResponse,
  type WidgetSettingsResponse,
} from "../src/core/shared/widget";
import { features } from "../src/features/registry";
import { featureMigrations } from "../src/features/registry.migrations";
import { featureServers } from "../src/features/registry.server";
import { ageInDays, ageInMonthsDays, piyologWidget, type WidgetInput } from "../src/features/piyolog/server/widget";
import { DEFAULT_THRESHOLDS, HOUR_MS } from "../src/features/weather/shared/judge";
import type { HourPoint } from "../src/features/weather/shared/types";
import { pressureItem, weatherWidget } from "../src/features/weather/shared/widget-values";
import { COMMENT_LINES } from "../src/features/weather/shared/comments";
import { createFakeD1 } from "./helpers/fake-d1";
import { runWidgetScript, widgetHtml } from "./helpers/scriptable-mock";
import { sampleResponse } from "./helpers/widget-sample";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";

const MINUTE = 60 * 1000;

// ---- Scriptable の本体(Node で純粋な計算だけを読む) ----
const scriptSource = readFileSync(join(process.cwd(), "src/core/server/widget/scriptable-widget.js"), "utf8");
function loadScript(): Record<string, (...args: never[]) => unknown> {
  const module = { exports: {} as { _test: Record<string, (...args: never[]) => unknown> } };
  new Function("module", "exports", scriptSource)(module, module.exports);
  return module.exports._test;
}
const script = loadScript() as unknown as {
  openLabel(open: { template: string; shortcutName: string }): string;
  effectiveLevel(item: Partial<WidgetItemValue>, now: number): string;
  pickFocus(items: Partial<WidgetItemValue>[], now: number): Partial<WidgetItemValue> | null;
  formatSpan(ms: number): string;
  staticMain(item: Partial<WidgetItemValue>, now: number, withText?: boolean): string;
  showsCharacter(data: { items: Partial<WidgetItemValue>[]; idleCharacter?: boolean }, now: number, parameter: string | null): boolean;
  pickImage(images: { id: number }[], random: number): { id: number } | null;
  shortcutRunUrl(name: string): string;
  chooseIdleImage(images: { id: number }[], saved: number | null, random: number): { id: number } | null;
  valueAt(points: [number, number][], t: number): number | null;
  buildOpenUrl(template: string, host: string, path: string, name: string): string;
  nextRefresh(data: { items: Partial<WidgetItemValue>[] }, now: number): number;
  pickChart(charts: { label: string }[], parameter: string | null): { label: string } | null;
  chartWindow(family: string, now: number): { from: number; to: number };
  valueRange(values: number[]): { min: number; max: number };
  jstHour(t: number): number;
  jstDay(t: number): string;
  jstClock(t: number): string;
  sinceLine(item: Partial<WidgetItemValue>): string | null;
};

describe("合言葉", () => {
  it("32文字で、読み間違えやすい文字を使わない", () => {
    const keys = Array.from({ length: 20 }, () => generateWidgetKey());
    for (const key of keys) {
      expect(key).toHaveLength(WIDGET_KEY_LENGTH);
      expect(key).not.toMatch(/[01lIO]/);
      expect(looksLikeWidgetKey(key)).toBe(true);
    }
    expect(new Set(keys).size).toBe(keys.length);
    expect(looksLikeWidgetKey("short")).toBe(false);
    expect(looksLikeWidgetKey("0".repeat(32))).toBe(false);
  });

  it("偏りが出ないよう、文字の数で割り切れない値は捨てる", () => {
    // 255 は捨てられる値(57 × 4 = 228 以上)。捨てたあとの値だけで作る
    const key = generateWidgetKey((n) => Uint8Array.from({ length: n }, (_, i) => (i % 2 === 0 ? 255 : 0)));
    expect(key).toBe("a".repeat(32));
  });
});

describe("Scriptable に貼る数行", () => {
  it("開いている SABU6 の URL と、本体の目印を入れる。合言葉は含めない", () => {
    const code = widgetLoaderCode("https://example.invalid/");
    expect(code).toContain('const SABU6 = "https://example.invalid";');
    expect(code).toContain(WIDGET_SCRIPT_MARKER);
    expect(code).toContain("User-Agent");
    expect(code).not.toMatch(/Keychain|Bearer/);
    expect(code.split("\n").length).toBeLessThanOrEqual(14);
    // 文法の誤りが無い(Scriptable はトップレベルで await できるので、async 関数として読む)
    const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as new (...args: string[]) => unknown;
    expect(() => new AsyncFunction(code)).not.toThrow();
  });

  it("本体には目印があり、Node でも読み込める(Scriptable の機能は関数の中だけで使う)", () => {
    expect(scriptSource.startsWith(`// ${WIDGET_SCRIPT_MARKER}`)).toBe(true);
    expect(typeof script.pickFocus).toBe("function");
  });
});

describe("押したときの URL", () => {
  it("開き方ごとに組み立てる(本体の計算とサーバーの計算が同じ)", () => {
    const cases = [
      [OPEN_TEMPLATES.webapp, "webapp://sabu6.example.invalid/piyolog/"],
      [OPEN_TEMPLATES.safari, "https://sabu6.example.invalid/piyolog/"],
      [OPEN_TEMPLATES.shortcut, "shortcuts://run-shortcut?name=SABU6%E3%82%92%E9%96%8B%E3%81%8F&input=text&text=%2Fpiyolog%2F"],
    ] as const;
    for (const [template, expected] of cases) {
      expect(buildOpenUrl(template, "sabu6.example.invalid", "/piyolog/", "SABU6を開く")).toBe(expected);
      expect(script.buildOpenUrl(template, "sabu6.example.invalid", "/piyolog/", "SABU6を開く")).toBe(expected);
    }
  });

  it("アプリの中のメニューに、今の開き方を出す", () => {
    expect(script.openLabel({ template: OPEN_TEMPLATES.shortcut, shortcutName: "SABU6を開く" })).toBe("ショートカット経由(「SABU6を開く」)");
    expect(script.openLabel({ template: OPEN_TEMPLATES.webapp, shortcutName: "x" })).toBe("ホーム画面の SABU6(webapp://)");
    expect(script.openLabel({ template: OPEN_TEMPLATES.safari, shortcutName: "x" })).toBe("Safari");
  });

  it("設定の検査: 自分で決めた形には {path} が要る。足りない値は既定で補う", () => {
    expect(validateWidgetOptions({ ...DEFAULT_WIDGET_OPTIONS, open: "custom", customTemplate: "webapp://{host}" }).ok).toBe(false);
    expect(validateWidgetOptions({ ...DEFAULT_WIDGET_OPTIONS, open: "nope" }).ok).toBe(false);
    expect(validateWidgetOptions({ ...DEFAULT_WIDGET_OPTIONS, shortcutName: " " }).ok).toBe(false);
    expect(validateWidgetOptions({ ...DEFAULT_WIDGET_OPTIONS, open: "shortcut" })).toEqual({
      ok: true,
      value: { ...DEFAULT_WIDGET_OPTIONS, open: "shortcut" },
    });
    expect(normalizeWidgetOptions({ open: "safari" })).toEqual({ ...DEFAULT_WIDGET_OPTIONS, open: "safari" });
    expect(normalizeWidgetOptions(null)).toEqual(DEFAULT_WIDGET_OPTIONS);
  });
});

describe("機能の宣言", () => {
  it("今の機能の宣言に誤りが無い", () => {
    expect(validateFeatures(features)).toEqual([]);
  });

  it("グラフの名前が機能をまたいで重なると、誤りにする", () => {
    const base = { kind: "internal", color: "#123456", order: 1 } as const;
    const a: FeatureMeta = { ...base, id: "aaa", name: "A", widget: { charts: [{ key: "x", label: "気温" }] } };
    const b: FeatureMeta = { ...base, id: "bbb", name: "B", widget: { charts: [{ key: "y", label: "気温" }], items: [{ key: "Bad", label: "x", order: 1 }] } };
    const errors = validateFeatures([a, b]);
    expect(errors.some((e) => e.includes("気温"))).toBe(true);
    expect(errors.some((e) => e.includes('"Bad"'))).toBe(true);
  });
});

describe("Scriptable の本体の計算", () => {
  const now = Date.parse("2026-12-01T03:00:00Z"); // 日本時間 12:00
  const iso = (t: number) => new Date(t).toISOString();

  it("小サイズに大きく出すのは、focusFrom を過ぎた項目のうち並び順で最初のもの(授乳と気圧が重なれば授乳)", () => {
    const feeding = { label: "授乳", focusFrom: iso(now - MINUTE) };
    const pressure = { label: "気圧", focusFrom: iso(now - HOUR_MS) };
    const later = { label: "気圧", focusFrom: iso(now + HOUR_MS) };
    expect(script.pickFocus([feeding, pressure], now)).toBe(feeding);
    expect(script.pickFocus([{ label: "授乳" }, pressure], now)).toBe(pressure);
    expect(script.pickFocus([{ label: "授乳" }, later], now)).toBeNull();
  });

  it("warnFrom を過ぎたら注意にする(更新が遅れても、表示の時点で判定する)", () => {
    expect(script.effectiveLevel({ level: "notice", warnFrom: iso(now - 1) }, now)).toBe("warn");
    expect(script.effectiveLevel({ level: "notice", warnFrom: iso(now + 1) }, now)).toBe("notice");
    expect(script.effectiveLevel({}, now)).toBe("normal");
  });

  it("固定の文字の経過時間・残り", () => {
    expect(script.formatSpan(45 * MINUTE)).toBe("45m");
    expect(script.formatSpan(135 * MINUTE)).toBe("2h 15m");
    expect(script.formatSpan(120 * MINUTE)).toBe("2h 0m");
    expect(script.formatSpan(27 * HOUR_MS)).toBe("1d 3h");
    expect(script.staticMain({ since: iso(now - 135 * MINUTE), text: "120ml" }, now)).toBe("2h 15m前 120ml");
    expect(script.staticMain({ since: iso(now - 135 * MINUTE), text: "120ml" }, now, false)).toBe("2h 15m前");
    expect(script.staticMain({ until: iso(now + 25 * MINUTE) }, now)).toBe("あと25m");
    expect(script.staticMain({ until: iso(now - 5 * MINUTE) }, now)).toBe("5m超過");
    expect(script.staticMain({ text: "穏やか" }, now)).toBe("穏やか");
  });

  it("次の更新は5分後(経過時間を更新したときの値で出すため、短めに頼む。実際の間隔は iOS が決める)", () => {
    expect(script.nextRefresh({ items: [] }, now)).toBe(now + 5 * MINUTE);
    expect(script.nextRefresh({ items: [{ warnFrom: iso(now + 2 * MINUTE) }] }, now)).toBe(now + 5 * MINUTE);
  });

  it("グラフは Parameter の名前で選ぶ(「グラフ」なら最初のもの)", () => {
    const charts = [{ label: "気圧" }, { label: "気温" }];
    expect(script.pickChart(charts, "気温")).toBe(charts[1]);
    expect(script.pickChart(charts, " グラフ ")).toBe(charts[0]);
    expect(script.pickChart(charts, "")).toBeNull();
    expect(script.pickChart(charts, null)).toBeNull();
    expect(script.pickChart(charts, "ほか")).toBeNull();
  });

  it("グラフの範囲と縦軸(幅は6hPa以上)、日本時間の目盛り", () => {
    const w = script.chartWindow("medium", now);
    // どの大きさでも、今の2時間前から24時間後まで
    expect([(w.to - w.from) / HOUR_MS, (now - w.from) / HOUR_MS]).toEqual([26, 2]);
    expect(script.valueRange([1012, 1013])).toEqual({ min: 1009, max: 1016 });
    expect(script.valueRange([1000, 1020])).toEqual({ min: 999, max: 1021 });
    expect(script.jstHour(now)).toBe(12);
    expect(script.jstDay(Date.parse("2026-12-02T15:00:00Z"))).toBe("12/3");
    expect(script.jstClock(Date.parse("2026-12-01T00:40:00Z"))).toBe("09:40");
    // 横並びの前回の時刻(hh:mm)。言葉は項目が決める(既定は「前回」)
    expect(script.sinceLine({ since: "2026-12-01T00:10:00Z" })).toBe("前回 09:10");
    expect(script.sinceLine({ since: "2026-12-01T02:05:00Z", sinceLabel: "起きた" })).toBe("起きた 11:05");
    expect(script.sinceLine({ text: "穏やか" })).toBeNull();
  });
});

describe("育児ログの値", () => {
  const now = Date.parse("2026-12-01T03:00:00Z"); // 日本時間 12:00
  const input = (over: Partial<WidgetInput> = {}): WidgetInput => ({
    babyName: "",
    birthDate: null,
    today: null,
    feeding: { at: now - 150 * MINUTE, value: 120, unit: "ml" }, // 9:30
    diaper: { at: now - 45 * MINUTE },
    sleep: { at: now - 60 * MINUTE, type: "WakeUp" },
    feedingIntervalMinutes: 180,
    diaperIntervalMinutes: 180,
    activityLimitMinutes: 90,
    room: [],
    roomThresholds: { temperatureLow: 20, temperatureHigh: 26, humidityLow: 40, humidityHigh: 60 },
    ...over,
  });

  it("授乳: 経過は前回の時刻を返し、次の目安の30分前から小サイズに出す", () => {
    const [feeding] = piyologWidget(input(), now).items!;
    expect(feeding).toMatchObject({
      key: "feeding",
      label: "ミルク",
      since: "2026-12-01T00:30:00.000Z",
      text: "120ml",
      sub: "次 12:30",
      level: "notice",
      warnFrom: "2026-12-01T03:30:00.000Z",
      focusFrom: "2026-12-01T03:00:00.000Z",
      focus: { title: "ミルク・次 12:30", sub: "前回 120ml(09:30)" },
    });
    expect(piyologWidget(input({ feedingIntervalMinutes: 120 }), now).items![0]!.level).toBe("warn");
    expect(piyologWidget(input({ feeding: null }), now).items![0]).toMatchObject({ text: "記録なし" });
  });

  it("活動限界: 起きていれば残り、寝ていれば睡眠の経過", () => {
    const awake = piyologWidget(input(), now).items!.find((i) => i.key === "awake")!;
    expect(awake).toMatchObject({ label: "活動", icon: "🧸", sinceLabel: "起きた", since: "2026-12-01T02:00:00.000Z", sub: "次 12:30", level: "normal", warnFrom: "2026-12-01T03:30:00.000Z" });
    const asleep = piyologWidget(input({ sleep: { at: now - 20 * MINUTE, type: "Sleep" } }), now).items!.find((i) => i.key === "awake")!;
    expect(asleep).toMatchObject({ label: "睡眠", sinceLabel: "寝た", since: "2026-12-01T02:40:00.000Z" });
    expect(piyologWidget(input({ sleep: null }), now).items!.map((i) => i.key)).toEqual(["feeding", "diaper"]);
    expect(piyologWidget(input(), now).items!.find((i) => i.key === "diaper")).toMatchObject({ icon: "🧷", sub: "次 14:15" });
  });

  it("今日の集計を、絵文字つきで添える(ミルクの回数と量、睡眠と活動の時間、うんちとおしっこの回数)", () => {
    const today = { feedingCount: 6, feedingMl: 640, feedingMlCount: 6, sleepMinutes: 340, peeCount: 5, poopCount: 2, awakeMinutes: 65 };
    const items = piyologWidget(input({ today }), now).items!;
    expect(items.find((i) => i.key === "feeding")!.stats).toEqual([{ icon: "🍼", text: "6回" }, { icon: "計", text: "640ml" }]);
    expect(items.find((i) => i.key === "awake")!.stats).toEqual([{ icon: "😴", text: "5h 40m" }, { icon: "☀️", text: "1h 5m" }]);
    expect(items.find((i) => i.key === "diaper")!.stats).toEqual([{ icon: "💩", text: "2回" }, { icon: "💧", text: "5回" }]);
    expect(piyologWidget(input(), now).items![0]!.stats).toBeNull();
  });

  it("生後の日数: 生まれた日を0日として、日本時間の日付で数える。誕生日が無ければ出さない", () => {
    // now は日本時間 12/1 の 12:00
    expect(ageInDays("2026-12-01", now)).toBe(0);
    expect(ageInDays("2026-10-18", now)).toBe(44);
    expect(ageInDays("2026-12-02", now)).toBeNull();
    expect(ageInDays(null, now)).toBeNull();
    expect(ageInDays("2026/10/18", now)).toBeNull();
    // 日本時間の 0:00 を過ぎたら1日進む(UTC では前日の 15:00)
    expect(ageInDays("2026-12-01", Date.parse("2026-12-01T15:00:00Z"))).toBe(1);
    expect(piyologWidget(input({ birthDate: "2026-10-18", babyName: "テスト" }), now).headline).toEqual(["テスト・生後1ヶ月13日(生後44日)"]);
    expect(piyologWidget(input({ birthDate: "2026-10-18" }), now).headline).toEqual(["生後1ヶ月13日(生後44日)"]);
    expect(piyologWidget(input(), now).headline).toEqual([]);
  });

  it("生後の月数と日数: 同じ日付で1カ月。その日が無い月は月末とみなす", () => {
    const at = (day: string) => Date.parse(`${day}T03:00:00Z`);
    expect(ageInMonthsDays("2026-10-18", at("2026-10-18"))).toEqual({ months: 0, days: 0 });
    expect(ageInMonthsDays("2026-10-18", at("2026-11-17"))).toEqual({ months: 0, days: 30 });
    expect(ageInMonthsDays("2026-10-18", at("2026-11-18"))).toEqual({ months: 1, days: 0 });
    expect(ageInMonthsDays("2026-10-18", at("2027-10-20"))).toEqual({ months: 12, days: 2 });
    expect(ageInMonthsDays("2027-01-31", at("2027-02-28"))).toEqual({ months: 1, days: 0 });
    expect(ageInMonthsDays("2027-01-31", at("2027-03-30"))).toEqual({ months: 1, days: 30 });
    expect(ageInMonthsDays("2027-01-31", at("2027-03-31"))).toEqual({ months: 2, days: 0 });
    expect(ageInMonthsDays(null, at("2027-03-31"))).toBeNull();
  });

  it("室温・湿度は基準の外のときだけ、新しい値で出す", () => {
    const room = [
      { metric: "temperature" as const, at: now - 5 * MINUTE, value: 19.2 },
      { metric: "humidity" as const, at: now - 5 * MINUTE, value: 50 },
    ];
    expect(piyologWidget(input({ room }), now).alerts).toEqual(["室温 19.2℃(下限 20℃)"]);
    const old = room.map((r) => ({ ...r, at: now - 40 * MINUTE }));
    expect(piyologWidget(input({ room: old }), now).alerts).toEqual([]);
  });
});

describe("さぶーるの値", () => {
  /** 2026-12-01 0:00(日本時間) */
  const DAY0 = Date.parse("2026-11-30T15:00:00Z");
  const at = (hour: number) => DAY0 + hour * HOUR_MS;
  /** 20時から1時間に1hPa ずつ4時間下がる、72時間分の予報(20時からの帯で、いちばん強いのは3時間で−3の警戒) */
  const points: HourPoint[] = Array.from({ length: 72 }, (_, h) => ({
    at: at(h),
    pressure: 1015 - Math.min(Math.max(h - 20, 0), 4),
    temperature: 10,
    weather: "clear",
    precipitation: 0,
    humidity: 50,
    isDay: true,
    resolution: "fine",
  }));

  it("次の注意以上の時間帯を出し、その3時間前から小サイズに出す", () => {
    const item = pressureItem(points, DEFAULT_THRESHOLDS, at(10));
    expect(item).toMatchObject({ label: "気圧", text: "今日20時〜", sub: "警戒", level: "notice", warnFrom: new Date(at(20)).toISOString() });
    expect(Date.parse(item.focusFrom!)).toBe(Date.parse(item.warnFrom!) - 3 * HOUR_MS);
    const during = pressureItem(points, DEFAULT_THRESHOLDS, at(22) + 30 * MINUTE);
    expect(pressureItem(points, DEFAULT_THRESHOLDS, at(17) + 30 * MINUTE).focusFrom).toBe(new Date(at(17)).toISOString());
    expect(during).toMatchObject({ level: "warn" });
    expect(during.text).toMatch(/^いま/);
    expect(pressureItem(points.map((p) => ({ ...p, pressure: 1015 })), DEFAULT_THRESHOLDS, at(10))).toMatchObject({ text: "穏やか", level: "normal" });
  });

  it("グラフは細かい予報の6時間前から、帯つき。一言は気圧の画面の吹き出しと同じ文", () => {
    const data = weatherWidget(points, DEFAULT_THRESHOLDS, at(10))!;
    const chart = data.charts![0]!;
    expect(chart.points[0]![0]).toBe(at(4));
    expect(chart.bands.some((b) => b.strength >= 2)).toBe(true);
    expect(chart.title).toBe("気圧 1015hPa・今日20時〜 警戒");
    const all = Object.values(COMMENT_LINES).flat();
    expect(all).toContain(data.lines![0]!.text);
    expect(weatherWidget(null, DEFAULT_THRESHOLDS, at(10))).toBeNull();
    expect(weatherWidget([], DEFAULT_THRESHOLDS, at(10))!.items![0]).toMatchObject({ text: "予報を取得中" });
  });
});

describe("Access の外の口(/api/widget)", () => {
  async function setup() {
    const db = createFakeD1();
    const env = { DB: db, ASSETS: { fetch: async () => new Response("") } as unknown as Fetcher, AUTH_MODE: "access" } as Env;
    const core = createCore({ features, servers: featureServers, featureMigrations });
    const call = (path: string, init?: RequestInit) =>
      core.fetch!(new Request(`https://sabu6.example.invalid${path}`, init) as never, env, {} as ExecutionContext) as Promise<Response>;
    await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
    await db.prepare("INSERT INTO core_users (email, created_at, last_seen_at) VALUES ('a@example.invalid', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')").run();
    const key = generateWidgetKey();
    await db.prepare("INSERT INTO core_widget_keys (user_id, key_hash, created_at) VALUES (1, ?, '2026-12-01T00:00:00Z')").bind(await hashWidgetKey(key)).run();
    return { db, call, key };
  }

  it("本体は合言葉なしで返す(目印つき)", async () => {
    const { call } = await setup();
    const res = await call("/api/widget/script.js");
    expect(res.headers.get("Content-Type")).toContain("javascript");
    expect(await res.text()).toContain(WIDGET_SCRIPT_MARKER);
  });

  it("値は合言葉が要る。合っていれば、その人の値を返し、最後に使った時刻を残す", async () => {
    const { db, call, key } = await setup();
    expect((await call("/api/widget/data")).status).toBe(401);
    expect((await call("/api/widget/data", { headers: { Authorization: `Bearer ${generateWidgetKey()}` } })).status).toBe(401);
    expect((await call("/api/widget/data", { headers: { Authorization: "Bearer short" } })).status).toBe(401);
    const res = await call("/api/widget/data", { headers: { Authorization: `Bearer ${key}` } });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = (await res.json()) as WidgetResponse;
    expect(body).toMatchObject({ v: 1, unread: 0, character: null, open: { template: OPEN_TEMPLATES.webapp, host: "sabu6.example.invalid" }, images: [], idleCharacter: true, overlay: "none" });
    // 機能の設定が無い(フィードURL・地点が無い)ので、項目は無い
    expect(body.items).toEqual([]);
    const row = await db.prepare("SELECT last_used_at FROM core_widget_keys WHERE user_id = 1").first<{ last_used_at: string | null }>();
    expect(row?.last_used_at).not.toBeNull();
  });

  it("画像は合言葉が要り、未登録なら 404。ほかの /api/widget の口は無い", async () => {
    const { call, key } = await setup();
    expect((await call("/api/widget/character.png")).status).toBe(401);
    expect((await call("/api/widget/character.png", { headers: { Authorization: `Bearer ${key}` } })).status).toBe(404);
    expect((await call("/api/widget/other", { headers: { Authorization: `Bearer ${key}` } })).status).toBe(404);
  });

  it("外部のアプリを開くボタン: 登録したアイコンがあれば版を、無ければ機能が宣言した画像を返す。アイコンは合言葉が要る", async () => {
    const { db, call, key } = await setup();
    const auth = { headers: { Authorization: `Bearer ${key}` } };
    const first = (await (await call("/api/widget/data", auth)).json()) as WidgetResponse;
    const linked = features.filter((f) => f.headerLink);
    expect(first.links.map((l) => l.id)).toEqual(linked.map((f) => f.id));
    expect(first.links[0]).toMatchObject({ label: linked[0]!.headerLink!.label, url: linked[0]!.headerLink!.url, icon: { url: linked[0]!.headerLink!.icon } });
    const id = linked[0]!.id;
    expect((await call(`/api/widget/link-icon/${id}`)).status).toBe(401);
    expect((await call(`/api/widget/link-icon/${id}`, auth)).status).toBe(404);
    expect((await call("/api/widget/link-icon/nothing", auth)).status).toBe(404);
    await db
      .prepare("INSERT INTO core_icons (target_id, size, png, source, updated_at) VALUES (?, 180, ?, 'upload', '2026-12-03T00:00:00Z')")
      .bind(`${id}-link`, new Uint8Array([137, 80, 78, 71]))
      .run();
    const second = (await (await call("/api/widget/data", auth)).json()) as WidgetResponse;
    expect(second.links[0]!.icon).toEqual({ version: Date.parse("2026-12-03T00:00:00Z") });
    const icon = await call(`/api/widget/link-icon/${id}`, auth);
    expect(icon.status).toBe(200);
    expect(icon.headers.get("Content-Type")).toBe("image/png");
  });

  it("ボタンは人ごとに保存し、ウィジェットの値に入る(設定の口はログインが要る)", async () => {
    const { db, call } = await setup();
    // ログインの記録はメールアドレスごとに覚えられるので、ほかのテストと違うメールアドレスにする
    const env = { DB: db, ASSETS: { fetch: async () => new Response("") } as unknown as Fetcher, AUTH_MODE: "dev", DEV_USER_EMAIL: "buttons@example.invalid" } as Env;
    const core = createCore({ features, servers: featureServers, featureMigrations });
    const dev = (path: string, init?: RequestInit) =>
      core.fetch!(new Request(`http://localhost${path}`, { ...init, headers: { "Content-Type": "application/json" } }) as never, env, {} as ExecutionContext) as Promise<Response>;
    const buttons = [{ icon: "💧", label: "おしっこ", shortcut: "おしっこを記録" }];
    expect((await dev("/api/core/widget/buttons", { method: "PUT", body: JSON.stringify([{ label: "" }]) })).status).toBe(400);
    expect((await dev("/api/core/widget/buttons", { method: "PUT", body: JSON.stringify(buttons) })).status).toBe(200);
    expect(((await (await dev("/api/core/widget")).json()) as WidgetSettingsResponse).buttons).toEqual(buttons);
    const user = await db.prepare("SELECT id FROM core_users WHERE email = 'buttons@example.invalid'").first<{ id: number }>();
    const key = generateWidgetKey();
    await db.prepare("INSERT INTO core_widget_keys (user_id, key_hash, created_at) VALUES (?, ?, '2026-12-04T00:00:00Z')").bind(user!.id, await hashWidgetKey(key)).run();
    const data = (await (await call("/api/widget/data", { headers: { Authorization: `Bearer ${key}` } })).json()) as WidgetResponse;
    expect(data.buttons).toEqual(buttons);
  });

  it("ほかの API と設定の口は、今までどおりログインが要る(合言葉では入れない)", async () => {
    const { call, key } = await setup();
    for (const path of ["/api/core/widget", "/api/core/home", "/api/f/piyolog/summary"]) {
      const res = await call(path, { headers: { Authorization: `Bearer ${key}` } });
      expect(res.status).not.toBe(200);
    }
  });
});

describe("Scriptable の本体を、代わりの機能の上で動かす", () => {
  const origin = "https://sabu6.example.invalid";
  const respond = (data: unknown) => (url: string, headers: Record<string, string>) => {
    if (!headers.Authorization?.startsWith("Bearer ")) return { status: 401, body: JSON.stringify({ error: "合言葉がありません" }) };
    if (url.endsWith("/api/widget/data")) return { status: 200, body: JSON.stringify(data) };
    if (url.endsWith("/api/widget/character.png")) return { status: 200, body: "png" };
    return { status: 404, body: "{}" };
  };

  it("どの大きさでも最後まで描ける(グラフも)", async () => {
    for (const scene of ["calm", "feeding", "pressure"] as const) {
      const { now, data } = sampleResponse(scene);
      vi.useFakeTimers({ now, toFake: ["Date"] });
      try {
        for (const [family, parameter] of [
          ["small", ""],
          ["medium", ""],
          ["large", ""],
          ["accessoryRectangular", ""],
          ["accessoryInline", ""],
          ["accessoryCircular", ""],
          ["medium", "気圧"],
          ["small", "グラフ"],
          ["accessoryRectangular", "気圧"],
        ] as const) {
          const { widget } = await runWidgetScript(scriptSource, origin, { family, parameter, key: generateWidgetKey(), respond: respond(data) });
          const html = widgetHtml(widget, family, "light", now);
          expect(html.length, `${scene} ${family} ${parameter}`).toBeGreaterThan(100);
          if (parameter) expect(html).toContain("<svg");
          if (family === "accessoryRectangular" && !parameter) expect(html).toMatch(/ミルク[\s\S]*おむつ[\s\S]*気圧/);
          if (family === "small" && !parameter) {
            const expected = { calm: "さぶろー", feeding: "ミルク・次", pressure: "気圧・" }[scene];
            expect(html).toContain(expected);
          }
        }
      } finally {
        vi.useRealTimers();
      }
    }
  });

  it("押し先: 中サイズは行ごと、小サイズは大きく出したものの画面", async () => {
    const { now, data } = sampleResponse("feeding");
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      const medium = (await runWidgetScript(scriptSource, origin, { family: "medium", key: generateWidgetKey(), respond: respond(data) })).widget as {
        url: string;
      };
      // webapp:// やショートカット経由のときは、いったんこのスクリプトを開き、開く画面を SABU6 に伝える
      expect(medium.url).toBe("scriptable:///run/SABU6?sabu6open=%2F");
      expect(JSON.stringify(medium)).toContain("scriptable:///run/SABU6?sabu6open=%2Fweather%2F");
      const small = (await runWidgetScript(scriptSource, origin, { family: "small", key: generateWidgetKey(), respond: respond(data) })).widget as {
        url: string;
      };
      expect(small.url).toBe("scriptable:///run/SABU6?sabu6open=%2Fpiyolog%2F");
      // Safari で開く設定なら、その画面の URL を直接
      const safari = { ...data, open: { ...data.open, template: OPEN_TEMPLATES.safari } };
      const s2 = (await runWidgetScript(scriptSource, origin, { family: "small", key: generateWidgetKey(), respond: respond(safari) })).widget as { url: string };
      expect(s2.url).toBe("https://sabu6.example.invalid/piyolog/");
    } finally {
      vi.useRealTimers();
    }
  });

  it("合言葉が無い・違うときは案内を出す。通信できなければ前回の値を使う", async () => {
    const { data } = sampleResponse("calm");
    const noKey = await runWidgetScript(scriptSource, origin, { family: "medium", key: null, respond: respond(data) });
    expect(widgetHtml(noKey.widget, "medium", "light", Date.now())).toContain("合言葉を入れてね");
    expect(noKey.requests).toEqual([]);
    const badKey = await runWidgetScript(scriptSource, origin, {
      family: "medium",
      key: generateWidgetKey(),
      respond: () => ({ status: 401, body: JSON.stringify({ error: "合言葉が違います" }) }),
    });
    expect(widgetHtml(badKey.widget, "medium", "light", Date.now())).toContain("合言葉が違うみたい");

    const files = new Map<string, string>();
    await runWidgetScript(scriptSource, origin, { family: "medium", key: generateWidgetKey(), respond: respond(data), files });
    const offline = await runWidgetScript(scriptSource, origin, {
      family: "accessoryRectangular",
      key: generateWidgetKey(),
      files,
      respond: () => {
        throw new Error("通信できません");
      },
    });
    expect(widgetHtml(offline.widget, "accessoryRectangular", "light", Date.now())).toContain("ミルク");
  });
});

describe("開発者向け設定", () => {
  it("「設定」を続けて押した回数を数える(1.5秒より空いたら数え直す)", async () => {
    const { consecutiveTaps, normalizeDeveloperState } = await import("../src/core/shared/developer");
    expect(consecutiveTaps([0, 500, 1000, 1400])).toBe(4);
    expect(consecutiveTaps([0, 500, 5000, 5300])).toBe(2);
    expect(consecutiveTaps([])).toBe(0);
    expect(normalizeDeveloperState({ enabled: true, options: { widgetCharacterOverlay: "headline", unknown: true } })).toEqual({
      enabled: true,
      options: { widgetCharacterOverlay: "headline" },
    });
    expect(normalizeDeveloperState({ options: { widgetCharacterOverlay: "nope" } }).options.widgetCharacterOverlay).toBe("none");
    expect(normalizeDeveloperState(null)).toEqual({ enabled: false, options: { widgetCharacterOverlay: "none" } });
  });

  it("注意になっている項目が無いときは、ウィジェット全体をさぶろーの画像にする(設定でオフにできる)", async () => {
    const origin = "https://sabu6.example.invalid";
    const requests: string[] = [];
    const respond = (d: unknown) => (url: string) => {
      requests.push(url);
      return url.endsWith("/data") ? { status: 200, body: JSON.stringify(d) } : { status: 200, body: "jpeg" };
    };
    const calm = sampleResponse("calm");
    vi.useFakeTimers({ now: calm.now, toFake: ["Date"] });
    try {
      for (const family of ["small", "medium", "large"] as const) {
        const r = await runWidgetScript(scriptSource, origin, { family, key: generateWidgetKey(), respond: respond(calm.data) });
        const html = widgetHtml(r.widget, family, "light", calm.now);
        expect(html, family).toContain("さぶろーの画像");
        // 重ねるもの: 開発者向け設定の「名前と生後の日数」
        expect(html, family).toContain("テスト・生後1ヶ月13日(生後44日)");
      }
      expect(requests.some((u) => /\/api\/widget\/image\/[12]$/.test(u))).toBe(true);
      const off = await runWidgetScript(scriptSource, origin, { family: "medium", key: generateWidgetKey(), respond: respond({ ...calm.data, idleCharacter: false }) });
      const offHtml = widgetHtml(off.widget, "medium", "light", calm.now);
      expect(offHtml).not.toContain("さぶろーの画像");
      expect(offHtml).toMatch(/2h 0m前|1h 10m前/);
    } finally {
      vi.useRealTimers();
    }
    // ミルクの目安の少し前(注意ではない)なら、さぶろーを出す。目安を過ぎたら出さない(2026-12-03 ユーザー決定)
    const sample = sampleResponse("feeding");
    const feeding = { now: sample.now, data: { ...sample.data, idleCharacter: true } };
    const feedingItem = feeding.data.items.find((i) => i.id === "piyolog.feeding")!;
    const due = Date.parse(feedingItem.warnFrom!);
    expect(feeding.now).toBeLessThan(due);
    vi.useFakeTimers({ now: feeding.now, toFake: ["Date"] });
    try {
      const before = await runWidgetScript(scriptSource, origin, { family: "medium", key: generateWidgetKey(), respond: respond(feeding.data) });
      expect(widgetHtml(before.widget, "medium", "light", feeding.now)).not.toContain("🍼 ミルク");
    } finally {
      vi.useRealTimers();
    }
    vi.useFakeTimers({ now: due + 60_000, toFake: ["Date"] });
    try {
      const busy = await runWidgetScript(scriptSource, origin, { family: "medium", key: generateWidgetKey(), respond: respond(feeding.data) });
      expect(widgetHtml(busy.widget, "medium", "light", due + 60_000)).toContain("🍼 ミルク");
      const byParameter = await runWidgetScript(scriptSource, origin, { family: "medium", parameter: "さぶろー", key: generateWidgetKey(), respond: respond(feeding.data) });
      expect(widgetHtml(byParameter.widget, "medium", "light", due + 60_000)).not.toContain("🍼 ミルク");
    } finally {
      vi.useRealTimers();
    }
  });

  it("さぶろーの画像は、出し始めにランダムに1枚選び、さぶろーを出さない表示に戻るまで同じ1枚を使う", async () => {
    const origin = "https://sabu6.example.invalid";
    const calm = sampleResponse("calm");
    const files = new Map<string, string>();
    const imageRequests: string[] = [];
    const respond = (d: unknown) => (url: string) => {
      if (url.includes("/api/widget/image/")) imageRequests.push(url);
      return url.endsWith("/data") ? { status: 200, body: JSON.stringify(d) } : { status: 200, body: "jpeg" };
    };
    const random = vi.spyOn(Math, "random");
    vi.useFakeTimers({ now: calm.now, toFake: ["Date"] });
    try {
      random.mockReturnValue(0);
      await runWidgetScript(scriptSource, origin, { family: "medium", key: generateWidgetKey(), files, respond: respond(calm.data) });
      expect(JSON.parse(files.get("/lib/sabu6-idle-choice.json")!)).toEqual({ id: 1 });
      // 乱数が変わっても、同じ画像のまま(画像は保存したものを使う)
      random.mockReturnValue(0.99);
      await runWidgetScript(scriptSource, origin, { family: "large", key: generateWidgetKey(), files, respond: respond(calm.data) });
      expect(JSON.parse(files.get("/lib/sabu6-idle-choice.json")!)).toEqual({ id: 1 });
      expect(imageRequests).toEqual([`${origin}/api/widget/image/1`]);
      // さぶろーを出さない表示(設定でオフ)に戻ったら忘れ、次に出すときは選び直す
      await runWidgetScript(scriptSource, origin, { family: "medium", key: generateWidgetKey(), files, respond: respond({ ...calm.data, idleCharacter: false }) });
      expect(files.has("/lib/sabu6-idle-choice.json")).toBe(false);
      await runWidgetScript(scriptSource, origin, { family: "medium", key: generateWidgetKey(), files, respond: respond(calm.data) });
      expect(JSON.parse(files.get("/lib/sabu6-idle-choice.json")!)).toEqual({ id: 2 });
    } finally {
      vi.useRealTimers();
      random.mockRestore();
    }
  });

  it("さぶろーを出すかの判定、画像の選び方、グラフの今の値", () => {
    const now = Date.parse("2026-12-01T03:00:00Z");
    const soon = { level: "notice" as const, focusFrom: new Date(now - 1).toISOString(), warnFrom: new Date(now + 1).toISOString() };
    const passed = { level: "normal" as const, warnFrom: new Date(now).toISOString() };
    const warnNow = { level: "warn" as const };
    // 目安の少し前(focusFrom を過ぎただけ)では隠さない。目安を過ぎた・今 注意の項目があれば隠す
    expect(script.showsCharacter({ items: [{}] }, now, null)).toBe(true);
    expect(script.showsCharacter({ items: [soon] }, now, null)).toBe(true);
    expect(script.showsCharacter({ items: [soon, passed] }, now, null)).toBe(false);
    expect(script.showsCharacter({ items: [warnNow] }, now, null)).toBe(false);
    expect(script.showsCharacter({ items: [{}], idleCharacter: false }, now, null)).toBe(false);
    expect(script.showsCharacter({ items: [warnNow], idleCharacter: false }, now, "さぶろー")).toBe(true);
    expect(script.pickImage([], 0.5)).toBeNull();
    // さぶろーを出している間は、前に選んだ画像を使い続ける。一覧から消えていたら選び直す
    expect(script.chooseIdleImage([{ id: 1 }, { id: 2 }, { id: 3 }], 2, 0.99)).toEqual({ id: 2 });
    expect(script.chooseIdleImage([{ id: 1 }, { id: 3 }], 2, 0.99)).toEqual({ id: 3 });
    expect(script.chooseIdleImage([{ id: 1 }, { id: 3 }], null, 0)).toEqual({ id: 1 });
    expect(script.chooseIdleImage([], 2, 0)).toBeNull();
    expect(script.pickImage([{ id: 1 }, { id: 2 }, { id: 3 }], 0.99)).toEqual({ id: 3 });
    expect(script.pickImage([{ id: 1 }, { id: 2 }, { id: 3 }], 0)).toEqual({ id: 1 });
    expect(script.valueAt([[0, 1000], [10, 1010]], 5)).toBe(1005);
    expect(script.valueAt([[0, 1000], [10, 1010]], 20)).toBeNull();
  });
});

describe("ウィジェット用のさぶろーの画像", () => {
  /** 幅と高さだけを持つ、最小の JPEG の頭(SOF0) */
  const fakeJpeg = (w: number, h: number) =>
    Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0, 0, 0, 0, 0, 0, 0, 0]);
  const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

  it("JPEG の幅と高さを読む", async () => {
    const { parseJpegSize } = await import("../src/core/server/routes/widget-routes");
    expect(parseJpegSize(fakeJpeg(1200, 900))).toEqual({ width: 1200, height: 900 });
    expect(parseJpegSize(Uint8Array.from([0x89, 0x50]))).toBeNull();
  });

  it("登録・一覧・削除。10枚まで、大きすぎる画像は断る。ウィジェットからは合言葉で読める", async () => {
    const db = createFakeD1();
    await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
    const env = { DB: db, ASSETS: { fetch: async () => new Response("") } as unknown as Fetcher, AUTH_MODE: "dev", DEV_USER_EMAIL: "a@example.invalid" } as Env;
    const core = createCore({ features, servers: featureServers, featureMigrations });
    const call = (path: string, init?: RequestInit) =>
      core.fetch!(new Request(`http://localhost${path}`, init) as never, env, {} as ExecutionContext) as Promise<Response>;
    const post = (bytes: Uint8Array) =>
      call("/api/core/widget/images", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: b64(bytes) }) });

    expect((await post(fakeJpeg(1300, 800))).status).toBe(400); // 長い辺が 1200px を超える
    expect((await post(Uint8Array.from([1, 2, 3]))).status).toBe(400);
    for (let i = 0; i < 10; i++) expect((await post(fakeJpeg(1200, 900))).status).toBe(200);
    expect((await post(fakeJpeg(1200, 900))).status).toBe(400); // 11枚目
    const list = (await (await call("/api/core/widget/images")).json()) as { id: number; width: number }[];
    expect(list).toHaveLength(10);
    expect(list[0]).toMatchObject({ width: 1200, height: 900 });
    expect((await call(`/api/core/widget/images/${list[0]!.id}`, { method: "DELETE" })).status).toBe(200);
    expect(((await (await call("/api/core/widget/images")).json()) as unknown[]).length).toBe(9);

    // ウィジェットからは合言葉で読む。値にも画像の一覧が入る
    const key = generateWidgetKey();
    await db.prepare("INSERT INTO core_widget_keys (user_id, key_hash, created_at) VALUES (1, ?, '2026-12-02T00:00:00Z')").bind(await hashWidgetKey(key)).run();
    const id = list[1]!.id;
    expect((await call(`/api/widget/image/${id}`)).status).toBe(401);
    const image = await call(`/api/widget/image/${id}`, { headers: { Authorization: `Bearer ${key}` } });
    expect(image.status).toBe(200);
    expect(image.headers.get("Content-Type")).toBe("image/jpeg");
    const data = (await (await call("/api/widget/data", { headers: { Authorization: `Bearer ${key}` } })).json()) as WidgetResponse;
    expect(data.images).toHaveLength(9);
  });
});

describe("大サイズの予報の段", () => {
  it("今日の3時間ごとの天気と気温、過ぎた欄の印、明日の天気と最高・最低", async () => {
    const { weatherForecast, weatherEmoji, mmText, pressureDays } = await import("../src/features/weather/shared/widget-values");
    const DAY0 = Date.parse("2026-11-30T15:00:00Z"); // 日本時間 12/1 0:00
    const points: HourPoint[] = Array.from({ length: 48 }, (_, h) => ({
      at: DAY0 + h * HOUR_MS,
      pressure: 1015,
      temperature: h < 24 ? 5 + (h % 24) / 2 : 10 + (h % 24) / 3,
      weather: h < 24 ? (h >= 12 && h < 15 ? "rain" : "clear") : "cloudy",
      precipitation: 0,
      humidity: 50,
      isDay: h % 24 >= 6 && h % 24 < 17,
      resolution: "fine",
      // 降水確率: 今日の12〜15時は 43〜63%、明日は最大 34%、今日の0〜3時は値なし
      precipProbability: h < 3 ? null : h < 24 ? (h >= 12 && h < 15 ? 43 + (h - 12) * 10 : 4) : 34,
    }));
    const f = weatherForecast(points, DAY0 + 10 * HOUR_MS)!;
    const text = (lines: { text: string }[]) => lines.map((l) => l.text);
    // 気圧のグラフにそろえ、今(10時)の2時間前(8時)を含む区切り(6時)から8欄。0時は日付
    expect(f.slots.map((s) => s.label)).toEqual(["6時", "9時", "12時", "15時", "18時", "21時", "12/2", "3時"]);
    expect(f.slots[0]).toMatchObject({ icon: "☀️", past: true });
    expect(f.slots[0]!.current).toBeUndefined();
    // 今の欄(9〜12時)は目立たせる。過ぎていない
    expect(f.slots[1]).toMatchObject({ label: "9時", current: true });
    expect(f.slots[1]!.past).toBeUndefined();
    expect(text(f.slots[1]!.lines)[0]).toBe("10°");
    // 気温・降水確率(その3時間の最大、10% 単位)・降水量(その3時間の合計)
    expect(f.slots[2]).toMatchObject({ icon: "☔" });
    expect(text(f.slots[2]!.lines)).toEqual(["11°", "60%", "0mm"]);
    expect(f.slots[2]!.lines.map((l) => l.tone)).toEqual(["main", "rain", "sub"]);
    expect(f.slots[6]).toMatchObject({ icon: "☁️" });
    // 夜中(0時台)なら、前の日の21時の区切りから始まる
    expect(weatherForecast(points, DAY0 + 24 * HOUR_MS + 30 * 60 * 1000)!.slots[0]!.label).toBe("21時");
    // 右に明日(明後日は予報が無いので出さない)
    expect(f.days).toEqual([{ label: "明日", icon: "☁️", lines: [{ text: "18°/10°", tone: "main" }, { text: "30%", tone: "rain" }, { text: "0mm", tone: "sub" }] }]);
    expect(f.title).toBeNull();
    expect(weatherForecast(points, DAY0 + 10 * HOUR_MS, "自宅")!.title).toBe("📍自宅");
    // 気圧のまとめ(明日): 予報が平らなら「穏やか」だけ。その日の範囲(from・to)も返す(iPhone 側で小さなグラフを描く)
    expect(pressureDays(points, DEFAULT_THRESHOLDS, DAY0 + 10 * HOUR_MS)).toEqual([
      { label: "明日", from: DAY0 + 24 * HOUR_MS, to: DAY0 + 48 * HOUR_MS, lines: [{ text: "穏やか", tone: "main" }] },
    ]);
    const dropping = points.map((p) => ({ ...p, pressure: p.at >= DAY0 + 27 * HOUR_MS ? 1015 - Math.min(p.at - (DAY0 + 27 * HOUR_MS), 3 * HOUR_MS) / HOUR_MS : 1015 }));
    expect(pressureDays(dropping, DEFAULT_THRESHOLDS, DAY0 + 10 * HOUR_MS)[0]!.lines).toEqual([
      { text: "⚠️警戒", tone: "warn" },
      { text: "3時〜", tone: "sub" },
    ]);
    expect(mmText(0)).toBe("0mm");
    expect(mmText(0.44)).toBe("0.4mm");
    expect(mmText(12.6)).toBe("13mm");
    expect(weatherEmoji(null, true)).toBe("・");
    expect(weatherForecast([], DAY0)).toBeNull();
  });

  it("大サイズは、横並び・気圧のグラフ・予報の段を並べる", async () => {
    const { now, data } = sampleResponse("feeding");
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      const r = await runWidgetScript(scriptSource, "https://sabu6.example.invalid", {
        family: "large",
        key: generateWidgetKey(),
        respond: (url) => (url.endsWith("/data") ? { status: 200, body: JSON.stringify(data) } : { status: 200, body: "png" }),
      });
      const html = widgetHtml(r.widget, "large", "light", now);
      expect(html).toContain("🍼 ミルク");
      expect(html).toContain("<svg");
      expect(html).toContain("12時");
      expect(html).toContain("明日");
      expect(html).toContain("明後日");
      expect(html).toContain("📍自宅");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("上の段のアプリのアイコンと、iPad の特大サイズ", () => {
  const origin = "https://sabu6.example.invalid";
  it("中・大は上の段の右にアイコンを出し、押すとそのアプリのリンクを開く。アイコンは版ごとに保存して使い回す", async () => {
    const { now, data } = sampleResponse("feeding");
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      const files = new Map<string, string>();
      for (const family of ["medium", "large"] as const) {
        const r = await runWidgetScript(scriptSource, origin, {
          family,
          key: generateWidgetKey(),
          files,
          respond: (url) => (url.endsWith("/data") ? { status: 200, body: JSON.stringify(data) } : { status: 200, body: "png" }),
        });
        // アイコンの押し先は、このスクリプトを動かす URL(そこからアプリのリンクを開く。https を直接付けると SABU6 が開いた)
        expect(JSON.stringify(r.widget)).toContain('"url":"scriptable:///run/SABU6?sabu6link=piyolog"');
        expect(JSON.stringify(r.widget)).not.toContain(data.links[0]!.url);
        // 2回目(大)は、保存したアイコンを使う
        const iconRequests = r.requests.filter((u) => u.includes("/api/widget/link-icon/piyolog"));
        expect(iconRequests.length, family).toBe(family === "medium" ? 1 : 0);
      }
      expect([...files.keys()]).toContain("/lib/sabu6-link-piyolog-v1");
      // 版が変わったら取り直し、古いファイルは消す
      const v2 = { ...data, links: [{ ...data.links[0]!, icon: { version: 2 } }] };
      await runWidgetScript(scriptSource, origin, {
        family: "medium",
        key: generateWidgetKey(),
        files,
        respond: (url) => (url.endsWith("/data") ? { status: 200, body: JSON.stringify(v2) } : { status: 200, body: "png" }),
      });
      expect([...files.keys()].filter((k) => k.startsWith("/lib/sabu6-link-"))).toEqual(["/lib/sabu6-link-piyolog-v2"]);
      // アイコンを読めなければ、名前の文字を出す
      const failed = await runWidgetScript(scriptSource, origin, {
        family: "medium",
        key: generateWidgetKey(),
        respond: (url) => (url.endsWith("/data") ? { status: 200, body: JSON.stringify(data) } : { status: 404, body: "{}" }),
      });
      expect(widgetHtml(failed.widget, "medium", "light", now)).toContain("ぴよログ");
    } finally {
      vi.useRealTimers();
    }
  });

  it("アイコンを押してスクリプトが開かれたら、SABU6 が返した一覧のリンクだけを開く", async () => {
    const { data } = sampleResponse("feeding");
    const files = new Map([["/lib/sabu6-widget-data.json", JSON.stringify({ savedAt: Date.now(), data })]]);
    const respond = (url: string) => (url.endsWith("/data") ? { status: 200, body: JSON.stringify(data) } : { status: 404, body: "{}" });
    const ok = await runWidgetScript(scriptSource, origin, { family: null, key: generateWidgetKey(), files, queryParameters: { sabu6link: "piyolog" }, respond });
    expect(ok.opened).toEqual([data.links[0]!.url]);
    expect(ok.requests).toEqual([]);
    // 一覧に無い ID は開かない(取り直しても無ければ何もしない)
    const ng = await runWidgetScript(scriptSource, origin, { family: null, key: generateWidgetKey(), files, queryParameters: { sabu6link: "https://evil.example/" }, respond });
    expect(ng.opened).toEqual([]);
  });

  it("特大(iPad)は、左に3項目を縦に、右に気圧のグラフと天気を並べ、文字を大きくする", async () => {
    const { now, data } = sampleResponse("pressure");
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      const r = await runWidgetScript(scriptSource, origin, {
        family: "extraLarge",
        key: generateWidgetKey(),
        device: { width: 834, height: 1194, isPad: true },
        respond: (url) => (url.endsWith("/data") ? { status: 200, body: JSON.stringify(data) } : { status: 200, body: "png" }),
      });
      const html = widgetHtml(r.widget, "extraLarge", "light", now);
      expect(html).toMatch(/ミルク[\s\S]*活動[\s\S]*おむつ[\s\S]*<svg[\s\S]*明日/);
      expect(html).toContain("font-size:24px");
      const json = JSON.stringify(r.widget);
      expect(json).toContain("sabu6link=piyolog");
      expect(json).toContain("scriptable:///run/SABU6?sabu6open=%2Fpiyolog%2F");
      // 左右の幅と高さは、HIG の大きさ(715.5×342)から外側の余白を除いた 687×318 を分ける。右はグラフと天気で高さいっぱい
      expect(json).toContain('"size":{"width":280,"height":318}');
      expect(json).toContain('"size":{"width":391,"height":318}');
      // 注意書きとアプリのアイコンは、右上ではなく左下(3項目の下)。アイコンは 64pt
      expect(html).toMatch(/おむつ[\s\S]*sabu6link|おむつ[\s\S]*さぶろー[\s\S]*<svg/);
      expect(json).toContain('"imageSize":{"width":64,"height":64}');
    } finally {
      vi.useRealTimers();
    }
  });

  it("ウィジェットの中の大きさ: iPad・iPhone とも HIG の表から。分からなければ null", () => {
    const load = (device: { width: number; height: number; isPad: boolean } | null) => {
      const g = device ? { Device: { screenSize: () => device, isPad: () => device.isPad } } : {};
      const src = readFileSync(join(__dirname, "../src/core/server/widget/scriptable-widget.js"), "utf8");
      const module = { exports: {} as Record<string, unknown> };
      new Function("module", "exports", ...Object.keys(g), `${src}\nmodule.exports.__size = widgetSize;`)(module, module.exports, ...Object.values(g));
      return module.exports.__size as (f: string) => { width: number; height: number | null } | null;
    };
    expect(load({ width: 834, height: 1194, isPad: true })("extraLarge")).toEqual({ width: 687, height: 318 });
    expect(load({ width: 1366, height: 1024, isPad: true })("large")).toEqual({ width: 350, height: 354 });
    expect(load({ width: 393, height: 852, isPad: false })("large")).toEqual({ width: 310, height: 330 });
    expect(load({ width: 393, height: 852, isPad: false })("medium")).toEqual({ width: 310, height: 134 });
    expect(load({ width: 430, height: 932, isPad: false })("small")).toEqual({ width: 142, height: 146 });
    expect(load({ width: 393, height: 852, isPad: false })("extraLarge")).toBeNull();
    expect(load(null)("large")).toBeNull();
  });
});

describe("ボタンのウィジェット(ショートカットを呼ぶ)", () => {
  const origin = "https://sabu6.example.invalid";
  const run = async (family: string, data: unknown) =>
    runWidgetScript(scriptSource, origin, {
      family,
      parameter: "ボタン",
      key: generateWidgetKey(),
      device: { width: 393, height: 852, isPad: false },
      respond: (url) => (url.endsWith("/data") ? { status: 200, body: JSON.stringify(data) } : { status: 404, body: "{}" }),
    });

  it("登録したボタンを並べ、押すとそのショートカットを動かす。さぶろーやグラフより優先する", async () => {
    const { now, data } = sampleResponse("calm");
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      const r = await run("medium", data);
      const json = JSON.stringify(r.widget);
      expect(json).toContain(`"url":"${shortcutRunUrl("おしっこを記録")}"`);
      expect(json).toContain(`"url":"${shortcutRunUrl("うんちを記録")}"`);
      const html = widgetHtml(r.widget, "medium", "light", now);
      expect(html).toContain("おしっこ");
      expect(html).not.toContain("さぶろーの画像");
      // 中サイズは 4 列。2 個なら 1 行で、1 つのボタンは (310 - 6×3) / 4 = 73pt 幅
      expect(json).toContain('"size":{"width":73,');
      // 本体の URL の組み立ては、サーバーの関数と同じ
      expect(script.shortcutRunUrl("あ&い")).toBe(shortcutRunUrl("あ&い"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("中サイズは 4×3 の 12 個まで。小サイズとロック画面は押し先が1つなので案内だけ。登録が無ければ案内を出す", async () => {
    const { now, data } = sampleResponse("feeding");
    const many = Array.from({ length: 12 }, (_, i) => ({ icon: "🍼", label: `b${i + 1}`, shortcut: `s${i + 1}` }));
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      const medium = JSON.stringify((await run("medium", { ...data, buttons: many })).widget);
      expect(medium).toContain(shortcutRunUrl("s12"));
      const small = await run("small", { ...data, buttons: many });
      expect(JSON.stringify(small.widget)).not.toContain("shortcuts://");
      expect(widgetHtml(small.widget, "small", "light", now)).toContain("ホーム画面の中・大");
      const empty = widgetHtml((await run("medium", { ...data, buttons: [] })).widget, "medium", "light", now);
      expect(empty).toContain("6. ボタン");
      const lock = widgetHtml((await run("accessoryRectangular", data)).widget, "accessoryRectangular", "light", now);
      expect(lock).toContain("ホーム画面の中・大");
    } finally {
      vi.useRealTimers();
    }
  });

  it("設定の検査: 12 個まで、名前とショートカットの名前は必須。保存した値は壊れたものを捨てる", () => {
    const ok = validateWidgetButtons([{ icon: " 💧 ", label: " おしっこ ", shortcut: " おしっこを記録 " }]);
    expect(ok).toEqual({ ok: true, value: [{ icon: "💧", label: "おしっこ", shortcut: "おしっこを記録" }] });
    expect(validateWidgetButtons({}).ok).toBe(false);
    expect(validateWidgetButtons(Array.from({ length: 13 }, () => ({ icon: "", label: "a", shortcut: "b" }))).ok).toBe(false);
    expect(validateWidgetButtons([{ icon: "", label: "", shortcut: "b" }])).toEqual({ ok: false, error: "1つ目の名前は1〜12文字にしてください" });
    expect(validateWidgetButtons([{ icon: "", label: "a", shortcut: " " }]).ok).toBe(false);
    expect(normalizeWidgetButtons([null, { label: "a" }, { label: "a", shortcut: "b" }])).toEqual([{ icon: "", label: "a", shortcut: "b" }]);
    expect(normalizeWidgetButtons("x")).toEqual([]);
  });
});

describe("大サイズの気圧のグラフと天気の欄の時刻をそろえる", () => {
  it("天気の欄の真ん中が、グラフの上でその欄の時刻になる。グラフは8欄の範囲だけで、右は日の欄", () => {
    const s = script as unknown as {
      forecastLayout(f: unknown, w: number): { slotW: number; shift: number; daysW: number };
      alignedLayout(f: unknown, w: number): { from: number; to: number; plotW: number; dayBoxes: { x: number; w: number }[] };
    };
    const first = Date.parse("2026-12-03T03:00:00Z"); // 日本時間 12時
    const forecast = {
      slots: Array.from({ length: 8 }, (_, i) => ({ at: first + i * 3 * HOUR_MS, label: "", icon: "", lines: [] })),
      days: [{}, {}],
    };
    const { slotW, shift, daysW } = s.forecastLayout(forecast, 660);
    const { from, to, plotW, dayBoxes } = s.alignedLayout(forecast, 660);
    const xOf = (t: number) => ((t - from) / (to - from)) * plotW;
    for (let i = 0; i < 8; i++) {
      expect(xOf(first + i * 3 * HOUR_MS)).toBeCloseTo(i * slotW - shift + slotW / 2, 6);
    }
    // グラフの右端は8欄目の終わり。日の欄は、天気の段の日の欄と同じ位置
    expect(plotW).toBeCloseTo(8 * slotW - shift, 6);
    expect(dayBoxes).toEqual([
      { x: 660 - daysW, w: 86 },
      { x: 660 - daysW + 94, w: 86 },
    ]);
  });

  it("天気の段は、押すとさぶーるの「天気」の画面(/weather/forecast/)を開く", () => {
    const { data } = sampleResponse("feeding");
    // 共通部分は、機能のホームの後ろに subPath を付ける(サンプルは共通部分を通らないので、機能が返す値で確かめる)
    expect(data.forecasts[0]!.subPath).toBe("forecast/");
  });
});

describe("押した場所の画面を開く(Scriptable → SABU6 に開く画面を伝える)", () => {
  it("スクリプトが URL で開かれたら、開く画面を伝えてから、設定の開き方で SABU6 を開く", async () => {
    const { data } = sampleResponse("feeding");
    const shortcut = { ...data, open: { ...data.open, template: OPEN_TEMPLATES.shortcut } };
    const r = await runWidgetScript(scriptSource, "https://sabu6.example.invalid", {
      family: null,
      key: generateWidgetKey(),
      queryParameters: { sabu6open: "/weather/forecast/" },
      respond: (url) => (url.endsWith("/data") ? { status: 200, body: JSON.stringify(shortcut) } : { status: 200, body: "{}" }),
    });
    expect(r.posted).toEqual([{ url: "https://sabu6.example.invalid/api/widget/navigate", body: JSON.stringify({ path: "/weather/forecast/" }) }]);
    expect(r.opened).toEqual(["shortcuts://run-shortcut?name=SABU6%E3%82%92%E9%96%8B%E3%81%8F&input=text&text=%2Fweather%2Fforecast%2F"]);
  });

  it("サーバー: 開く画面は1回だけ、1分まで受け取れる。形の違うパスは断る", async () => {
    const { isWidgetNavPath, takeWidgetNav } = await import("../src/core/server/routes/widget-routes");
    expect(isWidgetNavPath("/")).toBe(true);
    expect(isWidgetNavPath("/weather/forecast/")).toBe(true);
    expect(isWidgetNavPath("https://example.invalid/")).toBe(false);
    expect(isWidgetNavPath("//example.invalid/")).toBe(false);
    expect(isWidgetNavPath("/weather")).toBe(false);

    const db = createFakeD1();
    await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
    const env = { DB: db, ASSETS: { fetch: async () => new Response("") } as unknown as Fetcher, AUTH_MODE: "dev", DEV_USER_EMAIL: "nav@example.invalid" } as Env;
    const core = createCore({ features, servers: featureServers, featureMigrations });
    const call = (path: string, init?: RequestInit) =>
      core.fetch!(new Request(`http://localhost${path}`, init) as never, env, {} as ExecutionContext) as Promise<Response>;
    // 合言葉の持ち主(ログインする人と同じ)
    expect((await call("/api/core/me")).status).toBe(200);
    const key = generateWidgetKey();
    await db.prepare("INSERT INTO core_widget_keys (user_id, key_hash, created_at) VALUES (1, ?, '2026-12-03T00:00:00Z')").bind(await hashWidgetKey(key)).run();
    const post = (path: string, k = key) =>
      call("/api/widget/navigate", { method: "POST", headers: { Authorization: `Bearer ${k}`, "Content-Type": "application/json" }, body: JSON.stringify({ path }) });

    expect((await post("/weather/forecast/", generateWidgetKey())).status).toBe(401);
    expect((await post("https://example.invalid/")).status).toBe(400);
    expect((await post("/weather/forecast/")).status).toBe(200);
    expect(await (await call("/api/core/widget/navigate")).json()).toEqual({ path: "/weather/forecast/" });
    // 2回目は無い
    expect(await (await call("/api/core/widget/navigate")).json()).toEqual({ path: null });
    // 1分より前のものは捨てる
    expect((await post("/piyolog/")).status).toBe(200);
    expect(await takeWidgetNav(db, 1, Date.now() + 61 * 1000)).toBeNull();
  });
});
