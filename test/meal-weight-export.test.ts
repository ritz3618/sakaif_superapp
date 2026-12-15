/**
 * サカミル: 体重を共通データ(core_records の meal_weight)に書き出す(2026-12-15。筋トレ記録が読む)のテスト。
 * 架空のデータだけを使う。
 */
import { describe, expect, it } from "vitest";
import { createCore } from "../src/core/server";
import { sharedData } from "../src/core/server/data";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";
import type { Env } from "../src/core/server/env";
import { features } from "../src/features/registry";
import { featureMigrations } from "../src/features/registry.migrations";
import { featureServers } from "../src/features/registry.server";
import type { Person } from "../src/features/meal/shared/types";
import {
  BACKFILL_CHUNK,
  jstDayEnd,
  jstDayStart,
  runWeightExportBackfill,
  WEIGHT_SOURCE,
  weightKind,
} from "../src/features/meal/server/weight-export";
import { createFakeD1 } from "./helpers/fake-d1";

let setupCount = 0;

async function setup() {
  // 共通部分は、ログインした人をメールアドレスで覚えておくので、テストごとに別の人にする
  setupCount += 1;
  const db = createFakeD1();
  await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
  const core = createCore({ features, servers: featureServers, featureMigrations });
  const env = {
    DB: db,
    ASSETS: { fetch: async () => new Response("") } as unknown as Fetcher,
    AUTH_MODE: "dev",
    DEV_USER_EMAIL: `weight-export-${setupCount}@example.invalid`,
  } as Env;
  const api = async <T>(path: string, method = "GET", body?: unknown): Promise<T> => {
    const response = (await core.fetch!(
      new Request(`http://localhost/api/f/meal${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }) as never,
      env,
      {} as ExecutionContext,
    )) as Response;
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
    return (await response.json()) as T;
  };
  const self = (await api<Person[]>("/people")).find((p) => p.isSelf)!;
  const userId = (await db.prepare("SELECT id FROM core_users").first<{ id: number }>())!.id;
  const data = sharedData(db, [WEIGHT_SOURCE]);
  const exported = async () =>
    (await data.query(WEIGHT_SOURCE, { kinds: [weightKind(userId)] })).map((r) => [r.id, r.value, r.recordedAt]);
  return { db, api, self, userId, data, exported };
}

describe("体重の書き出し", () => {
  it("日本時間の日付の範囲を UTC で出す", () => {
    expect(jstDayStart("2026-12-15")).toBe("2026-12-14T15:00:00.000Z");
    expect(jstDayEnd("2026-12-15")).toBe("2026-12-15T15:00:00.000Z");
  });

  it("保存すると、その日いちばん早い時刻の体重を書き出し、消して無くなった日は消す", async () => {
    const { api, self, userId, exported } = await setup();
    await api("/weights", "POST", { personId: self.id, date: "2026-12-14", time: "21:00", kg: 71.2 });
    await api("/weights", "POST", { personId: self.id, date: "2026-12-14", time: "06:30", kg: 70.4 });
    await api("/weights", "POST", { personId: self.id, date: "2026-12-15", time: "07:00", kg: 70.1 });
    expect(await exported()).toEqual([
      [`${userId}:2026-12-14`, 70.4, "2026-12-13T21:30:00.000Z"],
      [`${userId}:2026-12-15`, 70.1, "2026-12-14T22:00:00.000Z"],
    ]);

    const { weights } = await api<{ weights: { id: number; date: string; time: string }[] }>(
      `/weights?person=${self.id}&from=2026-12-01&to=2026-12-31`,
    );
    // 朝の値を消すと、夜の値がその日の値になる
    const morning = weights.find((w) => w.date === "2026-12-14" && w.time === "06:30")!;
    await api(`/weights/${morning.id}`, "DELETE");
    expect((await exported())[0]).toEqual([`${userId}:2026-12-14`, 71.2, "2026-12-14T12:00:00.000Z"]);
    // その日の値が無くなったら消す(ほかの日は残る)
    const night = weights.find((w) => w.date === "2026-12-14" && w.time === "21:00")!;
    await api(`/weights/${night.id}`, "DELETE");
    expect(await exported()).toEqual([[`${userId}:2026-12-15`, 70.1, "2026-12-14T22:00:00.000Z"]]);
  });

  it("ログインしない人(子)の体重は書き出さない", async () => {
    const { api, data } = await setup();
    const child = await api<Person[]>("/people", "POST", { name: "子" }).then((ps) =>
      ps.find((p) => !p.isSelf)!,
    );
    await api("/weights", "POST", { personId: child.id, date: "2026-12-15", time: "07:00", kg: 12.4 });
    expect(await data.query(WEIGHT_SOURCE)).toEqual([]);
  });

  it("これまでの体重を、定期処理で少しずつ書き出し、終わったら1行読むだけで戻る", async () => {
    const { db, self, userId, data, exported } = await setup();
    const at = "2026-12-15T00:00:00.000Z";
    const days = BACKFILL_CHUNK + 10;
    const start = new Date("2023-01-01T00:00:00Z").getTime();
    const dates = Array.from({ length: days }, (_, i) => new Date(start + i * 86_400_000).toISOString().slice(0, 10));
    for (let i = 0; i < dates.length; i += 50) {
      await db.batch(
        dates.slice(i, i + 50).map((d) =>
          db
            .prepare("INSERT INTO meal_weights (person_id, date, measured_at, kg, source, created_by, updated_at) VALUES (?, ?, ?, 70, 'shortcut', 1, ?)")
            .bind(self.id, d, `${d}T07:00`, at),
        ),
      );
    }
    expect(await runWeightExportBackfill(db, data, at)).toBe(BACKFILL_CHUNK);
    expect(await runWeightExportBackfill(db, data, at)).toBe(10);
    expect(await runWeightExportBackfill(db, data, at)).toBe(0);
    const rows = await exported();
    expect(rows).toHaveLength(days);
    expect(rows[0]).toEqual([`${userId}:2023-01-01`, 70, "2022-12-31T22:00:00.000Z"]);
  });
});
