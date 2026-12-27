/** 食事記録のテーブルの読み書き(D1)。 */
import { healthIntakeBetween } from "./health";
import { importedNutrients } from "../shared/health";
import { escapeLike, matchTier, normalizeSearch, searchGroups } from "../shared/search";
import { MEXT_POPULAR } from "./mext-popular";
import { recipePerServing } from "../shared/nutrition";
import { isGoalTemplateId } from "../shared/goal";
import { ROUGH_BASE_LABEL } from "../shared/rough";
import { parsePfcRule } from "../shared/goal-modes";
import type { GoalRecord } from "../shared/plan";
import type { DayMode, Entry, Food, FoodKind, Goal, GoalMode, HistoryItem, KaloriItem, MenuGroup, Nutrients, PortionItem, Provenance, RecipeDetail, SlotId } from "../shared/types";

const nowIso = () => new Date().toISOString();

// ---- 記録する人 ----

export interface PersonRow {
  id: number;
  user_id: number | null;
  name: string;
  snack_am: number;
  snack_pm: number;
  sort: number;
  sex: string | null;
  birth_date: string | null;
  height_cm: number | null;
  bmr_formula: string | null;
  activity_level: string | null;
  /** 筋トレのメッツ(空なら標準。shared/energy.ts) */
  exercise_mets: number | null;
}

const PERSON_COLUMNS = "id, user_id, name, snack_am, snack_pm, sort, sex, birth_date, height_cm, bmr_formula, activity_level, exercise_mets";

export async function listPeople(db: D1Database): Promise<PersonRow[]> {
  const rows = await db
    .prepare(`SELECT ${PERSON_COLUMNS} FROM meal_people WHERE deleted_at IS NULL ORDER BY sort, id`)
    .all<PersonRow>();
  return rows.results;
}

export async function getPerson(db: D1Database, id: number): Promise<PersonRow | null> {
  return db
    .prepare(`SELECT ${PERSON_COLUMNS} FROM meal_people WHERE id = ? AND deleted_at IS NULL`)
    .bind(id)
    .first<PersonRow>();
}

/** 以前の版で、名前が無いときに入れていた名前(見つけたら、メールアドレスの頭4文字に直す) */
export const UNSET_PERSON_NAME = "名前未設定";

/** 名前が無いときの呼び名: ログインのメールアドレスの頭4文字(ユーザー指定 2026-12-09。設定画面で変えられる) */
export function defaultPersonName(user: { displayName: string | null; email: string }): string {
  return user.displayName?.trim() || [...user.email.trim()].slice(0, 4).join("") || UNSET_PERSON_NAME;
}

/**
 * ログインする家族に、記録する人の行が無ければ作る(本人が開く前でも、家族の分を記録できるように)。
 * 名前は、共通部分の表示名があればそれ、無ければメールアドレスの頭4文字(設定画面で変えられる)。
 */
export async function ensureLoginPeople(db: D1Database, users: readonly { id: number; displayName: string | null; email: string }[]): Promise<void> {
  if (users.length === 0) return;
  const existing = await db.prepare("SELECT user_id FROM meal_people WHERE user_id IS NOT NULL").all<{ user_id: number }>();
  const known = new Set(existing.results.map((r) => r.user_id));
  const missing = users.filter((u) => !known.has(u.id));
  if (missing.length === 0) return;
  const at = nowIso();
  await db.batch(
    missing.map((u) =>
      db
        .prepare(
          "INSERT INTO meal_people (user_id, name, sort, created_at) VALUES (?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM meal_people), ?) " +
            "ON CONFLICT(user_id) DO NOTHING",
        )
        .bind(u.id, defaultPersonName(u), at),
    ),
  );
}

/** 「名前未設定」のままの、ログインする家族の名前を、メールアドレスの頭4文字に直す(1回の batch) */
export async function renameUnsetPeople(db: D1Database, rows: readonly PersonRow[], users: readonly { id: number; displayName: string | null; email: string }[]): Promise<void> {
  const byId = new Map(users.map((u) => [u.id, u]));
  const targets = rows.flatMap((r) => {
    const user = r.user_id === null ? undefined : byId.get(r.user_id);
    return user && r.name === UNSET_PERSON_NAME ? [{ id: r.id, name: defaultPersonName(user) }] : [];
  });
  if (targets.length === 0) return;
  await db.batch(targets.map((t) => db.prepare("UPDATE meal_people SET name = ? WHERE id = ?").bind(t.name, t.id)));
}

export async function insertPerson(db: D1Database, name: string): Promise<number> {
  const row = await db
    .prepare("INSERT INTO meal_people (name, sort, created_at) VALUES (?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM meal_people), ?) RETURNING id")
    .bind(name, nowIso())
    .first<{ id: number }>();
  if (!row) throw new Error("人を追加できませんでした");
  return row.id;
}

export async function updatePerson(
  db: D1Database,
  id: number,
  change: {
    name?: string;
    snackAm?: boolean;
    snackPm?: boolean;
    sex?: string | null;
    birthDate?: string | null;
    heightCm?: number | null;
    bmrFormula?: string | null;
    activityLevel?: string | null;
    exerciseMets?: number | null;
  },
): Promise<void> {
  const sets: string[] = [];
  const values: unknown[] = [];
  const columns = [
    ["sex", change.sex],
    ["birth_date", change.birthDate],
    ["height_cm", change.heightCm],
    ["bmr_formula", change.bmrFormula],
    ["activity_level", change.activityLevel],
    ["exercise_mets", change.exerciseMets],
  ] as const;
  for (const [column, value] of columns) {
    if (value === undefined) continue;
    sets.push(`${column} = ?`);
    values.push(value);
  }
  if (change.name !== undefined) {
    sets.push("name = ?");
    values.push(change.name);
  }
  if (change.snackAm !== undefined) {
    sets.push("snack_am = ?");
    values.push(change.snackAm ? 1 : 0);
  }
  if (change.snackPm !== undefined) {
    sets.push("snack_pm = ?");
    values.push(change.snackPm ? 1 : 0);
  }
  if (sets.length === 0) return;
  await db
    .prepare(`UPDATE meal_people SET ${sets.join(", ")} WHERE id = ? AND deleted_at IS NULL`)
    .bind(...values, id)
    .run();
}

