/**
 * kalori の法人向け Catalog API(引き継ぎメモ 13-4・13-12)。仕様は https://console.kalori.jp/docs 、
 * 規約は https://console.kalori.jp/terms(2026-11-09.2 版)で確かめた。
 * - 呼べるのはサーバーからだけ(画面から直接は呼ばない。API キーが利用者の手元に出ないように)。
 * - API キーは、使う人ごとに設定画面で登録する(秘密の値。画面には「設定済み」としか出さない)。
 * - 検索の結果は保存しない(サーバーの共有キャッシュも禁止)。保存してよいのは、食事として記録した商品の
 *   「記録した時点の」商品 ID・名前・チェーン・栄養値・出所・ページの URL だけ(規約 第4条の2)。
 * - 表示するときは、出典が kalori であることと、返ってきた url へのリンクを添える。推定値(estimated・mixed)は推定と分かるようにする。
 */
import type { KaloriItem, Provenance } from "../shared/types";

export const KALORI_BASE_URL = "https://catalog-api.kalori.jp/v1";
/** API キーの形(kdk_ に英数字と - _ の 43 文字) */
export const KALORI_KEY_PATTERN = /^kdk_[A-Za-z0-9_-]{43}$/;
/** 1回の検索で返す件数(kalori の上限は 50) */
export const KALORI_PAGE = 20;
/** kalori の検索の offset の上限(これより深いページは取れない) */
export const KALORI_MAX_OFFSET = 200;

interface ApiProduct {
  id: number;
  shop: { id: string; name: string } | null;
  name: string;
  nutrition: { calories: number | null; protein: number | null; fat: number | null; carbs: number | null } | null;
  source: string | null;
  url: string;
}

export class KaloriError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** kalori の出どころを、この機能の言い方に直す */
export function provenanceOf(source: string | null): Provenance | null {
  switch (source) {
    case "official":
      return "official";
    case "operator":
      return "brand";
    case "estimated":
      return "estimate";
    case "mixed":
      return "mixed";
    default:
      return null;
  }
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** 応答の商品を、画面に渡す形に直す(url は応答の値をそのまま使う。ID から組み立てない) */
export function toKaloriItem(p: ApiProduct): KaloriItem | null {
  if (typeof p?.id !== "number" || typeof p.name !== "string" || typeof p.url !== "string" || !p.url.startsWith("https://")) return null;
  return {
    id: p.id,
    name: p.name,
    shop: p.shop?.name ?? null,
    kcal: num(p.nutrition?.calories),
    protein: num(p.nutrition?.protein),
    fat: num(p.nutrition?.fat),
    carbs: num(p.nutrition?.carbs),
    provenance: provenanceOf(p.source),
    url: p.url,
  };
}

/** kalori の誤りを、画面に出す文に直す */
function messageFor(status: number, code: string): string {
  if (status === 401) return "kalori の API キーが正しくないか、失効しています。設定画面で登録し直してください";
  if (status === 403) return "kalori の契約が有効ではありません(kalori の開発者コンソールで確かめてください)";
  if (status === 429) return "kalori の今日の検索の回数を使い切りました(日本時間の0時に戻ります)";
  if (code === "query_too_short") return "2文字以上で探してください";
  if (code === "catalog_release_changed") return "kalori のデータが更新されました。もう一度探してください";
  if (code === "not_found") return "kalori に、この商品が見つかりませんでした";
  if (status >= 500) return "kalori が応答しませんでした。少し待ってから試してください";
  return "kalori で探せませんでした";
}

async function call(fetcher: typeof fetch, key: string, path: string): Promise<{ body: unknown; release: string | null }> {
  if (!KALORI_KEY_PATTERN.test(key)) throw new KaloriError(401, "invalid_format", "kalori の API キーの形が違います(kdk_ で始まる文字列です)");
  let response: Response;
  try {
    response = await fetcher(`${KALORI_BASE_URL}${path}`, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new KaloriError(502, "network", "kalori につながりませんでした");
  }
  const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
  if (!response.ok) {
    const code = body?.error?.code ?? "unknown";
    throw new KaloriError(response.status, code, messageFor(response.status, code));
  }
  return { body, release: response.headers.get("X-Catalog-Release") };
}

/**
 * 商品を探す(1回で kalori の呼び出しを1回使う)。
 * 次のページは、最初のページの公開版(release)を渡す(途中でデータが更新されたら 409 になるので、先頭から探し直す)。
 */
export async function searchKalori(
  key: string,
  q: string,
  page: { offset: number; release: string | null },
  fetcher: typeof fetch = fetch,
): Promise<{ items: KaloriItem[]; total: number; nextOffset: number | null; release: string | null }> {
  const params = new URLSearchParams({ q, limit: String(KALORI_PAGE), offset: String(page.offset) });
  if (page.offset > 0 && page.release) params.set("release", page.release);
  const result = await call(fetcher, key, `/search?${params}`);
  const body = result.body as { items?: ApiProduct[]; total?: number; next_offset?: number | null };
  const items = (body.items ?? []).map(toKaloriItem).filter((i): i is KaloriItem => i !== null);
  const next = typeof body.next_offset === "number" && body.next_offset <= KALORI_MAX_OFFSET ? body.next_offset : null;
  return { items, total: typeof body.total === "number" ? body.total : items.length, nextOffset: next, release: result.release };
}

/** 商品を1件読む(記録するとき。画面から送られた値ではなく、kalori の値を記録するため) */
export async function getKaloriProduct(key: string, id: number, fetcher: typeof fetch = fetch): Promise<KaloriItem> {
  const item = toKaloriItem((await call(fetcher, key, `/products/${id}`)).body as ApiProduct);
  if (!item) throw new KaloriError(502, "bad_response", "kalori の応答を読めませんでした");
  return item;
}
