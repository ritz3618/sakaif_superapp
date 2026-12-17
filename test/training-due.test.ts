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
import { sharedData } from "../src/core/server/data";
import { createFakeD1 } from "./helpers/fake-d1";

const NOW = "2026-12-17T00:00:00Z";

async function setup() {
  const db = createFakeD1();
  await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
  for (const id of [1, 2, 3]) {
    await db.prepare("INSERT INTO core_users (id, email, created_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(id, `u${id}@example.invalid`, NOW, NOW).run();
  }
  const set = (userId: number, date: string, exerciseId: string, weight = 50, reps = 10) =>
    db
      .prepare("INSERT INTO training_sets (user_id, date, exercise_id, seq, weight, reps, load, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)")
      .bind(userId, date, exerciseId, weight, reps, weight * reps, NOW, NOW)
      .run();
  const times: Record<number, string> = {};
  const photoDays: Record<number, string> = {};
  const offs: Record<number, string[]> = {};
  const sent: NotifyRequest[] = [];
  let outcome: NotifyUserResult["outcome"] = "sent";
  const run = (iso: string) =>
    runDueReminder({
      db,
      data: sharedData(db, []),
      feature: training,
      scheduledAt: new Date(iso),
      settings: {
        get: async (_key: string, userId: number) => times[userId] ?? null,
        getMany: async (keys: string[], userId: number) => ({
          ...Object.fromEntries(keys.map((k) => [k, (offs[userId] ?? []).includes(k) ? false : null])),
          dueTime: times[userId] ?? null,
          photoWeekday: photoDays[userId] ?? null,
        }),
      },
      notify: async (request: NotifyRequest) => {
        sent.push(request);
        return [{ userId: (request.to as number[])[0]!, outcome, sends: [] }];
      },
    } as unknown as FeatureJobContext);
  return { db, set, times, photoDays, offs, sent, run, setOutcome: (o: NotifyUserResult["outcome"]) => (outcome = o) };
}

describe("そろそろの部位の通知", () => {
  it("時刻の設定を分にする(形が違えば 7:00。2026-12-15 のユーザー決定)", () => {
    expect(minuteOfTime("07:30")).toBe(450);
    expect(minuteOfTime(null)).toBe(420);
    expect(minuteOfTime("25:00")).toBe(420);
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

    await run("2026-12-17T09:55:00Z"); // 18:55 JST(1 の設定は 19:00、2・3 は初期の 7:00)
    await run("2026-12-17T09:56:00Z");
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

  it("新しくそろそろになった部位があるときだけ送り、そのときのそろそろの部位をすべて載せる(PR #93)", async () => {
    const { set, sent, run } = await setup();
    await set(1, "2026-12-13", "bench_press");
    await set(1, "2026-12-13", "dumbbell_lateral_raise");
    await set(1, "2026-12-16", "barbell_squat");
    await run("2026-12-17T00:00:00Z");
    expect(sent).toHaveLength(1);
    // 次の日も胸と肩(横)はそろそろだが、新しい部位が無いので送らない
    await run("2026-12-18T00:00:00Z");
    await run("2026-12-22T00:00:00Z");
    expect(sent).toHaveLength(1);
    // 12/23 に脚が新しくそろそろ(7日)。新しい部位が先で、前からの部位も載せる
    await run("2026-12-23T00:00:00Z");
    expect(sent).toHaveLength(2);
    expect((sent[1]!.values as Record<string, string>).部位).toBe("脚・胸・肩(横)");
    // 胸をやって、また目安(4日)を過ぎたら、胸はもう一度新しくそろそろになる
    await set(1, "2026-12-24", "bench_press");
    await run("2026-12-25T00:00:00Z");
    await run("2026-12-27T00:00:00Z");
    expect(sent).toHaveLength(2);
    await run("2026-12-28T00:00:00Z");
    expect(sent).toHaveLength(3);
    expect((sent[2]!.values as Record<string, string>).部位).toBe("胸・脚・肩(横)");
  });

  it("通知の種類ごとにオフにできる(PR #93)", async () => {
    const { db, set, offs, photoDays, sent, run } = await setup();
    await db
      .prepare("INSERT INTO training_prefs (user_id, kind, key, value, updated_at) VALUES (1, 'phase', '2026-12-01', 'cut', ?)")
      .bind(NOW)
      .run();
    await set(1, "2026-11-20", "bench_press", 100, 5);
    await set(1, "2026-12-12", "bench_press", 94, 5);
    photoDays[1] = "4";
    offs[1] = ["notifyDue", "notifyDrop", "notifyPhoto"];
    await run("2026-12-17T00:00:00Z");
    expect(sent).toEqual([]);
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

  it("減量期に、よくやる種目の推定1RM が5%以上落ちたら知らせる(週に1回まで)", async () => {
    const { db, set, sent, run } = await setup();
    await db
      .prepare("INSERT INTO training_prefs (user_id, kind, key, value, updated_at) VALUES (1, 'phase', '2026-12-01', 'cut', ?)")
      .bind(NOW)
      .run();
    await set(1, "2026-11-20", "bench_press", 100, 5);
    await set(1, "2026-12-16", "bench_press", 94, 5);
    await set(1, "2026-12-17", "lat_pulldown", 60, 10); // 今日やったので「そろそろ」は送らない
    await run("2026-12-17T00:00:00Z"); // 9:00 JST
    expect(sent.map((r) => r.type)).toEqual(["strength_drop"]);
    expect(sent[0]).toMatchObject({ dedupeKey: "strength_drop:2026-12-13", url: "/training/analysis/", values: { 種目: "ベンチプレス", 割合: "6%" } });
  });

  it("定点写真の日: 設定の曜日に、6日以内の写真が無ければ知らせる", async () => {
    const { db, set, photoDays, sent, run } = await setup();
    await set(1, "2026-12-17", "bench_press");
    photoDays[1] = "4"; // 木曜(12/17)
    await run("2026-12-17T00:00:00Z");
    expect(sent.map((r) => r.type)).toEqual(["photo_day"]);
    // 写真があれば知らせない(次の日の木曜で確かめる)
    await db.prepare("INSERT INTO training_photos (user_id, date, data, width, height, created_at) VALUES (1, '2026-12-20', x'ffd8', 1, 1, ?)").bind(NOW).run();
    await set(1, "2026-12-24", "bench_press");
    await run("2026-12-24T00:00:00Z");
    expect(sent.map((r) => r.type)).toEqual(["photo_day"]);
  });
});
