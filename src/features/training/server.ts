/**
 * 筋トレ記録のサーバー側(2026-12-16)。画面用の API:
 *   GET /home?month=YYYY-MM(ホーム)、GET /day/:date(その日)、GET /select/:date(種目の選択)
 *   GET /exercise/:date/:exerciseId(種目のセット・前回・自己ベスト)
 *   POST /sets、PATCH /sets/:id、DELETE /sets/:id、POST /copy(前回のコピー)
 *   POST /rest(休憩の終わりの通知を予約)、DELETE /rest(取り消す)
 */
import { cancelFeatureTimer, defineFeatureServer, featureContext, jstDate, scheduleFeatureTimer } from "../../core/server/feature-api";
import { messages } from "./messages";
import { findExercise } from "./shared/exercises";
import { addSet, buildDay, buildExercise, buildHome, buildSelect, copyLast, deleteSet, getSet, updateSet, type SetInputBody } from "./server/service";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
/** 重さ(kg)と回数(時間の種目は秒数)の上限 */
const MAX_WEIGHT = 1000;
const MAX_REPS = 3600;

function numberOrNull(value: unknown, max: number): number | null | undefined {
  if (value === null) return null;
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > max) return undefined;
  return Math.round(n * 100) / 100;
}

async function body(c: { req: { json(): Promise<unknown> } }): Promise<Record<string, unknown>> {
  const b = await c.req.json().catch(() => null);
  return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
}

/** 送られた値を読む。誤った値は null(エラー) */
function readInput(b: Record<string, unknown>): Partial<SetInputBody> | null {
  const out: Partial<SetInputBody> = {};
  for (const [key, max] of [
    ["weight", MAX_WEIGHT],
    ["reps", MAX_REPS],
    ["restSeconds", MAX_REPS],
  ] as const) {
    if (!(key in b)) continue;
    const v = numberOrNull(b[key], max);
    if (v === undefined) return null;
    out[key] = v;
  }
  return out;
}

export default defineFeatureServer({
  messages,
  routes(app) {
    app.get("/home", async (c) => {
      const today = jstDate(new Date());
      const month = c.req.query("month") ?? today.slice(0, 7);
      if (!MONTH.test(month)) return c.json({ error: "月の形が違います" }, 400);
      return c.json(await buildHome(featureContext(c), today, month));
    });

    app.get("/day/:date", async (c) => {
      const date = c.req.param("date");
      if (!DATE.test(date)) return c.json({ error: "日付の形が違います" }, 400);
      return c.json(await buildDay(featureContext(c), date));
    });

    app.get("/select/:date", async (c) => {
      const date = c.req.param("date");
      if (!DATE.test(date)) return c.json({ error: "日付の形が違います" }, 400);
      return c.json(await buildSelect(featureContext(c), date));
    });

    app.get("/exercise/:date/:exerciseId", async (c) => {
      const date = c.req.param("date");
      const exercise = findExercise(c.req.param("exerciseId"));
      if (!DATE.test(date) || !exercise) return c.json({ error: "日付か種目が違います" }, 400);
      return c.json(await buildExercise(featureContext(c), date, exercise));
    });

    app.post("/sets", async (c) => {
      const ctx = featureContext(c);
      const b = await body(c);
      const date = String(b.date ?? "");
      const exercise = findExercise(String(b.exerciseId ?? ""));
      const input = readInput(b);
      if (!DATE.test(date) || !exercise || !input) return c.json({ error: "入力が違います" }, 400);
      await addSet(ctx, date, exercise, { weight: input.weight ?? null, reps: input.reps ?? null, restSeconds: input.restSeconds ?? null });
      return c.json(await buildExercise(ctx, date, exercise));
    });

    app.patch("/sets/:id", async (c) => {
      const ctx = featureContext(c);
      const row = await getSet(ctx, Number(c.req.param("id")));
      const input = readInput(await body(c));
      if (!row) return c.json({ error: "そのセットはありません" }, 404);
      if (!input) return c.json({ error: "入力が違います" }, 400);
      await updateSet(ctx, row, input);
      return c.json(await buildExercise(ctx, row.date, findExercise(row.exercise_id)!));
    });

    app.delete("/sets/:id", async (c) => {
      const ctx = featureContext(c);
      const row = await getSet(ctx, Number(c.req.param("id")));
      if (!row) return c.json({ error: "そのセットはありません" }, 404);
      await deleteSet(ctx, row.id);
      return c.json(await buildExercise(ctx, row.date, findExercise(row.exercise_id)!));
    });

    app.post("/copy", async (c) => {
      const ctx = featureContext(c);
      const b = await body(c);
      const date = String(b.date ?? "");
      const exercise = findExercise(String(b.exerciseId ?? ""));
      if (!DATE.test(date) || !exercise) return c.json({ error: "入力が違います" }, 400);
      await copyLast(ctx, date, exercise);
      return c.json(await buildExercise(ctx, date, exercise));
    });

    // 休憩の終わりの通知を予約する。delaySeconds は、音と通知のときは休憩の秒数 + 少し(音が最後まで流れたら、画面が取り消す)
    app.post("/rest", async (c) => {
      const ctx = featureContext(c);
      const b = await body(c);
      const seconds = Number(b.seconds);
      const delaySeconds = Number(b.delaySeconds ?? b.seconds);
      const date = String(b.date ?? "");
      const exercise = findExercise(String(b.exerciseId ?? ""));
      if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600 || !Number.isInteger(delaySeconds) || delaySeconds < 1 || delaySeconds > 3600) {
        return c.json({ error: "秒数が違います" }, 400);
      }
      if (!DATE.test(date) || !exercise) return c.json({ error: "入力が違います" }, 400);
      const result = await scheduleFeatureTimer(ctx, messages, {
        key: "rest",
        delaySeconds,
        type: "rest_end",
        values: { 秒数: String(seconds), 種目: exercise.name },
        url: `/${ctx.feature.id}/day/${date}/ex/${exercise.id}/`,
        tag: "training-rest",
        ttlSeconds: 120,
      });
      return c.json({ scheduled: result !== null, fireAt: result?.fireAt ?? null });
    });

    app.delete("/rest", async (c) => c.json({ cancelled: await cancelFeatureTimer(featureContext(c), "rest") }));
  },
});
