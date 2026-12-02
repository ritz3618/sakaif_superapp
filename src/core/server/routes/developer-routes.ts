/**
 * 開発者向け設定の API(/api/core/developer。ログイン済みのみ)。本人ごとに core_settings の "developer" に保存する。
 */
import type { Hono } from "hono";
import { normalizeDeveloperState, type DeveloperState } from "../../shared/developer";
import { NAMESPACE_CORE } from "../../shared/settings";
import type { AppBindings } from "../env";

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
}
