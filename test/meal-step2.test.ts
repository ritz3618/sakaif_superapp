/** 食事記録の第一段階の手順2(食品成分表・履歴・kalori)のテスト。架空のデータと、公開されている食品成分表を使う */
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyMigrations } from "../src/core/server/db/migrate";
import { MEXT_TSV } from "../src/features/meal/server/mext-data";
import { importMextChunk, mextDisplayName, MEXT_CHUNK, parseMext, rebuildSearchKeys, runImports } from "../src/features/meal/server/mext";
import { getKaloriProduct, KaloriError, provenanceOf, searchKalori, toKaloriItem } from "../src/features/meal/server/kalori";
import {
  ensureLoginPeople,
  getFood,
  insertEntry,
  insertFood,
  listEntries,
  listHistory,
  listPeople,
  saveKaloriFood,
  searchFoods,
} from "../src/features/meal/server/repo";
import { isKaloriQuery, matchesSearch, MAX_TOKEN_CHARS, normalizeSearch, readingWords, searchGroups, searchTokens, tokenAlternatives } from "../src/features/meal/shared/search";
import type { KaloriItem } from "../src/features/meal/shared/types";
import { createFakeD1 } from "./helpers/fake-d1";

async function freshDb(): Promise<D1Database> {
  const db = createFakeD1();
  const migrations = readdirSync(new URL("../src/features/meal/migrations/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort().map((name) => ({
    id: `meal/${name}`,
    sql: readFileSync(new URL(`../src/features/meal/migrations/${name}`, import.meta.url), "utf8"),
  }));
  await applyMigrations(db, migrations);
  return db;
}

/** 架空の kalori の API キー(形だけ合わせる) */
const FAKE_KEY = `kdk_${"a".repeat(43)}`;

const kaloriItem = (id: number, extra: Partial<KaloriItem> = {}): KaloriItem => ({
  id,
  name: `テスト商品${id}`,
  shop: "テストチェーン",
  kcal: 400,
  protein: 20,
  fat: 10,
  carbs: 50,
  provenance: "estimate",
  url: `https://kalori.jp/ja/test/${id}/`,
  ...extra,
});

describe("食品成分表のデータ", () => {
  const foods = parseMext(MEXT_TSV);
  it("八訂増補2023年の全食品(2,538)が読める", () => {
    expect(foods).toHaveLength(2538);
    expect(new Set(foods.map((f) => f.code)).size).toBe(2538);
    expect(foods.every((f) => [f.kcal, f.protein, f.fat, f.carbs].every((n) => Number.isFinite(n) && n >= 0))).toBe(true);
  });
  it("公表の値のまま(精白米のめし 156kcal、たんぱく質 2.5g、脂質 0.3g、炭水化物 37.1g)", () => {
    expect(foods.find((f) => f.code === "01088")).toMatchObject({ kcal: 156, protein: 2.5, fat: 0.3, carbs: 37.1 });
  });
  it("正誤表(2026-03-27)の訂正が入っている(ばらベーコン 241kcal)", () => {
    expect(foods.find((f) => f.code === "11183")?.kcal).toBe(241);
  });
  it("画面の名前は、分類の見出しを除いて短くする", () => {
    expect(mextDisplayName("＜畜肉類＞ ぶた ［大型種肉］ もも 脂身つき 生")).toBe("ぶた 大型種肉 もも 脂身つき 生");
    expect(mextDisplayName("＜魚類＞ （まぐろ類） くろまぐろ 養殖 赤身 生")).toBe("くろまぐろ 養殖 赤身 生");
    expect(mextDisplayName("こめ ［水稲めし］ 精白米 うるち米")).toBe("こめ 水稲めし 精白米 うるち米");
    expect(mextDisplayName("こむぎ ［パン類］ 角形食パン 食パン")).toBe("こむぎ 角形食パン 食パン");
    expect(mextDisplayName("＜牛乳及び乳製品＞ （発酵乳・乳酸菌飲料） ヨーグルト 全脂無糖")).toBe("ヨーグルト 全脂無糖");
    expect(mextDisplayName("こむぎ ［即席めん類］ 中華スタイル即席カップめん 調理後全体 （添付調味料等を含むもの）")).toBe(
      "こむぎ 中華スタイル即席カップめん 調理後全体 （添付調味料等を含むもの）",
    );
  });
});