/** ログインしない人だけ消せる。記録は残す(行に deleted_at を付ける) */
export async function deletePerson(db: D1Database, id: number): Promise<boolean> {
  const result = await db
    .prepare("UPDATE meal_people SET deleted_at = ? WHERE id = ? AND user_id IS NULL AND deleted_at IS NULL")
    .bind(nowIso(), id)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

// ---- 食品 ----

interface FoodRow {
  id: number;
  kind: FoodKind;
  name: string;
  brand: string | null;
  base_label: string;
  base_grams: number | null;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  source_ref: string | null;
  source_url: string | null;
  provenance: Provenance | null;
}

const FOOD_COLUMNS = "id, kind, name, brand, base_label, base_grams, kcal, protein, fat, carbs, source_ref, source_url, provenance";

const toFood = (r: FoodRow): Food => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  brand: r.brand,
  baseLabel: r.base_label,
  baseGrams: r.base_grams,
  kcal: r.kcal,
  protein: r.protein,
  fat: r.fat,
  carbs: r.carbs,
  sourceRef: r.source_ref,
  sourceUrl: r.source_url,
  provenance: r.provenance,
});

/** 消した食品も返す(過去の記録の出典を出すため) */
export async function getFood(db: D1Database, id: number, options: { includeDeleted?: boolean } = {}): Promise<Food | null> {
  const row = await db
    .prepare(`SELECT ${FOOD_COLUMNS} FROM meal_foods WHERE id = ?${options.includeDeleted ? "" : " AND deleted_at IS NULL"}`)
    .bind(id)
    .first<FoodRow>();
  return row ? toFood(row) : null;
}

/** 何品かの食品を1回で読む(消した食品も含む)。D1 の1つの文に渡せる値は100個までなので、呼ぶ側で数を抑える */
export async function getFoods(db: D1Database, ids: readonly number[]): Promise<Map<number, Food>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await db
    .prepare(`SELECT ${FOOD_COLUMNS} FROM meal_foods WHERE id IN (${unique.map(() => "?").join(", ")})`)
    .bind(...unique)
    .all<FoodRow>();
  return new Map(rows.results.map((r) => [r.id, toFood(r)]));
}

export const SEARCH_LIMIT = 50;

/** 並べ替える前に読む候補の数(合うものを全部読んでから、名前の合い方で並べる) */
const SEARCH_CANDIDATES = 400;
/** 同じくらい合うときの食品の種類の順(家族が作った食品 → 成分表 → バーコードの商品 → Kalori) */
/** よく食べる食品の順(リストの前ほど、ふだんの食品) */
const POPULAR_ORDER = new Map(MEXT_POPULAR.map((code, i) => [code, i]));
const KIND_ORDER: Record<string, number> = { manual: 0, photo: 0, menu: 0, recipe: 0, mext: 1, off: 2, kalori: 3 };

/**
 * 自前の食品のデータ(家族が入れた食品と、食品成分表)から探す。検索語を空白で分け、すべてを含むものを返す。
 * 1語ごとに言い換え(ごはん → 水稲めし など)と漢字の読み(醤油 → しょうゆ)でも探す。
 * 並び(2026-12-11 に作り直した。カロミルのように、その食品そのものを上に):
 *   1. 名前の合い方(shared/search.ts の matchTier)。その食品そのもの(区切った語と同じ・語の終わり)→ 語の始まり → 途中。
 *      記録したことのある食品は1段上に上げる(よく使うものを探しやすく)。
 *   2. よく食べる食品(成分表) 3. 最初の語で合うもの(成分表は最初の語が食品) 4. 記録した回数
 *   5. 種類(家族の食品 → 成分表 → …) 6. 名前の短いもの。
 * kalori の食品は、ログインしている人が自分で記録したことのあるものだけを出す(画面は「記録したことのある商品」と分かるように出す)。
 * kalori の規約 第4条の2第2項の「本人が同じ商品を再び記録するための候補として、本人に表示」に当たるようにするため。
 * ほかの人が記録しただけの商品は出さない(同条第3項の「他の末端ユーザーへの表示」に当たるため。13-12)。
 */
export async function searchFoods(db: D1Database, query: string, userId: number, limit = SEARCH_LIMIT): Promise<Food[]> {
  // 検索語は5語まで、SQL に渡す語は80個まで(D1 の上限は100個)
  const groups = searchGroups(query);
  if (groups.length === 0) return [];
  const like = "f.search_key LIKE ? ESCAPE '\\'";
  const where = groups.map((alts) => `(${alts.map((all) => `(${all.map(() => like).join(" AND ")})`).join(" OR ")})`).join(" AND ");
  const values = groups.flatMap((alts) => alts.flat().map((t) => `%${escapeLike(t)}%`));
  // よく食べる食品(成分表)を上に。食品番号は固定の数字なので、SQL にそのまま書く
  const popular = MEXT_POPULAR.filter((code) => /^\d{5}$/.test(code))
    .map((code) => `'${code}'`)
    .join(", ");
  const rows = await db
    .prepare(
      // 名前の途中も探すので、食品(成分表の約2,500行 + 家族の食品)は全部なめる(行数はほぼ一定で、使っても増えない)。
      // よく記録した回数(uses)は、見つかった食品ごとに索引 meal_entries_food で数える
      `/* plan-ok: 部分一致の検索。食品の行数はほぼ一定 */ SELECT ${FOOD_COLUMNS.split(", ").map((c) => `f.${c}`).join(", ")},
         (SELECT COUNT(*) FROM meal_entries e WHERE e.food_id = f.id) AS uses,
         (f.kind = 'mext' AND f.source_ref IN (${popular})) AS popular
       FROM meal_foods f
       WHERE f.deleted_at IS NULL AND ${where} AND f.kind <> 'rough'
         AND (f.kind <> 'kalori' OR EXISTS (SELECT 1 FROM meal_entries m WHERE m.food_id = f.id AND m.created_by = ?))
       ORDER BY uses DESC, popular DESC, length(f.name), f.id
       LIMIT ?`,
    )
    .bind(...values, userId, SEARCH_CANDIDATES)
    .all<FoodRow & { uses: number; popular: number }>();
  const popularOrder = (r: FoodRow & { popular: number }) => (r.popular ? (POPULAR_ORDER.get(r.source_ref ?? "") ?? 999) : 1000);
  // 合い方は「その食品そのもの → 語の始まり → 途中」の段(記録したことがあれば1段上)、同じ段の中は よく食べる食品 → 最初の語で合うもの
  const ranked = rows.results.map((r) => {
    const tier = matchTier(r.name, r.brand, groups);
    return { row: r, level: Math.max(0, (tier >> 1) - (r.uses > 0 ? 1 : 0)), later: tier & 1 };
  });
  ranked.sort(
    (a, b) =>
      a.level - b.level ||
      popularOrder(a.row) - popularOrder(b.row) ||
      a.later - b.later ||
      b.row.uses - a.row.uses ||
      (KIND_ORDER[a.row.kind] ?? 9) - (KIND_ORDER[b.row.kind] ?? 9) ||
      a.row.name.length - b.row.name.length ||
      a.row.id - b.row.id,
  );
  return ranked.slice(0, limit).map((r) => toFood(r.row));
}

