/**
 * 筋トレ記録のサーバー側(2026-12-16)。画面用の API:
 *   GET /home?month=YYYY-MM(ホーム)、GET /history?month=YYYY-MM(部位ごとのカレンダー)、GET /day/:date(その日)、GET /select/:date(種目の選択)
 *   GET /exercise/:date/:exerciseId(種目のセット・前回・自己ベスト)、GET /recommend/:exerciseId(推奨セット数。PR #97)
 *   POST /sets、PATCH /sets/:id、DELETE /sets/:id、POST /copy(前回のコピー)。セットには種類(kind: up・drop)とメモ(memo)も送れる(PR #96)
 *   POST /rest(休憩の終わりの通知を予約)、DELETE /rest(取り消す)
 *   GET /catalog(本人の種目の一覧)、POST /exercises・PATCH /exercises/:id・DELETE /exercises/:id(本人が足す種目)、
 *   PUT /note(種目の共通のメモ。PR #98)、PUT /parts/:exerciseId(種目の部位を変える)、PUT /grouped(下の部位で区切って出す上の部位)、PUT /targets(部位の目標)
 *   GET /latest(いちばん最近の日と種目。ウィジェットの「続き」)
 *   GET /family(切り替えられる家族)。ヘッダー X-Training-Person で、家族の分を記録できる(server/person.ts。定点写真と休憩の通知は本人だけ)
 *   POST /import(今のアプリの過去の記録の取り込み。reset: true で、前に取り込んだ分を消してから)
 * セットを足す・直す・消すと、その日の時間とメッツを共通データに書く(サカミルが消費カロリーに使う)。
 * 種目の部位を変えると、その種目をやった日を書き直す。数え方の版(ENERGY_VERSION)が変わったら、ホームを開いたときにすべての日を書き直す。
 */
import { runDueReminder } from "./server/due";
import { actorContext, familyList, isProxy, switchPerson } from "./server/person";
import { widgetPanel } from "./server/widgetData";
import {
  addPhoto,
  base64ToBytes,
  buildAnalysis,
  deletePhoto,
  homeExtras,
  jpegSize,
  listPhotos,
  photoBytes,
  PHOTO_MAX_BYTES,
  PHOTO_MAX_SIDE,
  buildRecommendation,
  setContest,
  setPhase,
} from "./server/physique";
import { CONTEST_NAME_MAX, CONTEST_PLACE_MAX, isPhaseKind } from "./shared/analysis";
import { cancelFeatureTimer, defineFeatureServer, featureContext, jstDate, listFamilyUsers, scheduleFeatureTimer } from "../../core/server/feature-api";
import { messages } from "./messages";
import { CUSTOM_NAME_MAX, findBuiltinExercise, isMajorPart, isRecordMethod, parsePartKey, parseTargetOverrides, SHOWN_MAX_PER_PART, type MajorPartId } from "./shared/exercises";
import { WIDGET_PARTS_MAX } from "./shared/catalog";
import { EXERCISE_NOTE_MAX, SET_KINDS, SET_MEMO_MAX, type ImportDay, type SetKind } from "./shared/types";
import {
  addCustomExercise,
  addSet,
  buildDay,
  buildExercise,
  buildHistory,
  buildHome,
  buildSelect,
  clearImported,
  copyLast,
  customRowId,
  deleteCustomExercise,
  deleteSet,
  getSet,
  hasSets,
  importDays,
  loadCatalog,
  loadCatalogData,
  setGroupedMajors,
  setPartOverride,
  setShownExercises,
  setTargets,
  setWidgetParts,
  refreshDaySummariesIfOld,
  rewriteDaySummariesOf,
  updateCustomExercise,
  updateSet,
  writeDaySummary,
  type CustomExerciseInput,
  type SetInputBody,
  cleanTag,
  setDayTag,
  setExerciseNote,
  TAG_MAX,
  todayTime,
} from "./server/service";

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
  // RIR は 0〜3 の整数(3 は「3回以上」)か空
  if ("rir" in b) {
    if (b.rir !== null && !(Number.isInteger(b.rir) && (b.rir as number) >= 0 && (b.rir as number) <= 3)) return null;
    out.rir = b.rir as number | null;
  }
  // セットの種類(PR #96): アップ・ドロップか空
  if ("kind" in b) {
    if (b.kind !== null && !SET_KINDS.includes(b.kind as SetKind)) return null;
    out.kind = b.kind as SetKind | null;
  }
  // メモ(PR #96): 前後の空白を除き、100文字まで。改行などの制御文字は空白にする。空はなし
  if ("memo" in b) {
    if (b.memo !== null && typeof b.memo !== "string") return null;
    const memo = typeof b.memo === "string" ? b.memo.replace(/[\u0000-\u001f\u007f]/g, " ").trim() : "";
    if ([...memo].length > SET_MEMO_MAX) return null;
    out.memo = memo === "" ? null : memo;
  }
  return out;
}

