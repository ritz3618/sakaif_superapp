/**
 * テスト用の D1 の代わり(Node の SQLite で動かす)。共通部分の SQL を、本物のデータベースで確かめるため。
 * D1 の使っている形(prepare / bind / all / first / run / batch)だけを用意する。
 */
import { DatabaseSync } from "node:sqlite";

type Value = string | number | null | Uint8Array;

class Statement {
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
    readonly values: Value[] = [],
  ) {}

  bind(...values: unknown[]): Statement {
    return new Statement(this.db, this.sql, values.map((v) => (typeof v === "boolean" ? Number(v) : (v as Value))));
  }

  async all<T>(): Promise<{ results: T[] }> {
    return { results: this.db.prepare(this.sql).all(...this.values) as T[] };
  }

  async first<T>(): Promise<T | null> {
    return (this.db.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
  }

  async run(): Promise<{ success: true; meta: { changes: number } }> {
    const result = this.db.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: Number(result.changes) } };
  }
}

export function createFakeD1(): D1Database {
  const db = new DatabaseSync(":memory:");
  const fake = {
    prepare: (sql: string) => new Statement(db, sql),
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
