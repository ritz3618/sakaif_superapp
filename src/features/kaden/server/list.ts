/** 2社の家電の一覧を読み、D1 に保存する。片方が失敗しても、もう片方は返す。 */
import {
  parseDevices,
  parseRemotes,
  readDeviceLists,
  readSwitchBotCredentials,
  SwitchBotError,
  type FeatureSettings,
  type SwitchBotCredentials,
} from "../../../core/server/feature-api";
import type { KadenList } from "../shared/types";
import { withoutIds, type FoundItem, type ProviderFetch } from "./found";
import { listDevices, saveDevices } from "./repo";
import { fetchNature } from "./nature";
import { fieldNames, isRaw, roomHints, text, type Raw } from "./raw";

/** SwitchBot の一覧に、自分で登録したボタンの名前が入っていれば拾う(公式の説明には無い項目。手順2の確認用) */
function buttonNames(raw: Raw): string[] {
  return Object.entries(raw)
    .filter(([key, value]) => /button|key|command|signal/i.test(key) && Array.isArray(value))
    .flatMap(([, value]) => value as unknown[])
    .map((b) => (isRaw(b) ? text(b.name) : text(b)))
    .filter((n) => n !== "");
}

export async function fetchSwitchBot(credentials: SwitchBotCredentials, fetcher?: typeof fetch): Promise<ProviderFetch> {
  try {
    const { devices, remotes } = await readDeviceLists(credentials, fetcher);
    const extras = (raw: Raw) => ({ buttons: buttonNames(raw), roomHints: roomHints(raw), hub: null });
    const items: FoundItem[] = [
      ...devices.flatMap((raw) =>
        parseDevices([raw]).map((d) => ({
          externalId: d.deviceId,
          // 共通部分は、名前が無いと ID を名前にする。ID は画面に出さない
          name: d.deviceName === d.deviceId ? "(名前なし)" : d.deviceName,
          type: d.deviceType || "不明",
          infrared: false,
          ...extras(raw),
        })),
      ),
      ...remotes.flatMap((raw) =>
        parseRemotes([raw]).map((d) => ({ externalId: d.deviceId, name: d.deviceName, type: d.remoteType || "不明", infrared: true, ...extras(raw) })),
      ),
    ];
    return { status: "ok", items, fields: fieldNames([...devices, ...remotes]), remaining: null };
  } catch (error) {
    return { status: "error", message: error instanceof SwitchBotError ? error.message : "SwitchBot の一覧を読めませんでした" };
  }
}

export async function readKadenList(db: D1Database, settings: FeatureSettings, now: Date, fetcher?: typeof fetch): Promise<KadenList> {
  const [credentials, natureToken] = await Promise.all([readSwitchBotCredentials(db), settings.get("natureToken")]);
  const unconfigured: ProviderFetch = { status: "unconfigured" };
  const [switchbot, nature] = await Promise.all([
    credentials ? fetchSwitchBot(credentials, fetcher) : unconfigured,
    typeof natureToken === "string" && natureToken ? fetchNature(natureToken, fetcher) : unconfigured,
  ]);
  // 読めなかった会社の分は、保存してある一覧をそのまま残す
  if (switchbot.status === "ok") await saveDevices(db, "switchbot", switchbot.items, now);
  if (nature.status === "ok") await saveDevices(db, "nature", nature.items, now);
  return { devices: await listDevices(db), fetchedAt: now.toISOString(), switchbot: withoutIds(switchbot), nature: withoutIds(nature) };
}
