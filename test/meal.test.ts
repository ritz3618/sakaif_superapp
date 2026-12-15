/** 食事記録の、計算と保存のテスト(架空のデータ。引き継ぎメモ 13 節) */
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyMigrations } from "../src/core/server/db/migrate";
import {
  carbsFromRemainder,
  pfcAchievement,
  pfcBalance,
  proteinAchievement,
  proteinFromWeight,
  rangeAchievement,
  scale,
  slotsFor,
  sumEntries,
} from "../src/features/meal/shared/nutrition";
import { escapeLike, normalizeSearch, searchTokens } from "../src/features/meal/shared/search";
import {
  deletePerson,
  ensureLoginPeople,
  getEntry,
  getFood,
  goalOn,
  insertEntry,
  insertFood,
  insertPerson,
  listEntries,
  listPeople,
  saveGoal,
  searchFoods,
  updateEntry,
  updateFood,
} from "../src/features/meal/server/repo";
import type { Goal } from "../src/features/meal/shared/types";
import { createFakeD1 } from "./helpers/fake-d1";

const base = { kcal: 120, protein: 24, fat: 1.5, carbs: 3 };

describe("量と合計", () => {
  it("食べた量(%)をかける", () => {
    expect(scale(base, 50)).toEqual({ kcal: 60, protein: 12, fat: 0.75, carbs: 1.5 });
    expect(scale(base, 200).kcal).toBe(240);
  });
  it("記録の合計", () => {
    const total = sumEntries([
      { base, ratio: 100 },
      { base: { kcal: 300, protein: 5, fat: 10, carbs: 45 }, ratio: 25 },
    ]);
    expect(total.kcal).toBe(195);
    expect(total.protein).toBe(25.25);
  });
});

describe("達成の判定(13-5 で確定)", () => {
  it("タンパク質は目標以上で達成", () => {
    expect(proteinAchievement(144, 145)).toBe("under");
    expect(proteinAchievement(145, 145)).toBe("ok");
    expect(proteinAchievement(200, 145)).toBe("ok");
  });
  it("脂質と炭水化物は ±10% 以内で達成(境目を含む)", () => {
    expect(rangeAchievement(54, 60)).toBe("ok");
    expect(rangeAchievement(66, 60)).toBe("ok");
    expect(rangeAchievement(53.9, 60)).toBe("under");
    expect(rangeAchievement(66.1, 60)).toBe("over");
  });
  it("浮動小数の誤差で境目がずれない", () => {
    expect(rangeAchievement(198, 220)).toBe("ok");
    expect(rangeAchievement(220 * 1.1, 220)).toBe("ok");
    expect(rangeAchievement(0.7 * 100, 0.7 * 100 * 1.1)).toBe("ok");
  });
  it("3つまとめて", () => {
    expect(pfcAchievement({ kcal: 0, protein: 150, fat: 70, carbs: 100 }, { kcal: 0, protein: 145, fat: 60, carbs: 220 })).toEqual({
      protein: "ok",
      fat: "over",
      carbs: "under",
    });
  });
});

describe("PFC バランスと目標の手助け", () => {
  it("PFC それぞれのカロリーの割合", () => {
    const b = pfcBalance({ protein: 100, fat: 0, carbs: 100 })!;
    expect(b.protein).toBe(50);
    expect(b.carbs).toBe(50);
    expect(pfcBalance({ protein: 0, fat: 0, carbs: 0 })).toBeNull();
  });
  it("タンパク質 = 体重 × 倍率、炭水化物 = 残りのカロリー ÷ 4", () => {
    expect(proteinFromWeight(72.6, 2)).toBe(145);
    expect(carbsFromRemainder(2000, 145, 55)).toBe(231);
    expect(carbsFromRemainder(500, 145, 55)).toBe(0);
  });
});

describe("食事区分", () => {
  it("間食の枠は人ごとのオンオフに従う", () => {
    expect(slotsFor({ snackAm: false, snackPm: false }).map((s) => s.id)).toEqual(["breakfast", "lunch", "dinner", "snack"]);
    expect(slotsFor({ snackAm: true, snackPm: true }).map((s) => s.id)).toEqual(["breakfast", "am_snack", "lunch", "pm_snack", "dinner", "snack"]);
  });
  it("オフでも、その日に記録がある枠は出す", () => {
    expect(slotsFor({ snackAm: false, snackPm: false }, [{ slot: "pm_snack" }]).map((s) => s.id)).toContain("pm_snack");
  });
});

