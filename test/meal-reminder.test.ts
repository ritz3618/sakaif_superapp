/**
 * サカミル: 21時の「記録は済んだ？」の通知(2026-12-13)。架空のデータだけを使う。
 */
import { describe, expect, it } from "vitest";
import type { FeatureJobContext, NotifyRequest } from "../src/core/server/feature-api";
import { coreMigrations } from "../src/core/server/db/core-migrations";
import { applyMigrations } from "../src/core/server/db/migrate";
import { renderMessage } from "../src/core/shared/messages";
import { featureMigrations } from "../src/features/registry.migrations";
import meal from "../src/features/meal/feature";
import { messages } from "../src/features/meal/messages";
import { missingMainSlots, runMealReminder, slotList } from "../src/features/meal/server/reminder";
import { createFakeD1 } from "./helpers/fake-d1";

const NOW = "2026-12-13T00:00:00Z";

async function setup() {
  const db = createFakeD1();
  await applyMigrations(db, [...coreMigrations, ...featureMigrations]);
  const person = async (name: string, userId: number | null) =>
    (await db.prepare("INSERT INTO meal_people (user_id, name, created_at) VALUES (?, ?, ?) RETURNING id").bind(userId, name, NOW).first<{ id: number }>())!.id;
  const entry = (personId: number, date: string, slot: string) =>
    db
      .prepare(
        "INSERT INTO meal_entries (person_id, date, slot, food_id, food_name, base_label, kcal, protein, fat, carbs, ratio, created_at, updated_at) VALUES (?, ?, ?, 1, 'ごはん', '1杯', 250, 4, 0.5, 55, 100, ?, ?)",
      )
      .bind(personId, date, slot, NOW, NOW)
      .run();
  const sent: NotifyRequest[] = [];
  const run = (iso: string) =>
    runMealReminder({
      db,
      feature: meal,
      scheduledAt: new Date(iso),
      notify: async (request: NotifyRequest) => {
        sent.push(request);
        return [];
      },
    } as unknown as FeatureJobContext);
  return { db, person, entry, sent, run };
}

describe("21時の記録の確認", () => {
  it("記録の無い3食を朝・昼・夕の順に並べる(間食は聞かない)", () => {
    expect(missingMainSlots(new Set(["lunch", "snack"]))).toEqual(["breakfast", "dinner"]);
    expect(missingMainSlots(new Set(["breakfast", "lunch", "dinner"]))).toEqual([]);
    expect(slotList(["breakfast", "dinner"])).toBe("朝食・夕食");
  });

  it("21時(JST)より前は送らない。21時以降、3食のどれかが無い人にだけ、その人の今日の画面を開く通知を送る", async () => {
    const { person, entry, sent, run } = await setup();
    const papa = await person("パパ", 1);
    const mama = await person("ママ", 2);
    const child = await person("こども", null);
    await entry(papa, "2026-12-13", "breakfast");
    await entry(papa, "2026-12-13", "lunch");
    for (const slot of ["breakfast", "lunch", "dinner"]) await entry(mama, "2026-12-13", slot);
    await entry(child, "2026-12-13", "breakfast");

    await run("2026-12-13T11:55:00Z"); // 20:55 JST
    expect(sent).toEqual([]);

    await run("2026-12-13T12:00:00Z"); // 21:00 JST
    expect(sent).toEqual([
      {
        type: "unrecorded_meals",
        to: [1],
        dedupeKey: "unrecorded_meals:2026-12-13",
        values: { 未記録: "夕食" },
        url: `/meal/?person=${papa}`,
        tag: "meal-unrecorded_meals",
      },
    ]);
  });

  it("直近7日に記録が無い人(使っていない家族)と、ヘルスケアから取り込んだ合計がある日は送らない", async () => {
    const { db, person, entry, sent, run } = await setup();
    await person("使っていない人", 1);
    const old = await person("先週まで使っていた人", 2);
    await entry(old, "2026-12-06", "breakfast"); // 8日前
    const calomeal = await person("カロミルの日", 3);
    await entry(calomeal, "2026-12-12", "breakfast");
    await db.prepare("INSERT INTO meal_health_intake (person_id, date, kcal, updated_at) VALUES (?, ?, 1800, ?)").bind(calomeal, "2026-12-13", NOW).run();
    const active = await person("昨日だけ記録した人", 4);
    await entry(active, "2026-12-12", "dinner");

    await run("2026-12-13T14:59:00Z"); // 23:59 JST
    expect(sent.map((r) => [r.to, r.values])).toEqual([[[4], { 未記録: "朝食・昼食・夕食" }]]);
  });

  it("文面はさぶろーの口調で、タイトルは短い事実", () => {
    const message = renderMessage(messages.unrecorded_meals, 0, { 未記録: "昼食・夕食" });
    expect(message.title).toBe("昼食・夕食の記録がまだです");
    for (const body of messages.unrecorded_meals.bodies) {
      expect(body).toContain("{未記録}");
      expect(body).toContain("ﾎﾞｸ");
    }
  });
});
