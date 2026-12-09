/** 食事記録の第一段階の手順3(マイメニュー・レシピ・メニューグループ・家族へのコピー)のテスト。架空のデータを使う */
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyMigrations } from "../src/core/server/db/migrate";
import {
  copyEntries,
  deleteEntries,
  deleteFood,
  deleteGroup,
  ensureLoginPeople,
  getFood,
  getFoods,
  getGroup,
  getRecipe,
  insertEntries,
  insertEntry,
  insertFood,
  listEntries,
  listGroups,
  listMyFoods,
  listPeople,
  saveGroup,
  saveRecipe,
  searchFoods,
} from "../src/features/meal/server/repo";
import { gramsToRatio, ratioToGrams, recipePerServing, roundRatio } from "../src/features/meal/shared/nutrition";
import type { Food } from "../src/features/meal/shared/types";
import { createFakeD1 } from "./helpers/fake-d1";

async function setup() {
  const db = createFakeD1();
  const migrations = readdirSync(new URL("../src/features/meal/migrations/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort().map((name) => ({
    id: `meal/${name}`,
    sql: readFileSync(new URL(`../src/features/meal/migrations/${name}`, import.meta.url), "utf8"),
  }));
  await applyMigrations(db, migrations);
  await ensureLoginPeople(db, [
    { id: 1, displayName: "テスト太郎", email: "taro@example.invalid" },
    { id: 2, displayName: "テスト花子", email: "hanako@example.invalid" },
  ]);
  const [a, b] = await listPeople(db);
  const food = async (name: string, baseLabel: string, baseGrams: number | null, kcal: number, protein = 1, fat = 1, carbs = 1): Promise<Food> =>
    (await getFood(db, await insertFood(db, { kind: "manual", name, brand: null, baseLabel, baseGrams, kcal, protein, fat, carbs }, 1)))!;
  return { db, a: a!.id, b: b!.id, food };
}

describe("量のグラム入力とレシピの計算", () => {
  it("グラムと % の換算(0.1% 単位)", () => {
    expect(gramsToRatio(150, 100)).toBe(150);
    expect(gramsToRatio(35, 30)).toBe(116.7);
    expect(ratioToGrams(150, 100)).toBe(150);
    expect(ratioToGrams(100, null)).toBeNull();
    expect(roundRatio(0.2)).toBe(1);
  });
  it("レシピの1食分 = 材料の合計 ÷ 何食分。グラムは材料のグラム数がすべて分かるときだけ", () => {
    const rice = { kcal: 156, protein: 2.5, fat: 0.3, carbs: 37.1, baseGrams: 100 };
    const egg = { kcal: 142, protein: 12.2, fat: 10.2, carbs: 0.4, baseGrams: 100 };
    const r = recipePerServing(
      [
        { food: rice, ratio: 300 },
        { food: egg, ratio: 100 },
      ],
      2,
    );
    expect(r.nutrients.kcal).toBeCloseTo((156 * 3 + 142) / 2);
    expect(r.grams).toBe(200);
    expect(recipePerServing([{ food: { ...egg, baseGrams: null }, ratio: 100 }], 1).grams).toBeNull();
  });
});

describe("レシピ", () => {
  it("保存すると1食分の値の食品になり、材料を入れ替えて直せる。過去の記録は変わらない", async () => {
    const { db, a, food } = await setup();
    const rice = await food("テストごはん", "100g", 100, 150);
    const egg = await food("テストたまご", "1個", 50, 70);
    const id = await saveRecipe(db, null, { name: "テスト丼", servings: 2, items: [{ food: rice, ratio: 300 }, { food: egg, ratio: 200 }] }, 1);
    const recipe = (await getRecipe(db, id))!;
    expect(recipe.food).toMatchObject({ kind: "recipe", name: "テスト丼", baseLabel: "1食", baseGrams: 200, kcal: (450 + 140) / 2 });
    expect(recipe.servings).toBe(2);
    expect(recipe.items.map((i) => [i.food.name, i.ratio])).toEqual([
      ["テストごはん", 300],
      ["テストたまご", 200],
    ]);
    await insertEntry(db, { personId: a, date: "2026-12-01", slot: "lunch", time: null, ratio: 100, note: null }, recipe.food, 1);
    await saveRecipe(db, id, { name: "テスト丼(小)", servings: 1, items: [{ food: rice, ratio: 100 }] }, 1);
    expect((await getRecipe(db, id))!.food).toMatchObject({ name: "テスト丼(小)", kcal: 150, baseGrams: 100 });
    expect((await getRecipe(db, id))!.items).toHaveLength(1);
    expect((await listEntries(db, a, "2026-12-01"))[0]).toMatchObject({ name: "テスト丼", base: { kcal: 295 } });
    expect((await searchFoods(db, "テスト丼", 1)).map((f) => f.id)).toEqual([id]);
  });
});

describe("マイメニュー", () => {
  it("家族が作った食品を、最近使った順に。消したら出さない", async () => {
    const { db, a, food } = await setup();
    const first = await food("テストA", "1食", null, 100);
    const second = await food("テストB", "1食", null, 200);
    expect((await listMyFoods(db)).map((f) => f.name)).toEqual(["テストB", "テストA"]);
    await insertEntry(db, { personId: a, date: "2026-12-01", slot: "lunch", time: null, ratio: 100, note: null }, first, 1);
    expect((await listMyFoods(db)).map((f) => f.name)).toEqual(["テストA", "テストB"]);
    await deleteFood(db, second.id);
    expect((await listMyFoods(db)).map((f) => f.name)).toEqual(["テストA"]);
    // 消した食品も、過去の記録の出典のために読める
    expect((await getFoods(db, [second.id])).get(second.id)?.name).toBe("テストB");
  });
});

