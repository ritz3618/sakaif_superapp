/**
 * SwitchBot API v1.1 の呼び出し。複数の機能が同じ接続を使うので、共通部分に置く(2026-12-29 ユーザー決定)。
 * トークンとクライアントシークレットは、共通の設定(CORE_SETTINGS)から読む。
 * 仕様(公式: github.com/OpenWonderLabs/SwitchBotAPI の README で確認、2026-11-26)。
 * - 認証: ヘッダー Authorization = トークン、t = 13桁の時刻(ミリ秒)、nonce = 任意の文字、
 *   sign = base64(HMAC-SHA256(キー = クライアントシークレット, 文 = トークン + t + nonce))。
 * - 応答は { statusCode, message, body }。statusCode 100 が成功。トークンの誤りは HTTP 401。
 * - 1日の呼び出しは 10,000 回まで(5分おきなら 1日 約300回)。
 * - トークンとシークレットは、エラーの文やログに含めない。
 */
import { CORE_SETTINGS, NAMESPACE_CORE } from "../shared/settings";
import { bytesToBase64 } from "./encoding";
import { readSettings } from "./settings";

const BASE = "https://api.switch-bot.com/v1.1";

export interface SwitchBotCredentials {
  token: string;
  secret: string;
}

export interface SwitchBotDevice {
  deviceId: string;
  deviceName: string;
  deviceType: string;
  enableCloudService?: boolean;
  hubDeviceId?: string;
}

/** ハブに登録した赤外線の家電(infraredRemoteList) */
export interface SwitchBotRemote {
  deviceId: string;
  deviceName: string;
  remoteType: string;
}

export type SwitchBotErrorKind = "auth" | "offline" | "not_found" | "not_meter" | "network" | "server" | "format";

export class SwitchBotError extends Error {
  constructor(
    message: string,
    readonly kind: SwitchBotErrorKind,
  ) {
    super(message);
    this.name = "SwitchBotError";
  }
}

/** 署名を作る(テストで確認している) */
export async function sign(credentials: SwitchBotCredentials, t: string, nonce: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(credentials.secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(credentials.token + t + nonce));
  return bytesToBase64(new Uint8Array(mac));
}

const CREDENTIAL_DEFS = CORE_SETTINGS.filter((d) => d.key === "switchbotToken" || d.key === "switchbotSecret");

/** 共通の設定に保存した、トークンとクライアントシークレット。どちらかが未設定なら null */
export async function readSwitchBotCredentials(db: D1Database): Promise<SwitchBotCredentials | null> {
  const { switchbotToken: token, switchbotSecret: secret } = await readSettings(db, NAMESPACE_CORE, CREDENTIAL_DEFS, null);
  return typeof token === "string" && token && typeof secret === "string" && secret ? { token, secret } : null;
}

/** SwitchBot の API を1回呼び、body を返す */
export function switchBotGet<T>(credentials: SwitchBotCredentials, path: string, fetcher?: typeof fetch): Promise<T> {
  return request<T>(credentials, path, undefined, fetcher);
}

/** 機器に送る命令。登録したボタンの名前を指定するときは commandType を "customize" にする */
export interface SwitchBotCommand {
  command: string;
  parameter: string | number;
  commandType: "command" | "customize";
}

/**
 * 機器に命令を1回送る。成功は「SwitchBot が受け付けた」という意味で、赤外線の家電が動いたかまでは分からない。
 * 返事が無いときも届いていることがあるので、自動では送り直さない(電源の切り替えが2回になるため)。
 */
export async function sendSwitchBotCommand(
  credentials: SwitchBotCredentials,
  deviceId: string,
  command: SwitchBotCommand,
  fetcher?: typeof fetch,
): Promise<void> {
  await request<unknown>(credentials, `/devices/${encodeURIComponent(deviceId)}/commands`, command, fetcher);
}

