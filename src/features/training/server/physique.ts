/**
 * 分析と指標・フィジーク向けのサーバー側(段階6・7。2026-12-17 PR #91)。
 * - 期分け(training_prefs の kind 'phase'。key は始まる日、value は bulk / cut / peak)と、大会の日(kind 'meta'、key 'contest')・大会名('contest_name')・場所('contest_place')
 * - 分析の画面: 指標(さぶろー・今月の自己ベストの更新・週の目標の達成)、4週ごとの散布図、減量中の筋力低下
 * - 定点写真(training_photos。本人だけ)
 * - 種目ごとの推奨セット数(PR #97)
 * 体重はサカミルが共通データに書き出したもの(meal_weight)を読む。
 */
import { addDays, jstDate, nowIso, type FeatureRequestContext, type SharedData } from "../../../core/server/feature-api";
import {
  cutStartOn,
  daysBetween,
  daysUntil,
  phaseOn,
  recommendSets,
  scatterPoints,
  strengthDrops,
  toneOf,
  DEFAULT_SABURO_KG,
  type AnalysisSet,
  type Phase,
  type PhaseKind,
  type SetsRecommendation,
} from "../shared/analysis";
import { setOneRm } from "../shared/calc";
import type { Exercise } from "../shared/exercises";
import { buildCatalog, partCharges, type Catalog } from "../shared/catalog";
import type { AnalysisState, PhaseInfo, PhotoInfo } from "../shared/types";
import { exerciseActivity, loadCatalogDataOf } from "./service";

const WEIGHT_SOURCE = "meal_weight";

// ---- 期分けと大会の日 ----

export interface PhaseData {
  phases: Phase[];
  contest: string | null;
  /** 大会名と場所(2026-12-21 ユーザー依頼。kind 'meta'、key 'contest_name' / 'contest_place') */
  contestName: string | null;
  contestPlace: string | null;
}

const CONTEST_KEYS = { date: "contest", name: "contest_name", place: "contest_place" } as const;

export async function loadPhaseData(db: D1Database, userId: number): Promise<PhaseData> {
  const rows = await db
    .prepare("SELECT kind, key, value FROM training_prefs WHERE user_id = ? AND (kind = 'phase' OR (kind = 'meta' AND key IN ('contest', 'contest_name', 'contest_place')))")
    .bind(userId)
    .all<{ kind: string; key: string; value: string }>();
  const phases = rows.results
    .filter((r) => r.kind === "phase" && (r.value === "bulk" || r.value === "cut" || r.value === "peak"))
    .map((r) => ({ start: r.key, kind: r.value as PhaseKind }))
    .sort((a, b) => (a.start < b.start ? -1 : 1));
  const meta = (key: string) => rows.results.find((r) => r.kind === "meta" && r.key === key)?.value || null;
  return { phases, contest: meta(CONTEST_KEYS.date), contestName: meta(CONTEST_KEYS.name), contestPlace: meta(CONTEST_KEYS.place) };
}

