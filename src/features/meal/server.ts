/**
 * 食事記録のサーバー側。要件は引き継ぎメモの13節。
 * 画面用の API:
 *   GET /day?date=&person=(1日の状態)
 *   POST /entries・GET /entries/:id・PATCH /entries/:id・DELETE /entries/:id(食べた記録)
 *   GET /foods/search?q=・POST /foods・GET /foods/:id・PATCH /foods/:id(食品。家族で共有。食品成分表を含む)
 *   GET /history?person=&slots=&q=(その人の履歴。同じ食品は最新の1件。q で名前を絞る)
 *   GET /kalori/search?q=&offset=&release=(kalori の外食・コンビニの検索。食品の検索のたびに画面が自動で呼ぶ。結果は保存しない)
 *   GET /goal?person=・PUT /goal(目標)
 *   GET /people・POST /people・PATCH /people/:id・DELETE /people/:id(記録する人。タブは本人が先頭)
 *   手順3(13-13):
 *   POST /entries/batch(メニューグループなど、何品かをまとめて記録)・POST /entries/copy(家族へのコピー)・POST /entries/move(まとめて食べた人を変更)・POST /entries/delete(まとめて削除)
 *   GET /my(マイメニューのタブ: 家族が作った食品とメニューグループ)・DELETE /foods/:id・POST /foods/kalori(kalori の商品を食品にする)
 *   GET /recipes/:id・POST /recipes・PUT /recipes/:id(レシピ)・GET /groups/:id・POST /groups・PUT /groups/:id・DELETE /groups/:id
 *   手順4(13-14): GET /barcode/:code(バーコードの食品)・POST /barcodes(バーコードと食品を結びつける)。
 *   POST /entries・POST /foods・POST /foods/kalori は barcode も受け取り、選んだ食品に結びつける(次からはバーコードですぐ出る)
 *   家族の食品に無ければ、GET /barcode/:code が Open Food Facts も探す。POST /foods/off(家族が確かめた値で、OFF の商品を食品にする)
 *   家族の分をまとめて記録する(13-15): POST /entries は people([{ personId, ratio }])、POST /entries/batch は personIds も受け取る。
 *   手順5(体重): GET /weights?person=&from=&to=・POST /weights・DELETE /weights/:id(手入力と一覧)、GET /trend?person=&days=(グラフ)。
 *   GET /keys・POST /keys/:purpose・DELETE /keys/:purpose(Access の外の口の合言葉。weight = 体重のショートカット、mcp = Claude のコネクタ)
 *   GET /health・PUT /health/export-from・DELETE /health/intake(ヘルスケアとのやりとりの状態・書き始める日・取り込んだ分を消す。自分の分)
 *   DELETE /health/sent?date=(その日をヘルスケアに書いた覚えを取り消す。もう一度書けるようにする。自分の分。1日の画面の状態を返す)
 *   POST /health/sheet(スプレッドシートの食事の記録を貼り付けて取り込む。1日の合計と筋トレの日。自分の分)
 *   手順6: PUT /goal は mode(free / pro)と template(プロモードのテンプレート)も受け取る。
 * Access の外の口(/api/open/<機能ID>/。合言葉を Authorization: Bearer で送る):
 *   POST /weights(iPhone のショートカットが、ヘルスケアの体重を送る)
 *   POST /activity?type=steps|distance|active(同じく、歩数・歩行の距離・アクティブエネルギーの1日の合計を送る。合言葉は体重と同じ)
 *   POST /intake?type=kcal|protein|fat|carbs(ヘルスケアの食事のデータの1日の合計を取り込む。カロミルなどが書いた分。2026-12-10)
 *   GET /health-export・POST /health-export(SABU6 の記録の1日の合計を、その日が終わって2日後に1回だけヘルスケアに書く。書いた日を送り返す)
 *   POST /mcp(Claude のコネクタ。栄養成分表示の写真から読んだ値を、家族の食品に登録する)
 * 権限の差は設けない(13-2): 家族のだれの記録でも、ログインしている人が読み書きできる。
 */
import { messages } from "./messages";
import { runMealReminder } from "./server/reminder";
import { defineFeatureServer, featureContext, jstDate, openFeatureContext, type FeatureRequestContext } from "../../core/server/feature-api";
import { isSlotId, isValidRatio, PORTIONS_MAX, PROTEIN_PER_KG_MAX, PROTEIN_PER_KG_MIN, SERVINGS_MAX, SERVINGS_MIN, sumEntries } from "./shared/nutrition";
import { normalizeBarcode } from "./shared/barcode";
import { isKaloriQuery } from "./shared/search";
import type { BarcodeResult, DayMode, RecordResult, Food, Goal, GoalMode, HealthStatus, KaloriSearchResult, Nutrients, OffLookup, PersonPortion, PortionItem, SlotId } from "./shared/types";
import { BODY_FAT_MAX, BODY_FAT_MIN, parseWeightSamples, toKg, WEIGHT_SAMPLES_MAX } from "./shared/weight";
import { isGoalTemplateId } from "./shared/goal";
import { isPfcRule } from "./shared/goal-modes";
import { CHEAT_CARBS_PER_KG_MAX, CHEAT_CARBS_PER_KG_MIN, commonGoalOn, DEFAULT_CHEAT_CARBS_PER_KG, WEEKDAY_LABELS } from "./shared/plan";
import { addDays, ageOn, DEFAULT_TDEE_PERIOD, TDEE_PERIODS } from "./shared/analysis";
import { TREND_MAX_DAYS } from "./shared/trend";
import { bodyProfileOf, buildAnalysis, buildEnergy, dayGoal } from "./server/analysis";
import { saveActivity, setExercised } from "./server/activity";
import { EXERCISE_METS_MAX, EXERCISE_METS_MIN, isExerciseMets } from "./shared/energy";
import { ACTIVITY_SAMPLES_MAX, isActivityLevel, isActivityType, parseActivitySamples, stepsGoal } from "./shared/activity";
import { accessKeyStatus, bearerKey, isKeyPurpose, issueAccessKey, revokeAccessKey, userForAccessKey } from "./server/keys";
import { handleMcpRequest } from "./server/mcp";
import {
  deleteHealthIntake,
  saveSheetImport,
  exportFromOf,
  exportSummary,
  healthIntakeSummary,
  markExported,
  pendingExport,
  pendingExportOne,
  saveHealthIntake,
  setExportFrom,
  unmarkExported,
} from "./server/health";
import { ackText, INTAKE_SAMPLES_MAX, isIntakeType, parseAck, parseIntakeSamples } from "./shared/health";
import { parseSheet, sheetSummary } from "./shared/sheet-import";
import { mealMcpTools, MCP_INSTRUCTIONS } from "./server/mcp-tools";
import { exportWeightDays, runWeightExportBackfill } from "./server/weight-export";
import { countWeights, deleteWeight, earliestRecordDate, getWeight, latestWeight, listWeights, saveWeights, trendDays } from "./server/weights";
import { getKaloriProduct, KaloriError, KALORI_MAX_OFFSET, searchKalori } from "./server/kalori";
import { runImports } from "./server/mext";
import { getOffProduct, offProductUrl, OffError } from "./server/off";
import {
  COPY_MAX,
  copyEntries,
  deleteEntries,
  moveEntries,
  deleteFood,
  deleteGroup,
  getFoods,
  getGroup,
  getRecipe,
  insertEntries,
  listGroups,
  listMyFoods,
  MY_FOOD_KINDS,
  EDITABLE_FOOD_KINDS,
  saveOffFood,
  saveGroup,
  saveRecipe,
  deleteEntry,
  deletePerson,
  findFoodsByBarcode,
  linkBarcode,
  getEntry,
  getFood,
  getPerson,
  insertFood,
  changeEntriesSlot,
  saveRoughFood,
  insertPerson,
  listHistory,
  saveGoal,
  saveKaloriFood,
  searchFoods,
  updateEntry,
  updateFood,
  updatePerson,
  goalRecords,
  resetWeekdayGoal,
  saveDayMode,
  type FoodInput,
} from "./server/repo";
import { buildDay, isDate, peopleFor } from "./server/service";
import { mealPanel } from "./server/widget";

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

