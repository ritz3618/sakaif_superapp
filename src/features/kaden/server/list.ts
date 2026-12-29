/** 2社の家電の一覧を読む。片方が失敗しても、もう片方は返す。一覧はまだ保存しない(実データを見て表の形を決めるため)。 */
import {
  parseDevices,
  parseRemotes,
  readDeviceLists,
  readSwitchBotCredentials,
  SwitchBotError,
  type FeatureSettings,
  type SwitchBotCredentials,
} from "../../../core/server/feature-api";
import type { KadenItem, KadenList, ProviderResult } from "../shared/types";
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

export async function fetchSwitchBot(credentials: SwitchBotCredentials, fetcher?: typeof fetch): Promise<ProviderResult> {
  try {
    const { devices, remotes } = await readDeviceLists(credentials, fetcher);
    const extras = (raw: Raw) => ({ buttons: buttonNames(raw), roomHints: roomHints(raw), hub: null });
    const items: KadenItem[] = [
      ...devices.flatMap((raw) =>
        parseDevices([raw]).map((d) => ({
          // 共通部分は、名前が無いと ID を名前にする。ID は画面に出さない
          name: d.deviceName === d.deviceId ? "(名前なし)" : d.deviceName,
          type: d.deviceType || "不明",
          infrared: false,
          ...extras(raw),
        })),
      ),
      ...remotes.flatMap((raw) =>
        parseRemotes([raw]).map((d) => ({ name: d.deviceName, type: d.remoteType || "不明", infrared: true, ...extras(raw) })),
      ),
    ];
    return { status: "ok", items, fields: fieldNames([...devices, ...remotes]), remaining: null };
  } catch (error) {
    return { status: "error", message: error instanceof SwitchBotError ? error.message : "SwitchBot の一覧を読めませんでした" };
  }
}

export async function readKadenList(db: D1Database, settings: FeatureSettings, now: Date, fetcher?: typeof fetch): Promise<KadenList> {
  const [credentials, natureToken] = await Promise.all([readSwitchBotCredentials(db), settings.get("natureToken")]);
  const unconfigured: ProviderResult = { status: "unconfigured" };
  const [switchbot, nature] = await Promise.all([
    credentials ? fetchSwitchBot(credentials, fetcher) : unconfigured,
    typeof natureToken === "string" && natureToken ? fetchNature(natureToken, fetcher) : unconfigured,
  ]);
  return { fetchedAt: now.toISOString(), switchbot, nature };
}
