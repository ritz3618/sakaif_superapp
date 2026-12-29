/** 家電の一覧の保存と読み出し(kaden_devices)。家電の数だけの小さな表。 */
import { isDiy, kindOf } from "../shared/commands";
import type { AirconState, KadenDevice } from "../shared/types";
import type { FoundItem } from "./found";

export type Provider = "switchbot" | "nature";

interface Row {
  id: number;
  provider: Provider;
  external_id: string;
  name: string;
  type: string;
  last_label: string | null;
  last_at: string | null;
  aircon: string | null;
}

const COLUMNS = "id, provider, external_id, name, type, last_label, last_at, aircon";

function toDevice(row: Row): KadenDevice {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    kind: kindOf(row.provider, row.type),
    diy: isDiy(row.type),
    last: row.last_label && row.last_at ? { label: row.last_label, at: row.last_at } : null,
    aircon: row.aircon ? (JSON.parse(row.aircon) as AirconState) : null,
  };
}

/** 1社分の一覧を反映する。消えた家電は、行を残して印を付ける(最後の操作や、あとで付ける部屋を失わないため) */
export async function saveDevices(db: D1Database, provider: Provider, items: readonly FoundItem[], now: Date): Promise<void> {
  const at = now.toISOString();
  const upsert = db.prepare(
    "INSERT INTO kaden_devices (provider, external_id, name, type, infrared, buttons, hub, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT (provider, external_id) DO UPDATE SET name = excluded.name, type = excluded.type, infrared = excluded.infrared, " +
      "buttons = excluded.buttons, hub = excluded.hub, seen_at = excluded.seen_at, missing_at = NULL",
  );
  await db.batch([
    ...items
      .filter((i) => i.externalId !== "")
      .map((i) => upsert.bind(provider, i.externalId, i.name, i.type, i.infrared ? 1 : 0, JSON.stringify(i.buttons), i.hub, at)),
    db.prepare("UPDATE kaden_devices SET missing_at = ? WHERE provider = ? AND seen_at < ? AND missing_at IS NULL").bind(at, provider, at),
  ]);
}

/** 今ある家電(一覧から消えたものは除く) */
export async function listDevices(db: D1Database): Promise<KadenDevice[]> {
  const rows = await db.prepare(`SELECT ${COLUMNS} FROM kaden_devices WHERE missing_at IS NULL ORDER BY name, id`).all<Row>();
  return rows.results.map(toDevice);
}

export async function findDevice(
  db: D1Database,
  id: number,
): Promise<{ device: KadenDevice; provider: Provider; externalId: string } | null> {
  const row = await db.prepare(`SELECT ${COLUMNS} FROM kaden_devices WHERE id = ? AND missing_at IS NULL`).bind(id).first<Row>();
  return row ? { device: toDevice(row), provider: row.provider, externalId: row.external_id } : null;
}

/** 受け付けられた操作を覚える。エアコンは、次に補うための設定も覚える */
export async function saveLast(db: D1Database, id: number, label: string, aircon: AirconState | null, now: Date): Promise<void> {
  await db
    .prepare("UPDATE kaden_devices SET last_label = ?, last_at = ?, aircon = COALESCE(?, aircon) WHERE id = ?")
    .bind(label, now.toISOString(), aircon ? JSON.stringify(aircon) : null, id)
    .run();
}
