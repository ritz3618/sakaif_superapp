/**
 * D1 の読み取り行数の見張り(実測。2026-12-20)。
 *
 * D1 の無料枠は1日500万行の「読んだ行」。2026-12-10 に超え、2026-12-20 にも 95% まで来た。
 * 12-20 の原因は、ウィジェットの更新(1台・1つのウィジェットごとに約5分おき)のたびに、筋トレの全期間のセットを
 * 集計していたこと。索引は使っていたので、実行計画を見る見張り(helpers/fake-d1.ts)では見つけられなかった。
 *
 * そこで、本物と同じローカルの D1(workerd。wrangler の getPlatformProxy)で、何度も呼ばれる処理
 * (ウィジェット・ホーム・定期実行・筋トレのホーム)を動かし、D1 が返す読み取り行数(meta.rows_read)を数える。
 * 古い記録を足してもう一度数え、増えていたら失敗にする(何度も呼ばれる処理は、記録の量に比例して重くならないこと)。
 * 失敗したら、どの SQL が増えたかをメッセージに出す。
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { createCore } from "../src/core/server";
import type { Env } from "../src/core/server/env";
import { hashWidgetKey } from "../src/core/server/routes/widget-routes";
import { features } from "../src/features/registry";
import { featureMigrations } from "../src/features/registry.migrations";
import { featureServers } from "../src/features/registry.server";

type Usage = Map<string, number>;

/** D1 をくるんで、SQL ごとの読み取り行数を数える(first も all で読んで数える。D1 の first は全部を実行して先頭を返す) */
function countingDb(inner: D1Database, sink: { usage: Usage | null }): D1Database {
  const add = (sql: string, meta: unknown) => {
    if (!sink.usage) return;
    const key = sql.replace(/\s+/g, " ").trim().slice(0, 160);
    sink.usage.set(key, (sink.usage.get(key) ?? 0) + ((meta as { rows_read?: number })?.rows_read ?? 0));
  };
  const wrap = (st: D1PreparedStatement, sql: string): D1PreparedStatement =>
    ({
      inner: st,
      sql,
      bind: (...v: unknown[]) => wrap(st.bind(...v), sql),
      async all() {
        const r = await st.all();
        add(sql, r.meta);
        return r;
      },
      async run() {
        const r = await st.run();
        add(sql, r.meta);
        return r;
      },
      async first(column?: string) {
        const r = await st.all<Record<string, unknown>>();
        add(sql, r.meta);
        const row = r.results[0] ?? null;
        return column ? (row?.[column] ?? null) : row;
      },
      raw: (options?: unknown) => st.raw(options as never),
    }) as unknown as D1PreparedStatement;
  return {
    prepare: (sql: string) => wrap(inner.prepare(sql), sql),
    async batch(list: D1PreparedStatement[]) {
      const items = list as unknown as { inner: D1PreparedStatement; sql: string }[];
      const results = await inner.batch(items.map((s) => s.inner));
      results.forEach((r, i) => add(items[i]!.sql, r.meta));
      return results;
    },
    exec: (sql: string) => inner.exec(sql),
    dump: () => inner.dump(),
  } as unknown as D1Database;
}

const DAY_S = 86_400;
const NOW = Date.now();
const NOW_S = Math.floor(NOW / 1000);

/**
 * fromDay 日前から toDay 日前までの記録を足す(架空のデータ。D1 の中で作る)。
 * 育児の記録(1日30件)・食事(2人 x 1日12件)・体重・筋トレ(週3日 x 20セット)・通知の履歴・天気の毎時の値。
 */