/**
 * kalori の商品を、記録のために保存する(同じ商品は、最新の値で上書きする)。
 * 保存するのは規約(第4条の2)で認められた項目だけ: 商品 ID・名前・チェーン・栄養値・出所・ページの URL。
 * 栄養値の不明な項目は 0 として記録する。
 */
export async function saveKaloriFood(db: D1Database, item: KaloriItem, userId: number): Promise<number> {
  const at = nowIso();
  const row = await db
    .prepare(
      "INSERT INTO meal_foods (kind, name, brand, base_label, base_grams, kcal, protein, fat, carbs, source_ref, source_url, provenance, search_key, created_by, created_at, updated_at) " +
        "VALUES ('kalori', ?, ?, '1食', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(kind, source_ref) WHERE source_ref IS NOT NULL DO UPDATE SET name = excluded.name, brand = excluded.brand, kcal = excluded.kcal, " +
        "protein = excluded.protein, fat = excluded.fat, carbs = excluded.carbs, source_url = excluded.source_url, provenance = excluded.provenance, " +
        "search_key = excluded.search_key, updated_at = excluded.updated_at, deleted_at = NULL RETURNING id",
    )
    .bind(
      item.name,
      item.shop,
      item.kcal ?? 0,
      item.protein ?? 0,
      item.fat ?? 0,
      item.carbs ?? 0,
      String(item.id),
      item.url,
      item.provenance,
      foodSearchKey(item.name, item.shop),
      userId,
      at,
      at,
    )
    .first<{ id: number }>();
  if (!row) throw new Error("食品を保存できませんでした");
  return row.id;
}

/**
 * Open Food Facts の商品を、家族が確かめた値で食品にする(同じバーコードの商品があれば、値を置きかえる。消していたら戻す)。
 * source_ref はバーコード、source_url は商品ページ(出典のリンク)。
 */
export async function saveOffFood(
  db: D1Database,
  code: string,
  url: string,
  input: Omit<FoodInput, "kind" | "sourceRef" | "sourceUrl" | "provenance">,
  userId: number,
): Promise<number> {
  const at = nowIso();
  const row = await db
    .prepare(
      "INSERT INTO meal_foods (kind, name, brand, base_label, base_grams, kcal, protein, fat, carbs, source_ref, source_url, provenance, search_key, created_by, created_at, updated_at) " +
        "VALUES ('off', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?) " +
        "ON CONFLICT(kind, source_ref) WHERE source_ref IS NOT NULL DO UPDATE SET name = excluded.name, brand = excluded.brand, " +
        "base_label = excluded.base_label, base_grams = excluded.base_grams, kcal = excluded.kcal, protein = excluded.protein, fat = excluded.fat, " +
        "carbs = excluded.carbs, source_url = excluded.source_url, search_key = excluded.search_key, updated_at = excluded.updated_at, deleted_at = NULL RETURNING id",
    )
    .bind(
      input.name,
      input.brand,
      input.baseLabel,
      input.baseGrams,
      input.kcal,
      input.protein,
      input.fat,
      input.carbs,
      code,
      url,
      foodSearchKey(input.name, input.brand),
      userId,
      at,
      at,
    )
    .first<{ id: number }>();
  if (!row) throw new Error("食品を保存できませんでした");
  return row.id;
}

/**
 * 履歴: その人が記録した食品を、記録した新しい順に(同じ食品は、いちばん新しい記録だけ)。食べた日ではなく記録した順なので、
 * あとから前の日の分を記録しても上に来る(2026-12-26 ユーザー指定)。
 * slots を渡すと、その食事区分の記録だけ。消した食品も出す(過去に食べたものを、もう一度記録できるように)。
 * query があれば、検索と同じ決まり(表記ゆれ・複数語)で名前を絞る。その下に、まだ食べていないマイメニューの食品。
 */
