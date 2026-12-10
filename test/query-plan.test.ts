/**
 * 読み取り行数の見張り(test/helpers/fake-d1.ts)が、2026-12-10 に D1 の無料枠を超えた書き方を見つけられること。
 */
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { planProblems } from "./helpers/fake-d1";

function weightsDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE meal_weights (id INTEGER PRIMARY KEY, person_id INTEGER NOT NULL, date TEXT NOT NULL, measured_at TEXT NOT NULL, kg REAL NOT NULL, body_fat REAL, UNIQUE (person_id, measured_at));
    CREATE INDEX meal_weights_person_date ON meal_weights(person_id, date);`);
  return db;
}

describe("読み取り行数の見張り", () => {
  it("相関サブクエリ(超過の原因になった書き方)を見つける", () => {
    const sql = `SELECT w.date, w.kg FROM meal_weights w WHERE w.person_id = ? AND w.date BETWEEN ? AND ?
      AND w.measured_at = (SELECT MIN(m.measured_at) FROM meal_weights m WHERE m.person_id = w.person_id AND m.date = w.date)`;
    expect(planProblems(weightsDb(), sql, [1, "2026-01-01", "2026-12-31"]).join(" ")).toContain("CORRELATED");
  });

  it("使うほど増える表の全件の読み取りを、別名を付けていても見つける", () => {
    expect(planProblems(weightsDb(), "SELECT w.kg FROM meal_weights w WHERE w.kg > ?", [60])).toEqual(["SCAN w"]);
  });

  it("索引で探す書き方と、理由を書いたものは通す", () => {
    const db = weightsDb();
    expect(planProblems(db, "SELECT date, kg, MIN(measured_at) FROM meal_weights WHERE person_id = ? AND date BETWEEN ? AND ? GROUP BY date", [1, "a", "b"])).toEqual([]);
    expect(planProblems(db, "/* plan-ok: 1回だけ */ SELECT kg FROM meal_weights", [])).toEqual([]);
  });
});
