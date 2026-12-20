/**
 * 通知の改善(引き継ぎメモ 11 節): 文面の型、パターンの選び方、notify の組み立て、エラー通知、通知の一覧の未読。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  defineMessages,
  fillTemplate,
  messageProblems,
  MissingMessageValueError,
  pickPattern,
  placeholdersOf,
  renderMessage,
  templatePlaceholders,
  type MessageValuesOf,
} from "../src/core/shared/messages";
import { coreMessages } from "../src/core/server/messages";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";
import { JobError, jobErrorHint, DEFAULT_JOB_HINT } from "../src/core/server/job-error";
import { messageLookup, notify } from "../src/core/server/notify";
import { runScheduled } from "../src/core/server/scheduler";
import { buildSettingsRegistry } from "../src/core/server/settings";
import { linkLabelFor, UNREAD_COUNT_LIMIT, unreadNotificationCount } from "../src/core/server/routes/notification-routes";
import type { Env } from "../src/core/server/env";
import { features, registeredFeatures } from "../src/features/registry";
import { featureServers } from "../src/features/registry.server";
import { messages as piyologMessages } from "../src/features/piyolog/messages";
import { messages as weatherMessages } from "../src/features/weather/messages";
import { createFakeD1 } from "./helpers/fake-d1";
import { dayHeading, groupByDay, unreadLabel } from "../src/core/shared/notification-list";

vi.mock("../src/core/server/push/sender", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/core/server/push/sender")>();
  return {
    ...original,
    sendToSubscriptions: vi.fn(async (_db: D1Database, subs: readonly { id: number }[]) =>
      subs.map((s) => ({ subscriptionId: s.id, service: "push.example", status: 201, ok: true, removed: false })),
    ),
  };
});

describe("文面の型: 差し込みと選び方", () => {
  const template = defineMessages({
    t: { title: "{地点}の予報", bodies: ["予報だよ\n{今日}\n{低い気圧}\n\nおわり", "別の言い方\n{今日}"] },
  }).t;

  it("値を差し込む。空の値だけの行は、行ごと消す", () => {
    expect(renderMessage(template, 0, { 地点: "自宅", 今日: "大きな変化なし", 低い気圧: "" })).toEqual({
      title: "自宅の予報",
      body: "予報だよ\n大きな変化なし\n\nおわり",
    });
    expect(fillTemplate("{a}\n{b}", { a: "x", b: "y" })).toBe("x\ny");
  });

  it("値が足りなければ、名前を添えてエラーにする({…} のまま送らない)", () => {
    expect(() => fillTemplate("{経過}たったよ", {})).toThrow(MissingMessageValueError);
    expect(templatePlaceholders(template)).toEqual(["地点", "今日", "低い気圧"]);
    expect(placeholdersOf("{a}と{b}と{a}")).toEqual(["a", "b"]);
  });

  it("パターンはランダムに選び、直前と同じものは避ける", () => {
    // 直前が 3 なら、0〜9 のうち 3 以外の9個から選ぶ
    const picked = new Set(Array.from({ length: 9 }, (_, i) => pickPattern(10, 3, () => i / 9)));
    expect(picked.has(3)).toBe(false);
    expect(picked.size).toBe(9);
    expect(pickPattern(10, null, () => 0.999)).toBe(9);
    expect(pickPattern(1, 0, () => 0.5)).toBe(0);
  });

  it("差し込む値の名前は、型チェックで確かめられる", () => {
    const values: MessageValuesOf<typeof piyologMessages.feeding_due> = { 経過: "4時間", 前回: "前回は14:05" };
    // @ts-expect-error 名前の間違い({前回時刻} は授乳の型に無い)
    const wrong: MessageValuesOf<typeof piyologMessages.feeding_due> = { 経過: "4時間", 前回時刻: "14:05" };
    expect(values && wrong).toBeTruthy();
  });
});

describe("文面の型: 決まりを守っている", () => {
  const sets = [
    ["共通部分", coreMessages],
    ...featureServers.filter((s) => s.server.messages).map((s) => [s.meta.id, s.server.messages!] as const),
  ] as const;

  it("各種類に10パターン、重複なし、赤ちゃん・ハートの絵文字なし、一人称は「ﾎﾞｸ」", () => {
    const problems = sets.flatMap(([owner, set]) =>
      Object.entries(set).flatMap(([type, template]) => messageProblems(`${owner}/${type}`, template)),
    );
    expect(problems).toEqual([]);
  });

  it("型の種類は、機能の宣言(notifications)にある種類だけ", () => {
    for (const { meta, server } of featureServers) {
      const declared = (meta.notifications ?? []).map((n) => n.type);
      expect(Object.keys(server.messages ?? {}).filter((t) => !declared.includes(t))).toEqual([]);
    }
  });

  it("育児ログとさぶーるの通知は、全部の種類に型がある", () => {
    for (const set of [piyologMessages, weatherMessages]) {
      const meta = registeredFeatures.find((f) => f.meta.notifications?.some((n) => n.type in set))!.meta;
      expect((meta.notifications ?? []).map((n) => n.type).sort()).toEqual(Object.keys(set).sort());
    }
  });

  it("タイトルは口調にしない(一人称や絵文字を入れない)", () => {
    for (const [, set] of sets) {
      for (const template of Object.values(set)) {
        expect(template.title).not.toMatch(/ﾎﾞｸ|\p{Extended_Pictographic}/u);
      }
    }
  });
});

describe("エラー通知の {内容} と {対処}", () => {
  it("JobError なら機能が渡した値、それ以外は既定の値", () => {
    const hint = { 内容: "〇〇の取得", 対処: "設定画面で確かめてね" };
    expect(jobErrorHint(new JobError(hint, "詳しい理由"))).toEqual(hint);
    expect(jobErrorHint(new Error("x"))).toEqual(DEFAULT_JOB_HINT);
  });

  it("いくつかの処理が失敗したら、{内容} をつなぎ、{対処} を並べる", () => {
    const a = new JobError({ 内容: "Aの取得", 対処: "Aを確かめてね" }, "a");
    const b = new JobError({ 内容: "Bの取得", 対処: "Bを確かめてね" }, "b");
    expect(JobError.combine([a])).toBe(a);
    const combined = JobError.combine([a, b]);
    expect(jobErrorHint(combined)).toEqual({ 内容: "Aの取得とBの取得", 対処: "Aを確かめてね Bを確かめてね" });
    expect(combined.message).toBe("a / b");
  });
});

/** データベース(マイグレーション済み)と、端末を登録した2人 */
async function setup(): Promise<D1Database> {
  const db = createFakeD1();
  await applyMigrations(db, coreMigrations);
  const now = new Date().toISOString();
  for (const [id, email] of [
    [1, "a@example.com"],
    [2, "b@example.com"],
  ] as const) {
    await db.prepare("INSERT INTO core_users (id, email, created_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(id, email, now, now).run();
    await db
      .prepare("INSERT INTO core_push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, 'k', 'a', ?)")
      .bind(id, `https://push.example/${id}`, now)
      .run();
  }
  return db;
}

const registry = buildSettingsRegistry(features);
const piyologId = registeredFeatures.find((f) => f.folder === "piyolog")!.meta.id;
const noon = new Date("2026-12-01T03:00:00Z"); // 日本時間の12時

describe("notify: 型から文面を組み立てる", () => {
  let db: D1Database;
  beforeEach(async () => {
    db = await setup();
  });
  const deps = () => ({ db, registry, messages: messageLookup(featureServers), now: noon });

  it("values を渡すと、型からタイトルと本文を作り、2人に同じ文面を送って履歴に残す", async () => {
    const results = await notify(
      { ...deps(), random: () => 0 },
      { featureId: piyologId, type: "feeding_due", to: "all", dedupeKey: "feeding:e1", values: { 経過: "4時間", 前回: "前回は120ml(10:05)" } },
    );
    expect(results.map((r) => r.outcome)).toEqual(["sent", "sent"]);
    const rows = await db.prepare("SELECT user_id, title, body, variant FROM core_notification_log ORDER BY user_id").all();
    expect(rows.results).toEqual([
      {
        user_id: 1,
        title: "授乳から4時間",
        body: "授乳から4時間たったよ🍼\n前回は120ml(10:05)\n\nﾎﾞｸは今パトロール中で忙しいんだけど、ちゃんと見てたからね👀",
        variant: 0,
      },
      expect.objectContaining({ user_id: 2, variant: 0 }),
    ]);
  });

  it("同じ種類の次の通知は、直前のパターンを避ける", async () => {
    const send = (key: string) =>
      notify(
        { ...deps(), random: () => 0 },
        { featureId: piyologId, type: "diaper_due", to: [1], dedupeKey: key, values: { 経過: "3時間", 前回時刻: "09:00" } },
      );
    await send("d1");
    await send("d2");
    await send("d3");
    const rows = await db.prepare("SELECT variant FROM core_notification_log ORDER BY id").all<{ variant: number }>();
    // random() = 0 でも、直前と同じ 0 は選ばない
    expect(rows.results.map((r) => r.variant)).toEqual([0, 1, 0]);
  });

  it("型が無い送り方(title と body)は、そのまま送る。パターンの番号は残さない", async () => {
    await notify(deps(), { featureId: piyologId, type: "feed_expiring", to: [1], title: "期限です", body: "本文" });
    const row = await db.prepare("SELECT title, body, variant FROM core_notification_log").first();
    expect(row).toEqual({ title: "期限です", body: "本文", variant: null });
  });

  it("値が足りなければ、送らずにエラーにする", async () => {
    await expect(
      notify(deps(), { featureId: piyologId, type: "feeding_due", to: "all", values: { 経過: "4時間" } }),
    ).rejects.toThrow(MissingMessageValueError);
    const rows = await db.prepare("SELECT COUNT(*) AS n FROM core_notification_log").first<{ n: number }>();
    expect(rows?.n).toBe(0);
  });

  it("重複で送らないときは、文面を作らない(パターンも記録しない)", async () => {
    const request = { featureId: piyologId, type: "feeding_due", to: [1], dedupeKey: "same", values: { 経過: "4時間", 前回: "前回は10:05" } };
    await notify(deps(), request);
    const [again] = await notify(deps(), request);
    expect(again?.outcome).toBe("duplicate");
  });
});

describe("エラー通知の文面(定期処理が続けて失敗したとき)", () => {
  it("機能の名前・{内容}・回数・{対処} を差し込み、詳しい理由は本文に入れない", async () => {
    const db = await setup();
    const meta = { ...features[0]!, id: "testfeature", name: "テスト機能", notifications: [] };
    const server = {
      scheduled: {
        alertAfterFailures: 2,
        run: async () => {
          throw new JobError({ 内容: "テストの取得", 対処: "設定画面で確かめてね" }, "秘密の詳しい理由");
        },
      },
    };
    const env = { DB: db } as unknown as Env;
    vi.spyOn(Math, "random").mockReturnValue(0);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (let i = 0; i < 2; i++) await runScheduled(env, noon.getTime(), [{ meta, server }], registry);
    vi.restoreAllMocks();
    const rows = await db.prepare("SELECT feature_id, type, title, body FROM core_notification_log WHERE user_id = 1").all<{
      feature_id: string;
      type: string;
      title: string;
      body: string;
    }>();
    expect(rows.results).toEqual([
      {
        feature_id: "core",
        type: "error",
        title: "テスト機能でエラーが続いています",
        body: "テストの取得が2回続けて失敗してるよ⚠️ 設定画面で確かめてね\n\nﾎﾞｸも一緒に見張ってるからね👀",
      },
    ]);
  });
});

describe("通知の一覧", () => {
  it("未読は、送れた通知のうち、最後に一覧を開いたときより新しいもの(テスト通知と、届かなかった通知は数えない)", async () => {
    const db = await setup();
    const insert = (userId: number, featureId: string, type: string, status: string) =>
      db
        .prepare(
          "INSERT INTO core_notification_log (user_id, feature_id, type, title, body, status, created_at) VALUES (?, ?, ?, 't', 'b', ?, ?)",
        )
        .bind(userId, featureId, type, status, noon.toISOString())
        .run();
    await insert(1, piyologId, "feeding_due", "sent");
    await insert(1, piyologId, "diaper_due", "sent");
    await insert(1, piyologId, "diaper_due", "failed");
    await insert(1, "core", "test", "sent");
    await insert(2, piyologId, "feeding_due", "sent");
    expect(await unreadNotificationCount(db, 1)).toBe(2);
    await db.prepare("INSERT INTO core_notification_seen (user_id, last_seen_id, updated_at) VALUES (1, 1, 'x')").run();
    expect(await unreadNotificationCount(db, 1)).toBe(1);
    expect(await unreadNotificationCount(db, 2)).toBe(1);
  });

  it("未読は UNREAD_COUNT_LIMIT 件で数えるのをやめる(ウィジェットの更新のたびに数えるため。2026-12-20)", async () => {
    const db = await setup();
    const rows = Array.from({ length: UNREAD_COUNT_LIMIT + 30 }, () =>
      db
        .prepare("INSERT INTO core_notification_log (user_id, feature_id, type, title, body, status, created_at) VALUES (1, ?, 'feeding_due', 't', 'b', 'sent', ?)")
        .bind(piyologId, noon.toISOString()),
    );
    await db.batch(rows);
    expect(await unreadNotificationCount(db, 1)).toBe(UNREAD_COUNT_LIMIT);
    expect(unreadLabel(UNREAD_COUNT_LIMIT)).toBe("9+");
    expect(await unreadNotificationCount(db, 2)).toBe(0);
  });

  it("マイグレーションの時点で送ってあった通知は、既読として始める", async () => {
    const db = createFakeD1();
    const before = coreMigrations.filter((m) => !m.id.includes("0005"));
    await applyMigrations(db, before);
    await db.prepare("INSERT INTO core_users (id, email, created_at, last_seen_at) VALUES (1, 'a@example.com', 'x', 'x')").run();
    await db
      .prepare("INSERT INTO core_notification_log (user_id, feature_id, type, title, body, status, created_at) VALUES (1, 'f', 't', 't', 'b', 'sent', 'x')")
      .run();
    await applyMigrations(db, coreMigrations);
    expect(await unreadNotificationCount(db, 1)).toBe(0);
  });

  it("「開く」ボタンの文字", () => {
    const meta = features.find((f) => f.kind === "internal")!;
    expect(linkLabelFor(`/${meta.id}/`, features)).toBe(`${meta.name}を開く`);
    expect(linkLabelFor("/settings/", features)).toBe("設定を開く");
    expect(linkLabelFor(`/${meta.id}/settings/`, features)).toBe("設定を開く");
    expect(linkLabelFor(null, features)).toBeNull();
  });

  it("日付の見出しと、日付ごとのまとまり", () => {
    const now = Date.parse("2026-12-01T03:00:00Z"); // 12/1(火) 12時
    expect(dayHeading("2026-11-30T16:00:00Z", now)).toBe("今日"); // 12/1 1時
    expect(dayHeading("2026-11-30T14:00:00Z", now)).toBe("昨日"); // 11/30 23時
    expect(dayHeading("2026-11-28T03:00:00Z", now)).toBe("11/28(土)");
    const item = (id: number, createdAt: string) => ({
      id,
      featureName: "x",
      color: "#000000",
      title: "t",
      body: "b",
      url: null,
      linkLabel: null,
      createdAt,
    });
    const groups = groupByDay([item(3, "2026-12-01T02:00:00Z"), item(2, "2026-12-01T01:00:00Z"), item(1, "2026-11-30T01:00:00Z")], now);
    expect(groups.map((g) => [g.heading, g.items.map((i) => i.id)])).toEqual([
      ["今日", [3, 2]],
      ["昨日", [1]],
    ]);
  });

  it("通知ボタンの未読の数(10件以上は「9+」)", () => {
    expect(unreadLabel(0)).toBeNull();
    expect(unreadLabel(3)).toBe("3");
    expect(unreadLabel(12)).toBe("9+");
  });
});