describe("検索用の文字列", () => {
  it("ひらがなとカタカナ、全角と半角、大文字と小文字、空白をそろえる", () => {
    expect(normalizeSearch("ぷろていん")).toBe(normalizeSearch("プロテイン"));
    expect(normalizeSearch("ＷＰＩ ﾁｮｺ")).toBe("wpiチョコ");
    expect(searchTokens("  えぞ　ちょこ ")).toEqual(["エゾ".normalize("NFKC") === "ゾ" ? "エゾ" : "エゾ", "チョコ"]);
  });
  it("LIKE の特別な文字は、そのままの文字として探す", () => {
    expect(escapeLike("100%_\\")).toBe("100\\%\\_\\\\");
  });
});

async function freshDb(): Promise<D1Database> {
  const db = createFakeD1();
  const migrations = readdirSync(new URL("../src/features/meal/migrations/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort().map((name) => ({
    id: `meal/${name}`,
    sql: readFileSync(new URL(`../src/features/meal/migrations/${name}`, import.meta.url), "utf8"),
  }));
  await applyMigrations(db, migrations);
  return db;
}

const food = (name: string, brand: string | null = null) => ({
  kind: "manual" as const,
  name,
  brand,
  baseLabel: "1食",
  baseGrams: 30,
  ...base,
});

describe("保存(テスト用の SQLite)", () => {
  it("ログインする家族の行を作り、2回目は増やさない。ログインしない人だけ消せる", async () => {
    const db = await freshDb();
    const users = [
      { id: 1, displayName: null, email: "abcdefg@example.invalid" },
      { id: 2, displayName: "家族B", email: "family-b@example.invalid" },
    ];
    await ensureLoginPeople(db, users);
    await ensureLoginPeople(db, users);
    const child = await insertPerson(db, "子");
    const people = await listPeople(db);
    expect(people.map((p) => [p.user_id, p.name])).toEqual([
      // 名前が無いときは、メールアドレスの頭4文字
      [1, "abcd"],
      [2, "家族B"],
      [null, "子"],
    ]);
    expect(await deletePerson(db, people[0]!.id)).toBe(false);
    expect(await deletePerson(db, child)).toBe(true);
    expect((await listPeople(db)).length).toBe(2);
  });

  it("食品を探す: 語をすべて含むもの。名前が語で始まるものを先に", async () => {
    const db = await freshDb();
    await insertFood(db, food("チョコ味", "エゾプロテイン"), 1);
    await insertFood(db, food("プロテインバー チョコ"), 1);
    await insertFood(db, food("ミルクティー"), 1);
    expect((await searchFoods(db, "ぷろていん ちょこ", 1)).map((f) => f.name)).toEqual(["プロテインバー チョコ", "チョコ味"]);
    expect((await searchFoods(db, "100%", 1)).length).toBe(0);
  });

  it("記録は、記録した時点の食品の値の写しを持つ(後から食品を直しても変わらない)", async () => {
    const db = await freshDb();
    const person = await insertPerson(db, "家族A");
    const foodId = await insertFood(db, food("プロテイン", "ブランドX"), 1);
    const f = (await getFood(db, foodId))!;
    const id = await insertEntry(db, { personId: person, date: "2026-12-05", slot: "breakfast", time: null, ratio: 50, note: null }, f, 1);
    await updateFood(db, foodId, { ...food("プロテイン", "ブランドX"), kcal: 999 });
    const entry = (await getEntry(db, id))!;
    expect(entry.name).toBe("プロテイン(ブランドX)");
    expect(entry.base.kcal).toBe(120);
    await updateEntry(db, id, { personId: person, date: "2026-12-06", slot: "snack", time: "15:30", ratio: 75, note: "半分より多め" }, 2);
    expect(await listEntries(db, person, "2026-12-05")).toEqual([]);
    expect((await listEntries(db, person, "2026-12-06"))[0]).toMatchObject({ slot: "snack", time: "15:30", ratio: 75, note: "半分より多め" });
  });

  it("目標は、その日に有効なもの。決める前の日は最初の目標", async () => {
    const db = await freshDb();
    const goal = (effectiveFrom: string, kcal: number): Goal => ({
      personId: 1,
      effectiveFrom,
      mode: "free",
      weight: 72.6,
      bodyFatTarget: null,
      proteinPerKg: 2,
      kcal,
      protein: 145,
      fat: 55,
      carbs: 231,
    });
    await saveGoal(db, goal("2026-12-01", 2000), 1);
    await saveGoal(db, goal("2026-12-10", 1800), 1);
    await saveGoal(db, goal("2026-12-10", 1850), 1);
    expect((await goalOn(db, 1, "2026-11-20"))?.kcal).toBe(2000);
    expect((await goalOn(db, 1, "2026-12-09"))?.kcal).toBe(2000);
    expect((await goalOn(db, 1, "2026-12-10"))?.kcal).toBe(1850);
    expect(await goalOn(db, 2, "2026-12-10")).toBeNull();
  });
});
