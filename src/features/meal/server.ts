/**
 * 食事記録のサーバー側。要件は引き継ぎメモの13節。
 * 画面用の API:
 *   GET /day?date=&person=(1日の状態)
 *   POST /entries・GET /entries/:id・PATCH /entries/:id・DELETE /entries/:id(食べた記録)
 *   GET /foods/search?q=・POST /foods・GET /foods/:id・PATCH /foods/:id(食品。家族で共有。食品成分表を含む)
 *   GET /history?person=&slots=(その人の履歴。同じ食品は最新の1件)
 *   GET /kalori/search?q=&offset=&release=(kalori の外食・コンビニの検索。食品の検索のたびに画面が自動で呼ぶ。結果は保存しない)
 *   GET /goal?person=・PUT /goal(目標)
 *   GET /people・POST /people・PATCH /people/:id・DELETE /people/:id(記録する人。タブは本人が先頭)
 * 権限の差は設けない(13-2): 家族のだれの記録でも、ログインしている人が読み書きできる。
 */
import { defineFeatureServer, featureContext, jstDate, type FeatureRequestContext } from "../../core/server/feature-api";
import { isSlotId, isValidRatio, sumEntries } from "./shared/nutrition";
import { isKaloriQuery } from "./shared/search";
import type { Food, Goal, KaloriSearchResult, Nutrients, SlotId } from "./shared/types";
import { getKaloriProduct, KaloriError, KALORI_MAX_OFFSET, searchKalori } from "./server/kalori";
import { runImports } from "./server/mext";
import {
  deleteEntry,
  deletePerson,
  getEntry,
  getFood,
  getPerson,
  insertEntry,
  insertFood,
  insertPerson,
  listHistory,
  saveGoal,
  saveKaloriFood,
  searchFoods,
  updateEntry,
  updateFood,
  updatePerson,
  goalOn,
  type FoodInput,
} from "./server/repo";
import { buildDay, isDate, peopleFor } from "./server/service";

const MAX_NAME = 60;
const MAX_PERSON_NAME = 12;
const MAX_NOTE = 200;
const MAX_PEOPLE = 10;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function idParam(value: string | undefined): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/\s+/g, " ");
  return text && text.length <= max ? text : null;
}

/** 数値(範囲の外や数値でないものは null) */
function num(value: unknown, min: number, max: number): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n >= min && n <= max ? n : null;
}

async function body<T>(c: { req: { json(): Promise<unknown> } }): Promise<Partial<T>> {
  return ((await c.req.json().catch(() => null)) ?? {}) as Partial<T>;
}

/** 栄養値の入力を確かめる(カロリー 0〜5000、PFC 0〜500g) */
function nutrientsOf(input: Partial<Nutrients>): Nutrients | null {
  const kcal = num(input.kcal, 0, 5000);
  const protein = num(input.protein, 0, 500);
  const fat = num(input.fat, 0, 500);
  const carbs = num(input.carbs, 0, 500);
  return kcal === null || protein === null || fat === null || carbs === null ? null : { kcal, protein, fat, carbs };
}

interface FoodBody extends Nutrients {
  name: string;
  brand: string;
  baseLabel: string;
  baseGrams: number | null;
}

function foodInputOf(input: Partial<FoodBody>): Omit<FoodInput, "kind"> | string {
  const name = cleanText(input.name, MAX_NAME);
  if (!name) return `名前を${MAX_NAME}文字以内で入れてください`;
  const nutrients = nutrientsOf(input);
  if (!nutrients) return "カロリーと PFC を数字で入れてください";
  const baseLabel = cleanText(input.baseLabel, 20) ?? "1食";
  const baseGrams = input.baseGrams === null || input.baseGrams === undefined || (input.baseGrams as unknown) === "" ? null : num(input.baseGrams, 0.1, 5000);
  if (input.baseGrams !== null && input.baseGrams !== undefined && (input.baseGrams as unknown) !== "" && baseGrams === null) {
    return "基準量のグラム数は 0.1〜5000 で入れてください";
  }
  return { name, brand: cleanText(input.brand, 40), baseLabel, baseGrams, ...nutrients };
}

async function personOr404(ctx: FeatureRequestContext, id: unknown): Promise<number | null> {
  const personId = typeof id === "number" ? id : idParam(typeof id === "string" ? id : undefined);
  if (personId === null) return null;
  return (await getPerson(ctx.db, personId)) ? personId : null;
}