describe("食品成分表の取り込み", () => {
  it("1回に1,000行ずつ入れて、3回で終わる。終わったら何もしない", async () => {
    const db = await freshDb();
    expect(await importMextChunk(db, MEXT_TSV)).toEqual({ imported: MEXT_CHUNK, done: false });
    expect(await importMextChunk(db, MEXT_TSV)).toEqual({ imported: MEXT_CHUNK, done: false });
    expect(await importMextChunk(db, MEXT_TSV)).toEqual({ imported: 538, done: true });
    expect(await importMextChunk(db, MEXT_TSV)).toEqual({ imported: 0, done: true });
    const count = await db.prepare("SELECT COUNT(*) AS n FROM meal_foods WHERE kind = 'mext'").first<{ n: number }>();
    expect(count?.n).toBe(2538);
  });
  it("入れ直しても行は増えない(同じ食品番号は上書き)", async () => {
    const db = await freshDb();
    for (let i = 0; i < 3; i++) await importMextChunk(db, MEXT_TSV);
    await db.prepare("UPDATE meal_imports SET version = 'old'").run();
    for (let i = 0; i < 3; i++) await importMextChunk(db, MEXT_TSV);
    const count = await db.prepare("SELECT COUNT(*) AS n FROM meal_foods").first<{ n: number }>();
    expect(count?.n).toBe(2538);
  });
  it("定期実行: 終わっていなければ1回分だけ進め、終わったらデータを読み込まない", async () => {
    const db = await freshDb();
    let loads = 0;
    const load = async () => {
      loads++;
      return MEXT_TSV;
    };
    for (let i = 0; i < 5; i++) await runImports(db, load);
    expect(loads).toBe(3);
  });
  it("ふだんの言い方で探せる(ごはん・豚 もも・卵)", async () => {
    const db = await freshDb();
    for (let i = 0; i < 3; i++) await importMextChunk(db, MEXT_TSV);
    const rice = await searchFoods(db, "ごはん", 1);
    // よく食べる食品が先頭(記録がまだ無くても)
    expect(rice[0]?.name).toBe("こめ 水稲めし 精白米 うるち米");
    expect((await searchFoods(db, "鶏むね", 1)).slice(0, 2).map((f) => f.name)).toEqual([
      "にわとり 若どり・主品目 むね 皮つき 生",
      "にわとり 若どり・主品目 むね 皮なし 生",
    ]);
    expect((await searchFoods(db, "牛乳", 1))[0]?.name).toBe("普通牛乳");
    const rice100 = rice.find((f) => f.name === "こめ 水稲めし 精白米 うるち米");
    expect(rice100).toMatchObject({ kind: "mext", baseLabel: "100g", baseGrams: 100, kcal: 156 });
    expect((await searchFoods(db, "豚 もも", 1)).length).toBeGreaterThan(0);
    expect((await searchFoods(db, "豚 もも", 1)).every((f) => f.name.includes("ぶた") || f.name.includes("豚"))).toBe(true);
    expect((await searchFoods(db, "卵", 1)).map((f) => f.name)).toContain("鶏卵 全卵 生");
    // 分類の見出しでも探せる
    expect((await searchFoods(db, "畜肉類", 1)).length).toBeGreaterThan(0);
  });
  it("漢字でも、成分表のかなの名前が見つかる。その食品そのものを上に出す(2026-12-11)", async () => {
    const db = await freshDb();
    for (let i = 0; i < 3; i++) await importMextChunk(db, MEXT_TSV);
    await insertFood(db, { kind: "manual", name: "醤油ラーメン", brand: null, baseLabel: "1杯", baseGrams: null, kcal: 500, protein: 20, fat: 15, carbs: 70 }, 1);
    const names = async (q: string) => (await searchFoods(db, q, 1)).map((f) => f.name);
    // 「醤油」で調味料の醤油が先。醤油ラーメンは、醤油の仲間より後
    const soy = await names("醤油");
    expect(soy[0]).toBe("こいくちしょうゆ");
    expect(soy.indexOf("醤油ラーメン")).toBeGreaterThan(soy.indexOf("うすくちしょうゆ"));
    // かなで探しても同じ。漢字で書いた家族の食品も出る
    expect((await names("しょうゆ"))[0]).toBe("こいくちしょうゆ");
    expect(await names("しょうゆ")).toContain("醤油ラーメン");
    expect((await names("濃口醤油"))[0]).toBe("こいくちしょうゆ");
    expect((await names("味噌"))[0]).toBe("米みそ 淡色辛みそ");
    expect((await names("砂糖"))[0]).toBe("車糖 上白糖");
    expect((await names("大根"))[0]).toBe("だいこん 根 皮なし 生");
    expect((await names("鮭"))[0]).toBe("しろさけ 生");
    expect((await names("豆腐")).slice(0, 2)).toEqual(["だいず 木綿豆腐", "だいず 絹ごし豆腐"]);
    expect((await names("米"))[0]).toBe("こめ 水稲めし 精白米 うるち米");
    expect((await names("パン"))[0]).toBe("こむぎ 角形食パン 食パン");
    // 語の終わりで合うもの(醤油ラーメン は ラーメン)は、語の始まりで合うもの(ラーメンスープ)より先
    expect((await names("ラーメン"))[0]).toBe("醤油ラーメン");
  });
});

