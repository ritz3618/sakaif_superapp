/** さぶリモ(家電リモコン)。トークン・家電の名前・ID は、すべて架空の値。 */
import { describe, expect, it } from "vitest";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";
import type { FeatureSettings } from "../src/core/server/settings";
import { readSwitchBotCredentials } from "../src/core/server/switchbot";
import { fetchSwitchBot, readKadenList } from "../src/features/kaden/server/list";
import { ControlError, readBulb, sendCommand } from "../src/features/kaden/server/control";
import { withoutIds } from "../src/features/kaden/server/found";
import { fetchNature } from "../src/features/kaden/server/nature";
import { listDevices } from "../src/features/kaden/server/repo";
import { buildCommand, kindOf } from "../src/features/kaden/shared/commands";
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
    expect(JSON.stringify(withoutIds(result))).not.toContain("ID-");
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
    expect(withoutIds(result)).toMatchObject({ items: [{}, {}] });
    expect(result.items[0]).toEqual({ externalId: "ID-N1", name: "照明B", type: "LIGHT", infrared: true, buttons: ["on", "off", "全灯"], roomHints: [], hub: "Remo B" });
    expect(result.items[1]!.name).toBe("型番B");
    expect(result.remaining).toBe(29);
    expect(JSON.stringify(withoutIds(result))).not.toContain("ID-");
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
  const CLEANUP = "piyolog/0004_switchbot_cleanup.sql";
  const all = [...coreMigrations, ...featureMigrations];

  /** 引っ越しの前の状態を作り、トークンを入れてから、残りのマイグレーションを動かす */
  async function migrated(prepare: (db: D1Database) => Promise<void>): Promise<D1Database> {
    const db = createFakeD1();
    await applyMigrations(db, all.filter((m) => m.id !== MOVE && m.id !== CLEANUP));
    await prepare(db);
    expect(await applyMigrations(db, all)).toEqual([MOVE, CLEANUP]);
    return db;
  }

  it("保存済みの値を写すので、入れ直しは要らない。写し終えた元の値は消す", async () => {
    const db = await migrated((d) => saveTokens(d, "piyolog", "old"));
    expect(await readSwitchBotCredentials(db)).toEqual({ token: "old-switchbotToken", secret: "old-switchbotSecret" });
    const old = await db.prepare("SELECT COUNT(*) AS n FROM core_settings WHERE namespace = 'piyolog'").first<{ n: number }>();
    expect(old?.n).toBe(0);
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

describe("SwitchBot の命令", () => {
  const device = (type: string) => ({ kind: kindOf("switchbot", type), diy: type.startsWith("DIY") });
  const sent = (type: string, input: unknown) => {
    const built = buildCommand(device(type), input);
    return built && [built.command.commandType, built.command.command, built.command.parameter, built.label];
  };

  it("操作できる種類を見分ける(Nature はまだ操作しない)", () => {
    expect(["Color Bulb", "Air Conditioner", "DIY Light", "Light", "DIY TV", "Hub 2", "Motion Sensor"].map((t) => kindOf("switchbot", t))).toEqual([
      "bulb", "aircon", "light", "light", "tv", null, null,
    ]);
    expect(kindOf("nature", "LIGHT")).toBeNull();
  });

  it("公式の形の命令にする", () => {
    expect(sent("Color Bulb", { action: "on" })).toEqual(["command", "turnOn", "default", "つける"]);
    expect(sent("Color Bulb", { action: "brightness", value: 50 })).toEqual(["command", "setBrightness", 50, "明るさ 50%"]);
    expect(sent("Air Conditioner", { action: "aircon", power: true, temperature: 22, mode: "heat", fan: "auto" })).toEqual(["command", "setAll", "22,5,1,on", "暖房 22℃"]);
    expect(sent("Air Conditioner", { action: "aircon", power: false, temperature: 26, mode: "cool", fan: "high" })).toEqual(["command", "setAll", "26,2,4,off", "止める"]);
    expect(sent("DIY Light", { action: "button", name: " ON " })).toEqual(["customize", "ON", "default", "ボタン「ON」"]);
  });

  it("その家電で使えない操作と、範囲の外の値は送らない", () => {
    const bad: [string, unknown][] = [
      ["Color Bulb", null],
      ["Color Bulb", { action: "unlock" }],
      ["Color Bulb", { action: "brightness", value: 0 }],
      ["Color Bulb", { action: "brightness", value: "50" }],
      ["Color Bulb", { action: "button", name: "ON" }],
      ["Air Conditioner", { action: "on" }],
      ["Air Conditioner", { action: "aircon", power: true, temperature: 31, mode: "heat", fan: "auto" }],
      ["Air Conditioner", { action: "aircon", power: true, temperature: 22, mode: "toString", fan: "auto" }],
      ["DIY TV", { action: "button", name: " " }],
      ["Hub 2", { action: "on" }],
    ];
    for (const [type, input] of bad) expect(buildCommand(device(type), input)).toBeNull();
  });
});

describe("家電の保存と操作", () => {
  const NOW = new Date("2026-12-29T05:00:00Z");
  type Call = { url: string; method: string; body: unknown };

  /** 一覧を保存した状態。command と status の返事は差し替えられる */
  async function ready(answer: () => Response = () => reply({ statusCode: 100, body: {} })) {
    const db = createFakeD1();
    await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
    await saveTokens(db, "core", "t");
    const calls: Call[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      if (url.endsWith("/devices")) return reply(SWITCHBOT);
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      return answer();
    }) as unknown as typeof fetch;
    const list = await readKadenList(db, settings(null), NOW, fetcher);
    const id = (name: string) => list.devices.find((d) => d.name === name)!.id;
    return { db, calls, fetcher, list, id };
  }

  it("一覧を保存し、画面に返す中身に ID を入れない。取り直しても番号と最後の操作は変わらず、消えた家電は出さない", async () => {
    const { db, list, id, fetcher } = await ready();
    expect(JSON.stringify(list)).not.toContain("ID-");
    const bulb = id("電球A");
    await sendCommand(db, bulb, { action: "on" }, fetcher);
    const without = { ...SWITCHBOT, body: { ...SWITCHBOT.body, infraredRemoteList: [] } };
    await readKadenList(db, settings(null), new Date(NOW.getTime() + 1000), always(() => reply(without)));
    const after = await listDevices(db);
    expect(after.map((d) => d.name).sort()).toEqual(["(名前なし)", "電球A"]);
    expect(after.find((d) => d.id === bulb)?.last?.label).toBe("つける");
    // 一覧を読めなかったときは、保存してある分を消さない
    const failed = await readKadenList(db, settings(null), new Date(NOW.getTime() + 2000), always(() => reply({}, 500)));
    expect(failed.devices).toHaveLength(2);
  });

  it("命令を1回だけ送り、エアコンの設定を覚える", async () => {
    const { db, calls, fetcher, id } = await ready();
    const command = { action: "aircon", power: true, temperature: 21, mode: "heat", fan: "low" };
    const result = await sendCommand(db, id("エアコンA"), command, fetcher);
    expect(calls).toEqual([
      { url: "https://api.switch-bot.com/v1.1/devices/ID-AC/commands", method: "POST", body: { command: "setAll", parameter: "21,5,2,on", commandType: "command" } },
    ]);
    expect(result.device.aircon).toEqual({ temperature: 21, mode: "heat", fan: "low" });
    expect((await listDevices(db)).find((d) => d.name === "エアコンA")).toEqual(result.device);
  });

  it("失敗したら送り直さず、最後の操作も変えない", async () => {
    const lost = await ready(() => {
      throw new Error("timeout");
    });
    const error = await sendCommand(lost.db, lost.id("電球A"), { action: "on" }, lost.fetcher).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ControlError);
    expect((error as Error).message).toContain("届いていることもある");
    expect(lost.calls).toHaveLength(1);
    expect((await listDevices(lost.db)).every((d) => d.last === null)).toBe(true);
    const refused = await ready(() => reply({ statusCode: 160 }));
    await expect(sendCommand(refused.db, refused.id("電球A"), { action: "on" }, refused.fetcher)).rejects.toThrow("使えない命令");
    await expect(sendCommand(refused.db, 9999, { action: "on" }, refused.fetcher)).rejects.toThrow("見つかりません");
  });

  it("電球の状態を読む。電球のほかは読まない", async () => {
    const { db, fetcher, id } = await ready(() => reply({ statusCode: 100, body: { power: "on", brightness: 80, colorTemperature: 0 } }));
    expect(await readBulb(db, id("電球A"), fetcher)).toEqual({ on: true, brightness: 80, colorTemperature: null });
    await expect(readBulb(db, id("エアコンA"), fetcher)).rejects.toThrow("電球だけ");
  });
});