function historySql(fromDay: number, toDay: number): string[] {
  const iso = (expr: string) => `strftime('%Y-%m-%dT%H:%M:%fZ', ${expr}, 'unixepoch')`;
  const jstDay = (expr: string) => `date(${expr} + 9 * 3600, 'unixepoch')`;
  const n = (from: number, to: number) => `WITH RECURSIVE n(i) AS (SELECT ${from} UNION ALL SELECT i + 1 FROM n WHERE i < ${to - 1})`;
  const piyoT = `(${NOW_S} - i * 2880)`; // 48分おき(1日30件)
  const setT = `(${NOW_S} - (i / 20) * ${DAY_S})`;
  return [
    `${n(fromDay * 30, toDay * 30)}
     INSERT INTO core_records (source, id, kind, recorded_at, value, unit, note, payload, fingerprint, first_seen_at, updated_at, deleted_at) SELECT 'piyolog', 'p' || i,
       CASE i % 6 WHEN 0 THEN 'Formula' WHEN 1 THEN 'Pee' WHEN 2 THEN 'Sleep' WHEN 3 THEN 'WakeUp' WHEN 4 THEN 'Poop' ELSE 'BreastFeeding' END,
       ${iso(piyoT)}, CASE i % 6 WHEN 0 THEN 120 END, CASE i % 6 WHEN 0 THEN 'ml' END, NULL, NULL, 'x', ${iso(piyoT)}, ${iso(piyoT)}, NULL FROM n`,
    `${n(fromDay * 20, toDay * 20)}
     INSERT INTO training_sets (user_id, date, exercise_id, seq, weight, reps, load, done_at, created_at, updated_at) SELECT 1, ${jstDay(setT)},
       CASE i % 5 WHEN 0 THEN 'bench_press' WHEN 1 THEN 'incline_bench_press' WHEN 2 THEN 'deadlift' WHEN 3 THEN 'decline_bench_press' ELSE 'barbell_squat' END,
       i % 20 + 1, 60, 10, 600, ${iso(setT)}, ${iso(setT)}, ${iso(setT)} FROM n WHERE (i / 20) % 7 IN (0, 2, 4)`,
    `${n(fromDay * 24, toDay * 24)}
     INSERT INTO meal_entries (person_id, date, slot, food_id, food_name, base_label, kcal, protein, fat, carbs, ratio, created_by, created_at, updated_at) SELECT CASE i % 2 WHEN 0 THEN (SELECT MIN(id) FROM meal_people) ELSE (SELECT MAX(id) FROM meal_people) END, ${jstDay(`(${NOW_S} - (i / 24) * ${DAY_S})`)},
       CASE i % 4 WHEN 0 THEN 'breakfast' WHEN 1 THEN 'lunch' WHEN 2 THEN 'dinner' ELSE 'snack_pm' END,
       (SELECT MIN(id) FROM meal_foods WHERE kind = 'custom') + i % 20, 'たべもの', '100g', 200, 10, 5, 20, 100, 1,
       ${iso(`(${NOW_S} - (i / 24) * ${DAY_S})`)}, ${iso(`(${NOW_S} - (i / 24) * ${DAY_S})`)} FROM n`,
    `${n(fromDay * 2, toDay * 2)}
     INSERT INTO meal_weights (person_id, date, measured_at, kg, body_fat, source, updated_at) SELECT CASE i % 2 WHEN 0 THEN (SELECT MIN(id) FROM meal_people) ELSE (SELECT MAX(id) FROM meal_people) END, ${jstDay(`(${NOW_S} - (i / 2) * ${DAY_S})`)},
       strftime('%Y-%m-%dT%H:%M', ${NOW_S} - (i / 2) * ${DAY_S} - (i % 2) * 60 + 9 * 3600, 'unixepoch'), 65, 20, 'manual', ${iso(`(${NOW_S} - (i / 2) * ${DAY_S})`)} FROM n`,
    `${n(fromDay * 15, toDay * 15)}
     INSERT INTO core_notification_log (user_id, feature_id, type, dedupe_key, title, body, url, status, sent_count, created_at) SELECT 1 + i % 2, 'piyolog', 'feeding_due', 'k' || i, 't', 'b', NULL, 'sent', 1, ${iso(`(${NOW_S} - i * 5760)`)} FROM n`,
    `${n(fromDay * 24, toDay * 24)}
     INSERT INTO weather_hours (place_id, at, pressure, temperature, weather, precipitation, humidity, is_day, resolution) SELECT 1, (${NOW_S} / 3600 - i) * 3600, 1013, 10, '0', 0, 50, 1, 'fine' FROM n`,
  ];
}