export async function setPhase(ctx: FeatureRequestContext, start: string, kind: PhaseKind | null): Promise<void> {
  if (kind === null) {
    await ctx.db.prepare("DELETE FROM training_prefs WHERE user_id = ? AND kind = 'phase' AND key = ?").bind(ctx.user.id, start).run();
    return;
  }
  await ctx.db
    .prepare(
      "INSERT INTO training_prefs (user_id, kind, key, value, updated_at) VALUES (?, 'phase', ?, ?, ?) ON CONFLICT (user_id, kind, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(ctx.user.id, start, kind, nowIso())
    .run();
}

/** 大会の日・大会名・場所(null か空なら消す) */
export async function setContest(ctx: FeatureRequestContext, contest: { date: string | null; name: string | null; place: string | null }): Promise<void> {
  for (const [field, key] of Object.entries(CONTEST_KEYS) as [keyof typeof CONTEST_KEYS, string][]) {
    const value = contest[field];
    if (!value) {
      await ctx.db.prepare("DELETE FROM training_prefs WHERE user_id = ? AND kind = 'meta' AND key = ?").bind(ctx.user.id, key).run();
      continue;
    }
    await ctx.db
      .prepare(
        "INSERT INTO training_prefs (user_id, kind, key, value, updated_at) VALUES (?, 'meta', ?, ?, ?) ON CONFLICT (user_id, kind, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      )
      .bind(ctx.user.id, key, value, nowIso())
      .run();
  }
}

/** 体重(サカミルの書き出し。日付つき、古い順) */
export async function weightsOf(data: SharedData, userId: number, from: string, to: string): Promise<{ date: string; kg: number }[]> {
  const records = await data.query(WEIGHT_SOURCE, {
    kinds: [`weight:${userId}`],
    from: new Date(`${from}T00:00:00+09:00`).toISOString(),
    to: new Date(`${addDays(to, 1)}T00:00:00+09:00`).toISOString(),
    order: "asc",
  });
  return records.filter((r) => r.value !== null).map((r) => ({ date: jstDate(new Date(r.recordedAt)), kg: r.value! }));
}

/** 今の期と、大会までの日数(ホームと分析の画面に出す) */
export function phaseInfo(pd: PhaseData, weights: readonly { date: string; kg: number }[], today: string): PhaseInfo {
  const own = phaseOn(pd.phases, today);
  const recent = toneOf(pd.phases, weights, addDays(today, -27), addDays(today, 1));
  return {
    tone: own ? own.kind : recent.tone,
    inferred: !own,
    start: own?.start ?? null,
    week: own ? Math.floor(daysBetween(own.start, today) / 7) + 1 : null,
    day: own ? daysBetween(own.start, today) + 1 : null,
    contest: pd.contest,
    daysToContest: daysUntil(today, pd.contest),
    contestName: pd.contestName,
    contestPlace: pd.contestPlace,
  };
}

/** ホームに足すもの: さぶろーの体重、今の期と大会までの日数 */
export async function homeExtras(ctx: FeatureRequestContext, today: string): Promise<{ saburoKg: number; phase: PhaseInfo }> {
  const [pd, saburo, weights] = await Promise.all([
    loadPhaseData(ctx.db, ctx.user.id),
    ctx.settings.get("saburoKg"),
    weightsOf(ctx.data, ctx.user.id, addDays(today, -60), today),
  ]);
  return {
    saburoKg: typeof saburo === "number" && saburo > 0 ? saburo : DEFAULT_SABURO_KG,
    phase: phaseInfo(pd, weights, today),
  };
}

// ---- 分析の画面 ----

interface AnalysisRow {
  date: string;
  exercise_id: string;
  weight: number | null;
  reps: number | null;
  body_kg: number | null;
  rir: number | null;
  load: number | null;
  kind: string | null;
}

export async function analysisRows(db: D1Database, userId: number, from = "0000-00-00"): Promise<AnalysisRow[]> {
  const rows = await db
    .prepare("SELECT date, exercise_id, weight, reps, body_kg, rir, load, kind FROM training_sets WHERE user_id = ? AND reps IS NOT NULL AND date >= ? ORDER BY date")
    .bind(userId, from)
    .all<AnalysisRow>();
  return rows.results;
}

const toAnalysisSet = (r: AnalysisRow): AnalysisSet => ({ date: r.date, exerciseId: r.exercise_id, weight: r.weight, reps: r.reps, bodyKg: r.body_kg, rir: r.rir });

/**
 * 散布図と筋力低下に使うセット。アップとドロップは入れない(セット数に数えないため。PR #96)。
 * 負荷量は、アップとドロップも入れた行(analysisRows)で数える。
 */
export const workingSets = (rows: readonly AnalysisRow[]): AnalysisSet[] => rows.filter((r) => r.kind === null).map(toAnalysisSet);

/** その月に自己ベスト(推定1RM)を更新した回数(種目と日の組の数。初めてやった種目は数えない) */
export function monthPrs(cat: Catalog, rows: readonly AnalysisRow[], month: string): number {
  const perExercise = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const e = cat.find(r.exercise_id);
    const rm = e ? setOneRm(e, { weight: r.weight, reps: r.reps, bodyKg: r.body_kg }) : null;
    if (rm === null) continue;
    const days = perExercise.get(r.exercise_id) ?? new Map<string, number>();
    days.set(r.date, Math.max(days.get(r.date) ?? 0, rm));
    perExercise.set(r.exercise_id, days);
  }
  let count = 0;
  for (const days of perExercise.values()) {
    let best: number | null = null;
    for (const [date, v] of [...days].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (best !== null && v > best && date.startsWith(month)) count += 1;
      best = best === null ? v : Math.max(best, v);
    }
  }
  return count;
}

export async function buildAnalysis(ctx: FeatureRequestContext, today: string): Promise<AnalysisState> {
  const [data, rows, pd, activity, saburo] = await Promise.all([
    loadCatalogDataOf(ctx.db, ctx.user.id),
    analysisRows(ctx.db, ctx.user.id),
    loadPhaseData(ctx.db, ctx.user.id),
    exerciseActivity(ctx.db, ctx.user.id, today),
    ctx.settings.get("saburoKg"),
  ]);
  const cat = buildCatalog(data);
  const first = rows[0]?.date ?? today;
  const weights = await weightsOf(ctx.data, ctx.user.id, addDays(first, -60), today);
  const find = (id: string) => cat.find(id);
  const sets = workingSets(rows);
  const month = today.slice(0, 7);
  const monthRows = rows.filter((r) => r.date.startsWith(month));
  const charges = partCharges(cat, today, activity.weekSets, activity.lastDates);
  const cut = cutStartOn(pd.phases, weights, today);
  return {
    today,
    phases: pd.phases,
    phase: phaseInfo(pd, weights, today),
    metrics: {
      saburoKg: typeof saburo === "number" && saburo > 0 ? saburo : DEFAULT_SABURO_KG,
      monthLoad: monthRows.reduce((s, r) => s + (r.load ?? 0), 0),
      totalLoad: rows.reduce((s, r) => s + (r.load ?? 0), 0),
      monthPrs: monthPrs(cat, rows, month),
      targetsMet: charges.filter((c) => c.sets7 >= c.weeklySets[0]).length,
      targets: charges.length,
    },
    points: scatterPoints(find, sets, today, pd.phases, weights),
    cut,
    drops: cut ? strengthDrops(find, sets, cut.start, today) : [],
  };
}

// ---- 推奨セット数(PR #97) ----

/** その種目の推奨セット数。その種目の記録(アップとドロップは入れない)と、期分け・体重から出す */
export async function buildRecommendation(ctx: FeatureRequestContext, cat: Catalog, exercise: Exercise, today: string): Promise<SetsRecommendation> {
  const [rows, pd] = await Promise.all([
    ctx.db
      .prepare("SELECT date, exercise_id, weight, reps, body_kg, rir, load, kind FROM training_sets WHERE user_id = ? AND exercise_id = ? AND reps IS NOT NULL ORDER BY date")
      .bind(ctx.user.id, exercise.id)
      .all<AnalysisRow>(),
    loadPhaseData(ctx.db, ctx.user.id),
  ]);
  const first = rows.results[0]?.date ?? today;
  const weights = await weightsOf(ctx.data, ctx.user.id, addDays(first, -7), today);
  return recommendSets((id) => cat.find(id), workingSets(rows.results), today, pd.phases, weights);
}

// ---- 定点写真 ----

/** 写真の上限(1枚のバイト数・長い辺) */
export const PHOTO_MAX_BYTES = 1_500_000;
export const PHOTO_MAX_SIDE = 2000;

/** JPEG の幅と高さ(SOF の印を探す)。JPEG でなければ null */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1]!;
    const length = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (bytes[i + 5]! << 8) | bytes[i + 6]!, width: (bytes[i + 7]! << 8) | bytes[i + 8]! };
    }
    i += 2 + length;
  }
  return null;
}