describe("メニューグループ", () => {
  it("保存・読み出し・中身の入れ替え・削除", async () => {
    const { db, food } = await setup();
    const p = await food("テストプロテイン", "1杯", 30, 120);
    const banana = await food("テストバナナ", "1本", 100, 90);
    const id = await saveGroup(db, null, { name: "トレーニング後", items: [{ food: p, ratio: 100 }, { food: banana, ratio: 50 }] }, 1);
    expect((await getGroup(db, id))!.items.map((i) => [i.food.name, i.ratio])).toEqual([
      ["テストプロテイン", 100],
      ["テストバナナ", 50],
    ]);
    await saveGroup(db, id, { name: "トレ後", items: [{ food: banana, ratio: 100 }] }, 1);
    expect(await listGroups(db)).toMatchObject([{ id, name: "トレ後", items: [{ ratio: 100 }] }]);
    await deleteGroup(db, id);
    expect(await listGroups(db)).toEqual([]);
    expect(await getGroup(db, id)).toBeNull();
  });
  it("まとめて記録すると、1品ずつの記録になる", async () => {
    const { db, a, food } = await setup();
    const p = await food("テストプロテイン", "1杯", 30, 120);
    const banana = await food("テストバナナ", "1本", 100, 90);
    const input = { personId: a, date: "2026-12-02", slot: "snack" as const, time: null, note: null };
    await insertEntries(
      db,
      [
        { input: { ...input, ratio: 100 }, food: p },
        { input: { ...input, ratio: 50 }, food: banana },
      ],
      1,
    );
    expect((await listEntries(db, a, "2026-12-02")).map((e) => [e.name, e.ratio, e.slot])).toEqual([
      ["テストプロテイン", 100, "snack"],
      ["テストバナナ", 50, "snack"],
    ]);
  });
});

describe("家族へのコピーと、まとめて削除", () => {
  it("量・区分・時刻・備考・栄養値の写しをそのまま写す。日付を渡せば、その日に", async () => {
    const { db, a, b, food } = await setup();
    const rice = await food("テストごはん", "100g", 100, 150);
    const e1 = await insertEntry(db, { personId: a, date: "2026-12-03", slot: "dinner", time: "19:00", ratio: 150, note: "テスト" }, rice, 1);
    const e2 = await insertEntry(db, { personId: a, date: "2026-12-03", slot: "dinner", time: null, ratio: 50, note: null }, rice, 1);
    expect(await copyEntries(db, [e1, e2], [b], null, 2)).toBe(2);
    expect((await listEntries(db, b, "2026-12-03")).map((e) => [e.ratio, e.slot, e.time, e.note, e.base.kcal])).toEqual([
      [150, "dinner", "19:00", "テスト", 150],
      [50, "dinner", null, null, 150],
    ]);
    expect(await copyEntries(db, [e1], [a, b], "2026-12-04", 1)).toBe(2);
    expect(await listEntries(db, a, "2026-12-04")).toHaveLength(1);
    expect(await listEntries(db, b, "2026-12-04")).toHaveLength(1);
    await deleteEntries(db, [e1, e2]);
    expect(await listEntries(db, a, "2026-12-03")).toEqual([]);
    expect(await listEntries(db, b, "2026-12-03")).toHaveLength(2);
  });
});

describe("バーコード(手順4)", () => {
  it("形をそろえる: 数字だけ・桁数・チェックデジット。UPC-A は頭に0を付けて EAN-13 と同じにする", async () => {
    const { hasValidCheckDigit, normalizeBarcode } = await import("../src/features/meal/shared/barcode");
    expect(normalizeBarcode("4901234567894")).toBe("4901234567894");
    expect(normalizeBarcode("4901-2345 67894")).toBe("4901234567894");
    expect(normalizeBarcode("4901234567890")).toBeNull();
    expect(normalizeBarcode("012345678905")).toBe("0012345678905");
    expect(normalizeBarcode("49123456")).toBe(hasValidCheckDigit("49123456") ? "49123456" : null);
    expect(normalizeBarcode("96385074")).toBe("96385074");
    expect(normalizeBarcode("12345")).toBeNull();
    expect(normalizeBarcode("abc")).toBeNull();
  });
  it("バーコードに複数の食品を結びつけられ、新しく結びつけた順に出る。消した食品は出さない", async () => {
    const { db, food } = await setup();
    const { findFoodsByBarcode, linkBarcode } = await import("../src/features/meal/server/repo");
    const a = await food("テスト商品A", "1本", 500, 200);
    const b = await food("テスト商品B", "1本", 500, 210);
    expect(await findFoodsByBarcode(db, "4901234567894")).toEqual([]);
    await linkBarcode(db, "4901234567894", a.id);
    await linkBarcode(db, "4901234567894", a.id);
    await linkBarcode(db, "4901234567894", b.id);
    expect((await findFoodsByBarcode(db, "4901234567894")).map((f) => f.name).sort()).toEqual(["テスト商品A", "テスト商品B"]);
    await deleteFood(db, a.id);
    expect((await findFoodsByBarcode(db, "4901234567894")).map((f) => f.name)).toEqual(["テスト商品B"]);
  });
});