describe("D1 の読み取り行数(ローカルの D1 で実測)", () => {
  let proxy: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;
  let dir: string;
  const sink: { usage: Usage | null } = { usage: null };
  let env: (email: string) => Env;
  const core = createCore({ features, servers: featureServers, featureMigrations });
  const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
  const realFetch = globalThis.fetch;
  const A = "rows-a@example.invalid";
  const B = "rows-b@example.invalid";
  const widgetKey = "R".repeat(32);

  const get = async (email: string, path: string, init?: RequestInit) => {
    const res = await core.fetch!(new Request(`http://localhost${path}`, init) as never, env(email), ctx);
    expect(res.status, path).toBe(200);
    await res.arrayBuffer();
  };
  const cron = async (at: number): Promise<void> => core.scheduled!({ scheduledTime: at, cron: "*/5 * * * *", noRetry() {} } as never, env(A), ctx);

  /** 何度も呼ばれる処理。1回ずつの読み取り行数を、SQL ごとに返す */
  const hotPaths: Record<string, () => Promise<unknown>> = {
    ウィジェット: () => get(A, "/api/widget/data", { headers: { Authorization: `Bearer ${widgetKey}` } }),
    ホーム: () => get(A, "/api/core/home"),
    育児の画面: () => get(A, "/api/f/piyolog/summary"),
    食事の1日: () => get(A, "/api/f/meal/day"),
    筋トレのホーム: () => get(A, "/api/f/training/home"),
    定期実行: () => cron(NOW),
  };

  async function measure(): Promise<Record<string, Usage>> {
    const result: Record<string, Usage> = {};
    for (const [name, run] of Object.entries(hotPaths)) {
      sink.usage = new Map();
      await run();
      result[name] = sink.usage;
      sink.usage = null;
    }
    return result;
  }

  /** 控え(育児のグラフの日ごとの集計など)ができあがるまで、定期実行を回す */
  async function settle() {
    for (let i = 0; i < 20; i++) await cron(NOW - (20 - i) * 300_000);
    await get(A, "/api/f/training/home");
  }

  const total = (u: Usage) => [...u.values()].reduce((s, v) => s + v, 0);

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "sabu6-rows-"));
    proxy = await getPlatformProxy<{ DB: D1Database }>({ persist: { path: dir } });
    const db = countingDb(proxy.env.DB, sink);
    const assets = { fetch: async () => new Response("") } as unknown as Fetcher;
    env = (email) => ({ DB: db, ASSETS: assets, AUTH_MODE: "dev", DEV_USER_EMAIL: email }) as Env;
    // 外への通信(天気の予報など)は、すべて失敗させる
    globalThis.fetch = (async () => new Response("{}", { status: 503 })) as typeof fetch;

    await get(A, "/api/core/me");
    await get(B, "/api/core/me");
    await get(A, "/api/f/meal/people");
    const raw = proxy.env.DB;
    const now = new Date(NOW).toISOString();
    await raw.batch([
      raw.prepare("INSERT INTO core_widget_keys (user_id, key_hash, created_at) VALUES (1, ?, ?)").bind(await hashWidgetKey(widgetKey), now),
      raw.prepare("INSERT INTO core_settings (namespace, key, user_id, value, updated_at) VALUES ('piyolog', 'feedUrl', 0, '\"https://example.invalid/feed\"', ?)").bind(now),
      raw.prepare("INSERT INTO weather_places (name, latitude, longitude, created_at) VALUES ('家', 35.6, 139.7, ?)").bind(now),
      raw.prepare("INSERT INTO weather_users (user_id, place_id, updated_at) VALUES (1, 1, ?), (2, 1, ?)").bind(now, now),
      raw.prepare(
        "WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 19) " +
          "INSERT INTO meal_foods (kind, name, base_label, base_grams, kcal, protein, fat, carbs, search_key, created_at, updated_at) SELECT 'custom', 'たべもの' || i, '100g', 100, 200, 10, 5, 20, 'たべもの' || i, ?, ? FROM n",
      ).bind(now, now),
      // 室温・湿度(5分おき。30日より古い分は1日ごとにまとめ直されるので、量は増えない)
      raw.prepare(
        `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${30 * 288 * 2 - 1}) ` +
          "INSERT INTO core_records (source, id, kind, recorded_at, value, unit, note, payload, fingerprint, first_seen_at, updated_at, deleted_at) " +
          `SELECT 'switchbot', 'd:' || i, CASE i % 2 WHEN 0 THEN 'temperature' ELSE 'humidity' END, strftime('%Y-%m-%dT%H:%M:%fZ', ${NOW_S} - (i / 2) * 300, 'unixepoch'), 22, NULL, NULL, NULL, 'x', ?, ?, NULL FROM n`,
      ).bind(now, now),
    ]);
  }, 120_000);

  afterAll(async () => {
    globalThis.fetch = realFetch;
    await proxy?.dispose();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("記録が倍になっても、何度も呼ばれる処理の読み取り行数は増えない", async () => {
    const raw = proxy.env.DB;
    for (const sql of historySql(0, 180)) await raw.prepare(sql).run();
    await settle();
    const before = await measure();

    // さらに古い記録を、同じ量だけ足す(筋トレは約1,500セット、育児は約5,400件 増える)
    for (const sql of historySql(180, 360)) await raw.prepare(sql).run();
    await settle();
    const after = await measure();

    const problems: string[] = [];
    for (const name of Object.keys(hotPaths)) {
      const b = total(before[name]!);
      const a = total(after[name]!);
      // 少しの揺れ(件数で変わる索引の数行など)は許す
      if (a > b * 1.1 + 20) {
        const grown = [...after[name]!].map(([sql, rows]) => ({ sql, rows, diff: rows - (before[name]!.get(sql) ?? 0) })).sort((x, y) => y.diff - x.diff);
        problems.push(`${name}: ${b} → ${a} 行。増えた SQL: ${grown.slice(0, 2).map((g) => `+${g.diff} ${g.sql}`).join(" / ")}`);
      }
    }
    expect(problems).toEqual([]);

    // 1回あたりの目安(2026-12-20 に直したあとの値の数倍)。ウィジェットは端末とウィジェットの数だけ、約5分おきに呼ばれる
    expect(total(after["ウィジェット"]!)).toBeLessThan(2_000);
    expect(total(after["定期実行"]!)).toBeLessThan(2_000);
  }, 300_000);
});
