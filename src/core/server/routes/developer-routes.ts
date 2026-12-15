/**
 * 開発者向け設定の API(/api/core/developer。ログイン済みのみ)。本人ごとに core_settings の "developer" に保存する。
 */
import type { Hono } from "hono";
import { normalizeDeveloperState, type DeveloperState } from "../../shared/developer";
import { NAMESPACE_CORE } from "../../shared/settings";
import type { AppBindings } from "../env";
import type { TimerTestState } from "../../shared/api-types";
import { cancelScheduledNotification, scheduleNotification, timerFor, timersAvailable } from "../timer/scheduled-notify";

/** 開発者向けの「休憩タイマーの通知の試作」の予約のキー */
const TIMER_TEST_KEY = "developer-test";
/** 試作の画面に出す、送った結果の件数 */
const TIMER_TEST_LIST = 20;

const KEY = "developer";

export async function readDeveloperState(db: D1Database, userId: number): Promise<DeveloperState> {
  const row = await db
    .prepare("SELECT value FROM core_settings WHERE namespace = ? AND key = ? AND user_id = ?")
    .bind(NAMESPACE_CORE, KEY, userId)
    .first<{ value: string }>();
  return normalizeDeveloperState(row ? JSON.parse(row.value) : null);
}

export function registerDeveloperRoutes(app: Hono<AppBindings>): void {
  app.get("/api/core/developer", async (c) => c.json<DeveloperState>(await readDeveloperState(c.env.DB, c.get("user").id)));

  // { enabled?: boolean, options?: { <key>: boolean } } のうち、送られた分だけ変える
  app.put("/api/core/developer", async (c) => {
    const user = c.get("user");
    const body = (await c.req.json().catch(() => null)) as { enabled?: unknown; options?: unknown } | null;
    if (!body || typeof body !== "object") return c.json({ error: "形式が正しくありません" }, 400);
    const current = await readDeveloperState(c.env.DB, user.id);
    const next = normalizeDeveloperState({
      enabled: typeof body.enabled === "boolean" ? body.enabled : current.enabled,
      options: { ...current.options, ...(body.options && typeof body.options === "object" ? body.options : {}) },
    });
    const now = new Date().toISOString();
    await c.env.DB.prepare(
      "INSERT INTO core_settings (namespace, key, user_id, value, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(namespace, key, user_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
      .bind(NAMESPACE_CORE, KEY, user.id, JSON.stringify(next), now, user.id)
      .run();
    return c.json<DeveloperState>(next);
  });

  // ---- 休憩タイマーの通知の試作(2026-12-15)。Durable Objects のアラームで、指定した秒数のあとに通知を送る ----
  app.get("/api/core/developer/timer", async (c) => {
    if (!timersAvailable(c.env)) return c.json<TimerTestState>({ available: false, pending: null, deliveries: [], serverNow: Date.now() });
    const timer = timerFor(c.env, c.get("user").id);
    const [pending, deliveries] = await Promise.all([timer.pending(TIMER_TEST_KEY), timer.deliveries(TIMER_TEST_LIST)]);
    return c.json<TimerTestState>({
      available: true,
      pending: pending ? { fireAt: pending.fireAt } : null,
      deliveries: deliveries.filter((d) => d.key === TIMER_TEST_KEY),
      serverNow: Date.now(),
    });
  });

  // { seconds: number } 秒後に、自分の端末すべてへ通知を送る(押し直すと、前の予約を置き換える)
  app.post("/api/core/developer/timer", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { seconds?: unknown } | null;
    const seconds = Number(body?.seconds);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 600) return c.json({ error: "秒数は 1〜600 にしてください" }, 400);
    if (!timersAvailable(c.env)) return c.json({ error: "Durable Objects が設定されていません" }, 503);
    const result = await scheduleNotification(c.env, {
      userId: c.get("user").id,
      key: TIMER_TEST_KEY,
      delaySeconds: seconds,
      payloads: [
        {
          title: "休憩おわり(試作)",
          body: `${seconds}秒たったよ⏱️ 次のセットいってみよう💪`,
          url: "/settings/developer/",
          tag: "developer-timer-test",
        },
      ],
    });
    return c.json({ fireAt: result.fireAt });
  });

  app.delete("/api/core/developer/timer", async (c) => {
    if (!timersAvailable(c.env)) return c.json({ error: "Durable Objects が設定されていません" }, 503);
    return c.json({ cancelled: await cancelScheduledNotification(c.env, c.get("user").id, TIMER_TEST_KEY) });
  });
}
