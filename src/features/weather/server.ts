/**
 * 天気・気圧の機能のサーバー側。
 * - 定期実行(5分おき): 地点の予報を1時間ごとに取り直して履歴に残し、毎日の事前の通知を送る。
 * - 画面用の API:
 *   GET /state(画面の状態)、POST /refresh(今すぐ取得)、POST /select(地点の切り替え)
 *   GET /places/search・GET /places/reverse(地名検索・現在地の地名)、POST /places・PATCH /places/:id・DELETE /places/:id・POST /places/order
 *   POST /records(症状の記録)、POST /records/:id/continue・/cure・/restart、PATCH /records/:id、DELETE /records/:id、GET /records
 *   GET /symptoms・POST /symptoms・PATCH /symptoms/:id・DELETE /symptoms/:id・POST /symptoms/order(症状のボタン)
 *   GET /learning・POST /learning/apply(記録からの基準)
 */
import { defineFeatureServer, featureContext, type FeatureRequestContext } from "../../core/server/feature-api";
import { messages } from "./messages";
import type { SymptomRecord } from "./shared/types";
import { reverseGeocode, searchPlaces } from "./server/geocode";
import {
  activeRecords,
  addSymptom,
  deletePlace,
  deleteRecord,
  deleteSymptom,
  ensureUser,
  getRecord,
  insertPlace,
  insertRecord,
  listPlaces,
  listRecords,
  listSymptoms,
  readForecasts,
  renamePlace,
  renameSymptom,
  reorderPlaces,
  reorderSymptoms,
  selectPlace,
  setLearned,
  updateRecord,
} from "./server/repo";
import {
  buildHomeSummary,
  buildLearning,
  buildState,
  buildWidget,
  mapPlaceToJma,
  refreshPlace,
  runScheduledJob,
  snapshotFor,
} from "./server/service";

const MAX_NAME = 20;
const MAX_SYMPTOM = 12;
const MAX_SYMPTOMS = 12;
/** 手動の取得は、前回の試行から1分あける */
const MANUAL_REFRESH_MS = 60 * 1000;
/** 記録の時刻を直せる範囲(過去60日) */
const EDITABLE_DAYS = 60;

function idParam(value: string | undefined): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/\s+/g, " ");
  return text && text.length <= max ? text : null;
}

async function body<T>(c: { req: { json(): Promise<unknown> } }): Promise<Partial<T>> {
  return ((await c.req.json().catch(() => null)) ?? {}) as Partial<T>;
}

/** 本人の記録だけを返す(ほかの人の記録は直せない) */
async function ownRecord(ctx: FeatureRequestContext, id: number | null): Promise<SymptomRecord | null> {
  if (id === null) return null;
  const record = await getRecord(ctx.db, id);
  return record && record.userId === ctx.user.id ? record : null;
}

/**
 * 症状を記録する。at は始まった時刻(グラフで選んだ時刻。選んでいなければ今)。
 * 押した時刻(pressedAt)は今にする。「治った」が押されないまま3時間で自動で終わる決まりは、押した時刻から数える
 * (前の時刻を選んで記録しても、押してすぐに終わった扱いにならないように。Claude の判断)。
 */
async function recordSymptom(ctx: FeatureRequestContext, symptomId: number, label: string, at: Date, pressedAt: Date = at): Promise<number> {
  const user = await ensureUser(ctx.db, ctx.user.id);
  const snapshot = await snapshotFor(ctx.db, user.placeId, at.getTime());
  return insertRecord(ctx.db, {
    userId: ctx.user.id,
    symptomId,
    symptomLabel: label,
    startedAt: at.toISOString(),
    pressedAt: pressedAt.toISOString(),
    placeId: user.placeId,
    ...snapshot,
  });
}

