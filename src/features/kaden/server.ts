/**
 * さぶリモのサーバー側。
 * - GET /devices: 保存してある家電(2社には問い合わせない)
 * - POST /refresh: 2社の一覧を取り直して保存する(画面のボタンを押したときだけ)
 * - GET /devices/:id/status: 電球の今の状態
 * - POST /devices/:id/command: 家電を1つ操作する
 */
import type { Context } from "hono";
import { defineFeatureServer, featureContext, type AppBindings } from "../../core/server/feature-api";
import { ControlError, readBulb, sendCommand } from "./server/control";
import { readKadenList } from "./server/list";
import { listDevices } from "./server/repo";

async function reply(c: Context<AppBindings>, run: () => Promise<object>): Promise<Response> {
  try {
    return c.json(await run(), 200, { "Cache-Control": "no-store" });
  } catch (error) {
    if (error instanceof ControlError) return c.json({ error: error.message }, error.status);
    throw error;
  }
}

export default defineFeatureServer({
  routes(app) {
    app.get("/devices", (c) => reply(c, () => listDevices(featureContext(c).db)));
    app.post("/refresh", (c) => {
      const ctx = featureContext(c);
      return reply(c, () => readKadenList(ctx.db, ctx.settings, new Date()));
    });
    app.get("/devices/:id/status", (c) => reply(c, () => readBulb(featureContext(c).db, Number(c.req.param("id")))));
    app.post("/devices/:id/command", async (c) => {
      const input: unknown = await c.req.json().catch(() => null);
      return reply(c, () => sendCommand(featureContext(c).db, Number(c.req.param("id")), input));
    });
  },
});
