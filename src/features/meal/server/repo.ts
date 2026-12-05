/** 食事記録のテーブルの読み書き(D1)。 */
import { escapeLike, normalizeSearch, searchTokens } from "../shared/search";
import type { Entry, Food, FoodKind, Goal, GoalMode, Nutrients, Provenance, SlotId } from "../shared/types";

const nowIso = () => new Date().toISOString();

// ---- 記録する人 ----

export interface PersonRow {
  id: number;
  user_id: number | null;
  name: string;
  snack_am: number;
  snack_pm: number;
  sort: number;
}

export async function listPeople(db: D1Database): Promise<PersonRow[]> {
  const rows = await db
    .prepare("SELECT id, user_id, name, snack_am, snack_pm, sort FROM meal_people WHERE deleted_at IS NULL ORDER BY sort, id")
    .all<PersonRow>();
  return rows.results;
}

export async function getPerson(db: D1Database, id: number): Promise<PersonRow | null> {
  return db
    .prepare("SELECT id, user_id, name, snack_am, snack_pm, sort FROM meal_people WHERE id = ? AND deleted_at IS NULL")
    .bind(id)
    .first<PersonRow>();
}

/**
 * ログインする家族に、記録する人の行が無ければ作る(本人が開く前でも、家族の分を記録できるように)。
 * 名前は、共通部分の表示名があればそれ、無ければ「名前未設定」(設定画面で変えられる)。
 */
export async function ensureLoginPeople(db: D1Database, users: readonly { id: number; displayName: string | null }[]): Promise<void> {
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
        .bind(u.id, u.displayName?.trim() || "名前未設定", at),
    ),
  );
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
  change: { name?: string; snackAm?: boolean; snackPm?: boolean },
): Promise<void> {
  const sets: string[] = [];
  const values: unknown[] = [];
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
  source_url: string | null;
  provenance: Provenance | null;
}

const FOOD_COLUMNS = "id, kind, name, brand, base_label, base_grams, kcal, protein, fat, carbs, source_url, provenance";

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

export const SEARCH_LIMIT = 50;

/**
 * 自前の食品のデータから探す。検索語を空白で分け、すべてを含むものを返す。
 * 並びは、名前が検索語で始まるもの → 最近よく記録したもの → 名前の短いもの。
 */
export async function searchFoods(db: D1Database, query: string, limit = SEARCH_LIMIT): Promise<Food[]> {
  const tokens = searchTokens(query);
  if (tokens.length === 0) return [];
  const where = tokens.map(() => "f.search_key LIKE ? ESCAPE '\\'").join(" AND ");
  const values = tokens.map((t) => `%${escapeLike(t)}%`);
  const rows = await db
    .prepare(
      `SELECT ${FOOD_COLUMNS.split(", ").map((c) => `f.${c}`).join(", ")},
         (SELECT COUNT(*) FROM meal_entries e WHERE e.food_id = f.id) AS uses
       FROM meal_foods f
       WHERE f.deleted_at IS NULL AND ${where}
       ORDER BY (f.search_key LIKE ? ESCAPE '\\') DESC, uses DESC, length(f.name), f.id
       LIMIT ?`,
    )
    .bind(...values, `${escapeLike(tokens[0]!)}%`, limit)
    .all<FoodRow>();
  return rows.results.map(toFood);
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
}

const ENTRY_COLUMNS = "id, person_id, date, slot, time, food_id, food_name, base_label, kcal, protein, fat, carbs, ratio, note";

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
});

export async function listEntries(db: D1Database, personId: number, date: string): Promise<Entry[]> {
  const rows = await db
    .prepare(`SELECT ${ENTRY_COLUMNS} FROM meal_entries WHERE person_id = ? AND date = ? ORDER BY COALESCE(time, '99:99'), id`)
    .bind(personId, date)
    .all<EntryRow>();
  return rows.results.map(toEntry);
}

export async function getEntry(db: D1Database, id: number): Promise<Entry | null> {
  const row = await db.prepare(`SELECT ${ENTRY_COLUMNS} FROM meal_entries WHERE id = ?`).bind(id).first<EntryRow>();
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

/** 食品の名前と栄養値の写しを持たせて記録する */
export async function insertEntry(db: D1Database, input: EntryInput, food: Food, userId: number): Promise<number> {
  const at = nowIso();
  const row = await db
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
    )
    .first<{ id: number }>();
  if (!row) throw new Error("記録を保存できませんでした");
  return row.id;
}

export async function updateEntry(
  db: D1Database,
  id: number,
  change: { date: string; slot: SlotId; time: string | null; ratio: number; note: string | null },
  userId: number,
): Promise<void> {
  await db
    .prepare("UPDATE meal_entries SET date = ?, slot = ?, time = ?, ratio = ?, note = ?, updated_by = ?, updated_at = ? WHERE id = ?")
    .bind(change.date, change.slot, change.time, change.ratio, change.note, userId, nowIso(), id)
    .run();
}

export async function deleteEntry(db: D1Database, id: number): Promise<void> {
  await db.prepare("DELETE FROM meal_entries WHERE id = ?").bind(id).run();
}

// ---- 目標 ----

interface GoalRow {
  person_id: number;
  effective_from: string;
  mode: GoalMode;
  weight: number | null;
  body_fat_target: number | null;
  protein_per_kg: number | null;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

const GOAL_COLUMNS = "person_id, effective_from, mode, weight, body_fat_target, protein_per_kg, kcal, protein, fat, carbs";

const toGoal = (r: GoalRow): Goal => ({
  personId: r.person_id,
  effectiveFrom: r.effective_from,
  mode: r.mode,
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

/** 目標を保存する。同じ日に何度直しても1行(その日から有効) */
export async function saveGoal(db: D1Database, goal: Goal, userId: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO meal_goals (person_id, weekday, effective_from, mode, weight, body_fat_target, protein_per_kg, kcal, protein, fat, carbs, updated_by, updated_at)
       VALUES (?, -1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(person_id, weekday, effective_from) DO UPDATE SET
         mode = excluded.mode, weight = excluded.weight, body_fat_target = excluded.body_fat_target, protein_per_kg = excluded.protein_per_kg,
         kcal = excluded.kcal, protein = excluded.protein, fat = excluded.fat, carbs = excluded.carbs,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    )
    .bind(
      goal.personId,
      goal.effectiveFrom,
      goal.mode,
      goal.weight,
      goal.bodyFatTarget,
      goal.proteinPerKg,
      goal.kcal,
      goal.protein,
      goal.fat,
      goal.carbs,
      userId,
      nowIso(),
    )
    .run();
}
