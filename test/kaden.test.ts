/** さぶリモ(家電リモコン)。トークン・家電の名前・ID は、すべて架空の値。 */
import { describe, expect, it } from "vitest";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";
import type { FeatureSettings } from "../src/core/server/settings";
import { readSwitchBotCredentials } from "../src/core/server/switchbot";
import { fetchSwitchBot, readKadenList } from "../src/features/kaden/server/list";
import { ControlError, readBulbs, sendAll } from "../src/features/kaden/server/control";
import { withoutIds } from "../src/features/kaden/server/found";
import { fetchNature } from "../src/features/kaden/server/nature";
import { placeDevice, readState, saveRooms } from "../src/features/kaden/server/repo";
import { parseRooms } from "../src/features/kaden/server";
import { buildCommand, initialAircon, kindOf, type CommandTarget } from "../src/features/kaden/shared/commands";
import { guessRoom, roomViews, shortName } from "../src/features/kaden/shared/rooms";
import type { KadenDevice, Provider } from "../src/features/kaden/shared/types";
import { outcomeOf } from "../src/features/kaden/shared/outcome";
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

const AC_RANGE = {
  modes: {
    warm: { temp: ["20", "20.5", "21", "22"], vol: ["1", "2", "3", "auto"], dir: ["swing", "auto"] },
    dry: { temp: ["-1", "0", "1"], vol: ["auto"], dir: ["1"] },
  },
  unit: "c",
  dir: "swing",
};

describe("操作 → 2社の命令", () => {
  const target = (provider: Provider, type: string, more: Partial<CommandTarget> = {}): CommandTarget => ({
    provider,
    kind: kindOf(provider, type)!,
    buttons: [],
    nature: null,
    ...more,
  });
  const sent = (t: CommandTarget, input: unknown) => {
    const built = buildCommand(t, input);
    if (!built) return null;
    return [...(built.send.via === "nature" ? [built.send.path, built.send.params] : [built.send.command, built.send.parameter]), built.label, built.power];
  };
  const bulb = target("switchbot", "Color Bulb");
  const aircon = target("switchbot", "Air Conditioner");
  const natureAc = target("nature", "AC", { nature: AC_RANGE });
  const natureLight = target("nature", "LIGHT", { buttons: ["on", "off", "night", "bright-up"] });

  it("操作できる種類を見分ける", () => {
    expect(["Color Bulb", "Air Conditioner", "DIY Light", "Light", "DIY TV", "Hub 2", "Motion Sensor"].map((t) => kindOf("switchbot", t))).toEqual([
      "bulb", "aircon", "light", "light", "tv", null, null,
    ]);
    expect(["AC", "LIGHT", "TV", "IR", "toString"].map((t) => kindOf("nature", t))).toEqual(["aircon", "light", "tv", null, null]);
  });

  it("SwitchBot: 公式の形の命令にする", () => {
    expect(sent(bulb, { action: "on" })).toEqual(["turnOn", "default", "つける", "on"]);
    expect(sent(bulb, { action: "brightness", value: 50 })).toEqual(["setBrightness", 50, "明るさ 50%", null]);
    expect(sent(aircon, { action: "aircon", power: true, temperature: 22, mode: "heat", fan: "auto" })).toEqual(["setAll", "22,5,1,on", "暖房 22℃", "on"]);
    expect(sent(aircon, { action: "aircon", power: false, temperature: 26, mode: "cool", fan: "high" })).toEqual(["setAll", "26,2,4,off", "止める", "off"]);
    expect(sent(target("switchbot", "DIY Light"), { action: "brightnessUp" })).toEqual(["brightnessUp", "default", "明るく", null]);
    expect(sent(target("switchbot", "DIY TV"), { action: "power" })).toEqual(["turnOn", "default", "電源", null]);
  });

  it("Nature: 一覧から取れたボタンと、選べる範囲の中の値だけを送る", () => {
    expect(sent(natureLight, { action: "off" })).toEqual(["light", { button: "off" }, "消す", "off"]);
    expect(sent(natureLight, { action: "night" })).toEqual(["light", { button: "night" }, "常夜灯", null]);
    expect(sent(natureLight, { action: "brightnessDown" })).toBeNull();
    expect(sent(natureAc, { action: "aircon", power: true, temperature: 21, mode: "heat", fan: "medium" })).toEqual([
      "aircon_settings",
      { temperature: "21", temperature_unit: "c", operation_mode: "warm", air_volume: "2", air_direction: "swing", button: "" },
      "暖房 21℃",
      "on",
    ]);
    // 温度を選べない運転では目安の 0 を送り、今の風向きがその運転で使えなければ自動にする
    expect(sent(natureAc, { action: "aircon", power: false, temperature: 21, mode: "dry", fan: "high" })).toEqual([
      "aircon_settings",
      { temperature: "0", temperature_unit: "c", operation_mode: "dry", air_volume: "auto", air_direction: "", button: "power-off" },
      "止める",
      "off",
    ]);
    expect(sent(natureAc, { action: "aircon", power: true, temperature: 25, mode: "heat", fan: "auto" })).toBeNull();
    expect(sent(natureAc, { action: "aircon", power: true, temperature: 21, mode: "cool", fan: "auto" })).toBeNull();
    expect(sent(target("nature", "AC"), { action: "aircon", power: true, temperature: 21, mode: "heat", fan: "auto" })).toBeNull();
  });

  it("その家電で使えない操作と、範囲の外の値は送らない", () => {
    const bad: [CommandTarget, unknown][] = [
      [bulb, null],
      [bulb, { action: "unlock" }],
      [bulb, { action: "brightness", value: 0 }],
      [bulb, { action: "brightness", value: "50" }],
      [bulb, { action: "power" }],
      [aircon, { action: "on" }],
      [aircon, { action: "aircon", power: true, temperature: 31, mode: "heat", fan: "auto" }],
      [aircon, { action: "aircon", power: true, temperature: 22, mode: "toString", fan: "auto" }],
      [target("switchbot", "DIY TV"), { action: "off" }],
    ];
    for (const [t, input] of bad) expect(buildCommand(t, input)).toBeNull();
  });

  it("エアコンの最初の設定は、その家電で選べる範囲に直す", () => {
    expect(initialAircon({ aircon: null, temps: { heat: [16, 30] } })).toEqual({ temperature: 16, mode: "heat", fan: "auto" });
    expect(initialAircon({ aircon: { temperature: 26, mode: "cool", fan: "low" }, temps: { dry: [] } })).toEqual({ temperature: 26, mode: "dry", fan: "low" });
  });
});

