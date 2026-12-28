/** さぶリモ(家電リモコン)。トークン・家電の名前・ID は、すべて架空の値。 */
import { describe, expect, it } from "vitest";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";
import type { FeatureSettings } from "../src/core/server/settings";
import { readSwitchBotCredentials } from "../src/core/server/switchbot";
import { fetchSwitchBot, readKadenList } from "../src/features/kaden/server/list";
import { fetchNature } from "../src/features/kaden/server/nature";
import { featureMigrations } from "../src/features/registry.migrations";
import { createFakeD1 } from "./helpers/fake-d1";

const CREDS = { token: "sb-token", secret: "sb-secret" };

const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
const always = (make: () => Response) => (async () => make()) as unknown as typeof fetch;

const SWITCHBOT = {
  statusCode: 100,
  body: {
    deviceList: [
      { deviceId: "ID-BULB", deviceName: "電球A", deviceType: "Color Bulb", hubDeviceId: "ID-HUB", roomName: "部屋A", roomID: "ID-ROOM" },
      { deviceId: "ID-NONAME", deviceType: "Hub 2" },
    ],
    infraredRemoteList: [{ deviceId: "ID-AC", deviceName: "エアコンA", remoteType: "Air Conditioner", hubDeviceId: "ID-HUB" }],
  },
};

const NATURE = [
  {
    id: "ID-N1",
    nickname: "照明B",
    type: "LIGHT",
    device: { id: "ID-REMO", name: "Remo B" },
    light: { buttons: [{ name: "on" }, { name: "off" }] },
    signals: [{ id: "ID-S1", name: "全灯" }],
  },
  { id: "ID-N2", nickname: "", model: { id: "ID-M", name: "型番B" }, type: "AC", light: null, signals: [] },
];

describe("家電の一覧", () => {
  it("SwitchBot: 本体の機器と赤外線の家電を並べ、部屋の名前は出すが、ID は出さない", async () => {
    const result = await fetchSwitchBot(CREDS, always(() => reply(SWITCHBOT)));
    if (result.status !== "ok") throw new Error("失敗");
    expect(result.items.map((i) => [i.name, i.type, i.infrared])).toEqual([
      ["電球A", "Color Bulb", false],
      ["(名前なし)", "Hub 2", false],
      ["エアコンA", "Air Conditioner", true],
    ]);
    expect(result.items[0]!.roomHints).toEqual(["roomName: 部屋A", "roomID: あり"]);
    expect(result.fields).toContain("remoteType");
    expect(JSON.stringify(result)).not.toContain("ID-");
  });

  it("Nature: ボタンの名前と本体の名前を取り、ID は出さない。残りの回数も読む", async () => {
    let auth: string | null = null;
    const fetcher = (async (_url: string, init?: RequestInit) => {
      auth = new Headers(init?.headers).get("Authorization");
      return reply(NATURE, 200, { "X-Rate-Limit-Remaining": "29" });
    }) as unknown as typeof fetch;
    const result = await fetchNature("n-token", fetcher);
    if (result.status !== "ok") throw new Error("失敗");
    expect(auth).toBe("Bearer n-token");
    expect(result.items[0]).toEqual({ name: "照明B", type: "LIGHT", infrared: true, buttons: ["on", "off", "全灯"], roomHints: [], hub: "Remo B" });
    expect(result.items[1]!.name).toBe("型番B");
    expect(result.remaining).toBe(29);
    expect(JSON.stringify(result)).not.toContain("ID-");
  });

  it("Nature: 家電が無い(null)ときは0台。床暖房の項目を、部屋の項目と間違えない", async () => {
    expect(await fetchNature("n-token", always(() => reply(null)))).toMatchObject({ status: "ok", items: [] });
    const heater = await fetchNature("n-token", always(() => reply([{ nickname: "床暖房", type: "FLOOR_HEATER", floor_heater: {} }])));
    expect(heater).toMatchObject({ items: [{ roomHints: [], infrared: false }] });
  });

  it("Nature: 失敗はわかる文にし、トークンを含めない", async () => {
    const message = async (fetcher: typeof fetch) => {
      const r = await fetchNature("n-token", fetcher);
      return r.status === "error" ? r.message : "";
    };
    expect(await message(always(() => reply({}, 401)))).toContain("認証");
    expect(await message(always(() => reply({}, 429)))).toContain("5分で30回");
    expect(await message(always(() => reply({ not: "array" })))).toContain("読めません");
    const broken = (async () => {
      throw new Error("n-token");
    }) as unknown as typeof fetch;
    expect(await message(broken)).toBe("Nature に接続できませんでした");
  });
});

const settings = (natureToken: string | null) => ({ get: async () => natureToken }) as unknown as FeatureSettings;

async function saveTokens(db: D1Database, namespace: string, prefix: string) {
  for (const key of ["switchbotToken", "switchbotSecret"]) {
    await db
      .prepare("INSERT INTO core_settings (namespace, key, user_id, value, updated_at, updated_by) VALUES (?, ?, 0, ?, '2026-11-26T00:00:00Z', 1)")
      .bind(namespace, key, JSON.stringify(`${prefix}-${key}`))
      .run();
  }
}

describe("SwitchBot のトークンの引っ越し(育児ログの設定 → 共通の設定)", () => {
  const MOVE = "piyolog/0003_switchbot_to_core.sql";
  const all = [...coreMigrations, ...featureMigrations];

  /** 引っ越しの前の状態を作り、トークンを入れてから、残りのマイグレーションを動かす */
  async function migrated(prepare: (db: D1Database) => Promise<void>): Promise<D1Database> {
    const db = createFakeD1();
    await applyMigrations(db, all.filter((m) => m.id !== MOVE));
    await prepare(db);
    expect(await applyMigrations(db, all)).toEqual([MOVE]);
    return db;
  }

  it("保存済みの値を写すので、入れ直しは要らない。元の値は残す", async () => {
    const db = await migrated((d) => saveTokens(d, "piyolog", "old"));
    expect(await readSwitchBotCredentials(db)).toEqual({ token: "old-switchbotToken", secret: "old-switchbotSecret" });
    const old = await db.prepare("SELECT COUNT(*) AS n FROM core_settings WHERE namespace = 'piyolog'").first<{ n: number }>();
    expect(old?.n).toBe(2);
  });

  it("共通の設定にもう値があれば、上書きしない。何も無ければ未設定のまま", async () => {
    const both = await migrated(async (d) => {
      await saveTokens(d, "piyolog", "old");
      await saveTokens(d, "core", "new");
    });
    expect((await readSwitchBotCredentials(both))?.token).toBe("new-switchbotToken");
    expect(await readSwitchBotCredentials(await migrated(async () => undefined))).toBeNull();
  });

  it("片方が失敗・未設定でも、もう片方の一覧は返す", async () => {
    const db = await migrated((d) => saveTokens(d, "piyolog", "old"));
    const fetcher = (async (url: string) => (url.includes("nature") ? reply({}, 500) : reply(SWITCHBOT))) as unknown as typeof fetch;
    const failed = await readKadenList(db, settings("n-token"), new Date(), fetcher);
    expect([failed.switchbot.status, failed.nature.status]).toEqual(["ok", "error"]);
    const unset = await readKadenList(db, settings(null), new Date(), fetcher);
    expect([unset.switchbot.status, unset.nature.status]).toEqual(["ok", "unconfigured"]);
  });
});