export function base64ToBytes(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export async function listPhotos(ctx: FeatureRequestContext): Promise<PhotoInfo[]> {
  const rows = await ctx.db
    .prepare("SELECT id, date, width, height FROM training_photos WHERE user_id = ? ORDER BY date DESC, id DESC")
    .bind(ctx.user.id)
    .all<{ id: number; date: string; width: number; height: number }>();
  return rows.results;
}

export async function addPhoto(ctx: FeatureRequestContext, date: string, bytes: Uint8Array<ArrayBuffer>, size: { width: number; height: number }): Promise<void> {
  await ctx.db
    .prepare("INSERT INTO training_photos (user_id, date, data, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(ctx.user.id, date, bytes, size.width, size.height, nowIso())
    .run();
}

export async function photoBytes(ctx: FeatureRequestContext, id: number): Promise<Uint8Array | null> {
  const row = await ctx.db
    .prepare("SELECT data FROM training_photos WHERE id = ? AND user_id = ?")
    .bind(id, ctx.user.id)
    .first<{ data: ArrayBuffer | number[] }>();
  if (!row) return null;
  return row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : Uint8Array.from(row.data);
}

export async function deletePhoto(ctx: FeatureRequestContext, id: number): Promise<void> {
  await ctx.db.prepare("DELETE FROM training_photos WHERE id = ? AND user_id = ?").bind(id, ctx.user.id).run();
}
