/**
 * ざっくり記録(2026-12-23)のテスト。成分表から写した値が本物と同じか、目安の計算、食品の作り方と出る場所。
 * 架空のデータを使い、外部には接続しない。
 */
import { describe, expect, it } from "vitest";
import { createCore } from "../src/core/server";
import type { Env } from "../src/core/server/env";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";
import { features } from "../src/features/registry";
import { featureMigrations } from "../src/features/registry.migrations";
import { featureServers } from "../src/features/registry.server";
import { MEXT_TSV } from "../src/features/meal/server/mext-data";
import {
  defaultRoughChoice,
  DRINK,
  estimateRough,
  MEXT,
  partsTotal,
  ROUGH_SCENES,
  roughName,
  SWEET,
} from "../src/features/meal/shared/rough";
import type { Food, HistoryItem, Person, RecordResult } from "../src/features/meal/shared/types";
import { createFakeD1 } from "./helpers/fake-d1";

describe("ざっくり記録の目安", () => {
  it("写した値は、成分表(八訂増補2023年)の値と同じ。献立の食品は全部写してある", () => {
    const rows = new Map(
      MEXT_TSV.trim()
        .split("\n")
        .map((line) => line.split("\t"))
        .map(([code, name, ...values]) => [code!, [name!, ...values.map(Number)]] as const),
    );
    for (const [code, value] of Object.entries(MEXT)) expect([code, value]).toEqual([code, rows.get(code)]);
    for (const part of [...ROUGH_SCENES.flatMap((s) => s.parts), DRINK, SWEET]) expect(MEXT[part.code], part.code).toBeDefined();
    expect(new Set(ROUGH_SCENES.map((s) => s.id)).size).toBe(ROUGH_SCENES.length);
  });

  it("ふつうの量・ふつうの中身は、献立の合計そのまま(例: ラーメン)", () => {
    const ramen = ROUGH_SCENES.find((s) => s.id === "ramen")!;
    const base = partsTotal(ramen.parts);
    // 中華めん 230g + スープ 60g + 焼き豚 30g + ゆで卵 25g
    expect(Math.round(base.kcal)).toBe(Math.round(133 * 2.3 + 157 * 0.6 + 166 * 0.3 + 134 * 0.25));
    expect(estimateRough(defaultRoughChoice("ramen"))).toEqual({
      kcal: Math.round(base.kcal),
      protein: Math.round(base.protein * 10) / 10,
      fat: Math.round(base.fat * 10) / 10,
      carbs: Math.round(base.carbs * 10) / 10,
    });
  });

  it("量・中身・多かったもの・お酒・甘いもので増減する", () => {
    const base = defaultRoughChoice("teishoku");
    const normal = estimateRough(base);
    const more = estimateRough({ ...base, amount: "more" });
    expect(more.protein).toBeCloseTo(normal.protein * 1.3, 0);
    expect(estimateRough({ ...base, amount: "half" }).kcal).toBeCloseTo(normal.kcal / 2, -1);
    const healthy = estimateRough({ ...base, style: "healthy" });
    const rich = estimateRough({ ...base, style: "rich" });
    expect(healthy.kcal).toBeLessThan(normal.kcal);
    expect(rich.kcal).toBeGreaterThan(normal.kcal);
    expect(rich.fat).toBeCloseTo(normal.fat * 1.4, 0);
    expect(rich.protein).toBe(normal.protein);
    const fatty = estimateRough({ ...base, richIn: ["fat"] });
    // 脂質を増やした分だけ、9 kcal/g で増える
    expect(fatty.kcal - normal.kcal).toBeCloseTo((fatty.fat - normal.fat) * 9, -1);
    // お酒1杯 = ビール 350ml(39 kcal/100g)、甘いもの1つ = ショートケーキ 100g(314 kcal)
    expect(estimateRough({ ...base, drinks: 2 }).kcal - normal.kcal).toBeCloseTo(39 * 3.5 * 2, -1);
    expect(estimateRough({ ...base, sweets: 1 }).kcal - normal.kcal).toBeCloseTo(314, -1);
    // 杯数は 0〜10 に収める
    expect(estimateRough({ ...base, drinks: -3 })).toEqual(normal);
    expect(estimateRough({ ...base, drinks: 99 })).toEqual(estimateRough({ ...base, drinks: 10 }));
    // 居酒屋は、お酒2杯から
    expect(defaultRoughChoice("izakaya").drinks).toBe(2);
  });

  it("名前に、選んだことが入る", () => {
    expect(roughName(defaultRoughChoice("ramen"))).toBe("ざっくり: ラーメン");
    expect(roughName({ ...defaultRoughChoice("izakaya"), amount: "more", style: "rich", richIn: ["protein", "fat"], sweets: 1 })).toBe(
      "ざっくり: 居酒屋(多め・こってり・たんぱく質多め・脂質多め・お酒2杯・甘いもの)",
    );
  });
});

