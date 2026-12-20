/** グラフのデータ(1日ごとの集計と、日・週・月の区切り) */
import { describe, expect, it } from "vitest";
import { chartRanges, toBucket } from "../src/features/piyolog/server/charts";
import { sharedData } from "../src/core/server/data";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";
import { featureMigrations } from "../src/features/registry.migrations";
import { computeDays, invalidateDaily, warmDailyCache, type DailyMetrics } from "../src/features/piyolog/server/daily";
import { PIYOLOG_SOURCE } from "../src/features/piyolog/shared/records";
import { createFakeD1 } from "./helpers/fake-d1";
import type { StatRecord } from "../src/features/piyolog/server/stats";

const jst = (s: string) => Date.parse(`2026-${s.replace(" ", "T")}:00+09:00`);
const rec = (type: string, at: string, value: number | null = null): StatRecord => ({ type, at: jst(at), value, unit: value === null ? null : "ml" });

describe("1日ごとの集計", () => {
  it("量・回数・睡眠と、授乳の間隔(前の日の最後の授乳からも数える)", () => {
    const records = [
      rec("Formula", "11-24 22:00", 100),
      rec("Sleep", "11-24 23:00"),
      rec("WakeUp", "11-25 05:00"),
      rec("Formula", "11-25 01:00", 120),
      rec("Formula", "11-25 04:00", 140),
      rec("Poop", "11-25 06:00"),
    ];
    const days = computeDays(records, ["2026-11-25", "2026-11-26"], jst("11-27 12:00"));
    expect(days["2026-11-25"]).toMatchObject({
      hasData: true,
      feedingCount: 2,
      feedingMl: 260,
      sleepMinutes: 300,
      poopCount: 1,
      intervalSum: 180 + 180,
      intervalCount: 2,
    });
    expect(days["2026-11-26"]?.hasData).toBe(false);
  });
});

describe("グラフの区切り", () => {
  it("日ごとは28日、週ごとは7日ずつ12区切り、月ごとは12か月(最後の月は end まで)", () => {
    const day = chartRanges("day", "2026-11-27");
    expect([day.length, day[0]!.from, day.at(-1)!.to, day.at(-1)!.label]).toEqual([28, "2026-10-31", "2026-11-27", "11/27"]);
    const week = chartRanges("week", "2026-11-27");
    expect([week.length, week.at(-1)!.from, week.at(-1)!.to, week[0]!.from]).toEqual([12, "2026-11-21", "2026-11-27", "2026-09-05"]);
    const month = chartRanges("month", "2026-11-27");
    expect([month.length, month[0]!.from, month[0]!.label, month.at(-1)!.from, month.at(-1)!.to]).toEqual([
      12, "2025-12-01", "12月", "2026-11-01", "2026-11-27",
    ]);
  });

  it("週・月は、記録のある終わった日の1日平均(今日は入れない)。日ごとの今日は途中の値をそのまま", () => {
    const m = (feedingMl: number, hasData = true): DailyMetrics => ({
      feedingCount: 1, feedingMl, feedingMlCount: 1, sleepMinutes: 600, peeCount: 5, poopCount: 2,
      hasData, intervalSum: 180, intervalCount: 1,
    });
    const days = { "2026-11-25": m(800), "2026-11-26": m(900), "2026-11-27": m(300), "2026-11-24": m(0, false) };
    const room = { "2026-11-26": { temperature: { avg: 21, min: 19, max: 23 }, humidity: undefined } };
    const week = toBucket({ from: "2026-11-21", to: "2026-11-27", label: "" }, days, room, "2026-11-27");
    expect([week.days, week.feedingMl, week.partial, week.feedingIntervalMinutes]).toEqual([2, 850, false, 180]);
    expect(week.temperature).toEqual({ avg: 21, min: 19, max: 23 });
    const today = toBucket({ from: "2026-11-27", to: "2026-11-27", label: "" }, days, {}, "2026-11-27");
    expect([today.feedingMl, today.partial]).toEqual([300, true]);
    const empty = toBucket({ from: "2026-11-24", to: "2026-11-24", label: "" }, days, {}, "2026-11-27");
    expect([empty.days, empty.feedingMl]).toEqual([0, null]);
  });
});

describe("グラフ用の控えを、定期実行で埋める(2026-12-20)", () => {
  /** 実行した SQL を数える(控えの日付を全部読む問い合わせが、何回呼ばれたか) */
  async function setupDb() {
    const db = createFakeD1();
    await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
    const seen: string[] = [];
    const watched = { ...db, prepare: (sql: string) => (seen.push(sql), db.prepare(sql)), batch: db.batch.bind(db) } as D1Database;
    const data = sharedData(db, [PIYOLOG_SOURCE]);
    const records = Array.from({ length: 40 }, (_, i) => ({
      id: `r${i}`,
      kind: "Formula",
      recordedAt: new Date(Date.parse("2026-12-20T03:00:00Z") - i * 86_400_000).toISOString(),
      value: 100,
      unit: "ml",
    }));
    await data.upsert(PIYOLOG_SOURCE, records);
    return { db, watched, data, seen };
  }
  const reads = (seen: string[]) => seen.filter((s) => s.startsWith("SELECT date FROM piyolog_daily")).length;
  const now = new Date("2026-12-20T03:00:00Z");

  it("そろったら、日付が変わるまで控えの日付を読み直さない", async () => {
    const { watched, data, seen } = await setupDb();
    while ((await warmDailyCache(watched, data, now)) > 0);
    seen.length = 0;
    expect(await warmDailyCache(watched, data, now)).toBe(0);
    expect(await warmDailyCache(watched, data, now)).toBe(0);
    expect(reads(seen)).toBe(0);
    // 日付が変わると、新しく控えにできる日(おととい)を埋める
    const tomorrow = new Date(now.getTime() + 86_400_000);
    expect(await warmDailyCache(watched, data, tomorrow)).toBe(1);
    expect(reads(seen)).toBe(1);
  });

  it("取り込みで控えを消したら、印も消えて作り直す", async () => {
    const { db, watched, data, seen } = await setupDb();
    while ((await warmDailyCache(watched, data, now)) > 0);
    await warmDailyCache(watched, data, now);
    await invalidateDaily(db, "2026-12-01", "2026-12-05");
    seen.length = 0;
    expect(await warmDailyCache(watched, data, now)).toBe(5);
    expect(reads(seen)).toBe(1);
    const count = await db.prepare("SELECT COUNT(*) AS n FROM piyolog_daily WHERE date >= '2026-12-01' AND date <= '2026-12-05'").first<{ n: number }>();
    expect(count?.n).toBe(5);
  });
});
