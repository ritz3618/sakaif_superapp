/**
 * 食事記録: ヘルスケアとの食事のデータのやりとり(2026-12-10)のテスト。架空のデータだけを使い、外部には接続しない。
 * 取り込み(カロミルなどの1日の合計)・2日後の書き込み・今すぐ書く・二度は書かないこと。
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
import { ackText, exportOneProblem, exportRange, exportShortcutUrl, parseAck, parseIntakeSamples, sentGap, toIntakeValue } from "../src/features/meal/shared/health";
import { goalChanges, parseSheet, sheetSummary } from "../src/features/meal/shared/sheet-import";
import type { DayState, HealthStatus, Person, TrendDay } from "../src/features/meal/shared/types";
import { createFakeD1 } from "./helpers/fake-d1";

const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());

describe("ヘルスケアの値の読み取り", () => {
  it("「日付 値」の行を読む。kJ は kcal に、mg は g に直す。同じ日は足す。読めない行は飛ばす", () => {
    expect(toIntakeValue("kcal", "2,150 kcal")).toBe(2150);
    expect(toIntakeValue("kcal", "8368 kJ")).toBe(2000);
    expect(toIntakeValue("protein", "95.4 g")).toBe(95.4);
    expect(toIntakeValue("fat", "500 mg")).toBe(0.5);
    expect(toIntakeValue("kcal", "-5")).toBeNull();
    const { samples, skipped } = parseIntakeSamples(
      "kcal",
      "2026-12-01T00:00:00+09:00 2150\n2026-12-02T00:00:00+09:00 1800 kcal\n2026-12-02T12:00:00+09:00 200\nなにか\n",
    );
    expect(samples).toEqual([
      { date: "2026-12-01", value: 2150 },
      { date: "2026-12-02", value: 2000 },
    ]);
    expect(skipped).toBe(1);
    expect(parseIntakeSamples("protein", { text: "2026-12-01 80" }).samples).toEqual([{ date: "2026-12-01", value: 80 }]);
  });

  it("書く日の範囲は、書き始める日〜今日 − 2日(さかのぼるのは30日まで)。書き始める日が無ければ書かない", () => {
    expect(exportRange("2026-12-10", null, addDays)).toBeNull();
    expect(exportRange("2026-12-10", "2026-12-01", addDays)).toEqual({ from: "2026-12-01", to: "2026-12-08" });
    expect(exportRange("2026-12-10", "2026-12-09", addDays)).toBeNull();
    expect(exportRange("2026-12-10", "2025-01-01", addDays)).toEqual({ from: "2026-11-09", to: "2026-12-08" });
    expect(exportOneProblem("2026-12-09", "2026-12-10", "2026-12-01")).toBeNull();
    expect(exportOneProblem("2026-12-10", "2026-12-10", "2026-12-01")).toMatch("終わっていない");
    expect(exportOneProblem("2026-11-30", "2026-12-10", "2026-12-01")).toMatch("書き始める日");
    expect(exportShortcutUrl("2026-12-09")).toBe("shortcuts://run-shortcut?name=SABU6%20%E3%83%98%E3%83%AB%E3%82%B9%E3%82%B1%E3%82%A2%E3%81%AB%E6%9B%B8%E3%81%8F&input=text&text=2026-12-09");
  });

  it("書いた日の知らせを読み直せる。書いたあとの直しの差は、ヘルスケアの方が多ければ正", () => {
    const days = [{ date: "2026-12-08", at: "2026-12-08 12:00", kcal: 2100, protein: 90.5, fat: 60, carbs: 270.2 }];
    expect(parseAck(ackText(days))).toEqual(days);
    expect(parseAck("こわれた;2026-12-08:1:2")).toEqual([]);
    expect(sentGap(2100, 1900)).toBe(200);
    expect(sentGap(2100, 2100)).toBeNull();
    expect(sentGap(null, 2100)).toBeNull();
  });
});

let setupCount = 0;

async function setup() {
  // 共通部分は、ログインした人をメールアドレスで覚えておく(テストごとに別の人にする)
  setupCount += 1;
  const email = `health-parent-${setupCount}@example.invalid`;
  const db = createFakeD1();
  await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
  const core = createCore({ features, servers: featureServers, featureMigrations });
  const assets = { fetch: async () => new Response("") } as unknown as Fetcher;
  const devEnv = { DB: db, ASSETS: assets, AUTH_MODE: "dev", DEV_USER_EMAIL: email } as Env;
  const accessEnv = { DB: db, ASSETS: assets, AUTH_MODE: "access" } as Env;
  const call = (env: Env, path: string, init?: RequestInit) =>
    core.fetch!(
      new Request(`${env.AUTH_MODE === "dev" ? "http://localhost" : "https://sabu6.example.invalid"}${path}`, init) as never,
      env,
      {} as ExecutionContext,
    ) as Promise<Response>;
  const api = async <T>(path: string, method = "GET", body?: unknown): Promise<T> => {
    const response = await call(devEnv, `/api/f/meal${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await response.json()) as T & { error?: string };
    if (!response.ok) throw new Error(`${response.status} ${json.error}`);
    return json;
  };
  await api("/people");
  const people = await api<Person[]>("/people");
  const self = people.find((p) => p.isSelf)!;
  const food = await api<{ id: number }>("/foods", "POST", { name: "テスト定食", brand: "", baseLabel: "1食", baseGrams: null, kcal: 700, protein: 30, fat: 20, carbs: 100 });
  const { key } = await api<{ key: string }>("/keys/weight", "POST");
  const open = async <T>(path: string, init: RequestInit = {}): Promise<{ status: number; body: T }> => {
    const response = await call(accessEnv, `/api/open/meal${path}`, { ...init, headers: { Authorization: `Bearer ${key}`, ...(init.headers ?? {}) } });
    return { status: response.status, body: (await response.json()) as T };
  };
  const record = (date: string, ratio = 100) => api<DayState>("/entries", "POST", { personId: self.id, date, slot: "lunch", foodId: food.id, ratio });
  return { api, open, self, record };
}

interface ExportResponse {
  days: { date: string; at: string; kcal: number; protein: number; fat: number; carbs: number }[];
  ack: string;
  message: string;
}

describe("ヘルスケアから取り込む", () => {
  it("種類ごとに送った1日の合計を、SABU6 で記録の無い日だけ使う(記録した日は記録を使う)", async () => {
    const { api, open, self, record } = await setup();
    const d1 = addDays(today, -20);
    const d2 = addDays(today, -19);
    const send = (type: string, text: string) =>
      open<{ saved: number; message: string }>(`/intake?type=${type}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
    expect((await send("kcal", `${d1}T00:00:00+09:00 2150 kcal\n${d2}T00:00:00+09:00 1900 kcal`)).body.saved).toBe(2);
    await send("protein", `${d1}T00:00:00+09:00 95 g`);
    await send("fat", `${d1}T00:00:00+09:00 60 g`);
    await send("carbs", `${d1}T00:00:00+09:00 280 g`);
    // 同じ日を送り直すと上書き(増えない)
    await send("kcal", `${d1}T00:00:00+09:00 2200 kcal`);
    expect((await open("/intake?type=sugar", { method: "POST", body: "" })).status).toBe(400);

    // 1日の画面: 記録の無い日は、取り込んだ合計を読むだけの行で出す
    const day1 = await api<DayState>(`/day?person=${self.id}&date=${d1}`);
    expect(day1.entries).toEqual([]);
    expect(day1.health.imported).toMatchObject({ kcal: 2200, protein: 95, fat: 60, carbs: 280 });

    // 記録した日は記録を使う(グラフ)
    await record(d2);
    const trend = await api<{ days: TrendDay[] }>(`/trend?person=${self.id}&days=30`);
    expect(trend.days.find((d) => d.date === d1)).toMatchObject({ kcal: 2200, imported: true, entries: 0 });
    expect(trend.days.find((d) => d.date === d2)).toMatchObject({ kcal: 700, imported: false, entries: 1 });

    // 設定: 日数と期間。まとめて消せる
    const status = await api<HealthStatus>("/health");
    expect(status.intake).toEqual({ days: 2, from: d1, to: d2 });
    expect((await api<HealthStatus>("/health/intake", "DELETE")).intake.days).toBe(0);
    expect((await api<DayState>(`/day?person=${self.id}&date=${d1}`)).health.imported).toBeNull();
  });
});

describe("ヘルスケアに書く", () => {
  it("書き始める日を決めるまでは書かない。決めたら、その日が終わって2日後から、記録のある日を1回だけ書く", async () => {
    const { api, open, record } = await setup();
    const old = addDays(today, -5);
    const twoDaysAgo = addDays(today, -2);
    const yesterday = addDays(today, -1);
    await record(old);
    await record(twoDaysAgo);
    await record(twoDaysAgo, 50);
    await record(yesterday);

    const none = await open<ExportResponse>("/health-export");
    expect(none.body.days).toEqual([]);
    expect(none.body.message).toMatch("書き始める日");

    // 書き始める日より前(カロミルなどが書いた日)は書かない
    await api("/health/export-from", "PUT", { from: addDays(today, -3) });
    const first = await open<ExportResponse>("/health-export");
    expect(first.body.days).toEqual([{ date: twoDaysAgo, at: `${twoDaysAgo} 12:00`, kcal: 1050, protein: 45, fat: 30, carbs: 150 }]);
    // 書いたと知らせるまでは、もう一度聞かれても同じ日を返す
    expect((await open<ExportResponse>("/health-export")).body.days).toHaveLength(1);
    const ack = await open<{ saved: number }>("/health-export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: first.body.ack }) });
    expect(ack.body.saved).toBe(1);
    expect((await open<ExportResponse>("/health-export")).body.days).toEqual([]);
    // 同じ知らせが2回届いても、最初の値のまま
    await open("/health-export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: first.body.ack }) });
    expect((await api<HealthStatus>("/health")).export).toMatchObject({ days: 1, from: addDays(today, -3) });

    // 書いたあとで直すと、1日の画面で知らせる
    const fixed = await record(twoDaysAgo);
    expect(fixed.health.sent).toMatchObject({ kcal: 1050, gap: 1050 - 1750 });
  });

  it("今すぐ書く: 日付を渡すと、その日だけ書く。書いた日は2日後にもう一度書かない", async () => {
    const { api, open, record } = await setup();
    const yesterday = addDays(today, -1);
    await record(yesterday);
    await record(today);

    // 書き始める日が無ければ書かない
    expect((await open<ExportResponse>(`/health-export?date=${yesterday}`)).body.message).toMatch("書き始める日");
    await api("/health/export-from", "PUT", { from: addDays(today, -7) });

    // 1日の画面: 終わった自分の日で、まだ書いていなければボタンを出せる
    const day = await api<DayState>(`/day?date=${yesterday}`);
    expect(day.health).toMatchObject({ sent: null, exportFrom: addDays(today, -7) });

    // 今日はまだ終わっていないので書けない
    expect((await open<ExportResponse>(`/health-export?date=${today}`)).body).toMatchObject({ days: [], message: "まだ終わっていない日は書けません" });
    expect((await open(`/health-export?date=きのう`)).status).toBe(400);

    const now = await open<ExportResponse>(`/health-export?date=${yesterday}`);
    expect(now.body.days.map((d) => d.date)).toEqual([yesterday]);
    await open("/health-export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: now.body.ack }) });

    // もう一度押しても書かない(2日後の自動実行も、書いた日は除く。上のテストと同じ仕組み)
    expect((await open<ExportResponse>(`/health-export?date=${yesterday}`)).body.message).toMatch("もう");
    expect((await open<ExportResponse>("/health-export")).body.days).toEqual([]);
    expect((await api<DayState>(`/day?date=${yesterday}`)).health.sent).toMatchObject({ kcal: 700, gap: null });

    // 書いた覚えを取り消すと、もう一度書ける(ショートカットの設定の誤りで、正しく書けなかったとき。2026-12-13)
    const undone = await api<DayState>(`/health/sent?date=${yesterday}`, "DELETE");
    expect(undone.health.sent).toBeNull();
    expect(undone.date).toBe(yesterday);
    expect((await open<ExportResponse>(`/health-export?date=${yesterday}`)).body.days.map((d) => d.date)).toEqual([yesterday]);
    expect((await api<HealthStatus>("/health")).export.days).toBe(0);
  });
});

describe("スプレッドシートから取り込む", () => {
  // 架空の値。実際のスプレッドシートと同じ見出しの並び(目標の列は使わない)
  const header = "日付\t曜日\tタンパク質目標(g)\tタンパク質記録(g)\t脂質目標(g)\t脂質記録(g)\t炭水化物目標(g)\t炭水化物記録(g)\tPFC換算目標(kcal)\tPFC換算記録(kcal)\t筋トレ有無";

  it("見出しで列を探す。記録の無い日は飛ばし、筋トレの印の日は「運動した」。kcal の列が無ければ PFC から計算する", () => {
    const text = [
      header,
      "2024/08/01\t木",
      "2024/08/02\t金\t140\t120.5\t15\t10\t227\t200\t1,603\t1,372\t",
      "2024/08/03\t土\t140\t100\t15\t20\t227\t250\t1,603\t1,580\t⚪︎",
      "2024/08/04\t日\t\t\t\t\t\t\t\t\t⚪︎",
      "2024/08/05\t月\t140\tあ\t15\t20\t227\t250\t1,603\t1,580",
      "2024/02/30\t?\t140\t100\t15\t20\t227\t250\t1,603\t1,580",
      "2024/08/06\t火\t140\t90\t15\t30\t227\t210\t1,603\t1,470\t無",
    ].join("\n");
    const result = parseSheet(text);
    if ("error" in result) throw new Error(result.error);
    expect(result.days).toEqual([
      { date: "2024-08-02", kcal: 1372, protein: 120.5, fat: 10, carbs: 200 },
      { date: "2024-08-03", kcal: 1580, protein: 100, fat: 20, carbs: 250 },
      { date: "2024-08-06", kcal: 1470, protein: 90, fat: 30, carbs: 210 },
    ]);
    expect(result.exercised).toEqual(["2024-08-03", "2024-08-04"]);
    expect(result.problems).toHaveLength(2);
    // 目標は、変わった日だけ(08-02 から同じ目標が続く。08-05 の行は記録が読めないが、目標は読める)
    expect(result.goals).toEqual([{ date: "2024-08-02", kcal: 1603, protein: 140, fat: 15, carbs: 227 }]);
    expect(sheetSummary(result)).toBe(
      "食事の合計 3日分(2024-08-02〜2024-08-06)、筋トレの日 2日(2024-08-03〜2024-08-04)、目標の変更 1回(2024-08-02〜2024-08-02)",
    );
    expect(
      goalChanges([
        { date: "2024-08-01", kcal: 2000, protein: 150, fat: 50, carbs: 230 },
        { date: "2024-08-02", kcal: 2000, protein: 150, fat: 50, carbs: 230 },
        { date: "2024-08-03", kcal: 2200, protein: 30, fat: 10, carbs: 488 },
        { date: "2024-08-04", kcal: 2000, protein: 150, fat: 50, carbs: 230 },
      ]).map((g) => g.date),
    ).toEqual(["2024-08-01", "2024-08-03", "2024-08-04"]);

    // CSV(カンマを含む値は "…" で囲む)。kcal の列が無ければ PFC から
    const csv = parseSheet('日付,タンパク質記録,脂質記録,炭水化物記録\n2024-8-7,"100",10,"200.5"\n');
    expect(csv).toEqual({ days: [{ date: "2024-08-07", kcal: 1292, protein: 100, fat: 10, carbs: 200.5 }], goals: [], exercised: [], problems: [] });

    expect(parseSheet("2024/08/02\t120\t10\t200")).toMatchObject({ error: expect.stringContaining("見出し") });
    expect(parseSheet(`${header}\n2024/08/01\t木`)).toEqual({ error: "取り込める日がありません" });
  });

  it("貼り付けて取り込むと、記録の無い日の合計になり、筋トレの日は「運動した」になる。もう一度取り込むと上書き", async () => {
    const { api, self, record } = await setup();
    const d1 = addDays(today, -30);
    const d2 = addDays(today, -29);
    const slash = (d: string) => d.replaceAll("-", "/");
    const sheet = (kcal: string) =>
      [header, `${slash(d1)}\t月\t140\t120\t15\t10\t227\t200\t1,603\t${kcal}\t⚪︎`, `${slash(d2)}\t火\t140\t100\t15\t20\t227\t250\t1,603\t1,580\t`].join("\n");
    const res = await api<HealthStatus & { message: string }>("/health/sheet", "POST", { text: sheet("1,370") });
    expect(res.message).toBe(`取り込みました: 食事の合計 2日分(${d1}〜${d2})、筋トレの日 1日(${d1}〜${d1})、目標の変更 1回(${d1}〜${d1})`);
    expect(res.intake).toEqual({ days: 2, from: d1, to: d2 });

    const day1 = await api<DayState>(`/day?person=${self.id}&date=${d1}`);
    expect(day1.health.imported).toMatchObject({ kcal: 1370, protein: 120, fat: 10, carbs: 200 });
    const exercised = async (date: string) => (await api<{ exercised: boolean }>(`/energy?person=${self.id}&date=${date}`)).exercised;
    expect(await exercised(d1)).toBe(true);
    expect(await exercised(d2)).toBe(false);

    await api("/health/sheet", "POST", { text: sheet("1,400") });
    expect((await api<DayState>(`/day?person=${self.id}&date=${d1}`)).health.imported?.kcal).toBe(1400);

    // SABU6 で記録した日は、記録を使う
    await record(d2);
    const trend = await api<{ days: TrendDay[] }>(`/trend?person=${self.id}&days=60`);
    expect(trend.days.find((d) => d.date === d2)).toMatchObject({ kcal: 700, imported: false });
    expect(trend.days.find((d) => d.date === d1)).toMatchObject({ kcal: 1400, imported: true });

    await expect(api("/health/sheet", "POST", { text: "なにか" })).rejects.toThrow("見出し");
  });

  it("目標: SABU6 で決めた目標の最初の日より前だけを入れる。取り込み直すと入れ直し、取り込んだ分を消すと消える", async () => {
    const { api, self } = await setup();
    const slash = (d: string) => d.replaceAll("-", "/");
    const d1 = addDays(today, -40);
    const d2 = addDays(today, -39);
    const d3 = today;
    const row = (d: string, p: number) => `${slash(d)}\t-\t${p}\t100\t50\t50\t200\t200\t${(p * 4 + 50 * 9 + 200 * 4).toLocaleString("en-US")}\t1,650\t`;
    const sheet = [header, row(d1, 150), row(d2, 160), row(d3, 170)].join("\n");
    // SABU6 で決めた目標(今日から)
    await api("/goal", "PUT", { personId: self.id, mode: "free", kcal: 2500, protein: 180, fat: 60, carbs: 300 });
    const res = await api<{ message: string }>("/health/sheet", "POST", { text: sheet });
    expect(res.message).toContain("目標は、SABU6 で決めた目標より前の2回分を入れました");
    const goalOn = async (date: string) => (await api<DayState>(`/day?person=${self.id}&date=${date}`)).goal;
    expect(await goalOn(d1)).toMatchObject({ protein: 150, kcal: 1850 });
    expect(await goalOn(addDays(d2, 5))).toMatchObject({ protein: 160 });
    expect(await goalOn(d3)).toMatchObject({ protein: 180, kcal: 2500 });

    await api("/health/sheet", "POST", { text: sheet });
    expect(await goalOn(d2)).toMatchObject({ protein: 160 });
    await api("/health/intake", "DELETE");
    expect(await goalOn(d2)).toMatchObject({ protein: 180 });
  });
});
