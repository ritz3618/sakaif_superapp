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
  });
});