/** 使う人が設定画面で登録した kalori の API キー(無ければ null) */
async function kaloriKey(ctx: FeatureRequestContext): Promise<string | null> {
  const value = await ctx.settings.get("kaloriApiKey", ctx.user.id);
  return typeof value === "string" && value ? value : null;
}

function kaloriFailure(e: unknown): { error: string; status: 400 | 401 | 403 | 404 | 409 | 429 | 502 } {
  if (e instanceof KaloriError) {
    const status = ([400, 401, 403, 404, 409, 429] as const).find((s) => s === e.status) ?? 502;
    return { error: e.message, status };
  }
  throw e;
}

/** 食品と出典をつけた、記録の詳細 */
async function entryDetail(ctx: FeatureRequestContext, id: number) {
  const entry = await getEntry(ctx.db, id);
  if (!entry) return null;
  const food: Food | null = await getFood(ctx.db, entry.foodId, { includeDeleted: true });
  return { ...entry, food };
}

export default defineFeatureServer({
  routes(app) {
    app.get("/day", async (c) => {
      const date = c.req.query("date") ?? null;
      if (date !== null && !isDate(date)) return c.json({ error: "日付の形式が正しくありません" }, 400);
      return c.json(await buildDay(featureContext(c), date, idParam(c.req.query("person"))));
    });

    // ---- 食べた記録 ----

    app.post("/entries", async (c) => {
      const ctx = featureContext(c);
      const input = await body<{
        personId: number;
        date: string;
        slot: string;
        time: string | null;
        foodId: number;
        kaloriId: number;
        ratio: number;
        note: string;
      }>(c);
      const personId = await personOr404(ctx, input.personId);
      if (personId === null) return c.json({ error: "記録する人が見つかりません" }, 404);
      if (!isDate(input.date) || !isSlotId(input.slot)) return c.json({ error: "日付か食事区分が正しくありません" }, 400);
      const ratio = input.ratio ?? 100;
      if (!isValidRatio(ratio)) return c.json({ error: "食べた量は 1〜2000% で入れてください" }, 400);
      const time = typeof input.time === "string" && TIME_PATTERN.test(input.time) ? input.time : null;
      let food: Food | null = null;
      if (typeof input.kaloriId === "number" && Number.isInteger(input.kaloriId) && input.kaloriId > 0) {
        // kalori の商品は、記録するときに kalori から読み直して、その時点の値を記録する(画面から送られた値は使わない)
        const key = await kaloriKey(ctx);
        if (!key) return c.json({ error: "設定画面で kalori の API キーを登録してください" }, 400);
        try {
          const item = await getKaloriProduct(key, input.kaloriId);
          food = await getFood(ctx.db, await saveKaloriFood(ctx.db, item, ctx.user.id));
        } catch (e) {
          const failure = kaloriFailure(e);
          return c.json({ error: failure.error }, failure.status);
        }
      } else if (typeof input.foodId === "number") {
        food = await getFood(ctx.db, input.foodId);
      }
      if (!food) return c.json({ error: "食品が見つかりません" }, 404);
      await insertEntry(ctx.db, { personId, date: input.date, slot: input.slot, time, ratio, note: cleanText(input.note, MAX_NOTE) }, food, ctx.user.id);
      return c.json(await buildDay(ctx, input.date, personId));
    });

    app.get("/entries/:id", async (c) => {
      const id = idParam(c.req.param("id"));
      const detail = id === null ? null : await entryDetail(featureContext(c), id);
      return detail ? c.json(detail) : c.json({ error: "記録が見つかりません" }, 404);
    });

    app.patch("/entries/:id", async (c) => {
      const ctx = featureContext(c);
      const id = idParam(c.req.param("id"));
      const entry = id === null ? null : await getEntry(ctx.db, id);
      if (!entry) return c.json({ error: "記録が見つかりません" }, 404);
      const input = await body<{ date: string; slot: string; time: string | null; ratio: number; note: string | null }>(c);
      const date = input.date ?? entry.date;
      const slot = input.slot ?? entry.slot;
      const ratio = input.ratio ?? entry.ratio;
      if (!isDate(date) || !isSlotId(slot)) return c.json({ error: "日付か食事区分が正しくありません" }, 400);
      if (!isValidRatio(ratio)) return c.json({ error: "食べた量は 1〜2000% で入れてください" }, 400);
      let time = entry.time;
      if (input.time !== undefined) {
        if (input.time !== null && input.time !== "" && !TIME_PATTERN.test(input.time)) return c.json({ error: "時刻の形式が正しくありません" }, 400);
        time = input.time || null;
      }
      const note = input.note === undefined ? entry.note : cleanText(input.note, MAX_NOTE);
      await updateEntry(ctx.db, entry.id, { date, slot, time, ratio, note }, ctx.user.id);
      return c.json(await buildDay(ctx, date, entry.personId));
    });

    app.delete("/entries/:id", async (c) => {
      const ctx = featureContext(c);
      const id = idParam(c.req.param("id"));
      const entry = id === null ? null : await getEntry(ctx.db, id);
      if (!entry) return c.json({ error: "記録が見つかりません" }, 404);
      await deleteEntry(ctx.db, entry.id);
      return c.json(await buildDay(ctx, entry.date, entry.personId));
    });

    // ---- 食品 ----

    app.get("/foods/search", async (c) => {
      const q = (c.req.query("q") ?? "").trim();
      if (!q) return c.json({ foods: [] });
      const ctx = featureContext(c);
      return c.json({ foods: await searchFoods(ctx.db, q, ctx.user.id) });
    });

    app.get("/history", async (c) => {
      const ctx = featureContext(c);
      const personId = await personOr404(ctx, c.req.query("person"));
      if (personId === null) return c.json({ error: "記録する人が見つかりません" }, 404);
      const slots = (c.req.query("slots") ?? "").split(",").filter(isSlotId) as SlotId[];
      return c.json({ items: await listHistory(ctx.db, personId, slots.length > 0 ? slots : null) });
    });

    // kalori の外食・コンビニの検索。結果は保存しない(規約)。キーが無ければ configured: false を返す(画面が登録の案内を出す)
    app.get("/kalori/search", async (c) => {
      const ctx = featureContext(c);
      const q = (c.req.query("q") ?? "").trim();
      if (!isKaloriQuery(q)) return c.json({ error: "2文字以上で探してください" }, 400);
      const offset = Number(c.req.query("offset") ?? 0);
      if (!Number.isInteger(offset) || offset < 0 || offset > KALORI_MAX_OFFSET) return c.json({ error: "ページの指定が正しくありません" }, 400);
      const release = c.req.query("release") ?? null;
      const key = await kaloriKey(ctx);
      if (!key) return c.json({ configured: false } satisfies KaloriSearchResult);
      try {
        const result = await searchKalori(key, q, { offset, release: release && /^[\w.:-]{1,80}$/.test(release) ? release : null });
        c.header("Cache-Control", "no-store");
        return c.json({ configured: true, ...result } satisfies KaloriSearchResult);
      } catch (e) {
        const failure = kaloriFailure(e);
        return c.json({ error: failure.error }, failure.status);
      }
    });

    app.post("/foods", async (c) => {
      const ctx = featureContext(c);
      const input = foodInputOf(await body<FoodBody>(c));
      if (typeof input === "string") return c.json({ error: input }, 400);
      const id = await insertFood(ctx.db, { ...input, kind: "manual" }, ctx.user.id);
      return c.json(await getFood(ctx.db, id));
    });

    app.get("/foods/:id", async (c) => {
      const id = idParam(c.req.param("id"));
      const food = id === null ? null : await getFood(featureContext(c).db, id);
      return food ? c.json(food) : c.json({ error: "食品が見つかりません" }, 404);
    });

    app.patch("/foods/:id", async (c) => {
      const ctx = featureContext(c);
      const id = idParam(c.req.param("id"));
      const food = id === null ? null : await getFood(ctx.db, id);
      if (!food) return c.json({ error: "食品が見つかりません" }, 404);
      // 外部のデータ(成分表・kalori など)は直さない(出典と値を食い違わせないため)。直せるのは、家族が自分で入れた食品だけ
      if (food.kind !== "manual" && food.kind !== "photo") return c.json({ error: "この食品は直せません" }, 400);
      const input = foodInputOf(await body<FoodBody>(c));
      if (typeof input === "string") return c.json({ error: input }, 400);
      await updateFood(ctx.db, food.id, input);
      return c.json(await getFood(ctx.db, food.id));
    });

    // ---- 目標 ----

    app.get("/goal", async (c) => {
      const ctx = featureContext(c);
      const personId = await personOr404(ctx, c.req.query("person"));
      if (personId === null) return c.json({ error: "記録する人が見つかりません" }, 404);
      return c.json({ goal: await goalOn(ctx.db, personId, jstDate(new Date())) });
    });

    app.put("/goal", async (c) => {
      const ctx = featureContext(c);
      const input = await body<Goal>(c);
      const personId = await personOr404(ctx, input.personId);
      if (personId === null) return c.json({ error: "記録する人が見つかりません" }, 404);
      const nutrients = nutrientsOf(input);
      if (!nutrients || nutrients.kcal <= 0) return c.json({ error: "目標のカロリーと PFC を数字で入れてください" }, 400);
      const optional = (value: unknown, min: number, max: number) => (value === null || value === undefined || value === "" ? null : num(value, min, max));
      const goal: Goal = {
        personId,
        effectiveFrom: jstDate(new Date()),
        mode: "free",
        weight: optional(input.weight, 10, 300),
        bodyFatTarget: optional(input.bodyFatTarget, 1, 70),
        proteinPerKg: optional(input.proteinPerKg, 0.5, 4),
        ...nutrients,
      };
      await saveGoal(ctx.db, goal, ctx.user.id);
      return c.json({ goal: await goalOn(ctx.db, personId, goal.effectiveFrom) });
    });

    // ---- 記録する人 ----

    app.get("/people", async (c) => c.json(await peopleFor(featureContext(c))));

    app.post("/people", async (c) => {
      const ctx = featureContext(c);
      const { name } = await body<{ name: string }>(c);
      const clean = cleanText(name, MAX_PERSON_NAME);
      if (!clean) return c.json({ error: `名前を${MAX_PERSON_NAME}文字以内で入れてください` }, 400);
      if ((await peopleFor(ctx)).length >= MAX_PEOPLE) return c.json({ error: `記録する人は${MAX_PEOPLE}人までです` }, 400);
      await insertPerson(ctx.db, clean);
      return c.json(await peopleFor(ctx));
    });

    app.patch("/people/:id", async (c) => {
      const ctx = featureContext(c);
      const id = idParam(c.req.param("id"));
      if (id === null || !(await getPerson(ctx.db, id))) return c.json({ error: "記録する人が見つかりません" }, 404);
      const input = await body<{ name: string; snackAm: boolean; snackPm: boolean }>(c);
      let name: string | undefined;
      if (input.name !== undefined) {
        const clean = cleanText(input.name, MAX_PERSON_NAME);
        if (!clean) return c.json({ error: `名前を${MAX_PERSON_NAME}文字以内で入れてください` }, 400);
        name = clean;
      }
      const flag = (v: unknown) => (typeof v === "boolean" ? v : undefined);
      await updatePerson(ctx.db, id, { name, snackAm: flag(input.snackAm), snackPm: flag(input.snackPm) });
      return c.json(await peopleFor(ctx));
    });

    app.delete("/people/:id", async (c) => {
      const ctx = featureContext(c);
      const id = idParam(c.req.param("id"));
      if (id === null || !(await deletePerson(ctx.db, id))) {
        return c.json({ error: "消せるのは、ログインしない人(子など)だけです" }, 400);
      }
      return c.json(await peopleFor(ctx));
    });
  },

  /**
   * 定期実行(5分おき): 食品成分表を、入っていなければ1回に1,000行ずつ入れる(約2,500行なので3回で終わる)。
   * 入れ終わったら、何もしない(問い合わせ1回だけ)。データは、取り込むときだけ読み込む。
   */
  scheduled: {
    async run(ctx) {
      await runImports(ctx.db, async () => (await import("./server/mext-data")).MEXT_TSV);
    },
  },

  /** ホームのカード: 今日の自分の残りカロリー(カードの幅に収まるよう短く) */
  async homeSummary(ctx) {
    const day = await buildDay(ctx, null, null);
    const total = sumEntries(day.entries).kcal;
    const fmt = (n: number) => Math.round(n).toLocaleString("ja-JP");
    if (!day.goal) return day.entries.length > 0 ? `今日 ${fmt(total)} kcal` : null;
    const left = day.goal.kcal - total;
    return left >= 0 ? `残り ${fmt(left)} kcal` : `${fmt(-left)} kcal オーバー`;
  },
});
