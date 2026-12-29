/** 家電と部屋の保存と読み出し(kaden_devices、kaden_rooms)。どちらも家にある分だけの小さな表。 */
import { airconTemps, kindOf, lightExtras, type BuiltCommand, type CommandTarget, type NatureAircon } from "../shared/commands";
import { guessRoom } from "../shared/rooms";
import type { AirconState, KadenDevice, KadenRoom, KadenState, Provider } from "../shared/types";
import type { FoundItem } from "./found";

interface Row {
  id: number;
  provider: Provider;
  external_id: string;
  name: string;
  type: string;
  buttons: string;
  room_id: number | null;
  hidden: number;
  placed: number;
  power: "on" | "off" | null;
  last_label: string | null;
  last_at: string | null;
  aircon: string | null;
  nature_aircon: string | null;
}

/** 操作に使う家電(サーバーの中だけで使う形) */
export interface StoredDevice {
  device: KadenDevice;
  target: CommandTarget;
  externalId: string;
  /** 最後に送った電源の操作 */
  power: "on" | "off" | null;
  placed: boolean;
}

const COLUMNS =
  "id, provider, external_id, name, type, buttons, room_id, hidden, placed, power, last_label, last_at, aircon, nature_aircon";

function toStored(row: Row): StoredDevice | null {
  const kind = kindOf(row.provider, row.type);
  if (!kind) return null;
  const target: CommandTarget = {
    provider: row.provider,
    kind,
    buttons: JSON.parse(row.buttons) as string[],
    nature: row.nature_aircon ? (JSON.parse(row.nature_aircon) as NatureAircon) : null,
  };
  return {
    device: {
      id: row.id,
      name: row.name,
      kind,
      roomId: row.room_id,
      hidden: row.hidden === 1,
      last: row.last_label && row.last_at ? { label: row.last_label, at: row.last_at } : null,
      aircon: row.aircon ? (JSON.parse(row.aircon) as AirconState) : null,
      temps: airconTemps(target),
      extras: lightExtras(target),
    },
    target,
    externalId: row.external_id,
    power: row.power,
    placed: row.placed === 1,
  };
}

/** 1社分の一覧を反映する。消えた家電は、行を残して印を付ける(最後の操作や部屋を失わないため) */
export async function saveDevices(db: D1Database, provider: Provider, items: readonly FoundItem[], now: Date): Promise<void> {
  const at = now.toISOString();
  const upsert = db.prepare(
    "INSERT INTO kaden_devices (provider, external_id, name, type, infrared, buttons, hub, seen_at, nature_aircon, aircon) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT (provider, external_id) DO UPDATE SET name = excluded.name, type = excluded.type, infrared = excluded.infrared, " +
      "buttons = excluded.buttons, hub = excluded.hub, seen_at = excluded.seen_at, missing_at = NULL, " +
      "nature_aircon = excluded.nature_aircon, aircon = COALESCE(kaden_devices.aircon, excluded.aircon)",
  );
  const json = (value: unknown) => (value ? JSON.stringify(value) : null);
  await db.batch([
    ...items
      .filter((i) => i.externalId !== "")
      .map((i) =>
        upsert.bind(provider, i.externalId, i.name, i.type, i.infrared ? 1 : 0, JSON.stringify(i.buttons), i.hub, at, json(i.aircon?.range), json(i.aircon?.now)),
      ),
    db.prepare("UPDATE kaden_devices SET missing_at = ? WHERE provider = ? AND seen_at < ? AND missing_at IS NULL").bind(at, provider, at),
  ]);
}

export async function listRooms(db: D1Database): Promise<KadenRoom[]> {
  const rows = await db.prepare("SELECT id, name, linked FROM kaden_rooms ORDER BY sort, id").all<{ id: number; name: string; linked: number }>();
  return rows.results.map((r) => ({ id: r.id, name: r.name, linked: r.linked === 1 }));
}

/** 今ある、操作できる家電(一覧から消えたものは除く) */
export async function listStored(db: D1Database): Promise<StoredDevice[]> {
  const rows = await db.prepare(`SELECT ${COLUMNS} FROM kaden_devices WHERE missing_at IS NULL ORDER BY name, id`).all<Row>();
  return rows.results.map(toStored).filter((d) => d !== null);
}

/** 画面に出すもの全部。まだ部屋を決めていない家電があれば、ここで案を入れる */
export async function readState(db: D1Database): Promise<KadenState> {
  const [rooms, stored] = await Promise.all([listRooms(db), listStored(db)]);
  const fresh = stored.filter((d) => !d.placed);
  if (fresh.length > 0) {
    for (const d of fresh) d.device.roomId = guessRoom({ ...d.target, name: d.device.name }, rooms);
    // 同時に開いた画面や、設定での変更を上書きしないよう、まだ決まっていない行だけを書く
    const place = db.prepare("UPDATE kaden_devices SET room_id = ?, placed = 1 WHERE id = ? AND placed = 0");
    await db.batch(fresh.map((d) => place.bind(d.device.roomId, d.device.id)));
  }
  return {
    rooms,
    devices: stored.map((d) => d.device),
    needsRefresh: stored.some((d) => d.target.provider === "nature" && d.target.kind === "aircon" && !d.target.nature),
  };
}

/** 受け付けられた操作を覚える。電源を変えない操作では、電源の記録を変えない */
export async function saveSent(db: D1Database, sent: readonly { id: number; built: BuiltCommand; at: Date }[]): Promise<void> {
  if (sent.length === 0) return;
  const update = db.prepare("UPDATE kaden_devices SET last_label = ?, last_at = ?, power = COALESCE(?, power), aircon = COALESCE(?, aircon) WHERE id = ?");
  await db.batch(
    sent.map(({ id, built, at }) => update.bind(built.label, at.toISOString(), built.power, built.aircon ? JSON.stringify(built.aircon) : null, id)),
  );
}

export async function placeDevice(db: D1Database, id: number, roomId: number | null, hidden: boolean): Promise<boolean> {
  const done = await db.prepare("UPDATE kaden_devices SET room_id = ?, hidden = ?, placed = 1 WHERE id = ?").bind(roomId, hidden ? 1 : 0, id).run();
  return done.meta.changes > 0;
}

/** 部屋の一覧を、渡した並びに置き換える。無くなった部屋の家電は「部屋が決まっていない」に戻す */
export async function saveRooms(db: D1Database, rooms: readonly { id: number | null; name: string; linked: boolean }[]): Promise<void> {
  const kept = new Set(rooms.map((r) => r.id));
  const removed = (await listRooms(db)).filter((r) => !kept.has(r.id));
  const update = db.prepare("UPDATE kaden_rooms SET name = ?, sort = ?, linked = ? WHERE id = ?");
  const insert = db.prepare("INSERT INTO kaden_rooms (name, sort, linked) VALUES (?, ?, ?)");
  await db.batch([
    ...removed.flatMap((r) => [
      db.prepare("UPDATE kaden_devices SET room_id = NULL WHERE room_id = ?").bind(r.id),
      db.prepare("DELETE FROM kaden_rooms WHERE id = ?").bind(r.id),
    ]),
    ...rooms.map((r, i) =>
      r.id === null ? insert.bind(r.name, i + 1, r.linked ? 1 : 0) : update.bind(r.name, i + 1, r.linked ? 1 : 0, r.id),
    ),
  ]);
}
