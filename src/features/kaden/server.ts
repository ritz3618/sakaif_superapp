/**
 * さぶリモのサーバー側。
 * - GET /state: 部屋と、保存してある家電(2社には問い合わせない)
 * - GET /status: 電球の今の状態
 * - POST /send: 家電を操作する(1台でも、まとめてでも)
 * - POST /refresh: 2社の一覧を取り直して保存する
 * - PUT /rooms、PUT /devices/:id/place: 部屋の一覧と、家電の置き場所(設定)
 */
import type { Context } from "hono";
import { defineFeatureServer, featureContext, type AppBindings } from "../../core/server/feature-api";
import { ControlError, readBulbs, sendAll } from "./server/control";
import { readKadenList } from "./server/list";
import { listRooms, placeDevice, readState, saveRooms } from "./server/repo";

const MAX_ROOMS = 20;
const MAX_ROOM_NAME = 20;

async function reply(c: Context<AppBindings>, run: () => Promise<object>): Promise<Response> {
  try {
    return c.json(await run(), 200, { "Cache-Control": "no-store" });
  } catch (error) {
    if (error instanceof ControlError) return c.json({ error: error.message }, error.status);
    throw error;
  }
}

/** 画面から届いた部屋の一覧を調べる */
export function parseRooms(input: unknown, known: ReadonlySet<number>): { id: number | null; name: string; linked: boolean }[] {
  const list = (input as { rooms?: unknown } | null)?.rooms;
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_ROOMS) throw new ControlError(`部屋は1〜${MAX_ROOMS}個にしてください`, 400);
  const rooms = list.map((raw: unknown) => {
    const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const name = typeof r.name === "string" ? r.name.trim() : "";
    if (name === "" || name.length > MAX_ROOM_NAME) throw new ControlError(`部屋の名前は1〜${MAX_ROOM_NAME}文字で入れてください`, 400);
    if (r.id !== null && !(typeof r.id === "number" && known.has(r.id))) throw new ControlError("部屋が見つかりません。画面を開き直してください", 404);
    return { id: r.id as number | null, name, linked: r.linked === true };
  });
  const ids = rooms.flatMap((r) => (r.id === null ? [] : [r.id]));
  if (new Set(ids).size !== ids.length || new Set(rooms.map((r) => r.name)).size !== rooms.length) {
    throw new ControlError("同じ名前の部屋があります", 400);
  }
  return rooms;
}

export default defineFeatureServer({
  routes(app) {
    app.get("/state", (c) => reply(c, () => readState(featureContext(c).db)));
    app.get("/status", (c) => reply(c, () => readBulbs(featureContext(c).db)));
    app.post("/send", async (c) => {
      const ctx = featureContext(c);
      const input: unknown = await c.req.json().catch(() => null);
      return reply(c, async () => {
        const token = await ctx.settings.get("natureToken");
        return sendAll(ctx.db, typeof token === "string" && token ? token : null, input);
      });
    });
    app.post("/refresh", (c) => {
      const ctx = featureContext(c);
      return reply(c, () => readKadenList(ctx.db, ctx.settings, new Date()));
    });
    app.put("/rooms", async (c) => {
      const { db } = featureContext(c);
      const input: unknown = await c.req.json().catch(() => null);
      return reply(c, async () => {
        await saveRooms(db, parseRooms(input, new Set((await listRooms(db)).map((r) => r.id))));
        return readState(db);
      });
    });
    app.put("/devices/:id/place", async (c) => {
      const { db } = featureContext(c);
      const input = (await c.req.json().catch(() => null)) as { roomId?: unknown; hidden?: unknown } | null;
      return reply(c, async () => {
        const roomId = typeof input?.roomId === "number" ? input.roomId : null;
        if (roomId !== null && !(await listRooms(db)).some((r) => r.id === roomId)) throw new ControlError("その部屋はありません", 404);
        if (!(await placeDevice(db, Number(c.req.param("id")), roomId, input?.hidden === true))) throw new ControlError("その家電はありません", 404);
        return readState(db);
      });
    });
  },
});