async function request<T>(
  credentials: SwitchBotCredentials,
  path: string,
  payload: unknown,
  fetcher: typeof fetch = fetch,
): Promise<T> {
  const t = String(Date.now());
  const nonce = crypto.randomUUID();
  let response: Response;
  try {
    response = await fetcher(`${BASE}${path}`, {
      ...(payload === undefined ? {} : { method: "POST", body: JSON.stringify(payload) }),
      headers: {
        Authorization: credentials.token,
        t,
        nonce,
        sign: await sign(credentials, t, nonce),
        "Content-Type": "application/json; charset=utf8",
      },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new SwitchBotError("SwitchBot に接続できませんでした", "network");
  }
  if (response.status === 401 || response.status === 403) {
    throw new SwitchBotError("SwitchBot の認証に失敗しました(トークンかクライアントシークレットが違う可能性があります)", "auth");
  }
  if (response.status === 429) throw new SwitchBotError("SwitchBot の呼び出し回数の上限に達しました", "server");
  if (!response.ok) throw new SwitchBotError(`SwitchBot でエラーが起きました(${response.status})`, "server");
  let json: { statusCode?: unknown; message?: unknown; body?: unknown };
  try {
    json = (await response.json()) as typeof json;
  } catch {
    throw new SwitchBotError("SwitchBot の応答を読めませんでした", "format");
  }
  switch (json.statusCode) {
    case 100:
      return json.body as T;
    case 151:
    case 160:
      throw new SwitchBotError(`この機器では使えない命令です(${json.statusCode})`, "server");
    case 152:
      throw new SwitchBotError("機器が見つかりません(152)", "not_found");
    case 161:
      throw new SwitchBotError("機器がオフラインです(161)", "offline");
    case 171:
      throw new SwitchBotError("ハブがオフラインです(171)", "offline");
    default:
      throw new SwitchBotError(`SwitchBot でエラーが起きました(${String(json.statusCode)})`, "server");
  }
}

interface RawLists {
  deviceList?: unknown;
  infraredRemoteList?: unknown;
}

/** 一覧の応答をそのまま読む(どんな項目が返ってくるかを確かめたいとき用) */
export async function readDeviceLists(
  credentials: SwitchBotCredentials,
  fetcher: typeof fetch = fetch,
): Promise<{ devices: Record<string, unknown>[]; remotes: Record<string, unknown>[] }> {
  const body = await switchBotGet<RawLists | null>(credentials, "/devices", fetcher);
  if (!body || !Array.isArray(body.deviceList)) throw new SwitchBotError("SwitchBot の機器の一覧を読めませんでした", "format");
  const objects = (list: unknown) =>
    Array.isArray(list) ? list.filter((d): d is Record<string, unknown> => typeof d === "object" && d !== null) : [];
  return { devices: objects(body.deviceList), remotes: objects(body.infraredRemoteList) };
}

export function parseDevices(raw: readonly Record<string, unknown>[]): SwitchBotDevice[] {
  return (raw as readonly Partial<SwitchBotDevice>[])
    .filter((d) => typeof d.deviceId === "string" && typeof d.deviceType === "string")
    .map((d) => ({
      deviceId: d.deviceId!,
      deviceName: typeof d.deviceName === "string" ? d.deviceName : d.deviceId!,
      deviceType: d.deviceType!,
      enableCloudService: typeof d.enableCloudService === "boolean" ? d.enableCloudService : undefined,
      hubDeviceId: typeof d.hubDeviceId === "string" ? d.hubDeviceId : undefined,
    }));
}

export function parseRemotes(raw: readonly Record<string, unknown>[]): SwitchBotRemote[] {
  return (raw as readonly Partial<SwitchBotRemote>[])
    .filter((d) => typeof d.deviceId === "string")
    .map((d) => ({
      deviceId: d.deviceId!,
      deviceName: typeof d.deviceName === "string" ? d.deviceName : "(名前なし)",
      remoteType: typeof d.remoteType === "string" ? d.remoteType : "",
    }));
}

/** 機器の一覧(赤外線の家電は含まない) */
export async function listDevices(credentials: SwitchBotCredentials, fetcher: typeof fetch = fetch): Promise<SwitchBotDevice[]> {
  return parseDevices((await readDeviceLists(credentials, fetcher)).devices);
}