describe("検索語", () => {
  it("長い語は切る(D1 の LIKE のパターンは 50 バイトまで)", () => {
    const [token] = searchTokens("あ".repeat(40));
    expect([...token!].length).toBe(MAX_TOKEN_CHARS);
    expect(new TextEncoder().encode(`%${token}%`).length).toBeLessThanOrEqual(50);
  });
  it("かっこの違いをそろえる", () => {
    expect(normalizeSearch("こめ ［水稲めし］ 精白米")).toBe(normalizeSearch("こめ 水稲めし 精白米"));
  });
  it("言い換えは、元の語も含める", () => {
    expect(tokenAlternatives(normalizeSearch("豚"))).toEqual([[normalizeSearch("豚")], [normalizeSearch("ぶた")]]);
    expect(tokenAlternatives(normalizeSearch("鶏むね"))).toEqual([[normalizeSearch("鶏むね")], [normalizeSearch("にわとり"), normalizeSearch("むね")]]);
    expect(tokenAlternatives(normalizeSearch("プロテイン"))).toEqual([[normalizeSearch("プロテイン")]]);
  });
  it("漢字の読み: 置きかえた所で語を分ける。読みと同じ語なら漢字でも探す。言い過ぎで SQL の値の上限を超えない", () => {
    expect(readingWords(normalizeSearch("濃口醤油"))).toEqual([normalizeSearch("こいくち"), normalizeSearch("しょうゆ")]);
    expect(readingWords(normalizeSearch("醤油ラーメン"))).toEqual([normalizeSearch("しょうゆ"), normalizeSearch("ラーメン")]);
    expect(readingWords(normalizeSearch("プロテイン"))).toBeNull();
    expect(tokenAlternatives(normalizeSearch("しょうゆ"))).toContainEqual(["醤油"]);
    const groups = searchGroups("濃口醤油 鶏むね 豚バラ 玉ねぎ 大根おろし");
    expect(groups.reduce((n, alts) => n + alts.flat().length, 0)).toBeLessThanOrEqual(80);
    expect(groups.every((alts) => alts.length >= 1)).toBe(true);
  });
  it("画面の中で絞る(マイメニュー): どの語も、言い換え・読みのどれかで含む", () => {
    expect(matchesSearch("こいくちしょうゆ キッコーマン", "醤油")).toBe(true);
    expect(matchesSearch("プロテイン チョコ味", "ぷろていん ちょこ")).toBe(true);
    expect(matchesSearch("プロテイン チョコ味", "バニラ")).toBe(false);
  });
  it("kalori に送らない語(かな・英字の1文字、空、100文字を超える)", () => {
    expect(isKaloriQuery("あ")).toBe(false);
    expect(isKaloriQuery("a")).toBe(false);
    expect(isKaloriQuery("")).toBe(false);
    expect(isKaloriQuery("x".repeat(101))).toBe(false);
    expect(isKaloriQuery("麺")).toBe(true);
    expect(isKaloriQuery("おにぎり")).toBe(true);
  });
  it("作り方を変えたら、家族が入れた食品の検索用の文字列を作り直す(1回だけ)", async () => {
    const db = await freshDb();
    const id = await insertFood(db, { kind: "manual", name: "【自家製】 鶏ハム", brand: null, baseLabel: "1食", baseGrams: null, kcal: 1, protein: 1, fat: 1, carbs: 1 }, 1);
    await db.prepare("UPDATE meal_foods SET search_key = 'old' WHERE id = ?").bind(id).run();
    expect(await rebuildSearchKeys(db)).toBe(1);
    expect(await rebuildSearchKeys(db)).toBe(0);
    expect((await searchFoods(db, "自家製 鶏ハム", 1)).map((f) => f.id)).toEqual([id]);
  });
});