describe("部屋", () => {
  const ROOMS = [
    { id: 1, name: "リビング", linked: true },
    { id: 2, name: "寝室", linked: false },
    { id: 3, name: "洋室", linked: false },
    { id: 6, name: "廊下・玄関", linked: false },
  ];
  const device = (id: number, kind: KadenDevice["kind"], roomId: number | null, hidden = false): KadenDevice => ({
    id, name: `家電${id}`, kind, roomId, hidden, last: null, aircon: null, temps: null, extras: [],
  });

  it("最初の割り当ては、名前にある部屋、無ければ聞いた置き場所で決める", () => {
    const guess = (provider: Provider, kind: KadenDevice["kind"], name: string) => guessRoom({ provider, kind, name }, ROOMS);
    expect(guess("switchbot", "bulb", "玄関の電球")).toBe(6);
    expect(guess("nature", "aircon", "リビング用")).toBe(1);
    expect([guess("nature", "light", "照明"), guess("switchbot", "tv", "画面"), guess("switchbot", "light", "照明")]).toEqual([2, 1, 3]);
    expect(guess("switchbot", "bulb", "電球")).toBeNull();
  });

  it("グループの部屋の電球は代表の1つにまとめ、出さない家電は除き、決まっていない家電は最後に出す", () => {
    const views = roomViews(ROOMS, [device(1, "bulb", 1), device(2, "bulb", 1), device(3, "light", 1), device(4, "bulb", 6), device(5, "bulb", 6), device(6, "tv", 3, true), device(7, "tv", null)]);
    expect(views.map((v) => [v.name, v.units.map((u) => [u.device.id, u.count])])).toEqual([
      ["リビング", [[1, 2], [3, 1]]],
      ["廊下・玄関", [[4, 1], [5, 1]]],
      ["部屋が決まっていない家電", []],
    ]);
  });

  it("カードの中では、名前から部屋の名前を省く", () => {
    expect([shortName("リビングエアコン", "リビング"), shortName("洋室の電気", "洋室"), shortName("玄関", "玄関"), shortName("玄関", "廊下・玄関")]).toEqual([
      "エアコン", "電気", "玄関", "玄関",
    ]);
  });

  it("部屋の一覧の入力を調べる", () => {
    const known = new Set([1, 2]);
    expect(parseRooms({ rooms: [{ id: 2, name: " 書斎 " }, { id: null, name: "客間", linked: true }] }, known)).toEqual([
      { id: 2, name: "書斎", linked: false },
      { id: null, name: "客間", linked: true },
    ]);
    const bad: unknown[] = [null, { rooms: [] }, { rooms: [{ id: 1, name: " " }] }, { rooms: [{ id: 9, name: "A" }] }, { rooms: [{ id: 1, name: "A" }, { id: 1, name: "B" }] }, { rooms: [{ id: 1, name: "A" }, { id: null, name: "A" }] }];
    for (const input of bad) expect(() => parseRooms(input, known)).toThrow(ControlError);
  });
});

