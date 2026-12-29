/**
 * Nature Remo Cloud API の呼び出し(家電の一覧だけ)。
 * 仕様: https://swagger.nature.global/swagger.json の GET /1/appliances で確認(2026-12-29)。
 * - 認証: ヘッダー Authorization: Bearer <トークン>
 * - 回数の制限: 5分で30回まで。残りは応答のヘッダー X-Rate-Limit-Remaining。超えると HTTP 429。
 * - トークンは、エラーの文やログに含めない。
 */
import type { FoundItem, ProviderFetch } from "./found";
import { fieldNames, isRaw, roomHints, text, type Raw } from "./raw";

const APPLIANCES_URL = "https://api.nature.global/1/appliances";

/** 登録したボタン(signals)と、照明・テレビのボタン(buttons)の名前 */
function buttonNames(raw: Raw): string[] {
  const names = (list: unknown) => (Array.isArray(list) ? list.filter(isRaw).map((b) => text(b.name)) : []);
  const inner = (value: unknown) => (isRaw(value) ? names(value.buttons) : []);
  return [...new Set([...inner(raw.light), ...inner(raw.tv), ...names(raw.signals)])].filter((n) => n !== "");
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
  };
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
  if (response.status === 401 || response.status === 403) return fail("Nature の認証に失敗しました(トークンが違う可能性があります)");
  if (response.status === 429) return fail("Nature の回数の上限(5分で30回)に達しました。5分ほど待ってください");
  if (!response.ok) return fail(`Nature でエラーが起きました(${response.status})`);
  // 公式の定義では、一覧が null のこともある(家電が無いとき)。読めなかったときは undefined にして区別する
  const parsed: unknown = await response.json().catch(() => undefined);
  const body = parsed === null ? [] : parsed;
  if (!Array.isArray(body)) return fail("Nature の応答を読めませんでした");
  const raw = body.filter(isRaw);
  const remaining = Number.parseInt(response.headers.get("X-Rate-Limit-Remaining") ?? "", 10);
  return { status: "ok", items: raw.map(natureItem), fields: fieldNames(raw), remaining: Number.isNaN(remaining) ? null : remaining };
}