/** 種目の名前(前後の空白を除き、1〜40文字。制御文字なし) */
function readName(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const name = v.trim();
  return name.length > 0 && name.length <= CUSTOM_NAME_MAX && !/[\u0000-\u001f\u007f]/.test(name) ? name : null;
}

/** 部位のキー(決まっている下の部位か「c:<上の部位>:<名前>」)。名前が決まっている部位と同じなら、そのキーにそろえる */
function readPart(v: unknown): string | null {
  return typeof v === "string" ? (parsePartKey(v)?.id ?? null) : null;
}

/** 体重の係数(0.1〜1.5)。自重の種目だけ */
function readFactor(v: unknown): number | null | undefined {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0.1 && n <= 1.5 ? Math.round(n * 100) / 100 : undefined;
}

/** 取り込みの1回あたりの上限(画面が分けて送る) */
const IMPORT_MAX_DAYS = 120;
const IMPORT_MAX_SETS = 4000;

function readImportDays(v: unknown, known: (id: string) => boolean): ImportDay[] | null {
  if (!Array.isArray(v) || v.length > IMPORT_MAX_DAYS) return null;
  const days: ImportDay[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const d of v as unknown[]) {
    if (!d || typeof d !== "object") return null;
    const { date, exercises } = d as Record<string, unknown>;
    if (typeof date !== "string" || !DATE.test(date) || seen.has(date) || !Array.isArray(exercises)) return null;
    seen.add(date);
    const exs: ImportDay["exercises"] = [];
    const exSeen = new Set<string>();
    for (const e of exercises as unknown[]) {
      if (!e || typeof e !== "object") return null;
      const { exerciseId, sets } = e as Record<string, unknown>;
      if (typeof exerciseId !== "string" || !known(exerciseId) || exSeen.has(exerciseId) || !Array.isArray(sets) || sets.length === 0) return null;
      exSeen.add(exerciseId);
      const list: ImportDay["exercises"][number]["sets"] = [];
      for (const s of sets as unknown[]) {
        if (!Array.isArray(s) || s.length !== 2) return null;
        const weight = numberOrNull(s[0], MAX_WEIGHT);
        const reps = numberOrNull(s[1], MAX_REPS);
        if (weight === undefined || reps === undefined || reps === null || reps <= 0) return null;
        list.push([weight, reps]);
      }
      total += list.length;
      exs.push({ exerciseId, sets: list });
    }
    days.push({ date, exercises: exs });
  }
  return total <= IMPORT_MAX_SETS ? days : null;
}