/** Open Food Facts でバーコードを探す(家族の食品に無かったときだけ呼ぶ。1回の読み取りで1回) */
async function lookupOff(ctx: FeatureRequestContext, code: string): Promise<OffLookup> {
  const contact = await ctx.settings.get("offContact");
  try {
    const product = await getOffProduct(code, typeof contact === "string" ? contact : null);
    return product ? { status: "found", product } : { status: "not_found" };
  } catch (e) {
    if (e instanceof OffError) return { status: "error", error: e.message };
    throw e;
  }
}

function kaloriFailure(e: unknown): { error: string; status: 400 | 401 | 403 | 404 | 409 | 429 | 502 } {
  if (e instanceof KaloriError) {
    const status = ([400, 401, 403, 404, 409, 429] as const).find((s) => s === e.status) ?? 502;
    return { error: e.message, status };
  }
  throw e;
}

/** 正の整数の並び(重複は除く)。数が max を超えるか、整数でないものがあれば null */
function idList(value: unknown, max: number): number[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) return null;
  if (!value.every((v) => Number.isInteger(v) && (v as number) > 0)) return null;
  return [...new Set(value as number[])];
}

/**
 * まとめて記録する人と量(13-15)。people が無ければ personId の1人(量は ratio)。
 * 人は家族のだれか、重ならないこと、量は 1〜2000%。だめなら理由の文字列
 */
async function portionsForPeople(ctx: FeatureRequestContext, raw: unknown, fallback: PersonPortion | null): Promise<PersonPortion[] | string> {
  if (raw === undefined || raw === null) return fallback ? [fallback] : "記録する人を選んでください";
  const people = await peopleFor(ctx);
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > people.length) return "記録する人を選んでください";
  const result: PersonPortion[] = [];
  for (const item of raw as { personId?: unknown; ratio?: unknown }[]) {
    const personId = item?.personId;
    if (!people.some((p) => p.id === personId) || result.some((r) => r.personId === personId)) return "記録する人が見つかりません";
    if (!isValidRatio(item.ratio)) return "食べた量は 1〜2000% で入れてください";
    result.push({ personId: personId as number, ratio: item.ratio });
  }
  return result;
}

/** 1〜max 人の、家族のだれか(重複は除く)。だめなら null */
async function personIdsOf(ctx: FeatureRequestContext, raw: unknown): Promise<number[] | null> {
  const people = await peopleFor(ctx);
  const ids = idList(raw, people.length);
  return ids && ids.every((id) => people.some((p) => p.id === id)) ? ids : null;
}

/** レシピ・グループの中身の入力([{ foodId, ratio }])を、食品つきにする。だめなら理由の文字列 */
async function portionsFrom(ctx: FeatureRequestContext, raw: unknown): Promise<PortionItem[] | string> {
  if (!Array.isArray(raw) || raw.length === 0) return "1品以上入れてください";
  if (raw.length > PORTIONS_MAX) return `${PORTIONS_MAX}品までです`;
  const items = raw as { foodId?: unknown; ratio?: unknown }[];
  if (!items.every((i) => Number.isInteger(i?.foodId) && (i.foodId as number) > 0)) return "食品の指定が正しくありません";
  if (!items.every((i) => isValidRatio(i.ratio))) return "量は 1〜2000% で入れてください";
  const foods = await getFoods(
    ctx.db,
    items.map((i) => i.foodId as number),
  );
  const result: PortionItem[] = [];
  for (const i of items) {
    const food = foods.get(i.foodId as number);
    if (!food) return "食品が見つかりません";
    result.push({ food, ratio: i.ratio as number });
  }
  return result;
}

/** 入力に barcode があれば、その食品に結びつける(形が正しくなければ何もしない) */
async function linkIfBarcode(ctx: FeatureRequestContext, raw: unknown, foodId: number): Promise<void> {
  const code = typeof raw === "string" ? normalizeBarcode(raw) : null;
  if (code) await linkBarcode(ctx.db, code, foodId);
}

/** 食品と出典をつけた、記録の詳細 */
async function entryDetail(ctx: FeatureRequestContext, id: number) {
  const entry = await getEntry(ctx.db, id);
  if (!entry) return null;
  const [food, people] = await Promise.all([getFood(ctx.db, entry.foodId, { includeDeleted: true }), peopleFor(ctx)]);
  return { ...entry, food: food as Food | null, people };
}

