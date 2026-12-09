/** 食事記録の手順4の Open Food Facts(バーコードの商品)のテスト。架空の商品とバーコードを使い、外部には接続しない */
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyMigrations } from "../src/core/server/db/migrate";
import { getOffProduct, OffError, offUserAgent, toOffProduct } from "../src/features/meal/server/off";
import { deleteFood, ensureLoginPeople, findFoodsByBarcode, linkBarcode, listMyFoods, saveOffFood, searchFoods } from "../src/features/meal/server/repo";
import { createFakeD1 } from "./helpers/fake-d1";

/** チェックデジットが正しい、架空の EAN-13 */
const CODE = "4900000000009";

async function setup() {
  const db = createFakeD1();
  const migrations = readdirSync(new URL("../src/features/meal/migrations/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort().map((name) => ({
    id: `meal/${name}`,
    sql: readFileSync(new URL(`../src/features/meal/migrations/${name}`, import.meta.url), "utf8"),
  }));
  await applyMigrations(db, migrations);
  await ensureLoginPeople(db, [{ id: 1, displayName: "テスト太郎", email: "taro@example.invalid" }]);
  return db;
}

const FAKE_PRODUCT = {
  code: CODE,
  product_name: "Test Cookies",
  product_name_ja: "テストクッキー",
  brands: "テスト製菓, Test Brand",
  quantity: "120 g",
  product_quantity_unit: "g",
  serving_size: "30 g",
  serving_quantity: "30",
  serving_quantity_unit: "g",
  nutriments: {
    "energy-kcal_100g": 500,
    proteins_100g: 6.04,
    fat_100g: 25,
    carbohydrates_100g: 62.5,
    "energy-kcal_serving": 150,
    proteins_serving: 1.8,
    fat_serving: 7.5,
    carbohydrates_serving: 18.75,
  },
};

describe("Open Food Facts の応答を読む", () => {
  it("日本語の名前・最初のブランド・100g あたりと1食あたりの値(小数1桁)", () => {
    const p = toOffProduct(CODE, FAKE_PRODUCT)!;
    expect(p).toMatchObject({
      code: CODE,
      name: "テストクッキー",
      brand: "テスト製菓",
      quantity: "120 g",
      servingSize: "30 g",
      url: `https://world.openfoodfacts.org/product/${CODE}`,
      per100: { label: "100g", grams: 100, nutrients: { kcal: 500, protein: 6, fat: 25, carbs: 62.5 } },
      perServing: { label: "1食", grams: 30, nutrients: { kcal: 150, protein: 1.8, fat: 7.5, carbs: 18.8 } },
    });
  });

  it("kcal が無ければ kJ から換算。値が無い項目は null。飲み物は 100ml(グラム数は不明)。栄養値が無くても名前は返す", () => {
    const p = toOffProduct(CODE, {
      product_name: "Test Drink",
      product_quantity_unit: "ml",
      nutriments: { "energy-kj_100g": 418.4, proteins_100g: "0.5" },
    })!;
    expect(p.name).toBe("Test Drink");
    expect(p.per100).toEqual({ label: "100ml", grams: null, nutrients: { kcal: 100, protein: 0.5, fat: null, carbs: null } });
    expect(p.perServing).toBeNull();
    expect(toOffProduct(CODE, { product_name: "名前だけ" })).toMatchObject({ name: "名前だけ", per100: null, perServing: null });
    expect(toOffProduct(CODE, null)).toBeNull();
  });

  it("User-Agent は、連絡先を入れたときだけ付ける", () => {
    expect(offUserAgent(null)).toBe("FamilyMealLog/1.0");
    expect(offUserAgent("  ")).toBe("FamilyMealLog/1.0");
    expect(offUserAgent("family@example.com")).toBe("FamilyMealLog/1.0 (family@example.com)");
  });
});

describe("Open Food Facts を呼ぶ(偽の応答)", () => {
  it("v3.4 の商品の口を、項目を絞って User-Agent 付きで呼ぶ", async () => {
    let called: { url: string; init?: RequestInit } | null = null;
    const fetcher = (async (url: string, init?: RequestInit) => {
      called = { url, init };
      return new Response(JSON.stringify({ status: "success", product: FAKE_PRODUCT }), { status: 200 });
    }) as typeof fetch;
    const p = await getOffProduct(CODE, "family@example.com", fetcher);
    expect(p?.name).toBe("テストクッキー");
    expect(called!.url).toMatch(new RegExp(`^https://world\\.openfoodfacts\\.org/api/v3\\.4/product/${CODE}\\?fields=.*nutriments`));
    expect((called!.init?.headers as Record<string, string>)["User-Agent"]).toBe("FamilyMealLog/1.0 (family@example.com)");
  });

  it("404・failure・食品以外への転送は「見つからない」。混雑(429・503)とつながらないときは OffError", async () => {
    const respond = (status: number, body: unknown = {}) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    expect(await getOffProduct(CODE, null, respond(404, { status: "failure" }))).toBeNull();
    expect(await getOffProduct(CODE, null, respond(200, { status: "failure" }))).toBeNull();
    expect(await getOffProduct(CODE, null, (async () => new Response(null, { status: 302 })) as unknown as typeof fetch)).toBeNull();
    await expect(getOffProduct(CODE, null, respond(429))).rejects.toThrow("混み合っています");
    await expect(getOffProduct(CODE, null, respond(503))).rejects.toBeInstanceOf(OffError);
    await expect(
      getOffProduct(CODE, null, (async () => {
        throw new TypeError("network");
      }) as unknown as typeof fetch),
    ).rejects.toThrow("つながりませんでした");
  });
});

describe("Open Food Facts の商品を食品として登録する", () => {
  const input = { name: "テストクッキー", brand: "テスト製菓", baseLabel: "1食", baseGrams: 30, kcal: 150, protein: 1.8, fat: 7.5, carbs: 18.8 };

  it("確かめた値で保存し、バーコードで出る。家族の検索とマイメニューにも出る", async () => {
    const db = await setup();
    const id = await saveOffFood(db, CODE, `https://world.openfoodfacts.org/product/${CODE}`, input, 1);
    await linkBarcode(db, CODE, id);
    const [food] = await findFoodsByBarcode(db, CODE);
    expect(food).toMatchObject({ id, kind: "off", sourceRef: CODE, sourceUrl: `https://world.openfoodfacts.org/product/${CODE}`, kcal: 150, baseGrams: 30 });
    expect((await searchFoods(db, "クッキー", 2)).map((f) => f.id)).toContain(id);
    expect((await listMyFoods(db)).map((f) => f.id)).toContain(id);
  });

  it("同じバーコードの商品は1つ。登録し直すと値を置きかえ、消していたら戻す", async () => {
    const db = await setup();
    const id = await saveOffFood(db, CODE, "https://world.openfoodfacts.org/product/x", input, 1);
    await deleteFood(db, id);
    const again = await saveOffFood(db, CODE, "https://world.openfoodfacts.org/product/x", { ...input, kcal: 160 }, 1);
    expect(again).toBe(id);
    await linkBarcode(db, CODE, id);
    expect((await findFoodsByBarcode(db, CODE))[0]).toMatchObject({ id, kcal: 160 });
  });
});
