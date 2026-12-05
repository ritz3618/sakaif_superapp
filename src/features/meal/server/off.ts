/**
 * Open Food Facts(OFF)のバーコード検索(手順4、引き継ぎメモ 13-14)。2026-12-05 に公式で確かめた:
 * - API の説明 https://openfoodfacts.github.io/openfoodfacts-server/api/
 *   - 商品を読むのに認証は要らないが、独自の User-Agent(「アプリ名/版 (連絡先メール)」の形)を必ず付ける。
 *   - 商品の読み取りは 1 つの IP から毎分 15 回まで。超えると IP ごと止められることがある。全体の上限を超えると 503。
 *   - 新しく作るなら v3。ただし v3.5 で栄養の形が変わり、まだ作り途中(変更履歴)。この機能は、文書がそろっている
 *     従来の形(nutriments の <栄養素>_100g・_serving)を返す v3.4 を指定して読む。
 * - 利用条件 https://world.openfoodfacts.org/terms-of-use ・ https://world.openfoodfacts.org/data
 *   - データベースは Open Database License(ODbL)、個々の値は Database Contents License、写真は CC BY-SA(写真は使わない)。
 *   - 使うときは、ライセンスを示し、Open Food Facts へのリンク(商品ページでもよい)で出典を書く。
 *   - 値は利用者が入れたもので、正確さは保証されない。医療の目的に使ってはいけない(だから保存の前に、家族が確かめて直せるようにする)。
 *   - 「API の呼び出し1回 = 利用者の実際の読み取り1回」なら本番で使ってよい。まとめて取る(スクレイピング)のは禁止。
 * 呼ぶのは、バーコードを読んで家族の食品に無かったときだけ(1回の読み取りで1回)。
 */
import type { OffBasis, OffNutrients, OffProduct } from "../shared/types";

export const OFF_BASE_URL = "https://world.openfoodfacts.org";
/** 従来の栄養の形(nutriments)を返す版。v3.5 からは形が変わる */
const OFF_API_VERSION = "v3.4";
const FIELDS = [
  "code",
  "product_name",
  "product_name_ja",
  "brands",
  "quantity",
  "product_quantity_unit",
  "serving_size",
  "serving_quantity",
  "serving_quantity_unit",
  "nutriments",
].join(",");
const MAX_NAME = 60;
const MAX_BRAND = 40;
const KJ_PER_KCAL = 4.184;

export class OffError extends Error {}

/** OFF に名乗る User-Agent。連絡先は設定画面で入れたときだけ付ける(使う人の情報を、勝手に外へ出さないため) */
export function offUserAgent(contact: string | null): string {
  const clean = contact?.replace(/[^\x20-\x7e]/g, "").replace(/[()]/g, "").trim();
  return clean ? `FamilyMealLog/1.0 (${clean})` : "FamilyMealLog/1.0";
}

export function offProductUrl(code: string): string {
  return `${OFF_BASE_URL}/product/${code}`;
}

function numberOf(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
}

function textOf(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/\s+/g, " ");
  return text ? text.slice(0, max) : null;
}

/** 小数1桁に丸める(元の値の細かすぎる端数を、入力欄に出さないため) */
function round1(value: number | null): number | null {
  return value === null ? null : Math.round(value * 10) / 10;
}

/** nutriments から、100g あたり(suffix "_100g")か1食あたり(suffix "_serving")の値を読む */
function nutrientsOf(nutriments: Record<string, unknown>, suffix: "_100g" | "_serving"): OffNutrients | null {
  const kj = numberOf(nutriments[`energy-kj${suffix}`]) ?? numberOf(nutriments[`energy${suffix}`]);
  const kcal = numberOf(nutriments[`energy-kcal${suffix}`]) ?? (kj === null ? null : kj / KJ_PER_KCAL);
  const result: OffNutrients = {
    kcal: kcal === null ? null : Math.round(kcal),
    protein: round1(numberOf(nutriments[`proteins${suffix}`])),
    fat: round1(numberOf(nutriments[`fat${suffix}`])),
    carbs: round1(numberOf(nutriments[`carbohydrates${suffix}`])),
  };
  return Object.values(result).some((v) => v !== null) ? result : null;
}

/** OFF の商品を、確かめる画面に渡す形に直す(栄養値が無い商品も返す。名前などは使えるので) */
export function toOffProduct(code: string, raw: unknown): OffProduct | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  const nutriments = p.nutriments && typeof p.nutriments === "object" ? (p.nutriments as Record<string, unknown>) : {};
  const liquid = p.product_quantity_unit === "ml";
  const per100Values = nutrientsOf(nutriments, "_100g");
  const per100: OffBasis | null = per100Values ? { label: liquid ? "100ml" : "100g", grams: liquid ? null : 100, nutrients: per100Values } : null;
  const servingValues = nutrientsOf(nutriments, "_serving");
  const servingGrams = p.serving_quantity_unit === "ml" ? null : numberOf(p.serving_quantity);
  const perServing: OffBasis | null = servingValues
    ? { label: "1食", grams: servingGrams !== null && servingGrams > 0 && servingGrams <= 5000 ? round1(servingGrams) : null, nutrients: servingValues }
    : null;
  const brands = textOf(p.brands, 200);
  return {
    code,
    name: textOf(p.product_name_ja, MAX_NAME) ?? textOf(p.product_name, MAX_NAME),
    brand: brands ? textOf(brands.split(",")[0], MAX_BRAND) : null,
    quantity: textOf(p.quantity, 40),
    servingSize: textOf(p.serving_size, 40),
    url: offProductUrl(code),
    per100,
    perServing,
  };
}

/**
 * バーコードで OFF の商品を1件読む。無ければ null。
 * つながらない・回数の上限・応答が読めないときは OffError(画面には理由を出し、手入力などに進めるようにする)。
 */
export async function getOffProduct(code: string, contact: string | null, fetcher: typeof fetch = fetch): Promise<OffProduct | null> {
  let response: Response;
  try {
    response = await fetcher(`${OFF_BASE_URL}/api/${OFF_API_VERSION}/product/${code}?fields=${FIELDS}`, {
      headers: { "User-Agent": offUserAgent(contact), Accept: "application/json" },
      // 食品以外(化粧品など)の商品は、別のサイトへ転送される。食品ではないので、見つからなかったことにする
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new OffError("Open Food Facts につながりませんでした");
  }
  if (response.status === 404 || (response.status >= 300 && response.status < 400)) return null;
  if (response.status === 429 || response.status === 503) {
    throw new OffError("Open Food Facts が混み合っています。少し待ってから、もう一度読み取ってください");
  }
  if (!response.ok) throw new OffError("Open Food Facts で探せませんでした");
  const body = (await response.json().catch(() => null)) as { status?: unknown; product?: unknown } | null;
  if (!body) throw new OffError("Open Food Facts の応答を読めませんでした");
  if (body.status === "failure" || !body.product) return null;
  return toOffProduct(code, body.product);
}