export default defineFeatureServer({
  messages,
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
        barcode: string;
        people: unknown;
      }>(c);
      // personId は、記録のあとに返す1日の画面の人(people が無ければ、その人だけに記録する)
      const personId = await personOr404(ctx, input.personId);
      if (personId === null) return c.json({ error: "記録する人が見つかりません" }, 404);
      if (!isDate(input.date) || !isSlotId(input.slot)) return c.json({ error: "日付か食事区分が正しくありません" }, 400);
      const ratio = input.ratio ?? 100;
      if (!isValidRatio(ratio)) return c.json({ error: "食べた量は 1〜2000% で入れてください" }, 400);
      const portions = await portionsForPeople(ctx, input.people, { personId, ratio });
      if (typeof portions === "string") return c.json({ error: portions }, 400);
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
      const note = cleanText(input.note, MAX_NOTE);
      const date = input.date;
      const slot = input.slot;
      const chosen = food;
      const created = await insertEntries(
        ctx.db,
        portions.map((p) => ({ input: { personId: p.personId, date, slot, time, ratio: p.ratio, note }, food: chosen })),
        ctx.user.id,
      );
      await linkIfBarcode(ctx, input.barcode, food.id);
      // created: 作った記録(記録の画面で、もう一度押すと取り消すのに使う。2026-12-19)
      return c.json<RecordResult>({ ...(await buildDay(ctx, input.date, personId)), created });
    });

    // メニューグループなど、何品かをまとめて記録する(13-13)
    app.post("/entries/batch", async (c) => {
      const ctx = featureContext(c);
      const input = await body<{ personId: number; date: string; slot: string; items: unknown; personIds: unknown }>(c);
      const personId = await personOr404(ctx, input.personId);
      if (personId === null) return c.json({ error: "記録する人が見つかりません" }, 404);
      // 家族の分もまとめて(13-15)。量は全員同じ(あとで1品ずつ直せる)
      const personIds = input.personIds === undefined || input.personIds === null ? [personId] : await personIdsOf(ctx, input.personIds);
      if (!personIds) return c.json({ error: "記録する人を選んでください" }, 400);
      if (!isDate(input.date) || !isSlotId(input.slot)) return c.json({ error: "日付か食事区分が正しくありません" }, 400);
      const items = await portionsFrom(ctx, input.items);
      if (typeof items === "string") return c.json({ error: items }, 400);
      const slot = input.slot;
      const date = input.date;
      const created = await insertEntries(
        ctx.db,
        personIds.flatMap((who) => items.map(({ food, ratio }) => ({ input: { personId: who, date, slot, time: null, ratio, note: null }, food }))),
        ctx.user.id,
      );
      return c.json<RecordResult>({ ...(await buildDay(ctx, date, personId)), created });
    });

    // 家族へのコピー(13-3): 選んだ記録を、選んだ人に写す。量もそのまま。日付を渡さなければ元と同じ日
    app.post("/entries/copy", async (c) => {
      const ctx = featureContext(c);
      const input = await body<{ entryIds: unknown; personIds: unknown; date: string | null; slot?: unknown; time?: unknown; ratio?: unknown; note?: unknown }>(c);
      const entryIds = idList(input.entryIds, COPY_MAX);
      if (!entryIds) return c.json({ error: `コピーする記録を1〜${COPY_MAX}件選んでください` }, 400);
      const people = await peopleFor(ctx);
      const personIds = idList(input.personIds, people.length);
      if (!personIds || !personIds.every((id) => people.some((p) => p.id === id))) return c.json({ error: "コピー先の人を選んでください" }, 400);
      const date = input.date ?? null;
      if (date !== null && !isDate(date)) return c.json({ error: "日付の形式が正しくありません" }, 400);
      // 記録の詳細からのコピー(1件): 画面の食事区分・時刻・量・備考で写す(2026-12-18)
      let override: { slot: SlotId; time: string | null; ratio: number; note: string | null } | null = null;
      if (input.slot !== undefined) {
        if (entryIds.length !== 1) return c.json({ error: "値を変えて写せるのは1件だけです" }, 400);
        const time = input.time === null || input.time === "" || input.time === undefined ? null : input.time;
        if (!isSlotId(input.slot)) return c.json({ error: "食事区分が正しくありません" }, 400);
        if (time !== null && (typeof time !== "string" || !TIME_PATTERN.test(time))) return c.json({ error: "時刻の形式が正しくありません" }, 400);
        if (typeof input.ratio !== "number" || !isValidRatio(input.ratio)) return c.json({ error: "食べた量は 1〜2000% で入れてください" }, 400);
        const note = typeof input.note === "string" ? cleanText(input.note, MAX_NOTE) : null;
        override = { slot: input.slot, time: time as string | null, ratio: input.ratio, note };
      }
      return c.json({ copied: await copyEntries(ctx.db, entryIds, personIds, date, ctx.user.id, override) });
    });

    // まとめて食べた人を変える(間違えて記録した人から移す。2026-12-18)。返すのは元の人(開いていた画面)の1日
    app.post("/entries/move", async (c) => {
      const ctx = featureContext(c);
      const input = await body<{ entryIds: unknown; personId: unknown }>(c);
      const entryIds = idList(input.entryIds, COPY_MAX);
      if (!entryIds) return c.json({ error: `移す記録を1〜${COPY_MAX}件選んでください` }, 400);
      const person = typeof input.personId === "number" && Number.isInteger(input.personId) ? await getPerson(ctx.db, input.personId) : null;
      if (!person) return c.json({ error: "食べた人が見つかりません" }, 400);
      const first = await getEntry(ctx.db, entryIds[0]!);
      if (!first) return c.json({ error: "記録が見つかりません" }, 404);
      const moved = await moveEntries(ctx.db, entryIds, person.id, ctx.user.id);
      return c.json({ moved, day: await buildDay(ctx, first.date, first.personId) });
    });

    // まとめて食事区分を変える(2026-12-26)。返すのは、最初の記録の人と日の1日
    app.post("/entries/slot", async (c) => {
      const ctx = featureContext(c);
      const input = await body<{ entryIds: unknown; slot: unknown }>(c);
      const entryIds = idList(input.entryIds, COPY_MAX);
      if (!entryIds) return c.json({ error: `変える記録を1〜${COPY_MAX}件選んでください` }, 400);
      if (!isSlotId(input.slot)) return c.json({ error: "食事区分が正しくありません" }, 400);
      const first = await getEntry(ctx.db, entryIds[0]!);
      if (!first) return c.json({ error: "記録が見つかりません" }, 404);
      const changed = await changeEntriesSlot(ctx.db, entryIds, input.slot, ctx.user.id);
      return c.json({ changed, day: await buildDay(ctx, first.date, first.personId) });
    });

    app.post("/entries/delete", async (c) => {
      const ctx = featureContext(c);
      const input = await body<{ ids: unknown }>(c);
      const ids = idList(input.ids, COPY_MAX);
      if (!ids) return c.json({ error: `消す記録を1〜${COPY_MAX}件選んでください` }, 400);
      const first = await getEntry(ctx.db, ids[0]!);
      if (!first) return c.json({ error: "記録が見つかりません" }, 404);
      await deleteEntries(ctx.db, ids);
      return c.json(await buildDay(ctx, first.date, first.personId));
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
      const input = await body<{ date: string; slot: string; time: string | null; ratio: number; note: string | null; personId: number }>(c);
      const date = input.date ?? entry.date;
      // 食べた人を変える(間違えて自分に記録したときなど。2026-12-15 ユーザー要望)
      let personId = entry.personId;
      if (input.personId !== undefined && input.personId !== entry.personId) {
        const person = Number.isInteger(input.personId) ? await getPerson(ctx.db, input.personId) : null;
        if (!person) return c.json({ error: "食べた人が見つかりません" }, 400);
        personId = person.id;
      }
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
      await updateEntry(ctx.db, entry.id, { personId, date, slot, time, ratio, note }, ctx.user.id);
      return c.json(await buildDay(ctx, date, personId));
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
      // q があれば、履歴の中を名前で絞る(検索のタブと同じ決まり)
      const q = (c.req.query("q") ?? "").trim().slice(0, 100);
      return c.json({ items: await listHistory(ctx.db, personId, slots.length > 0 ? slots : null, 50, q) });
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
      const raw = await body<FoodBody & { barcode: string }>(c);
      const input = foodInputOf(raw);
      if (typeof input === "string") return c.json({ error: input }, 400);
      const id = await insertFood(ctx.db, { ...input, kind: "manual" }, ctx.user.id);
      await linkIfBarcode(ctx, raw.barcode, id);
      return c.json(await getFood(ctx.db, id));
    });

    // ざっくり記録(2026-12-23): 画面で見積もった名前と値の食品を作る(同じものなら同じ食品)。記録は、この食品で POST /entries
    app.post("/foods/rough", async (c) => {
      const ctx = featureContext(c);
      const input = await body<Partial<Nutrients & { name: string }>>(c);
      const name = cleanText(input.name, MAX_NAME);
      if (!name) return c.json({ error: `名前を${MAX_NAME}文字以内で入れてください` }, 400);
      const nutrients = nutrientsOf(input);
      if (!nutrients) return c.json({ error: "カロリーと PFC を数字で入れてください" }, 400);
      const id = await saveRoughFood(ctx.db, name, nutrients, ctx.user.id);
      return c.json(await getFood(ctx.db, id));
    });

    // ---- バーコード ----

    app.get("/barcode/:code", async (c) => {
      const code = normalizeBarcode(c.req.param("code"));
      if (!code) return c.json({ error: "バーコードの番号が正しくありません(8・12・13桁の数字)" }, 400);
      const ctx = featureContext(c);
      const foods = await findFoodsByBarcode(ctx.db, code);
      const result: BarcodeResult = { code, foods, off: foods.length === 0 ? await lookupOff(ctx, code) : null };
      return c.json(result);
    });

    // Open Food Facts の商品を、家族が確かめた(直した)値で食品にして、バーコードを結びつける
    app.post("/foods/off", async (c) => {
      const ctx = featureContext(c);
      const raw = await body<FoodBody & { code: string }>(c);
      const code = typeof raw.code === "string" ? normalizeBarcode(raw.code) : null;
      if (!code) return c.json({ error: "バーコードの番号が正しくありません" }, 400);
      const input = foodInputOf(raw);
      if (typeof input === "string") return c.json({ error: input }, 400);
      const id = await saveOffFood(ctx.db, code, offProductUrl(code), input, ctx.user.id);
      await linkBarcode(ctx.db, code, id);
      return c.json(await getFood(ctx.db, id), 201);
    });

    app.post("/barcodes", async (c) => {
      const ctx = featureContext(c);
      const input = await body<{ barcode: string; foodId: number }>(c);
      const code = typeof input.barcode === "string" ? normalizeBarcode(input.barcode) : null;
      if (!code) return c.json({ error: "バーコードの番号が正しくありません" }, 400);
      const food = Number.isInteger(input.foodId) ? await getFood(ctx.db, input.foodId as number) : null;
      if (!food) return c.json({ error: "食品が見つかりません" }, 404);
      await linkBarcode(ctx.db, code, food.id);
      return c.json({ code, foods: await findFoodsByBarcode(ctx.db, code) });
    });

    // kalori の商品を、食品として保存して返す(レシピ・メニューグループに入れるとき。記録と同じく kalori から読み直す)
    app.post("/foods/kalori", async (c) => {
      const ctx = featureContext(c);
      const { kaloriId, barcode } = await body<{ kaloriId: number; barcode: string }>(c);
      if (!Number.isInteger(kaloriId) || (kaloriId as number) <= 0) return c.json({ error: "商品の指定が正しくありません" }, 400);
      const key = await kaloriKey(ctx);
      if (!key) return c.json({ error: "設定画面で kalori の API キーを登録してください" }, 400);
      try {
        const item = await getKaloriProduct(key, kaloriId as number);
        const foodId = await saveKaloriFood(ctx.db, item, ctx.user.id);
        await linkIfBarcode(ctx, barcode, foodId);
        return c.json(await getFood(ctx.db, foodId));
      } catch (e) {
        const failure = kaloriFailure(e);
        return c.json({ error: failure.error }, failure.status);
      }
    });

    // マイメニューのタブ: 家族が作った食品と、メニューグループ
    app.get("/my", async (c) => {
      const db = featureContext(c).db;
      const [foods, groups] = await Promise.all([listMyFoods(db), listGroups(db)]);
      return c.json({ foods, groups });
    });

    // 家族が作った食品(手入力・写真・レシピ)を消す。過去の記録は残る
    app.delete("/foods/:id", async (c) => {
      const ctx = featureContext(c);
      const id = idParam(c.req.param("id"));
      const food = id === null ? null : await getFood(ctx.db, id);
      if (!food) return c.json({ error: "食品が見つかりません" }, 404);
      if (!MY_FOOD_KINDS.includes(food.kind)) return c.json({ error: "この食品は消せません" }, 400);
      await deleteFood(ctx.db, food.id);
      return c.json({ ok: true });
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
      // 外部のデータ(成分表・kalori)は直さない(出典と値を食い違わせないため)。直せるのは、家族が自分で入れた食品と、
      // 家族が値を確かめて登録した Open Food Facts の商品だけ
      if (!EDITABLE_FOOD_KINDS.includes(food.kind)) return c.json({ error: "この食品は直せません" }, 400);
      const input = foodInputOf(await body<FoodBody>(c));
      if (typeof input === "string") return c.json({ error: input }, 400);
      await updateFood(ctx.db, food.id, input);
      return c.json(await getFood(ctx.db, food.id));
    });

    // ---- レシピ(食材の組み合わせ)----

    app.get("/recipes/:id", async (c) => {
      const id = idParam(c.req.param("id"));
      const recipe = id === null ? null : await getRecipe(featureContext(c).db, id);
      return recipe ? c.json(recipe) : c.json({ error: "レシピが見つかりません" }, 404);
    });

    /** レシピを保存する。だめなら理由の文字列 */
    const saveRecipeFrom = async (ctx: FeatureRequestContext, input: Partial<{ name: string; servings: number; items: unknown }>, recipeId: number | null) => {
      const name = cleanText(input.name, MAX_NAME);
      if (!name) return `名前を${MAX_NAME}文字以内で入れてください`;
      const servings = num(input.servings, SERVINGS_MIN, SERVINGS_MAX);
      if (servings === null) return `何食分かを ${SERVINGS_MIN}〜${SERVINGS_MAX} で入れてください`;
      const items = await portionsFrom(ctx, input.items);
      if (typeof items === "string") return items;
      if (recipeId !== null && items.some((i) => i.food.id === recipeId)) return "レシピの材料に、そのレシピ自身は入れられません";
      return getRecipe(ctx.db, await saveRecipe(ctx.db, recipeId, { name, servings, items }, ctx.user.id));
    };

    app.post("/recipes", async (c) => {
      const result = await saveRecipeFrom(featureContext(c), await body(c), null);
      return typeof result === "string" ? c.json({ error: result }, 400) : c.json(result);
    });

    app.put("/recipes/:id", async (c) => {
      const ctx = featureContext(c);
      const id = idParam(c.req.param("id"));
      if (id === null || !(await getRecipe(ctx.db, id))) return c.json({ error: "レシピが見つかりません" }, 404);
      const result = await saveRecipeFrom(ctx, await body(c), id);
      return typeof result === "string" ? c.json({ error: result }, 400) : c.json(result);
    });

    // ---- メニューグループ ----

    app.get("/groups/:id", async (c) => {
      const id = idParam(c.req.param("id"));
      const group = id === null ? null : await getGroup(featureContext(c).db, id);
      return group ? c.json(group) : c.json({ error: "メニューグループが見つかりません" }, 404);
    });

    /** メニューグループを保存する。だめなら理由の文字列 */
    const saveGroupFrom = async (ctx: FeatureRequestContext, input: Partial<{ name: string; items: unknown }>, groupId: number | null) => {
      const name = cleanText(input.name, MAX_NAME);
      if (!name) return `名前を${MAX_NAME}文字以内で入れてください`;
      const items = await portionsFrom(ctx, input.items);
      if (typeof items === "string") return items;
      return getGroup(ctx.db, await saveGroup(ctx.db, groupId, { name, items }, ctx.user.id));
    };

    app.post("/groups", async (c) => {
      const result = await saveGroupFrom(featureContext(c), await body(c), null);
      return typeof result === "string" ? c.json({ error: result }, 400) : c.json(result);
    });

    app.put("/groups/:id", async (c) => {
      const ctx = featureContext(c);
      const id = idParam(c.req.param("id"));
      if (id === null || !(await getGroup(ctx.db, id))) return c.json({ error: "メニューグループが見つかりません" }, 404);
      const result = await saveGroupFrom(ctx, await body(c), id);
      return typeof result === "string" ? c.json({ error: result }, 400) : c.json(result);
    });

    app.delete("/groups/:id", async (c) => {
      const ctx = featureContext(c);
      const id = idParam(c.req.param("id"));
      if (id === null || !(await getGroup(ctx.db, id))) return c.json({ error: "メニューグループが見つかりません" }, 404);
      await deleteGroup(ctx.db, id);
      return c.json({ ok: true });
    });

    // ---- 目標 ----

    // 共通の目標と、曜日別の目標(今日の時点で有効なもの)・体のデータ
    app.get("/goal", async (c) => {
      const ctx = featureContext(c);
      const personId = await personOr404(ctx, c.req.query("person"));
      if (personId === null) return c.json({ error: "記録する人が見つかりません" }, 404);
      const today = jstDate(new Date());
      const [records, weight, person] = await Promise.all([goalRecords(ctx.db, personId), latestWeight(ctx.db, personId), getPerson(ctx.db, personId)]);
      const weekdays = WEEKDAY_LABELS.map((_, day) => {
        const found = records.filter((r) => r.weekday === day && r.effectiveFrom <= today).at(-1);
        return found && !found.inherit ? found : null;
      });
      return c.json({ goal: commonGoalOn(records, today), weekdays, latestWeight: weight, body: person ? bodyProfileOf(person) : null });
    });

    app.put("/goal", async (c) => {
      const ctx = featureContext(c);
      const input = await body<Goal>(c);
      const personId = await personOr404(ctx, input.personId);
      if (personId === null) return c.json({ error: "記録する人が見つかりません" }, 404);
      const nutrients = nutrientsOf(input);
      if (!nutrients || nutrients.kcal <= 0) return c.json({ error: "目標のカロリーと PFC を数字で入れてください" }, 400);
      const weekday = input.weekday === undefined || input.weekday === null ? -1 : Number(input.weekday);
      if (!Number.isInteger(weekday) || weekday < -1 || weekday > 6) return c.json({ error: "曜日が正しくありません" }, 400);
      const optional = (value: unknown, min: number, max: number) => (value === null || value === undefined || value === "" ? null : num(value, min, max));
      const today = jstDate(new Date());
      const mode: GoalMode = input.mode === "pro" || input.mode === "maintain" || input.mode === "diet" ? input.mode : "free";
      // 維持・ダイエットモードは共通の目標だけ(2026-12-26)。PFC の決め方が要る。ダイエットは目標体重と、今日より先の日付が要る
      const dynamic = mode === "maintain" || mode === "diet";
      if (dynamic && weekday !== -1) return c.json({ error: "維持モードとダイエットモードは、共通の目標で選んでください" }, 400);
      if (dynamic && !isPfcRule(input.pfcRule)) return c.json({ error: "PFC の決め方が正しくありません" }, 400);
      if (mode === "diet") {
        if (!isDate(input.targetDate) || input.targetDate <= today) return c.json({ error: "目標の日付は、明日以降の日を入れてください" }, 400);
        if (optional(input.targetWeight, 10, 300) === null) return c.json({ error: "ダイエットモードには目標体重が要ります" }, 400);
      }
      const goal: Goal = {
        personId,
        weekday,
        effectiveFrom: today,
        mode,
        targetDate: mode === "diet" ? (input.targetDate as string) : null,
        pfcRule: dynamic && isPfcRule(input.pfcRule) ? input.pfcRule : null,
        template: input.mode === "pro" && isGoalTemplateId(input.template) ? input.template : null,
        weight: optional(input.weight, 10, 300),
        bodyFatTarget: optional(input.bodyFatTarget, 1, 70),
        proteinPerKg: optional(input.proteinPerKg, PROTEIN_PER_KG_MIN, PROTEIN_PER_KG_MAX),
        // 目標体重は共通の目標だけが持つ(曜日別では使わない)
        targetWeight: weekday === -1 ? optional(input.targetWeight, 10, 300) : null,
        ...nutrients,
      };
      await saveGoal(ctx.db, goal, ctx.user.id);
      const saved = (await goalRecords(ctx.db, personId)).find((r) => r.weekday === weekday && r.effectiveFrom === goal.effectiveFrom) ?? null;
      return c.json({ goal: saved });
    });

    // 曜日別の目標を「共通に戻す」(今日から)
    app.delete("/goal/weekday/:day", async (c) => {
      const ctx = featureContext(c);
      const personId = await personOr404(ctx, c.req.query("person"));
      if (personId === null) return c.json({ error: "記録する人が見つかりません" }, 404);
      const day = Number(c.req.param("day"));
      if (!Number.isInteger(day) || day < 0 || day > 6) return c.json({ error: "曜日が正しくありません" }, 400);
      await resetWeekdayGoal(ctx.db, personId, day, jstDate(new Date()), ctx.user.id);
      return c.json({ ok: true });
    });

    // その日だけの目標の変更(チートデイ・切れ食い。mode が null なら元に戻す)。新しい1日の状態を返す
    app.put("/day-mode", async (c) => {
      const ctx = featureContext(c);
      const input = await body<{ personId: number; date: string; mode: string | null; carbsPerKg: unknown }>(c);
      const personId = await personOr404(ctx, input.personId);
      if (personId === null) return c.json({ error: "記録する人が見つかりません" }, 404);
      if (!isDate(input.date)) return c.json({ error: "日付の形式が正しくありません" }, 400);
      let mode: DayMode | null = null;
      if (input.mode === "free") mode = { mode: "free", carbsPerKg: null, weight: null };
      else if (input.mode === "cheat") {
        const carbsPerKg = num(input.carbsPerKg ?? DEFAULT_CHEAT_CARBS_PER_KG, CHEAT_CARBS_PER_KG_MIN, CHEAT_CARBS_PER_KG_MAX);
        if (carbsPerKg === null) return c.json({ error: `炭水化物は体重1kgあたり ${CHEAT_CARBS_PER_KG_MIN}〜${CHEAT_CARBS_PER_KG_MAX}g で入れてください` }, 400);
        const plan = await dayGoal(ctx.db, personId, input.date, ctx.data);
        const weight = (await latestWeight(ctx.db, personId))?.kg ?? plan.base?.weight ?? null;
        if (weight === null) return c.json({ error: "チートデイには体重が要ります。体重を記録するか、目標の画面で体重を入れてください" }, 400);
        mode = { mode: "cheat", carbsPerKg, weight };
      } else if (input.mode !== null) return c.json({ error: "その日の目標の種類が正しくありません" }, 400);
      await saveDayMode(ctx.db, personId, input.date, mode, ctx.user.id);
      return c.json(await buildDay(ctx, input.date, personId));
    });

    // 分析: 推定消費カロリー・基礎代謝・体重予測・週平均・先週のふりかえり(第二段階)
    app.get("/analysis", async (c) => {
      const ctx = featureContext(c);
      const personId = await personOr404(ctx, c.req.query("person"));
      const person = personId === null ? null : await getPerson(ctx.db, personId);
      if (!person) return c.json({ error: "記録する人が見つかりません" }, 404);
      const period = Number(c.req.query("period") ?? DEFAULT_TDEE_PERIOD);
      if (!(TDEE_PERIODS as readonly number[]).includes(period)) return c.json({ error: "期間が正しくありません" }, 400);
      return c.json(await buildAnalysis(ctx.db, person, period, jstDate(new Date()), ctx.data));
    });

    // 1日の画面の「消費カロリー」(その日の食べた − 使った・維持カロリー・筋トレ1回・歩行・基礎代謝)
    app.get("/energy", async (c) => {
      const ctx = featureContext(c);
      const personId = await personOr404(ctx, c.req.query("person"));
      const person = personId === null ? null : await getPerson(ctx.db, personId);
      if (!person) return c.json({ error: "記録する人が見つかりません" }, 404);
      const today = jstDate(new Date());
      const date = c.req.query("date") ?? today;
      if (!isDate(date)) return c.json({ error: "日付が正しくありません" }, 400);
      return c.json(await buildEnergy(ctx.db, person, date, today, ctx.data));
    });

    // 「運動した」の印を付ける・外す(1日の画面の「筋トレ」の帯のボタン)。新しい目安を返す
    app.put("/exercise", async (c) => {
      const ctx = featureContext(c);
      const input = await body<{ personId: number; date: string; done: unknown }>(c);
      const personId = await personOr404(ctx, input.personId);
      const person = personId === null ? null : await getPerson(ctx.db, personId);
      if (!person) return c.json({ error: "記録する人が見つかりません" }, 404);
      if (!isDate(input.date)) return c.json({ error: "日付が正しくありません" }, 400);
      if (typeof input.done !== "boolean") return c.json({ error: "done は true か false にしてください" }, 400);
      await setExercised(ctx.db, person.id, input.date, input.done, ctx.user.id);
      return c.json(await buildEnergy(ctx.db, person, input.date, jstDate(new Date()), ctx.data));
    });

    // ---- 体重(手順5) ----

    app.get("/weights", async (c) => {
      const ctx = featureContext(c);
      const personId = await personOr404(ctx, c.req.query("person"));
      if (personId === null) return c.json({ error: "記録する人が見つかりません" }, 404);
      const to = c.req.query("to") ?? jstDate(new Date());
      const from = c.req.query("from") ?? "0000-01-01";
      if (!isDate(to) || (from !== "0000-01-01" && !isDate(from))) return c.json({ error: "日付の形式が正しくありません" }, 400);
      // いちばん新しい記録と件数も返す(期間の外に入っていても、届いているかがわかるように。2026-12-10)
      const [weights, latest, total] = await Promise.all([listWeights(ctx.db, personId, from, to), latestWeight(ctx.db, personId), countWeights(ctx.db, personId)]);
      return c.json({ weights, latest, total });
    });

    app.post("/weights", async (c) => {
      const ctx = featureContext(c);
      const input = await body<{ personId: number; date: string; time: string; kg: unknown; bodyFat: unknown }>(c);
      const personId = await personOr404(ctx, input.personId);
      if (personId === null) return c.json({ error: "記録する人が見つかりません" }, 404);
      if (!isDate(input.date)) return c.json({ error: "日付の形式が正しくありません" }, 400);
      const time = typeof input.time === "string" && TIME_PATTERN.test(input.time) ? input.time : "12:00";
      const kg = typeof input.kg === "number" || typeof input.kg === "string" ? toKg(input.kg) : null;
      if (kg === null) return c.json({ error: "体重は 10〜300 kg で入れてください" }, 400);
      const bodyFat = input.bodyFat === null || input.bodyFat === undefined || input.bodyFat === "" ? null : num(input.bodyFat, BODY_FAT_MIN, BODY_FAT_MAX);
      if (bodyFat === null && input.bodyFat !== null && input.bodyFat !== undefined && input.bodyFat !== "") {
        return c.json({ error: `体脂肪率は ${BODY_FAT_MIN}〜${BODY_FAT_MAX}% で入れてください` }, 400);
      }
      await saveWeights(ctx.db, personId, [{ date: input.date, measuredAt: `${input.date}T${time}`, kg, bodyFat }], "manual", ctx.user.id);
      await exportWeightDays(ctx.db, ctx.data, personId, [input.date]);
      return c.json({ weights: await listWeights(ctx.db, personId, "0000-01-01", "9999-12-31") });
    });

    app.delete("/weights/:id", async (c) => {
      const ctx = featureContext(c);
      const id = idParam(c.req.param("id"));
      const weight = id === null ? null : await getWeight(ctx.db, id);
      if (!weight) return c.json({ error: "体重の記録が見つかりません" }, 404);
      await deleteWeight(ctx.db, weight.id);
      await exportWeightDays(ctx.db, ctx.data, weight.personId, [weight.date]);
      return c.json({ weights: await listWeights(ctx.db, weight.personId, "0000-01-01", "9999-12-31") });
    });

    // グラフ: 今日まで days 日分の、日ごとの摂取カロリーと体重
    app.get("/trend", async (c) => {
      const ctx = featureContext(c);
      const personId = await personOr404(ctx, c.req.query("person"));
      if (personId === null) return c.json({ error: "記録する人が見つかりません" }, 404);
      // 横にスクロールして過去にさかのぼるときは、to(その期間の最後の日)を渡す。3年分(1,100日)まで
      const days = num(c.req.query("days"), 1, TREND_MAX_DAYS);
      if (days === null || !Number.isInteger(days)) return c.json({ error: `日数は 1〜${TREND_MAX_DAYS} で指定してください` }, 400);
      const today = jstDate(new Date());
      const to = c.req.query("to") ?? today;
      if (!isDate(to)) return c.json({ error: "日付の形式が正しくありません" }, 400);
      const from = addDays(to, -(days - 1));
      const [trend, plan, person, earliest] = await Promise.all([
        trendDays(ctx.db, personId, from, to),
        dayGoal(ctx.db, personId, to < today ? to : today, ctx.data),
        getPerson(ctx.db, personId),
        earliestRecordDate(ctx.db, personId),
      ]);
      const birth = person?.birth_date ?? null;
      return c.json({ from, to, today, earliest, days: trend, goalKcal: plan.goal?.kcal ?? null, stepsGoal: stepsGoal(birth ? ageOn(birth, today) : null) });
    });

    // ---- ヘルスケアとの食事のデータのやりとり(自分の分。2026-12-10。shared/health.ts) ----

    const healthStatus = async (ctx: FeatureRequestContext) => {
      const self = (await peopleFor(ctx)).find((p) => p.isSelf);
      if (!self) return null;
      const [intake, exported, exportFrom] = await Promise.all([
        healthIntakeSummary(ctx.db, self.id),
        exportSummary(ctx.db, self.id),
        exportFromOf(ctx.db, self.id),
      ]);
      return { personId: self.id, intake, export: { ...exported, from: exportFrom } } satisfies HealthStatus;
    };

    app.get("/health", async (c) => {
      const status = await healthStatus(featureContext(c));
      return status ? c.json(status) : c.json({ error: "記録する人が見つかりません" }, 404);
    });

    // ヘルスケアに書き始める日(空にすると書かない)
    app.put("/health/export-from", async (c) => {
      const ctx = featureContext(c);
      const input = await body<{ from: unknown }>(c);
      const from = input.from === null || input.from === "" ? null : input.from;
      if (from !== null && !isDate(from)) return c.json({ error: "日付の形式が正しくありません" }, 400);
      const self = (await peopleFor(ctx)).find((p) => p.isSelf);
      if (!self) return c.json({ error: "記録する人が見つかりません" }, 404);
      await setExportFrom(ctx.db, self.id, from);
      return c.json(await healthStatus(ctx));
    });

    // スプレッドシートの食事の記録(1日の合計と筋トレの日)を、貼り付けて取り込む(2026-12-10。shared/sheet-import.ts)
    app.post("/health/sheet", async (c) => {
      const ctx = featureContext(c);
      const input = await body<{ text: unknown }>(c);
      if (typeof input.text !== "string") return c.json({ error: "貼り付けた内容がありません" }, 400);
      const result = parseSheet(input.text);
      if ("error" in result) return c.json({ error: result.error }, 400);
      const self = (await peopleFor(ctx)).find((p) => p.isSelf);
      if (!self) return c.json({ error: "記録する人が見つかりません" }, 404);
      const saved = await saveSheetImport(ctx.db, self.id, result, ctx.user.id);
      const skippedGoals = result.goals.length - saved.goals;
      const goalNote = skippedGoals > 0 ? `(目標は、SABU6 で決めた目標より前の${saved.goals}回分を入れました)` : "";
      return c.json({ ...(await healthStatus(ctx)), message: `取り込みました: ${sheetSummary(result)}${goalNote}` });
    });

    // 取り込んだ分を、まとめて消す
    app.delete("/health/intake", async (c) => {
      const ctx = featureContext(c);
      const self = (await peopleFor(ctx)).find((p) => p.isSelf);
      if (!self) return c.json({ error: "記録する人が見つかりません" }, 404);
      await deleteHealthIntake(ctx.db, self.id);
      return c.json(await healthStatus(ctx));
    });

    // その日をヘルスケアに書いた覚えを取り消す(もう一度書けるようにする。ヘルスケアの値は消えない。2026-12-13)
    app.delete("/health/sent", async (c) => {
      const ctx = featureContext(c);
      const date = c.req.query("date") ?? "";
      if (!isDate(date)) return c.json({ error: "日付の形式が正しくありません" }, 400);
      const self = (await peopleFor(ctx)).find((p) => p.isSelf);
      if (!self) return c.json({ error: "記録する人が見つかりません" }, 404);
      await unmarkExported(ctx.db, self.id, date);
      return c.json(await buildDay(ctx, date, self.id));
    });

    // ---- Access の外の口の合言葉(人ごと。作った直後に1回だけ返す) ----

    app.get("/keys", async (c) => {
      const ctx = featureContext(c);
      return c.json({ keys: await accessKeyStatus(ctx.db, ctx.user.id) });
    });

    app.post("/keys/:purpose", async (c) => {
      const ctx = featureContext(c);
      const purpose = c.req.param("purpose");
      if (!isKeyPurpose(purpose)) return c.json({ error: "合言葉の種類が正しくありません" }, 400);
      const key = await issueAccessKey(ctx.db, ctx.user.id, purpose);
      return c.json({ key, keys: await accessKeyStatus(ctx.db, ctx.user.id) });
    });

    app.delete("/keys/:purpose", async (c) => {
      const ctx = featureContext(c);
      const purpose = c.req.param("purpose");
      if (!isKeyPurpose(purpose)) return c.json({ error: "合言葉の種類が正しくありません" }, 400);
      await revokeAccessKey(ctx.db, ctx.user.id, purpose);
      return c.json({ keys: await accessKeyStatus(ctx.db, ctx.user.id) });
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
      const input = await body<{
        name: string;
        snackAm: boolean;
        snackPm: boolean;
        sex: unknown;
        birthDate: unknown;
        heightCm: unknown;
        bmrFormula: unknown;
        activityLevel: unknown;
        exerciseMets: unknown;
      }>(c);
      let name: string | undefined;
      if (input.name !== undefined) {
        const clean = cleanText(input.name, MAX_PERSON_NAME);
        if (!clean) return c.json({ error: `名前を${MAX_PERSON_NAME}文字以内で入れてください` }, 400);
        name = clean;
      }
      const flag = (v: unknown) => (typeof v === "boolean" ? v : undefined);
      // 基礎代謝の計算に使う体のデータ(空にもできる。第二段階)
      const body2: {
        sex?: string | null;
        birthDate?: string | null;
        heightCm?: number | null;
        bmrFormula?: string | null;
        activityLevel?: string | null;
        exerciseMets?: number | null;
      } = {};
      if (input.sex !== undefined) {
        if (input.sex !== null && input.sex !== "male" && input.sex !== "female") return c.json({ error: "性別が正しくありません" }, 400);
        body2.sex = input.sex;
      }
      if (input.birthDate !== undefined) {
        if (input.birthDate !== null && input.birthDate !== "" && (!isDate(input.birthDate) || input.birthDate > jstDate(new Date()) || input.birthDate < "1900-01-01")) {
          return c.json({ error: "生年月日が正しくありません" }, 400);
        }
        body2.birthDate = input.birthDate || null;
      }
      if (input.heightCm !== undefined) {
        const height = input.heightCm === null || input.heightCm === "" ? null : num(input.heightCm, 40, 250);
        if (height === null && input.heightCm !== null && input.heightCm !== "") return c.json({ error: "身長は 40〜250 cm で入れてください" }, 400);
        body2.heightCm = height;
      }
      if (input.bmrFormula !== undefined) {
        if (input.bmrFormula !== "mifflin" && input.bmrFormula !== "katch") return c.json({ error: "基礎代謝の式が正しくありません" }, 400);
        body2.bmrFormula = input.bmrFormula;
      }
      if (input.activityLevel !== undefined) {
        if (!isActivityLevel(input.activityLevel)) return c.json({ error: "身体活動レベルが正しくありません" }, 400);
        body2.activityLevel = input.activityLevel;
      }
      // 筋トレのメッツ(空にすると標準。2026-12-11)
      if (input.exerciseMets !== undefined) {
        if (input.exerciseMets !== null && !isExerciseMets(input.exerciseMets)) {
          return c.json({ error: `筋トレのメッツは ${EXERCISE_METS_MIN}〜${EXERCISE_METS_MAX} で入れてください` }, 400);
        }
        body2.exerciseMets = input.exerciseMets;
      }
      await updatePerson(ctx.db, id, { name, snackAm: flag(input.snackAm), snackPm: flag(input.snackPm), ...body2 });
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
   * Access の外の口(/api/open/<機能ID>/)。どちらも、人ごとの合言葉を Authorization: Bearer で送る。
   * 合言葉が違えば 401 を返すだけ(どの合言葉が正しいかの手がかりは返さない)。
   */
  publicRoutes(app) {
    // iPhone のショートカットが、ヘルスケアの体重を送る(合言葉の持ち主の分として記録する)
    app.post("/weights", async (c) => {
      const userId = await userForAccessKey(c.env.DB, "weight", bearerKey(c.req.header("Authorization")));
      const ctx = userId === null ? null : await openFeatureContext(c, userId);
      if (!ctx) return c.json({ error: "合言葉が正しくありません" }, 401);
      const type = c.req.header("Content-Type") ?? "";
      const raw = type.includes("application/json") ? await c.req.json().catch(() => null) : await c.req.text();
      const { samples, skipped } = parseWeightSamples(raw);
      if (samples.length > WEIGHT_SAMPLES_MAX) return c.json({ error: `1回に送れるのは ${WEIGHT_SAMPLES_MAX} 件までです。期間を分けて送ってください` }, 400);
      const self = (await peopleFor(ctx)).find((p) => p.isSelf);
      if (!self) return c.json({ error: "記録する人が見つかりません" }, 404);
      await saveWeights(ctx.db, self.id, samples, "shortcut", ctx.user.id);
      await exportWeightDays(ctx.db, ctx.data, self.id, samples.map((s) => s.date));
      const latest = samples.at(-1);
      return c.json({
        saved: samples.length,
        skipped,
        message:
          samples.length === 0
            ? "体重が見つかりませんでした(日時と kg の値を、1行に1件で送ってください)"
            : `${samples.length}件を受け取りました${latest ? `(いちばん新しい値: ${latest.measuredAt.replace("T", " ")} ${latest.kg} kg)` : ""}`,
      });
    });

    // 同じショートカットが、ヘルスケアの歩数などを送る(1日ごとの合計。体重と同じ合言葉)
    app.post("/activity", async (c) => {
      const userId = await userForAccessKey(c.env.DB, "weight", bearerKey(c.req.header("Authorization")));
      const ctx = userId === null ? null : await openFeatureContext(c, userId);
      if (!ctx) return c.json({ error: "合言葉が正しくありません" }, 401);
      const type = c.req.query("type") ?? "steps";
      if (!isActivityType(type)) return c.json({ error: "type は steps・distance・active のどれかにしてください" }, 400);
      const contentType = c.req.header("Content-Type") ?? "";
      const raw = contentType.includes("application/json") ? await c.req.json().catch(() => null) : await c.req.text();
      const { samples, skipped } = parseActivitySamples(type, raw);
      if (samples.length > ACTIVITY_SAMPLES_MAX) return c.json({ error: `1回に送れるのは ${ACTIVITY_SAMPLES_MAX} 日分までです` }, 400);
      const self = (await peopleFor(ctx)).find((p) => p.isSelf);
      if (!self) return c.json({ error: "記録する人が見つかりません" }, 404);
      await saveActivity(ctx.db, self.id, type, samples, "shortcut", ctx.user.id);
      const latest = samples.at(-1);
      const unit = type === "steps" ? "歩" : type === "distance" ? " km" : " kcal";
      return c.json({
        saved: samples.length,
        skipped,
        message:
          samples.length === 0
            ? "値が見つかりませんでした(日付と値を、1行に1日で送ってください)"
            : `${samples.length}日分を受け取りました${latest ? `(${latest.date}: ${latest.value.toLocaleString("ja-JP")}${unit})` : ""}`,
      });
    });

    // ヘルスケアの食事のデータ(カロミルなどが書いた分)を取り込む(1日ごとの合計。種類ごとに送る。体重と同じ合言葉)
    app.post("/intake", async (c) => {
      const userId = await userForAccessKey(c.env.DB, "weight", bearerKey(c.req.header("Authorization")));
      const ctx = userId === null ? null : await openFeatureContext(c, userId);
      if (!ctx) return c.json({ error: "合言葉が正しくありません" }, 401);
      const type = c.req.query("type") ?? "";
      if (!isIntakeType(type)) return c.json({ error: "type は kcal・protein・fat・carbs のどれかにしてください" }, 400);
      const contentType = c.req.header("Content-Type") ?? "";
      const raw = contentType.includes("application/json") ? await c.req.json().catch(() => null) : await c.req.text();
      const { samples, skipped } = parseIntakeSamples(type, raw);
      if (samples.length > INTAKE_SAMPLES_MAX) return c.json({ error: `1回に送れるのは ${INTAKE_SAMPLES_MAX} 日分までです。期間を分けて送ってください` }, 400);
      const self = (await peopleFor(ctx)).find((p) => p.isSelf);
      if (!self) return c.json({ error: "記録する人が見つかりません" }, 404);
      await saveHealthIntake(ctx.db, self.id, type, samples, ctx.user.id);
      const unit = type === "kcal" ? " kcal" : " g";
      return c.json({
        saved: samples.length,
        skipped,
        message:
          samples.length === 0
            ? "値が見つかりませんでした(日付と値を、1行に1日で送ってください)"
            : `${samples.length}日分を受け取りました(${samples[0]!.date}〜${samples.at(-1)!.date}。${samples.at(-1)!.date}: ${samples.at(-1)!.value.toLocaleString("ja-JP")}${unit})`,
      });
    });

    // SABU6 の記録をヘルスケアに書く: これから書く日(その日が終わって2日後から。1日1回だけ)。
    // ショートカットは days を1日ずつ「ヘルスケアサンプルを記録」で書き、書き終えたら ack を POST で送り返す
    app.get("/health-export", async (c) => {
      const userId = await userForAccessKey(c.env.DB, "weight", bearerKey(c.req.header("Authorization")));
      const ctx = userId === null ? null : await openFeatureContext(c, userId);
      if (!ctx) return c.json({ error: "合言葉が正しくありません" }, 401);
      const self = (await peopleFor(ctx)).find((p) => p.isSelf);
      if (!self) return c.json({ error: "記録する人が見つかりません" }, 404);
      const from = await exportFromOf(ctx.db, self.id);
      const today = jstDate(new Date());
      // 1日の画面のボタンから、その日付を渡されたとき: その日だけ(自動で動くときは空)
      const only = (c.req.query("date") ?? "").trim();
      if (only) {
        if (!isDate(only)) return c.json({ error: "日付の形式が正しくありません" }, 400);
        const one = await pendingExportOne(ctx.db, self.id, from, today, only);
        return c.json({ days: one.days, count: one.days.length, ack: ackText(one.days), message: one.problem ?? `${only} を書きます` });
      }
      const days = await pendingExport(ctx.db, self.id, from, today);
      return c.json({
        days,
        count: days.length,
        ack: ackText(days),
        message: !from
          ? "SABU6 のサカミルの設定で「ヘルスケアに書き始める日」を決めると、書き始めます"
          : days.length === 0
            ? "書く日はありません"
            : `${days.length}日分を書きます(${days[0]!.date}〜${days.at(-1)!.date})`,
      });
    });

    app.post("/health-export", async (c) => {
      const userId = await userForAccessKey(c.env.DB, "weight", bearerKey(c.req.header("Authorization")));
      const ctx = userId === null ? null : await openFeatureContext(c, userId);
      if (!ctx) return c.json({ error: "合言葉が正しくありません" }, 401);
      const self = (await peopleFor(ctx)).find((p) => p.isSelf);
      if (!self) return c.json({ error: "記録する人が見つかりません" }, 404);
      const contentType = c.req.header("Content-Type") ?? "";
      const raw = contentType.includes("application/json") ? ((await c.req.json().catch(() => null)) as { text?: unknown; ack?: unknown } | null) : { text: await c.req.text() };
      const days = parseAck(raw?.text ?? raw?.ack);
      await markExported(ctx.db, self.id, days);
      return c.json({ saved: days.length, message: days.length === 0 ? "書いた日はありませんでした" : `${days.length}日分を、書いた日として覚えました` });
    });

    // Claude のコネクタ(写真登録)
    app.all("/mcp", async (c) => {
      const userId = await userForAccessKey(c.env.DB, "mcp", bearerKey(c.req.header("Authorization")));
      const ctx = userId === null ? null : await openFeatureContext(c, userId);
      if (!ctx) return c.json({ jsonrpc: "2.0", error: { code: -32001, message: "合言葉が正しくありません(SABU6 のサカミルの設定で作った合言葉を、コネクタの API キーに入れてください)" } }, 401);
      return handleMcpRequest(c.req.raw, mealMcpTools(ctx, (raw) => foodInputOf(raw as Partial<FoodBody>)), MCP_INSTRUCTIONS);
    });
  },

  /**
   * 定期実行(5分おき): 食品成分表を、入っていなければ1回に1,000行ずつ入れる(約2,500行なので3回で終わる)。
   * 入れ終わったら、何もしない(問い合わせ1回だけ)。データは、取り込むときだけ読み込む。
   * あわせて、21時以降に、3食の記録が無い人へ通知する(2026-12-13)。
   */
  scheduled: {
    async run(ctx) {
      await runImports(ctx.db, async () => (await import("./server/mext-data")).MEXT_TSV);
      // これまでの体重を、共通データに書き出す(終わっていれば1行読むだけ。server/weight-export.ts)
      await runWeightExportBackfill(ctx.db, ctx.data);
      // 21時の「記録は済んだ？」(21時より前は何も読まない。server/reminder.ts)
      await runMealReminder(ctx);
    },
  },

  /** iPhone のウィジェットの「食事」パネル(Parameter に「食事」。自分の今日の分。2026-12-13。server/widget.ts) */
  async widget(ctx, now) {
    return { panels: [mealPanel(await buildDay(ctx, null, null, now))] };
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