export async function listHistory(
  db: D1Database,
  personId: number,
  slots: readonly SlotId[] | null,
  limit = 50,
  query = "",
): Promise<HistoryItem[]> {
  const slotWhere = slots && slots.length > 0 ? ` AND slot IN (${slots.map(() => "?").join(", ")})` : "";
  const groups = searchGroups(query);
  const like = "f.search_key LIKE ? ESCAPE '\\'";
  const queryCond = groups.map((alts) => `(${alts.map((all) => `(${all.map(() => like).join(" AND ")})`).join(" OR ")})`).join(" AND ");
  const queryWhere = groups.length > 0 ? ` WHERE ${queryCond}` : "";
  const queryValues = groups.flatMap((alts) => alts.flat().map((t) => `%${escapeLike(t)}%`));
  const rows = await db
    .prepare(
      `SELECT ${FOOD_COLUMNS.split(", ").map((c) => `f.${c}`).join(", ")}, e.ratio AS last_ratio, e.date AS last_date
       FROM (SELECT food_id, MAX(id) AS last_id FROM meal_entries WHERE person_id = ?${slotWhere} GROUP BY food_id) h
       JOIN meal_entries e ON e.id = h.last_id
       JOIN meal_foods f ON f.id = h.food_id${queryWhere}
       ORDER BY h.last_id DESC
       LIMIT ?`,
    )
    .bind(personId, ...(slots ?? []), ...queryValues, limit)
    .all<FoodRow & { last_ratio: number; last_date: string }>();
  const eaten: HistoryItem[] = rows.results.map((r) => ({ food: toFood(r), ratio: r.last_ratio, date: r.last_date }));
  // マイメニューの食品は、まだ食べていなくても履歴に出す(2026-12-19 ユーザー指定)。記録したことのある食品の下に、
  // 登録の新しい順で並べる(2026-12-26 ユーザー指定)。食べたことのある食品は、上の記録の並びで出る。食事区分で絞っていても出す(区分を持たないため)
  const mine = await db
    .prepare(
      `/* plan-ok: マイメニューの食品(索引 meal_foods_kind)ごとに、索引 meal_entries_person_food で1行だけ確かめる */
       SELECT ${FOOD_COLUMNS.split(", ").map((c) => `f.${c}`).join(", ")}
       FROM meal_foods f
       WHERE f.deleted_at IS NULL AND f.kind IN (${MY_FOOD_KINDS.map(() => "?").join(", ")})${groups.length > 0 ? ` AND ${queryCond}` : ""}
         AND NOT EXISTS (SELECT 1 FROM meal_entries e WHERE e.person_id = ? AND e.food_id = f.id)
       ORDER BY f.id DESC
       LIMIT ?`,
    )
    .bind(...MY_FOOD_KINDS, ...queryValues, personId, limit)
    .all<FoodRow>();
  // 記録したものが limit 件あっても、まだ食べていないマイメニューは下に出す(押し出されないように)
  return [...eaten, ...mine.results.map((r): HistoryItem => ({ food: toFood(r), ratio: 100, date: null }))];
}

export interface FoodInput extends Nutrients {
  kind: FoodKind;
  name: string;
  brand: string | null;
  baseLabel: string;
  baseGrams: number | null;
  sourceRef?: string | null;
  sourceUrl?: string | null;
  provenance?: Provenance | null;
}

/**
 * ざっくり記録の食品(2026-12-23)。同じ名前・同じ値なら同じ食品を使う(履歴に同じものが並ばないように)。
 * 消してあっても、同じものなら戻して使う。
 */
export async function saveRoughFood(db: D1Database, name: string, nutrients: Nutrients, userId: number): Promise<number> {
  const at = nowIso();
  const ref = [name, nutrients.kcal, nutrients.protein, nutrients.fat, nutrients.carbs].join("|");
  const row = await db
    .prepare(
      "INSERT INTO meal_foods (kind, name, brand, base_label, base_grams, kcal, protein, fat, carbs, source_ref, source_url, provenance, search_key, created_by, created_at, updated_at) " +
        "VALUES ('rough', ?, NULL, ?, NULL, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?) " +
        "ON CONFLICT(kind, source_ref) WHERE source_ref IS NOT NULL DO UPDATE SET updated_at = excluded.updated_at, deleted_at = NULL RETURNING id",
    )
    .bind(name, ROUGH_BASE_LABEL, nutrients.kcal, nutrients.protein, nutrients.fat, nutrients.carbs, ref, foodSearchKey(name, null), userId, at, at)
    .first<{ id: number }>();
  if (!row) throw new Error("ざっくり記録の食品を保存できませんでした");
  return row.id;
}

export async function insertFood(db: D1Database, input: FoodInput, userId: number): Promise<number> {
  const at = nowIso();
  const row = await db
    .prepare(
      "INSERT INTO meal_foods (kind, name, brand, base_label, base_grams, kcal, protein, fat, carbs, source_ref, source_url, provenance, search_key, created_by, created_at, updated_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
    )
    .bind(
      input.kind,
      input.name,
      input.brand,
      input.baseLabel,
      input.baseGrams,
      input.kcal,
      input.protein,
      input.fat,
      input.carbs,
      input.sourceRef ?? null,
      input.sourceUrl ?? null,
      input.provenance ?? null,
      foodSearchKey(input.name, input.brand),
      userId,
      at,
      at,
    )
    .first<{ id: number }>();
  if (!row) throw new Error("食品を保存できませんでした");
  return row.id;
}

/** 手入力の食品を直す(過去の記録は、記録した時点の写しを持つので変わらない) */
export async function updateFood(
  db: D1Database,
  id: number,
  input: Omit<FoodInput, "kind" | "sourceRef" | "sourceUrl" | "provenance">,
): Promise<void> {
  await db
    .prepare(
      "UPDATE meal_foods SET name = ?, brand = ?, base_label = ?, base_grams = ?, kcal = ?, protein = ?, fat = ?, carbs = ?, search_key = ?, updated_at = ? " +
        "WHERE id = ? AND deleted_at IS NULL",
    )
    .bind(
      input.name,
      input.brand,
      input.baseLabel,
      input.baseGrams,
      input.kcal,
      input.protein,
      input.fat,
      input.carbs,
      foodSearchKey(input.name, input.brand),
      nowIso(),
      id,
    )
    .run();
}

export function foodSearchKey(name: string, brand: string | null): string {
  return normalizeSearch(`${brand ?? ""}${name}`);
}

// ---- 食べた記録 ----

interface EntryRow {
  id: number;
  person_id: number;
  date: string;
  slot: SlotId;
  time: string | null;
  food_id: number;
  food_name: string;
  base_label: string;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  ratio: number;
  note: string | null;
  food_kind: FoodKind | null;
  food_provenance: Provenance | null;
}

const ENTRY_COLUMNS = ["id", "person_id", "date", "slot", "time", "food_id", "food_name", "base_label", "kcal", "protein", "fat", "carbs", "ratio", "note"]
  .map((c) => `e.${c}`)
  .join(", ");