export default defineFeatureServer({
  // 通知の文面(さぶろーの口調)。共通部分が、差し込む値からタイトルと本文を作る
  messages,
  routes(app) {
    app.get("/state", async (c) => c.json(await buildState(featureContext(c), new Date())));

    app.post("/refresh", async (c) => {
      const ctx = featureContext(c);
      const now = new Date();
      const [user, places] = await Promise.all([ensureUser(ctx.db, ctx.user.id), listPlaces(ctx.db)]);
      const place = places.find((p) => p.id === user.placeId);
      if (place) {
        const stored = (await readForecasts(ctx.db, [place.id])).get(place.id);
        const last = Date.parse(stored?.attemptedAt ?? "") || 0;
        if (now.getTime() - last >= MANUAL_REFRESH_MS) await refreshPlace(ctx.db, place, now).catch(() => undefined);
      }
      return c.json(await buildState(ctx, new Date(), { refresh: false }));
    });

    app.post("/select", async (c) => {
      const ctx = featureContext(c);
      const { placeId } = await body<{ placeId: number }>(c);
      const places = await listPlaces(ctx.db);
      if (!places.some((p) => p.id === placeId)) return c.json({ error: "その地点はありません" }, 404);
      await ensureUser(ctx.db, ctx.user.id);
      await selectPlace(ctx.db, ctx.user.id, placeId!);
      return c.json(await buildState(ctx, new Date()));
    });

    // ---- 地点 ----

    app.get("/places/search", async (c) => {
      const q = c.req.query("q") ?? "";
      if (q.trim().length < 2) return c.json({ error: "2文字以上で検索してください" }, 400);
      try {
        return c.json(await searchPlaces(q));
      } catch {
        return c.json({ error: "地名を検索できませんでした。しばらくしてからもう一度お試しください" }, 502);
      }
    });

    app.get("/places/reverse", async (c) => {
      const lat = Number(c.req.query("lat"));
      const lon = Number(c.req.query("lon"));
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return c.json({ error: "位置が正しくありません" }, 400);
      return c.json({ name: await reverseGeocode(lat, lon) });
    });

    app.post("/places", async (c) => {
      const ctx = featureContext(c);
      const input = await body<{ name: string; latitude: number; longitude: number; address: string }>(c);
      const name = cleanText(input.name, MAX_NAME);
      const { latitude, longitude } = input;
      if (!name) return c.json({ error: `名前は1〜${MAX_NAME}文字で入れてください` }, 400);
      if (typeof latitude !== "number" || typeof longitude !== "number" || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
        return c.json({ error: "位置が正しくありません" }, 400);
      }
      const id = await insertPlace(ctx.db, { name, latitude, longitude, address: cleanText(input.address, 100) }, ctx.user.id);
      const user = await ensureUser(ctx.db, ctx.user.id);
      if (user.placeId === null) await selectPlace(ctx.db, ctx.user.id, id);
      // 追加した地点の予報は、すぐに取りに行く(失敗しても、定期実行で取り直す)
      const place = (await listPlaces(ctx.db)).find((p) => p.id === id);
      if (place) {
        await refreshPlace(ctx.db, place, new Date()).catch(() => undefined);
        // 気象庁の週間予報の区域にも結び付けておく(週間予報そのものは、次の定期実行で読む)
        await mapPlaceToJma(ctx.db, { placeId: place.id, latitude: place.latitude, longitude: place.longitude }, new Date());
      }
      return c.json({ id });
    });

    app.patch("/places/:id", async (c) => {
      const ctx = featureContext(c);
      const id = idParam(c.req.param("id"));
      const name = cleanText((await body<{ name: string }>(c)).name, MAX_NAME);
      if (id === null || !name) return c.json({ error: `名前は1〜${MAX_NAME}文字で入れてください` }, 400);
      await renamePlace(ctx.db, id, name);
      return c.json({ ok: true });
    });

    app.delete("/places/:id", async (c) => {
      const ctx = featureContext(c);
      const id = idParam(c.req.param("id"));
      if (id === null) return c.json({ error: "地点が正しくありません" }, 400);
      await deletePlace(ctx.db, id);
      return c.json({ ok: true });
    });

    app.post("/places/order", async (c) => {
      const ctx = featureContext(c);
      const { ids } = await body<{ ids: number[] }>(c);
      const known = new Set((await listPlaces(ctx.db)).map((p) => p.id));
      if (!Array.isArray(ids) || ids.length !== known.size || !ids.every((id) => known.has(id))) {
        return c.json({ error: "並び順が正しくありません" }, 400);
      }
      await reorderPlaces(ctx.db, ids);
      return c.json({ ok: true });
    });

    // ---- 症状の記録 ----

    app.post("/records", async (c) => {
      const ctx = featureContext(c);
      const { symptomId, startedAt } = await body<{ symptomId: number; startedAt: string }>(c);
      const symptom = (await listSymptoms(ctx.db, ctx.user.id)).find((s) => s.id === symptomId);
      if (!symptom) return c.json({ error: "そのボタンはありません" }, 404);
      // グラフで選んだ時刻で記録する(省略すると今。2026-12-04 ユーザー決定)。先の時刻と、60日より前は受け付けない
      const now = new Date();
      let at = now;
      if (startedAt !== undefined) {
        const t = Date.parse(startedAt);
        if (!Number.isFinite(t) || t > now.getTime() + 60_000 || t < now.getTime() - EDITABLE_DAYS * 86_400_000) {
          return c.json({ error: "記録する時刻が正しくありません(先の時刻には記録できません)" }, 400);
        }
        at = new Date(Math.min(t, now.getTime()));
      }
      const active = await activeRecords(ctx.db, ctx.user.id);
      const running = active.find((r) => r.symptomId === symptom.id);
      // 「治った」を押さずに3時間以内に同じ症状を押したときは、画面で2択を出す(10-5c)
      if (running) return c.json({ choice: running }, 409);
      const id = await recordSymptom(ctx, symptom.id, symptom.label, at, now);
      return c.json({ record: await getRecord(ctx.db, id), active: await activeRecords(ctx.db, ctx.user.id) });
    });

    app.post("/records/:id/continue", async (c) => {
      const ctx = featureContext(c);
      const record = await ownRecord(ctx, idParam(c.req.param("id")));
      if (!record || record.endedAt) return c.json({ error: "続いている記録がありません" }, 404);
      await updateRecord(ctx.db, ctx.user.id, record.id, { confirmedAt: new Date().toISOString() });
      return c.json({ active: await activeRecords(ctx.db, ctx.user.id) });
    });

    app.post("/records/:id/cure", async (c) => {
      const ctx = featureContext(c);
      const record = await ownRecord(ctx, idParam(c.req.param("id")));
      if (!record || record.endedAt) return c.json({ error: "続いている記録がありません" }, 404);
      await updateRecord(ctx.db, ctx.user.id, record.id, { endedAt: new Date().toISOString(), endReason: "cured" });
      return c.json({ active: await activeRecords(ctx.db, ctx.user.id) });
    });

    // 「新しく始まった」: 続いている記録をいったん終え、新しい記録を始める
    app.post("/records/:id/restart", async (c) => {
      const ctx = featureContext(c);
      const record = await ownRecord(ctx, idParam(c.req.param("id")));
      if (!record || record.endedAt) return c.json({ error: "続いている記録がありません" }, 404);
      const now = new Date();
      // グラフで時刻を選んでいれば、その時刻に区切る(続いている記録の始まりより前と、先の時刻は使わない)
      const { startedAt } = await body<{ startedAt: string }>(c);
      const chosen = startedAt === undefined ? NaN : Date.parse(startedAt);
      const at = Number.isFinite(chosen) && chosen > Date.parse(record.startedAt) && chosen <= now.getTime() ? new Date(chosen) : now;
      await updateRecord(ctx.db, ctx.user.id, record.id, { endedAt: at.toISOString(), endReason: "restarted" });
      const id = await recordSymptom(ctx, record.symptomId, record.symptomLabel, at, now);
      return c.json({ record: await getRecord(ctx.db, id), active: await activeRecords(ctx.db, ctx.user.id) });
    });

    // 「詳しく」と、一覧からの時刻の修正
    app.patch("/records/:id", async (c) => {
      const ctx = featureContext(c);
      const record = await ownRecord(ctx, idParam(c.req.param("id")));
      if (!record) return c.json({ error: "記録がありません" }, 404);
      const input = await body<{ severity: number | null; medicine: boolean | null; startedAt: string; endedAt: string | null }>(c);
      const now = Date.now();
      const patch: Parameters<typeof updateRecord>[3] = {};
      if (input.severity !== undefined) {
        if (input.severity !== null && ![1, 2, 3].includes(input.severity)) return c.json({ error: "強さが正しくありません" }, 400);
        patch.severity = input.severity;
      }
      if (input.medicine !== undefined) {
        if (input.medicine !== null && typeof input.medicine !== "boolean") return c.json({ error: "薬の値が正しくありません" }, 400);
        patch.medicine = input.medicine;
      }
      if (input.startedAt !== undefined) {
        const at = Date.parse(input.startedAt);
        if (!Number.isFinite(at) || at > now + 60_000 || at < now - EDITABLE_DAYS * 86_400_000) {
          return c.json({ error: "始まった時刻が正しくありません" }, 400);
        }
        const started = new Date(Math.min(at, now)).toISOString();
        patch.startedAt = started;
        if (!record.endedAt && Date.parse(record.confirmedAt) < Date.parse(started)) patch.confirmedAt = started;
        // 始まった時刻を直したら、その時刻の気圧と変化量を出し直す
        Object.assign(patch, await snapshotFor(ctx.db, record.placeId, Date.parse(started)));
      }
      if (input.endedAt !== undefined && record.endedAt) {
        const end = input.endedAt === null ? NaN : Date.parse(input.endedAt);
        const start = Date.parse(patch.startedAt ?? record.startedAt);
        if (!Number.isFinite(end) || end < start || end > now + 60_000) return c.json({ error: "終わった時刻が正しくありません" }, 400);
        patch.endedAt = new Date(end).toISOString();
      }
      await updateRecord(ctx.db, ctx.user.id, record.id, patch);
      return c.json({ record: await getRecord(ctx.db, record.id), active: await activeRecords(ctx.db, ctx.user.id) });
    });

    app.delete("/records/:id", async (c) => {
      const ctx = featureContext(c);
      const record = await ownRecord(ctx, idParam(c.req.param("id")));
      if (!record) return c.json({ error: "記録がありません" }, 404);
      await deleteRecord(ctx.db, ctx.user.id, record.id);
      return c.json({ active: await activeRecords(ctx.db, ctx.user.id) });
    });

    // 夫婦の記録は、お互いに見られる(10-5b、10-5d)。直せるのは本人の分だけ
    app.get("/records", async (c) => {
      const ctx = featureContext(c);
      const userId = idParam(c.req.query("user")) ?? ctx.user.id;
      const days = Math.min(365, Math.max(1, Number(c.req.query("days")) || 30));
      const from = new Date(Date.now() - days * 86_400_000).toISOString();
      return c.json(await listRecords(ctx.db, userId, from));
    });

    // ---- 症状のボタン(本人ごと) ----

    app.get("/symptoms", async (c) => {
      const ctx = featureContext(c);
      return c.json(await listSymptoms(ctx.db, ctx.user.id));
    });

    app.post("/symptoms", async (c) => {
      const ctx = featureContext(c);
      const label = cleanText((await body<{ label: string }>(c)).label, MAX_SYMPTOM);
      if (!label) return c.json({ error: `名前は1〜${MAX_SYMPTOM}文字で入れてください` }, 400);
      if ((await listSymptoms(ctx.db, ctx.user.id)).length >= MAX_SYMPTOMS) return c.json({ error: `ボタンは${MAX_SYMPTOMS}個までです` }, 400);
      await addSymptom(ctx.db, ctx.user.id, label);
      return c.json(await listSymptoms(ctx.db, ctx.user.id));
    });

    app.patch("/symptoms/:id", async (c) => {
      const ctx = featureContext(c);
      const id = idParam(c.req.param("id"));
      const label = cleanText((await body<{ label: string }>(c)).label, MAX_SYMPTOM);
      if (id === null || !label) return c.json({ error: `名前は1〜${MAX_SYMPTOM}文字で入れてください` }, 400);
      await renameSymptom(ctx.db, ctx.user.id, id, label);
      return c.json(await listSymptoms(ctx.db, ctx.user.id));
    });

    app.delete("/symptoms/:id", async (c) => {
      const ctx = featureContext(c);
      const id = idParam(c.req.param("id"));
      if (id === null) return c.json({ error: "ボタンが正しくありません" }, 400);
      await deleteSymptom(ctx.db, ctx.user.id, id);
      return c.json(await listSymptoms(ctx.db, ctx.user.id));
    });

    app.post("/symptoms/order", async (c) => {
      const ctx = featureContext(c);
      const { ids } = await body<{ ids: number[] }>(c);
      const known = new Set((await listSymptoms(ctx.db, ctx.user.id)).map((s) => s.id));
      if (!Array.isArray(ids) || ids.length !== known.size || !ids.every((id) => known.has(id))) {
        return c.json({ error: "並び順が正しくありません" }, 400);
      }
      await reorderSymptoms(ctx.db, ctx.user.id, ids);
      return c.json(await listSymptoms(ctx.db, ctx.user.id));
    });

    // ---- 記録からの基準 ----

    app.get("/learning", async (c) => {
      const ctx = featureContext(c);
      const [user, symptoms, own] = await Promise.all([
        ensureUser(ctx.db, ctx.user.id),
        listSymptoms(ctx.db, ctx.user.id),
        ctx.settings.getMany(["useLearned"], ctx.user.id),
      ]);
      return c.json({
        results: await buildLearning(ctx.db, ctx.user.id, symptoms, new Date()),
        learned: user.learned,
        useLearned: own.useLearned === true,
      });
    });

    app.post("/learning/apply", async (c) => {
      const ctx = featureContext(c);
      const input = await body<{ kind: "drop" | "rise"; value: number | null; from: string }>(c);
      if (input.kind !== "drop" && input.kind !== "rise") return c.json({ error: "種類が正しくありません" }, 400);
      const value = input.value ?? null;
      if (value !== null && (typeof value !== "number" || value <= 0 || value > 20)) return c.json({ error: "値が正しくありません" }, 400);
      await ensureUser(ctx.db, ctx.user.id);
      await setLearned(ctx.db, ctx.user.id, input.kind, value, cleanText(input.from, 40));
      return c.json({ ok: true });
    });
  },

  homeSummary: (ctx) => buildHomeSummary(ctx, new Date()),

  // iPhone のウィジェット: 選んでいる地点の、次の注意以上の時間帯と気圧のグラフ、さぶろーのひとこと(引き継ぎメモ 12 節)
  widget: buildWidget,

  scheduled: {
    // 予報の取得の失敗が約30分続いたら、エラー通知を送る(3時間以上更新されていない地点があるときに失敗として数える)
    alertAfterFailures: 6,
    run: runScheduledJob,
  },
});
