/**
 * 筋トレ記録の「そろそろ」の通知(段階4。2026-12-17)のテスト。架空のデータだけを使う。
 */
import { describe, expect, it } from "vitest";
import type { FeatureJobContext } from "../src/core/server/feature-api";
import type { NotifyRequest, NotifyUserResult } from "../src/core/server/notify";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";
import { featureMigrations } from "../src/features/registry.migrations";
import training from "../src/features/training/feature";
import { messages } from "../src/features/training/messages";
import { minuteOfTime, runDueReminder } from "../src/features/training/server/due";
import { createFakeD1 } from "./helpers/fake-d1";

const NOW = "2026-12-17T00:00:00Z";

async function setup() {
  const db = createFakeD1();
  await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
  for (const id of [1, 2, 3]) {
    await db.prepare("INSERT INTO core_users (id, email, created_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(id, `u${id}@example.invalid`, NOW, NOW).run();
  }
  const set = (userId: number, date: string, exerciseId: string) =>
    db
      .prepare("INSERT INTO training_sets (user_id, date, exercise_id, seq, weight, reps, load, created_at, updated_at) VALUES (?, ?, ?, 1, 50, 10, 500, ?, ?)")
      .bind(userId, date, exerciseId, NOW, NOW)
      .run();
  const times: Record<number, string> = {};
  const sent: NotifyRequest[] = [];
  let outcome: NotifyUserResult["outcome"] = "sent";
  const run = (iso: string) =>
    runDueReminder({
      db,
      feature: training,
      scheduledAt: new Date(iso),
      settings: { get: async (_key: string, userId: number) => times[userId] ?? null },
      notify: async (request: NotifyRequest) => {
        sent.push(request);
        return [{ userId: (request.to as number[])[0]!, outcome, sends: [] }];
      },
    } as unknown as FeatureJobContext);
  return { db, set, times, sent, run, setOutcome: (o: NotifyUserResult["outcome"]) => (outcome = o) };
}

describe("そろそろの部位の通知", () => {
  it("時刻の設定を分にする(形が違えば 18:00)", () => {
    expect(minuteOfTime("07:30")).toBe(450);
    expect(minuteOfTime(null)).toBe(1080);
    expect(minuteOfTime("25:00")).toBe(1080);
  });

  it("設定の時刻を過ぎたら1日1回、間隔を過ぎた部位をまとめて送る。今日やった人・使っていない人には送らない", async () => {
    const { set, times, sent, run } = await setup();
    // 1: 12/13 に胸と肩の横(4日・3日の目安を過ぎた)、12/16 に脚(7日の目安の前)
    await set(1, "2026-12-13", "bench_press");
    await set(1, "2026-12-13", "dumbbell_lateral_raise");
    await set(1, "2026-12-16", "barbell_squat");
    // 2: 今日もうやった
    await set(2, "2026-12-13", "bench_press");
    await set(2, "2026-12-17", "barbell_squat");
    // 3: 2か月前が最後(使っていない)
    await set(3, "2026-10-01", "bench_press");
    times[1] = "19:00";

    await run("2026-12-17T09:55:00Z"); // 18:55 JST(1 の設定は 19:00、2・3 は初期の 18:00)
    expect(sent).toEqual([]);
    await run("2026-12-17T10:00:00Z"); // 19:00 JST
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: "part_due", to: [1], dedupeKey: "part_due:2026-12-17", url: "/training/day/2026-12-17/select/" });
    const parts = (sent[0]!.values as Record<string, string>).部位;
    expect(parts).toContain("胸");
    expect(parts).toContain("肩(横)");
    expect(parts).not.toContain("脚");
    // 一度もやっていない部位(腹筋など)は入れない
    expect(parts).not.toContain("腹筋");
    // その日のそれより後の回は送らない
    await run("2026-12-17T10:05:00Z");
    expect(sent).toHaveLength(1);
    // 文面の型がある
    expect(messages.part_due.bodies.every((b) => b.includes("{部位}"))).toBe(true);
  });

  it("通知を避ける時間帯で保留になったら、次の回にもう一度判定する", async () => {
    const { set, sent, run, setOutcome } = await setup();
    await set(1, "2026-12-10", "bench_press");
    setOutcome("deferred_quiet");
    await run("2026-12-17T09:00:00Z");
    expect(sent).toHaveLength(1);
    setOutcome("sent");
    await run("2026-12-17T09:05:00Z");
    expect(sent).toHaveLength(2);
    await run("2026-12-17T09:10:00Z");
    expect(sent).toHaveLength(2);
  });
});