describe("kalori の記録と履歴(規約 第4条の2)", () => {
  async function setup() {
    const db = await freshDb();
    await ensureLoginPeople(db, [
      { id: 1, displayName: "テスト太郎", email: "taro@example.invalid" },
      { id: 2, displayName: "テスト花子", email: "hanako@example.invalid" },
    ]);
    const [a, b] = await listPeople(db);
    return { db, a: a!.id, b: b!.id };
  }

  it("記録した kalori の商品は、記録したことのある本人(ログインしている人)の検索にだけ出す", async () => {
    const { db, a } = await setup();
    const id = await saveKaloriFood(db, kaloriItem(5), 1);
    const food = (await getFood(db, id))!;
    expect(food).toMatchObject({ kind: "kalori", sourceRef: "5" });
    // 保存しただけ(記録が無い)なら出さない
    expect(await searchFoods(db, "テスト商品5", 1)).toEqual([]);
    // ログイン1が記録すると、ログイン1の検索には出る。家族のだれの分として記録しても同じ
    await insertEntry(db, { personId: a, date: "2026-12-01", slot: "lunch", time: null, ratio: 100, note: null }, food, 1);
    expect((await searchFoods(db, "テスト商品5", 1)).map((f) => f.id)).toEqual([id]);
    // ほかのログイン(2)の検索には出さない(規約 第4条の2第3項の「他の末端ユーザーへの表示」)
    expect(await searchFoods(db, "テスト商品5", 2)).toEqual([]);
  });
  it("同じ商品は1行(最新の値で上書き)。記録の写しは、記録した時点の値のまま", async () => {
    const { db, a } = await setup();
    const id1 = await saveKaloriFood(db, kaloriItem(7), 1);
    await insertEntry(db, { personId: a, date: "2026-12-01", slot: "lunch", time: null, ratio: 100, note: null }, (await getFood(db, id1))!, 1);
    const id2 = await saveKaloriFood(db, kaloriItem(7, { kcal: 450, provenance: "official" }), 1);
    expect(id2).toBe(id1);
    expect((await getFood(db, id1))?.kcal).toBe(450);
    const [entry] = await listEntries(db, a, "2026-12-01");
    expect(entry).toMatchObject({ name: "テスト商品7(テストチェーン)", base: { kcal: 400 }, kind: "kalori", provenance: "official" });
  });
  it("履歴は、その人の記録だけ(ほかの人の記録は出さない)。同じ食品は最新の1件", async () => {
    const { db, a, b } = await setup();
    const kal = (await getFood(db, await saveKaloriFood(db, kaloriItem(9), 1)))!;
    const own = (await getFood(
      db,
      await insertFood(db, { kind: "manual", name: "テスト食品", brand: null, baseLabel: "1食", baseGrams: null, kcal: 100, protein: 1, fat: 1, carbs: 1 }, 1),
    ))!;
    const entry = (personId: number, date: string, slot: "breakfast" | "lunch", ratio: number, f = own) =>
      insertEntry(db, { personId, date, slot, time: null, ratio, note: null }, f, 1);
    await entry(a, "2026-12-01", "breakfast", 50);
    await entry(a, "2026-12-03", "lunch", 150);
    await entry(b, "2026-12-04", "lunch", 100, kal);
    const historyA = await listHistory(db, a, null);
    expect(historyA.map((h) => [h.food.name, h.ratio, h.date])).toEqual([["テスト食品", 150, "2026-12-03"]]);
    // b はマイメニューの食品(手入力)をまだ食べていないので、記録したものの下に「前回なし」で出る(2026-12-19・12-26)
    expect((await listHistory(db, b, null)).map((h) => [h.food.kind, h.date])).toEqual([
      ["kalori", "2026-12-04"],
      ["manual", null],
    ]);
    expect((await listHistory(db, a, ["breakfast"])).map((h) => h.ratio)).toEqual([50]);
    expect(await listHistory(db, a, ["dinner"])).toEqual([]);
  });
});