describe("ざっくり記録の食品", () => {
  async function setup() {
    const db = createFakeD1();
    await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
    const core = createCore({ features, servers: featureServers, featureMigrations });
    const env = { DB: db, ASSETS: { fetch: async () => new Response("") }, AUTH_MODE: "dev", DEV_USER_EMAIL: "rough@example.invalid" } as unknown as Env;
    const api = async <T>(path: string, method = "GET", body?: unknown): Promise<T> => {
      const response = (await core.fetch!(
        new Request(`http://localhost/api/f/meal${path}`, {
          method,
          headers: { "Content-Type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        }) as never,
        env,
        {} as ExecutionContext,
      )) as Response;
      const json = (await response.json()) as T & { error?: string };
      if (!response.ok) throw new Error(`${response.status} ${json.error}`);
      return json;
    };
    const self = (await api<Person[]>("/people")).find((p) => p.isSelf)!;
    return { api, self };
  }

  it("同じ名前・同じ値なら同じ食品。検索・マイメニューには出ず、記録したら履歴に出る", async () => {
    const { api, self } = await setup();
    const value = { name: "ざっくり: ラーメン(多め)", kcal: 628, protein: 28.9, fat: 17.6, carbs: 97.1 };
    const food = await api<Food>("/foods/rough", "POST", value);
    expect(food).toMatchObject({ kind: "rough", baseLabel: "1食(目安)", kcal: 628 });
    expect((await api<Food>("/foods/rough", "POST", value)).id).toBe(food.id);
    expect((await api<Food>("/foods/rough", "POST", { ...value, kcal: 700 })).id).not.toBe(food.id);
    const day = await api<RecordResult>("/entries", "POST", { personId: self.id, date: "2026-12-20", slot: "dinner", foodId: food.id, ratio: 100 });
    expect(day.entries).toMatchObject([{ name: "ざっくり: ラーメン(多め)" }]);
    expect((await api<{ foods: Food[] }>(`/foods/search?q=${encodeURIComponent("ラーメン")}`)).foods.some((f) => f.kind === "rough")).toBe(false);
    const my = await api<{ foods: Food[] }>("/my");
    expect(JSON.stringify(my)).not.toContain("ざっくり");
    const history = await api<{ items: HistoryItem[] }>(`/history?person=${self.id}`);
    expect(history.items.map((h) => [h.food.id, h.date])).toContainEqual([food.id, "2026-12-20"]);
  });

  it("名前が無い・値がおかしいときは 400", async () => {
    const { api } = await setup();
    await expect(api("/foods/rough", "POST", { name: "", kcal: 500, protein: 20, fat: 10, carbs: 60 })).rejects.toThrow("400");
    await expect(api("/foods/rough", "POST", { name: "ざっくり: 寿司", kcal: -1, protein: 20, fat: 10, carbs: 60 })).rejects.toThrow("400");
    await expect(api("/foods/rough", "POST", { name: "ざっくり: 寿司", kcal: 500, protein: "たくさん", fat: 10, carbs: 60 })).rejects.toThrow("400");
  });
});