/** 記録に、食品の出典の種類を付けて読む */
const ENTRY_FROM = "meal_entries e LEFT JOIN meal_foods f ON f.id = e.food_id";
const ENTRY_SELECT = `${ENTRY_COLUMNS}, f.kind AS food_kind, f.provenance AS food_provenance`;

const toEntry = (r: EntryRow): Entry => ({
  id: r.id,
  personId: r.person_id,
  date: r.date,
  slot: r.slot,
  time: r.time,
  foodId: r.food_id,
  name: r.food_name,
  baseLabel: r.base_label,
  base: { kcal: r.kcal, protein: r.protein, fat: r.fat, carbs: r.carbs },
  ratio: r.ratio,
  note: r.note,
  kind: r.food_kind,
  provenance: r.food_provenance,
});

export async function listEntries(db: D1Database, personId: number, date: string): Promise<Entry[]> {
  const rows = await db
    .prepare(`SELECT ${ENTRY_SELECT} FROM ${ENTRY_FROM} WHERE e.person_id = ? AND e.date = ? ORDER BY COALESCE(e.time, '99:99'), e.id`)
    .bind(personId, date)
    .all<EntryRow>();
  return rows.results.map(toEntry);
}

export async function getEntry(db: D1Database, id: number): Promise<Entry | null> {
  const row = await db.prepare(`SELECT ${ENTRY_SELECT} FROM ${ENTRY_FROM} WHERE e.id = ?`).bind(id).first<EntryRow>();
  return row ? toEntry(row) : null;
}

export interface EntryInput {
  personId: number;
  date: string;
  slot: SlotId;
  time: string | null;
  ratio: number;
  note: string | null;
}

/** 食品の名前と栄養値の写しを持たせて記録する文(まとめて記録するときは batch で流す) */
function entryStatement(db: D1Database, input: EntryInput, food: Food, userId: number, at: string): D1PreparedStatement {
  return db
    .prepare(
      "INSERT INTO meal_entries (person_id, date, slot, time, food_id, food_name, base_label, kcal, protein, fat, carbs, ratio, note, created_by, updated_by, created_at, updated_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
    )
    .bind(
      input.personId,
      input.date,
      input.slot,
      input.time,
      food.id,
      food.brand ? `${food.name}(${food.brand})` : food.name,
      food.baseLabel,
      food.kcal,
      food.protein,
      food.fat,
      food.carbs,
      input.ratio,
      input.note,
      userId,
      userId,
      at,
      at,
    );
}

/** 食品の名前と栄養値の写しを持たせて記録する */
export async function insertEntry(db: D1Database, input: EntryInput, food: Food, userId: number): Promise<number> {
  const row = await entryStatement(db, input, food, userId, nowIso()).first<{ id: number }>();
  if (!row) throw new Error("記録を保存できませんでした");
  return row.id;
}

/** 何品かを、まとめて記録する(メニューグループから記録するとき)。1回の batch で書く */
/** 何件かをまとめて記録する。作った記録の ID を返す(記録の画面の「取り消す」に使う。2026-12-19) */
export async function insertEntries(db: D1Database, items: readonly { input: EntryInput; food: Food }[], userId: number): Promise<number[]> {
  if (items.length === 0) return [];
  const at = nowIso();
  const results = await db.batch<{ id: number }>(items.map(({ input, food }) => entryStatement(db, input, food, userId, at)));
  // D1 の batch は、文ごとに RETURNING の行を返す(取り消しに使う。返らなくても記録はできているので、空で返す)
  return results.flatMap((r) => (r.results ?? []).map((row) => row.id));
}

/** 家族へのコピーで、1回に選べる記録の数(D1 の1つの文に渡せる値は100個まで) */
export const COPY_MAX = 60;

/**
 * 記録を、ほかの人にコピーする(13-3)。名前・栄養値の写し・量・時刻・備考をそのまま写す。
 * date を渡すとその日に、渡さなければ元と同じ日にする。人ごとに1つの文で、まとめて batch で書く。
 */
export async function copyEntries(
  db: D1Database,
  entryIds: readonly number[],
  personIds: readonly number[],
  date: string | null,
  userId: number,
  /** 写すときに変える値(記録の詳細で、画面の値のまま写すとき。2026-12-18)。無ければ元のまま */
  override: { slot: SlotId; time: string | null; ratio: number; note: string | null } | null = null,
): Promise<number> {
  if (entryIds.length === 0 || personIds.length === 0) return 0;
  const at = nowIso();
  const marks = entryIds.map(() => "?").join(", ");
  const o = override ? 1 : 0;
  const results = await db.batch(
    personIds.map((personId) =>
      db
        .prepare(
          `INSERT INTO meal_entries (person_id, date, slot, time, food_id, food_name, base_label, kcal, protein, fat, carbs, ratio, note, created_by, updated_by, created_at, updated_at)
           SELECT ?, COALESCE(?, date), CASE WHEN ? THEN ? ELSE slot END, CASE WHEN ? THEN ? ELSE time END,
                  food_id, food_name, base_label, kcal, protein, fat, carbs,
                  CASE WHEN ? THEN ? ELSE ratio END, CASE WHEN ? THEN ? ELSE note END, ?, ?, ?, ?
           FROM meal_entries WHERE id IN (${marks}) ORDER BY id`,
        )
        .bind(
          personId,
          date,
          o,
          override?.slot ?? null,
          o,
          override?.time ?? null,
          o,
          override?.ratio ?? null,
          o,
          override?.note ?? null,
          userId,
          userId,
          at,
          at,
          ...entryIds,
        ),
    ),
  );
  return results.reduce((n, r) => n + (r.meta.changes ?? 0), 0);
}

/** 記録の食べた人を変える(まとめて操作の「食べた人を変更」。2026-12-18)。変えた件数を返す */
export async function moveEntries(db: D1Database, ids: readonly number[], personId: number, userId: number): Promise<number> {
  if (ids.length === 0) return 0;
  const result = await db
    .prepare(`UPDATE meal_entries SET person_id = ?, updated_by = ?, updated_at = ? WHERE id IN (${ids.map(() => "?").join(", ")})`)
    .bind(personId, userId, nowIso(), ...ids)
    .run();
  return result.meta.changes ?? 0;
}