describe("kalori の API", () => {
  it("出どころの言い方を直す", () => {
    expect(["official", "operator", "estimated", "mixed", null, "x"].map(provenanceOf)).toEqual(["official", "brand", "estimate", "mixed", null, null]);
  });
  it("url は応答のものを使い、https 以外は捨てる", () => {
    const base = { id: 1, shop: null, name: "x", nutrition: { calories: 1, protein: null, fat: 2, carbs: 3 }, source: "official" };
    expect(toKaloriItem({ ...base, url: "https://kalori.jp/ja/shops/a/" })).toMatchObject({ url: "https://kalori.jp/ja/shops/a/", protein: null });
    expect(toKaloriItem({ ...base, url: "javascript:alert(1)" })).toBeNull();
  });
  it("Bearer のキーで呼び、次のページには公開版を渡す", async () => {
    const calls: { url: string; auth: string | null }[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      calls.push({ url, auth: new Headers(init?.headers).get("Authorization") });
      return new Response(
        JSON.stringify({
          items: [{ id: 3, shop: { id: "t", name: "テスト" }, name: "テストおにぎり", nutrition: { calories: 180, protein: 4, fat: 1, carbs: 39 }, source: "estimated", url: "https://kalori.jp/ja/x/" }],
          total: 30,
          next_offset: 20,
        }),
        { headers: { "X-Catalog-Release": "r1" } },
      );
    }) as typeof fetch;
    const first = await searchKalori(FAKE_KEY, "おにぎり", { offset: 0, release: null }, fetcher);
    expect(first).toMatchObject({ total: 30, nextOffset: 20, release: "r1", items: [{ id: 3, shop: "テスト", provenance: "estimate" }] });
    await searchKalori(FAKE_KEY, "おにぎり", { offset: 20, release: "r1" }, fetcher);
    expect(calls[0]!.auth).toBe(`Bearer ${FAKE_KEY}`);
    expect(calls[0]!.url).toContain("https://catalog-api.kalori.jp/v1/search?");
    expect(new URL(calls[1]!.url).searchParams.get("release")).toBe("r1");
    expect(new URL(calls[0]!.url).searchParams.get("release")).toBeNull();
  });
  it("回数の上限(429)などは、日本語の文で返す。形の違うキーでは呼ばない", async () => {
    let called = 0;
    const fetcher = (async () => {
      called++;
      return new Response(JSON.stringify({ error: { code: "quota_exceeded", message: "x" } }), { status: 429 });
    }) as typeof fetch;
    await expect(getKaloriProduct(FAKE_KEY, 1, fetcher)).rejects.toMatchObject({ status: 429, message: expect.stringContaining("使い切りました") });
    await expect(getKaloriProduct("abc", 1, fetcher)).rejects.toBeInstanceOf(KaloriError);
    expect(called).toBe(1);
  });
});
