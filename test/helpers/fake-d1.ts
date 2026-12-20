/**
 * テスト用の D1 の代わり(Node の SQLite で動かす)。共通部分の SQL を、本物のデータベースで確かめるため。
 * D1 の使っている形(prepare / bind / all / first / run / batch)だけを用意する。
 */
import { DatabaseSync } from "node:sqlite";

type Value = string | number | null | Uint8Array;

/**
 * 読み取り行数の見張り(2026-12-10。D1 の無料枠の1日500万行を超えた件の再発防止。引き継ぎメモの開発方針)。
 * D1 は「返した行」ではなく「読んだ(なめた)行」で数える。テストで実行した SQL ごとに、SQLite の実行計画
 * (EXPLAIN QUERY PLAN)を見て、次のものがあればテストを失敗させる:
 * - 相関サブクエリ(外側の行ごとに、内側をやり直す。行数の2乗で増えることがある)
 * - 使うほど増える表の、全件の読み取り(SCAN)。索引で探す(SEARCH)ように書く
 * どうしても要るときは、SQL の中に「/* plan-ok: 理由 *\/」と書く(理由をレビューで確かめる)。
 * 実行計画では、索引で探しつつ全期間を読む書き方(2026-12-20 の件)は見つからない。それは test/rows-read.test.ts が実測で見る。
 */
export const GROWING_TABLES = new Set([
  "core_records",
  "core_notification_log",
  "core_notification_seen",
  "meal_entries",
  "meal_weights",
  "meal_activity",
  "meal_exercise",
  "training_sets",
  "meal_foods",
  "meal_food_barcodes",
  "meal_health_intake",
  "meal_health_sent",
  "piyolog_daily",
  "weather_records",
  "weather_hours",
  "weather_place_log",
]);

const checked = new Set<string>();

/** SQL の実行計画のうち、読み取り行数が増えるもの(無ければ空) */
export function planProblems(db: DatabaseSync, sql: string, values: Value[] = []): string[] {
  if (sql.includes("plan-ok:") || !/^\s*(SELECT|WITH|UPDATE|DELETE|INSERT)/i.test(sql)) return [];
  let rows: { detail: string }[];
  try {
    rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...values) as { detail: string }[];
  } catch {
    return [];
  }
  // 実行計画は、別名(FROM meal_foods f の f)で表を書くので、別名から表の名前に直す
  const alias = new Map<string, string>();
  for (const m of sql.matchAll(/\b(?:FROM|JOIN)\s+(\w+)(?:\s+(?:AS\s+)?(\w+))?/gi)) {
    alias.set(m[1]!, m[1]!);
    if (m[2] && !/^(WHERE|JOIN|LEFT|INNER|ON|GROUP|ORDER|LIMIT|SET|VALUES|USING)$/i.test(m[2])) alias.set(m[2], m[1]!);
  }
  const scanned = (d: string) => {
    const m = /^SCAN (\w+)/.exec(d);
    return m ? (alias.get(m[1]!) ?? m[1]!) : null;
  };
  return rows.map((r) => r.detail).filter((d) => /CORRELATED/.test(d) || GROWING_TABLES.has(scanned(d) ?? ""));
}

function checkPlan(db: DatabaseSync, sql: string, values: Value[]) {
  if (checked.has(sql)) return;
  checked.add(sql);
  const bad = planProblems(db, sql, values);
  if (bad.length === 0) return;
  const message = `読み取り行数が増える SQL です(${bad.join(" / ")}): ${sql.replace(/\s+/g, " ").slice(0, 200)}`;
  if (process.env.PLAN_REPORT) console.log(`[plan] ${message}`);
  else throw new Error(message);
}

/**
 * 見張らない SQL: テストが確かめるために直接書いた SQL と、マイグレーション(1回しか動かない)。
 * prepare を呼んだ場所(この部品の外で、いちばん近いところ)で見分ける。
 */
function exemptCaller(): boolean {
  const frames = (new Error().stack ?? "").split("\n").slice(1).filter((l) => !l.includes("fake-d1"));
  const caller = frames.find((l) => /\.(ts|tsx|js)/.test(l)) ?? "";
  return /[\\/]test[\\/]/.test(caller) || /migrate\.ts/.test(caller);
}

class Statement {
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
    readonly values: Value[] = [],
    private readonly exempt = false,
  ) {}

  bind(...values: unknown[]): Statement {
    return new Statement(
      this.db,
      this.sql,
      values.map((v) => (typeof v === "boolean" ? Number(v) : (v as Value))),
      this.exempt,
    );
  }

  async all<T>(): Promise<{ results: T[] }> {
    if (!this.exempt) checkPlan(this.db, this.sql, this.values);
    return { results: this.db.prepare(this.sql).all(...this.values) as T[] };
  }

  async first<T>(): Promise<T | null> {
    if (!this.exempt) checkPlan(this.db, this.sql, this.values);
    return (this.db.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
  }

  async run<T>(): Promise<{ success: true; meta: { changes: number }; results: T[] }> {
    if (!this.exempt) checkPlan(this.db, this.sql, this.values);
    const statement = this.db.prepare(this.sql);
    // D1 の run() は all() と同じく、RETURNING の行を results に入れて返す(公式: run は all の別名として扱える)
    if (statement.columns().length > 0) {
      const results = statement.all(...this.values) as T[];
      return { success: true, meta: { changes: results.length }, results };
    }
    const result = statement.run(...this.values);
    return { success: true, meta: { changes: Number(result.changes) }, results: [] };
  }
}

export function createFakeD1(): D1Database {
  const db = new DatabaseSync(":memory:");
  const fake = {
    prepare: (sql: string) => new Statement(db, sql, [], exemptCaller()),
    async batch(statements: Statement[]) {
      db.exec("BEGIN");
      try {
        const results = [];
        for (const s of statements) results.push(await s.run());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    async exec(sql: string) {
      db.exec(sql);
      return { count: 0, duration: 0 };
    },
  };
  return fake as unknown as D1Database;
}