/** まとめて食事区分を変える(朝食に記録したものを昼食に、など。2026-12-26 ユーザー要望) */
export async function changeEntriesSlot(db: D1Database, ids: readonly number[], slot: SlotId, userId: number): Promise<number> {
  if (ids.length === 0) return 0;
  const result = await db
    .prepare(`UPDATE meal_entries SET slot = ?, updated_by = ?, updated_at = ? WHERE id IN (${ids.map(() => "?").join(", ")})`)
    .bind(slot, userId, nowIso(), ...ids)
    .run();
  return result.meta.changes ?? 0;
}

export async function deleteEntries(db: D1Database, ids: readonly number[]): Promise<void> {
  if (ids.length === 0) return;
  await db
    .prepare(`DELETE FROM meal_entries WHERE id IN (${ids.map(() => "?").join(", ")})`)
    .bind(...ids)
    .run();
}

export async function updateEntry(
  db: D1Database,
  id: number,
  change: { personId: number; date: string; slot: SlotId; time: string | null; ratio: number; note: string | null },
  userId: number,
): Promise<void> {
  await db
    .prepare("UPDATE meal_entries SET person_id = ?, date = ?, slot = ?, time = ?, ratio = ?, note = ?, updated_by = ?, updated_at = ? WHERE id = ?")
    .bind(change.personId, change.date, change.slot, change.time, change.ratio, change.note, userId, nowIso(), id)
    .run();
}

export async function deleteEntry(db: D1Database, id: number): Promise<void> {
  await db.prepare("DELETE FROM meal_entries WHERE id = ?").bind(id).run();
}

// ---- 目標 ----

interface GoalRow {
  person_id: number;
  weekday: number;
  target_weight: number | null;
  effective_from: string;
  mode: string;
  template: string | null;
  weight: number | null;
  body_fat_target: number | null;
  protein_per_kg: number | null;
  target_date: string | null;
  pfc_rule: string | null;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

const GOAL_COLUMNS =
  "person_id, weekday, effective_from, mode, template, weight, body_fat_target, protein_per_kg, target_weight, target_date, pfc_rule, kcal, protein, fat, carbs";

const toGoalMode = (mode: string): GoalMode => (mode === "pro" || mode === "maintain" || mode === "diet" ? mode : "free");

const toGoal = (r: GoalRow): Goal => ({
  personId: r.person_id,
  effectiveFrom: r.effective_from,
  mode: toGoalMode(r.mode),
  template: isGoalTemplateId(r.template) ? r.template : null,
  weekday: r.weekday,
  targetWeight: r.target_weight,
  targetDate: r.target_date,
  pfcRule: parsePfcRule(r.pfc_rule),
  weight: r.weight,
  bodyFatTarget: r.body_fat_target,
  proteinPerKg: r.protein_per_kg,
  kcal: r.kcal,
  protein: r.protein,
  fat: r.fat,
  carbs: r.carbs,
});

/**
 * その日に有効な共通の目標(effective_from がその日以前で、いちばん新しいもの)。
 * それより前の日(目標を決める前の記録)は、最初の目標で判定する。
 */
export async function goalOn(db: D1Database, personId: number, date: string): Promise<Goal | null> {
  const row =
    (await db
      .prepare(`SELECT ${GOAL_COLUMNS} FROM meal_goals WHERE person_id = ? AND weekday = -1 AND effective_from <= ? ORDER BY effective_from DESC LIMIT 1`)
      .bind(personId, date)
      .first<GoalRow>()) ??
    (await db
      .prepare(`SELECT ${GOAL_COLUMNS} FROM meal_goals WHERE person_id = ? AND weekday = -1 ORDER BY effective_from LIMIT 1`)
      .bind(personId)
      .first<GoalRow>());
  return row ? toGoal(row) : null;
}

/** その人の目標の行をすべて(共通・曜日別・「共通に戻す」。第二段階の判定に使う。行は人ごとに数十行まで) */
export async function goalRecords(db: D1Database, personId: number): Promise<GoalRecord[]> {
  const rows = await db.prepare(`SELECT ${GOAL_COLUMNS} FROM meal_goals WHERE person_id = ? ORDER BY effective_from`).bind(personId).all<GoalRow>();
  return rows.results.map((r) => ({ ...toGoal(r), weekday: r.weekday, inherit: r.mode === INHERIT_MODE }));
}

/** 曜日別の「共通に戻す」を表す行の mode */
const INHERIT_MODE = "common";

/** 目標を保存する(weekday: -1 は共通、0〜6 は曜日別)。同じ日に何度直しても1行(その日から有効) */
export async function saveGoal(db: D1Database, goal: Goal, userId: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO meal_goals (person_id, weekday, effective_from, mode, template, weight, body_fat_target, protein_per_kg, target_weight, target_date, pfc_rule, kcal, protein, fat, carbs, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(person_id, weekday, effective_from) DO UPDATE SET
         mode = excluded.mode, template = excluded.template, weight = excluded.weight, body_fat_target = excluded.body_fat_target, protein_per_kg = excluded.protein_per_kg,
         target_weight = excluded.target_weight, target_date = excluded.target_date, pfc_rule = excluded.pfc_rule, kcal = excluded.kcal, protein = excluded.protein, fat = excluded.fat, carbs = excluded.carbs,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    )
    .bind(
      goal.personId,
      goal.weekday ?? -1,
      goal.effectiveFrom,
      goal.mode,
      goal.template ?? null,
      goal.weight,
      goal.bodyFatTarget,
      goal.proteinPerKg,
      goal.targetWeight ?? null,
      goal.targetDate ?? null,
      goal.pfcRule ? JSON.stringify(goal.pfcRule) : null,
      goal.kcal,
      goal.protein,
      goal.fat,
      goal.carbs,
      userId,
      nowIso(),
    )
    .run();
}

/** 曜日別の目標を「共通に戻す」(その日から。過去の日は、その日に有効だった設定のまま) */
export async function resetWeekdayGoal(db: D1Database, personId: number, weekday: number, from: string, userId: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO meal_goals (person_id, weekday, effective_from, mode, kcal, protein, fat, carbs, updated_by, updated_at)
       VALUES (?, ?, ?, ?, 0, 0, 0, 0, ?, ?)
       ON CONFLICT(person_id, weekday, effective_from) DO UPDATE SET mode = excluded.mode, template = NULL, target_date = NULL, pfc_rule = NULL,
         kcal = 0, protein = 0, fat = 0, carbs = 0, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    )
    .bind(personId, weekday, from, INHERIT_MODE, userId, nowIso())
    .run();
}