describe("家電の保存と操作", () => {
  const NOW = new Date("2026-12-29T05:00:00Z");
  type Call = { url: string; body: unknown };
  const HOME_SWITCHBOT = {
    statusCode: 100,
    body: {
      deviceList: ["A", "B"].map((n) => ({ deviceId: `ID-${n}`, deviceName: `リビング${n}`, deviceType: "Color Bulb" })).concat({ deviceId: "ID-HUB", deviceName: "ハブ", deviceType: "Hub 2" }),
      infraredRemoteList: [
        { deviceId: "ID-AC", deviceName: "エアコンA", remoteType: "Air Conditioner" },
        { deviceId: "ID-IR", deviceName: "照明C", remoteType: "DIY Light" },
      ],
    },
  };
  const HOME_NATURE = [
    { id: "ID-NL", nickname: "照明N", type: "LIGHT", light: { buttons: [{ name: "on" }, { name: "off" }] } },
    {
      id: "ID-NA",
      nickname: "冷暖房N",
      type: "AC",
      settings: { temp: "21", temp_unit: "c", mode: "warm", vol: "auto", dir: "swing", dirh: "", button: "power-off" },
      aircon: { range: { modes: AC_RANGE.modes, fixedButtons: [] }, tempUnit: "c" },
    },
  ];
  const ok = () => reply({ statusCode: 100, body: {} });

  /** 一覧を保存した状態。操作と状態の返事は差し替えられる */
  async function ready(answer: (url: string) => Response = ok) {
    const db = createFakeD1();
    await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
    await saveTokens(db, "core", "t");
    const calls: Call[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      if (url.endsWith("/devices")) return reply(HOME_SWITCHBOT);
      if (url.endsWith("/appliances")) return reply(HOME_NATURE);
      const body = String(init?.body ?? "");
      calls.push({ url, body: body.startsWith("{") ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body)) });
      return answer(url);
    }) as unknown as typeof fetch;
    const list = await readKadenList(db, settings("n-token"), NOW, fetcher);
    const id = (name: string) => list.state.devices.find((d) => d.name === name)!.id;
    const send = (items: [string, unknown][], repeat = false) =>
      sendAll(db, "n-token", { items: items.map(([name, command]) => ({ id: id(name), command })), repeat }, fetcher);
    return { db, calls, fetcher, list, id, send };
  }
  const on = { action: "on" };

  it("一覧を保存し、部屋の案を入れる。画面に返す中身に ID を入れず、操作できない機器は出さない", async () => {
    const { list } = await ready();
    expect(JSON.stringify(list)).not.toContain("ID-");
    const { state } = list;
    const room = (id: number | null) => state.rooms.find((r) => r.id === id)?.name ?? null;
    expect(state.devices.map((d) => [d.name, room(d.roomId)]).sort()).toEqual([
      ["エアコンA", null], ["リビングA", "リビング"], ["リビングB", "リビング"], ["冷暖房N", "寝室"], ["照明C", "洋室"], ["照明N", "寝室"],
    ]);
    expect(state.needsRefresh).toBe(false);
    // Nature に残っている設定を、最初の設定にする
    expect(state.devices.find((d) => d.name === "冷暖房N")).toMatchObject({ aircon: { temperature: 21, mode: "heat" }, temps: { heat: [20, 21, 22], dry: [] } });
  });

  it("取り直しても、番号・部屋・最後の操作は変わらない。消えた家電は出さず、読めなかった会社の分は残す", async () => {
    const { db, id, send } = await ready();
    const lamp = id("リビングA");
    await send([["リビングA", on]]);
    await placeDevice(db, lamp, null, true);
    const later = (n: number) => new Date(NOW.getTime() + n * 1000);
    const without = { ...HOME_SWITCHBOT, body: { ...HOME_SWITCHBOT.body, infraredRemoteList: [] } };
    const fetcher = (async (url: string) => (url.includes("nature") ? reply({}, 500) : reply(without))) as unknown as typeof fetch;
    const { state } = await readKadenList(db, settings("n-token"), later(1), fetcher);
    expect(state.devices.map((d) => d.name).sort()).toEqual(["リビングA", "リビングB", "冷暖房N", "照明N"]);
    expect(state.devices.find((d) => d.id === lamp)).toMatchObject({ hidden: true, roomId: null, last: { label: "つける" } });
  });

  it("前の版で保存した家電にも部屋の案を入れ、Nature のエアコンは一覧の取り直しを求める", async () => {
    const db = createFakeD1();
    const all = [...coreMigrations, ...featureMigrations];
    await applyMigrations(db, all.filter((m) => m.id !== "kaden/0002_rooms.sql"));
    const insert = "INSERT INTO kaden_devices (provider, external_id, name, type, seen_at, last_label, last_at) VALUES (?, ?, ?, ?, ?, ?, ?)";
    await db.prepare(insert).bind("nature", "ID-NA", "冷暖房N", "AC", NOW.toISOString(), null, null).run();
    await db.prepare(insert).bind("switchbot", "ID-IR", "照明C", "DIY Light", NOW.toISOString(), "つける", new Date().toISOString()).run();
    expect(await applyMigrations(db, all)).toEqual(["kaden/0002_rooms.sql"]);
    const state = await readState(db);
    expect(state.needsRefresh).toBe(true);
    expect(state.devices.every((d) => d.roomId !== null)).toBe(true);
    expect(await readState(db)).toEqual(state);
    // 前の版で送った「つける」も覚えている
    await saveTokens(db, "core", "t");
    const res = await sendAll(db, null, { items: [{ id: state.devices.find((d) => d.kind === "light")!.id, command: on }] }, always(ok));
    expect(res.results[0]!.status).toBe("skipped");
  });

  it("まとめて、渡した順に1台1回ずつ送る。1台が失敗しても残りは送り、失敗した家電の最後の操作は変えない", async () => {
    const { calls, send } = await ready((url) => (url.includes("ID-IR") ? reply({ statusCode: 171 }) : ok()));
    const heat = { action: "aircon", power: true, temperature: 22, mode: "heat", fan: "low" };
    const items: [string, unknown][] = [["リビングA", on], ["照明C", on], ["照明N", on], ["冷暖房N", heat]];
    const res = await send(items);
    expect(calls).toEqual([
      { url: "https://api.switch-bot.com/v1.1/devices/ID-A/commands", body: { command: "turnOn", parameter: "default", commandType: "command" } },
      { url: "https://api.switch-bot.com/v1.1/devices/ID-IR/commands", body: { command: "turnOn", parameter: "default", commandType: "command" } },
      { url: "https://api.nature.global/1/appliances/ID-NL/light", body: { button: "on" } },
      {
        url: "https://api.nature.global/1/appliances/ID-NA/aircon_settings",
        body: { temperature: "22", temperature_unit: "c", operation_mode: "warm", air_volume: "1", air_direction: "swing", button: "" },
      },
    ]);
    expect(res.results.map((r) => r.status)).toEqual(["sent", "failed", "sent", "sent"]);
    expect(res.devices.find((d) => d.name === "照明C")?.last).toBeNull();
    expect(res.devices.find((d) => d.name === "冷暖房N")).toMatchObject({ last: { label: "暖房 22℃" }, aircon: { temperature: 22, mode: "heat", fan: "low" } });
    const outcome = outcomeOf(items.map(([name]) => ({ id: res.devices.find((d) => d.name === name)!.id, command: { action: "on" as const } })), res);
    expect(outcome.lines.map((l) => l.text)).toEqual([expect.stringContaining("3台に送りました"), "照明C: ハブがオフラインです(171)"]);
    expect(outcome.again).toMatchObject([{ label: "失敗した分を送り直す", items: [{}] }]);
  });

  it("赤外線の照明は、少し前に「つける」を送っていたら、確かめるまで送らない。消したあとと電球には送る", async () => {
    const { calls, db, send } = await ready();
    const status = async (items: [string, unknown][], repeat?: boolean) => (await send(items, repeat)).results.map((r) => r.status);
    expect(await status([["照明C", on]])).toEqual(["sent"]);
    expect(await status([["照明C", { action: "brightnessUp" }]])).toEqual(["sent"]);
    expect(await status([["照明C", on], ["リビングA", on]])).toEqual(["skipped", "sent"]);
    expect(await status([["リビングA", on]])).toEqual(["sent"]);
    expect(await status([["照明C", on]], true)).toEqual(["sent"]);
    expect(await status([["照明C", { action: "off" }]])).toEqual(["sent"]);
    expect(await status([["照明C", on]])).toEqual(["sent"]);
    // 本物のリモコンで消すこともあるので、半日たったら忘れる
    await db.prepare("UPDATE kaden_devices SET last_at = ? WHERE name = '照明C'").bind(new Date(Date.now() - 13 * 3600_000).toISOString()).run();
    expect(await status([["照明C", on]])).toEqual(["sent"]);
    expect(calls).toHaveLength(8);
  });

  it("返事が無くても送り直さない。おかしな操作が1つでもあれば、何も送らない", async () => {
    const { calls, id, db, fetcher, send } = await ready(() => {
      throw new Error("n-token timeout");
    });
    const res = await send([["リビングA", on], ["照明N", on]]);
    expect(res.results.map((r) => r.message)).toEqual([expect.stringContaining("届いていることもある"), expect.stringContaining("届いていることもある")]);
    expect(JSON.stringify(res)).not.toContain("n-token");
    expect(calls).toHaveLength(2);
    const lamp = { id: id("リビングA"), command: on };
    const bad: unknown[] = [null, { items: [] }, { items: [lamp, lamp] }, { items: [lamp, { id: 9999, command: on }] }, { items: [lamp, { id: id("照明N"), command: { action: "unlock" } }] }];
    for (const input of bad) await expect(sendAll(db, "n-token", input, fetcher)).rejects.toThrow(ControlError);
    expect(calls).toHaveLength(2);
    expect((await sendAll(db, null, { items: [{ id: id("照明N"), command: on }] }, fetcher)).results[0]!.message).toContain("未設定");
  });

  it("電球の状態は、グループなら代表だけを読む。読めなければ null", async () => {
    const { db, calls, fetcher, id } = await ready(() => reply({ statusCode: 100, body: { power: "on", brightness: 80, colorTemperature: 0 } }));
    expect(await readBulbs(db, fetcher)).toEqual({ [id("リビングA")]: { on: true, brightness: 80, colorTemperature: null } });
    expect(calls).toHaveLength(1);
    const { rooms } = await readState(db);
    await saveRooms(db, rooms.map((r) => ({ ...r, linked: false })));
    expect(await readBulbs(db, always(() => reply({ statusCode: 161 })))).toEqual({ [id("リビングA")]: null, [id("リビングB")]: null });
  });

  it("部屋を並べ替え・追加・削除できる。消した部屋の家電は「決まっていない」に戻り、案では戻らない", async () => {
    const { db } = await ready();
    const { rooms } = await readState(db);
    await saveRooms(db, [{ id: null, name: "書斎", linked: false }, ...rooms.filter((r) => r.name !== "寝室").reverse()]);
    const after = await readState(db);
    expect(after.rooms.map((r) => r.name)).toEqual(["書斎", "廊下・通路・玄関", "キッチン", "ダイニング", "洋室", "リビング"]);
    expect(after.devices.find((d) => d.name === "照明N")?.roomId).toBeNull();
  });
});