export default defineFeatureServer({
  messages,
  /** iPhone のウィジェットの「筋トレ」パネル(Parameter に「筋トレ」。使っている本人の分。2026-12-19。server/widget.ts) */
  async widget(ctx, now) {
    return { panels: [await widgetPanel(ctx, jstDate(now))] };
  },
  // 「そろそろ」の通知(1日1回。server/due.ts)
  scheduled: {
    async run(ctx) {
      await runDueReminder(ctx);
    },
  },
  routes(app) {
    // 家族の分の記録: ヘッダー X-Training-Person があれば、記録の持ち主をその人に入れ替える(server/person.ts)
    app.use("*", switchPerson);

    // 切り替えられる家族(ログインしたことのある人)。self が本人
    app.get("/family", async (c) => {
      const actor = actorContext(featureContext(c));
      return c.json({ people: familyList(await listFamilyUsers(actor.db), actor.user.id) });
    });

    // 定点写真は本人だけ(ほかの家族の分は見ない・撮らない)
    app.use("*", async (c, next) => (isProxy(featureContext(c)) && /\/photos(\/|$)/.test(c.req.path) ? c.json({ error: "定点写真は本人だけです" }, 403) : next()));

    app.get("/home", async (c) => {
      const today = jstDate(new Date());
      const month = c.req.query("month") ?? today.slice(0, 7);
      if (!MONTH.test(month)) return c.json({ error: "月の形が違います" }, 400);
      const ctx = featureContext(c);
      // 時間とメッツの数え方を変えたあと、最初に開いたときに、すべての日を数え直す(サカミルの消費カロリーに効く)
      await refreshDaySummariesIfOld(ctx);
      const [home, extras] = await Promise.all([buildHome(ctx, today, month), homeExtras(ctx, today)]);
      return c.json({ ...home, ...extras });
    });

    // ---- 分析と指標・フィジーク向け(段階6・7。server/physique.ts) ----

    app.get("/analysis", async (c) => c.json(await buildAnalysis(featureContext(c), jstDate(new Date()))));

    // 期分け: 始まる日と種類(増量期・減量期・調整期)。kind が空なら、その日の期分けを消す
    app.put("/phases", async (c) => {
      const ctx = featureContext(c);
      const b = await body(c);
      const start = String(b.start ?? "");
      const kind = b.kind === null ? null : isPhaseKind(b.kind) ? b.kind : undefined;
      if (!DATE.test(start) || kind === undefined) return c.json({ error: "入力が違います" }, 400);
      await setPhase(ctx, start, kind);
      return c.json(await buildAnalysis(ctx, jstDate(new Date())));
    });

    // 大会の日・大会名・場所(空なら消す。名前と場所は 2026-12-21)
    app.put("/contest", async (c) => {
      const ctx = featureContext(c);
      const b = await body(c);
      const date = b.date === null || b.date === "" || b.date === undefined ? null : String(b.date);
      if (date !== null && !DATE.test(date)) return c.json({ error: "日付の形が違います" }, 400);
      const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) || null : null);
      await setContest(ctx, { date, name: text(b.name, CONTEST_NAME_MAX), place: text(b.place, CONTEST_PLACE_MAX) });
      return c.json(await buildAnalysis(ctx, jstDate(new Date())));
    });

    // 定点写真(本人だけ)。画面側で長い辺を 1200px の JPEG にしてから、base64 で送る
    app.get("/photos", async (c) => c.json(await listPhotos(featureContext(c))));

    app.post("/photos", async (c) => {
      const ctx = featureContext(c);
      const b = await body(c);
      const date = String(b.date ?? "");
      const bytes = typeof b.data === "string" ? base64ToBytes(b.data) : null;
      if (!DATE.test(date) || !bytes) return c.json({ error: "写真がありません" }, 400);
      if (bytes.length > PHOTO_MAX_BYTES) return c.json({ error: "写真が大きすぎます" }, 400);
      const size = jpegSize(bytes);
      if (!size) return c.json({ error: "JPEG の写真にしてください" }, 400);
      if (size.width > PHOTO_MAX_SIDE || size.height > PHOTO_MAX_SIDE) return c.json({ error: "写真が大きすぎます" }, 400);
      await addPhoto(ctx, date, bytes, size);
      return c.json(await listPhotos(ctx));
    });

    app.get("/photos/:id", async (c) => {
      const bytes = await photoBytes(featureContext(c), Number(c.req.param("id")));
      if (!bytes) return c.json({ error: "写真がありません" }, 404);
      return new Response(bytes, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=31536000, immutable" } });
    });

    app.delete("/photos/:id", async (c) => {
      const ctx = featureContext(c);
      await deletePhoto(ctx, Number(c.req.param("id")));
      return c.json(await listPhotos(ctx));
    });

    app.get("/history", async (c) => {
      const today = jstDate(new Date());
      const q = c.req.query("month");
      const month = q && MONTH.test(q) ? q : today.slice(0, 7);
      return c.json(await buildHistory(featureContext(c), today, month));
    });

    // 今日のトレーニング時間(人のタブの行の右端。2026-12-27)
    app.get("/today-time", async (c) => {
      const ctx = featureContext(c);
      return c.json(await todayTime(ctx, await loadCatalog(ctx), jstDate(new Date())));
    });

    app.get("/day/:date", async (c) => {
      const date = c.req.param("date");
      if (!DATE.test(date)) return c.json({ error: "日付の形が違います" }, 400);
      const ctx = featureContext(c);
      return c.json(await buildDay(ctx, await loadCatalog(ctx), date, jstDate(new Date())));
    });

    app.get("/select/:date", async (c) => {
      const date = c.req.param("date");
      if (!DATE.test(date)) return c.json({ error: "日付の形が違います" }, 400);
      return c.json(await buildSelect(featureContext(c), date));
    });

    app.get("/exercise/:date/:exerciseId", async (c) => {
      const ctx = featureContext(c);
      const cat = await loadCatalog(ctx);
      const date = c.req.param("date");
      const exercise = cat.find(c.req.param("exerciseId"));
      const tag = cleanTag(c.req.query("tag") ?? null);
      if (!DATE.test(date) || !exercise || tag === undefined) return c.json({ error: "日付か種目が違います" }, 400);
      return c.json(await buildExercise(ctx, cat, date, exercise, tag));
    });

    // 種目の共通のメモ(PR #98)。空なら消す
    app.put("/note", async (c) => {
      const ctx = featureContext(c);
      const cat = await loadCatalog(ctx);
      const b = await body(c);
      const exercise = cat.find(String(b.exerciseId ?? ""));
      const date = String(b.date ?? "");
      if (!exercise || !DATE.test(date) || (b.note !== null && typeof b.note !== "string")) return c.json({ error: "入力が違います" }, 400);
      const note = typeof b.note === "string" ? b.note.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim() : "";
      if ([...note].length > EXERCISE_NOTE_MAX) return c.json({ error: `メモは${EXERCISE_NOTE_MAX}文字までです` }, 400);
      await setExerciseNote(ctx, exercise.id, note === "" ? null : note);
      return c.json(await buildExercise(ctx, cat, date, exercise, cleanTag(b.tag ?? null) ?? null));
    });

    // 種目の推奨セット数(PR #97)。記録の画面のいちばん下に出す
    app.get("/recommend/:exerciseId", async (c) => {
      const ctx = featureContext(c);
      const cat = await loadCatalog(ctx);
      const exercise = cat.find(c.req.param("exerciseId"));
      if (!exercise) return c.json({ error: "その種目はありません" }, 404);
      return c.json(await buildRecommendation(ctx, cat, exercise, jstDate(new Date())));
    });

    // その日のその種目のタグを変える(セットがあれば、全部のセットを変える。無ければ、比べる相手だけ変えて返す)
    app.put("/tag", async (c) => {
      const ctx = featureContext(c);
      const cat = await loadCatalog(ctx);
      const b = await body(c);
      const date = String(b.date ?? "");
      const exercise = cat.find(String(b.exerciseId ?? ""));
      const tag = cleanTag(b.tag ?? null);
      if (!DATE.test(date) || !exercise) return c.json({ error: "入力が違います" }, 400);
      if (tag === undefined) return c.json({ error: `タグは${TAG_MAX}文字までです` }, 400);
      await setDayTag(ctx, date, exercise.id, tag);
      return c.json(await buildExercise(ctx, cat, date, exercise, tag));
    });

    app.post("/sets", async (c) => {
      const ctx = featureContext(c);
      const cat = await loadCatalog(ctx);
      const b = await body(c);
      const date = String(b.date ?? "");
      const exercise = cat.find(String(b.exerciseId ?? ""));
      const input = readInput(b);
      const tag = cleanTag(b.tag ?? null);
      if (!DATE.test(date) || !exercise || !input || tag === undefined) return c.json({ error: "入力が違います" }, 400);
      await addSet(ctx, date, exercise, { weight: input.weight ?? null, reps: input.reps ?? null, restSeconds: input.restSeconds ?? null, kind: input.kind ?? null }, tag);
      await writeDaySummary(ctx, cat, date);
      return c.json(await buildExercise(ctx, cat, date, exercise));
    });

    app.patch("/sets/:id", async (c) => {
      const ctx = featureContext(c);
      const cat = await loadCatalog(ctx);
      const row = await getSet(ctx, Number(c.req.param("id")));
      const input = readInput(await body(c));
      const exercise = row ? cat.find(row.exercise_id) : undefined;
      if (!row || !exercise) return c.json({ error: "そのセットはありません" }, 404);
      if (!input) return c.json({ error: "入力が違います" }, 400);
      await updateSet(ctx, exercise, row, input);
      await writeDaySummary(ctx, cat, row.date);
      return c.json(await buildExercise(ctx, cat, row.date, exercise));
    });

    app.delete("/sets/:id", async (c) => {
      const ctx = featureContext(c);
      const cat = await loadCatalog(ctx);
      const row = await getSet(ctx, Number(c.req.param("id")));
      const exercise = row ? cat.find(row.exercise_id) : undefined;
      if (!row || !exercise) return c.json({ error: "そのセットはありません" }, 404);
      await deleteSet(ctx, row.id);
      await writeDaySummary(ctx, cat, row.date);
      return c.json(await buildExercise(ctx, cat, row.date, exercise));
    });

    app.post("/copy", async (c) => {
      const ctx = featureContext(c);
      const cat = await loadCatalog(ctx);
      const b = await body(c);
      const date = String(b.date ?? "");
      const exercise = cat.find(String(b.exerciseId ?? ""));
      const tag = cleanTag(b.tag ?? null);
      if (!DATE.test(date) || !exercise || tag === undefined) return c.json({ error: "入力が違います" }, 400);
      await copyLast(ctx, cat, date, exercise, tag);
      return c.json(await buildExercise(ctx, cat, date, exercise));
    });

    // 休憩の終わりの通知を予約する。delaySeconds は、音と通知のときは休憩の秒数 + 少し(音が最後まで流れたら、画面が取り消す)
    // 休憩の通知は、使っている本人に届く(家族の分を記録していても)
    app.post("/rest", async (c) => {
      const ctx = actorContext(featureContext(c));
      const b = await body(c);
      const seconds = Number(b.seconds);
      const delaySeconds = Number(b.delaySeconds ?? b.seconds);
      const date = String(b.date ?? "");
      const exercise = (await loadCatalog(ctx)).find(String(b.exerciseId ?? ""));
      if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600 || !Number.isInteger(delaySeconds) || delaySeconds < 1 || delaySeconds > 3600) {
        return c.json({ error: "秒数が違います" }, 400);
      }
      if (!DATE.test(date) || !exercise) return c.json({ error: "入力が違います" }, 400);
      // 休憩の終わりの通知をオフにしていれば予約しない(PR #93。ユーザー決定「通知の種類ごとにオン/オフ」)
      if ((await ctx.settings.get("notifyRest", ctx.user.id)) === false) return c.json({ scheduled: false, fireAt: null });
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

    app.delete("/rest", async (c) => c.json({ cancelled: await cancelFeatureTimer(actorContext(featureContext(c)), "rest") }));

    // ---- 本人の種目の一覧 ----

    app.get("/catalog", async (c) => c.json(await loadCatalogData(featureContext(c))));

    app.post("/exercises", async (c) => {
      const ctx = featureContext(c);
      const b = await body(c);
      const name = readName(b.name);
      const part = readPart(b.part);
      const method = isRecordMethod(b.method) ? b.method : null;
      const factor = readFactor(b.bodyFactor);
      if (!name || !part || !method || factor === undefined) return c.json({ error: "入力が違います" }, 400);
      const bodyweight = method === "bodyweight" || method === "bodyweight_unilateral";
      const id = await addCustomExercise(ctx, { name, part, method, bodyFactor: bodyweight ? (factor ?? 1) : null });
      return c.json({ id, catalog: await loadCatalogData(ctx) });
    });

    app.patch("/exercises/:id", async (c) => {
      const ctx = featureContext(c);
      const exerciseId = c.req.param("id");
      const rowId = customRowId(exerciseId);
      const cat = await loadCatalog(ctx);
      const current = cat.find(exerciseId);
      if (rowId === null || !current?.custom) return c.json({ error: "その種目はありません" }, 404);
      const b = await body(c);
      const patch: Partial<CustomExerciseInput> = {};
      if ("name" in b) {
        const name = readName(b.name);
        if (!name) return c.json({ error: "名前が違います" }, 400);
        patch.name = name;
      }
      if ("part" in b) {
        const part = readPart(b.part);
        if (!part) return c.json({ error: "部位が違います" }, 400);
        patch.part = part;
      }
      if ("method" in b || "bodyFactor" in b) {
        const method = "method" in b ? (isRecordMethod(b.method) ? b.method : null) : current.method;
        const factor = readFactor(b.bodyFactor);
        if (!method || factor === undefined) return c.json({ error: "記録の仕方が違います" }, 400);
        if (await hasSets(ctx, exerciseId)) return c.json({ error: "記録がある種目は、記録の仕方を変えられません" }, 409);
        const bodyweight = method === "bodyweight" || method === "bodyweight_unilateral";
        patch.method = method;
        patch.bodyFactor = bodyweight ? (factor ?? current.bodyFactor ?? 1) : null;
      }
      await updateCustomExercise(ctx, rowId, patch);
      // 部位が変わると、その種目をやった日のメッツが変わる
      if (patch.part && patch.part !== current.part) await rewriteDaySummariesOf(ctx, await loadCatalog(ctx), exerciseId);
      return c.json({ id: exerciseId, catalog: await loadCatalogData(ctx) });
    });

    app.delete("/exercises/:id", async (c) => {
      const ctx = featureContext(c);
      const exerciseId = c.req.param("id");
      const rowId = customRowId(exerciseId);
      if (rowId === null) return c.json({ error: "その種目はありません" }, 404);
      if (await hasSets(ctx, exerciseId)) return c.json({ error: "記録がある種目は消せません" }, 409);
      await deleteCustomExercise(ctx, rowId);
      return c.json({ catalog: await loadCatalogData(ctx) });
    });

    // 決まっている種目の部位を変える(part: null か初期値で、初期値に戻す)
    app.put("/parts/:exerciseId", async (c) => {
      const ctx = featureContext(c);
      const exercise = findBuiltinExercise(c.req.param("exerciseId"));
      if (!exercise) return c.json({ error: "その種目はありません" }, 404);
      const b = await body(c);
      const part = b.part === null ? null : readPart(b.part);
      if (part === null && b.part !== null) return c.json({ error: "部位が違います" }, 400);
      await setPartOverride(ctx, exercise.id, part === exercise.part ? null : part);
      const cat = await loadCatalog(ctx);
      // 部位が変わると、その種目をやった日のメッツが変わる
      await rewriteDaySummariesOf(ctx, cat, exercise.id);
      return c.json({ catalog: cat.data });
    });

    app.put("/grouped", async (c) => {
      const ctx = featureContext(c);
      const b = await body(c);
      const list = Array.isArray(b.grouped) ? (b.grouped as unknown[]) : null;
      if (!list || list.length > 20) return c.json({ error: "入力が違います" }, 400);
      const majors: MajorPartId[] = [];
      for (const v of list) {
        if (typeof v !== "string" || !isMajorPart(v)) return c.json({ error: "部位が違います" }, 400);
        if (!majors.includes(v)) majors.push(v);
      }
      await setGroupedMajors(ctx, majors);
      return c.json({ catalog: await loadCatalogData(ctx) });
    });

    // 標準で出す種目(上の部位ごと、最大10。2026-12-17)。ids が null なら初期値に戻す
    app.put("/shown/:major", async (c) => {
      const ctx = featureContext(c);
      const major = c.req.param("major");
      if (!isMajorPart(major)) return c.json({ error: "部位が違います" }, 400);
      const b = await body(c);
      if (b.ids === null) {
        await setShownExercises(ctx, major, null);
        return c.json({ catalog: await loadCatalogData(ctx) });
      }
      const list = Array.isArray(b.ids) ? (b.ids as unknown[]) : null;
      if (!list || list.length > SHOWN_MAX_PER_PART) return c.json({ error: `標準で出す種目は${SHOWN_MAX_PER_PART}までです` }, 400);
      const cat = await loadCatalog(ctx);
      const ids: string[] = [];
      for (const v of list) {
        const e = typeof v === "string" ? cat.find(v) : undefined;
        if (!e || parsePartKey(e.part)?.major !== major) return c.json({ error: "種目が違います" }, 400);
        if (!ids.includes(e.id)) ids.push(e.id);
      }
      await setShownExercises(ctx, major, ids);
      return c.json({ catalog: await loadCatalogData(ctx) });
    });

    // 部位の目標(分け方・間隔の目安・7日間のセット数。2026-12-17 PR #93)。targets が null なら初期値に戻す
    app.put("/targets", async (c) => {
      const ctx = featureContext(c);
      const b = await body(c);
      if (b.targets === null) {
        await setTargets(ctx, null);
        return c.json({ catalog: await loadCatalogData(ctx) });
      }
      const t = parseTargetOverrides(b.targets);
      if (!t) return c.json({ error: "目標の値が違います(間隔は1〜30日、セット数は0〜60で、下限は上限以下)" }, 400);
      await setTargets(ctx, t);
      return c.json({ catalog: await loadCatalogData(ctx) });
    });

    // iPhone のウィジェットに出す部位(目標のキー、10まで。2026-12-19)。parts が null か空なら自動(8つ)に戻す。
    // 目標のキーかどうかは見る(あとで目標を変えて無くなったキーは、出すときに飛ばす)
    app.put("/widget-parts", async (c) => {
      const ctx = featureContext(c);
      const b = await body(c);
      if (b.parts === null) {
        await setWidgetParts(ctx, null);
        return c.json({ catalog: await loadCatalogData(ctx) });
      }
      const list = Array.isArray(b.parts) ? (b.parts as unknown[]) : null;
      if (!list || list.length > WIDGET_PARTS_MAX) return c.json({ error: `ウィジェットに出す部位は${WIDGET_PARTS_MAX}までです` }, 400);
      const known = new Set((await loadCatalog(ctx)).targets.map((t) => t.key));
      const keys: string[] = [];
      for (const v of list) {
        if (typeof v !== "string" || !known.has(v)) return c.json({ error: "部位が違います" }, 400);
        if (!keys.includes(v)) keys.push(v);
      }
      await setWidgetParts(ctx, keys);
      return c.json({ catalog: await loadCatalogData(ctx) });
    });

    // ---- 過去の記録の取り込み ----

    app.post("/import", async (c) => {
      const ctx = featureContext(c);
      const cat = await loadCatalog(ctx);
      const b = await body(c);
      const days = readImportDays(b.days, (id) => cat.find(id) !== undefined);
      if (!days) return c.json({ error: "取り込むファイルの中身が違います" }, 400);
      const cleared = b.reset === true ? await clearImported(ctx, cat) : [];
      const result = await importDays(ctx, cat, days);
      return c.json({ ...result, cleared: cleared.length });
    });
  },
});