// ---- その日だけの目標の変更(チートデイ・切れ食い。第二段階) ----

interface DayModeRow {
  date: string;
  mode: string;
  carbs_per_kg: number | null;
  weight: number | null;
}

const toDayMode = (r: DayModeRow): DayMode => ({ mode: r.mode === "cheat" ? "cheat" : "free", carbsPerKg: r.carbs_per_kg, weight: r.weight });

export async function dayModesBetween(db: D1Database, personId: number, from: string, to: string): Promise<Map<string, DayMode>> {
  const rows = await db
    .prepare("SELECT date, mode, carbs_per_kg, weight FROM meal_day_modes WHERE person_id = ? AND date BETWEEN ? AND ?")
    .bind(personId, from, to)
    .all<DayModeRow>();
  return new Map(rows.results.map((r) => [r.date, toDayMode(r)]));
}

export async function saveDayMode(db: D1Database, personId: number, date: string, mode: DayMode | null, userId: number): Promise<void> {
  if (!mode) {
    await db.prepare("DELETE FROM meal_day_modes WHERE person_id = ? AND date = ?").bind(personId, date).run();
    return;
  }
  await db
    .prepare(
      `INSERT INTO meal_day_modes (person_id, date, mode, carbs_per_kg, weight, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(person_id, date) DO UPDATE SET mode = excluded.mode, carbs_per_kg = excluded.carbs_per_kg, weight = excluded.weight,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    )
    .bind(personId, date, mode.mode, mode.carbsPerKg, mode.weight, userId, nowIso())
    .run();
}

/** from〜to の日ごとの摂取量の合計。SABU6 の記録が無い日は、ヘルスケアから取り込んだ合計(imported)。どちらも無い日は返さない */
export async function dailyIntake(
  db: D1Database,
  personId: number,
  from: string,
  to: string,
): Promise<Map<string, { intake: Nutrients; entries: number; imported: boolean }>> {
  const [rows, health] = await Promise.all([
    db
      .prepare(
        `SELECT date, SUM(kcal * ratio / 100.0) AS kcal, SUM(protein * ratio / 100.0) AS protein, SUM(fat * ratio / 100.0) AS fat,
                SUM(carbs * ratio / 100.0) AS carbs, COUNT(*) AS count
         FROM meal_entries WHERE person_id = ? AND date BETWEEN ? AND ? GROUP BY date`,
      )
      .bind(personId, from, to)
      .all<{ date: string; kcal: number; protein: number; fat: number; carbs: number; count: number }>(),
    healthIntakeBetween(db, personId, from, to),
  ]);
  const days = new Map<string, { intake: Nutrients; entries: number; imported: boolean }>();
  // SABU6 で記録の無い日だけ、ヘルスケアから取り込んだ合計を使う(shared/health.ts)
  for (const [date, day] of health) {
    const intake = importedNutrients(day);
    if (intake) days.set(date, { intake, entries: 0, imported: true });
  }
  for (const r of rows.results) days.set(r.date, { intake: { kcal: r.kcal, protein: r.protein, fat: r.fat, carbs: r.carbs }, entries: r.count, imported: false });
  return days;
}

// ---- マイメニュー・レシピ・メニューグループ(手順3。13-13) ----

/** 家族が作った・登録した食品の種類(マイメニューのタブに出し、直す・消すができる)。off は家族が値を確かめて登録した商品 */
export const MY_FOOD_KINDS: readonly FoodKind[] = ["manual", "photo", "menu", "recipe", "off"];
/** 値を直せる食品の種類(レシピは専用の画面で直す) */
export const EDITABLE_FOOD_KINDS: readonly FoodKind[] = ["manual", "photo", "off"];

/** マイメニュー: 家族が作った食品を、最近使った順(使っていなければ新しく作った順)に */
export async function listMyFoods(db: D1Database, limit = 200): Promise<Food[]> {
  const rows = await db
    .prepare(
      // 最近使った順は、家族の食品ごとに索引 meal_entries_food で最後の記録を1行だけ引く(食品は索引 meal_foods_kind で探す)
      `/* plan-ok: 食品ごとに索引で1行 */ SELECT ${FOOD_COLUMNS.split(", ").map((c) => `f.${c}`).join(", ")}
       FROM meal_foods f
       WHERE f.deleted_at IS NULL AND f.kind IN (${MY_FOOD_KINDS.map(() => "?").join(", ")})
       ORDER BY COALESCE((SELECT MAX(e.id) FROM meal_entries e WHERE e.food_id = f.id), 0) DESC, f.id DESC
       LIMIT ?`,
    )
    .bind(...MY_FOOD_KINDS, limit)
    .all<FoodRow>();
  return rows.results.map(toFood);
}

/** 食品を消す(行は残す。過去の記録と、レシピ・グループの中身の出典のため) */
export async function deleteFood(db: D1Database, id: number): Promise<void> {
  await db.prepare("UPDATE meal_foods SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL").bind(nowIso(), id).run();
}

/** レシピ・グループの中身を、食品つきで読む(消した食品も出す) */
async function portionsOf(db: D1Database, table: "meal_recipe_items" | "meal_group_items", key: "recipe_id" | "group_id", ids: readonly number[]) {
  if (ids.length === 0) return new Map<number, PortionItem[]>();
  const rows = await db
    .prepare(
      `SELECT i.${key} AS owner, i.ratio AS portion_ratio, ${FOOD_COLUMNS.split(", ").map((c) => `f.${c}`).join(", ")}
       FROM ${table} i JOIN meal_foods f ON f.id = i.food_id
       WHERE i.${key} IN (${ids.map(() => "?").join(", ")})
       ORDER BY i.${key}, i.sort`,
    )
    .bind(...ids)
    .all<FoodRow & { owner: number; portion_ratio: number }>();
  const map = new Map<number, PortionItem[]>();
  for (const r of rows.results) {
    const list = map.get(r.owner) ?? [];
    list.push({ food: toFood(r), ratio: r.portion_ratio });
    map.set(r.owner, list);
  }
  return map;
}

export async function getRecipe(db: D1Database, id: number): Promise<RecipeDetail | null> {
  const food = await getFood(db, id);
  if (!food || food.kind !== "recipe") return null;
  const servings = await db.prepare("SELECT servings FROM meal_foods WHERE id = ?").bind(id).first<{ servings: number | null }>();
  return { food, servings: servings?.servings ?? 1, items: (await portionsOf(db, "meal_recipe_items", "recipe_id", [id])).get(id) ?? [] };
}

export interface RecipeInput {
  name: string;
  servings: number;
  items: PortionItem[];
}

/**
 * レシピを保存する。栄養値は材料から計算した1食分(基準量は「1食」、グラム数は材料のグラム数がすべて分かるときだけ)。
 * 材料は入れ替える。過去の記録は、記録した時点の写しを持つので変わらない。
 */
export async function saveRecipe(db: D1Database, id: number | null, input: RecipeInput, userId: number): Promise<number> {
  const { nutrients, grams } = recipePerServing(input.items, input.servings);
  const at = nowIso();
  let recipeId = id;
  if (recipeId === null) {
    recipeId = await insertFood(db, { kind: "recipe", name: input.name, brand: null, baseLabel: "1食", baseGrams: grams, ...nutrients }, userId);
  }
  await db.batch([
    db
      .prepare(
        "UPDATE meal_foods SET name = ?, base_label = '1食', base_grams = ?, kcal = ?, protein = ?, fat = ?, carbs = ?, servings = ?, search_key = ?, updated_at = ? WHERE id = ?",
      )
      .bind(input.name, grams, nutrients.kcal, nutrients.protein, nutrients.fat, nutrients.carbs, input.servings, foodSearchKey(input.name, null), at, recipeId),
    db.prepare("DELETE FROM meal_recipe_items WHERE recipe_id = ?").bind(recipeId),
    ...input.items.map((item, sort) =>
      db.prepare("INSERT INTO meal_recipe_items (recipe_id, sort, food_id, ratio) VALUES (?, ?, ?, ?)").bind(recipeId, sort, item.food.id, item.ratio),
    ),
  ]);
  return recipeId;
}

export async function listGroups(db: D1Database): Promise<MenuGroup[]> {
  const rows = await db.prepare("SELECT id, name FROM meal_groups WHERE deleted_at IS NULL ORDER BY sort, id").all<{ id: number; name: string }>();
  const items = await portionsOf(
    db,
    "meal_group_items",
    "group_id",
    rows.results.map((r) => r.id),
  );
  return rows.results.map((r) => ({ id: r.id, name: r.name, items: items.get(r.id) ?? [] }));
}

export async function getGroup(db: D1Database, id: number): Promise<MenuGroup | null> {
  const row = await db.prepare("SELECT id, name FROM meal_groups WHERE id = ? AND deleted_at IS NULL").bind(id).first<{ id: number; name: string }>();
  if (!row) return null;
  return { id: row.id, name: row.name, items: (await portionsOf(db, "meal_group_items", "group_id", [id])).get(id) ?? [] };
}

/** メニューグループを保存する(中身は入れ替える) */
export async function saveGroup(db: D1Database, id: number | null, input: { name: string; items: PortionItem[] }, userId: number): Promise<number> {
  const at = nowIso();
  let groupId = id;
  if (groupId === null) {
    const row = await db
      .prepare(
        "INSERT INTO meal_groups (name, sort, created_by, created_at, updated_at) VALUES (?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM meal_groups), ?, ?, ?) RETURNING id",
      )
      .bind(input.name, userId, at, at)
      .first<{ id: number }>();
    if (!row) throw new Error("メニューグループを保存できませんでした");
    groupId = row.id;
  }
  await db.batch([
    db.prepare("UPDATE meal_groups SET name = ?, updated_at = ? WHERE id = ?").bind(input.name, at, groupId),
    db.prepare("DELETE FROM meal_group_items WHERE group_id = ?").bind(groupId),
    ...input.items.map((item, sort) =>
      db.prepare("INSERT INTO meal_group_items (group_id, sort, food_id, ratio) VALUES (?, ?, ?, ?)").bind(groupId, sort, item.food.id, item.ratio),
    ),
  ]);
  return groupId;
}

export async function deleteGroup(db: D1Database, id: number): Promise<void> {
  await db.prepare("UPDATE meal_groups SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL").bind(nowIso(), id).run();
}

// ---- バーコード(手順4。13-14) ----

/** バーコードに結びついた食品(1つのバーコードに、複数の商品がつながることがある)。新しく結びつけた順 */
export async function findFoodsByBarcode(db: D1Database, barcode: string): Promise<Food[]> {
  const rows = await db
    .prepare(
      `SELECT ${FOOD_COLUMNS.split(", ").map((c) => `f.${c}`).join(", ")}
       FROM meal_food_barcodes b JOIN meal_foods f ON f.id = b.food_id
       WHERE b.barcode = ? AND f.deleted_at IS NULL
       ORDER BY b.created_at DESC, f.id DESC`,
    )
    .bind(barcode)
    .all<FoodRow>();
  return rows.results.map(toFood);
}

/** バーコードと食品を結びつける(同じ組み合わせは1行) */
export async function linkBarcode(db: D1Database, barcode: string, foodId: number): Promise<void> {
  await db
    .prepare("INSERT INTO meal_food_barcodes (barcode, food_id, created_at) VALUES (?, ?, ?) ON CONFLICT(barcode, food_id) DO NOTHING")
    .bind(barcode, foodId, nowIso())
    .run();
}
