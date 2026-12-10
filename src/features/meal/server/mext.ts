/**
 * 文部科学省「日本食品標準成分表（八訂）増補2023年」の取り込み(引き継ぎメモ 13-12)。
 * データは mext-data.ts(tools/mext-convert.py で Excel から作る)。約2,500行を、5分おきの定期実行で
 * 1,000行ずつ入れる(1回の処理の CPU 時間を小さく保つ。D1 の batch は、1回の問い合わせとして数えられる)。
 * 同じ食品番号は上書きする(版が変わったときに入れ直せるように)。食品の名前は、成分表の分類の見出しを除いて短くする。
 */
import { foodSearchKey } from "./repo";
import { normalizeSearch, SEARCH_KEY_VERSION } from "../shared/search";

/**
 * 取り込むデータの版。mext-data.ts を作り直したら変える(変えると、次の定期実行から入れ直す)。
 * 2023 = 八訂増補2023年、20260327 = 元の Excel の公開日。
 */
export const MEXT_VERSION = "2023-20260327";

export interface MextFood {
  /** 食品番号(例: 01088) */
  code: string;
  /** 成分表の食品名そのまま(例: こめ ［水稲めし］ 精白米 うるち米) */
  fullName: string;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

/** mext-data.ts の TSV を読む */
export function parseMext(tsv: string): MextFood[] {
  const foods: MextFood[] = [];
  for (const line of tsv.split("\n")) {
    if (!line) continue;
    const [code, fullName, kcal, protein, fat, carbs] = line.split("\t");
    if (!code || !fullName) continue;
    foods.push({ code, fullName, kcal: Number(kcal), protein: Number(protein), fat: Number(fat), carbs: Number(carbs) });
  }
  return foods;
}

/**
 * 画面に出す名前。成分表の分類の見出し(＜畜肉類＞・名前の前の（まぐろ類）・［パン類］)を除き、［ ］のかっこを外す。
 * 名前の後ろの（ ）(例: （添付調味料等を含むもの）)は、中身の説明なので残す。
 * 例: 「＜畜肉類＞ ぶた ［大型種肉］ もも 脂身つき 生」→「ぶた 大型種肉 もも 脂身つき 生」
 */
export function mextDisplayName(fullName: string): string {
  const parts: string[] = [];
  for (const t of fullName.split(/\s+/)) {
    if (!t || /^＜.*＞$/.test(t) || /^［.*類］$/.test(t)) continue;
    if (parts.length === 0 && /^（.*）$/.test(t)) continue;
    parts.push(t.replace(/^［(.*)］$/, "$1"));
  }
  return parts.join(" ") || fullName;
}

/** 検索用の文字列。分類の見出しも含めて探せるように、成分表の名前そのままから作る */
export function mextSearchKey(fullName: string): string {
  return normalizeSearch(fullName);
}

export const MEXT_CHUNK = 1000;
/** 1文で入れる行数(D1 の1文あたりの値は 100 個まで。1行 9 個) */
const ROWS_PER_STATEMENT = 11;

interface ImportRow {
  version: string;
  next_row: number;
  done_at: string | null;
}

async function progress(db: D1Database, source: string): Promise<ImportRow | null> {
  return db.prepare("SELECT version, next_row, done_at FROM meal_imports WHERE source = ?").bind(source).first<ImportRow>();
}

function saveProgress(db: D1Database, source: string, version: string, nextRow: number, done: boolean, at: string): D1PreparedStatement {
  return db
    .prepare(
      "INSERT INTO meal_imports (source, version, next_row, done_at, updated_at) VALUES (?, ?, ?, ?, ?) " +
        "ON CONFLICT(source) DO UPDATE SET version = excluded.version, next_row = excluded.next_row, done_at = excluded.done_at, updated_at = excluded.updated_at",
    )
    .bind(source, version, nextRow, done ? at : null, at);
}

/** 成分表の版(検索用の文字列の作り方が変わったら、成分表も入れ直す) */
function mextVersion(): string {
  return `${MEXT_VERSION}/k${SEARCH_KEY_VERSION}`;
}

/**
 * 成分表を1回分(最大 MEXT_CHUNK 行)入れる。すべて入っていれば何もしない。
 * 戻り値: 入れた行数と、すべて入ったか。
 */
export async function importMextChunk(db: D1Database, tsv: string, at = new Date().toISOString()): Promise<{ imported: number; done: boolean }> {
  const version = mextVersion();
  const row = await progress(db, "mext");
  if (row?.version === version && row.done_at) return { imported: 0, done: true };
  const start = row?.version === version ? row.next_row : 0;
  const foods = parseMext(tsv);
  const chunk = foods.slice(start, start + MEXT_CHUNK);
  const statements: D1PreparedStatement[] = [];
  for (let i = 0; i < chunk.length; i += ROWS_PER_STATEMENT) {
    const rows = chunk.slice(i, i + ROWS_PER_STATEMENT);
    statements.push(
      db
        .prepare(
          "INSERT INTO meal_foods (kind, name, brand, base_label, base_grams, kcal, protein, fat, carbs, source_ref, source_url, provenance, search_key, created_at, updated_at) VALUES " +
            rows.map(() => "('mext', ?, NULL, '100g', 100, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)").join(", ") +
            " ON CONFLICT(kind, source_ref) WHERE source_ref IS NOT NULL DO UPDATE SET name = excluded.name, kcal = excluded.kcal, " +
            "protein = excluded.protein, fat = excluded.fat, carbs = excluded.carbs, search_key = excluded.search_key, updated_at = excluded.updated_at",
        )
        .bind(
          ...rows.flatMap((f) => [mextDisplayName(f.fullName), f.kcal, f.protein, f.fat, f.carbs, f.code, mextSearchKey(f.fullName), at, at]),
        ),
    );
  }
  const next = start + chunk.length;
  const done = next >= foods.length;
  statements.push(saveProgress(db, "mext", version, next, done, at));
  await db.batch(statements);
  return { imported: chunk.length, done };
}

/**
 * 定期実行から呼ぶ。終わっていない取り込みを1回分だけ進める。すべて終わっていれば、問い合わせ1回で戻る
 * (成分表のデータ(約190KB)は、入れるときだけ読み込む)。
 */
export async function runImports(db: D1Database, loadTsv: () => Promise<string>): Promise<void> {
  const rows = await db.prepare("SELECT source, version, done_at FROM meal_imports").all<{ source: string; version: string; done_at: string | null }>();
  const done = (source: string, version: string) => rows.results.some((r) => r.source === source && r.version === version && r.done_at);
  if (!done("search_key", String(SEARCH_KEY_VERSION))) await rebuildSearchKeys(db);
  if (!done("mext", mextVersion())) await importMextChunk(db, await loadTsv());
}

/**
 * 検索用の文字列の作り方を変えたときに、成分表以外の食品(手入力など)の検索用の文字列を作り直す。
 * 家族が入れた食品は多くても数百行なので、1回で済ませる。
 */
export async function rebuildSearchKeys(db: D1Database, at = new Date().toISOString()): Promise<number> {
  const version = String(SEARCH_KEY_VERSION);
  const row = await progress(db, "search_key");
  if (row?.version === version && row.done_at) return 0;
  const foods = await db
    .prepare("/* plan-ok: 検索用の文字列の作り方を変えたときに1回だけ */ SELECT id, name, brand FROM meal_foods WHERE kind <> 'mext'")
    .all<{ id: number; name: string; brand: string | null }>();
  const statements = foods.results.map((f) =>
    db.prepare("UPDATE meal_foods SET search_key = ? WHERE id = ?").bind(foodSearchKey(f.name, f.brand), f.id),
  );
  statements.push(saveProgress(db, "search_key", version, foods.results.length, true, at));
  await db.batch(statements);
  return foods.results.length;
}
