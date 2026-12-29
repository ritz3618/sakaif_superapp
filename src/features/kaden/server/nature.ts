/**
 * Nature Remo Cloud API の呼び出し(家電の一覧と、操作)。
 * 仕様: https://swagger.nature.global/swagger.json の /1/appliances と、その下の light・tv・aircon_settings で確認(2026-12-29)。
 * - 認証: ヘッダー Authorization: Bearer <トークン>
 * - 回数の制限: 5分で30回まで。残りは応答のヘッダー X-Rate-Limit-Remaining。超えると HTTP 429。
 * - トークンは、エラーの文やログに含めない。
 */
import { AIRCON_MODES, type NatureAircon } from "../shared/commands";
import type { AirconMode, AirconState } from "../shared/types";
import type { FoundItem, ProviderFetch } from "./found";
import { fieldNames, isRaw, roomHints, text, type Raw } from "./raw";

const APPLIANCES_URL = "https://api.nature.global/1/appliances";

/** 登録したボタン(signals)と、照明・テレビのボタン(buttons)の名前 */
function buttonNames(raw: Raw): string[] {
  const names = (list: unknown) => (Array.isArray(list) ? list.filter(isRaw).map((b) => text(b.name)) : []);
  const inner = (value: unknown) => (isRaw(value) ? names(value.buttons) : []);
  return [...new Set([...inner(raw.light), ...inner(raw.tv), ...names(raw.signals)])].filter((n) => n !== "");
}

const texts = (list: unknown) => (Array.isArray(list) ? list.filter((v): v is string => typeof v === "string") : []);

/** エアコンの選べる範囲と、Nature に残っている設定 */
function natureAircon(raw: Raw): FoundItem["aircon"] {
  const settings = isRaw(raw.settings) ? raw.settings : {};
  const range = isRaw(raw.aircon) && isRaw(raw.aircon.range) && isRaw(raw.aircon.range.modes) ? raw.aircon.range.modes : {};
  const modes: NatureAircon["modes"] = {};
  for (const [name, value] of Object.entries(range)) {
    if (isRaw(value)) modes[name] = { temp: texts(value.temp), vol: texts(value.vol), dir: texts(value.dir) };
  }
  const mode = (Object.keys(AIRCON_MODES) as AirconMode[]).find((m) => AIRCON_MODES[m].nature === settings.mode);
  const now: AirconState | null = mode && /^\d{2}$/.test(text(settings.temp)) ? { temperature: Number(settings.temp), mode, fan: "auto" } : null;
  return { range: { modes, unit: text(settings.temp_unit), dir: text(settings.dir) }, now };
}

export function natureItem(raw: Raw): FoundItem {
  const model = isRaw(raw.model) ? text(raw.model.name) : "";
  return {
    externalId: text(raw.id),
    name: text(raw.nickname) || model || "(名前なし)",
    type: text(raw.type) || "不明",
    // 赤外線だと分かっている種類だけに印を付ける(スマートメーターや鍵などには付けない)
    infrared: ["AC", "TV", "LIGHT", "IR"].includes(text(raw.type)),
    buttons: buttonNames(raw),
    roomHints: roomHints(raw),
    hub: isRaw(raw.device) ? text(raw.device.name) || null : null,
    ...(text(raw.type) === "AC" ? { aircon: natureAircon(raw) } : {}),
  };
}

function failureText(status: number): string {
  if (status === 401 || status === 403) return "Nature の認証に失敗しました(トークンが違う可能性があります)";
  if (status === 429) return "Nature の回数の上限(5分で30回)に達しました。5分ほど待ってください";
  return `Nature でエラーが起きました(${status})`;
}

export async function fetchNature(token: string, fetcher: typeof fetch = fetch): Promise<ProviderFetch> {
  const fail = (message: string): ProviderFetch => ({ status: "error", message });
  let response: Response;
  try {
    response = await fetcher(APPLIANCES_URL, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return fail("Nature に接続できませんでした");
  }
  if (!response.ok) return fail(failureText(response.status));
  // 公式の定義では、一覧が null のこともある(家電が無いとき)。読めなかったときは undefined にして区別する
  const parsed: unknown = await response.json().catch(() => undefined);
  const body = parsed === null ? [] : parsed;
  if (!Array.isArray(body)) return fail("Nature の応答を読めませんでした");
  const raw = body.filter(isRaw);
  const remaining = Number.parseInt(response.headers.get("X-Rate-Limit-Remaining") ?? "", 10);
  return { status: "ok", items: raw.map(natureItem), fields: fieldNames(raw), remaining: Number.isNaN(remaining) ? null : remaining };
}

/**
 * 家電を1つ操作する。送れなければ、画面に出す文を返す(成功は null)。
 * 成功は「Nature が受け付けた」という意味で、赤外線の家電が動いたかまでは分からない。返事が無くても、自動では送り直さない。
 */
export async function sendNature(
  token: string,
  applianceId: string,
  path: "light" | "tv" | "aircon_settings",
  params: Record<string, string>,
  fetcher: typeof fetch = fetch,
): Promise<string | null> {
  let response: Response;
  try {
    response = await fetcher(`${APPLIANCES_URL}/${encodeURIComponent(applianceId)}/${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return "Nature から返事がありませんでした。届いていることもあるので、家電を見て確かめてください";
  }
  await response.body?.cancel();
  if (response.ok) return null;
  return failureText(response.status);
}
